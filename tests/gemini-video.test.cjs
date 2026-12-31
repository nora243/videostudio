const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  sanitizePathSegment,
  listScriptFolders,
  summarizeScriptFolders,
  parseScriptFile,
  scanScriptsDirectory
} = require('../src/gemini-script-parser.cjs');
const { classifyGeminiVideoError } = require('../src/gemini-video.cjs');
const { GeminiVideoRunner, defaultProfileSelection } = require('../src/gemini-video-runner.cjs');

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-gv-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeFakeMp4(file, width = 720, height = 1280, durationSec = 5) {
  const mvhd = Buffer.alloc(108);
  mvhd.writeUInt32BE(108, 0);
  mvhd.write('mvhd', 4, 'ascii');
  mvhd.writeUInt32BE(1000, 20);
  mvhd.writeUInt32BE(durationSec * 1000, 24);

  const tkhd = Buffer.alloc(92);
  tkhd.writeUInt32BE(92, 0);
  tkhd.write('tkhd', 4, 'ascii');
  tkhd.writeUInt32BE(width * 65536, 84);
  tkhd.writeUInt32BE(height * 65536, 88);

  const trak = Buffer.concat([Buffer.alloc(8), tkhd]);
  trak.writeUInt32BE(trak.length, 0);
  trak.write('trak', 4, 'ascii');

  const moov = Buffer.concat([Buffer.alloc(8), mvhd, trak]);
  moov.writeUInt32BE(moov.length, 0);
  moov.write('moov', 4, 'ascii');

  const ftyp = Buffer.alloc(24);
  ftyp.writeUInt32BE(24, 0);
  ftyp.write('ftyp', 4, 'ascii');
  ftyp.write('isom', 8, 'ascii');

  const mdatPayload = Buffer.alloc(2048);
  const mdat = Buffer.concat([Buffer.alloc(8), mdatPayload]);
  mdat.writeUInt32BE(mdat.length, 0);
  mdat.write('mdat', 4, 'ascii');

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([ftyp, moov, mdat]));
}

test('sanitizePathSegment removes illegal chars and handles Windows reserved names', () => {
  assert.equal(sanitizePathSegment('WI01:SHOT*01?'), 'WI01_SHOT_01_');
  assert.equal(sanitizePathSegment('CON'), '_CON');
  assert.equal(sanitizePathSegment('..'), 'item');
  assert.equal(sanitizePathSegment('a b c. '), 'a_b_c');
});

test('parseScriptFile handles shots, items (asmr & laser), and scenes formats', t => {
  const dir = makeTempDir(t);
  const outputs = path.join(dir, 'outputs');

  const shotsFile = path.join(dir, 'wi_01_demo.json');
  fs.writeFileSync(shotsFile, JSON.stringify({
    project: { title: 'What If 01', aspect_ratio: '9:16', style: 'Live-action documentary' },
    assets: {
      IMG_1: { type: 'start_frame', gen_prompt: 'Balcony view overlooking city street.' }
    },
    shots: [
      {
        id: 'WI01_SHOT_01',
        title: 'Giây 1',
        duration: 8,
        refs: ['IMG_1'],
        prompt: {
          summary: '[reference generation] Floating cup from <Picture 1>.',
          detail: 'Camera tilts upward smoothly.',
          sound: 'Soft wind.'
        }
      }
    ]
  }));

  const parsedShots = parseScriptFile(shotsFile, outputs);
  assert.equal(parsedShots.format, 'shots');
  assert.equal(parsedShots.outputDir, path.join(outputs, 'wi_01_demo'));
  assert.equal(parsedShots.scenes[0].outputFile, path.join(outputs, 'wi_01_demo', 'WI01_SHOT_01.mp4'));
  assert.match(parsedShots.scenes[0].prompt, /9:16/);
  assert.match(parsedShots.scenes[0].prompt, /8 seconds/);
  assert.match(parsedShots.scenes[0].prompt, /Balcony view overlooking city street/);
  assert.doesNotMatch(parsedShots.scenes[0].prompt, /\[reference generation\]/i);

  const itemsFile = path.join(dir, 'asmr_01.json');
  fs.writeFileSync(itemsFile, JSON.stringify({
    template: 'asmr_cut_half',
    project: { title: 'ASMR 01', aspect_ratio: '9:16', style: 'Macro ASMR' },
    items: [
      {
        id: 'CUT_01',
        title: 'Cắt bóng golf',
        duration: 6,
        first_frame: { gen_prompt: 'Intact white golf ball.' },
        last_frame: { edit_prompt: 'Split golf ball showing neon core.' },
        cutting_spec: { object_name: 'golf ball', tool: 'cleaver' },
        video_prompt: { motion: 'From Picture 1 to Picture 2.', sound: 'Crisp snap.' }
      }
    ]
  }));
  const parsedItems = parseScriptFile(itemsFile, outputs);
  assert.equal(parsedItems.format, 'items');
  assert.equal(parsedItems.template, 'asmr_cut_half');
  assert.equal(parsedItems.scenes[0].id, 'CUT_01');
  assert.match(parsedItems.scenes[0].prompt, /Intact white golf ball/);
  assert.match(parsedItems.scenes[0].prompt, /the opening frame/);
  assert.match(parsedItems.scenes[0].prompt, /golf ball/);

  const scenesFile = path.join(dir, 'legacy_01.json');
  fs.writeFileSync(scenesFile, JSON.stringify({
    title: 'Legacy',
    ratio: '16:9',
    scenes: [{ id: 1, duration_seconds: 5, description_vi: 'Cảnh mở đầu', video_prompt_en: 'Sunrise over mountains' }]
  }));
  const parsedScenes = parseScriptFile(scenesFile, outputs);
  assert.equal(parsedScenes.format, 'scenes');
  assert.equal(parsedScenes.scenes[0].id, '1');
  assert.match(parsedScenes.scenes[0].prompt, /Sunrise over mountains/);
});

test('scanScriptsDirectory scans nested folders, counts existing mp4, and tolerates invalid JSON', t => {
  const dir = makeTempDir(t);
  const scriptsDir = path.join(dir, 'kich-ban');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(path.join(scriptsDir, 'SUB_A'), { recursive: true });

  const s1 = path.join(scriptsDir, 'SUB_A', 'ep_01.json');
  fs.writeFileSync(s1, JSON.stringify({
    project: { title: 'Ep 01' },
    shots: [
      { id: 'S01', title: 'One', prompt: { summary: 'A' } },
      { id: 'S02', title: 'Two', prompt: { summary: 'B' } }
    ]
  }));
  makeFakeMp4(path.join(outputsDir, 'ep_01', 'S01.mp4'));
  fs.writeFileSync(path.join(scriptsDir, 'broken.json'), '{not valid json');
  fs.writeFileSync(path.join(scriptsDir, 'other.json'), JSON.stringify({ hello: 'world' }));

  const catalog = scanScriptsDirectory(scriptsDir, outputsDir);
  assert.equal(catalog.scripts.length, 1);
  assert.equal(catalog.scripts[0].category, 'SUB_A');
  assert.equal(catalog.scripts[0].existingCount, 1);
  assert.equal(catalog.scripts[0].totalScenes, 2);
  assert.equal(catalog.warnings.length, 2);
});

test('scanScriptsDirectory sorts episodes descending within each category', t => {
  const dir = makeTempDir(t);
  const scriptsDir = path.join(dir, 'kich-ban');
  const outputsDir = path.join(dir, 'outputs');
  const catDir = path.join(scriptsDir, 'NGHE_KHONG_CO_THAT');
  fs.mkdirSync(catDir, { recursive: true });

  const files = [
    ['nghe_2_a.json', 'Nghề Không Có Thật - Tập 2'],
    ['nghe_48_d.json', 'Nghề Không Có Thật - Tập 48'],
    ['nghe_9_b.json', 'Nghề Không Có Thật - Tập 9'],
    ['nghe_47_c_1980.json', 'Nghề Không Có Thật - Tập 47']
  ];
  for (const [name, title] of files) {
    fs.writeFileSync(path.join(catDir, name), JSON.stringify({
      project: { title },
      shots: [{ id: 'S01', title: 'One', prompt: { summary: 'A' } }]
    }));
  }

  const catalog = scanScriptsDirectory(scriptsDir, outputsDir);
  assert.deepEqual(
    catalog.scripts.map(s => s.fileName),
    ['nghe_48_d.json', 'nghe_47_c_1980.json', 'nghe_9_b.json', 'nghe_2_a.json']
  );
});

test('classifyGeminiVideoError identifies auth, quota, and policy errors', () => {
  assert.equal(classifyGeminiVideoError('', 'https://accounts.google.com/signin').code, 'GEMINI_AUTH_REQUIRED');
  assert.equal(classifyGeminiVideoError('Please sign in to continue').code, 'GEMINI_AUTH_REQUIRED');

  const quota = classifyGeminiVideoError("You've reached your daily video generation limit. Try again tomorrow.");
  assert.equal(quota.code, 'GEMINI_QUOTA_LIMIT');
  assert.equal(quota.profileBlocked, true);
  assert.equal(quota.retryable, false);

  const policy = classifyGeminiVideoError("I can't generate that video because it violates our safety guidelines.");
  assert.equal(policy.code, 'GEMINI_POLICY_BLOCKED');
  assert.equal(policy.profileBlocked, false);
  assert.equal(policy.retryable, true);
  assert.equal(policy.softenPrompt, true);

  assert.equal(classifyGeminiVideoError('Here is your completed answer.'), null);
});

test('defaultProfileSelection prefers hunterhearshort@gmail.com', () => {
  const profiles = [
    { id: 'p1', name: 'other@gmail.com', enabled: true },
    { id: 'p2', name: 'hunterhearshort@gmail.com', enabled: false }
  ];
  assert.deepEqual(defaultProfileSelection(profiles), ['p2']);
});

test('GeminiVideoRunner executes in parallel across 2 profiles and saves cleaned renamed mp4s', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_parallel.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Parallel Demo', aspect_ratio: '9:16' },
    shots: [
      { id: 'SHOT_A', title: 'A', duration: 6, prompt: { summary: 'A' } },
      { id: 'SHOT_B', title: 'B', duration: 6, prompt: { summary: 'B' } }
    ]
  }));

  const profiles = [
    { id: 'p1', name: 'hunterhearshort@gmail.com' },
    { id: 'p2', name: 'second@gmail.com' }
  ];

  let active = 0;
  let maxActive = 0;
  const cleaned = [];

  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => profiles,
    executable: () => 'fake-chrome',
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    connect: async () => ({
      contexts: () => [{
        newPage: async () => ({ close: async () => {}, isClosed: () => false })
      }]
    }),
    generateVideo: async (_page, { rawPath }) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise(r => setTimeout(r, 40));
      makeFakeMp4(rawPath);
      active--;
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 }, conversationUrl: 'https://gemini.google.com/app/abc123' };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      cleaned.push(outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 }, report: { detection: { isConfident: true } } };
    }
  });

  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start(['p1', 'p2']);
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.equal(maxActive, 2, 'Both profiles must run in parallel');
  assert.equal(cleaned.length, 2);
  assert.ok(fs.existsSync(path.join(outputsDir, 'ep_parallel', 'SHOT_A.mp4')));
  assert.ok(fs.existsSync(path.join(outputsDir, 'ep_parallel', 'SHOT_B.mp4')));
});

test('GeminiVideoRunner fails over task to another profile on quota limit', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_quota.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Quota Demo' },
    shots: [{ id: 'ONLY_1', title: 'One', prompt: { summary: 'Test' } }]
  }));

  const profiles = [
    { id: 'p1', name: 'limited@gmail.com' },
    { id: 'p2', name: 'healthy@gmail.com' }
  ];

  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => profiles,
    executable: () => 'fake-chrome',
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    connect: async id => ({
      contexts: () => [{
        newPage: async () => ({ _pid: id, close: async () => {}, isClosed: () => false })
      }]
    }),
    generateVideo: async (page, { rawPath }) => {
      if (page._pid === 'p1') {
        const err = new Error('Quota reached');
        err.code = 'GEMINI_QUOTA_LIMIT';
        err.profileBlocked = true;
        err.retryable = false;
        throw err;
      }
      await new Promise(r => setTimeout(r, 25));
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 } };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start(['p1', 'p2']);
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.equal(runner.profileStates.p1.status, 'quota_exhausted');
  assert.equal(runner.tasks[0].status, 'completed');
  assert.equal(runner.tasks[0].profileId, 'p2');
  assert.ok(fs.existsSync(path.join(outputsDir, 'ep_quota', 'ONLY_1.mp4')));
});

test('GeminiVideoRunner retries transient failure, skips existing files, and recovers interrupted state', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_retry.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Retry Demo' },
    shots: [
      { id: 'EXIST', title: 'Already exists', prompt: { summary: 'Skip me' } },
      { id: 'FLAKY', title: 'Flaky', prompt: { summary: 'Retry me' } }
    ]
  }));
  makeFakeMp4(path.join(outputsDir, 'ep_retry', 'EXIST.mp4'));

  let flakyCalls = 0;
  const profiles = [{ id: 'p1', name: 'hunterhearshort@gmail.com' }];

  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => profiles,
    executable: () => 'fake-chrome',
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    connect: async () => ({
      contexts: () => [{
        newPage: async () => ({ close: async () => {}, isClosed: () => false })
      }]
    }),
    generateVideo: async (_page, { rawPath }) => {
      flakyCalls++;
      if (flakyCalls === 1) {
        const err = new Error('Temporary timeout');
        err.code = 'GEMINI_TIMEOUT';
        err.retryable = true;
        throw err;
      }
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 } };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start(['p1']);
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.equal(flakyCalls, 2);
  assert.equal(runner.tasks.find(x => x.sceneId === 'EXIST').skippedExisting, true);
  assert.equal(runner.tasks.find(x => x.sceneId === 'FLAKY').status, 'completed');

  // Verify restart recovery converts running -> interrupted
  runner.tasks[0].status = 'running';
  runner.save();
  const reopened = new GeminiVideoRunner({
    root,
    getProfiles: () => profiles,
    executable: () => 'fake-chrome',
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir
  });
  assert.equal(reopened.tasks[0].status, 'interrupted');
  assert.equal(reopened.status, 'paused');
});

test('dismissOverlays never presses Escape when allowEscape is false', async () => {
  const { dismissOverlays } = require('../src/gemini-video.cjs');
  let escapeCalls = 0;
  const fakePage = {
    evaluate: async () => true,
    locator: () => ({ first: () => ({ isVisible: async () => false }) }),
    keyboard: { press: async key => { if (key === 'Escape') escapeCalls++; } }
  };
  const dismissed = await dismissOverlays(fakePage, { allowEscape: false });
  assert.equal(dismissed, false);
  assert.equal(escapeCalls, 0);
});

test('GeminiVideoRunner migrates legacy timeoutMinutes 6 to 12 unless customized', t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'gemini-video-state.json'), JSON.stringify({
    config: { timeoutMinutes: 6 },
    tasks: [],
    events: []
  }));
  const profiles = [{ id: 'p1', name: 'hunterhearshort@gmail.com' }];
  const migrated = new GeminiVideoRunner({ root, getProfiles: () => profiles, executable: () => 'fake' });
  assert.equal(migrated.config.timeoutMinutes, 12);

  migrated.updateConfig({ timeoutMinutes: 8 });
  const custom = new GeminiVideoRunner({ root, getProfiles: () => profiles, executable: () => 'fake' });
  assert.equal(custom.config.timeoutMinutes, 8);
  assert.equal(custom.config.timeoutCustomized, true);
});

test('softenGeminiVideoPrompt rewrites safety-trigger terms and photograph wording', () => {
  const { softenGeminiVideoPrompt } = require('../src/gemini-script-parser.cjs');
  const raw = 'Raw urban-horror documentary photograph: pale wet wrinkled fingertips tap near a soggy yellowed antique paper banknote in angry red light.';
  const softened = softenGeminiVideoPrompt(raw);
  assert.doesNotMatch(softened, /urban-horror|horror|photograph|wrinkled fingertips|banknote|angry red/i);
  assert.match(softened, /atmospheric mystery/i);
  assert.match(softened, /rain-dampened customer hand/i);
  assert.match(softened, /damp vintage paper voucher/i);
  assert.match(softened, /bright red/i);
});

test('classifyGeminiVideoError identifies language-model refusal as GEMINI_PROMPT_REFUSED with softenPrompt', () => {
  const err = classifyGeminiVideoError('Tôi không thể hỗ trợ, vì tôi chỉ là một mô hình ngôn ngữ và không có khả năng xử lý và hiểu điều đó.');
  assert.equal(err.code, 'GEMINI_PROMPT_REFUSED');
  assert.equal(err.retryable, true);
  assert.equal(err.softenPrompt, true);
  assert.equal(err.profileBlocked, false);
});

test('GeminiVideoRunner softens refused prompt automatically on retry and supports manual edit', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_soften.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Soften Demo', aspect_ratio: '9:16' },
    shots: [{
      id: 'S_HORROR',
      title: 'Mystery',
      duration: 8,
      prompt: { summary: 'Urban-horror scene with pale wet wrinkled fingertips and soggy antique banknote.' }
    }]
  }));

  const seenPrompts = [];
  const profiles = [{ id: 'p1', name: 'hunterhearshort@gmail.com' }];
  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => profiles,
    executable: () => 'fake-chrome',
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    connect: async () => ({
      contexts: () => [{
        newPage: async () => ({ close: async () => {}, isClosed: () => false })
      }]
    }),
    generateVideo: async (_page, { prompt, rawPath }) => {
      seenPrompts.push(prompt);
      if (seenPrompts.length === 1) {
        const err = new Error('Refused');
        err.code = 'GEMINI_PROMPT_REFUSED';
        err.retryable = true;
        err.softenPrompt = true;
        throw err;
      }
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 } };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start(['p1']);
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.equal(seenPrompts.length, 2);
  assert.doesNotMatch(seenPrompts[1], /urban-horror|wrinkled fingertips|banknote/i);

  // Manual prompt update works on non-running task
  runner.updateTaskPrompt(runner.tasks[0].id, 'Create a calm sunlit mountain coffee video.');
  assert.equal(runner.tasks[0].prompt, 'Create a calm sunlit mountain coffee video.');
});

test('GeminiVideoRunner runs serially in desktop mode without Chrome profiles', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_desktop.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Desktop Demo', aspect_ratio: '9:16' },
    shots: [
      { id: 'D_01', title: 'Shot 1', duration: 8, prompt: { summary: 'A calm mountain sunrise.' } },
      { id: 'D_02', title: 'Shot 2', duration: 8, prompt: { summary: 'Urban-horror pale wet wrinkled fingertips.' } }
    ]
  }));

  const desktopCalls = [];
  let maxConcurrency = 0;
  let active = 0;
  let connectCalled = false;

  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    executable: () => null,
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    connect: async () => {
      connectCalled = true;
      throw new Error('connect should not be called in desktop mode');
    },
    generateDesktopVideo: async ({ prompt, rawPath, useVideoTool }) => {
      active += 1;
      maxConcurrency = Math.max(maxConcurrency, active);
      desktopCalls.push({ prompt, useVideoTool });
      await new Promise(r => setTimeout(r, 10));
      try {
        if (desktopCalls.length === 2) {
          const err = new Error('Refused');
          err.code = 'GEMINI_PROMPT_REFUSED';
          err.retryable = true;
          err.softenPrompt = true;
          throw err;
        }
        makeFakeMp4(rawPath);
        return { rawPath, metadata: { width: 720, height: 1280, duration: 5 }, conversationUrl: null };
      } finally {
        active -= 1;
      }
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 }, report: { watermarkKind: 'diamond' } };
    }
  });

  runner.updateConfig({ executionMode: 'desktop', desktopUseVideoTool: false });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start([]);
  await runner.completion;

  assert.equal(connectCalled, false);
  assert.equal(maxConcurrency, 1);
  assert.equal(runner.status, 'completed');
  assert.equal(desktopCalls.length, 3);
  assert.equal(desktopCalls[0].useVideoTool, false);
  assert.doesNotMatch(desktopCalls[2].prompt, /urban-horror|wrinkled fingertips/i);
  assert.equal(fs.existsSync(path.join(outputsDir, 'ep_desktop', 'D_01.mp4')), true);
  assert.equal(fs.existsSync(path.join(outputsDir, 'ep_desktop', 'D_02.mp4')), true);
  assert.equal(runner.tasks[0].profileId, '__desktop__');
  assert.equal(runner.tasks[0].watermarkReport.watermarkKind, 'diamond');
});

test('GeminiVideoRunner pauses cleanly on desktop auth failure', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_desktop_auth.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Desktop Auth', aspect_ratio: '9:16' },
    shots: [{ id: 'DA_01', title: 'Shot 1', duration: 8, prompt: { summary: 'A sunset.' } }]
  }));

  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    generateDesktopVideo: async () => {
      const err = new Error('Chưa đăng nhập App Gemini Desktop.');
      err.code = 'GEMINI_AUTH_REQUIRED';
      err.retryable = false;
      err.profileBlocked = true;
      throw err;
    }
  });

  runner.updateConfig({ executionMode: 'desktop' });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;

  assert.equal(runner.status, 'paused');
  assert.equal(runner.tasks[0].status, 'queued');
  assert.equal(runner.profileStates.__desktop__.status, 'auth_required');
});

test('watchDownloadToFile waits for crdownload to finish, validates MP4, copies and cleans source', async t => {
  const { snapshotDownloads, watchDownloadToFile } = require('../src/gemini-desktop-uia.cjs');
  const dir = makeTempDir(t);
  const dlDir = path.join(dir, 'Downloads');
  const rawPath = path.join(dir, 'tmp', 'raw-output.mp4');
  fs.mkdirSync(dlDir, { recursive: true });

  const oldMp4 = path.join(dlDir, 'old_video.mp4');
  makeFakeMp4(oldMp4);
  const oldTime = new Date(Date.now() - 60000);
  fs.utimesSync(oldMp4, oldTime, oldTime);

  const snapshotBefore = snapshotDownloads(dlDir);
  const startedAt = Date.now();
  const tempDownload = path.join(dlDir, 'gemini_clip.mp4.crdownload');
  const finalDownload = path.join(dlDir, 'gemini_clip.mp4');
  fs.writeFileSync(tempDownload, Buffer.alloc(512));

  setTimeout(() => {
    makeFakeMp4(finalDownload, 720, 1280, 6);
    fs.unlinkSync(tempDownload);
  }, 150);

  const result = await watchDownloadToFile({
    downloadsDir: dlDir,
    snapshotBefore,
    startedAt,
    rawPath,
    timeoutMs: 5000,
    pollIntervalMs: 50,
    stabilityChecksRequired: 2
  });

  assert.equal(result.filePath, rawPath);
  assert.equal(result.metadata.width, 720);
  assert.equal(result.metadata.height, 1280);
  assert.equal(fs.existsSync(rawPath), true);
  assert.equal(fs.existsSync(finalDownload), false);
  assert.equal(fs.existsSync(oldMp4), true);
});

test('gemini-desktop-uia.ps1 is pure ASCII and runs status cleanly under PowerShell 5.1', () => {
  const { execFileSync } = require('node:child_process');
  const ps1Path = path.join(__dirname, '..', 'src', 'gemini-desktop-uia.ps1');
  const buf = fs.readFileSync(ps1Path);
  for (let i = 0; i < buf.length; i++) {
    assert.ok(buf[i] <= 0x7f, `Non-ASCII byte 0x${buf[i].toString(16)} at offset ${i}`);
  }
  if (process.platform === 'win32') {
    const out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass',
      '-File', ps1Path, '-Action', 'status'
    ], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
    const line = out.split(/\r?\n/).find(l => l.includes('__GV_UIA_JSON__:'));
    assert.ok(line, `Expected __GV_UIA_JSON__ marker in output: ${out}`);
    const parsed = JSON.parse(line.slice(line.indexOf('__GV_UIA_JSON__:') + '__GV_UIA_JSON__:'.length));
    assert.equal(parsed.ok, true);
  }
});

test('GeminiVideoRunner reuses a single Nhiệm vụ thread when desktopTaskMode is enabled', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_tasks.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Tasks Demo', aspect_ratio: '9:16' },
    shots: [
      { id: 'T_01', title: 'One', duration: 8, prompt: { summary: 'Scene 1' } },
      { id: 'T_02', title: 'Two', duration: 8, prompt: { summary: 'Scene 2' } },
      { id: 'T_03', title: 'Three', duration: 8, prompt: { summary: 'Scene 3' } }
    ]
  }));

  const runCalls = [];
  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    generateDesktopVideo: async ({ rawPath, taskMode, reuseThread, onThreadReady }) => {
      runCalls.push({ taskMode, reuseThread });
      if (taskMode && !reuseThread && typeof onThreadReady === 'function') onThreadReady();
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 }, conversationUrl: null };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  runner.updateConfig({ executionMode: 'desktop', desktopTaskMode: true });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.deepEqual(runCalls, [
    { taskMode: true, reuseThread: false },
    { taskMode: true, reuseThread: true },
    { taskMode: true, reuseThread: true }
  ]);

  // Verify disabling desktopTaskMode opens fresh chat per scene
  runCalls.length = 0;
  runner.clear('all');
  runner.updateConfig({ desktopTaskMode: false, skipExisting: false });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.deepEqual(runCalls, [
    { taskMode: false, reuseThread: false },
    { taskMode: false, reuseThread: false },
    { taskMode: false, reuseThread: false }
  ]);
});

test('classifyGeminiVideoError catches account usage limit with no retry', () => {
  const err = classifyGeminiVideoError('Reached the account usage limit for video generation. I can create more videos as soon as your limit resets. Check your usage in Settings.');
  assert.equal(err.code, 'GEMINI_QUOTA_LIMIT');
  assert.equal(err.retryable, false);
  assert.equal(err.profileBlocked, true);

  const errVi = classifyGeminiVideoError('Tài khoản đã đạt hạn mức sử dụng video. Vui lòng chờ đặt lại hạn mức.');
  assert.equal(errVi.code, 'GEMINI_QUOTA_LIMIT');
  assert.equal(errVi.retryable, false);
  assert.equal(errVi.profileBlocked, true);
});

test('gemini-desktop-accounts parses labels, Vietnamese/English reset times, usage, availability, and rotation', () => {
  const {
    parseAccountLabel,
    parseResetTime,
    parseUsageSummary,
    mergeDesktopAccounts,
    isAccountAvailable,
    pickNextDesktopAccount
  } = require('../src/gemini-desktop-accounts.cjs');

  assert.deepEqual(parseAccountLabel('Tài khoản Google: Sơn Lê (hoangson.hut@gmail.com) Pro'), {
    email: 'hoangson.hut@gmail.com',
    name: 'Sơn Lê',
    tier: 'PRO'
  });
  assert.deepEqual(parseAccountLabel('Ngọc Như Quỳnh Đặng giadungeur@gmail.com'), {
    email: 'giadungeur@gmail.com',
    name: 'Ngọc Như Quỳnh Đặng',
    tier: ''
  });

  const now = new Date(2026, 11, 25, 20, 47, 0);
  const r1 = parseResetTime('Đặt lại lúc 21:41', now);
  assert.equal(new Date(r1.resetAt).getHours(), 21);
  assert.equal(new Date(r1.resetAt).getMinutes(), 41);
  assert.equal(new Date(r1.resetAt).getDate(), 25);

  const r2 = parseResetTime('Đặt lại vào 31 thg 12 lúc 19:41', now);
  assert.equal(new Date(r2.resetAt).getMonth(), 11);
  assert.equal(new Date(r2.resetAt).getDate(), 31);
  assert.equal(new Date(r2.resetAt).getHours(), 19);

  const r3 = parseResetTime('Resets at 9:15 PM', now);
  assert.equal(new Date(r3.resetAt).getHours(), 21);
  assert.equal(new Date(r3.resetAt).getMinutes(), 15);

  const usage = parseUsageSummary({
    currentItemText: 'Mức sử dụng hiện tạiĐã sử dụng 78%Đặt lại lúc 21:41',
    weeklyItemText: 'Hạn mức hằng tuầnĐặt lại vào 31 thg 12 lúc 19:41Đã sử dụng 5%',
    planTier: 'PRO',
    now
  });
  assert.equal(usage.currentPercent, 78);
  assert.equal(usage.weeklyPercent, 5);
  assert.equal(usage.tier, 'PRO');
  assert.ok(usage.currentResetAt);
  assert.ok(usage.weeklyResetAt);

  // Auto-reset once resetAt passes
  const pastReset = {
    email: 'a@gmail.com',
    enabled: true,
    currentPercent: 100,
    currentResetAt: new Date(now.getTime() - 60000).toISOString(),
    exhaustedUntil: new Date(now.getTime() - 60000).toISOString()
  };
  assert.equal(isAccountAvailable(pastReset, now), true);
  assert.equal(pastReset.currentPercent, 0);

  const merged = mergeDesktopAccounts([], [
    'Sơn Lê hoangson.hut@gmail.com',
    'Ngọc Như Quỳnh Đặng giadungeur@gmail.com'
  ], 'hoangson.hut@gmail.com');
  merged[0].currentPercent = 90;
  merged[1].currentPercent = 20;
  assert.equal(pickNextDesktopAccount(merged, { preferActive: false, now }).email, 'giadungeur@gmail.com');
  assert.equal(pickNextDesktopAccount(merged, { preferActive: true, now }).email, 'hoangson.hut@gmail.com');
});

test('GeminiVideoRunner rotates desktop account on GEMINI_QUOTA_LIMIT without retrying exhausted account', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_rotate.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Rotate Demo', aspect_ratio: '9:16' },
    shots: [
      { id: 'R_01', title: 'One', duration: 8, prompt: { summary: 'S1' } },
      { id: 'R_02', title: 'Two', duration: 8, prompt: { summary: 'S2' } },
      { id: 'R_03', title: 'Three', duration: 8, prompt: { summary: 'S3' } }
    ]
  }));

  let activeEmail = 'acc1@gmail.com';
  const genLog = [];
  const switches = [];

  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    listDesktopAccounts: async () => ({
      ok: true,
      activeAccount: `Tài khoản Google: Acc 1 (acc1@gmail.com) Pro`,
      accounts: [
        { label: 'Acc 1 acc1@gmail.com', isActive: true },
        { label: 'Acc 2 acc2@gmail.com', isActive: false }
      ]
    }),
    switchDesktopAccount: async email => {
      switches.push(email);
      activeEmail = email;
      return { ok: true, switched: true, account: email };
    },
    readDesktopUsage: async () => ({
      ok: true,
      found: true,
      account: activeEmail,
      planTier: 'PRO',
      currentItemText: 'Mức sử dụng hiện tạiĐã sử dụng 100%Đặt lại lúc 23:55',
      weeklyItemText: 'Hạn mức hằng tuầnĐặt lại vào 31 thg 12 lúc 19:41Đã sử dụng 20%'
    }),
    generateDesktopVideo: async ({ rawPath, reuseThread, onThreadReady }) => {
      genLog.push({ email: activeEmail, reuseThread });
      if (genLog.length === 2) {
        const err = new Error('Reached the account usage limit for video generation.');
        err.code = 'GEMINI_QUOTA_LIMIT';
        err.retryable = false;
        err.profileBlocked = true;
        throw err;
      }
      if (!reuseThread && typeof onThreadReady === 'function') onThreadReady();
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 }, conversationUrl: null };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  await runner.syncDesktopAccounts({ readUsage: false });
  runner.updateConfig({ executionMode: 'desktop', desktopTaskMode: true, desktopAutoRotateAccounts: true });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.deepEqual(switches, ['acc2@gmail.com']);
  assert.deepEqual(genLog, [
    { email: 'acc1@gmail.com', reuseThread: false },
    { email: 'acc1@gmail.com', reuseThread: true }, // hits quota -> NO retry on acc1!
    { email: 'acc2@gmail.com', reuseThread: false }, // fresh thread on acc2
    { email: 'acc2@gmail.com', reuseThread: true }
  ]);
  const acc1 = runner.desktopAccounts.find(a => a.email === 'acc1@gmail.com');
  assert.equal(acc1.currentPercent, 100);
  assert.ok(acc1.exhaustedUntil);
  assert.ok(acc1.currentResetText.includes('23:55'));
});

test('generateGeminiVideoDesktop reuses already-open Tasks thread on first scene and opens new one from regular chat', async t => {
  const { generateGeminiVideoDesktop } = require('../src/gemini-desktop-uia.cjs');
  const dir = makeTempDir(t);
  const rawPath = path.join(dir, 'raw.mp4');

  // Case 1: Already inside an active Tasks thread -> skips new-chat & select-mode, calls onThreadReady
  const actions1 = [];
  let threadReady1 = false;
  let pollCount1 = 0;
  await generateGeminiVideoDesktop({
    prompt: 'Create a calm sunrise video.',
    rawPath,
    taskMode: true,
    reuseThread: false,
    onThreadReady: () => { threadReady1 = true; },
    _runAction: async (action, opts) => {
      actions1.push({ action, responseId: opts?.responseId || '' });
      if (action === 'status') return { ok: true, installed: true, running: true, account: 'Sơn Lê', downloadsDir: dir };
      if (action === 'poll-state') {
        pollCount1++;
        if (pollCount1 === 1) {
          return {
            ok: true,
            hasComposer: true,
            taskModeActive: true,
            stopVisible: false,
            responseCount: 1,
            lastResponseId: 'resp_old',
            downloadButtons: [{ enabled: true, disabledClass: false }]
          };
        }
        return {
          ok: true,
          hasComposer: true,
          taskModeActive: true,
          stopVisible: false,
          responseCount: 2,
          lastResponseId: 'resp_new',
          lastResponseDownloadButton: { found: true, enabled: true, disabledClass: false },
          downloadButtons: [{ enabled: true, disabledClass: false }, { enabled: true, disabledClass: false }]
        };
      }
      if (action === 'submit-prompt') return { ok: true, sent: true, method: 'value-pattern+invoke' };
      if (action === 'click-download') return { ok: true, clicked: true, method: 'invoke' };
      return { ok: true };
    },
    _watchDownload: async () => ({ filePath: rawPath, metadata: { width: 720, height: 1280, duration: 8 } })
  });

  assert.equal(threadReady1, true);
  assert.equal(actions1.some(a => a.action === 'new-chat'), false);
  assert.equal(actions1.some(a => a.action === 'select-mode'), false);
  assert.equal(actions1.find(a => a.action === 'click-download').responseId, 'resp_new');

  // Case 2: Currently in regular chat (taskModeActive: false) -> runs new-chat & select-mode(task)
  const actions2 = [];
  let threadReady2 = false;
  let pollCount2 = 0;
  await generateGeminiVideoDesktop({
    prompt: 'Create a calm sunset video.',
    rawPath,
    taskMode: true,
    reuseThread: false,
    onThreadReady: () => { threadReady2 = true; },
    _runAction: async (action, opts) => {
      actions2.push({ action, mode: opts?.mode || '' });
      if (action === 'status') return { ok: true, installed: true, running: true, account: 'Sơn Lê', downloadsDir: dir };
      if (action === 'new-chat') return { ok: true, cleared: true, responseCount: 0, downloadCount: 0 };
      if (action === 'select-mode') return { ok: true, selected: true, method: 'toggle', taskModeActive: true };
      if (action === 'poll-state') {
        pollCount2++;
        if (pollCount2 === 1) {
          return { ok: true, hasComposer: true, taskModeActive: false, stopVisible: false, responseCount: 0, downloadButtons: [] };
        }
        if (pollCount2 === 2) {
          return { ok: true, hasComposer: true, taskModeActive: true, stopVisible: false, responseCount: 0, downloadButtons: [] };
        }
        return {
          ok: true,
          hasComposer: true,
          taskModeActive: true,
          stopVisible: false,
          responseCount: 1,
          lastResponseId: 'resp_task_1',
          lastResponseDownloadButton: { found: true, enabled: true, disabledClass: false },
          downloadButtons: [{ enabled: true, disabledClass: false }]
        };
      }
      if (action === 'submit-prompt') return { ok: true, sent: true, method: 'value-pattern+invoke' };
      if (action === 'click-download') return { ok: true, clicked: true, method: 'invoke' };
      return { ok: true };
    },
    _watchDownload: async () => ({ filePath: rawPath, metadata: { width: 720, height: 1280, duration: 8 } })
  });

  assert.equal(threadReady2, true);
  assert.equal(actions2.some(a => a.action === 'new-chat'), true);
  assert.equal(actions2.find(a => a.action === 'select-mode').mode, 'task');
});

test('GeminiVideoRunner forwards desktopBackgroundMode (default true) to desktop automation', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_bg.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'BG Demo', aspect_ratio: '9:16' },
    shots: [{ id: 'BG_01', title: 'One', duration: 8, prompt: { summary: 'Calm sunrise' } }]
  }));

  const seenBg = [];
  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    generateDesktopVideo: async ({ rawPath, backgroundMode }) => {
      seenBg.push(backgroundMode);
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 } };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  assert.equal(runner.config.desktopBackgroundMode, true);
  runner.updateConfig({ executionMode: 'desktop', skipExisting: false });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;
  assert.deepEqual(seenBg, [true]);

  runner.clear('all');
  runner.updateConfig({ desktopBackgroundMode: false });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;
  assert.deepEqual(seenBg, [true, false]);
});

test('formatGeminiRunNotification and GeminiVideoRunner Telegram notifications work on completion and error stop only', async t => {
  const { formatGeminiRunNotification } = require('../src/telegram-notify.cjs');
  const sampleDone = formatGeminiRunNotification({
    outcome: 'completed',
    executionMode: 'desktop',
    desktopTaskMode: true,
    metrics: { total: 2, completed: 2, failed: 0, skipped: 0, queued: 0, interrupted: 0 },
    tasks: [
      { scriptStem: 'ep_01', sceneId: 'S01', status: 'completed' },
      { scriptStem: 'ep_01', sceneId: 'S02', status: 'completed' }
    ],
    elapsedSec: 125,
    outputsDir: 'E:\\outputs'
  });
  assert.match(sampleDone, /Hoàn tất tạo video Gemini/);
  assert.match(sampleDone, /2\/2 hoàn tất/);
  assert.match(sampleDone, /2p 5s/);
  assert.match(sampleDone, /ep_01: 2\/2/);

  const sampleStop = formatGeminiRunNotification({
    outcome: 'stopped_error',
    executionMode: 'desktop',
    metrics: { total: 2, completed: 1, failed: 0, queued: 1 },
    tasks: [
      { scriptStem: 'ep_01', sceneId: 'S01', status: 'completed' },
      { scriptStem: 'ep_01', sceneId: 'S02', status: 'queued' }
    ],
    reason: 'Hết hạn mức (Đặt lại lúc 21:41)'
  });
  assert.match(sampleStop, /Tool bị dừng do lỗi/);
  assert.match(sampleStop, /21:41/);

  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });
  const scriptFile = path.join(scriptsDir, 'ep_tg.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'TG Demo', aspect_ratio: '9:16' },
    shots: [
      { id: 'TG_01', title: 'One', duration: 8, prompt: { summary: 'A' } },
      { id: 'TG_02', title: 'Two', duration: 8, prompt: { summary: 'B' } }
    ]
  }));

  const sentMessages = [];
  let mode = 'ok';
  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    sendTelegram: async msg => {
      sentMessages.push(msg);
      return { ok: true, messageId: sentMessages.length };
    },
    generateDesktopVideo: async ({ rawPath }) => {
      if (mode === 'quota') {
        const err = new Error('Reached the account usage limit for video generation.');
        err.code = 'GEMINI_QUOTA_LIMIT';
        err.retryable = false;
        err.profileBlocked = true;
        throw err;
      }
      if (mode === 'pause') {
        runner.pause();
        const err = new Error('Đã tạm dừng.');
        err.code = 'GEMINI_PAUSED';
        throw err;
      }
      makeFakeMp4(rawPath);
      return { rawPath, metadata: { width: 720, height: 1280, duration: 5 } };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 5 } };
    }
  });

  // Disabled -> no message
  runner.updateConfig({ executionMode: 'desktop', telegramEnabled: false, telegramBotToken: 'tok', telegramChatId: '123', skipExisting: false });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;
  assert.equal(sentMessages.length, 0);

  // Completed -> 1 message
  runner.clear('all');
  runner.updateConfig({ telegramEnabled: true });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;
  assert.equal(runner.status, 'completed');
  assert.equal(sentMessages.length, 1);
  assert.match(sentMessages[0].text, /Hoàn tất tạo video Gemini/);
  assert.equal(sentMessages[0].chatId, '123');

  // Stopped by quota error -> 1 message
  mode = 'quota';
  runner.clear('all');
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;
  assert.equal(runner.status, 'paused');
  assert.equal(sentMessages.length, 2);
  assert.match(sentMessages[1].text, /Tool bị dừng do lỗi/);

  // Manual pause -> NO message
  mode = 'pause';
  runner.clear('all');
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;
  assert.equal(runner.status, 'paused');
  assert.equal(sentMessages.length, 2);
});

test('parseScriptFile strips H3 edit boilerplate and builds explicit extendPrompt only when opted in', t => {
  const dir = makeTempDir(t);
  const outputs = path.join(dir, 'outputs');
  const scriptFile = path.join(dir, 'ep_ext.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Extend Parse Demo', aspect_ratio: '9:16' },
    assets: {
      A_BASE: {
        type: 'start_frame',
        gen_prompt: 'Vertical 9:16 raw photograph of a quiet misty brick lane.'
      },
      A_S02: {
        type: 'start_frame',
        edit_refs: ['A_BASE'],
        edit_refs_required: true,
        gen_prompt: 'Edit the photograph in <Picture 1>. Keep the exact same camera angle, architectural layout, wall color, floor tiles, door/window/furniture positions, and fixed landmarks from <Picture 1> completely identical: quiet misty brick lane. Change only the gate position: green gate swings halfway open.'
      }
    },
    shots: [
      {
        id: 'E_01',
        title: 'Shot 1',
        duration: 10,
        extend_from_prev: true, // index 0 must ALWAYS be forced false
        refs: ['A_BASE'],
        prompt: {
          summary: '[reference generation] Standing at closed gate.',
          detail: '[Shot 1] First-person POV from <Picture 1>. Calm hand on gate latch.',
          sound: 'Quiet night air.'
        }
      },
      {
        id: 'E_02',
        title: 'Shot 2',
        duration: 10,
        extend_from_prev: true,
        refs: ['A_S02'],
        prompt: {
          summary: '[reference generation] Gate opens slowly.',
          detail: '[Shot 1] First-person POV from <Picture 1>. Green gate swings open.',
          sound: 'Creaking rusty hinge.'
        }
      }
    ]
  }));

  const parsed = parseScriptFile(scriptFile, outputs);
  assert.equal(parsed.scenes[0].extendFromPrev, false);
  assert.equal(parsed.scenes[0].prevSceneId, null);
  assert.equal(parsed.scenes[0].extendPrompt, null);
  assert.match(parsed.scenes[0].prompt, /do NOT extend, continue, or repeat any previous video/i);

  assert.equal(parsed.scenes[1].extendFromPrev, true);
  assert.equal(parsed.scenes[1].prevSceneId, 'E_01');
  assert.doesNotMatch(parsed.scenes[1].prompt, /Edit the cinematic video shot/i);
  assert.doesNotMatch(parsed.scenes[1].prompt, /Change only the gate position/i);
  assert.match(parsed.scenes[1].prompt, /green gate swings halfway open/i);
  assert.match(parsed.scenes[1].prompt, /do NOT extend, continue, or repeat any previous video/i);

  assert.ok(parsed.scenes[1].extendPrompt);
  assert.match(parsed.scenes[1].extendPrompt, /Extend the immediately previous video seamlessly by about 10 more seconds/i);
  assert.match(parsed.scenes[1].extendPrompt, /Green gate swings open/);
  assert.doesNotMatch(parsed.scenes[1].extendPrompt, /Visual setup:/);
});

test('computeTrimStartSeconds handles normal, snapped 1x extend, ignored extend, and unexpected extends', () => {
  const { computeTrimStartSeconds } = require('../src/gemini-video-runner.cjs');

  // 1. Normal standalone
  assert.deepEqual(
    computeTrimStartSeconds({ usingExtendPrompt: false, rawDuration: 10.02, expectedSingleDuration: 10, extendChain: null }),
    { trimStartSeconds: 0, didExtend: false, unexpectedExtend: false }
  );
  // 2. Intended 1x extend (10.027 -> 20.032 snaps cleanly to 10)
  assert.deepEqual(
    computeTrimStartSeconds({
      usingExtendPrompt: true,
      rawDuration: 20.032,
      expectedSingleDuration: 10,
      extendChain: { sceneId: 'S01', rawDuration: 10.027, extendCount: 0 }
    }),
    { trimStartSeconds: 10, didExtend: true, unexpectedExtend: false }
  );
  // 3. Extend prompt ignored by Gemini (returns 10s fresh clip)
  assert.deepEqual(
    computeTrimStartSeconds({
      usingExtendPrompt: true,
      rawDuration: 10.0,
      expectedSingleDuration: 10,
      extendChain: { sceneId: 'S01', rawDuration: 10.0, extendCount: 0 }
    }),
    { trimStartSeconds: 0, didExtend: false, unexpectedExtend: false }
  );
  // 4. Unexpected extend after 10s clip
  assert.deepEqual(
    computeTrimStartSeconds({
      usingExtendPrompt: false,
      rawDuration: 20.03,
      expectedSingleDuration: 10,
      extendChain: { sceneId: 'S01', rawDuration: 10.0, extendCount: 0 }
    }),
    { trimStartSeconds: 10, didExtend: false, unexpectedExtend: true }
  );
  // 5. Unexpected extend after 20s cumulative clip
  assert.deepEqual(
    computeTrimStartSeconds({
      usingExtendPrompt: false,
      rawDuration: 30.01,
      expectedSingleDuration: 10,
      extendChain: { sceneId: 'S02', rawDuration: 20.02, extendCount: 1 }
    }),
    { trimStartSeconds: 20, didExtend: false, unexpectedExtend: true }
  );
  // 6. Unexpected 20s clip with no chain state
  assert.deepEqual(
    computeTrimStartSeconds({
      usingExtendPrompt: false,
      rawDuration: 20.04,
      expectedSingleDuration: 10,
      extendChain: null
    }),
    { trimStartSeconds: 10, didExtend: false, unexpectedExtend: true }
  );
});

test('GeminiVideoRunner enforces max 1 consecutive extend, trims duplicates, falls back safely, and supports trimVideo without watermark removal', async t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const scriptsDir = path.join(dir, 'scripts');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(scriptsDir, { recursive: true });

  const scriptFile = path.join(scriptsDir, 'ep_chain.json');
  fs.writeFileSync(scriptFile, JSON.stringify({
    project: { title: 'Chain Demo', aspect_ratio: '9:16' },
    shots: [
      { id: 'S01', title: 'Base 1', duration: 10, prompt: { summary: 'A', detail: 'DA', sound: 'SA' } },
      { id: 'S02', title: 'Ext 1', duration: 10, extend_from_prev: true, prompt: { summary: 'B', detail: 'DB', sound: 'SB' } },
      { id: 'S03', title: 'Capped 2nd Ext', duration: 10, extend_from_prev: true, prompt: { summary: 'C', detail: 'DC', sound: 'SC' } },
      { id: 'S04', title: 'Ext after reset', duration: 10, extend_from_prev: true, prompt: { summary: 'D', detail: 'DD', sound: 'SD' } }
    ]
  }));

  const calls = [];
  const cleanTrims = [];
  const runner = new GeminiVideoRunner({
    root,
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: outputsDir,
    retryDelayMs: 5,
    generateDesktopVideo: async ({ prompt, rawPath, onThreadReady }) => {
      const isExt = /^Extend the immediately previous video/i.test(prompt);
      const dur = isExt ? 20 : 10;
      calls.push({ isExt, dur });
      if (typeof onThreadReady === 'function') onThreadReady();
      makeFakeMp4(rawPath, 720, 1280, dur);
      return { rawPath, metadata: { width: 720, height: 1280, duration: dur } };
    },
    cleanWatermark: async ({ inputFile, outputFile, trimStartSeconds }) => {
      cleanTrims.push({ scene: path.basename(outputFile, '.mp4'), trimStartSeconds });
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 10 } };
    }
  });

  runner.updateConfig({ executionMode: 'desktop', desktopTaskMode: true, desktopExtendContinuity: true, skipExisting: false });
  runner.enqueue({ scriptPaths: [scriptFile] });
  runner.start();
  await runner.completion;

  assert.equal(runner.status, 'completed');
  assert.deepEqual(calls, [
    { isExt: false, dur: 10 }, // S01 base
    { isExt: true, dur: 20 },  // S02 extends S01
    { isExt: false, dur: 10 }, // S03 capped at max 1 -> standalone reset
    { isExt: true, dur: 20 }   // S04 extends S03 cleanly
  ]);
  assert.deepEqual(cleanTrims, [
    { scene: 'S01', trimStartSeconds: 0 },
    { scene: 'S02', trimStartSeconds: 10 },
    { scene: 'S03', trimStartSeconds: 0 },
    { scene: 'S04', trimStartSeconds: 10 }
  ]);
  assert.equal(runner.tasks.find(x => x.sceneId === 'S02').extendedFromSceneId, 'S01');
  assert.equal(runner.tasks.find(x => x.sceneId === 'S03').extendedFromSceneId, null);
  assert.equal(runner.tasks.find(x => x.sceneId === 'S04').extendedFromSceneId, 'S03');

  // Verify removeWatermark: false routes through trimVideo when trimming is required
  const trimCalls = [];
  const runnerNoWm = new GeminiVideoRunner({
    root: path.join(dir, 'ws2'),
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: path.join(dir, 'outputs2'),
    retryDelayMs: 5,
    generateDesktopVideo: async ({ prompt, rawPath, onThreadReady }) => {
      const isExt = /^Extend the immediately previous video/i.test(prompt);
      const dur = isExt ? 20 : 10;
      if (typeof onThreadReady === 'function') onThreadReady();
      makeFakeMp4(rawPath, 720, 1280, dur);
      return { rawPath, metadata: { width: 720, height: 1280, duration: dur } };
    },
    trimVideo: async ({ inputFile, outputFile, trimStartSeconds }) => {
      trimCalls.push({ scene: path.basename(outputFile, '.mp4'), trimStartSeconds });
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 10 } };
    }
  });
  runnerNoWm.updateConfig({ executionMode: 'desktop', desktopTaskMode: true, desktopExtendContinuity: true, removeWatermark: false, skipExisting: false });
  runnerNoWm.enqueue({ scriptPaths: [scriptFile] });
  runnerNoWm.start();
  await runnerNoWm.completion;
  assert.equal(runnerNoWm.status, 'completed');
  assert.deepEqual(trimCalls, [
    { scene: 'S02', trimStartSeconds: 10 },
    { scene: 'S04', trimStartSeconds: 10 }
  ]);
  // Verify fallback to standalone when S01 is skipped (skipExisting: true)
  const skipCalls = [];
  const runnerSkip = new GeminiVideoRunner({
    root: path.join(dir, 'ws3'),
    getProfiles: () => [],
    defaultScriptsDir: scriptsDir,
    defaultOutputsDir: path.join(dir, 'outputs3'),
    retryDelayMs: 5,
    generateDesktopVideo: async ({ prompt, rawPath, onThreadReady }) => {
      const isExt = /^Extend the immediately previous video/i.test(prompt);
      const dur = isExt ? 20 : 10;
      skipCalls.push(isExt);
      if (typeof onThreadReady === 'function') onThreadReady();
      makeFakeMp4(rawPath, 720, 1280, dur);
      return { rawPath, metadata: { width: 720, height: 1280, duration: dur } };
    },
    cleanWatermark: async ({ inputFile, outputFile }) => {
      fs.mkdirSync(path.dirname(outputFile), { recursive: true });
      fs.copyFileSync(inputFile, outputFile);
      return { file: outputFile, metadata: { width: 720, height: 1280, duration: 10 } };
    }
  });
  makeFakeMp4(path.join(dir, 'outputs3', 'ep_chain', 'S01.mp4'), 720, 1280, 10);
  runnerSkip.updateConfig({ executionMode: 'desktop', desktopTaskMode: true, desktopExtendContinuity: true, skipExisting: true });
  runnerSkip.enqueue({ scriptPaths: [scriptFile] });
  runnerSkip.start();
  await runnerSkip.completion;
  assert.equal(runnerSkip.status, 'completed');
  // S01 skipped -> S02 falls back to standalone (false) -> S03 extends S02 (true) -> S04 capped (false)
  assert.deepEqual(skipCalls, [false, true, false]);
});

test('listScriptFolders and folder-scoped scanScriptsDirectory avoid parsing unselected folders', t => {
  const dir = makeTempDir(t);
  const scriptsDir = path.join(dir, 'kich-ban');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(path.join(scriptsDir, 'SUB_A'), { recursive: true });
  fs.mkdirSync(path.join(scriptsDir, 'SUB_B'), { recursive: true });
  fs.mkdirSync(path.join(scriptsDir, 'NESTED', 'CHILD'), { recursive: true });
  fs.mkdirSync(path.join(scriptsDir, 'EMPTY_DIR'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'outside.json'), JSON.stringify({
    project: { title: 'Outside' },
    shots: [{ id: 'OUT_1', title: 'Out', prompt: { summary: 'No' } }]
  }));

  // Root valid + broken JSON files
  fs.writeFileSync(path.join(scriptsDir, 'root_ep.json'), JSON.stringify({
    project: { title: 'Root Ep' },
    shots: [{ id: 'R01', title: 'R', prompt: { summary: 'Root' } }]
  }));
  fs.writeFileSync(path.join(scriptsDir, 'SUB_B', 'broken.json'), '{invalid json');

  // SUB_A valid script with 1 existing and 1 missing scene
  fs.writeFileSync(path.join(scriptsDir, 'SUB_A', 'a_01.json'), JSON.stringify({
    project: { title: 'A Ep 1' },
    shots: [
      { id: 'A01', title: 'One', duration: 8, prompt: { summary: 'Prompt A1' } },
      { id: 'A02', title: 'Two', duration: 8, extend_from_prev: true, prompt: { summary: 'Prompt A2' } }
    ]
  }));
  makeFakeMp4(path.join(outputsDir, 'a_01', 'A01.mp4'));

  // Nested child script
  fs.writeFileSync(path.join(scriptsDir, 'NESTED', 'CHILD', 'c_01.json'), JSON.stringify({
    project: { title: 'Child Ep 1' },
    shots: [{ id: 'C01', title: 'One', prompt: { summary: 'Child prompt' } }]
  }));

  const listed = listScriptFolders(scriptsDir);
  assert.deepEqual(listed.warnings, []);
  assert.deepEqual(listed.folders, [
    { name: 'Gốc', count: 1 },
    { name: 'NESTED/CHILD', count: 1 },
    { name: 'SUB_A', count: 1 },
    { name: 'SUB_B', count: 1 }
  ]);
  assert.deepEqual(listed.categories, ['Gốc', 'NESTED/CHILD', 'SUB_A', 'SUB_B']);

  // Empty selection parses zero JSON files (no warning from SUB_B/broken.json)
  const emptyScan = scanScriptsDirectory(scriptsDir, outputsDir, { folders: [], includePrompts: false });
  assert.equal(emptyScan.scripts.length, 0);
  assert.deepEqual(emptyScan.selectedFolders, []);
  assert.deepEqual(emptyScan.warnings, []);
  assert.equal(emptyScan.folders.length, 4);

  // Scoped scan loads ONLY selected folders, skips prompts, blocks traversal
  const scoped = scanScriptsDirectory(scriptsDir, outputsDir, {
    folders: ['SUB_A', 'NESTED\\CHILD', '../', '..'],
    includePrompts: false
  });
  assert.deepEqual(
    scoped.scripts.map(s => s.relativePath),
    ['NESTED/CHILD/c_01.json', 'SUB_A/a_01.json']
  );
  assert.deepEqual(scoped.warnings, []);
  const subA = scoped.scripts.find(s => s.fileName === 'a_01.json');
  assert.equal(subA.existingCount, 1);
  assert.equal(subA.totalScenes, 2);
  assert.equal(subA.scenes[0].exists, true);
  assert.equal(subA.scenes[1].exists, false);
  assert.equal(subA.scenes[0].prompt, '');
  assert.equal(subA.scenes[1].prompt, '');
  assert.equal(subA.scenes[1].extendPrompt, null);
});

test('GeminiVideoRunner persists normalized selectedScriptFolders across reload', t => {
  const dir = makeTempDir(t);
  const root = path.join(dir, 'ws');
  const runner = new GeminiVideoRunner({ root, getProfiles: () => [] });
  assert.deepEqual(runner.config.selectedScriptFolders, []);

  runner.updateConfig({
    selectedScriptFolders: ['SUB_A', 'NESTED\\CHILD/', 'SUB_A', '  ', '']
  });
  assert.deepEqual(runner.config.selectedScriptFolders, ['SUB_A', 'NESTED/CHILD']);

  const reopened = new GeminiVideoRunner({ root, getProfiles: () => [] });
  assert.deepEqual(reopened.config.selectedScriptFolders, ['SUB_A', 'NESTED/CHILD']);
});

test('summarizeScriptFolders counts missing episodes accurately and invalidates cache on file edit', async t => {
  const dir = makeTempDir(t);
  const scriptsDir = path.join(dir, 'kich-ban');
  const outputsDir = path.join(dir, 'outputs');
  fs.mkdirSync(path.join(scriptsDir, 'SUB_A'), { recursive: true });
  fs.mkdirSync(path.join(scriptsDir, 'SUB_B'), { recursive: true });
  fs.mkdirSync(path.join(scriptsDir, 'NESTED', 'CHILD'), { recursive: true });

  // Root valid script with 1 scene (missing outputDir initially)
  fs.writeFileSync(path.join(scriptsDir, 'root_01.json'), JSON.stringify({
    project: { title: 'Root 01' },
    shots: [{ id: 'R01', title: 'One', prompt: { summary: 'R' } }]
  }));

  // SUB_A: 2 valid scripts (a_01 has 1/2 scenes, a_02 has 1/1 scene) + 1 broken JSON
  const a01Path = path.join(scriptsDir, 'SUB_A', 'a_01.json');
  fs.writeFileSync(a01Path, JSON.stringify({
    project: { title: 'A 01' },
    shots: [
      { id: 'A01', title: 'One', prompt: { summary: '1' } },
      { id: 'A02', title: 'Two', prompt: { summary: '2' } }
    ]
  }));
  fs.writeFileSync(path.join(scriptsDir, 'SUB_A', 'a_02.json'), JSON.stringify({
    project: { title: 'A 02' },
    shots: [{ id: 'B01', title: 'One', prompt: { summary: '1' } }]
  }));
  fs.writeFileSync(path.join(scriptsDir, 'SUB_A', 'broken.json'), '{bad json');
  makeFakeMp4(path.join(outputsDir, 'a_01', 'A01.mp4'));
  makeFakeMp4(path.join(outputsDir, 'a_02', 'B01.mp4'));

  // SUB_B: only a broken JSON
  fs.writeFileSync(path.join(scriptsDir, 'SUB_B', 'broken.json'), '{not json');

  // NESTED/CHILD: 1 script with all scenes complete
  fs.writeFileSync(path.join(scriptsDir, 'NESTED', 'CHILD', 'c_01.json'), JSON.stringify({
    project: { title: 'Child 01' },
    shots: [{ id: 'C01', title: 'One', prompt: { summary: '1' } }]
  }));
  makeFakeMp4(path.join(outputsDir, 'c_01', 'C01.mp4'));

  const res1 = await summarizeScriptFolders(scriptsDir, outputsDir, {
    folders: ['Gốc', 'SUB_A', 'SUB_B', 'NESTED\\CHILD', '../']
  });
  assert.deepEqual(res1.stats, {
    'Gốc': { incompleteEpisodes: 1, totalValidEpisodes: 1, missingScenes: 1, totalScenes: 1 },
    'SUB_A': { incompleteEpisodes: 1, totalValidEpisodes: 2, missingScenes: 1, totalScenes: 3 },
    'SUB_B': { incompleteEpisodes: 0, totalValidEpisodes: 0, missingScenes: 0, totalScenes: 0 },
    'NESTED/CHILD': { incompleteEpisodes: 0, totalValidEpisodes: 1, missingScenes: 0, totalScenes: 1 }
  });

  // Adding the missing mp4 flips SUB_A incompleteEpisodes from 1 -> 0
  makeFakeMp4(path.join(outputsDir, 'a_01', 'A02.mp4'));
  const res2 = await summarizeScriptFolders(scriptsDir, outputsDir, { folders: ['SUB_A'] });
  assert.deepEqual(res2.stats.SUB_A, {
    incompleteEpisodes: 0,
    totalValidEpisodes: 2,
    missingScenes: 0,
    totalScenes: 3
  });

  // Editing a_01.json to add a new scene invalidates cache and flips incompleteEpisodes back to 1
  const updatedJson = JSON.stringify({
    project: { title: 'A 01' },
    shots: [
      { id: 'A01', title: 'One', prompt: { summary: '1' } },
      { id: 'A02', title: 'Two', prompt: { summary: '2' } },
      { id: 'A03', title: 'Three', prompt: { summary: '3' } }
    ]
  });
  fs.writeFileSync(a01Path, updatedJson);
  const bumpTime = new Date(Date.now() + 2000);
  fs.utimesSync(a01Path, bumpTime, bumpTime);

  const res3 = await summarizeScriptFolders(scriptsDir, outputsDir, { folders: ['SUB_A'] });
  assert.deepEqual(res3.stats.SUB_A, {
    incompleteEpisodes: 1,
    totalValidEpisodes: 2,
    missingScenes: 1,
    totalScenes: 4
  });
});
