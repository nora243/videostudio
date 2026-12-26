const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PROFILE_ID = 'fe74404f-5572-4da6-ba18-4754ed798cb6';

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

async function dumpPage(page) {
  return page.evaluate(() => {
    const visible = el => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const pick = el => ({
      tag: el.tagName,
      id: el.id || undefined,
      role: el.getAttribute('role') || undefined,
      type: el.getAttribute('type') || undefined,
      label: el.getAttribute('aria-label') || undefined,
      placeholder: el.getAttribute('placeholder') || el.getAttribute('aria-placeholder') || undefined,
      checked: el.getAttribute('aria-checked') || undefined,
      disabled: el.disabled || el.getAttribute('aria-disabled') === 'true' || undefined,
      value: el.tagName === 'INPUT' && el.type !== 'file' ? el.value : undefined,
      text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) || undefined
    });
    return {
      url: location.href,
      title: document.title,
      bodyText: (document.body?.innerText || '').slice(0, 3500),
      fileInputs: [...document.querySelectorAll('input[type="file"]')].map(e => ({ accept: e.accept, multiple: e.multiple, outerHTML: e.outerHTML.slice(0, 300) })),
      editables: [...document.querySelectorAll('[contenteditable="true"], textarea, [role="textbox"]')].filter(visible).map(pick),
      inputs: [...document.querySelectorAll('input:not([type="file"])')].filter(visible).map(pick),
      radios: [...document.querySelectorAll('[role="radio"], [role="switch"], [role="checkbox"]')].filter(visible).map(pick),
      buttons: [...document.querySelectorAll('button, [role="button"], [role="tab"], [role="combobox"]')].filter(visible).map(pick).slice(0, 90)
    };
  });
}

(async () => {
  const clipPath = process.argv[2] || 'C:\\Users\\hoang\\Videos\\Phim ngắn\\Phỏng vấn nhanh\\Tập 8 cậu vàng gác cổng.mp4';
  const outFile = process.argv[3];
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profiles', PROFILE_ID);

  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  const page = await context.newPage();
  const out = {};

  // 1. Check Meta Business Suite Reels Composer directly
  console.log('Opening Meta Business Suite Reels Composer...');
  await page.goto('https://business.facebook.com/latest/reels_composer', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(7000);
  out.reelsComposerInitial = await dumpPage(page);
  console.log('Reels Composer URL:', out.reelsComposerInitial.url, 'fileInputs:', out.reelsComposerInitial.fileInputs.length);

  // Check if XuongGauBongVN is currently selected or in page switcher
  if (!/xưởng gấu bông|xuonggaubong/i.test(out.reelsComposerInitial.bodyText)) {
    // Check Business Suite home / asset switcher to see all available pages & asset_ids
    console.log('Looking for XuongGauBongVN in page switcher...');
    const switcher = page.locator('[role="combobox"], [role="button"]').filter({ hasText: /Hoàng Sơn|Trang|Page|Account/i }).first();
    if (await switcher.isVisible().catch(() => false)) {
      await switcher.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(1500);
      out.afterSwitcherClick = await dumpPage(page);
      const targetPage = page.locator('[role="option"], [role="menuitem"], [role="button"], a, div').filter({ hasText: /Xưởng Gấu Bông|XuongGauBong/i }).first();
      if (await targetPage.isVisible().catch(() => false)) {
        await targetPage.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(4000);
        out.afterSelectXuongGauBong = await dumpPage(page);
      } else {
        await page.keyboard.press('Escape').catch(() => {});
      }
    }
  }

  // If we have a file input on Reels Composer, upload test clip to inspect Steps 1, 2, 3 (Schedule)!
  let fileInput = page.locator('input[type="file"]').first();
  if (await fileInput.count() === 0) {
    // Some Meta Business Suite builds mount <input type="file"> when clicking "Thêm video" / "Add video"
    const addVideoBtn = page.locator('button, [role="button"]').filter({ hasText: /Thêm video|Add video/i }).first();
    if (await addVideoBtn.isVisible().catch(() => false)) {
      console.log('Clicking Add video button (checking filechooser)...');
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 6000 }).catch(() => null),
        addVideoBtn.click({ timeout: 5000 }).catch(() => {})
      ]);
      if (chooser) {
        console.log('Got filechooser! Setting clip...');
        await chooser.setFiles(clipPath);
        await page.waitForTimeout(8000);
        out.afterUpload = await dumpPage(page);
      }
    }
  } else {
    console.log('Uploading clip via input[type="file"]...');
    await fileInput.setInputFiles(clipPath);
    await page.waitForTimeout(8000);
    out.afterUpload = await dumpPage(page);
  }

  if (out.afterUpload) {
    console.log('Uploaded! Inspecting Next -> Edit -> Share/Schedule steps...');
    for (let step = 1; step <= 3; step++) {
      const nextBtn = page.locator('button, [role="button"]').filter({ hasText: /^(Tiếp|Next)$/i }).last();
      if (await nextBtn.isVisible().catch(() => false)) {
        const disabled = await nextBtn.evaluate(e => e.disabled || e.getAttribute('aria-disabled') === 'true').catch(() => true);
        console.log(`Step ${step} Next button visible, disabled=${disabled}`);
        if (!disabled) {
          await nextBtn.click({ timeout: 5000 }).catch(() => {});
          await page.waitForTimeout(2500);
          out[`afterNext${step}`] = await dumpPage(page);
        }
      }
    }

    // Try clicking "Lên lịch" / "Schedule" tab or button on Share step!
    const schedBtn = page.locator('[role="radio"], [role="tab"], button, [role="button"]').filter({ hasText: /^(Lên lịch|Schedule)$/i }).first();
    if (await schedBtn.isVisible().catch(() => false)) {
      console.log('Clicking Schedule option on Meta Business Suite...');
      await schedBtn.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(2000);
      out.afterScheduleClick = await dumpPage(page);
    }
  }

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
  console.log('FACEBOOK_INSPECT_OK:', outFile);
  await page.close().catch(() => {});
  await browser.close();
})().catch(e => {
  console.error('ERROR:', e.stack || e.message);
  process.exit(1);
});
