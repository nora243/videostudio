const fs = require('node:fs');
const { urls } = require('./service-urls.cjs');
const { setLocalInputFiles, setFileChooserLocalFiles } = require('./cdp-file-input.cjs');
const {
  makeStopError,
  randomInt,
  cancellableSleep,
  actionPause,
  humanMoveAndClick,
  humanTypeText,
  humanReviewBrowse
} = require('./human-pacing.cjs');

const REELS_CREATE_URL = 'https://www.facebook.com/reels/create';
const DEFAULT_ASSET_ID = '392477331111007';
const DEFAULT_PAGE_NAME = 'Xưởng Gấu Bông';
const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildComposerUrl() {
  return urls.facebook || REELS_CREATE_URL;
}

function makeCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function extractActiveAccountName(text) {
  const s = String(text || '').replace(/[\u200B\s]+/g, ' ').trim();
  if (!s) return null;
  const vi = /^(.+?)\s+ơi,\s*bạn đang nghĩ gì/i.exec(s);
  if (vi && vi[1].trim()) return vi[1].trim();
  const en = /what['’]s on your mind,\s*(.+?)\??$/i.exec(s);
  if (en && en[1].trim()) return en[1].trim();
  return null;
}

function formatDateForSample(target, sampleDateStr = '') {
  const day = target.getDate();
  const moIdx = target.getMonth();
  const monthNum = moIdx + 1;
  const dd = String(day).padStart(2, '0');
  const mm = String(monthNum).padStart(2, '0');
  const yyyy = String(target.getFullYear());
  const sample = String(sampleDateStr || '').trim();

  if (/\bthg\b/i.test(sample)) {
    return `${day} thg ${monthNum}, ${yyyy}`;
  }
  if (/^[A-Za-z]{3}\s+\d{1,2},?\s+\d{4}$/.test(sample)) {
    return `${MONTH_SHORT_EN[moIdx]} ${day}, ${yyyy}`;
  }
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(sample)) {
    return `${dd}/${mm}/${yyyy}`;
  }
  return `${day} ${MONTH_SHORT_EN[moIdx]}, ${yyyy}`;
}

async function detectCheckpointOrCaptcha(page) {
  const url = page.url();
  if (/\/checkpoint\b|\/two_step_verification\b/i.test(url)) return true;
  return page.evaluate(() => {
    const text = (document.body?.innerText || '').slice(0, 2500);
    return /Enter the code|Security Check|Kiểm tra bảo mật|Xác nhận danh tính|CAPTCHA/i.test(text);
  }).catch(() => false);
}

async function detectLoginRequired(page) {
  const url = page.url();
  if (/facebook\.com\/login/i.test(url)) return true;
  return page.evaluate(() => {
    const hasComposer = Boolean(
      document.querySelector('input[type="file"][accept*="video" i]') ||
      document.querySelector('[role="textbox"]') ||
      [...document.querySelectorAll('[role="button"], button')].some(b => /Thêm video|Add video/i.test(b.innerText || ''))
    );
    if (hasComposer) return false;
    const text = (document.body?.innerText || '').slice(0, 2500);
    return /Log in to Facebook|Đăng nhập Facebook|Log in with Facebook|Đăng nhập bằng Facebook/i.test(text);
  }).catch(() => false);
}

async function assertReadySession(page) {
  if (await detectCheckpointOrCaptcha(page)) {
    throw makeCodedError(
      'CAPTCHA_REQUIRED',
      'Facebook đang yêu cầu xác minh bảo mật. Hãy xác minh thủ công trên trình duyệt rồi bấm Tiếp tục.'
    );
  }
  if (await detectLoginRequired(page)) {
    throw makeCodedError(
      'FACEBOOK_LOGIN_REQUIRED',
      'Profile chưa đăng nhập Facebook. Hãy bấm "Đăng nhập sạch" để đăng nhập và chuyển sang Fanpage rồi thử lại.'
    );
  }
}

async function readActiveAccountName(page) {
  const label = await page.evaluate(() => {
    const tb = document.querySelector('[role="textbox"]');
    if (!tb) return '';
    return tb.getAttribute('aria-label') || tb.getAttribute('aria-placeholder') || '';
  }).catch(() => '');
  return extractActiveAccountName(label);
}

async function checkSession(page, { navigate = true } = {}) {
  const targetUrl = buildComposerUrl();
  if (navigate || !/www\.facebook\.com\/reels\/create/i.test(page.url())) {
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await page.bringToFront().catch(() => {});
  for (let i = 0; i < 26; i++) {
    if (await detectCheckpointOrCaptcha(page)) {
      return { ok: false, code: 'CAPTCHA_REQUIRED', message: 'Facebook yêu cầu xác minh bảo mật trên trình duyệt.', url: page.url() };
    }
    if (await detectLoginRequired(page)) {
      return { ok: false, code: 'FACEBOOK_LOGIN_REQUIRED', message: 'Chưa đăng nhập Facebook trên profile này.', url: page.url() };
    }
    const state = await page.evaluate(() => {
      const hasFileInput = Boolean(document.querySelector('input[type="file"][accept*="video" i]'));
      const tb = document.querySelector('[role="textbox"]');
      const hasTextbox = Boolean(tb && tb.getBoundingClientRect().width > 0);
      const hasAddBtn = [...document.querySelectorAll('[role="button"], button')].some(b => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && /Thêm video|Add video/i.test(b.innerText || '');
      });
      const tbLabel = tb ? (tb.getAttribute('aria-label') || tb.getAttribute('aria-placeholder') || '') : '';
      return { ready: hasFileInput || hasTextbox || hasAddBtn, tbLabel };
    }).catch(() => ({ ready: false, tbLabel: '' }));
    if (state.ready) {
      const account = extractActiveAccountName(state.tbLabel) || DEFAULT_PAGE_NAME;
      return { ok: true, url: page.url(), account };
    }
    await new Promise(r => setTimeout(r, 750));
  }
  return { ok: false, code: 'FACEBOOK_NOT_READY', message: 'Trang tạo thước phim (facebook.com/reels/create) chưa sẵn sàng. Hãy kiểm tra cửa sổ trình duyệt.', url: page.url() };
}

async function uploadVideoFile(page, videoPath, pacing, { shouldStop, report }) {
  const videoInput = page.locator('input[type="file"][accept*="video" i]').first();
  if (await videoInput.count() > 0) {
    await setLocalInputFiles(page, videoInput, videoPath);
    return;
  }
  const addBtn = page.locator('[role="button"], button').filter({ hasText: /Thêm video|Add video/i }).first();
  await addBtn.waitFor({ state: 'visible', timeout: 25000 });
  report('facebook.upload.click', 'Bấm Thêm video trên Facebook Reels');
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser', { timeout: 15000 }),
    humanMoveAndClick(page, addBtn, pacing, { shouldStop, timeout: 10000 })
  ]);
  await setFileChooserLocalFiles(page, chooser, videoPath);
}

async function waitForUploadComplete(page, { shouldStop, report, timeoutMs = 10 * 60 * 1000 }) {
  const started = Date.now();
  let lastPct = '';
  while (Date.now() - started < timeoutMs) {
    if (shouldStop()) throw makeStopError();
    await assertReadySession(page);
    const info = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const failed = /Tải lên không thành công|Upload failed|Couldn't upload/i.test(text);
      const pctMatch = text.match(/\b(\d{1,3})%/);
      const nextCandidates = [
        ...document.querySelectorAll('[role="button"][aria-label="Tiếp"], [role="button"][aria-label="Next"]')
      ];
      const fallbackNext = [...document.querySelectorAll('[role="button"], button')]
        .filter(b => /^(Tiếp|Next)$/i.test((b.innerText || '').trim()));
      const list = nextCandidates.length ? nextCandidates : fallbackNext;
      const nextBtn = list[list.length - 1];
      const nextEnabled = Boolean(
        nextBtn && !nextBtn.disabled && nextBtn.getAttribute('aria-disabled') !== 'true'
      );
      const uploadedMarker = /File phương tiện đã tải lên|Thay file phương tiện|Media uploaded|Replace media/i.test(text);
      const hasVideo = Boolean(document.querySelector('video'));
      return { failed, pct: pctMatch?.[1] || '', nextEnabled, uploadedMarker, hasVideo };
    }).catch(() => ({}));

    if (info.failed) throw new Error('Facebook báo lỗi khi tải video lên.');
    if (info.pct && info.pct !== lastPct) {
      lastPct = info.pct;
      report('facebook.upload.progress', `Tải lên Facebook Reels: ${info.pct}%`);
    }
    if (info.nextEnabled && (info.uploadedMarker || info.hasVideo)) {
      return info.pct || '100';
    }
    await cancellableSleep(1500, { shouldStop });
  }
  throw new Error('Quá thời gian chờ tải video lên Facebook (10 phút).');
}

async function fillCaption(page, item, pacing, { shouldStop, report }) {
  const caption = item.captionPreview || item.description || '';
  if (!caption) return;

  const textbox = page.locator(
    '[role="textbox"][aria-label*="Mô tả" i], [role="textbox"][aria-label*="Describe" i], [role="textbox"][aria-label*="nghĩ gì" i], [role="textbox"][contenteditable="true"]'
  ).first();
  await textbox.waitFor({ state: 'visible', timeout: 15000 });
  await textbox.scrollIntoViewIfNeeded().catch(() => {});
  await humanMoveAndClick(page, textbox, pacing, { shouldStop, timeout: 10000 });

  await page.keyboard.press('Control+A');
  await cancellableSleep(randomInt(120, 240), { shouldStop });
  await page.keyboard.press('Backspace');
  await cancellableSleep(randomInt(180, 360), { shouldStop });

  report('facebook.caption', `Đang gõ mô tả & hashtag Facebook Reels (${caption.length} ký tự) theo nhịp tay…`);
  await humanTypeText(page, caption, pacing, { shouldStop });
  await actionPause(pacing, { shouldStop, multiplier: 0.7 });

  const actual = (await textbox.innerText().catch(() => '')).replace(/\u200B/g, '').trim();
  if (!actual) {
    throw new Error('Không ghi được mô tả vào ô nội dung trên facebook.com/reels/create.');
  }
}

async function clickNextToSettings(page, pacing, { shouldStop, report }) {
  let nextBtn = page.locator('[role="button"][aria-label="Tiếp"], [role="button"][aria-label="Next"]').last();
  if (!(await nextBtn.isVisible().catch(() => false))) {
    nextBtn = page.locator('[role="button"], button').filter({ hasText: /^(Tiếp|Next)$/i }).last();
  }
  await nextBtn.waitFor({ state: 'visible', timeout: 15000 });

  for (let i = 0; i < 20; i++) {
    if (shouldStop()) throw makeStopError();
    const disabled = await nextBtn.evaluate(e => e.disabled || e.getAttribute('aria-disabled') === 'true').catch(() => true);
    if (!disabled) break;
    await cancellableSleep(1000, { shouldStop });
  }

  report('facebook.step', 'Chuyển sang bước Cài đặt (Settings)');
  await nextBtn.scrollIntoViewIfNeeded().catch(() => {});
  await cancellableSleep(randomInt(250, 550), { shouldStop });
  await nextBtn.click({ timeout: 10000, delay: randomInt(45, 110) });

  for (let i = 0; i < 15; i++) {
    if (shouldStop()) throw makeStopError();
    const ready = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      if (/Thêm nhãn AI|Add AI label|Đối tượng của bài viết|Who can see|Remix và sử dụng âm thanh gốc/i.test(text)) return true;
      return Boolean(document.querySelector('[role="button"][aria-label="Đăng"], [role="button"][aria-label="Post"]'));
    }).catch(() => false);
    if (ready) break;
    await cancellableSleep(600, { shouldStop });
  }
}

async function applyAiLabel(page, aiGenerated, pacing, { shouldStop, report }) {
  const desired = Boolean(aiGenerated);
  const aiRow = page.locator('div[role="switch"], [role="switch"]').filter({
    hasText: /Thêm nhãn AI|Add AI label|Nhãn AI|AI label|AI info/i
  }).first();
  const directInput = page.locator(
    'input[role="switch"][aria-label*="nhãn AI" i], input[role="switch"][aria-label*="AI label" i]'
  ).first();

  let foundRow = false;
  let foundDirect = false;
  const started = Date.now();
  while (Date.now() - started < 6000) {
    if (shouldStop()) throw makeStopError();
    if (await aiRow.isVisible().catch(() => false)) {
      foundRow = true;
      break;
    }
    if (await directInput.isVisible().catch(() => false)) {
      foundDirect = true;
      break;
    }
    await cancellableSleep(300, { shouldStop });
  }

  if (!foundRow && !foundDirect) {
    if (desired) {
      throw new Error('Không tìm thấy công tắc "Thêm nhãn AI" trên trang facebook.com/reels/create.');
    }
    return { applied: false, enabled: false };
  }

  const targetInput = foundRow
    ? aiRow.locator('input[role="switch"], input[type="checkbox"]').first()
    : directInput;
  const hasChildInput = foundDirect || (await targetInput.count().catch(() => 0)) > 0;

  const readState = async () => {
    if (hasChildInput) {
      const checked = await targetInput.isChecked().catch(() => null);
      if (checked !== null) return checked;
      const aria = await targetInput.getAttribute('aria-checked').catch(() => null);
      if (aria !== null) return aria === 'true';
    }
    if (foundRow) {
      const aria = await aiRow.getAttribute('aria-checked').catch(() => null);
      return aria === 'true';
    }
    return false;
  };

  let current = await readState();
  if (current === desired) {
    if (desired) report('facebook.ai_label', 'Công tắc "Thêm nhãn AI" đã được bật.');
    return { applied: true, enabled: desired };
  }

  report('facebook.ai_label', desired ? 'Bật công tắc "Thêm nhãn AI" trên Facebook Reels' : 'Tắt công tắc "Thêm nhãn AI" trên Facebook Reels');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (shouldStop()) throw makeStopError();
    if (foundRow) await aiRow.scrollIntoViewIfNeeded().catch(() => {});
    else await targetInput.scrollIntoViewIfNeeded().catch(() => {});

    if (attempt === 0) {
      const clickTarget = hasChildInput ? targetInput : aiRow;
      await humanMoveAndClick(page, clickTarget, pacing, { shouldStop, timeout: 6000 }).catch(() => {});
    } else if (attempt === 1) {
      const clickTarget = hasChildInput ? targetInput : aiRow;
      await clickTarget.click({ timeout: 6000 }).catch(() => {});
    } else {
      if (foundRow) {
        await aiRow.click({ force: true, timeout: 6000 }).catch(() => {});
      }
      if ((await readState()) !== desired && hasChildInput) {
        await targetInput.click({ force: true, timeout: 6000 }).catch(() => {});
      }
    }

    await cancellableSleep(randomInt(350, 700), { shouldStop });
    current = await readState();
    if (current === desired) {
      return { applied: true, enabled: desired };
    }
  }

  throw new Error(`Không thể ${desired ? 'bật' : 'tắt'} công tắc "Thêm nhãn AI" trên Facebook Reels.`);
}

async function applySchedule(page, scheduleAt, pacing, { shouldStop, report }) {
  const target = new Date(scheduleAt);
  if (Number.isNaN(target.getTime())) {
    throw new Error(`Thời gian hẹn lịch Facebook không hợp lệ: "${scheduleAt}".`);
  }
  const now = Date.now();
  const minMs = 20 * 60 * 1000;
  const maxMs = 29 * 24 * 60 * 60 * 1000;
  if (target.getTime() < now + minMs) {
    throw new Error(`Giờ hẹn lịch Facebook (${target.toLocaleString('vi-VN')}) phải cách hiện tại ít nhất 20 phút.`);
  }
  if (target.getTime() > now + maxMs) {
    throw new Error(`Giờ hẹn lịch Facebook (${target.toLocaleString('vi-VN')}) vượt quá giới hạn tối đa 29 ngày.`);
  }

  const dd = String(target.getDate()).padStart(2, '0');
  const mo = String(target.getMonth() + 1).padStart(2, '0');
  const yyyy = String(target.getFullYear());
  const hh = String(target.getHours()).padStart(2, '0');
  const mm = String(target.getMinutes()).padStart(2, '0');

  const schedBtn = page.locator('[role="button"], button').filter({ hasText: /^(Lên lịch|Schedule)$/i }).first();
  try {
    await schedBtn.waitFor({ state: 'visible', timeout: 8000 });
  } catch {
    throw new Error('Không thấy nút "Lên lịch" trên facebook.com/reels/create. Hãy đảm bảo profile Facebook đã chuyển sang Fanpage cần đăng.');
  }

  report('facebook.schedule', `Mở hộp thoại lên lịch Facebook Reels: ${hh}:${mm} ngày ${dd}/${mo}/${yyyy}`);
  await schedBtn.scrollIntoViewIfNeeded().catch(() => {});
  await humanMoveAndClick(page, schedBtn, pacing, { shouldStop, timeout: 8000 });

  // Note: [role="dialog"] only wraps the modal header on facebook.com/reels/create,
  // so query the radio and combobox inputs directly on page.
  const laterRadio = page.locator('input[type="radio"][value="SCHEDULE_FOR_LATER"]').first();
  await laterRadio.waitFor({ state: 'visible', timeout: 10000 });
  if (!(await laterRadio.isChecked().catch(() => false))) {
    await laterRadio.click({ force: true, timeout: 6000 });
    await cancellableSleep(randomInt(350, 700), { shouldStop });
  }

  const comboInputs = page.locator('input[type="text"][role="combobox"]');
  const dateInput = comboInputs.nth(0);
  const timeInput = comboInputs.nth(1);
  await dateInput.waitFor({ state: 'visible', timeout: 10000 });
  await timeInput.waitFor({ state: 'visible', timeout: 10000 });

  const initialDate = (await dateInput.inputValue().catch(() => '')).trim();
  const initialTime = (await timeInput.inputValue().catch(() => '')).trim();
  const dateStr = formatDateForSample(target, initialDate);

  const is12h = /\b(AM|PM)\b/i.test(initialTime);
  const h12 = target.getHours() % 12 || 12;
  const ampm = target.getHours() >= 12 ? 'PM' : 'AM';
  const timeStr = is12h ? `${String(h12).padStart(2, '0')}:${mm} ${ampm}` : `${hh}:${mm}`;

  await humanMoveAndClick(page, dateInput, pacing, { shouldStop, timeout: 6000 });
  await page.keyboard.press('Control+A');
  await cancellableSleep(randomInt(120, 240), { shouldStop });
  await humanTypeText(page, dateStr, pacing, { shouldStop });
  await page.keyboard.press('Enter');
  await cancellableSleep(randomInt(400, 750), { shouldStop });

  await humanMoveAndClick(page, timeInput, pacing, { shouldStop, timeout: 6000 });
  await page.keyboard.press('Control+A');
  await cancellableSleep(randomInt(120, 240), { shouldStop });
  await humanTypeText(page, timeStr, pacing, { shouldStop });
  await page.keyboard.press('Enter');
  await cancellableSleep(randomInt(400, 750), { shouldStop });

  const appliedDate = (await dateInput.inputValue().catch(() => '')).trim();
  const appliedTime = (await timeInput.inputValue().catch(() => '')).trim();

  if (!appliedDate.includes(String(target.getDate())) || !appliedDate.includes(yyyy)) {
    throw new Error(`Không khớp ngày hẹn lịch Facebook (mong muốn "${dateStr}", giao diện đang hiện "${appliedDate}").`);
  }
  const timeOk = is12h
    ? appliedTime.toUpperCase() === timeStr.toUpperCase() || appliedTime.toUpperCase() === `${h12}:${mm} ${ampm}`
    : appliedTime === `${hh}:${mm}` || appliedTime === `${target.getHours()}:${mm}`;
  if (!timeOk) {
    throw new Error(`Không khớp giờ hẹn lịch Facebook (mong muốn "${timeStr}", giao diện đang hiện "${appliedTime}").`);
  }

  const doneBtn = page.locator('[role="button"], button').filter({ hasText: /^(Xong|Done)$/i }).last();
  await doneBtn.waitFor({ state: 'visible', timeout: 8000 });
  await humanMoveAndClick(page, doneBtn, pacing, { shouldStop, timeout: 6000 });
  await laterRadio.waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
  await cancellableSleep(randomInt(400, 800), { shouldStop });

  report('facebook.schedule.applied', `Đã thiết lập lịch Facebook Reels: ${appliedTime} · ${appliedDate}`);
  return { appliedDate, appliedTime, iso: target.toISOString() };
}

async function waitForSubmitConfirmation(page, mode, pacing, { shouldStop, report, timeoutMs = 60000 }) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (shouldStop()) throw makeStopError();
    if (await detectCheckpointOrCaptcha(page)) {
      throw makeCodedError('CAPTCHA_REQUIRED', 'Facebook yêu cầu xác minh bảo mật khi đăng Reels.');
    }
    const status = await page.evaluate(() => {
      const url = location.href;
      const leftComposer = !/\/reels\/create\b/i.test(url);
      const text = document.body?.innerText || '';
      const success = /Đã lên lịch(?: đăng)?|Thước phim của bạn đã được (?:lên lịch|đăng|lưu)|Đã chia sẻ(?: ngay)? thước phim|Đã lưu(?: làm)? bản nháp|Your reel (?:has been|is) (?:scheduled|posted|shared|saved)|Reel scheduled|Saved as draft/i.test(text);
      const err = /Không thể lên lịch|Không thể đăng|Couldn't schedule|Couldn't post|Something went wrong|Đã xảy ra lỗi/i.test(text);
      return { url, leftComposer, success, err };
    }).catch(() => ({}));

    if (status.err) throw new Error('Facebook báo lỗi khi lưu/đăng/lên lịch Reels.');
    if (status.leftComposer || status.success) {
      report('facebook.confirm', 'Facebook đã xác nhận hoàn tất.');
      return { confirmedBy: status.leftComposer ? 'redirect' : 'toast', url: page.url() };
    }
    await cancellableSleep(1200, { shouldStop });
  }
  throw new Error(`Chưa thấy xác nhận hoàn tất sau khi bấm ${mode === 'schedule' ? 'Lên lịch đăng bài' : mode === 'draft' ? 'Lưu làm bản nháp' : 'Đăng'} trên Facebook.`);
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

  const fb = item.facebook || {};
  const assetId = fb.assetId || DEFAULT_ASSET_ID;
  const fallbackPageName = fb.pageName || DEFAULT_PAGE_NAME;
  const composerUrl = buildComposerUrl();

  const dialogHandler = dialog => { dialog.accept().catch(() => {}); };
  page.on('dialog', dialogHandler);

  try {
    report('facebook.open', `Mở Facebook Reels Composer (${composerUrl})`);
    await page.goto(composerUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.bringToFront().catch(() => {});
    await cancellableSleep(randomInt(2000, 3500), { shouldStop });
    await assertReadySession(page);

    const activeAccount = await readActiveAccountName(page);
    const pageName = activeAccount || fallbackPageName;
    report('facebook.page', `Tài khoản / Fanpage đang hoạt động trên Facebook: ${pageName}`);

    // Step 1: Upload video & write caption/hashtags
    report('facebook.upload.select', `Đang nạp file video: ${item.fileName}`);
    await uploadVideoFile(page, item.videoPath, pacing, { shouldStop, report });
    await waitForUploadComplete(page, { shouldStop, report });
    await actionPause(pacing, { shouldStop });

    await fillCaption(page, item, pacing, { shouldStop, report });
    await actionPause(pacing, { shouldStop });

    // Step 1 -> Step 2 (Cài đặt / Settings)
    await clickNextToSettings(page, pacing, { shouldStop, report });
    await actionPause(pacing, { shouldStop });

    // Apply AI label switch on Step 2
    const aiLabel = await applyAiLabel(page, item.aiGenerated, pacing, { shouldStop, report });
    await actionPause(pacing, { shouldStop });

    let appliedSchedule = null;
    if (mode === 'schedule' || (mode === 'dry_run' && item.scheduleAt)) {
      appliedSchedule = await applySchedule(page, item.scheduleAt, pacing, { shouldStop, report });
    }

    report('facebook.review', 'Dừng xem lại thước phim tự nhiên trước khi gửi…');
    await humanReviewBrowse(page, pacing, { shouldStop, onTick });

    if (mode === 'dry_run') {
      report('facebook.dry_run', 'Chạy thử (Dry run) hoàn tất — không bấm Đăng / Lên lịch đăng bài.');
      if (options.discardOnDryRun !== false) {
        await page.goto('https://www.facebook.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      }
      return {
        mode: 'dry_run',
        publishedAt: new Date().toISOString(),
        pageName,
        assetId,
        aiGenerated: aiLabel.enabled,
        captionLength: (item.captionPreview || '').length,
        appliedSchedule,
        pageUrl: page.url()
      };
    }

    let submitBtn;
    if (mode === 'draft') {
      submitBtn = page.locator('[role="button"][aria-label="Lưu làm bản nháp"], [role="button"][aria-label="Save as draft"]').first();
    } else if (mode === 'schedule') {
      const exact = page.locator(
        '[role="button"][aria-label="Lên lịch đăng bài"], [role="button"][aria-label="Schedule post"], [role="button"][aria-label="Schedule reel"], [role="button"][aria-label="Schedule"]'
      ).last();
      submitBtn = (await exact.isVisible().catch(() => false))
        ? exact
        : page.locator('[role="button"], button').filter({ hasText: /^(Lên lịch đăng bài|Lên lịch|Schedule post|Schedule reel|Schedule)$/i }).last();
    } else {
      const exact = page.locator('[role="button"][aria-label="Đăng"], [role="button"][aria-label="Post"]').last();
      submitBtn = (await exact.isVisible().catch(() => false))
        ? exact
        : page.locator('[role="button"], button').filter({ hasText: /^(Đăng|Post|Chia sẻ|Share)$/i }).last();
    }

    await submitBtn.waitFor({ state: 'visible', timeout: 15000 });
    report(
      'facebook.submit',
      mode === 'schedule'
        ? 'Bấm Lên lịch đăng bài Facebook Reels…'
        : mode === 'draft'
          ? 'Bấm Lưu làm bản nháp…'
          : 'Bấm Đăng Facebook Reels…'
    );
    await humanMoveAndClick(page, submitBtn, pacing, { shouldStop, timeout: 15000 });

    const confirmation = await waitForSubmitConfirmation(page, mode, pacing, { shouldStop, report });
    report('facebook.done', mode === 'schedule'
      ? `Đã lên lịch Facebook Reels thành công (${appliedSchedule?.appliedTime || ''} · ${appliedSchedule?.appliedDate || ''}).`
      : mode === 'draft'
        ? 'Đã lưu bản nháp Facebook Reels.'
        : 'Đã đăng Facebook Reels thành công.');

    return {
      mode,
      publishedAt: new Date().toISOString(),
      pageName,
      assetId,
      aiGenerated: aiLabel.enabled,
      appliedSchedule,
      confirmedBy: confirmation.confirmedBy,
      pageUrl: confirmation.url
    };
  } finally {
    page.off('dialog', dialogHandler);
  }
}

module.exports = {
  platform: 'facebook',
  DEFAULT_ASSET_ID,
  DEFAULT_PAGE_NAME,
  buildComposerUrl,
  extractActiveAccountName,
  formatDateForSample,
  checkSession,
  publishVideo,
  detectCheckpointOrCaptcha,
  detectLoginRequired
};
