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
    if (!fs.existsSync(portFile)) throw new Error('No DevToolsActivePort');
    const port = Number(fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
    return chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 3000 });
  };
  try { return await tryConnect(); } catch {}
  try { fs.unlinkSync(portFile); } catch {}
  const exe = findBrowser();
  if (!exe) throw new Error('Chrome/Edge not found');
  const child = spawn(exe, [
    `--user-data-dir=${directory}`,
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
    'about:blank'
  ], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  console.log('Launched Chrome PID:', child.pid);
  for (let i = 0; i < 40; i++) {
    try {
      const b = await tryConnect();
      console.log('Connected to Chrome over CDP!');
      return b;
    } catch { await new Promise(r => setTimeout(r, 500)); }
  }
  throw new Error('Could not connect to launched Chrome');
}

async function inspectPage(page) {
  const frames = [];
  for (const frame of page.frames()) {
    try {
      const info = await frame.evaluate(() => {
        const visible = el => {
          const r = el.getBoundingClientRect();
          const s = getComputedStyle(el);
          return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
        };
        const pick = el => ({
          tag: el.tagName,
          id: el.id || undefined,
          type: el.getAttribute('type') || undefined,
          role: el.getAttribute('role') || undefined,
          e2e: el.getAttribute('data-e2e') || undefined,
          tt: el.getAttribute('data-tt') || el.getAttribute('data-testid') || undefined,
          name: el.getAttribute('name') || undefined,
          value: el.tagName === 'INPUT' && el.type !== 'file' ? el.value : undefined,
          label: el.getAttribute('aria-label') || undefined,
          placeholder: el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || undefined,
          accept: el.getAttribute('accept') || undefined,
          contenteditable: el.getAttribute('contenteditable') || undefined,
          checked: el.getAttribute('aria-checked') ?? (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio') ? String(el.checked) : undefined),
          disabled: el.disabled || el.getAttribute('aria-disabled') === 'true' || undefined,
          visible: visible(el),
          class: typeof el.className === 'string' ? el.className.slice(0, 140) : undefined,
          text: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140) || undefined
        });
        const fileInputs = [...document.querySelectorAll('input[type="file"]')].map(el => ({
          ...pick(el),
          outerHTML: el.outerHTML.slice(0, 500),
          parentClass: el.parentElement?.className?.slice?.(0, 120)
        }));
        const editables = [...document.querySelectorAll('textarea, [contenteditable="true"], .public-DraftEditor-content, .DraftEditor-root, [role="textbox"]')].map(pick);
        const inputs = [...document.querySelectorAll('input:not([type="file"])')].map(pick);
        const buttons = [...document.querySelectorAll('button, [role="button"], [role="switch"], [role="radio"], [role="checkbox"], [role="combobox"], select')].filter(visible).map(pick);
        const e2eNodes = [...document.querySelectorAll('[data-e2e]')].map(el => ({
          tag: el.tagName,
          e2e: el.getAttribute('data-e2e'),
          role: el.getAttribute('role') || undefined,
          visible: visible(el),
          class: typeof el.className === 'string' ? el.className.slice(0, 100) : undefined,
          text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) || undefined
        }));
        const labels = [...document.querySelectorAll('label')].filter(visible).map(pick);
        return {
          url: location.href,
          title: document.title,
          bodyText: (document.body?.innerText || '').slice(0, 5000),
          fileInputs,
          editables,
          inputs,
          buttons,
          labels,
          e2eNodes
        };
      });
      frames.push(info);
    } catch (e) {
      frames.push({ url: frame.url(), error: e.message });
    }
  }
  return { pageUrl: page.url(), frames };
}

(async () => {
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profile');
  const uploadArgIndex = process.argv.indexOf('--upload');
  const uploadFile = uploadArgIndex !== -1 ? process.argv[uploadArgIndex + 1] : null;
  const outArgIndex = process.argv.indexOf('--out');
  const outFile = outArgIndex !== -1 ? process.argv[outArgIndex + 1] : null;

  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  console.log('Opening/finding TikTok Studio upload page...');
  let page = context.pages().find(p => !p.isClosed() && /tiktok\.com\/tiktokstudio\/upload/i.test(p.url()));
  if (!page) {
    page = await context.newPage();
    await page.goto(UPLOAD_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
  }
  await page.bringToFront();
  console.log('Loaded URL:', page.url());
  await page.waitForTimeout(5000);
  const initialDom = await inspectPage(page);
  const result = { initial: initialDom };
  console.log('Initial DOM captured. File inputs:', initialDom.frames.map(f => f.fileInputs?.length || 0));

  if (uploadFile && fs.existsSync(uploadFile)) {
    const fileInput = page.locator('input[type="file"]').first();
    const count = await fileInput.count();
    if (count > 0) {
      console.log('Uploading test file:', uploadFile);
      await fileInput.setInputFiles(uploadFile);
      await page.waitForTimeout(8000);
      result.afterUpload8s = await inspectPage(page);
      console.log('Captured afterUpload8s');
      await page.waitForTimeout(8000);
      result.afterUpload16s = await inspectPage(page);
      console.log('Captured afterUpload16s');

      const showMore = page.locator('button, [role="button"], div, span').filter({ hasText: /^(Show more|Xem thêm)$/i }).first();
      if (await showMore.isVisible().catch(() => false)) {
        console.log('Clicking Show more...');
        await showMore.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(1500);
        result.afterShowMore = await inspectPage(page);
      }

      const scheduleOption = page.locator('label, [role="radio"], input[type="radio"]').filter({ hasText: /Schedule|Lên lịch/i }).first();
      if (await scheduleOption.isVisible().catch(() => false)) {
        console.log('Clicking Schedule option...');
        await scheduleOption.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(1500);
        result.afterScheduleClick = await inspectPage(page);
      }

      const whoCanWatch = page.locator('[data-e2e*="select"], [role="combobox"], button').filter({ hasText: /Everyone|Mọi người|Public|Công khai/i }).first();
      if (await whoCanWatch.isVisible().catch(() => false)) {
        console.log('Clicking visibility dropdown...');
        await whoCanWatch.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(1000);
        result.afterVisibilityOpen = await inspectPage(page);
        await page.keyboard.press('Escape').catch(() => {});
      }

      const discardBtn = page.locator('button, [role="button"]').filter({ hasText: /^(Discard|Hủy bỏ|Hủy)$/i }).first();
      if (await discardBtn.isVisible().catch(() => false)) {
        console.log('Clicking Discard...');
        await discardBtn.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(1500);
        result.discardModal = await inspectPage(page);
        const confirmDiscard = page.locator('[role="dialog"] button, .TUXModal button, [class*="modal"] button').filter({ hasText: /Discard|Hủy bỏ|Xác nhận|Confirm/i }).last();
        if (await confirmDiscard.isVisible().catch(() => false)) {
          console.log('Confirming Discard...');
          await confirmDiscard.click({ timeout: 4000 }).catch(() => {});
          await page.waitForTimeout(1500);
        }
      }
    } else {
      result.uploadError = 'No input[type="file"] found on page';
    }
  }

  const json = JSON.stringify(result, null, 2);
  if (outFile) {
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, json, 'utf8');
    console.log('WROTE:', outFile, 'BYTES:', json.length);
  } else {
    console.log(json);
  }
  await browser.close();
})().catch(e => {
  console.error('ERROR:', e.stack || e.message);
  process.exit(1);
});
