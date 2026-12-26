const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const yt = require('../src/youtube-publisher.cjs');
const { validatePublishInput } = require('../src/publish-input.cjs');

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

(async () => {
  const clipPath = process.argv[2] || 'E:\\Tools\\ComfyColab\\outputs\\pv_11_doi_dep_to_ong\\PV11_SHOT_03.mp4';
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profiles', PROFILE_ID);

  const tomorrow17 = new Date();
  tomorrow17.setDate(tomorrow17.getDate() + 1);
  tomorrow17.setHours(17, 0, 0, 0);

  const plan = validatePublishInput({
    version: 1,
    platforms: ['youtube'],
    pacing: {
      preset: 'fast_safe',
      delayBetweenVideosSec: [0, 0],
      typingDelayMs: [20, 45],
      actionDelayMs: [350, 700],
      reviewBeforePostSec: [2, 3],
      longBreakEvery: 0
    },
    videos: [{
      id: 'yt-dry-01',
      videoPath: clipPath,
      title: 'Test Dry Run Lên Lịch YouTube Shorts',
      description: 'Test tự động hẹn lịch đăng YouTube Shorts (ngày mai 17:00).',
      hashtags: ['phongvannhanh', 'haihuoc'],
      publishMode: 'schedule',
      scheduleAt: tomorrow17.toISOString(),
      visibility: 'public',
      waitForChecks: false,
      youtube: {
        madeForKids: false,
        alteredContent: false,
        tags: ['phỏng vấn nhanh', 'hài hước']
      }
    }]
  });
  if (!plan.ok) throw new Error(plan.errors.join('; '));

  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  let page = context.pages().find(p => !p.isClosed() && /studio\.youtube\.com/i.test(p.url()));
  if (!page) page = await context.newPage();

  const session = await yt.checkSession(page, { navigate: true });
  console.log('YT_SESSION:', JSON.stringify(session));
  if (!session.ok) throw new Error(session.message);

  const result = await yt.publishVideo(
    page,
    plan.items[0],
    { pacing: plan.pacing, publishModeOverride: 'dry_run', discardOnDryRun: true },
    { report: (stage, msg) => console.log(`[${stage}] ${msg}`) }
  );
  console.log('YT_DRY_RUN_RESULT:', JSON.stringify(result, null, 2));

  // Also clean up any leftover PV11 SHOT 03 drafts from earlier DOM inspection
  const channelMatch = page.url().match(/\/channel\/([^/?#]+)/);
  if (channelMatch) {
    for (const tab of ['short', 'upload']) {
      await page.goto(`https://studio.youtube.com/channel/${channelMatch[1]}/videos/${tab}`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
      await page.waitForTimeout(2500);
      for (let i = 0; i < 4; i++) {
        const row = page.locator('ytcp-video-row').filter({ hasText: /PV11 SHOT 03|Test Dry Run Đôi dép tổ ong/i }).first();
        if (!(await row.isVisible().catch(() => false))) break;
        await row.hover().catch(() => {});
        await page.waitForTimeout(400);
        const opt = row.locator('#options-button, ytcp-icon-button[icon="icons:more-vert"], ytcp-icon-button[aria-label*="Tùy chọn" i], ytcp-icon-button[aria-label*="Options" i]').first();
        if (!(await opt.isVisible().catch(() => false))) break;
        await opt.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(600);
        const del = page.locator('tp-yt-paper-item').filter({ hasText: /Delete forever|Xóa vĩnh viễn/i }).first();
        if (!(await del.isVisible().catch(() => false))) { await page.keyboard.press('Escape'); break; }
        await del.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(800);
        const chk = page.locator('ytcp-video-delete-dialog #confirm-checkbox, #confirm-checkbox').first();
        if (await chk.isVisible().catch(() => false)) await chk.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(400);
        const delBtn = page.locator('ytcp-video-delete-dialog #delete-button, #delete-button').first();
        if (await delBtn.isVisible().catch(() => false)) {
          await delBtn.click({ timeout: 4000 }).catch(() => {});
          console.log('Cleaned leftover test draft in tab:', tab);
          await page.waitForTimeout(2000);
        }
      }
    }
  }

  await browser.close();
})().catch(e => {
  console.error('YT_DRY_RUN_ERROR:', e.stack || e.message);
  process.exit(1);
});
