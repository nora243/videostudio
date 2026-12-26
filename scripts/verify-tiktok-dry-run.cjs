const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const tiktok = require('../src/tiktok-publisher.cjs');
const { validatePublishInput } = require('../src/publish-input.cjs');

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
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profile');

  const tomorrow16 = new Date();
  tomorrow16.setDate(tomorrow16.getDate() + 1);
  tomorrow16.setHours(16, 0, 0, 0);

  const plan = validatePublishInput({
    version: 1,
    platform: 'tiktok',
    pacing: {
      preset: 'fast_safe',
      delayBetweenVideosSec: [0, 0],
      typingDelayMs: [20, 45],
      actionDelayMs: [350, 700],
      reviewBeforePostSec: [2, 3],
      longBreakEvery: 0
    },
    videos: [{
      id: 'dry-test-01',
      videoPath: clipPath,
      title: 'Test Dry Run TikTok Schedule',
      description: 'Test hẹn lịch tự động TikTok Studio (ngày mai 16:00).',
      hashtags: ['phongvannhanh', 'haihuoc'],
      publishMode: 'schedule',
      scheduleAt: tomorrow16.toISOString(),
      visibility: 'public',
      aiGenerated: false,
      waitForChecks: false
    }]
  });
  if (!plan.ok) throw new Error(plan.errors.join('; '));

  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  let page = context.pages().find(p => !p.isClosed() && /tiktok\.com\/tiktokstudio/i.test(p.url()));
  if (!page) page = await context.newPage();

  const session = await tiktok.checkSession(page, { navigate: true });
  console.log('SESSION:', JSON.stringify(session));
  if (!session.ok) throw new Error(session.message);

  const result = await tiktok.publishVideo(
    page,
    plan.items[0],
    { pacing: plan.pacing, publishModeOverride: 'dry_run', discardOnDryRun: true },
    { report: (stage, msg) => console.log(`[${stage}] ${msg}`) }
  );
  console.log('DRY_RUN_RESULT:', JSON.stringify(result, null, 2));
  await browser.close();
})().catch(e => {
  console.error('DRY_RUN_ERROR:', e.stack || e.message);
  process.exit(1);
});
