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

async function inspectUploadDialog(page) {
  return page.evaluate(() => {
    const walk = (root, out = []) => {
      if (!root) return out;
      const children = root.children || [];
      for (const el of children) {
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
      placeholder: el.getAttribute('placeholder') || undefined,
      checked: el.getAttribute('aria-checked') || undefined,
      disabled: el.disabled || el.getAttribute('aria-disabled') === 'true' || undefined,
      text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 120) || undefined
    });
    const textboxes = all.filter(e => visible(e) && (e.getAttribute('contenteditable') === 'true' || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && e.type !== 'hidden' && e.type !== 'file'))).map(e => ({
      ...pick(e),
      parentId: e.closest('[id]')?.id,
      hostTag: e.getRootNode()?.host?.tagName,
      hostId: e.getRootNode()?.host?.id
    }));
    const radios = all.filter(e => visible(e) && (e.tagName === 'TP-YT-PAPER-RADIO-BUTTON' || e.getAttribute('role') === 'radio')).map(pick);
    const buttons = all.filter(e => visible(e) && (e.tagName === 'YTCP-BUTTON' || e.id === 'next-button' || e.id === 'done-button' || e.id === 'toggle-button' || e.id === 'close-button')).map(pick);
    const progress = all.filter(e => visible(e) && /PROGRESS|CHECKS|VIDEO-URL|VIDEO-INFO/i.test(e.tagName + ' ' + e.className + ' ' + e.id)).map(pick).slice(0, 20);
    const links = all.filter(e => visible(e) && e.tagName === 'A' && /youtu\.be|youtube\.com\/shorts|youtube\.com\/watch/i.test(e.href || '')).map(e => ({ href: e.href, text: e.innerText?.trim() }));
    return {
      hasUploadDialog: Boolean(document.querySelector('ytcp-uploads-dialog')),
      text: (dlg.innerText || '').slice(0, 3000),
      textboxes,
      radios,
      buttons,
      progress,
      links
    };
  });
}

(async () => {
  const clipPath = process.argv[2];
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
  await page.waitForTimeout(4500);

  // Open upload dialog
  const uploadIcon = page.locator('#upload-icon, #create-icon').first();
  await uploadIcon.click({ timeout: 10000 });
  await page.waitForTimeout(1500);
  if (await page.locator('input[type="file"]').count() === 0) {
    const uploadItem = page.locator('#text-item-0, tp-yt-paper-item').filter({ hasText: /Upload videos|Tải video lên/i }).first();
    if (await uploadItem.isVisible().catch(() => false)) {
      await uploadItem.click({ timeout: 5000 });
      await page.waitForTimeout(1500);
    }
  }

  await page.locator('input[type="file"]').first().setInputFiles(clipPath);
  await page.locator('#title-textarea #textbox, ytcp-uploads-dialog #textbox').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(4000);

  const out = {};
  out.step1Details = await inspectUploadDialog(page);

  // Expand Show more
  const toggleMore = page.locator('ytcp-uploads-dialog #toggle-button').first();
  if (await toggleMore.isVisible().catch(() => false)) {
    await toggleMore.scrollIntoViewIfNeeded().catch(() => {});
    await toggleMore.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1500);
    out.step1ShowMore = await inspectUploadDialog(page);
  }

  // Click Not made for kids
  const notKids = page.locator('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]').first();
  if (await notKids.isVisible().catch(() => false)) {
    await notKids.scrollIntoViewIfNeeded().catch(() => {});
    await notKids.click({ timeout: 5000 });
    await page.waitForTimeout(600);
  }

  const nextBtn = page.locator('#next-button').first();
  await nextBtn.click({ timeout: 5000 });
  await page.waitForTimeout(1200);
  out.step2Elements = await inspectUploadDialog(page);

  await nextBtn.click({ timeout: 5000 });
  await page.waitForTimeout(1200);
  out.step3Checks = await inspectUploadDialog(page);

  await nextBtn.click({ timeout: 5000 });
  await page.waitForTimeout(1200);
  out.step4Visibility = await inspectUploadDialog(page);

  // Click Schedule radio to see schedule controls
  const schedRadio = page.locator('#schedule-radio-button, tp-yt-paper-radio-button[name="SCHEDULE"]').first();
  if (await schedRadio.isVisible().catch(() => false)) {
    await schedRadio.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1200);
    out.step4Schedule = await inspectUploadDialog(page);
  }

  // Close dialog without publishing
  await page.locator('ytcp-uploads-dialog #close-button').first().click({ timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(2000);

  // Clean up ALL PV11_SHOT_03 test drafts from Shorts & Videos list!
  const channelMatch = page.url().match(/\/channel\/([^/?#]+)/);
  let deleted = 0;
  if (channelMatch) {
    for (const tab of ['short', 'upload']) {
      await page.goto(`https://studio.youtube.com/channel/${channelMatch[1]}/videos/${tab}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(3000);
      for (let k = 0; k < 5; k++) {
        const row = page.locator('ytcp-video-row').filter({ hasText: /PV11_SHOT_03/i }).first();
        if (!(await row.isVisible().catch(() => false))) break;
        await row.hover().catch(() => {});
        await page.waitForTimeout(400);
        const optBtn = row.locator('#options-button, ytcp-icon-button[icon="icons:more-vert"], ytcp-icon-button[aria-label*="Tùy chọn" i], ytcp-icon-button[aria-label*="Options" i]').first();
        if (!(await optBtn.isVisible().catch(() => false))) break;
        await optBtn.click({ timeout: 4000 });
        await page.waitForTimeout(600);
        const delItem = page.locator('tp-yt-paper-item').filter({ hasText: /Delete forever|Xóa vĩnh viễn/i }).first();
        if (!(await delItem.isVisible().catch(() => false))) { await page.keyboard.press('Escape'); break; }
        await delItem.click({ timeout: 4000 });
        await page.waitForTimeout(800);
        const chk = page.locator('ytcp-video-delete-dialog #confirm-checkbox, #confirm-checkbox').first();
        if (await chk.isVisible().catch(() => false)) await chk.click({ timeout: 4000 });
        await page.waitForTimeout(400);
        const delBtn = page.locator('ytcp-video-delete-dialog #delete-button, #delete-button').first();
        if (await delBtn.isVisible().catch(() => false)) {
          await delBtn.click({ timeout: 4000 });
          deleted++;
          await page.waitForTimeout(2000);
        }
      }
    }
  }
  out.deletedDrafts = deleted;

  fs.writeFileSync(outFile, JSON.stringify(out, null, 2), 'utf8');
  console.log('YOUTUBE_DEEP_OK:', outFile, 'deletedDrafts:', deleted);
  await browser.close();
})().catch(e => {
  console.error('ERROR:', e.stack || e.message);
  process.exit(1);
});
