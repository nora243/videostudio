const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PROFILE_ID = 'fe74404f-5572-4da6-ba18-4754ed798cb6';
const STUDIO_URL = 'https://studio.youtube.com/';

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

async function dumpScheduleDom(page) {
  return page.evaluate(() => {
    const walk = (root, out = []) => {
      if (!root) return out;
      for (const el of root.children || []) {
        out.push(el);
        if (el.shadowRoot) walk(el.shadowRoot, out);
        walk(el, out);
      }
      return out;
    };
    const dlg = document.querySelector('ytcp-uploads-dialog') || document.body;
    const all = walk(dlg, []);
    const visible = el => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const pick = el => ({
      tag: el.tagName,
      id: el.id || undefined,
      name: el.getAttribute('name') || undefined,
      role: el.getAttribute('role') || undefined,
      label: el.getAttribute('aria-label') || undefined,
      value: el.value !== undefined && el.value !== '' ? String(el.value) : undefined,
      text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) || undefined
    });
    const scheduleSection = dlg.querySelector('ytcp-uploads-review, #second-container, #schedule-container');
    return {
      reviewText: (scheduleSection?.innerText || dlg.innerText || '').slice(0, 2500),
      triggers: all.filter(e => visible(e) && /EXPAND|DATE|TIME|SCHEDULE|DROPDOWN|PICKER/i.test(e.tagName + ' ' + e.id + ' ' + (e.getAttribute('aria-label') || ''))).map(pick),
      inputs: all.filter(e => visible(e) && (e.tagName === 'INPUT' || e.tagName === 'YTCP-TEXT-DROPDOWN-TRIGGER')).map(pick),
      doneButton: (() => {
        const b = dlg.querySelector('#done-button');
        return b ? pick(b) : null;
      })()
    };
  });
}

(async () => {
  const clipPath = process.argv[2] || 'C:\\Users\\hoang\\Videos\\Phim ngắn\\Phỏng vấn nhanh\\Tập 8 cậu vàng gác cổng.mp4';
  const outFile = process.argv[3];
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profiles', PROFILE_ID);
  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  let page = context.pages().find(p => !p.isClosed() && /studio\.youtube\.com/i.test(p.url()));
  if (!page) {
    page = await context.newPage();
    await page.goto(STUDIO_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  }
  await page.bringToFront();
  await page.waitForTimeout(4000);

  // Open upload dialog
  const uploadIcon = page.locator('#upload-icon, #create-icon').first();
  await uploadIcon.click({ timeout: 10000 });
  await page.waitForTimeout(1200);
  if (await page.locator('input[type="file"]').count() === 0) {
    const uploadItem = page.locator('#text-item-0, tp-yt-paper-item').filter({ hasText: /Upload videos|Tải video lên/i }).first();
    if (await uploadItem.isVisible().catch(() => false)) {
      await uploadItem.click({ timeout: 5000 });
      await page.waitForTimeout(1200);
    }
  }
  await page.locator('input[type="file"]').first().setInputFiles(clipPath);
  await page.locator('ytcp-uploads-dialog #textbox').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(2500);

  // Select Not made for kids and click Next 3 times -> Visibility
  await page.locator('ytcp-uploads-dialog tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]').first().click({ timeout: 8000 });
  await page.waitForTimeout(400);
  const nextBtn = page.locator('ytcp-uploads-dialog #next-button').first();
  for (let i = 0; i < 3; i++) {
    await nextBtn.click({ timeout: 8000 });
    await page.waitForTimeout(900);
  }

  const out = {};
  out.beforeExpand = await dumpScheduleDom(page);

  // Click expand schedule container (#second-container-expand-button)
  const expand = page.locator('ytcp-uploads-dialog #second-container-expand-button').first();
  if (await expand.isVisible().catch(() => false)) {
    await expand.scrollIntoViewIfNeeded().catch(() => {});
    await expand.click({ timeout: 5000 });
    await page.waitForTimeout(1200);
  }
  out.afterExpand = await dumpScheduleDom(page);

  // Click datepicker trigger to inspect date popup
  const dateTrigger = page.locator('ytcp-uploads-dialog #datepicker-trigger').first();
  if (await dateTrigger.isVisible().catch(() => false)) {
    await dateTrigger.click({ timeout: 5000 });
    await page.waitForTimeout(1000);
    out.datePopup = await page.evaluate(() => {
      const dp = document.querySelector('ytcp-date-picker');
      if (!dp) return { notFound: true };
      const inputs = [...dp.querySelectorAll('input')].map(i => ({ id: i.id, value: i.value, placeholder: i.placeholder, ariaLabel: i.getAttribute('aria-label') }));
      return { text: (dp.innerText || '').slice(0, 1200), inputs, html: dp.outerHTML.slice(0, 4000) };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(600);
  }

  // Click time input to inspect time popup / dropdown options
  const timeInput = page.locator('ytcp-uploads-dialog #time-of-day-container input, ytcp-uploads-dialog ytcp-form-input-container#time-of-day-trigger input, ytcp-uploads-dialog input[aria-label*="giờ" i], ytcp-uploads-dialog input[aria-label*="time" i]').first();
  if (await timeInput.isVisible().catch(() => false)) {
    await timeInput.click({ timeout: 5000 });
    await page.waitForTimeout(1000);
    out.timePopup = await page.evaluate(() => {
      const menu = document.querySelector('tp-yt-paper-listbox, ytcp-text-menu');
      const items = [...document.querySelectorAll('tp-yt-paper-item')].filter(e => e.getBoundingClientRect().height > 0).map(e => (e.innerText || '').trim()).slice(0, 30);
      return { hasMenu: Boolean(menu), items };
    });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  }

  // Close upload dialog without publishing
  await page.locator('ytcp-uploads-dialog #ytcp-uploads-dialog-close-button').first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1500);

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
  console.log('YOUTUBE_SCHEDULE_DOM_OK:', outFile);
  await browser.close();
})().catch(e => {
  console.error('ERROR:', e.stack || e.message);
  process.exit(1);
});
