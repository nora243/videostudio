const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const UPLOAD_URL = 'https://www.tiktok.com/tiktokstudio/upload?from=creator_center&tab=video';

function findBrowser() {
  const candidates = [
    [process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe'],
    [process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'],
    [process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'],
    [process.env.PROGRAMFILES, 'Microsoft/Edge/Application/msedge.exe']
  ];
  return candidates.map(([base, tail]) => base && path.join(base, tail)).find(p => p && fs.existsSync(p));
}

async function connectOrLaunch(directory) {
  const portFile = path.join(directory, 'DevToolsActivePort');
  const tryConnect = async () => {
    const port = Number(fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0]);
    return chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 3000 });
  };
  try { return await tryConnect(); } catch {}
  try { fs.unlinkSync(portFile); } catch {}
  const child = spawn(findBrowser(), [
    `--user-data-dir=${directory}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    'about:blank'
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  for (let i = 0; i < 40; i++) {
    try { return await tryConnect(); } catch { await new Promise(r => setTimeout(r, 500)); }
  }
  throw new Error('Could not connect to Chrome');
}

(async () => {
  const clipPath = process.argv[2] || 'E:\\Tools\\ComfyColab\\outputs\\pv_11_doi_dep_to_ong\\PV11_SHOT_03.mp4';
  const outFile = process.argv[3];
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profile');

  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  let page = context.pages().find(p => !p.isClosed() && /tiktok\.com\/tiktokstudio\/upload/i.test(p.url()));
  if (!page) {
    page = await context.newPage();
    await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await page.bringToFront();
  await page.waitForTimeout(3000);

  // Discard local draft banner if visible
  const banner = page.locator('[data-e2e="local_draft_container"]').first();
  if (await banner.isVisible().catch(() => false)) {
    const d = banner.locator('button').filter({ hasText: /^(Discard|Hủy bỏ)$/i }).first();
    if (await d.isVisible().catch(() => false)) {
      await d.click({ timeout: 4000 }).catch(() => {});
      await page.waitForTimeout(800);
      const modalC = page.locator('.TUXModal-overlay button.TUXButton--primary').filter({ hasText: /^(Discard|Hủy bỏ)$/i }).last();
      if (await modalC.isVisible().catch(() => false)) {
        await modalC.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(800);
      }
    }
  }

  // Upload test clip
  const fileInput = page.locator('input[type="file"]').first();
  if (await fileInput.count() > 0) {
    await fileInput.setInputFiles(clipPath);
  }
  await page.locator('[data-e2e="caption_container"]').waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(3000);

  // Dismiss any tooltip/modal
  const gotIt = page.locator('button').filter({ hasText: /^(Got it|Đã hiểu)$/i }).first();
  if (await gotIt.isVisible().catch(() => false)) {
    await gotIt.click({ timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(600);
  }

  // Click Schedule radio
  const schedLabel = page.locator('[data-e2e="schedule_container"] label').filter({ hasText: /Schedule|Lên lịch/i }).first();
  await schedLabel.scrollIntoViewIfNeeded();
  await schedLabel.click({ timeout: 5000 });
  await page.waitForTimeout(1000);

  const out = {};
  out.scheduleContainer = await page.locator('[data-e2e="schedule_container"]').evaluate(el => ({
    text: el.innerText,
    pickers: [...el.querySelectorAll('[role="combobox"]')].map(c => ({
      label: c.getAttribute('aria-label'),
      value: c.querySelector('.Picker__value')?.innerText,
      html: c.outerHTML.slice(0, 600)
    }))
  }));
  out.submitButtonText = await page.locator('[data-e2e="post_video_button"]').innerText().catch(() => null);

  // 1. Click Date Picker and capture popup DOM
  const dateTrigger = page.locator('[data-e2e="schedule_container"] [role="combobox"][aria-label*="date" i], [data-e2e="schedule_container"] [role="combobox"][aria-label*="ngày" i]').first();
  await dateTrigger.click({ timeout: 5000 });
  await page.waitForTimeout(1000);
  out.datePopup = await page.evaluate(() => {
    const portals = [...document.querySelectorAll('[data-floating-ui-portal], [role="dialog"], .TUXPopover, [class*="Picker"], [class*="calendar"], [class*="Calendar"], [class*="date"]')]
      .filter(el => {
        const r = el.getBoundingClientRect();
        return r.height > 120 && r.width > 120 && (el.innerText || '').match(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun|Mo|Tu|We|Th|Fr|Sa|Su|T2|T3|T4|T5|T6|T7|CN)\b/i);
      });
    const best = portals[portals.length - 1];
    return best ? {
      tag: best.tagName,
      class: String(best.className),
      text: best.innerText,
      html: best.outerHTML.slice(0, 12000)
    } : { notFound: true };
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  // 2. Click Time Picker and capture popup DOM
  const timeTrigger = page.locator('[data-e2e="schedule_container"] [role="combobox"][aria-label*="time" i], [data-e2e="schedule_container"] [role="combobox"][aria-label*="giờ" i]').first();
  await timeTrigger.click({ timeout: 5000 });
  await page.waitForTimeout(1000);
  out.timePopup = await page.evaluate(() => {
    const portals = [...document.querySelectorAll('[data-floating-ui-portal], [role="dialog"], [role="listbox"], [class*="time"], [class*="Time"], [class*="Picker"]')]
      .filter(el => {
        const r = el.getBoundingClientRect();
        return r.height > 80 && (el.innerText || '').includes('00') && (el.innerText || '').includes('15');
      });
    const best = portals[portals.length - 1];
    return best ? {
      tag: best.tagName,
      class: String(best.className),
      text: best.innerText.slice(0, 1500),
      html: best.outerHTML.slice(0, 12000)
    } : { notFound: true };
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);

  // Discard cleanly
  const discardBtn = page.locator('[data-e2e="discard_post_button"]').first();
  await discardBtn.click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(800);
  const confirmDiscard = page.locator('button.TUXButton--primary').filter({ hasText: /^(Discard|Hủy bỏ)$/i }).last();
  if (await confirmDiscard.isVisible().catch(() => false)) {
    await confirmDiscard.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(800);
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
  console.log('TIKTOK_SCHEDULE_DOM_OK:', outFile);
  await browser.close();
})().catch(e => {
  console.error('ERROR:', e.stack || e.message);
  process.exit(1);
});
