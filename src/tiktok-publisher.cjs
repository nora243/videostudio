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

const UPLOAD_URL = urls.tiktok;

const VISIBILITY_PATTERNS = {
  public: /^(Everyone|Mọi người|Public|Công khai)\b/i,
  friends: /^(Friends|Bạn bè)\b/i,
  private: /^(Only you|Chỉ mình tôi|Private|Riêng tư)\b/i
};

function makeCodedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function detectCaptcha(page) {
  return page.evaluate(() => {
    const captchaEl = document.querySelector('#captcha_container, [id*="captcha"], [class*="captcha-verify"], [class*="secsdk-captcha"]');
    if (captchaEl && captchaEl.getBoundingClientRect().height > 20) return true;
    const text = (document.body?.innerText || '').slice(0, 2500);
    return /Verify to continue|Drag the slider|Drag the puzzle|Select 2 objects|Xác minh để tiếp tục|Kéo thanh trượt/i.test(text);
  }).catch(() => false);
}

async function detectLoginRequired(page) {
  const url = page.url();
  if (/\/login\b|\/auth\b|tiktok\.com\/login/i.test(url)) return true;
  return page.evaluate(() => {
    const hasUpload = Boolean(
      document.querySelector('[data-e2e="select_video_container"]') ||
      document.querySelector('[data-e2e="caption_container"]') ||
      document.querySelector('input[type="file"]')
    );
    if (hasUpload) return false;
    const text = (document.body?.innerText || '').slice(0, 2500);
    return /Log in to TikTok|Sign up for TikTok|Đăng nhập vào TikTok|Use QR code|Sử dụng mã QR/i.test(text);
  }).catch(() => false);
}

async function assertReadySession(page) {
  if (await detectCaptcha(page)) {
    throw makeCodedError(
      'CAPTCHA_REQUIRED',
      'TikTok đang yêu cầu xác minh (CAPTCHA). Hãy hoàn tất xác minh thủ công trên cửa sổ trình duyệt rồi bấm Tiếp tục.'
    );
  }
  if (await detectLoginRequired(page)) {
    throw makeCodedError(
      'TIKTOK_LOGIN_REQUIRED',
      'Profile chưa đăng nhập TikTok Studio. Hãy bấm "Mở TikTok / Đăng nhập", đăng nhập xong rồi thử lại.'
    );
  }
}

async function checkSession(page, { navigate = true } = {}) {
  if (navigate || !/tiktok\.com\/tiktokstudio\/upload/i.test(page.url())) {
    await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await page.bringToFront().catch(() => {});
  for (let i = 0; i < 20; i++) {
    if (await detectCaptcha(page)) {
      return { ok: false, code: 'CAPTCHA_REQUIRED', message: 'TikTok đang yêu cầu xác minh CAPTCHA trên trình duyệt.', url: page.url() };
    }
    if (await detectLoginRequired(page)) {
      return { ok: false, code: 'TIKTOK_LOGIN_REQUIRED', message: 'Chưa đăng nhập TikTok trên profile này.', url: page.url() };
    }
    const ready = await page.evaluate(() => {
      const hasUpload = Boolean(
        document.querySelector('[data-e2e="select_video_container"]') ||
        document.querySelector('[data-e2e="caption_container"]') ||
        document.querySelector('input[type="file"]')
      );
      return hasUpload;
    }).catch(() => false);
    if (ready) {
      const account = await page.evaluate(() => {
        const avatar = document.querySelector('[data-tt="Header_NewHeader_Clickable"] img, header img[alt]');
        return avatar?.getAttribute('alt') || null;
      }).catch(() => null);
      return { ok: true, url: page.url(), account };
    }
    await new Promise(r => setTimeout(r, 750));
  }
  return { ok: false, code: 'TIKTOK_NOT_READY', message: 'Trang TikTok Studio chưa hiển thị form tải video. Hãy kiểm tra cửa sổ trình duyệt.', url: page.url() };
}

async function dismissTooltips(page, pacing, shouldStop, report = () => {}) {
  for (let i = 0; i < 4; i++) {
    const gotIt = page.locator('.TUXModal-overlay button, [role="dialog"] button, .TUXTooltip button, [class*="Popover"] button, button, [role="button"]').filter({
      hasText: /^(Got it|Đã hiểu|Not now|Để sau|Skip|Bỏ qua|OK)$/i
    }).first();
    if (await gotIt.isVisible().catch(() => false)) {
      report('tiktok.modal.dismiss', 'Đóng hộp thoại gợi ý của TikTok Studio');
      await humanMoveAndClick(page, gotIt, pacing, { shouldStop, timeout: 4000 }).catch(() => {});
      await cancellableSleep(randomInt(300, 700), { shouldStop });
      continue;
    }
    const overlay = page.locator('.TUXModal-overlay[data-transition-status="open"], .TUXModal-overlay').first();
    if (await overlay.isVisible().catch(() => false)) {
      const text = (await overlay.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      if (/Discard|Hủy bỏ/i.test(text)) {
        const confirm = overlay.locator('button.TUXButton--primary, button').filter({ hasText: /^(Discard|Hủy bỏ|Confirm|Xác nhận)$/i }).last();
        if (await confirm.isVisible().catch(() => false)) {
          report('tiktok.modal.discard', 'Xác nhận hủy bản nháp cũ trong hộp thoại TikTok');
          await humanMoveAndClick(page, confirm, pacing, { shouldStop, timeout: 4000 }).catch(() => {});
          await cancellableSleep(randomInt(400, 800), { shouldStop });
          continue;
        }
      }
      const closeBtn = overlay.locator('button[aria-label*="Close" i], button[aria-label*="Đóng" i], [data-testid*="Close"], .TUXButton--secondary').first();
      if (await closeBtn.isVisible().catch(() => false)) {
        report('tiktok.modal.close', `Đóng hộp thoại đang che giao diện: ${text.slice(0, 80)}`);
        await humanMoveAndClick(page, closeBtn, pacing, { shouldStop, timeout: 4000 }).catch(() => {});
        await cancellableSleep(randomInt(400, 800), { shouldStop });
        continue;
      }
      await page.keyboard.press('Escape').catch(() => {});
      await cancellableSleep(randomInt(300, 600), { shouldStop });
      continue;
    }
    break;
  }
}

async function discardLocalDraftBanner(page, pacing, shouldStop, report) {
  const banner = page.locator('[data-e2e="local_draft_container"]').first();
  if (!(await banner.isVisible().catch(() => false))) return;
  report('tiktok.draft.discard', 'Phát hiện bản nháp dở trước đó, đang hủy bỏ sạch để nạp video mới');
  const discardBtn = banner.locator('button, [role="button"]').filter({ hasText: /^(Discard|Hủy bỏ|Hủy)$/i }).first();
  if (await discardBtn.isVisible().catch(() => false)) {
    await humanMoveAndClick(page, discardBtn, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
    await cancellableSleep(randomInt(500, 1000), { shouldStop });
    // Confirm inside TUXModal-overlay if TikTok pops up a confirmation dialog
    const modalConfirm = page.locator('.TUXModal-overlay button.TUXButton--primary, [role="dialog"] button').filter({
      hasText: /^(Discard|Hủy bỏ|Confirm|Xác nhận)$/i
    }).last();
    if (await modalConfirm.isVisible().catch(() => false)) {
      await humanMoveAndClick(page, modalConfirm, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
      await cancellableSleep(randomInt(600, 1100), { shouldStop });
    }
  }
}

async function discardCurrentUpload(page, pacing, shouldStop) {
  const discardBtn = page.locator('[data-e2e="discard_post_button"]').first();
  if (!(await discardBtn.isVisible().catch(() => false))) return;
  await humanMoveAndClick(page, discardBtn, pacing, { shouldStop, timeout: 6000 }).catch(() => {});
  await cancellableSleep(randomInt(600, 1200), { shouldStop });
  const confirm = page.locator('button.TUXButton--primary, [role="dialog"] button').filter({ hasText: /^(Discard|Hủy bỏ|Xác nhận|Confirm)$/i }).last();
  if (await confirm.isVisible().catch(() => false)) {
    await humanMoveAndClick(page, confirm, pacing, { shouldStop, timeout: 6000 }).catch(() => {});
    await cancellableSleep(randomInt(800, 1500), { shouldStop });
  }
}

async function waitForUploadComplete(page, { shouldStop, report, timeoutMs = 10 * 60 * 1000 }) {
  const started = Date.now();
  await page.locator('[data-e2e="caption_container"]').waitFor({ state: 'visible', timeout: 45000 });
  let lastStatus = '';
  while (Date.now() - started < timeoutMs) {
    if (shouldStop()) throw makeStopError();
    await assertReadySession(page);
    const state = await page.evaluate(() => {
      const container = document.querySelector('[data-e2e="upload_status_container"]');
      if (!container) return { done: false, text: '' };
      const text = (container.innerText || '').replace(/\s+/g, ' ').trim();
      const successStatus = container.querySelector('.info-status.success, .info-progress.success, [data-testid="CheckCircleFill"]');
      const failedStatus = /failed|error|thất bại|lỗi tải lên/i.test(text);
      const uploadedText = /Uploaded|Đã tải lên|100%/i.test(text);
      return { done: Boolean(successStatus || uploadedText), failed: failedStatus, text };
    }).catch(() => ({ done: false, text: '' }));
    if (state.failed) {
      throw new Error(`TikTok báo lỗi khi tải video lên: ${state.text}`);
    }
    if (state.text && state.text !== lastStatus) {
      lastStatus = state.text;
      report('tiktok.upload.progress', `Tải lên: ${state.text}`);
    }
    if (state.done) return state.text;
    await cancellableSleep(1500, { shouldStop });
  }
  throw new Error('Quá thời gian chờ tải video lên TikTok Studio (10 phút).');
}

async function focusCaptionEditor(page, editor, pacing, shouldStop) {
  await editor.scrollIntoViewIfNeeded({ timeout: 10000 }).catch(() => {});
  await dismissTooltips(page, pacing, shouldStop);
  await editor.click({ timeout: 10000 });
  await cancellableSleep(randomInt(220, 460), { shouldStop });
  const focused = await editor.evaluate(el => el === document.activeElement || el.contains(document.activeElement)).catch(() => false);
  if (!focused) {
    await editor.focus().catch(() => {});
    await editor.click({ force: true, timeout: 5000 }).catch(() => {});
    await cancellableSleep(randomInt(180, 380), { shouldStop });
  }
}

async function fillCaptionAndHashtags(page, item, pacing, { shouldStop, report }) {
  const editor = page.locator('[data-e2e="caption_container"] .public-DraftEditor-content[contenteditable="true"]').first();
  await focusCaptionEditor(page, editor, pacing, shouldStop);

  // Clear auto-populated filename cleanly (with DraftJS selection fallback)
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.keyboard.press('Control+A');
    await cancellableSleep(randomInt(120, 260), { shouldStop });
    await page.keyboard.press('Backspace');
    await cancellableSleep(randomInt(200, 420), { shouldStop });
    const leftover = (await editor.innerText().catch(() => '')).replace(/\u200B/g, '').trim();
    if (!leftover) break;
    await editor.evaluate(el => {
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }).catch(() => {});
    await page.keyboard.press('Backspace');
    await cancellableSleep(randomInt(180, 360), { shouldStop });
  }

  if (item.description) {
    report('tiktok.caption.type', `Đang gõ mô tả (${item.description.length} ký tự) theo nhịp tay…`);
    await humanTypeText(page, item.description, pacing, { shouldStop });
    await actionPause(pacing, { shouldStop, multiplier: 0.7 });
  }

  if (item.hashtags?.length) {
    report('tiktok.caption.hashtags', `Đang nhập ${item.hashtags.length} hashtag…`);
    for (let i = 0; i < item.hashtags.length; i++) {
      if (shouldStop()) throw makeStopError();
      const tag = item.hashtags[i];
      const currentText = await editor.innerText().catch(() => '');
      if (currentText.trim() && !/\s$/.test(currentText)) {
        await page.keyboard.type(' ', { delay: 0 });
        await cancellableSleep(randomInt(90, 220), { shouldStop });
      }
      await page.keyboard.type('#', { delay: 0 });
      await cancellableSleep(randomInt(140, 340), { shouldStop });
      await humanTypeText(page, tag, pacing, { shouldStop });

      // Wait briefly for hashtag suggestion dropdown like a real creator
      await cancellableSleep(randomInt(550, 1150), { shouldStop });
      const exactOption = page.locator('.mention-list-popover .hashtag-suggestion-item[role="option"]').filter({
        hasText: new RegExp(`^#${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i')
      }).first();
      if (await exactOption.isVisible().catch(() => false)) {
        await humanMoveAndClick(page, exactOption, pacing, { shouldStop, timeout: 4000 }).catch(async () => {
          await page.keyboard.press('Escape').catch(() => {});
        });
      } else {
        const anyPopover = page.locator('.mention-list-popover').first();
        if (await anyPopover.isVisible().catch(() => false)) {
          await page.keyboard.press('Escape').catch(() => {});
          await cancellableSleep(randomInt(140, 320), { shouldStop });
        }
        await page.keyboard.type(' ', { delay: 0 });
      }
      await cancellableSleep(randomInt(220, 600), { shouldStop });
    }
  }

  // Close any lingering autocomplete popover and verify text was written
  await page.keyboard.press('Escape').catch(() => {});
  const finalText = (await editor.innerText().catch(() => '')).replace(/\u200B/g, '').trim();
  if ((item.description || item.hashtags?.length) && !finalText) {
    throw new Error('Không ghi được mô tả vào ô Description của TikTok Studio.');
  }
  if (item.description && item.description.length >= 8) {
    const sampleWord = item.description.split(/\s+/).find(w => w.length >= 3);
    if (sampleWord && !finalText.toLowerCase().includes(sampleWord.toLowerCase())) {
      throw new Error(`Mô tả chưa được nhập đúng vào TikTok Studio (hiện thấy: "${finalText.slice(0, 60)}").`);
    }
  }
  return finalText;
}

async function applyLocation(page, location, pacing, { shouldStop, report }) {
  if (!location) return;
  const input = page.locator('[data-e2e="poi_container"] input.Select__searchInput').first();
  if (!(await input.isVisible().catch(() => false))) return;
  report('tiktok.location', `Đang chọn vị trí: ${location}`);
  await humanMoveAndClick(page, input, pacing, { shouldStop });
  await humanTypeText(page, location, pacing, { shouldStop });
  await cancellableSleep(randomInt(1100, 1800), { shouldStop });
  const option = page.locator('[role="option"], [data-e2e="poi_container"] .suggest-item').first();
  if (await option.isVisible().catch(() => false)) {
    await humanMoveAndClick(page, option, pacing, { shouldStop, timeout: 4000 }).catch(() => {});
  } else {
    await page.keyboard.press('Escape').catch(() => {});
  }
}

async function applyVisibility(page, visibility, pacing, { shouldStop, report }) {
  const pattern = VISIBILITY_PATTERNS[visibility] || VISIBILITY_PATTERNS.public;
  const trigger = page.locator('[data-e2e="video_visibility_container"] [role="combobox"]').first();
  if (!(await trigger.isVisible().catch(() => false))) return;
  const current = (await trigger.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
  if (pattern.test(current)) return;

  report('tiktok.visibility', `Đổi quyền xem sang: ${visibility}`);
  await humanMoveAndClick(page, trigger, pacing, { shouldStop });
  await cancellableSleep(randomInt(400, 900), { shouldStop });
  const option = page.locator('[role="option"].Select__item, [role="option"]').filter({ hasText: pattern }).first();
  await humanMoveAndClick(page, option, pacing, { shouldStop, timeout: 6000 });
}

function ordinalSuffix(day) {
  if (day >= 11 && day <= 13) return `${day}th`;
  const mod = day % 10;
  if (mod === 1) return `${day}st`;
  if (mod === 2) return `${day}nd`;
  if (mod === 3) return `${day}rd`;
  return `${day}th`;
}

async function applySchedule(page, scheduleAt, pacing, { shouldStop, report }) {
  const target = new Date(scheduleAt);
  if (Number.isNaN(target.getTime())) {
    throw new Error(`Thời gian hẹn lịch TikTok không hợp lệ: "${scheduleAt}".`);
  }
  const now = Date.now();
  const minMs = 15 * 60 * 1000;
  const maxMs = 10 * 24 * 60 * 60 * 1000;
  if (target.getTime() < now + minMs) {
    throw new Error(`Giờ hẹn lịch (${target.toLocaleString('vi-VN')}) phải cách hiện tại ít nhất 15 phút theo quy định TikTok Studio.`);
  }
  if (target.getTime() > now + maxMs) {
    throw new Error(`Giờ hẹn lịch (${target.toLocaleString('vi-VN')}) vượt quá giới hạn tối đa 10 ngày tới của TikTok Studio.`);
  }

  // Round minutes up to nearest 5-minute increment supported by TikTok TimePicker
  const rounded = new Date(target);
  const roundedMin = Math.ceil(rounded.getMinutes() / 5) * 5;
  rounded.setMinutes(roundedMin, 0, 0);

  const hh = String(rounded.getHours()).padStart(2, '0');
  const mm = String(rounded.getMinutes()).padStart(2, '0');
  const dayNum = rounded.getDate();
  const yearNum = rounded.getFullYear();
  const monthNamesEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthShortEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthFull = monthNamesEn[rounded.getMonth()];
  const monthShort = monthShortEn[rounded.getMonth()];

  const container = page.locator('[data-e2e="schedule_container"]').first();
  const schedLabel = container.locator('label').filter({ hasText: /Schedule|Lên lịch/i }).first();
  report('tiktok.schedule', `Chọn hẹn lịch đăng TikTok: ${hh}:${mm} ngày ${String(dayNum).padStart(2, '0')}/${String(rounded.getMonth() + 1).padStart(2, '0')}/${yearNum}`);
  await humanMoveAndClick(page, schedLabel, pacing, { shouldStop });
  await cancellableSleep(randomInt(700, 1200), { shouldStop });

  // 1. Select Date via verified DatePicker__day buttons
  const dateTrigger = container.locator('[role="combobox"][aria-label*="date" i], [role="combobox"][aria-label*="ngày" i]').first();
  await dateTrigger.waitFor({ state: 'visible', timeout: 10000 });
  const expectedDateShort = `${monthShort} ${dayNum}, ${yearNum}`;
  const currentDateVal = (await dateTrigger.locator('.Picker__value').innerText().catch(() => '')).trim();

  if (!currentDateVal.includes(expectedDateShort) && !currentDateVal.includes(`${dayNum}/${rounded.getMonth() + 1}`)) {
    await humanMoveAndClick(page, dateTrigger, pacing, { shouldStop });
    await cancellableSleep(randomInt(500, 900), { shouldStop });

    const targetLabelRegex = new RegExp(`${monthFull}\\s+${ordinalSuffix(dayNum)},\\s+${yearNum}`, 'i');
    let dayBtn = page.locator('button.DatePicker__day[data-disabled="false"]').filter({ has: page.locator('xpath=.') }).locator(`xpath=self::button[@aria-label]`);
    const findEnabledDay = () => page.locator(`button.DatePicker__day[data-disabled="false"]`).evaluateAll(
      (els, { re, day }) => {
        const rx = new RegExp(re, 'i');
        let idx = els.findIndex(e => rx.test(e.getAttribute('aria-label') || ''));
        if (idx === -1) idx = els.findIndex(e => e.getAttribute('data-outside') === 'false' && (e.textContent || '').trim() === String(day));
        return idx;
      },
      { re: targetLabelRegex.source, day: dayNum }
    );

    let idx = await findEnabledDay();
    if (idx === -1) {
      // Target date is in the next month — click the next-month arrow inside DatePicker header
      const nextMonthBtn = page.locator('.DatePicker__header button, [class*="DatePicker"] button[aria-label*="next" i], [class*="DatePicker"] button[aria-label*="tiếp" i]').last();
      if (await nextMonthBtn.isVisible().catch(() => false)) {
        await humanMoveAndClick(page, nextMonthBtn, pacing, { shouldStop, timeout: 4000 });
        await cancellableSleep(randomInt(400, 800), { shouldStop });
        idx = await findEnabledDay();
      }
    }
    if (idx === -1) {
      await page.keyboard.press('Escape').catch(() => {});
      throw new Error(`Không chọn được ngày ${dayNum}/${rounded.getMonth() + 1}/${yearNum} trong lịch TikTok (ngày bị khóa hoặc ngoài phạm vi 10 ngày).`);
    }
    dayBtn = page.locator('button.DatePicker__day[data-disabled="false"]').nth(idx);
    await humanMoveAndClick(page, dayBtn, pacing, { shouldStop, timeout: 5000 });
    await cancellableSleep(randomInt(400, 800), { shouldStop });
  }

  // 2. Select Time via verified TimePicker__column listboxes (Hours & Minutes)
  const timeTrigger = container.locator('[role="combobox"][aria-label*="time" i], [role="combobox"][aria-label*="giờ" i]').first();
  await timeTrigger.waitFor({ state: 'visible', timeout: 10000 });
  const currentTimeVal = (await timeTrigger.locator('.Picker__value').innerText().catch(() => '')).trim();
  const expectedTime = `${hh}:${mm}`;

  if (currentTimeVal !== expectedTime) {
    await humanMoveAndClick(page, timeTrigger, pacing, { shouldStop });
    await cancellableSleep(randomInt(500, 900), { shouldStop });

    const columns = page.locator('[role="listbox"].TimePicker__column');
    await columns.first().waitFor({ state: 'visible', timeout: 6000 });
    const colCount = await columns.count();
    if (colCount < 2) {
      await page.keyboard.press('Escape').catch(() => {});
      throw new Error('Không tìm thấy 2 cột chọn Giờ / Phút của TikTok TimePicker.');
    }

    const hourBtn = columns.nth(0).locator('button[role="option"].TimePicker__item').filter({ hasText: new RegExp(`^${hh}$`) }).first();
    const hourDisabled = (await hourBtn.getAttribute('data-disabled').catch(() => 'false')) === 'true';
    if (hourDisabled) {
      await page.keyboard.press('Escape').catch(() => {});
      throw new Error(`Khung giờ ${expectedTime} đã quá sát hiện tại và bị TikTok khóa.`);
    }
    await hourBtn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await humanMoveAndClick(page, hourBtn, pacing, { shouldStop, timeout: 5000 });
    await cancellableSleep(randomInt(300, 650), { shouldStop });

    const minBtn = columns.nth(1).locator('button[role="option"].TimePicker__item').filter({ hasText: new RegExp(`^${mm}$`) }).first();
    const minDisabled = (await minBtn.getAttribute('data-disabled').catch(() => 'false')) === 'true';
    if (minDisabled) {
      await page.keyboard.press('Escape').catch(() => {});
      throw new Error(`Phút ${mm} của khung giờ ${expectedTime} bị TikTok khóa (phải cách hiện tại >= 15 phút).`);
    }
    await minBtn.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    await humanMoveAndClick(page, minBtn, pacing, { shouldStop, timeout: 5000 });
    await cancellableSleep(randomInt(300, 650), { shouldStop });

    // Close time picker popup cleanly
    await page.keyboard.press('Escape').catch(() => {});
    await cancellableSleep(randomInt(300, 600), { shouldStop });
  }

  // 3. Verify applied date & time values on TikTok Studio UI before continuing
  const appliedDate = (await dateTrigger.locator('.Picker__value').innerText().catch(() => '')).trim();
  const appliedTime = (await timeTrigger.locator('.Picker__value').innerText().catch(() => '')).trim();
  if (appliedTime !== expectedTime) {
    throw new Error(`Không khớp giờ hẹn lịch trên TikTok Studio (mong muốn ${expectedTime}, giao diện đang hiện "${appliedTime}").`);
  }
  report('tiktok.schedule.applied', `Đã thiết lập lịch TikTok Studio: ${appliedTime} · ${appliedDate}`);
  return { appliedDate, appliedTime, iso: rounded.toISOString() };
}

async function setSwitchState(page, containerSelector, desired, pacing, shouldStop) {
  const container = page.locator(containerSelector).first();
  if (!(await container.isVisible().catch(() => false))) return;
  const content = container.locator('.Switch__content[aria-checked], [role="switch"]').first();
  if (!(await content.isVisible().catch(() => false))) return;
  const checked = (await content.getAttribute('aria-checked')) === 'true';
  if (checked === Boolean(desired)) return;
  await humanMoveAndClick(page, content, pacing, { shouldStop, timeout: 5000 });
}

async function setCheckboxByLabel(page, containerSelector, labelRegex, desired, pacing, shouldStop) {
  const container = page.locator(containerSelector).first();
  if (!(await container.isVisible().catch(() => false))) return;
  const label = container.locator('label.Checkbox__root').filter({ hasText: labelRegex }).first();
  if (!(await label.isVisible().catch(() => false))) return;
  const checked = (await label.getAttribute('aria-checked')) === 'true' || (await label.getAttribute('data-checked')) === 'true';
  if (checked === Boolean(desired)) return;
  await humanMoveAndClick(page, label, pacing, { shouldStop, timeout: 5000 });
}

async function applyAdvancedSettings(page, item, pacing, { shouldStop, report }) {
  const needsAdvanced = item.allowComment === false || item.allowReuse === false || item.aiGenerated === true || item.discloseContent === true;
  if (!needsAdvanced) return;

  const advToggle = page.locator('[data-e2e="advanced_settings_container"]').first();
  const isCollapsed = await advToggle.evaluate(el => el.classList.contains('collapsed')).catch(() => false);
  if (isCollapsed && await advToggle.isVisible().catch(() => false)) {
    report('tiktok.settings.expand', 'Mở Cài đặt nâng cao (Show more)');
    await humanMoveAndClick(page, advToggle, pacing, { shouldStop, timeout: 5000 });
    await cancellableSleep(randomInt(500, 1000), { shouldStop });
  }

  await setCheckboxByLabel(page, '[data-e2e="user_perm_container"]', /Comment|Bình luận/i, item.allowComment, pacing, shouldStop);
  await setCheckboxByLabel(page, '[data-e2e="user_perm_container"]', /Reuse|Tái sử dụng/i, item.allowReuse, pacing, shouldStop);
  await setSwitchState(page, '[data-e2e="aigc_container"]', item.aiGenerated, pacing, shouldStop);
  await setSwitchState(page, '[data-e2e="disclose_content_container"]', item.discloseContent, pacing, shouldStop);
}

async function waitForContentChecks(page, item, { shouldStop, report }) {
  if (!item.waitForChecks) return 'skipped';
  const maxMs = Math.max(10, Number(item.maxChecksWaitSec || 90)) * 1000;
  const started = Date.now();
  let notified = false;
  while (Date.now() - started < maxMs) {
    if (shouldStop()) throw makeStopError();
    const state = await page.evaluate(() => {
      const text = (document.body?.innerText || '');
      const checking = /Checking in progress|Đang kiểm tra/i.test(text);
      const noIssues = /No issues found|Không phát hiện vấn đề/i.test(text);
      return { checking, noIssues };
    }).catch(() => ({ checking: false, noIssues: false }));
    if (!state.checking) {
      return state.noIssues ? 'no_issues' : 'checked';
    }
    if (!notified) {
      notified = true;
      report('tiktok.checks', `Chờ TikTok kiểm tra bản quyền & nội dung (tối đa ${Math.round(maxMs / 1000)}s)…`);
    }
    await cancellableSleep(2000, { shouldStop });
  }
  report('tiktok.checks.timeout', 'Kiểm tra nội dung vẫn đang chạy nền, tiếp tục thao tác đăng.');
  return 'timeout';
}

async function waitForPublishConfirmation(page, mode, pacing, { shouldStop, report, timeoutMs = 60000 }) {
  const started = Date.now();
  let handledContinueModal = false;
  while (Date.now() - started < timeoutMs) {
    if (shouldStop()) throw makeStopError();
    if (await detectCaptcha(page)) {
      throw makeCodedError(
        'CAPTCHA_REQUIRED',
        'TikTok yêu cầu xác minh CAPTCHA khi đăng bài. Hãy hoàn tất xác minh trên trình duyệt rồi bấm Tiếp tục.'
      );
    }

    // Handle confirmation modal if content check is still in progress ("Post now" / "Continue to post")
    if (!handledContinueModal) {
      const confirmBtn = page.locator('[role="dialog"] button, .TUXModal button, [class*="modal"] button').filter({
        hasText: /^(Post now|Continue to post|Schedule|Schedule now|Continue to schedule|Đăng ngay|Tiếp tục đăng|Lên lịch|Tiếp tục lên lịch|Save draft|Lưu bản nháp)$/i
      }).first();
      if (await confirmBtn.isVisible().catch(() => false)) {
        handledContinueModal = true;
        report('tiktok.submit.confirm', 'Xác nhận hộp thoại đăng bài của TikTok');
        await humanMoveAndClick(page, confirmBtn, pacing, { shouldStop, timeout: 5000 }).catch(() => {});
        continue;
      }
    }

    const status = await page.evaluate(() => {
      const url = location.href;
      const onContentPage = /\/tiktokstudio\/content|\/creator-center\/content/i.test(url);
      const text = (document.body?.innerText || '').slice(0, 4000);
      const successModal = /Your video (?:has been|is being) (?:uploaded|published|scheduled)|Video của bạn đã được (?:tải lên|đăng|lên lịch)|Manage your posts|Upload another video|Saved as draft|Đã lưu bản nháp/i.test(text);
      const hasFileInput = Boolean(document.querySelector('input[type="file"]')) && !document.querySelector('[data-e2e="post_video_button"]');
      const errorToast = /Something went wrong|Couldn't upload|Too many attempts|rate limit|Quá nhiều lần thử|Không thể đăng/i.test(text);
      return { url, onContentPage, successModal, hasFileInput, errorToast };
    }).catch(() => ({}));

    if (status.errorToast) {
      throw new Error('TikTok trả về thông báo lỗi hoặc giới hạn tần suất khi đăng video.');
    }
    if (status.onContentPage || status.successModal || status.hasFileInput) {
      return { confirmedBy: status.onContentPage ? 'redirect' : status.successModal ? 'modal' : 'reset', url: status.url };
    }
    await cancellableSleep(1200, { shouldStop });
  }
  throw new Error(`Chưa thấy xác nhận hoàn tất sau khi bấm ${mode === 'draft' ? 'Lưu bản nháp' : 'Đăng'}. Hãy kiểm tra trên TikTok Studio để tránh đăng trùng.`);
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

  report('tiktok.open', 'Mở trang đăng video TikTok Studio');
  await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.bringToFront().catch(() => {});
  await cancellableSleep(randomInt(1500, 3200), { shouldStop });
  await assertReadySession(page);

  await discardLocalDraftBanner(page, pacing, shouldStop, report);

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.waitFor({ state: 'attached', timeout: 30000 });
  report('tiktok.upload.select', `Đang nạp file video: ${item.fileName}`);
  await setLocalInputFiles(page, fileInput, item.videoPath);

  const uploadText = await waitForUploadComplete(page, { shouldStop, report });
  await actionPause(pacing, { shouldStop });
  await dismissTooltips(page, pacing, shouldStop);

  const captionFinal = await fillCaptionAndHashtags(page, item, pacing, { shouldStop, report });
  await actionPause(pacing, { shouldStop });

  await applyLocation(page, item.location, pacing, { shouldStop, report });
  await applyVisibility(page, item.visibility, pacing, { shouldStop, report });

  let appliedSchedule = null;
  if (mode === 'schedule' || (mode === 'dry_run' && item.scheduleAt)) {
    appliedSchedule = await applySchedule(page, item.scheduleAt, pacing, { shouldStop, report });
  }
  await applyAdvancedSettings(page, item, pacing, { shouldStop, report });

  const checksResult = await waitForContentChecks(page, item, { shouldStop, report });

  report('tiktok.review', 'Dừng xem lại bài đăng tự nhiên trước khi gửi…');
  await humanReviewBrowse(page, pacing, { shouldStop, onTick });

  if (mode === 'dry_run') {
    report('tiktok.dry_run', 'Chạy thử (Dry run) hoàn tất — không bấm Đăng.');
    if (options.discardOnDryRun !== false) {
      await discardCurrentUpload(page, pacing, shouldStop);
    }
    return {
      mode: 'dry_run',
      publishedAt: new Date().toISOString(),
      uploadText,
      captionLength: captionFinal.length,
      captionText: captionFinal,
      appliedSchedule,
      checksResult,
      pageUrl: page.url()
    };
  }

  const buttonSelector = mode === 'draft' ? '[data-e2e="save_draft_button"]' : '[data-e2e="post_video_button"]';
  const submitBtn = page.locator(buttonSelector).first();
  await submitBtn.waitFor({ state: 'visible', timeout: 20000 });

  // Wait until submit button is enabled and not loading
  for (let i = 0; i < 30; i++) {
    if (shouldStop()) throw makeStopError();
    const disabled = await submitBtn.evaluate(el => el.disabled || el.getAttribute('aria-disabled') === 'true' || el.getAttribute('data-disabled') === 'true' || el.getAttribute('data-loading') === 'true').catch(() => true);
    if (!disabled) break;
    await cancellableSleep(1000, { shouldStop });
  }

  report('tiktok.submit', mode === 'draft' ? 'Bấm Lưu bản nháp (Save draft)…' : mode === 'schedule' ? 'Bấm Lên lịch đăng (Schedule)…' : 'Bấm Đăng video (Post)…');
  await humanMoveAndClick(page, submitBtn, pacing, { shouldStop });

  const confirmation = await waitForPublishConfirmation(page, mode, pacing, { shouldStop, report });
  report('tiktok.done', mode === 'draft'
    ? 'Đã lưu bản nháp trên TikTok Studio.'
    : mode === 'schedule'
      ? `Đã lên lịch đăng TikTok thành công (${appliedSchedule?.appliedTime || ''} ${appliedSchedule?.appliedDate || ''}).`
      : 'Đã đăng video lên TikTok thành công.');

  return {
    mode,
    publishedAt: new Date().toISOString(),
    uploadText,
    captionLength: captionFinal.length,
    appliedSchedule,
    checksResult,
    confirmedBy: confirmation.confirmedBy,
    pageUrl: confirmation.url
  };
}

module.exports = {
  platform: 'tiktok',
  UPLOAD_URL,
  checkSession,
  publishVideo,
  detectCaptcha,
  detectLoginRequired
};
