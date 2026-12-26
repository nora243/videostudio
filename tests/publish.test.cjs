const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { isServiceUrl, urls } = require('../src/service-urls.cjs');
const {
  validatePublishInput,
  samplePublishInput,
  normalizePacing,
  normalizeHashtags,
  buildCaption,
  buildYouTubeTitle,
  buildYouTubeDescription
} = require('../src/publish-input.cjs');
const {
  msUntilActiveWindow,
  computeNextVideoDelaySec,
  cancellableSleep,
  STOP_CODE
} = require('../src/human-pacing.cjs');
const { PublishRunner } = require('../src/publish-runner.cjs');
const {
  generateScheduleSlots,
  applyAutoScheduleToItems
} = require('../src/tiktok-schedule.cjs');
const {
  extractActiveAccountName,
  formatDateForSample
} = require('../src/facebook-publisher.cjs');

test('service-urls recognizes TikTok Studio, YouTube Studio, and Facebook Business URLs', () => {
  assert.equal(isServiceUrl('tiktok', urls.tiktok), true);
  assert.equal(isServiceUrl('tiktok', 'https://www.tiktok.com/tiktokstudio/content'), true);
  assert.equal(isServiceUrl('tiktok', 'https://evil.test/tiktokstudio/upload'), false);
  assert.equal(isServiceUrl('youtube', 'https://studio.youtube.com/channel/UC123'), true);
  assert.equal(isServiceUrl('facebook', 'https://business.facebook.com/latest/composer/'), true);
  assert.equal(isServiceUrl('facebook', 'https://www.facebook.com/reels/create'), true);
  assert.equal(urls.facebook, 'https://www.facebook.com/reels/create');
});

test('unified JSON expands one video list into TikTok + YouTube Shorts tasks with separate profiles', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-pub-multi-'));
  try {
    const clip = path.join(dir, 'clip1.mp4');
    fs.writeFileSync(clip, Buffer.from('fake-mp4-data'));

    const plan = validatePublishInput({
      version: 1,
      platforms: ['tiktok', 'youtube'],
      profiles: {
        tiktok: 'hunterhearshort@gmail.com',
        youtube: 'hoangson.hut@gmail.com'
      },
      defaults: {
        publishMode: 'post',
        visibility: 'public',
        hashtags: ['FYP', '#viral'],
        youtube: { madeForKids: false, autoAddShortsTag: true, tags: ['hài hước'] }
      },
      videos: [
        {
          id: 'ep-05',
          videoPath: './clip1.mp4',
          title: 'Tập 5: Ổ cắm trăm lỗ',
          description: 'Xin chào #fyp đây là video test',
          hashtags: ['#viral', 'meo_con', 'Meo_Con'],
          youtube: { tags: ['ổ cắm', 'phòng trọ'], alteredContent: true }
        }
      ]
    }, { baseDirectory: dir });

    assert.equal(plan.ok, true, plan.errors.join('; '));
    assert.equal(plan.videoCount, 1);
    assert.deepEqual(plan.platforms, ['tiktok', 'youtube']);
    assert.equal(plan.profiles.tiktok, 'hunterhearshort@gmail.com');
    assert.equal(plan.profiles.youtube, 'hoangson.hut@gmail.com');
    assert.equal(plan.items.length, 2);

    const tt = plan.items.find(i => i.platform === 'tiktok');
    const yt = plan.items.find(i => i.platform === 'youtube');
    assert.equal(tt.id, 'ep-05::tiktok');
    assert.equal(yt.id, 'ep-05::youtube');
    assert.deepEqual(tt.hashtags, ['viral', 'meo_con']);
    assert.equal(yt.title, 'Tập 5: Ổ cắm trăm lỗ #Shorts');
    assert.equal(yt.youtube.madeForKids, false);
    assert.equal(yt.youtube.alteredContent, true);
    assert.deepEqual(yt.youtube.tags, ['hài hước', 'ổ cắm', 'phòng trọ']);
    assert.match(yt.description, /#Shorts/);

    // Sample generator produces valid unified 3-channel schema
    const sample = samplePublishInput();
    const sampleCheck = validatePublishInput(sample, { checkFileExists: false });
    assert.equal(sampleCheck.ok, true, sampleCheck.errors.join('; '));
    assert.deepEqual(sampleCheck.platforms, ['tiktok', 'youtube', 'facebook']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('YouTube title respects 100-char limit and auto-appends #Shorts cleanly', () => {
  assert.equal(buildYouTubeTitle('Video test'), 'Video test #Shorts');
  assert.equal(buildYouTubeTitle('Video #shorts sẵn rồi'), 'Video #shorts sẵn rồi');
  const longTitle = 'A'.repeat(98);
  assert.equal(buildYouTubeTitle(longTitle).length, 98);
  assert.match(buildYouTubeDescription('Mô tả ngắn', ['haihuoc']), /#Shorts/);
});

test('human-pacing computes active window wait, long breaks, and supports instant cancellation', async () => {
  const inside = msUntilActiveWindow({ enabled: true, start: '08:00', end: '23:00' }, new Date('2026-12-15T10:30:00'));
  assert.equal(inside, 0);

  const beforeStart = msUntilActiveWindow({ enabled: true, start: '08:00', end: '23:00' }, new Date('2026-12-15T06:00:00'));
  assert.equal(beforeStart, 2 * 60 * 60 * 1000);

  const pacing = normalizePacing({ preset: 'natural', delayBetweenVideosSec: [100, 100], longBreakEvery: 3, longBreakSec: [600, 600] });
  assert.equal(computeNextVideoDelaySec({ publishedCount: 1, pacing }).seconds, 100);
  assert.equal(computeNextVideoDelaySec({ publishedCount: 3, pacing }).kind, 'long_break');
  assert.equal(computeNextVideoDelaySec({ publishedCount: 3, pacing }).seconds, 600);
  assert.equal(computeNextVideoDelaySec({ publishedCount: 3, pacing, waitBeforeSec: 45 }).seconds, 45);

  let stop = false;
  setTimeout(() => { stop = true; }, 40);
  await assert.rejects(
    () => cancellableSleep(5000, { shouldStop: () => stop, sliceMs: 15 }),
    err => err.code === STOP_CODE
  );
});

test('PublishRunner runs TikTok and YouTube on separate profiles from one JSON and supports retry', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-pub-run-'));
  try {
    const clip1 = path.join(dir, 'v1.mp4');
    fs.writeFileSync(clip1, '111');

    const usedProfiles = [];
    let ytCalls = 0;
    const mockTikTokPage = { url: () => urls.tiktok, isClosed: () => false };
    const mockYouTubePage = { url: () => urls.youtube, isClosed: () => false };

    const runner = new PublishRunner({
      root: dir,
      connect: async profileId => {
        usedProfiles.push(profileId);
        const page = profileId === 'p-yt' ? mockYouTubePage : mockTikTokPage;
        return { contexts: () => [{ pages: () => [page], newPage: async () => page }] };
      },
      getProfiles: () => [
        { id: 'p-tt', name: 'hunterhearshort@gmail.com', email: '', ready: true },
        { id: 'p-yt', name: 'hoangson.hut@gmail.com', email: '', ready: true }
      ],
      getActiveProfileId: () => 'p-tt',
      adapters: {
        tiktok: {
          checkSession: async () => ({ ok: true, account: 'TikTokAcc', url: urls.tiktok }),
          publishVideo: async () => ({ mode: 'dry_run', publishedAt: new Date().toISOString() })
        },
        youtube: {
          checkSession: async () => ({ ok: true, account: 'YTAcc', url: urls.youtube }),
          publishVideo: async () => {
            ytCalls++;
            if (ytCalls === 1) throw new Error('Simulated YouTube transient error');
            return { mode: 'dry_run', publishedAt: new Date().toISOString(), videoUrl: 'https://youtube.com/shorts/abc123' };
          }
        },
        facebook: null
      }
    });

    const plan = validatePublishInput({
      version: 1,
      platforms: ['tiktok', 'youtube'],
      profiles: { tiktok: 'hunterhearshort@gmail.com', youtube: 'hoangson.hut@gmail.com' },
      pacing: { preset: 'fast_safe', delayBetweenVideosSec: [0, 0], reviewBeforePostSec: [0, 0], longBreakEvery: 0 },
      videos: [{ id: 'v1', videoPath: clip1, title: 'Video 1', description: 'Mô tả 1', publishMode: 'dry_run' }]
    }, { baseDirectory: dir });
    assert.equal(plan.ok, true);

    runner.setPendingPlan(plan, { file: path.join(dir, 'list.json') });
    runner.start({});
    await runner.completion;

    assert.equal(runner.run.status, 'completed_with_errors');
    assert.equal(runner.run.items.find(i => i.platform === 'tiktok').status, 'completed');
    assert.equal(runner.run.items.find(i => i.platform === 'youtube').status, 'failed');
    assert.equal(usedProfiles.includes('p-tt'), true);
    assert.equal(usedProfiles.includes('p-yt'), true);

    runner.retry('v1::youtube');
    await runner.completion;
    assert.equal(runner.run.status, 'completed');
    assert.equal(runner.run.items.find(i => i.platform === 'youtube').status, 'completed');
    assert.equal(runner.run.items.find(i => i.platform === 'youtube').result.videoUrl, 'https://youtube.com/shorts/abc123');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeHashtags and buildCaption handle Vietnamese text and punctuation', () => {
  assert.deepEqual(normalizeHashtags(['#Đôi_Dép', 'đôi_dép', 'TuoiTho!']), ['Đôi_Dép', 'TuoiTho']);
  const cap = buildCaption('Kỷ niệm #tuoitho đẹp quá', ['tuoitho', 'hoainiem']);
  assert.deepEqual(cap.hashtags, ['hoainiem']);
  assert.equal(cap.fullPreview, 'Kỷ niệm #tuoitho đẹp quá #hoainiem');
});

test('tiktok-schedule enforces max 4 videos/day at 08:00, 12:00, 16:00, 20:00 and skips past/<20m slots', () => {
  // Now is 07:45 local time -> 08:00 is only 15m away (< 20m safety buffer), so first slot must be 12:00!
  const now = new Date(2026, 11, 16, 7, 45, 0, 0);
  const slots = generateScheduleSlots(6, {
    enabled: true,
    maxPerDay: 4,
    slots: ['08:00', '12:00', '16:00', '20:00'],
    minLeadMinutes: 20
  }, { now });

  assert.equal(slots.length, 6);
  assert.deepEqual(slots.map(s => `${s.localDate} ${s.time}`), [
    '2026-12-16 12:00',
    '2026-12-16 16:00',
    '2026-12-16 20:00',
    '2026-12-17 08:00',
    '2026-12-17 12:00',
    '2026-12-17 16:00'
  ]);

  // Earlier in the morning (07:30) -> all 4 slots fit on day 1, then wraps cleanly to day 2
  const earlyNow = new Date(2026, 11, 16, 7, 30, 0, 0);
  const earlySlots = generateScheduleSlots(5, {
    enabled: true,
    maxPerDay: 4,
    slots: ['08:00', '12:00', '16:00', '20:00'],
    minLeadMinutes: 20
  }, { now: earlyNow });
  assert.deepEqual(earlySlots.map(s => `${s.localDate} ${s.time}`), [
    '2026-12-16 08:00',
    '2026-12-16 12:00',
    '2026-12-16 16:00',
    '2026-12-16 20:00',
    '2026-12-17 08:00'
  ]);

  // Respects maxPerDay even if more slots are configured
  const capped = generateScheduleSlots(3, {
    enabled: true,
    maxPerDay: 2,
    slots: ['08:00', '12:00', '16:00', '20:00']
  }, { now: earlyNow });
  assert.deepEqual(capped.map(s => `${s.localDate} ${s.time}`), [
    '2026-12-16 08:00',
    '2026-12-16 12:00',
    '2026-12-17 08:00'
  ]);

  // Rejects exceeding TikTok 10-day window
  assert.throws(
    () => generateScheduleSlots(50, { enabled: true, maxPerDay: 4, slots: ['08:00', '12:00', '16:00', '20:00'] }, { now: earlyNow }),
    /10 ngày/
  );
});

test('applyAutoScheduleToItems schedules only TikTok tasks and leaves YouTube publishMode intact', () => {
  const now = new Date(2026, 11, 16, 7, 30, 0, 0);
  const items = [
    { id: 'v1::tiktok', platform: 'tiktok', publishMode: 'post', scheduleAt: null },
    { id: 'v1::youtube', platform: 'youtube', publishMode: 'post', scheduleAt: null },
    { id: 'v2::tiktok', platform: 'tiktok', publishMode: 'post', scheduleAt: null }
  ];
  applyAutoScheduleToItems(items, { enabled: true, maxPerDay: 4, slots: ['08:00', '12:00', '16:00', '20:00'] }, { now });
  assert.equal(items[0].publishMode, 'schedule');
  assert.equal(items[0].scheduledDisplay, '08:00 · 16/12/2026');
  assert.equal(items[1].publishMode, 'post');
  assert.equal(items[1].scheduleAt, null);
  assert.equal(items[2].publishMode, 'schedule');
  assert.equal(items[2].scheduledDisplay, '12:00 · 16/12/2026');
});

test('youtube-schedule enforces max 6 videos/day at 08:00, 11:00, 14:00, 17:00, 20:00, 23:00 with 15-min step', () => {
  const earlyNow = new Date(2026, 11, 16, 7, 30, 0, 0);
  const slots = generateScheduleSlots(8, {
    enabled: true,
    maxPerDay: 6,
    slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00']
  }, { platform: 'youtube', now: earlyNow });

  assert.deepEqual(slots.map(s => `${s.localDate} ${s.time}`), [
    '2026-12-16 08:00',
    '2026-12-16 11:00',
    '2026-12-16 14:00',
    '2026-12-16 17:00',
    '2026-12-16 20:00',
    '2026-12-16 23:00',
    '2026-12-17 08:00',
    '2026-12-17 11:00'
  ]);

  // Rejects minutes not divisible by 15 for YouTube Studio
  assert.throws(
    () => generateScheduleSlots(1, { enabled: true, maxPerDay: 6, slots: ['08:05'] }, { platform: 'youtube', now: earlyNow }),
    /15/
  );
});

test('facebook-schedule enforces max 6 videos/day at 08:00, 11:00, 14:00, 17:00, 20:00, 23:00 with 25-min lead & 29-day cap', () => {
  const now = new Date(2026, 11, 16, 7, 45, 0, 0);
  // 08:00 is only 15m away (< 25m safety lead), so starts at 11:00
  const slots = generateScheduleSlots(7, {
    enabled: true,
    maxPerDay: 6,
    slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00']
  }, { platform: 'facebook', now });

  assert.deepEqual(slots.map(s => `${s.localDate} ${s.time}`), [
    '2026-12-16 11:00',
    '2026-12-16 14:00',
    '2026-12-16 17:00',
    '2026-12-16 20:00',
    '2026-12-16 23:00',
    '2026-12-17 08:00',
    '2026-12-17 11:00'
  ]);
});

test('validatePublishInput propagates defaults.aiGenerated to Facebook items and respects overrides', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-pub-fb-ai-'));
  try {
    const clip = path.join(dir, 'fb.mp4');
    fs.writeFileSync(clip, Buffer.from('fake-mp4'));

    const plan = validatePublishInput({
      version: 1,
      platforms: ['facebook'],
      defaults: { aiGenerated: true },
      videos: [
        { id: 'fb-inherit', videoPath: './fb.mp4', title: 'Inherit AI' },
        { id: 'fb-entry-false', videoPath: './fb.mp4', title: 'Entry false', aiGenerated: false },
        { id: 'fb-override-false', videoPath: './fb.mp4', title: 'FB false', facebook: { aiGenerated: false } },
        { id: 'fb-override-true', videoPath: './fb.mp4', title: 'FB true', aiGenerated: false, facebook: { aiGenerated: true } }
      ]
    }, { baseDirectory: dir });

    assert.equal(plan.ok, true, plan.errors.join('; '));
    const byId = Object.fromEntries(plan.items.map(i => [i.id, i]));
    assert.equal(byId['fb-inherit'].aiGenerated, true);
    assert.equal(byId['fb-entry-false'].aiGenerated, false);
    assert.equal(byId['fb-override-false'].aiGenerated, false);
    assert.equal(byId['fb-override-true'].aiGenerated, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('facebook-publisher helpers extract account name and format dates matching UI sample', () => {
  assert.equal(extractActiveAccountName('Cười Cái Coi ơi, bạn đang nghĩ gì thế?'), 'Cười Cái Coi');
  assert.equal(extractActiveAccountName("What's on your mind, My Page?"), 'My Page');
  assert.equal(extractActiveAccountName('Mô tả thước phim của bạn...'), null);

  const dt = new Date(2026, 11, 26, 14, 30, 0, 0);
  assert.equal(formatDateForSample(dt, '25 Dec, 2026'), '26 Dec, 2026');
  assert.equal(formatDateForSample(dt, '25 thg 12, 2026'), '26 thg 12, 2026');
  assert.equal(formatDateForSample(dt, 'Dec 25, 2026'), 'Dec 26, 2026');
  assert.equal(formatDateForSample(dt, '25/12/2026'), '26/12/2026');
  assert.equal(formatDateForSample(dt, ''), '26 Dec, 2026');
});
