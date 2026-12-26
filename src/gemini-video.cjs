const fs = require('node:fs');
const path = require('node:path');
const { isServiceUrl, urls } = require('./service-urls.cjs');
const { prepareGemini, responseSnapshot, waitForGeminiInput } = require('./gemini.cjs');
const { beginDownload } = require('./download-file.cjs');
const { inspectMp4 } = require('./mp4.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stopPattern = /Ngừng tạo câu trả lời|Dừng tạo câu trả lời|Stop response|Stop generating/i;

const QUOTA_PATTERNS = /reached (?:your|the).*limit|account usage limit|usage limit for video|video generation limit|daily limit|hit your limit|quota exceeded|limit for generating videos|as soon as your limit resets|limit resets|check your usage in settings|too many requests|đạt giới hạn|đạt hạn mức|hạn mức sử dụng|đặt lại hạn mức|hết hạn mức|đã hết lượt|hết lượt tạo video|quay lại vào ngày mai|try again tomorrow|giới hạn tạo video|tạo lại sau/i;
const LM_REFUSAL_PATTERNS = /chỉ là một mô hình ngôn ngữ|là một mô hình ngôn ngữ|không có khả năng xử lý và hiểu|không thể thực hiện yêu cầu|as a language model|i'?m just a language model|cannot help with that|unable to assist with that|having a hard time fulfilling/i;
const POLICY_PATTERNS = /can'?t generate|cannot generate|unable to generate|can'?t create that video|cannot create that video|không thể tạo video|không thể tạo nội dung|vi phạm chính sách|violates|against our policies|safety guidelines|nguyên tắc an toàn|content policy/i;
const AUTH_PATTERNS = /sign in to continue|please sign in|đăng nhập để tiếp tục|vui lòng đăng nhập/i;

function classifyGeminiVideoError(text, url = '') {
  const urlStr = String(url || '');
  const content = String(text || '').trim();
  const snippet = content.replace(/\s+/g, ' ').slice(0, 220);

  if (/accounts\.google\.com/i.test(urlStr) || AUTH_PATTERNS.test(content)) {
    return {
      code: 'GEMINI_AUTH_REQUIRED',
      retryable: false,
      profileBlocked: true,
      message: 'Profile chưa đăng nhập Google Gemini. Hãy bấm "Mở Gemini" để đăng nhập lại.'
    };
  }
  if (QUOTA_PATTERNS.test(content)) {
    return {
      code: 'GEMINI_QUOTA_LIMIT',
      retryable: false,
      profileBlocked: true,
      message: `Profile đã hết lượt tạo video trên Gemini${snippet ? `: ${snippet}` : '.'}`
    };
  }
  if (LM_REFUSAL_PATTERNS.test(content)) {
    return {
      code: 'GEMINI_PROMPT_REFUSED',
      retryable: true,
      softenPrompt: true,
      profileBlocked: false,
      message: `Gemini từ chối tạo video với prompt này (bộ lọc an toàn / mô hình ngôn ngữ)${snippet ? `: ${snippet}` : '.'}`
    };
  }
  if (POLICY_PATTERNS.test(content)) {
    return {
      code: 'GEMINI_POLICY_BLOCKED',
      retryable: true,
      softenPrompt: true,
      profileBlocked: false,
      message: `Gemini từ chối tạo video theo chính sách${snippet ? `: ${snippet}` : '.'}`
    };
  }
  return null;
}

function makeClassifiedError(info, conversationUrl = null) {
  const err = new Error(info.message);
  err.code = info.code;
  err.retryable = Boolean(info.retryable);
  err.softenPrompt = Boolean(info.softenPrompt);
  err.profileBlocked = Boolean(info.profileBlocked);
  if (conversationUrl) err.conversationUrl = conversationUrl;
  return err;
}

async function dismissOverlays(page, { allowEscape = false } = {}) {
  try {
    const hasOverlay = await page.evaluate(() => {
      const candidates = Array.from(document.querySelectorAll('.discovery-card-inner, [role="dialog"], mat-dialog-container'));
      return candidates.some(el => {
        if (!el || el.offsetParent === null) return false;
        const rect = el.getBoundingClientRect();
        return rect.width >= 150 && rect.height >= 100;
      });
    }).catch(() => false);
    if (!hasOverlay) return false;
    const dismissBtn = page.locator([
      '.cdk-overlay-container button:has-text("Sử dụng mà không kết nối")',
      '[role="dialog"] button:has-text("Sử dụng mà không kết nối")',
      '.cdk-overlay-container button:has-text("Use without connecting")',
      '[role="dialog"] button:has-text("Use without connecting")',
      '.cdk-overlay-container button:has-text("Không, cảm ơn")',
      '[role="dialog"] button:has-text("Không, cảm ơn")',
      '.cdk-overlay-container button:has-text("No thanks")',
      '[role="dialog"] button:has-text("No thanks")',
      '.cdk-overlay-container button:has-text("Để sau")',
      '[role="dialog"] button:has-text("Để sau")',
      '.cdk-overlay-container button:has-text("Not now")',
      '[role="dialog"] button:has-text("Not now")',
      '.cdk-overlay-container button:has-text("Dùng thử")',
      '.cdk-overlay-container button:has-text("Try it")',
      '.cdk-overlay-container button:has-text("Đã hiểu")',
      '[role="dialog"] button:has-text("Đã hiểu")',
      '.cdk-overlay-container button:has-text("Got it")',
      '[role="dialog"] button:has-text("Got it")'
    ].join(', ')).first();
    if (await dismissBtn.isVisible().catch(() => false)) {
      await dismissBtn.click({ timeout: 3000 }).catch(() => {});
      await pause(350);
      return true;
    }
    if (!allowEscape) return false;
    await page.keyboard.press('Escape').catch(() => {});
    await pause(350);
    return true;
  } catch {
    return false;
  }
}

async function selectGeminiAspectRatio(page, aspectRatio, report = () => {}) {
  const ratio = String(aspectRatio || '').trim();
  if (!ratio || !['9:16', '16:9'].includes(ratio)) return { selected: false };
  try {
    const btn = page.locator(
      'button[aria-label*="Tỷ lệ khung hình" i], button[aria-label*="Aspect ratio" i]'
    ).first();
    if (!(await btn.isVisible().catch(() => false))) return { selected: false };
    const aria = (await btn.getAttribute('aria-label').catch(() => '')) || '';
    if (aria.includes(ratio)) {
      report('gemini.video.ratio', `Tỷ lệ khung hình đã đặt sẵn: ${ratio}`);
      return { selected: true, method: 'already-set' };
    }
    await btn.click({ timeout: 5000 });
    await pause(400);
    const pattern = ratio === '9:16'
      ? '[role="menuitem"]:has-text("9:16"), [role="menuitemradio"]:has-text("9:16"), [role="menuitem"]:has-text("Dọc"), [role="menuitem"]:has-text("Portrait"), .mat-mdc-menu-item:has-text("9:16"), .mat-mdc-menu-item:has-text("Dọc")'
      : '[role="menuitem"]:has-text("16:9"), [role="menuitemradio"]:has-text("16:9"), [role="menuitem"]:has-text("Ngang"), [role="menuitem"]:has-text("Landscape"), .mat-mdc-menu-item:has-text("16:9"), .mat-mdc-menu-item:has-text("Ngang")';
    const option = page.locator(pattern).first();
    if (await option.isVisible().catch(() => false)) {
      await option.click({ timeout: 5000 });
      await pause(350);
      report('gemini.video.ratio', `Đã chọn tỷ lệ khung hình ${ratio}.`);
      return { selected: true, method: 'menu' };
    }
    await page.keyboard.press('Escape').catch(() => {});
  } catch {}
  return { selected: false };
}

async function selectGeminiVideoTool(page, report = () => {}) {
  try {
    const alreadyActive = await page.evaluate(() => {
      const chips = Array.from(document.querySelectorAll('button, [role="button"], mat-chip, .tool-chip, .selected-tool-chip'));
      return chips.some(el => {
        if (el.offsetParent === null) return false;
        const txt = (el.innerText || '').trim();
        const aria = el.getAttribute('aria-label') || '';
        const pressed = el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true';
        const isChip = el.matches('mat-chip, .tool-chip, .selected-tool-chip');
        const matchesVideo = /\b(tạo video|create video|video|veo)\b/i.test(txt + ' ' + aria);
        return matchesVideo && (pressed || isChip || /bỏ chọn|remove.*video|deselect/i.test(aria));
      });
    }).catch(() => false);

    if (alreadyActive) {
      await dismissOverlays(page, { allowEscape: true });
      report('gemini.video.tool', 'Công cụ tạo video đã sẵn sàng trong ô nhập Gemini.');
      return { selected: true, method: 'already-active' };
    }

    const directBtn = page.locator(
      'button:has-text("Tạo video"), button:has-text("Create video"), button[aria-label*="Tạo video" i], button[aria-label*="Create video" i]'
    ).first();
    if (await directBtn.isVisible().catch(() => false)) {
      await directBtn.click({ timeout: 5000 });
      await pause(500);
      await dismissOverlays(page, { allowEscape: true });
      report('gemini.video.tool', 'Đã chọn nút Tạo video trực tiếp trên Gemini.');
      return { selected: true, method: 'direct-button' };
    }

    const toolsBtn = page.locator(
      'button[aria-label*="Nội dung tải lên và công cụ" i], button[aria-label*="Uploads and tools" i], button[aria-label*="Upload and tools" i], button:has-text("Công cụ"), button:has-text("Tools"), button[aria-label*="Công cụ" i]:not([data-test-id="bard-mode-menu-button"]), button[aria-label*="Tools" i]:not([data-test-id="bard-mode-menu-button"])'
    ).first();
    await toolsBtn.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
    if (await toolsBtn.isVisible().catch(() => false)) {
      await toolsBtn.click({ timeout: 5000 });
      await pause(600);
      const videoOption = page.locator(
        'gem-menu-item[role="menuitemcheckbox"]:has-text("Tạo video"), gem-menu-item[role="menuitemcheckbox"]:has-text("Create video"), gem-menu-item:has-text("Tạo video"), gem-menu-item:has-text("Create video"), [role="menuitemcheckbox"]:has-text("Tạo video"), [role="menuitemcheckbox"]:has-text("Create video"), [role="menuitem"]:has-text("Tạo video"), [role="menuitem"]:has-text("Create video"), [role="menuitem"]:has-text("Video"), [role="menuitemcheckbox"]:has-text("Video"), [role="option"]:has-text("Video"), button.toolbox-drawer-item-list-button:has-text("Video"), .mat-mdc-menu-item:has-text("Video"), button:has-text("Tạo video"), button:has-text("Create video")'
      ).first();
      if (await videoOption.isVisible().catch(() => false)) {
        const checked = await videoOption.getAttribute('aria-checked').catch(() => null);
        if (checked !== 'true') {
          await videoOption.click({ timeout: 5000 });
          await pause(600);
        } else {
          await page.keyboard.press('Escape').catch(() => {});
        }
        await dismissOverlays(page, { allowEscape: true });
        report('gemini.video.tool', 'Đã bật công cụ Tạo video trong menu Công cụ.');
        return { selected: true, method: 'tools-menu' };
      }
      await page.keyboard.press('Escape').catch(() => {});
      await pause(200);
    }
  } catch {}
  report('gemini.video.tool', 'Không thấy nút chọn công cụ Tạo video riêng; gửi trực tiếp prompt yêu cầu tạo video.');
  return { selected: false, method: 'prompt-only' };
}

async function inspectGeneratedVideo(page) {
  return page.evaluate(() => {
    function collectAll(root, selector, out = []) {
      if (!root || !root.querySelectorAll) return out;
      for (const node of root.querySelectorAll(selector)) out.push(node);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) collectAll(el.shadowRoot, selector, out);
      }
      return out;
    }

    const chatContainer = document.querySelector('chat-window, infinite-scroller, main');
    const chatText = (chatContainer?.innerText || '').trim();
    const stoppedByUser = /Bạn đã dừng việc này|You stopped this response/i.test(chatText);
    const toastEls = Array.from(document.querySelectorAll('simple-snack-bar, .mat-mdc-snack-bar-container, [role="alert"]'))
      .filter(el => el.offsetParent !== null)
      .map(el => (el.innerText || '').trim())
      .filter(Boolean);
    const errorBanner = toastEls.join(' ').slice(0, 300);

    const responses = Array.from(document.querySelectorAll('model-response'));
    if (!responses.length) {
      return { count: 0, found: false, hasProgress: false, hasDownloadBtn: false, stoppedByUser, errorBanner, text: '' };
    }
    const last = responses[responses.length - 1];
    const videos = collectAll(last, 'video');
    const validVideos = videos.map(v => {
      const source = v.querySelector('source');
      const src = v.currentSrc || v.src || source?.src || '';
      return {
        src,
        readyState: v.readyState || 0,
        duration: Number.isFinite(v.duration) ? v.duration : 0,
        width: v.videoWidth || 0,
        height: v.videoHeight || 0
      };
    }).filter(v => Boolean(v.src));

    const downloadButtons = collectAll(
      last,
      'button[aria-label*="Tải xuống" i], button[aria-label*="Download" i], button[data-test-id*="download" i], a[download]'
    ).filter(el => el.offsetParent !== null);

    const progressEls = collectAll(
      last,
      'mat-progress-bar, mat-spinner, [role="progressbar"], .loading-indicator, .video-loading'
    ).filter(el => el.offsetParent !== null);

    const text = (last.innerText || '').trim();
    const generatingText = /Tôi đang tạo video|Đang tạo video|Quá trình này có thể mất vài phút|Generating video|Creating video|creating your video|generating your video|may take a few minutes|Đang xử lý video|Processing video/i.test(text);

    return {
      count: responses.length,
      found: validVideos.length > 0,
      video: validVideos.length ? validVideos[validVideos.length - 1] : null,
      hasDownloadBtn: downloadButtons.length > 0,
      hasProgress: progressEls.length > 0 || generatingText,
      stoppedByUser,
      errorBanner,
      text: text.slice(0, 500)
    };
  });
}

async function waitForDownloadFile(rawPath, minBytes = 1024) {
  try {
    const st = fs.statSync(rawPath);
    return st.isFile() && st.size >= minBytes;
  } catch {
    return false;
  }
}

async function tryClickDownloadButton(page, rawPath, shouldStop) {
  const lastResponse = page.locator('model-response').last();
  const container = lastResponse.locator('video, .video-container, .media-container').last();
  if (await container.count()) {
    await container.hover({ timeout: 3000 }).catch(() => {});
    await pause(300);
  }

  let downloadBtn = lastResponse.locator(
    'button[aria-label*="Tải xuống" i], button[aria-label*="Download" i], button[data-test-id*="download" i], a[download]'
  ).first();

  if (!(await downloadBtn.isVisible().catch(() => false))) {
    const moreBtn = lastResponse.locator(
      'button[aria-label*="Tùy chọn khác" i], button[aria-label*="More" i], button:has(mat-icon[data-mat-icon-name="more_vert"])'
    ).first();
    if (await moreBtn.isVisible().catch(() => false)) {
      await moreBtn.click({ timeout: 4000 }).catch(() => {});
      await pause(400);
      downloadBtn = page.locator(
        '[role="menuitem"]:has-text("Tải xuống"), [role="menuitem"]:has-text("Download"), .mat-mdc-menu-item:has-text("Tải xuống"), .mat-mdc-menu-item:has-text("Download")'
      ).first();
    }
  }

  if (!(await downloadBtn.isVisible().catch(() => false))) return false;

  const transfer = await beginDownload(page, rawPath);
  try {
    const pending = page.waitForEvent('download', { timeout: 30000 });
    pending.catch(() => {});
    await downloadBtn.click({ timeout: 5000 });
    const dl = await pending;
    await transfer.save(dl, 180000, shouldStop);
    return await waitForDownloadFile(rawPath);
  } finally {
    await transfer.close();
  }
}

async function downloadGeminiVideoToFile(page, videoInfo, rawPath, shouldStop = () => false) {
  fs.mkdirSync(path.dirname(rawPath), { recursive: true });
  try { if (fs.existsSync(rawPath)) fs.unlinkSync(rawPath); } catch {}

  // Method A: Click Gemini's built-in Download button via CDP beginDownload.
  try {
    if (await tryClickDownloadButton(page, rawPath, shouldStop)) {
      return 'download-button';
    }
  } catch { /* Fall through to direct request / blob fetch */ }

  const videoSrc = String(videoInfo?.src || '').trim();

  // Method B: Direct authenticated fetch via Playwright context request for https URLs.
  if (/^https:\/\//i.test(videoSrc)) {
    try {
      const response = await page.context().request.get(videoSrc, { timeout: 120000 });
      if (response.ok()) {
        const buffer = await response.body();
        if (buffer.length > 1024) {
          fs.writeFileSync(rawPath, buffer);
          return 'context-request';
        }
      }
    } catch { /* Fall through to in-page fetch/anchor */ }
  }

  // Method C: In-page anchor download or blob/fetch extraction.
  if (videoSrc) {
    try {
      const fetched = await page.evaluate(async url => {
        try {
          const res = await fetch(url, { credentials: 'include' });
          if (!res.ok) return null;
          const buf = await res.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = '';
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          return btoa(binary);
        } catch {
          return null;
        }
      }, videoSrc);
      if (fetched) {
        const buffer = Buffer.from(fetched, 'base64');
        if (buffer.length > 1024) {
          fs.writeFileSync(rawPath, buffer);
          return 'page-fetch';
        }
      }
    } catch { /* Fall through to anchor download */ }

    try {
      const transfer = await beginDownload(page, rawPath);
      try {
        const pending = page.waitForEvent('download', { timeout: 30000 });
        pending.catch(() => {});
        await page.evaluate(url => {
          const a = document.createElement('a');
          a.href = url;
          a.download = 'gemini-video.mp4';
          document.body.appendChild(a);
          a.click();
          a.remove();
        }, videoSrc);
        const dl = await pending;
        await transfer.save(dl, 180000, shouldStop);
        if (await waitForDownloadFile(rawPath)) return 'anchor-download';
      } finally {
        await transfer.close();
      }
    } catch {}
  }

  throw new Error('Đã thấy video trên Gemini nhưng không tải được file MP4 về máy. Bạn có thể mở hội thoại Gemini để tải thủ công.');
}

async function submitVideoPrompt(page, prompt, beforeSubmit) {
  const { input, baseline } = await prepareGemini(page);
  await input.fill(prompt);
  const send = page.getByRole('button', { name: /^(Gửi tin nhắn|Gửi|Send message|Send)$/i });
  await send.waitFor({ state: 'visible', timeout: 10000 });
  const deadline = Date.now() + 10000;
  while (!await send.isEnabled() && Date.now() < deadline) await pause(100);
  if (!await send.isEnabled()) {
    throw new Error('Nút gửi Gemini chưa sẵn sàng. Nội dung vẫn nằm trong ô nhập.');
  }
  await beforeSubmit({ count: baseline.count, key: baseline.key });
  try {
    await send.click({ timeout: 4000 });
  } catch (err) {
    // Gemini occasionally renders a discovery tooltip (.gem-discovery-tooltip-container) over the Send button.
    if (/intercepts pointer events|tooltip/i.test(String(err?.message || ''))) {
      await send.click({ force: true, timeout: 6000 });
    } else {
      throw err;
    }
  }
}

async function generateGeminiVideo(page, {
  prompt,
  rawPath,
  aspectRatio = '9:16',
  useVideoTool = true,
  timeoutMs = 720000,
  report = () => {},
  shouldStop = () => false
}) {
  if (shouldStop()) throw new Error('Đã tạm dừng tạo video.');

  report('generating', 'Mở hội thoại Gemini mới…');
  await page.goto(urls.gemini, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pause(1200);

  if (/accounts\.google\.com/i.test(page.url())) {
    throw makeClassifiedError(classifyGeminiVideoError('', page.url()));
  }
  if (!isServiceUrl('gemini', page.url())) {
    throw new Error('Không truy cập được trang Gemini. Kiểm tra mạng hoặc đăng nhập profile.');
  }

  await waitForGeminiInput(page, 30000);
  await dismissOverlays(page, { allowEscape: true });
  if (useVideoTool) {
    await selectGeminiVideoTool(page, report);
    await selectGeminiAspectRatio(page, aspectRatio, report);
  }

  let baseline = { count: 0, key: '' };
  let conversationUrl = null;
  report('generating', 'Đang gửi yêu cầu tạo video lên Gemini…');
  // Clear any leftover draft from an earlier interrupted video generation attempt.
  const existingInput = await waitForGeminiInput(page, 10000);
  const existingDraft = (await existingInput.innerText().catch(() => '')).trim();
  if (existingDraft && /^(Hãy tạo một video|Create a cinematic live-action)/i.test(existingDraft)) {
    await existingInput.fill('').catch(() => {});
    await pause(200);
  }
  await submitVideoPrompt(page, prompt, b => { baseline = b; });

  const sentAt = Date.now();
  const deadline = sentAt + timeoutMs;
  let noVideoCompleteSince = 0;
  let foundVideo = null;
  let pollCount = 0;
  let reportedProgressText = false;

  report('generating', 'Đang chờ Gemini tạo video (có thể mất vài phút)…');
  while (Date.now() < deadline) {
    pollCount++;
    if (pollCount === 2 || pollCount % 6 === 0) {
      await dismissOverlays(page, { allowEscape: false });
    }
    if (shouldStop()) {
      const stopErr = new Error('Đã tạm dừng khi đang chờ Gemini tạo video.');
      stopErr.code = 'GEMINI_PAUSED';
      if (conversationUrl) stopErr.conversationUrl = conversationUrl;
      throw stopErr;
    }
    if (page.isClosed()) {
      throw new Error('Tab Gemini đã bị đóng trong khi đang tạo video.');
    }
    if (/accounts\.google\.com/i.test(page.url())) {
      throw makeClassifiedError(classifyGeminiVideoError('', page.url()), conversationUrl);
    }
    if (!isServiceUrl('gemini', page.url())) {
      throw new Error('Tab Gemini đã chuyển sang trang khác khi đang tạo video.');
    }

    const currentUrl = page.url();
    if (/gemini\.google\.com\/app\/[a-zA-Z0-9_-]+/i.test(currentUrl) && currentUrl !== conversationUrl) {
      conversationUrl = currentUrl;
      report('generating', 'Đã mở hội thoại Gemini — đang chờ video kết quả…', { conversationUrl });
    }

    const snap = await responseSnapshot(page).catch(() => ({ count: 0, key: '', text: '', complete: false }));
    const isNew = snap.key ? snap.key !== baseline.key : snap.count > baseline.count;
    const generating = await page.getByRole('button', { name: stopPattern }).isVisible().catch(() => false);
    const info = (isNew || Date.now() - sentAt >= 5000)
      ? await inspectGeneratedVideo(page).catch(() => ({
        count: 0, found: false, hasProgress: false, hasDownloadBtn: false, stoppedByUser: false, errorBanner: '', text: ''
      }))
      : null;

    if (info && !info.found && !generating && !info.hasProgress && info.stoppedByUser) {
      const err = new Error('Yêu cầu trên Gemini đã bị dừng ("Bạn đã dừng việc này").');
      err.code = 'GEMINI_STOPPED';
      err.retryable = true;
      if (conversationUrl) err.conversationUrl = conversationUrl;
      throw err;
    }

    if (isNew && info) {
      if (info.hasProgress && !reportedProgressText && !info.found) {
        reportedProgressText = true;
        report('generating', 'Gemini xác nhận đang render video (có thể mất vài phút)…', { conversationUrl });
      }

      if (info.found && (!generating || (info.video.readyState >= 1 && info.hasDownloadBtn))) {
        await pause(1200);
        foundVideo = info.video;
        break;
      }

      if (!info.found && !generating && !info.hasProgress && snap.complete) {
        const textToCheck = info.text || snap.text || '';
        const classified = classifyGeminiVideoError(textToCheck, currentUrl);
        if (classified) {
          throw makeClassifiedError(classified, conversationUrl);
        }
        if (!noVideoCompleteSince) noVideoCompleteSince = Date.now();
        if (Date.now() - noVideoCompleteSince >= 8000) {
          const snippet = textToCheck.replace(/\s+/g, ' ').slice(0, 240);
          const err = new Error(`Gemini chỉ trả lời văn bản, chưa tạo video: ${snippet || '(trống)'}`);
          err.code = 'GEMINI_TEXT_ONLY';
          err.retryable = true;
          err.softenPrompt = true;
          if (conversationUrl) err.conversationUrl = conversationUrl;
          throw err;
        }
      } else {
        noVideoCompleteSince = 0;
      }
    }

    await pause(1500);
  }

  if (!foundVideo) {
    const err = new Error(`Hết thời gian chờ Gemini tạo video (${Math.round(timeoutMs / 60000)} phút).`);
    err.code = 'GEMINI_TIMEOUT';
    err.retryable = true;
    if (conversationUrl) err.conversationUrl = conversationUrl;
    throw err;
  }

  report('downloading', 'Đã có video trên Gemini — đang tải file MP4 về máy…', { conversationUrl });
  await dismissOverlays(page, { allowEscape: false });
  const downloadMethod = await downloadGeminiVideoToFile(page, foundVideo, rawPath, shouldStop);
  const metadata = inspectMp4(rawPath, { maxBytes: Infinity });

  return {
    rawPath,
    metadata,
    downloadMethod,
    conversationUrl
  };
}

module.exports = {
  classifyGeminiVideoError,
  dismissOverlays,
  selectGeminiAspectRatio,
  selectGeminiVideoTool,
  submitVideoPrompt,
  inspectGeneratedVideo,
  downloadGeminiVideoToFile,
  generateGeminiVideo
};
