const fs = require('node:fs');
const { urls } = require('./service-urls.cjs');
const { setLocalInputFiles } = require('./cdp-file-input.cjs');
const {
  makeStopError,
  randomInt,
  cancellableSleep,
  actionPause,
  humanMoveAndClick,
  humanTypeText,
  humanReviewBrowse
} = require('./human-pacing.cjs');

const STUDIO_URL = urls.youtube;

function makeCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function detectCaptchaOrChallenge(page) {
  const url = page.url();
  if (/accounts\.google\.com\/.*(?:challenge|v3\/signin\/challenge)/i.test(url)) return true;
  return page.evaluate(() => {
    const text = (document.body?.innerText || '').slice(0, 2500);
    return /Verify it['’]s you|Xác minh danh tính|Confirm it['’]s you|reCAPTCHA/i.test(text);
  }).catch(() => false);
}

async function detectLoginRequired(page) {
  const url = page.url();
  if (/accounts\.google\.com/i.test(url)) return true;
  return page.evaluate(() => {
    if (document.querySelector('#upload-icon, #create-icon, ytcp-uploads-dialog')) return false;
    const text = (document.body?.innerText || '').slice(0, 2500);
    return /Sign in|Đăng nhập|Create a channel|Tạo kênh/i.test(text);
  }).catch(() => false);
}

async function assertReadySession(page) {
  if (await detectCaptchaOrChallenge(page)) {
    throw makeCodedError(
      'CAPTCHA_REQUIRED',
      'Google / YouTube đang yêu cầu xác minh danh tính trên trình duyệt. Hãy xác minh thủ công rồi bấm Tiếp tục.'
    );
  }
  if (await detectLoginRequired(page)) {
    throw makeCodedError(
      'YOUTUBE_LOGIN_REQUIRED',
      'Profile chưa đăng nhập YouTube Studio (hoặc chưa tạo kênh). Hãy bấm "Đăng nhập sạch" để đăng nhập rồi thử lại.'
    );
  }
}

async function checkSession(page, { navigate = true } = {}) {
  if (navigate || !/studio\.youtube\.com/i.test(page.url())) {
    await page.goto(STUDIO_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await page.bringToFront().catch(() => {});
  for (let i = 0; i < 24; i++) {
    if (await detectCaptchaOrChallenge(page)) {
      return { ok: false, code: 'CAPTCHA_REQUIRED', message: 'YouTube / Google yêu cầu xác minh danh tính trên trình duyệt.', url: page.url() };
    }
    if (await detectLoginRequired(page)) {
      return { ok: false, code: 'YOUTUBE_LOGIN_REQUIRED', message: 'Chưa đăng nhập YouTube Studio trên profile này.', url: page.url() };
    }
    const ready = await page.locator('#upload-icon, #create-icon').first().isVisible().catch(() => false);
    if (ready) {
      const account = await page.evaluate(() => {
        const entity = document.querySelector('#entity-name, .entity-name');
        if (entity?.textContent?.trim()) return entity.textContent.trim();
        const match = location.pathname.match(/\/channel\/([^/?#]+)/);
        return match ? match[1] : null;
      }).catch(() => null);
      return { ok: true, url: page.url(), account };
    }
    await new Promise(r => setTimeout(r, 750));
  }
  return { ok: false, code: 'YOUTUBE_NOT_READY', message: 'Trang YouTube Studio chưa sẵn sàng. Hãy kiểm tra cửa sổ trình duyệt.', url: page.url() };
}

async function clearAndTypeEditable(page, locator, text, pacing, shouldStop) {
  await locator.waitFor({ state: 'visible', timeout: 15000 });
  await locator.scrollIntoViewIfNeeded({ timeout: 10000 }).catch(() => {});
  await locator.click({ timeout: 10000 });
  await cancellableSleep(randomInt(200, 420), { shouldStop });

  for (let attempt = 0; attempt < 3; attempt++) {
    await page.keyboard.press('Control+A');
    await cancellableSleep(randomInt(100, 220), { shouldStop });
    await page.keyboard.press('Backspace');
    await cancellableSleep(randomInt(180, 360), { shouldStop });
    const leftover = (await locator.innerText().catch(() => '')).replace(/\u200B/g, '').trim();
    if (!leftover) break;
    await locator.evaluate(el => {
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }).catch(() => {});
    await page.keyboard.press('Backspace');
    await cancellableSleep(randomInt(160, 320), { shouldStop });
  }

  if (text) {
    await humanTypeText(page, text, pacing, { shouldStop });
  }
}

async function openUploadDialog(page, pacing, shouldStop, report) {
  // Close any leftover publish/upload dialog first
  const shareClose = page.locator('ytcp-video-share-dialog #close-button').first();
  if (await shareClose.isVisible().catch(() => false)) {
    await humanMoveAndClick(page, shareClose, pacing, { shouldStop, timeout: 4000 }).catch(() => {});
  }
  const existingClose = page.locator('ytcp-uploads-dialog #ytcp-uploads-dialog-close-button, ytcp-uploads-dialog #close-button').first();
  if (await existingClose.isVisible().catch(() => false)) {
    await existingClose.click({ timeout: 5000 }).catch(() => {});
    await cancellableSleep(randomInt(800, 1400), { shouldStop });
  }

  const uploadIcon = page.locator('#upload-icon').first();
  if (await uploadIcon.isVisible().catch(() => false)) {
    report('youtube.dialog.open', 'Mở hộp thoại tải video lên YouTube Studio');
    await humanMoveAndClick(page, uploadIcon, pacing, { shouldStop, timeout: 10000 });
  } else {
    const createIcon = page.locator('#create-icon').first();
    report('youtube.dialog.open', 'Bấm Tạo → Tải video lên trên YouTube Studio');
    await humanMoveAndClick(page, createIcon, pacing, { shouldStop, timeout: 10000 });
    await cancellableSleep(randomInt(400, 900), { shouldStop });
    const uploadItem = page.locator('#text-item-0, tp-yt-paper-item').filter({ hasText: /Upload videos|Tải video lên/i }).first();
    await humanMoveAndClick(page, uploadItem, pacing, { shouldStop, timeout: 8000 });
  }
  const fileInput = page.locator('ytcp-uploads-dialog input[type="file"], input[type="file"]').first();
  await fileInput.waitFor({ state: 'attached', timeout: 25000 });
  return fileInput;
}

async function readUploadProgress(page) {
  return page.evaluate(() => {
    const prog = document.querySelector('ytcp-uploads-dialog ytcp-video-upload-progress, ytcp-video-upload-progress');
    const progText = (prog?.innerText || '').replace(/\s+/g, ' ').trim();
    const checksEl = document.querySelector('ytcp-uploads-dialog ytcp-uploads-checks');
    const checksText = (checksEl?.innerText || '').replace(/\s+/g, ' ').trim();
    const combined = `${progText} ${checksText}`.trim();

    const linkEl = document.querySelector('ytcp-uploads-dialog ytcp-video-info a[href*="youtube.com"], ytcp-uploads-dialog ytcp-video-info a[href*="youtu.be"]');
    const videoUrl = linkEl?.href || null;
    const uploading = /Uploading \d+%|Đang tải lên \d+%/i.test(progText);
    const uploadDone = /Upload complete|Đã hoàn tất quá trình tải lên|Processing|Đang xử lý|Checks complete|Đã kiểm tra xong|No issues found|Không phát hiện vấn đề|Không tìm thấy vấn đề/i.test(progText) && !uploading;
    const stillChecking = /Checking \d+%|Đang kiểm tra|Checks will begin|Quá trình kiểm tra sẽ không bắt đầu|Quá trình kiểm tra sẽ bắt đầu/i.test(combined);
    const checksDone = !stillChecking && /Checks complete|No issues found|Đã kiểm tra xong|Không phát hiện vấn đề|Không tìm thấy vấn đề|Đã hoàn tất quá trình kiểm tra|Copyright-protected content found|Phát hiện nội dung có bản quyền|Issues found/i.test(combined);
    const failed = /Upload failed|Processing abandoned|Tải lên không thành công|Xử lý bị hủy/i.test(progText);
    return { text: progText, videoUrl, uploading, uploadDone, checksDone, failed };
  }).catch(() => ({ text: '', videoUrl: null, uploading: false, uploadDone: false, checksDone: false, failed: false }));
}

async function waitForUploadComplete(page, { shouldStop, report, timeoutMs = 10 * 60 * 1000 }) {
  const started = Date.now();
  let lastText = '';
  while (Date.now() - started < timeoutMs) {
    if (shouldStop()) throw makeStopError();
    await assertReadySession(page);
    const p = await readUploadProgress(page);
    if (p.failed) throw new Error(`YouTube Studio báo lỗi khi tải video: ${p.text}`);
    if (p.text && p.text !== lastText) {
      lastText = p.text;
      report('youtube.upload.progress', `YouTube: ${p.text}`);
    }
    if (p.uploadDone) return p;
    await cancellableSleep(1500, { shouldStop });
  }
  throw new Error('Quá thời gian chờ tải video lên YouTube Studio (10 phút).');
}

async function waitForChecksIfEnabled(page, item, { shouldStop, report }) {
  if (!item.waitForChecks) return 'skipped';
  const maxMs = Math.max(10, Number(item.maxChecksWaitSec || 90)) * 1000;
  const started = Date.now();
  let notified = false;
  while (Date.now() - started < maxMs) {
    if (shouldStop()) throw makeStopError();
    const p = await readUploadProgress(page);
    if (p.checksDone) return 'no_issues';
    if (!notified) {
      notified = true;
      report('youtube.checks', `Chờ YouTube kiểm tra bản quyền & nguyên tắc cộng đồng (tối đa ${Math.round(maxMs / 1000)}s)…`);
    }
    await cancellableSleep(2000, { shouldStop });
  }
  report('youtube.checks.timeout', 'Kiểm tra YouTube vẫn đang chạy nền, tiếp tục sang bước xuất bản.');
  return 'timeout';
}

async function deleteDraftByVideoUrl(page, videoUrl, pacing, shouldStop) {
  if (!videoUrl) return false;
  const idMatch = videoUrl.match(/(?:shorts\/|youtu\.be\/|v=)([a-zA-Z0-9_-]{6,})/);
  const videoId = idMatch?.[1];
  const channelMatch = page.url().match(/\/channel\/([^/?#]+)/);
  if (!videoId || !channelMatch) return false;

  for (const tab of ['short', 'upload']) {
    await page.goto(`https://studio.youtube.com/channel/${channelMatch[1]}/videos/${tab}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
    await cancellableSleep(randomInt(2200, 3200), { shouldStop });
    const row = page.locator('ytcp-video-row').filter({ has: page.locator(`a[href*="${videoId}"]`) }).first();
    if (!(await row.isVisible().catch(() => false))) continue;
    await row.hover().catch(() => {});
    await cancellableSleep(400, { shouldStop });
    const optBtn = row.locator('#options-button, ytcp-icon-button[icon="icons:more-vert"], ytcp-icon-button[aria-label*="Tùy chọn" i], ytcp-icon-button[aria-label*="Options" i]').first();
    if (!(await optBtn.isVisible().catch(() => false))) continue;
    await humanMoveAndClick(page, optBtn, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
    const delItem = page.locator('tp-yt-paper-item').filter({ hasText: /Delete forever|Xóa vĩnh viễn/i }).first();
    if (!(await delItem.isVisible().catch(() => false))) {
      await page.keyboard.press('Escape').catch(() => {});
      continue;
    }
    await humanMoveAndClick(page, delItem, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
    const chk = page.locator('ytcp-video-delete-dialog #confirm-checkbox, #confirm-checkbox').first();
    if (await chk.isVisible().catch(() => false)) {
      await humanMoveAndClick(page, chk, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
    }
    const delBtn = page.locator('ytcp-video-delete-dialog #delete-button, #delete-button').first();
    if (await delBtn.isVisible().catch(() => false)) {
      await humanMoveAndClick(page, delBtn, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
      await cancellableSleep(1800, { shouldStop });
      return true;
    }
  }
  return false;
}

async function selectYoutubeRadio(page, selector, pacing, shouldStop, { required = false } = {}) {
  const radio = page.locator(`ytcp-uploads-dialog ${selector}`).first();
  if (!required && !(await radio.isVisible().catch(() => false))) return false;
  await radio.waitFor({ state: 'visible', timeout: 12000 });

  for (let attempt = 0; attempt < 4; attempt++) {
    if (shouldStop()) throw makeStopError();
    const alreadyChecked = await radio.evaluate(el =>
      el.getAttribute('aria-checked') === 'true' || el.hasAttribute('checked')
    ).catch(() => false);
    if (alreadyChecked) return true;

    // Scroll to CENTER of scrollable dialog so sticky footer/header never intercepts click
    await radio.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })).catch(() => {});
    await cancellableSleep(randomInt(260, 520), { shouldStop });

    if (attempt < 2) {
      const radioDot = radio.locator('#radioContainer').first();
      if (await radioDot.isVisible().catch(() => false)) {
        await radioDot.click({ timeout: 6000, delay: randomInt(40, 110) }).catch(() => {});
      } else {
        await radio.click({ timeout: 6000, delay: randomInt(40, 110) }).catch(() => {});
      }
    } else {
      await radio.click({ force: true, timeout: 6000 }).catch(() => {});
    }
    await cancellableSleep(randomInt(350, 700), { shouldStop });

    const nowChecked = await radio.evaluate(el =>
      el.getAttribute('aria-checked') === 'true' || el.hasAttribute('checked')
    ).catch(() => false);
    if (nowChecked) {
      await actionPause(pacing, { shouldStop, multiplier: 0.45 });
      return true;
    }
  }
  if (required) {
    throw new Error(`Không chọn được tùy chọn bắt buộc trên YouTube Studio (${selector}).`);
  }
  return false;
}

async function applySchedule(page, scheduleAt, pacing, { shouldStop, report }) {
  const target = new Date(scheduleAt);
  if (Number.isNaN(target.getTime())) {
    throw new Error(`Thời gian hẹn lịch YouTube không hợp lệ: "${scheduleAt}".`);
  }
  if (target.getTime() < Date.now() + 10 * 60 * 1000) {
    throw new Error(`Giờ hẹn lịch YouTube (${target.toLocaleString('vi-VN')}) phải ở tương lai ít nhất 10 phút.`);
  }

  // Round up to nearest 15-minute increment used by YouTube Studio TimePicker
  const rounded = new Date(target);
  const roundedMin = Math.ceil(rounded.getMinutes() / 15) * 15;
  rounded.setMinutes(roundedMin, 0, 0);

  const dayNum = rounded.getDate();
  const monthNum = rounded.getMonth() + 1;
  const yearNum = rounded.getFullYear();
  const hh = String(rounded.getHours()).padStart(2, '0');
  const mm = String(rounded.getMinutes()).padStart(2, '0');
  const expectedTime24 = `${hh}:${mm}`;

  // Expand "Lên lịch" / "Schedule" container and verify datepicker opens
  const dateTrigger = page.locator('ytcp-uploads-dialog #datepicker-trigger').first();
  const expandBtn = page.locator('ytcp-uploads-dialog #second-container-expand-button').first();
  report('youtube.schedule', `Chọn lên lịch xuất bản YouTube: ${expectedTime24} ngày ${String(dayNum).padStart(2, '0')}/${String(monthNum).padStart(2, '0')}/${yearNum}`);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await dateTrigger.isVisible().catch(() => false)) break;
    if (await expandBtn.isVisible().catch(() => false)) {
      await expandBtn.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })).catch(() => {});
      await cancellableSleep(randomInt(250, 500), { shouldStop });
      await expandBtn.click({ timeout: 8000, delay: randomInt(40, 100) }).catch(() => {});
      await cancellableSleep(randomInt(700, 1200), { shouldStop });
    }
  }

  // 1. Set Date via verified #datepicker-trigger + ytcp-date-picker input (auto-matching VI/EN locale format!)
  await dateTrigger.waitFor({ state: 'visible', timeout: 10000 });
  const currentTriggerText = (await dateTrigger.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  const isViLocale = /\bthg\b/i.test(currentTriggerText);
  const monthShortEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const formattedDate = isViLocale
    ? `${dayNum} thg ${monthNum}, ${yearNum}`
    : `${monthShortEn[monthNum - 1]} ${dayNum}, ${yearNum}`;

  if (currentTriggerText !== formattedDate) {
    await humanMoveAndClick(page, dateTrigger, pacing, { shouldStop, timeout: 6000 });
    await cancellableSleep(randomInt(500, 900), { shouldStop });

    const dateInput = page.locator('ytcp-date-picker input').first();
    await dateInput.waitFor({ state: 'visible', timeout: 6000 });
    await dateInput.click({ timeout: 5000 });
    await page.keyboard.press('Control+A');
    await cancellableSleep(randomInt(120, 260), { shouldStop });
    await humanTypeText(page, formattedDate, pacing, { shouldStop });
    await cancellableSleep(randomInt(200, 450), { shouldStop });
    await page.keyboard.press('Enter');
    await cancellableSleep(randomInt(500, 900), { shouldStop });
  }

  // 2. Set Time via verified #time-of-day-container input (supports both 24h and 12h locales)
  const timeInput = page.locator('ytcp-uploads-dialog #time-of-day-container input').first();
  await timeInput.waitFor({ state: 'visible', timeout: 10000 });
  const currentTimeVal = (await timeInput.inputValue().catch(() => '')).trim();
  const is12hLocale = /AM|PM/i.test(currentTimeVal);
  const h12 = rounded.getHours() % 12 || 12;
  const ampm = rounded.getHours() >= 12 ? 'PM' : 'AM';
  const expectedTime = is12hLocale ? `${h12}:${mm} ${ampm}` : expectedTime24;

  if (currentTimeVal !== expectedTime) {
    await humanMoveAndClick(page, timeInput, pacing, { shouldStop, timeout: 6000 });
    await cancellableSleep(randomInt(400, 800), { shouldStop });

    // Try clicking exact matching option in the dropdown listbox first; fallback to typing + Enter
    const optItem = page.locator('tp-yt-paper-listbox tp-yt-paper-item').filter({
      hasText: new RegExp(`^${expectedTime.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')
    }).first();
    if (await optItem.isVisible().catch(() => false)) {
      await optItem.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {});
      await humanMoveAndClick(page, optItem, pacing, { shouldStop, timeout: 5000 });
    } else {
      await page.keyboard.press('Control+A');
      await cancellableSleep(randomInt(100, 220), { shouldStop });
      await humanTypeText(page, expectedTime, pacing, { shouldStop });
      await cancellableSleep(randomInt(200, 400), { shouldStop });
      await page.keyboard.press('Enter');
    }
    await cancellableSleep(randomInt(400, 800), { shouldStop });
  }

  // 3. Verify applied date & time on YouTube Studio UI
  const appliedDate = (await dateTrigger.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  const appliedTime = (await timeInput.inputValue().catch(() => '')).trim();
  if (!appliedDate.includes(String(dayNum)) || !appliedDate.includes(String(yearNum))) {
    throw new Error(`Không khớp ngày hẹn lịch trên YouTube Studio (mong muốn "${formattedDate}", giao diện đang hiện "${appliedDate}").`);
  }
  if (appliedTime.toLowerCase() !== expectedTime.toLowerCase()) {
    throw new Error(`Không khớp giờ hẹn lịch trên YouTube Studio (mong muốn "${expectedTime}", giao diện đang hiện "${appliedTime}").`);
  }
  report('youtube.schedule.applied', `Đã thiết lập lịch YouTube Studio: ${appliedTime} · ${appliedDate}`);
  return { appliedDate, appliedTime, iso: rounded.toISOString() };
}

async function publishVideo(page, item, options = {}, callbacks = {}) {
  const pacing = options.pacing || {};
  const shouldStop = callbacks.shouldStop || (() => false);
  const report = callbacks.report || (() => {});
  const onTick = callbacks.onTick || null;
  const mode = options.publishModeOverride || item.publishMode || 'post';

  if (!fs.existsSync(item.videoPath)) {
    throw new Error(`Không tìm thấy file video: ${item.videoPath}`);
  }

  const yt = item.youtube || {};
  const titleText = String(yt.title || item.title || '').slice(0, 100).trim();
  const descText = String(yt.description ?? item.description ?? '').slice(0, 5000).trim();
  const tags = Array.isArray(yt.tags) ? yt.tags : [];
  const madeForKids = Boolean(yt.madeForKids);
  const alteredContent = Boolean(yt.alteredContent ?? item.aiGenerated);

  report('youtube.open', 'Mở YouTube Studio');
  if (!/studio\.youtube\.com\/channel\//i.test(page.url())) {
    await page.goto(STUDIO_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await page.bringToFront().catch(() => {});
  await cancellableSleep(randomInt(1500, 3000), { shouldStop });
  await assertReadySession(page);

  const fileInput = await openUploadDialog(page, pacing, shouldStop, report);
  report('youtube.upload.select', `Đang nạp file video: ${item.fileName}`);
  await setLocalInputFiles(page, fileInput, item.videoPath);

  // Wait for Step 1 Details editor to render
  const titleBox = page.locator('ytcp-uploads-dialog ytcp-video-title #textbox, ytcp-uploads-dialog #title-textarea #textbox').first();
  await titleBox.waitFor({ state: 'visible', timeout: 45000 });
  await cancellableSleep(randomInt(1200, 2200), { shouldStop });

  // Fill Title (with human typing & clear default filename)
  report('youtube.title', `Đang gõ tiêu đề YouTube Shorts (${titleText.length}/100 ký tự)…`);
  await clearAndTypeEditable(page, titleBox, titleText, pacing, shouldStop);
  await actionPause(pacing, { shouldStop, multiplier: 0.7 });

  // Fill Description (clears any channel default description!)
  const descBox = page.locator('ytcp-uploads-dialog ytcp-video-description #textbox, ytcp-uploads-dialog #description-textarea #textbox').first();
  if (await descBox.isVisible().catch(() => false)) {
    report('youtube.description', `Đang gõ mô tả & hashtag (${descText.length} ký tự) theo nhịp tay…`);
    await clearAndTypeEditable(page, descBox, descText, pacing, shouldStop);
    await actionPause(pacing, { shouldStop, multiplier: 0.7 });
  }

  // Verify Title was written properly
  const actualTitle = (await titleBox.innerText().catch(() => '')).replace(/\u200B/g, '').trim();
  if (!actualTitle) throw new Error('Không ghi được tiêu đề vào YouTube Studio.');

  // Select Made for Kids radio (required by YouTube — verify aria-checked="true"!)
  const kidsSelector = madeForKids
    ? 'tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_MFK"]'
    : 'tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]';
  report('youtube.audience', madeForKids ? 'Chọn: Nội dung dành cho trẻ em' : 'Chọn: Không dành cho trẻ em');
  await selectYoutubeRadio(page, kidsSelector, pacing, shouldStop, { required: true });

  // Expand "Hiện thêm / Show more" if we have Tags, Altered Content (AI), or Location
  if (tags.length > 0 || alteredContent || item.location) {
    const toggleMore = page.locator('ytcp-uploads-dialog #toggle-button').first();
    if (await toggleMore.isVisible().catch(() => false)) {
      report('youtube.settings.expand', 'Mở phần Hiện thêm (Thẻ từ khóa & Nội dung AI)');
      await toggleMore.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })).catch(() => {});
      await cancellableSleep(randomInt(250, 500), { shouldStop });
      await toggleMore.click({ timeout: 8000, delay: randomInt(40, 100) }).catch(() => {});
      await cancellableSleep(randomInt(600, 1100), { shouldStop });
    }

    // Altered / AI content radio (verified)
    const aiSelector = alteredContent
      ? 'tp-yt-paper-radio-button[name="VIDEO_HAS_ALTERED_CONTENT_YES"]'
      : 'tp-yt-paper-radio-button[name="VIDEO_HAS_ALTERED_CONTENT_NO"]';
    await selectYoutubeRadio(page, aiSelector, pacing, shouldStop, { required: false });

    // Tags
    if (tags.length > 0) {
      const tagInput = page.locator('ytcp-uploads-dialog ytcp-free-text-chip-bar input#text-input, ytcp-uploads-dialog input#text-input').first();
      if (await tagInput.isVisible().catch(() => false)) {
        report('youtube.tags', `Đang nhập ${tags.length} thẻ từ khóa YouTube…`);
        await tagInput.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' })).catch(() => {});
        await cancellableSleep(randomInt(220, 450), { shouldStop });
        await tagInput.click({ timeout: 8000 });
        for (const tag of tags) {
          if (shouldStop()) throw makeStopError();
          await humanTypeText(page, tag, pacing, { shouldStop });
          await page.keyboard.press('Enter');
          await cancellableSleep(randomInt(180, 420), { shouldStop });
        }
      }
    }
  }

  // Wait for upload to complete before advancing to Visibility
  const uploadState = await waitForUploadComplete(page, { shouldStop, report });
  const videoUrl = uploadState.videoUrl;

  // Advance Step 1 -> Step 2 (Elements) -> Step 3 (Checks) -> Step 4 (Visibility), verifying each step!
  const nextBtn = page.locator('ytcp-uploads-dialog #next-button').first();
  const visibilityMarker = page.locator('ytcp-uploads-dialog #done-button, ytcp-uploads-dialog #second-container-expand-button, ytcp-uploads-dialog tp-yt-paper-radio-button[name="PUBLIC"]').first();
  const stepLabels = [
    ['youtube.step.elements', 'Chuyển sang bước Thành phần video'],
    ['youtube.step.checks', 'Chuyển sang bước Kiểm tra bản quyền'],
    ['youtube.step.visibility', 'Chuyển sang bước Chế độ hiển thị']
  ];
  let checksResult = 'skipped';
  for (let stepIdx = 0; stepIdx < stepLabels.length; stepIdx++) {
    if (await visibilityMarker.isVisible().catch(() => false)) break;
    // Wait until Next button is enabled; if stuck on Step 1, re-assert Made for Kids radio
    for (let w = 0; w < 10; w++) {
      const disabled = await nextBtn.evaluate(e => e.disabled || e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('disabled')).catch(() => false);
      if (!disabled) break;
      if (stepIdx === 0) await selectYoutubeRadio(page, kidsSelector, pacing, shouldStop, { required: false });
      await cancellableSleep(500, { shouldStop });
    }
    const [stage, msg] = stepLabels[stepIdx];
    report(stage, msg);
    await nextBtn.click({ timeout: 10000, delay: randomInt(40, 110) });
    await cancellableSleep(randomInt(700, 1300), { shouldStop });
    if (stepIdx === 1) {
      checksResult = await waitForChecksIfEnabled(page, item, { shouldStop, report });
    }
  }

  // Confirm we actually reached Visibility step
  await visibilityMarker.waitFor({ state: 'visible', timeout: 15000 });

  // Select Visibility or Schedule
  let appliedSchedule = null;
  if (mode === 'schedule' || (mode === 'dry_run' && item.scheduleAt)) {
    appliedSchedule = await applySchedule(page, item.scheduleAt, pacing, { shouldStop, report });
  } else {
    const visName = item.visibility === 'private' ? 'PRIVATE' : item.visibility === 'unlisted' ? 'UNLISTED' : 'PUBLIC';
    report('youtube.visibility', `Chọn chế độ hiển thị: ${visName}`);
    await selectYoutubeRadio(page, `tp-yt-paper-radio-button[name="${visName}"]`, pacing, shouldStop, { required: true });
  }

  report('youtube.review', 'Dừng xem lại thông tin video tự nhiên trước khi xuất bản…');
  await humanReviewBrowse(page, pacing, { shouldStop, onTick });

  if (mode === 'draft') {
    report('youtube.draft', 'Đóng hộp thoại để lưu thành bản nháp (Draft) trên YouTube Studio…');
    const closeBtn = page.locator('ytcp-uploads-dialog #ytcp-uploads-dialog-close-button').first();
    await humanMoveAndClick(page, closeBtn, pacing, { shouldStop, timeout: 8000 });
    await cancellableSleep(randomInt(1200, 2000), { shouldStop });
    return {
      mode: 'draft',
      publishedAt: new Date().toISOString(),
      title: actualTitle,
      videoUrl,
      checksResult,
      pageUrl: page.url()
    };
  }

  if (mode === 'dry_run') {
    report('youtube.dry_run', 'Chạy thử (Dry run) hoàn tất — không bấm Xuất bản.');
    const closeBtn = page.locator('ytcp-uploads-dialog #ytcp-uploads-dialog-close-button').first();
    await humanMoveAndClick(page, closeBtn, pacing, { shouldStop, timeout: 8000 }).catch(() => {});
    await cancellableSleep(randomInt(1200, 2000), { shouldStop });
    let deletedDraft = false;
    if (options.discardOnDryRun !== false && videoUrl) {
      report('youtube.dry_run.cleanup', 'Đang xóa bản nháp chạy thử khỏi YouTube Studio…');
      deletedDraft = await deleteDraftByVideoUrl(page, videoUrl, pacing, shouldStop).catch(() => false);
    }
    return {
      mode: 'dry_run',
      publishedAt: new Date().toISOString(),
      title: actualTitle,
      descriptionLength: descText.length,
      tagsCount: tags.length,
      appliedSchedule,
      videoUrl,
      deletedDraft,
      checksResult,
      pageUrl: page.url()
    };
  }

  // Publish / Save / Schedule
  const doneBtn = page.locator('ytcp-uploads-dialog #done-button').first();
  await doneBtn.waitFor({ state: 'visible', timeout: 15000 });
  report('youtube.submit', mode === 'schedule' ? 'Bấm Lên lịch xuất bản YouTube Shorts…' : 'Bấm Xuất bản YouTube Shorts…');
  await humanMoveAndClick(page, doneBtn, pacing, { shouldStop, timeout: 15000 });

  // Wait for published confirmation modal (ytcp-video-share-dialog) or upload dialog closing
  const started = Date.now();
  let finalUrl = videoUrl;
  while (Date.now() - started < 60000) {
    if (shouldStop()) throw makeStopError();
    const shareDialog = page.locator('ytcp-video-share-dialog').first();
    if (await shareDialog.isVisible().catch(() => false)) {
      const shareLink = await shareDialog.locator('a[href*="youtu.be"], a[href*="youtube.com"]').first().getAttribute('href').catch(() => null);
      if (shareLink) finalUrl = shareLink;
      const closeShare = shareDialog.locator('#close-button').first();
      if (await closeShare.isVisible().catch(() => false)) {
        await cancellableSleep(randomInt(800, 1500), { shouldStop });
        await humanMoveAndClick(page, closeShare, pacing, { shouldStop, timeout: 6000 }).catch(() => {});
      }
      report('youtube.done', mode === 'schedule'
        ? `Đã lên lịch YouTube Shorts thành công (${appliedSchedule?.appliedTime || ''} · ${appliedSchedule?.appliedDate || ''})${finalUrl ? ` · ${finalUrl}` : ''}.`
        : `Đã xuất bản YouTube Shorts thành công${finalUrl ? `: ${finalUrl}` : ''}.`);
      return {
        mode,
        publishedAt: new Date().toISOString(),
        title: actualTitle,
        videoUrl: finalUrl,
        appliedSchedule,
        checksResult,
        confirmedBy: 'share_dialog',
        pageUrl: page.url()
      };
    }
    // Check if YouTube showed "Still checking..." confirmation dialog -> click Publish anyway
    const publishAnyway = page.locator('ytcp-prechecks-warning-dialog #publish-anyway-button, ytcp-button').filter({
      hasText: /^(Publish anyway|Vẫn xuất bản)$/i
    }).first();
    if (await publishAnyway.isVisible().catch(() => false)) {
      report('youtube.submit.confirm', 'Xác nhận Vẫn xuất bản trên hộp thoại YouTube');
      await humanMoveAndClick(page, publishAnyway, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
      continue;
    }
    const dialogGone = !(await page.locator('ytcp-uploads-dialog').first().isVisible().catch(() => false));
    if (dialogGone) {
      report('youtube.done', mode === 'schedule'
        ? `Đã lên lịch YouTube Shorts thành công (${appliedSchedule?.appliedTime || ''} · ${appliedSchedule?.appliedDate || ''})${finalUrl ? ` · ${finalUrl}` : ''}.`
        : `Đã xuất bản YouTube Shorts thành công${finalUrl ? `: ${finalUrl}` : ''}.`);
      return {
        mode,
        publishedAt: new Date().toISOString(),
        title: actualTitle,
        videoUrl: finalUrl,
        appliedSchedule,
        checksResult,
        confirmedBy: 'dialog_closed',
        pageUrl: page.url()
      };
    }
    await cancellableSleep(1200, { shouldStop });
  }

  throw new Error('Chưa thấy xác nhận hoàn tất sau khi bấm Xuất bản trên YouTube Studio. Hãy kiểm tra kênh để tránh đăng trùng.');
}

module.exports = {
  platform: 'youtube',
  STUDIO_URL,
  checkSession,
  publishVideo,
  deleteDraftByVideoUrl,
  detectCaptchaOrChallenge,
  detectLoginRequired
};
