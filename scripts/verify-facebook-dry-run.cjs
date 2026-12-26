const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const fb = require('../src/facebook-publisher.cjs');
const { validatePublishInput } = require('../src/publish-input.cjs');

const DEFAULT_PROFILE_ID = 'fe74404f-5572-4da6-ba18-4754ed798cb6';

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
  const clipPath = process.argv[2] || 'C:\\Users\\hoang\\Videos\\Phim ngắn\\Phỏng vấn nhanh\\Tập 8 cậu vàng gác cổng.mp4';
  const profileId = process.argv[3] || DEFAULT_PROFILE_ID;
  const dir = path.join(process.env.APPDATA || '', 'video-studio', 'workspace', 'browser-profiles', profileId);

  const tomorrow17 = new Date();
  tomorrow17.setDate(tomorrow17.getDate() + 1);
  tomorrow17.setHours(17, 0, 0, 0);

  const plan = validatePublishInput({
    version: 1,
    platforms: ['facebook'],
    pacing: {
      preset: 'fast_safe',
      delayBetweenVideosSec: [0, 0],
      typingDelayMs: [20, 45],
      actionDelayMs: [350, 700],
      reviewBeforePostSec: [2, 3],
      longBreakEvery: 0
    },
    defaults: {
      aiGenerated: true
    },
    videos: [{
      id: 'fb-dry-01',
      videoPath: clipPath,
      title: 'Test Dry Run Facebook Reels',
      description: 'Test tự động đăng, bật nhãn AI & hẹn lịch Facebook Reels (ngày mai 17:00).',
      hashtags: ['phongvannhanh', 'haihuoc', 'xuonggaubong'],
      publishMode: 'schedule',
      scheduleAt: tomorrow17.toISOString(),
      facebook: {
        reel: true,
        pageName: 'Cười Cái Coi'
      }
    }]
  });
  if (!plan.ok) throw new Error(plan.errors.join('; '));

  const browser = await connectOrLaunch(dir);
  const context = browser.contexts()[0];
  const page = await context.newPage();

  try {
    const session = await fb.checkSession(page, { navigate: true });
    console.log('FB_SESSION:', JSON.stringify(session));
    if (!session.ok) throw new Error(session.message);

    const result = await fb.publishVideo(
      page,
      plan.items[0],
      { pacing: plan.pacing, publishModeOverride: 'dry_run', discardOnDryRun: true },
      { report: (stage, msg) => console.log(`[${stage}] ${msg}`) }
    );
    console.log('FB_DRY_RUN_RESULT:', JSON.stringify(result, null, 2));
    if (result.aiGenerated !== true) {
      throw new Error(`Expected result.aiGenerated === true, got ${result.aiGenerated}`);
    }
    if (!result.appliedSchedule) {
      throw new Error('Expected result.appliedSchedule to be set');
    }
  } finally {
    await page.close().catch(() => {});
    await browser.close().catch(() => {});
  }
})().catch(e => {
  console.error('FB_DRY_RUN_ERROR:', e.stack || e.message);
  process.exit(1);
});
