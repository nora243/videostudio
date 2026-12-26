const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildSeriesBiblePrompt,
  parseSeriesBible,
  buildEpisodeScriptPrompt,
  parseEpisodeStoryboard
} = require('../src/short-film.cjs');
const { ShortFilmRunner } = require('../src/short-film-runner.cjs');
const flow = require('../src/flow.cjs');
const { sceneInputs } = require('../src/references.cjs');
const { upgradeGoogleImageUrl } = require('../src/gemini-image.cjs');

const sampleBibleRaw = '```json\n' + JSON.stringify({
  trendAnalysis: 'Phim ngắn tình cảm gia đình có plot twist bất ngờ đang viral mạnh trên TikTok 9:16.',
  title: 'Chiếc Chìa Khóa Phòng Trọ',
  genre: 'Tâm lý xã hội',
  style: 'Điện ảnh hiện đại 9:16',
  logline: 'Một chiếc chìa khóa cũ hé lộ bí mật 5 năm giữa hai chị em.',
  fullStoryArc: 'Mở đầu ở phòng trọ nhỏ, cao trào khi sự thật bị phát hiện, kết thúc ấm áp.',
  characters: [
    {
      id: 'linh',
      name: 'Linh',
      role: 'Nữ chính',
      gender: 'female',
      region: 'south',
      voiceDescription: 'Giọng nữ trẻ ấm áp',
      flowVoice: 'Aoede',
      faceIdentityEn: '24-year-old Vietnamese woman, oval face, warm dark eyes',
      defaultOutfitEn: 'beige cardigan',
      imagePromptEn: 'Portrait of 24-year-old Vietnamese woman'
    },
    {
      id: 'minh',
      name: 'Minh',
      role: 'Nam chính',
      gender: 'male',
      region: 'south',
      voiceDescription: 'Giọng nam trầm',
      flowVoice: 'Charon',
      faceIdentityEn: '27-year-old Vietnamese man, sharp jawline',
      defaultOutfitEn: 'navy shirt',
      imagePromptEn: 'Portrait of 27-year-old Vietnamese man'
    }
  ],
  settings: [
    {
      id: 'phong_tro',
      name: 'Phòng trọ cũ',
      descriptionVi: 'Phòng trọ nhỏ ở Sài Gòn',
      settingDescriptionEn: 'Small Saigon rented room with warm lamp',
      lightingMoodEn: 'Warm evening light',
      imagePromptEn: 'Empty small Saigon rented room'
    },
    {
      id: 'quan_pho',
      name: 'Quán phở đêm',
      descriptionVi: 'Quán phở vỉa hè ấm ánh đèn vàng',
      settingDescriptionEn: 'Vietnamese street pho stall at night',
      lightingMoodEn: 'Warm street lights',
      imagePromptEn: 'Empty Vietnamese street pho stall at night'
    }
  ],
  episodes: [
    {
      episodeNumber: 1,
      title: 'Bí mật dưới gầm giường',
      summaryVi: 'Linh tìm thấy chiếc chìa khóa lạ.',
      cliffhangerVi: 'Minh bất ngờ xuất hiện trước cửa.',
      targetDurationSeconds: 72,
      estimatedScenes: 9,
      characterIds: ['linh', 'minh'],
      settingIds: ['phong_tro'],
      outfitNotesVi: 'Linh mặc đồ ở nhà giản dị.'
    }
  ]
}) + '\n```';

test('series bible prompt and parser enforce 9:16 and > 1 minute episodes', () => {
  const prompt = buildSeriesBiblePrompt({ targetDurationSeconds: 72 }, 'MARKER_1');
  assert.match(prompt, /9:16/);
  assert.match(prompt, /HƠN 1 PHÚT/);
  assert.match(prompt, /GIỮ NHẤT QUÁN KHUÔN MẶT/);
  assert.match(prompt, /MARKER_1/);

  const bible = parseSeriesBible(sampleBibleRaw);
  assert.equal(bible.title, 'Chiếc Chìa Khóa Phòng Trọ');
  assert.equal(bible.ratio, '9:16');
  assert.equal(bible.characters.length, 2);
  assert.equal(bible.settings.length, 2);
  assert.equal(bible.episodes.length, 1);
  assert.ok(bible.episodes[0].targetDurationSeconds >= 64);
  assert.equal(bible.characters[0].asset.status, 'pending');

  const prompt50 = buildSeriesBiblePrompt({ episodeCount: 50, targetDurationSeconds: 72 }, 'M50');
  assert.match(prompt50, /đúng 50 tập/);
  const raw50 = JSON.parse(sampleBibleRaw.replace(/^```json\n|\n```$/g, ''));
  raw50.episodes = Array.from({ length: 50 }, (_, i) => ({
    episodeNumber: i + 1,
    title: `Tập ${i + 1}`,
    summaryVi: `Diễn biến tập ${i + 1}`,
    targetDurationSeconds: 72
  }));
  const parsed50 = parseSeriesBible(JSON.stringify(raw50));
  assert.equal(parsed50.episodes.length, 50);
  assert.equal(parsed50.episodes[49].id, 'ep-50');
});

test('episode storyboard parser enforces > 60 seconds and sets flexibleAppearance', () => {
  const bible = parseSeriesBible(sampleBibleRaw);
  const ep = bible.episodes[0];
  const epPrompt = buildEpisodeScriptPrompt(bible, ep, [], 'EP_MARKER');
  assert.match(epPrompt, /LỚN HƠN 60 GIÂY/);
  assert.match(epPrompt, /EP_MARKER/);

  // Too short (5 scenes x 8s = 40s) must reject
  const shortScenes = Array.from({ length: 5 }, (_, i) => ({
    id: i + 1,
    duration_seconds: 8,
    characterIds: ['linh'],
    settingId: 'phong_tro',
    description_vi: 'Cảnh ' + (i + 1),
    video_prompt_en: '9:16 cinematic scene ' + (i + 1),
    audio: { mode: 'native', dialogue: [{ speaker: 'linh', text: 'Xin chào.' }] }
  }));
  assert.throws(() => parseEpisodeStoryboard(JSON.stringify({ scenes: shortScenes }), bible, ep), /40 giây \(yêu cầu > 60 giây\)/);
  assert.throws(() => parseEpisodeStoryboard(JSON.stringify({ scenes: [{ ...shortScenes[0], duration_seconds: 16 }, ...shortScenes.slice(1)] }), bible, ep), /không hợp lệ/);

  // 8 scenes x 8s = 64s (> 60s) must pass
  const validScenes = Array.from({ length: 8 }, (_, i) => ({
    id: i + 1,
    duration_seconds: 8,
    characterIds: ['linh'],
    settingId: i < 4 ? 'phong_tro' : 'quan_pho',
    outfitHairNote: 'Áo sơ mi trắng, tóc buộc cao',
    description_vi: 'Cảnh ' + (i + 1),
    video_prompt_en: '9:16 cinematic scene ' + (i + 1),
    audio: { mode: 'native', dialogue: [{ speaker: 'linh', text: 'Câu thoại cảnh ' + (i + 1) }] }
  }));
  const board = parseEpisodeStoryboard(JSON.stringify({ scenes: validScenes }), bible, ep);
  assert.equal(board.totalDurationSeconds, 64);
  assert.equal(board.scenes.length, 8);
  assert.equal(board.scenes[0].flexibleAppearance, true);
  assert.deepEqual(board.scenes[0].characterIds, ['linh']);
  assert.equal(board.scenes[4].settingId, 'quan_pho');
});

test('flexibleAppearance locks face identity while allowing outfit/hair changes and filters scene setting', () => {
  const refs = [
    { id: 'c1', name: 'sf-char-linh.png', role: 'character_portrait', managedPortrait: true, speakerId: 'linh', speakerName: 'Linh' },
    { id: 'c2', name: 'sf-char-minh.png', role: 'character_portrait', managedPortrait: true, speakerId: 'minh', speakerName: 'Minh' },
    { id: 's1', name: 'sf-setting-phong_tro.png', role: 'setting', managedSetting: true, settingId: 'phong_tro' },
    { id: 's2', name: 'sf-setting-quan_pho.png', role: 'setting', managedSetting: true, settingId: 'quan_pho' }
  ];
  const scene = {
    id: 1,
    duration_seconds: 8,
    characterIds: ['linh'],
    settingId: 'quan_pho',
    flexibleAppearance: true,
    video_prompt_en: 'Linh wears a red dress with hair tied up at the street pho stall.',
    negative_prompt_en: 'text'
  };
  const inputs = sceneInputs(refs, 1, scene);
  assert.deepEqual(inputs.references.map(r => r.name), ['sf-char-linh.png', 'sf-setting-quan_pho.png']);

  const compiled = flow.compilePrompt(scene, inputs.references, null, 'Omni 1.2 Flash');
  assert.match(compiled, /CHARACTER FACE IDENTITY AUTHORITY/);
  assert.doesNotMatch(compiled, /REFERENCE WARDROBE AUTHORITY/);
  assert.doesNotMatch(compiled, /PROJECT HAIRSTYLE CONTINUITY/);
});

test('ShortFilmRunner persists films, updates prompts, attaches local assets, and recovers interrupted state', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-shortfilm-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const runner = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('not used'); },
    getActiveProfileId: () => 'default',
    getFlow: () => flow,
    executable: () => null
  });
  const created = runner.createFilm({ topicHint: 'Drama công sở' });
  assert.equal(created.film.config.targetDurationSeconds, 'auto');
  assert.equal(created.films.length, 1);
  const film = runner.loadFilm(created.activeId);
  Object.assign(film, parseSeriesBible(sampleBibleRaw), { status: 'running' });
  film.characters[0].asset.status = 'generating';
  film.episodes[0].status = 'running';
  runner.saveFilm(film);

  // Restart runner -> interrupted states recover cleanly to paused/failed
  const restarted = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('not used'); },
    getActiveProfileId: () => 'default',
    getFlow: () => flow,
    executable: () => null
  });
  const snap = restarted.snapshot();
  assert.equal(snap.film.status, 'paused');
  assert.equal(snap.film.characters[0].asset.status, 'failed');
  assert.equal(snap.film.episodes[0].status, 'paused');

  // Update asset prompt & set local asset
  restarted.updateAssetPrompt({ filmId: snap.film.id, kind: 'character', id: 'linh', imagePromptEn: 'Updated portrait prompt' });
  const localImg = path.join(root, 'sample.png');
  fs.writeFileSync(localImg, Buffer.from([137, 80, 78, 71]));
  const updated = restarted.setLocalAsset({ filmId: snap.film.id, kind: 'character', id: 'linh', sourcePath: localImg });
  assert.equal(updated.film.characters[0].imagePromptEn, 'Updated portrait prompt');
  assert.equal(updated.film.characters[0].asset.status, 'ready');
  assert.ok(fs.existsSync(updated.film.characters[0].asset.file));
});

test('upgradeGoogleImageUrl upgrades googleusercontent size parameters to =s0', () => {
  assert.equal(
    upgradeGoogleImageUrl('https://lh3.googleusercontent.com/gg/abc123=w512-h512-rj'),
    'https://lh3.googleusercontent.com/gg/abc123=s0'
  );
  assert.equal(
    upgradeGoogleImageUrl('https://lh3.googleusercontent.com/gg/abc123=s1024'),
    'https://lh3.googleusercontent.com/gg/abc123=s0'
  );
});

test('short-film UI replaces episode layout instead of appending duplicates on refresh', () => {
  const ui = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
  assert.match(ui, /host\.replaceChildren\(layout\);/);
  assert.doesNotMatch(ui, /host\.append\(layout\);/);
});

test('short-film scenes describe character voice characteristics without Flow audio chips', () => {
  const { resolveSceneVoices } = require('../src/production.cjs');
  const bible = parseSeriesBible(sampleBibleRaw);
  const ep = bible.episodes[0];
  const epPrompt = buildEpisodeScriptPrompt(bible, ep, [], 'CHECK_CINEMA');
  assert.match(epPrompt, /TỰ DO QUYẾT ĐỊNH SỐ CẢNH & THỜI LƯỢNG/);
  assert.match(epPrompt, /3 đến 15 giây/);
  assert.match(epPrompt, /ĐỐI ĐÁP NHIỀU LƯỢT TRONG MỘT CẢNH/);
  assert.match(epPrompt, /CẤU TRÚC KỊCH TÍNH 5 NHỊP/);
  assert.match(epPrompt, /hook[\s\S]*escalation[\s\S]*turn[\s\S]*climax[\s\S]*cliffhanger/);
  assert.match(epPrompt, /1–2 nhân vật\/cảnh/);
  assert.match(epPrompt, /delivery/);
  assert.match(epPrompt, /CHECK_CINEMA/);

  // 5 rich multi-turn scenes (10-15s) totaling 64s (> 60s) must pass
  const durations = [14, 15, 12, 13, 10];
  const beats = ['hook', 'escalation', 'turn', 'climax', 'cliffhanger'];
  const validScenes = durations.map((dur, i) => ({
    id: i + 1,
    beat: beats[i],
    duration_seconds: dur,
    shotType: i === 0 ? '85mm Tight Close-Up' : '50mm OTS',
    cameraMove: i === 0 ? 'Sudden whip-tilt' : 'Locked tension frame',
    characterIds: ['linh'],
    settingId: 'phong_tro',
    description_vi: 'Cảnh ' + (i + 1),
    video_prompt_en: '9:16 vertical cinematic 85mm close-up in warm tungsten light, Linh glares sharply. 0-5s: slams key. 5-15s: speaks naturally.',
    audio: {
      mode: 'native',
      dialogue: [{ speaker: 'linh', delivery: 'icy calm authority', text: 'Lời thoại cảnh ' + (i + 1) }],
      ambience: 'Sharp metallic click in quiet room.',
      music: 'Low brooding cello pulse.'
    }
  }));
  const board = parseEpisodeStoryboard(JSON.stringify({ scenes: validScenes }), bible, ep);
  assert.equal(board.totalDurationSeconds, 64);
  assert.equal(board.scenes.length, 5);
  assert.equal(board.scenes[1].duration_seconds, 15);
  assert.equal(board.scenes[0].beat, 'hook');
  assert.equal(board.scenes[0].shotType, '85mm Tight Close-Up');
  assert.equal(board.scenes[0].cameraMove, 'Sudden whip-tilt');
  assert.equal(board.scenes[0].audio.dialogue[0].delivery, 'icy calm authority');

  const resolved = resolveSceneVoices(board.scenes[1], { speakers: board.scenes[1].audio.speakers });
  assert.equal(resolved.audio.voiceStrategy, 'text');
  assert.deepEqual(flow.sceneSpeakingSpeakers(resolved), []);

  const refs = [
    { id: 'c1', name: 'sf-char-linh.png', role: 'character_portrait', managedPortrait: true, speakerId: 'linh', speakerName: 'Linh' },
    { id: 's1', name: 'sf-setting-phong_tro.png', role: 'setting', managedSetting: true, settingId: 'phong_tro' }
  ];
  const compiled = flow.compilePrompt(resolved, refs, null, 'Omni 1.2 Flash');
  assert.match(compiled, /linh \(Linh\):.*Southern Vietnamese accent.*Giọng nữ trẻ ấm áp/);
  assert.match(compiled, /linh says in Vietnamese \(icy calm authority\), exactly: "Lời thoại cảnh 2"/);
  assert.match(compiled, /ATTACHED REFERENCES \(exact order\):/);
  assert.doesNotMatch(compiled, /MANDATORY CLEAN IMAGE|REFERENCE IMAGE ASSIGNMENTS|\[Flow voice:|Flow voice:/);
  assert.ok(compiled.length < 2000, `Expected compact prompt < 2000 chars, got ${compiled.length}`);
});

test('ShortFilmRunner validates and merges selected completed episodes into a long compilation video', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-shortfilm-merge-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const fakeSizes = new Map();
  let capturedClips = null;
  let capturedMode = null;

  const runner = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('not used'); },
    getActiveProfileId: () => 'default',
    getFlow: () => flow,
    executable: () => 'chrome',
    inspectMp4: file => fakeSizes.get(file),
    createPostProduction: ({ root: mergeRoot }) => ({
      start({ mode }, clips) {
        capturedMode = mode;
        capturedClips = clips;
        const outFile = path.join(mergeRoot, 'final.mp4');
        fs.mkdirSync(mergeRoot, { recursive: true });
        fs.writeFileSync(outFile, 'merged-mp4-bytes');
        const job = {
          id: 'comp-123456',
          status: 'completed',
          progress: 1,
          warnings: [],
          outputs: [{ file: outFile, metadata: { width: 1080, height: 1920, duration: 215 } }]
        };
        this.completion = Promise.resolve(job);
        return job;
      },
      async cancel() {}
    })
  });

  const created = runner.createFilm({ topicHint: 'Test merge' });
  const film = runner.loadFilm(created.activeId);
  const raw4 = JSON.parse(sampleBibleRaw.replace(/^```json\n|\n```$/g, ''));
  raw4.episodes = [1, 2, 3, 4].map(n => ({ episodeNumber: n, title: `Tập ${n}`, summaryVi: `Nội dung ${n}` }));
  Object.assign(film, parseSeriesBible(JSON.stringify(raw4)));

  const outDir = path.join(runner.filmDir(film.id), 'outputs');
  fs.mkdirSync(outDir, { recursive: true });
  for (let i = 0; i < 3; i++) {
    const f = path.join(outDir, `ep-${i + 1}.mp4`);
    fs.writeFileSync(f, `video-${i + 1}`);
    fakeSizes.set(f, { width: i === 2 ? 720 : 1080, height: i === 2 ? 1280 : 1920, duration: 72 });
    film.episodes[i].status = 'completed';
    film.episodes[i].output = { file: f, metadata: fakeSizes.get(f) };
  }
  runner.saveFilm(film);

  // Rejects < 2 episodes, duplicates, incomplete ep-04, and mismatched resolution ep-03
  assert.throws(() => runner.startMergeEpisodes({ filmId: film.id, episodeIds: ['ep-01'] }), /ít nhất 2 tập/);
  assert.throws(() => runner.startMergeEpisodes({ filmId: film.id, episodeIds: ['ep-01', 'ep-01'] }), /ít nhất 2 tập/);
  assert.throws(() => runner.startMergeEpisodes({ filmId: film.id, episodeIds: ['ep-01', 'ep-04'] }), /Tập 4 chưa hoàn tất/);
  assert.throws(() => runner.startMergeEpisodes({ filmId: film.id, episodeIds: ['ep-01', 'ep-03'] }), /khác các tập khác/);

  // Fix ep-03 resolution and merge out-of-order selection ['ep-03', 'ep-01', 'ep-02']
  fakeSizes.set(film.episodes[2].output.file, { width: 1080, height: 1920, duration: 71 });
  runner.startMergeEpisodes({ filmId: film.id, episodeIds: ['ep-03', 'ep-01', 'ep-02'], title: 'Phần 1 Full' });
  await runner.currentCompletion;

  assert.equal(capturedMode, 'merge');
  assert.deepEqual(capturedClips.map(c => c.sceneId), [1, 2, 3]);
  const updated = runner.loadFilm(film.id);
  assert.equal(updated.status, 'ready');
  assert.equal(updated.compilations.length, 1);
  assert.equal(updated.compilations[0].title, 'Phần 1 Full');
  assert.deepEqual(updated.compilations[0].episodeNumbers, [1, 2, 3]);
  assert.equal(updated.compilations[0].metadata.duration, 215);
  assert.ok(fs.existsSync(updated.compilations[0].file));

  const ui = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
  assert.match(ui, /shortfilmMergeEpisodes/);
  assert.match(ui, /sf-ep-check/);
});

test('ShortFilmRunner hydrates policy errors, edits scene prompts across files, and resets only targeted scene', () => {
  const { VideoLibrary } = require('../src/library.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-shortfilm-scene-reset-'));
  const runner = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('not used'); },
    getActiveProfileId: () => 'default',
    getFlow: () => flow,
    executable: () => null
  });

  try {
    const created = runner.createFilm({ topicHint: 'Test scene reset' });
    const film = runner.loadFilm(created.activeId);
    Object.assign(film, parseSeriesBible(sampleBibleRaw));
    const validScenes = Array.from({ length: 8 }, (_, i) => ({
      id: i + 1,
      duration_seconds: 8,
      characterIds: ['linh'],
      settingId: 'phong_tro',
      description_vi: 'Cảnh ' + (i + 1),
      voiceover_vi: i === 1 ? 'Tự sự cũ' : '',
      video_prompt_en: 'Original prompt scene ' + (i + 1),
      audio: { mode: 'native', dialogue: [{ speaker: 'linh', delivery: 'calm', text: 'Thoại cũ ' + (i + 1) }] }
    }));
    film.episodes[0].storyboard = parseEpisodeStoryboard(JSON.stringify({ scenes: validScenes }), film, film.episodes[0]);
    film.episodes[0].status = 'error';
    film.episodes[0].stage = 'videos';
    film.episodes[0].error = 'Cảnh 2: Chưa tìm thấy video khớp sau 15 giây đối soát.';
    film.episodes[0].scenesProgress = [
      { sceneId: 1, status: 'downloaded', upscale: null, error: null },
      { sceneId: 2, status: 'needs_review', upscale: null, error: 'Chưa tìm thấy video khớp' }
    ];
    film.status = 'error';
    film.error = film.episodes[0].error;
    runner.saveFilm(film);

    const epRoot = path.join(runner.filmDir(film.id), 'episodes', 'ep-01');
    const batchId = 'batch-111';
    const epProjectId = `${film.id}-ep-01`;
    const policyMsg = 'Không thành công\nLượt tạo này có thể vi phạm các chính sách của chúng tôi.';
    const batch = {
      id: batchId,
      projectId: epProjectId,
      status: 'paused',
      spent: 36,
      error: 'Cảnh 2: Chưa tìm thấy video khớp',
      options: { model: 'Omni 1.2 Flash', resolution: '720p', ratio: '9:16', references: [] },
      jobs: [
        {
          id: 'job-1',
          sceneId: 1,
          status: 'downloaded',
          file: 'scene-001.mp4',
          assetId: 'asset-1',
          submittedAt: '2026-11-25T00:00:00.000Z',
          scene: structuredClone(film.episodes[0].storyboard.scenes[0])
        },
        {
          id: 'job-2',
          sceneId: 2,
          status: 'needs_review',
          submittedAt: '2026-11-25T00:01:00.000Z',
          generationWaitStartedAt: '2026-11-25T00:01:00.000Z',
          baseline: [{ key: 'k1' }],
          retryCount: 2,
          retryPending: false,
          reserved: 18,
          lastFlowError: policyMsg,
          error: 'Chưa tìm thấy video khớp',
          prompt: 'Compiled prompt',
          configuration: { model: 'Omni 1.2 Flash', duration: 8 },
          scene: structuredClone(film.episodes[0].storyboard.scenes[1])
        }
      ]
    };
    const epState = {
      activeProjectId: epProjectId,
      storyboard: structuredClone(film.episodes[0].storyboard),
      productionPipeline: {
        id: 'pipe-1',
        projectId: epProjectId,
        status: 'paused',
        stage: 'videos',
        error: 'Cảnh 2 lỗi',
        storyboard: structuredClone(film.episodes[0].storyboard),
        done: ['script']
      },
      flowBatch: batch,
      flowPrepared: { sceneId: 2, prompt: 'Compiled prompt' }
    };
    runner.saveEpisodeWorkspace(epRoot, epState);

    // 1. snapshot() hydrates lastFlowError & policyBlocked from workspace.json
    const hydratedSnap = runner.snapshot(film.id);
    assert.equal(hydratedSnap.film.episodes[0].scenesProgress[1].policyBlocked, true);
    assert.equal(hydratedSnap.film.episodes[0].scenesProgress[1].lastFlowError, policyMsg);

    // 2. updateEpisodeScene propagates across film.json, workspace.json, manifest.json, and project.json
    runner.updateEpisodeScene({
      filmId: film.id,
      episodeId: 'ep-01',
      sceneId: 2,
      video_prompt_en: 'Softened prompt scene 2',
      voiceover_vi: 'Tự sự mới',
      dialogue: [{ speaker: 'linh', delivery: 'soft', text: 'Thoại mới' }]
    });

    const diskFilmAfterEdit = runner.loadFilm(film.id);
    assert.equal(diskFilmAfterEdit.episodes[0].storyboard.scenes[1].video_prompt_en, 'Softened prompt scene 2');
    assert.equal(diskFilmAfterEdit.episodes[0].storyboard.scenes[1].voiceover_vi, 'Tự sự mới');
    assert.equal(diskFilmAfterEdit.episodes[0].storyboard.scenes[1].audio.dialogue[0].text, 'Thoại mới');

    const diskWsAfterEdit = JSON.parse(fs.readFileSync(path.join(epRoot, 'workspace.json'), 'utf8'));
    assert.equal(diskWsAfterEdit.storyboard.scenes[1].video_prompt_en, 'Softened prompt scene 2');
    assert.equal(diskWsAfterEdit.productionPipeline.storyboard.scenes[1].video_prompt_en, 'Softened prompt scene 2');
    assert.equal(diskWsAfterEdit.flowBatch.jobs[1].scene.video_prompt_en, 'Softened prompt scene 2');

    const diskManifestAfterEdit = JSON.parse(fs.readFileSync(path.join(epRoot, 'batches', batchId, 'manifest.json'), 'utf8'));
    assert.equal(diskManifestAfterEdit.jobs[1].scene.video_prompt_en, 'Softened prompt scene 2');

    const diskLibProjectAfterEdit = new VideoLibrary(epRoot).readProject(epProjectId);
    assert.equal(diskLibProjectAfterEdit.flowBatch.jobs[1].scene.video_prompt_en, 'Softened prompt scene 2');

    // 3. Cannot reset already-downloaded scene 1
    assert.throws(() => runner.resetEpisodeScene({ filmId: film.id, episodeId: 'ep-01', sceneId: 1 }), /đã tải video/);

    // 4. resetEpisodeScene resets ONLY scene 2 to queued, preserving downloaded scene 1
    const afterReset = runner.resetEpisodeScene({ filmId: film.id, episodeId: 'ep-01', sceneId: 2 });
    assert.equal(afterReset.film.status, 'ready');
    assert.equal(afterReset.film.error, null);
    assert.equal(afterReset.film.episodes[0].status, 'paused');
    assert.equal(afterReset.film.episodes[0].error, null);
    assert.equal(afterReset.film.episodes[0].scenesProgress[0].status, 'downloaded');
    assert.equal(afterReset.film.episodes[0].scenesProgress[1].status, 'queued');
    assert.equal(afterReset.film.episodes[0].scenesProgress[1].policyBlocked, false);

    const diskManifestAfterReset = JSON.parse(fs.readFileSync(path.join(epRoot, 'batches', batchId, 'manifest.json'), 'utf8'));
    assert.equal(diskManifestAfterReset.jobs[0].status, 'downloaded');
    assert.equal(diskManifestAfterReset.jobs[0].file, 'scene-001.mp4');
    assert.equal(diskManifestAfterReset.jobs[1].status, 'queued');
    assert.equal(diskManifestAfterReset.jobs[1].submittedAt, undefined);
    assert.equal(diskManifestAfterReset.jobs[1].lastFlowError, undefined);
    assert.equal(diskManifestAfterReset.jobs[1].reserved, undefined);
    assert.equal(diskManifestAfterReset.spent, 36);

    // 5. startRecreateScene updates, resets, and invokes startProduceEpisodes
    let producedArgs = null;
    runner.startProduceEpisodes = args => { producedArgs = args; return runner.snapshot(film.id); };
    runner.startRecreateScene({
      filmId: film.id,
      episodeId: 'ep-01',
      sceneId: 2,
      video_prompt_en: 'Rewritten prompt scene 2'
    });
    assert.deepEqual(producedArgs, { filmId: film.id, episodeId: 'ep-01' });
    assert.equal(runner.loadFilm(film.id).episodes[0].storyboard.scenes[1].video_prompt_en, 'Rewritten prompt scene 2');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseEpisodeStoryboard and ShortFilmRunner support manual JSON script import and prompt export', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-shortfilm-import-'));
  const runner = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('not used'); },
    getActiveProfileId: () => 'default',
    getFlow: () => flow,
    executable: () => null
  });

  try {
    const created = runner.createFilm({ topicHint: 'Test manual JSON import' });
    const film = runner.loadFilm(created.activeId);
    Object.assign(film, parseSeriesBible(sampleBibleRaw));
    film.episodes[0].status = 'error';
    film.episodes[0].error = 'Lỗi viết kịch bản trước đó';
    film.episodes[0].scenesProgress = [{ sceneId: 1, status: 'downloaded', upscale: null, error: null }];
    film.status = 'error';
    film.error = 'Có lỗi';
    runner.saveFilm(film);

    const epRoot = path.join(runner.filmDir(film.id), 'episodes', 'ep-01');
    runner.saveEpisodeWorkspace(epRoot, {
      activeProjectId: `${film.id}-ep-01`,
      flowProject: { url: 'https://flow.google.com/project/kept-project' },
      productionPipeline: { id: 'old-pipe', status: 'paused' },
      flowBatch: { id: 'old-batch', status: 'paused', jobs: [] },
      flowPrepared: { prompt: 'old' }
    });

    const scenesArray = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      beat: i === 0 ? 'hook' : 'escalation',
      duration_seconds: 12,
      characterIds: ['linh'],
      settingId: 'phong_tro',
      description_vi: `Cảnh thủ công ${i + 1}`,
      video_prompt_en: `9:16 vertical cinematic shot scene ${i + 1}`,
      audio: { mode: 'native', dialogue: [{ speaker: 'linh', delivery: 'calm', text: `Thoại ${i + 1}` }] }
    }));

    // Accepts bare array JSON (with markdown fence) as well as object JSON
    const bareBoard = parseEpisodeStoryboard('```json\n' + JSON.stringify(scenesArray) + '\n```', film, film.episodes[0]);
    assert.equal(bareBoard.scenes.length, 6);
    assert.equal(bareBoard.totalDurationSeconds, 72);

    const { prompt } = runner.getEpisodeScriptPrompt({ filmId: film.id, episodeId: 'ep-01' });
    assert.match(prompt, /linh/);
    assert.match(prompt, /phong_tro/);

    // Rejects invalid / too-short JSON without overwriting episode
    assert.throws(() => runner.importEpisodeScript({
      filmId: film.id,
      episodeId: 'ep-01',
      raw: JSON.stringify({ scenes: scenesArray.slice(0, 2) })
    }), /yêu cầu từ 5 đến 40 cảnh/);

    // Imports valid object JSON and resets pipeline/batch while keeping flowProject
    const importedSnap = runner.importEpisodeScript({
      filmId: film.id,
      episodeId: 'ep-01',
      raw: JSON.stringify({
        title: 'Tập 1 Bản Nhập Tay',
        summary: 'Tóm tắt nhập tay',
        scenes: scenesArray
      })
    });

    assert.equal(importedSnap.film.status, 'ready');
    assert.equal(importedSnap.film.error, null);
    const ep1 = importedSnap.film.episodes[0];
    assert.equal(ep1.status, 'ready');
    assert.equal(ep1.stage, 'script');
    assert.deepEqual(ep1.done, ['script']);
    assert.equal(ep1.error, null);
    assert.deepEqual(ep1.scenesProgress, []);
    assert.equal(ep1.storyboard.title, 'Tập 1 Bản Nhập Tay');
    assert.equal(ep1.storyboard.totalDurationSeconds, 72);

    const wsAfter = JSON.parse(fs.readFileSync(path.join(epRoot, 'workspace.json'), 'utf8'));
    assert.equal(wsAfter.flowProject.url, 'https://flow.google.com/project/kept-project');
    assert.equal(wsAfter.productionPipeline, null);
    assert.equal(wsAfter.flowBatch, null);
    assert.equal(wsAfter.flowPrepared, null);
    assert.equal(wsAfter.storyboard.scenes.length, 6);

    const ui = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
    assert.match(ui, /shortfilmImportEpisodeScript/);
    assert.match(ui, /shortfilmEpisodePrompt/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('character reference prompts enforce neck-up face-only headshots without clothing', () => {
  const { buildCharacterImagePrompt } = require('../src/short-film.cjs');
  const biblePrompt = buildSeriesBiblePrompt({}, 'HEADSHOT_ONLY');
  assert.match(biblePrompt, /TỪ CỔ TRỞ LÊN/i);
  assert.match(biblePrompt, /no shoulders, no chest, no visible clothing/i);

  const rawWithoutImagePrompt = JSON.parse(sampleBibleRaw.replace(/^```json\n|\n```$/g, ''));
  delete rawWithoutImagePrompt.characters[0].imagePromptEn;
  const parsed = parseSeriesBible(JSON.stringify(rawWithoutImagePrompt));
  assert.match(parsed.characters[0].imagePromptEn, /from the neck up/i);
  assert.match(parsed.characters[0].imagePromptEn, /no visible clothing/i);
  assert.doesNotMatch(parsed.characters[0].imagePromptEn, /beige knit cardigan/);

  const built = buildCharacterImagePrompt({
    id: 'linh',
    name: 'Linh',
    faceIdentityEn: '24-year-old Vietnamese woman, oval face',
    defaultOutfitEn: 'bright red evening gown',
    imagePromptEn: 'Portrait of a woman, wearing a bright red evening gown, soft natural daylight'
  }, parsed);
  assert.match(built, /from the neck up ONLY/i);
  assert.match(built, /NO shoulders.*NO clothing/i);
  assert.match(built, /cropped strictly at the base of the neck/i);
  assert.doesNotMatch(built, /bright red evening gown/);

  const compiled = flow.compilePrompt({
    id: 1,
    duration_seconds: 8,
    flexibleAppearance: true,
    video_prompt_en: 'Linh wears a blue uniform.',
    negative_prompt_en: 'text'
  }, [{ id: 'c1', name: 'sf-char-linh.png', role: 'character_portrait', speakerId: 'linh', speakerName: 'Linh' }], null, 'Omni 1.2 Flash');
  assert.match(compiled, /Head-only face identity for linh \(Linh\)\. Use ONLY for facial likeness; dress character strictly per scene prompt outfit & hair\./);
  assert.match(compiled, /Use attached head-only character portraits strictly for facial likeness/);
});

test('plush silent style produces real physical teddy bear assets, silent scripts (2-3 min), and real-world Flow prompts', () => {
  const {
    PLUSH_SILENT_STYLE,
    isPlushSilentStyle,
    buildCharacterImagePrompt,
    buildSettingImagePrompt
  } = require('../src/short-film.cjs');

  assert.equal(isPlushSilentStyle(PLUSH_SILENT_STYLE), true);
  assert.equal(isPlushSilentStyle('Hoạt hình 3D điện ảnh sắc nét'), false);

  const biblePrompt = buildSeriesBiblePrompt({
    topicHint: 'Xưởng gấu bông',
    style: PLUSH_SILENT_STYLE,
    targetDurationSeconds: 150
  }, 'PLUSH_BIBLE');
  assert.match(biblePrompt, /GẤU BÔNG THẬT/i);
  assert.match(biblePrompt, /KHÔNG LỜI THOẠI/i);
  assert.match(biblePrompt, /150 giây/);
  assert.match(biblePrompt, /NGUYÊN THÂN TỪ ĐẦU ĐẾN CHÂN/);
  assert.doesNotMatch(biblePrompt, /CHỈ TỪ CỔ TRỞ LÊN/);
  assert.match(biblePrompt, /PLUSH_BIBLE/);

  const plushBibleRaw = JSON.stringify({
    trendAnalysis: 'Video gấu bông thật kể chuyện bằng hành động thu hút tương tác cao.',
    title: 'Chuyện Ở Xưởng Gấu Bông',
    style: PLUSH_SILENT_STYLE,
    logline: 'Hai chú gấu bông mới may giúp nhau chuẩn bị cho buổi khai trương xưởng.',
    fullStoryArc: 'Mở đầu ở xưởng may, gặp sự cố chiếc nơ rơi mất, cùng tìm lại và kết thúc ấm áp.',
    characters: [
      {
        id: 'gau_nau',
        name: 'Gấu Nâu Mập',
        role: 'Nhân vật chính',
        gender: 'other',
        faceIdentityEn: '45cm real physical handmade brown sherpa plush teddy bear with glossy button eyes and visible stitching seams'
      },
      {
        id: 'gau_kem',
        name: 'Gấu Kem Nhỏ',
        role: 'Bạn thân',
        gender: 'other',
        faceIdentityEn: '30cm real physical handmade cream velvet plush teddy bear with embroidered nose and pastel ribbon bow'
      }
    ],
    settings: [
      {
        id: 'xuong_gau',
        name: 'Bàn thợ Xưởng gấu bông',
        descriptionVi: 'Bàn gỗ xưởng may với bông gòn và cuộn vải',
        settingDescriptionEn: 'Wooden plush workshop table with cotton baskets and fabric rolls',
        lightingMoodEn: 'Warm golden afternoon sunlight'
      }
    ],
    episodes: [
      {
        episodeNumber: 1,
        title: 'Chiếc nơ bị thất lạc',
        summaryVi: 'Gấu Nâu và Gấu Kem tìm lại chiếc nơ trước giờ gói quà.',
        cliffhangerVi: 'Gấu Nâu phát hiện chiếc nơ mắc trên giỏ bông gòn.',
        targetDurationSeconds: 150,
        estimatedScenes: 15,
        characterIds: ['gau_nau', 'gau_kem'],
        settingIds: ['xuong_gau']
      }
    ]
  });

  const parsedBible = parseSeriesBible(plushBibleRaw, { style: PLUSH_SILENT_STYLE, targetDurationSeconds: 150 });
  assert.equal(isPlushSilentStyle(parsedBible), true);
  assert.match(parsedBible.characters[0].imagePromptEn, /full-body studio photograph/i);
  assert.doesNotMatch(parsedBible.characters[0].imagePromptEn, /from the neck up/i);

  const charImgPrompt = buildCharacterImagePrompt(parsedBible.characters[0], parsedBible);
  assert.match(charImgPrompt, /full-body studio photograph of ONE real physical handmade stuffed plush toy/i);
  assert.match(charImgPrompt, /NOT 3D Pixar animation, NOT CGI, NOT cartoon/i);
  assert.doesNotMatch(charImgPrompt, /from the neck up ONLY/i);

  const setImgPrompt = buildSettingImagePrompt(parsedBible.settings[0], parsedBible);
  assert.match(setImgPrompt, /plush-toy miniature eye-level scale/i);
  assert.match(setImgPrompt, /NOT 3D CGI, NOT cartoon/i);

  const ep = parsedBible.episodes[0];
  const epPrompt = buildEpisodeScriptPrompt(parsedBible, ep, [], 'PLUSH_EP');
  assert.match(epPrompt, /TUYỆT ĐỐI KHÔNG THOẠI & KHÔNG THUYẾT MINH/);
  assert.match(epPrompt, /2–3 PHÚT/);
  assert.match(epPrompt, /real physical handmade stuffed plush teddy bears/i);
  assert.match(epPrompt, /PLUSH_EP/);

  // Even if LLM accidentally outputs dialogue/voiceover/narrator, parseEpisodeStoryboard enforces silent mode
  const rawScenes = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    beat: i === 0 ? 'hook' : i < 11 ? 'escalation' : 'cliffhanger',
    duration_seconds: 12,
    characterIds: ['gau_nau', 'gau_kem'],
    settingId: 'xuong_gau',
    description_vi: `Gấu bông hành động cảnh ${i + 1}`,
    voiceover_vi: 'Lời dẫn lỡ sinh ra',
    video_prompt_en: `9:16 vertical live-action shot of real physical brown and cream stuffed plush teddy bears acting silently in scene ${i + 1}.`,
    audio: {
      mode: 'native',
      narrator: 'gau_nau',
      dialogue: [{ speaker: 'gau_nau', text: 'Thoại lỡ sinh ra' }],
      ambience: 'Soft plush fabric rustle.',
      music: 'Warm instrumental piano melody, no vocals.'
    }
  }));
  const board = parseEpisodeStoryboard(JSON.stringify({ scenes: rawScenes }), parsedBible, ep);
  assert.equal(board.totalDurationSeconds, 144);
  assert.deepEqual(board.scenes[0].audio.dialogue, []);
  assert.equal(board.scenes[0].voiceover_vi, '');
  assert.equal(board.scenes[0].audio.narrator, '');
  assert.equal(board.scenes[0].plushRealism, true);
  assert.equal(board.scenes[0].silentStory, true);
  assert.equal(board.scenes[0].flexibleAppearance, false);

  const refs = [
    { id: 'c1', name: 'sf-char-gau_nau.png', role: 'character_portrait', managedPortrait: true, speakerId: 'gau_nau', speakerName: 'Gấu Nâu Mập' },
    { id: 's1', name: 'sf-setting-xuong_gau.png', role: 'setting', managedSetting: true, settingId: 'xuong_gau', displayName: 'Bàn thợ Xưởng gấu bông' }
  ];
  const compiled = flow.compilePrompt(board.scenes[0], refs, null, 'Omni 1.2 Flash');
  assert.match(compiled, /REAL PLUSH TOY IDENTITY AUTHORITY/);
  assert.match(compiled, /Full-body real physical plush toy identity for gau_nau \(Gấu Nâu Mập\)/);
  assert.match(compiled, /Pure visual storytelling with NO spoken dialogue, NO voiceover/);
  assert.match(compiled, /3D animation/);
  assert.doesNotMatch(compiled, /Head-only face identity|CHARACTER FACE IDENTITY AUTHORITY|Match lip movements/);

  const ui = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
  assert.ok(ui.includes(PLUSH_SILENT_STYLE), 'UI should include PLUSH_SILENT_STYLE option');
  assert.match(ui, /value="150"/);
  assert.match(ui, /value="180"/);
});

test('ShortFilmRunner supports prompt export and manual JSON import for Tab 1 series bible', () => {
  const { PLUSH_SILENT_STYLE } = require('../src/short-film.cjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-shortfilm-bible-import-'));
  const runner = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('not used'); },
    getActiveProfileId: () => 'default',
    getFlow: () => flow,
    executable: () => null
  });

  try {
    const { prompt } = runner.getBiblePrompt({
      config: {
        topicHint: 'Xưởng gấu bông',
        style: PLUSH_SILENT_STYLE,
        targetDurationSeconds: 150
      }
    });
    assert.match(prompt, /Xưởng gấu bông/);
    assert.match(prompt, /GẤU BÔNG THẬT/i);
    assert.match(prompt, /150 giây/);

    // Import without filmId creates a new film cleanly
    const createdSnap = runner.importBible({
      raw: sampleBibleRaw,
      config: { topicHint: 'Chủ đề nhập tay' }
    });
    assert.equal(createdSnap.film.title, 'Chiếc Chìa Khóa Phòng Trọ');
    assert.equal(createdSnap.film.status, 'ready');
    assert.equal(createdSnap.film.stage, 'assets');
    assert.equal(createdSnap.film.characters.length, 2);
    assert.equal(createdSnap.film.settings.length, 2);
    assert.equal(createdSnap.film.episodes.length, 1);

    const filmId = createdSnap.film.id;

    // Invalid JSON throws without overwriting saved film data
    assert.throws(() => runner.importBible({ filmId, raw: '{"title":""}' }), /thiếu tên phim/);
    assert.equal(runner.loadFilm(filmId).title, 'Chiếc Chìa Khóa Phòng Trọ');

    // Re-importing updates the existing film and logs bible.import
    const updatedRaw = JSON.parse(sampleBibleRaw.replace(/^```json\n|\n```$/g, ''));
    updatedRaw.title = 'Xưởng Gấu Bông Tập Mới';
    updatedRaw.style = PLUSH_SILENT_STYLE;
    const updatedSnap = runner.importBible({
      filmId,
      config: { style: PLUSH_SILENT_STYLE, targetDurationSeconds: 150 },
      raw: JSON.stringify(updatedRaw)
    });
    assert.equal(updatedSnap.film.title, 'Xưởng Gấu Bông Tập Mới');
    assert.equal(updatedSnap.film.config.style, PLUSH_SILENT_STYLE);
    assert.ok(updatedSnap.film.events.some(e => e.stage === 'bible.import'));

    const preload = fs.readFileSync(require.resolve('../src/preload.cjs'), 'utf8');
    const main = fs.readFileSync(require.resolve('../src/main.cjs'), 'utf8');
    const ui = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
    assert.match(preload, /shortfilmBiblePrompt/);
    assert.match(preload, /shortfilmImportBible/);
    assert.match(main, /shortfilm-bible-prompt/);
    assert.match(main, /shortfilm-import-bible/);
    assert.match(ui, /sf-toggle-import-bible-btn/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('wartime nostalgia style produces 1945-1975 period assets, low-motion 2-3 min emotional scripts, and period-safe Flow prompts', () => {
  const {
    WARTIME_NOSTALGIA_STYLE,
    isWartimeNostalgiaStyle,
    buildCharacterImagePrompt,
    buildSettingImagePrompt
  } = require('../src/short-film.cjs');

  assert.equal(isWartimeNostalgiaStyle(WARTIME_NOSTALGIA_STYLE), true);
  assert.equal(isWartimeNostalgiaStyle('Điện ảnh hiện đại 9:16'), false);

  const biblePrompt = buildSeriesBiblePrompt({
    topicHint: 'Lá thư hậu phương gửi ra mặt trận',
    style: WARTIME_NOSTALGIA_STYLE,
    targetDurationSeconds: 'auto'
  }, 'WARTIME_BIBLE');
  assert.match(biblePrompt, /KHÁNG CHIẾN CHỐNG PHÁP.*CHỐNG MỸ/i);
  assert.match(biblePrompt, /thế hệ cũ|hoài niệm/i);
  assert.match(biblePrompt, /2 ĐẾN 3 PHÚT.*120–180 giây/i);
  assert.match(biblePrompt, /góc máy đơn giản/i);
  assert.match(biblePrompt, /biểu cảm gương mặt.*lời thoại/i);
  assert.match(biblePrompt, /TỪ ĐẦU ĐẾN NGANG HÔNG/i);
  assert.match(biblePrompt, /ĐỒNG NHẤT CẢ MẶT LẪN TRANG PHỤC XUYÊN SUỐT TẬP PHIM/i);
  assert.doesNotMatch(biblePrompt, /CHỈ TỪ CỔ TRỞ LÊN/i);
  assert.match(biblePrompt, /WARTIME_BIBLE/);

  const wartimeBibleRaw = JSON.stringify({
    trendAnalysis: 'Phim hoài niệm thời kháng chiến chạm cảm xúc thế hệ cũ.',
    title: 'Bức Thư Dưới Ánh Đèn Dầu',
    style: WARTIME_NOSTALGIA_STYLE,
    logline: 'Lá thư viết vội bên ánh đèn dầu giữ trọn niềm tin ngày sum họp.',
    fullStoryArc: 'Mở đầu ở hiên nhà tranh hậu phương và khép lại bằng ký ức ấm áp tình người.',
    characters: [
      {
        id: 'me_hoa',
        name: 'Mẹ Hoa',
        role: 'Người mẹ hậu phương',
        gender: 'female',
        region: 'north',
        voiceDescription: 'Giọng nữ trung niên miền Bắc ấm áp, chậm rãi, dễ nghe',
        flowVoice: 'Aoede',
        faceIdentityEn: '52-year-old 1960s rural Vietnamese mother, natural weathered skin, gentle eyes'
      }
    ],
    settings: [
      {
        id: 'hien_nha_tranh',
        name: 'Hiên nhà tranh ánh đèn dầu',
        descriptionVi: 'Hiên nhà tranh vách đất thời kháng chiến',
        settingDescriptionEn: '1960s rural Vietnamese thatched-roof clay house veranda with bamboo cot and kerosene oil lamp',
        lightingMoodEn: 'Warm nostalgic golden kerosene lamp glow at dusk'
      }
    ],
    episodes: [
      {
        episodeNumber: 1,
        title: 'Đêm trước ngày lên đường',
        summaryVi: 'Mẹ Hoa khâu lại chiếc áo cũ và dặn dò con trước sáng mai hành quân.',
        cliffhangerVi: 'Người con cất chiếc khăn rằn vào ba lô.',
        characterIds: ['me_hoa'],
        settingIds: ['hien_nha_tranh']
      }
    ]
  });

  const parsedBible = parseSeriesBible(wartimeBibleRaw, { style: WARTIME_NOSTALGIA_STYLE, targetDurationSeconds: 'auto' });
  assert.equal(isWartimeNostalgiaStyle(parsedBible), true);
  assert.match(parsedBible.characters[0].imagePromptEn, /medium three-quarter character portrait/i);
  assert.match(parsedBible.characters[0].imagePromptEn, /wearing/i);
  assert.doesNotMatch(parsedBible.characters[0].imagePromptEn, /from the neck up|no visible clothing/i);
  assert.match(parsedBible.settings[0].imagePromptEn, /zero modern objects/i);

  const charImgPrompt = buildCharacterImagePrompt(parsedBible.characters[0], parsedBible);
  assert.match(charImgPrompt, /medium three-quarter character portrait/i);
  assert.match(charImgPrompt, /1945-1975 wartime-era Vietnamese facial identity/i);
  assert.match(charImgPrompt, /Locked wartime-era outfit/i);
  assert.match(charImgPrompt, /wearing worn traditional brown cotton ba ba shirt/i);
  assert.doesNotMatch(charImgPrompt, /from the neck up ONLY|NO clothing/i);

  const setImgPrompt = buildSettingImagePrompt(parsedBible.settings[0], parsedBible);
  assert.match(setImgPrompt, /1945-1975 wartime-era Vietnamese location/i);
  assert.match(setImgPrompt, /NO smartphones, NO plastic chairs, NO LED bulbs/i);

  const ep = parsedBible.episodes[0];
  const epPrompt = buildEpisodeScriptPrompt(parsedBible, ep, [], 'WARTIME_EP');
  assert.match(epPrompt, /2 ĐẾN 3 PHÚT.*120–180 giây/i);
  assert.match(epPrompt, /AI TỰ QUYẾT ĐỊNH SỐ PHÂN CẢNH & THỜI LƯỢNG/);
  assert.match(epPrompt, /GÓC MÁY CỐ ĐỊNH, ÍT CHUYỂN ĐỘNG/);
  assert.match(epPrompt, /ĐỒNG NHẤT TRANG PHỤC XUYÊN SUỐT TẬP PHIM/);
  assert.match(epPrompt, /defaultOutfitEn/);
  assert.match(epPrompt, /THOẠI SÂU SẮC, DỄ NGHE, DỄ HIỂU CHO THẾ HỆ CŨ/);
  assert.match(epPrompt, /KHÔNG mô tả máu me/i);
  assert.match(epPrompt, /WARTIME_EP/);

  const rawScenes = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1,
    beat: i === 0 ? 'hook' : i < 11 ? 'escalation' : 'cliffhanger',
    duration_seconds: i % 2 === 0 ? 15 : 10,
    shotType: '50mm Static Medium Close-Up',
    cameraMove: 'Locked-off static tripod shot, zero camera movement',
    characterIds: ['me_hoa'],
    settingId: 'hien_nha_tranh',
    description_vi: `Cảnh hoài niệm ${i + 1}`,
    voiceover_vi: i === 0 ? 'Những năm tháng ấy, ánh đèn dầu chẳng khi nào tắt.' : '',
    video_prompt_en: `9:16 vertical authentic 1960s Vietnam wartime drama, locked-off static tripod 50mm close-up in scene ${i + 1}.`,
    audio: {
      mode: 'native',
      dialogue: [{ speaker: 'me_hoa', delivery: 'warm, slow, deeply emotional maternal voice', text: 'Ở nhà thầy u vẫn mong tin con từng ngày.' }],
      ambience: 'Quiet Vietnamese countryside dusk.',
      music: 'Soft nostalgic solo acoustic guitar underscore.'
    }
  }));
  const board = parseEpisodeStoryboard(JSON.stringify({ scenes: rawScenes }), parsedBible, ep);
  assert.equal(board.totalDurationSeconds, 150);
  assert.equal(board.scenes[0].wartimeNostalgia, true);
  assert.equal(board.scenes[0].flexibleAppearance, false);
  assert.equal(board.scenes[0].voiceover_vi, 'Những năm tháng ấy, ánh đèn dầu chẳng khi nào tắt.');
  assert.equal(board.scenes[0].audio.dialogue[0].text, 'Ở nhà thầy u vẫn mong tin con từng ngày.');

  const refs = [
    { id: 'c1', name: 'sf-char-me_hoa.png', role: 'character_portrait', managedPortrait: true, speakerId: 'me_hoa', speakerName: 'Mẹ Hoa' },
    { id: 's1', name: 'sf-setting-hien_nha_tranh.png', role: 'setting', managedSetting: true, settingId: 'hien_nha_tranh', displayName: 'Hiên nhà tranh ánh đèn dầu' }
  ];
  const compiled = flow.compilePrompt(board.scenes[0], refs, null, 'Omni 1.2 Flash');
  assert.match(compiled, /WARTIME VIETNAM PERIOD AUTHENTICITY, LOCKED OUTFIT & SIMPLE CAMERA/);
  assert.match(compiled, /Character face and locked 1945-1975 wartime outfit identity for me_hoa \(Mẹ Hoa\)/);
  assert.doesNotMatch(compiled, /Head-only face identity/);
  assert.match(compiled, /me_hoa says in Vietnamese.*Ở nhà thầy u vẫn mong tin con từng ngày\./);
  assert.match(compiled, /modern clothing, smartphone/);
  assert.match(compiled, /fast camera movement/);
  assert.ok(compiled.length < 2400, `Expected compact prompt < 2400 chars, got ${compiled.length}`);

  const ui = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
  assert.ok(ui.includes(WARTIME_NOSTALGIA_STYLE), 'UI should include WARTIME_NOSTALGIA_STYLE option');
});

test('ShortFilmRunner detects Flow profile mismatch and switches episodes to a new Flow project on the active profile', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-shortfilm-switch-flow-'));
  let activeProfileId = 'profile-a';
  const profilesList = [
    { id: 'profile-a', name: 'Tài khoản A', email: 'a@gmail.com' },
    { id: 'profile-b', name: 'Tài khoản B', email: 'b@gmail.com' }
  ];
  const runner = new ShortFilmRunner({
    root,
    connect: async () => { throw new Error('connect should not be called on profile mismatch'); },
    getActiveProfileId: () => activeProfileId,
    getProfiles: () => profilesList,
    getFlow: () => flow,
    executable: () => null
  });

  try {
    const created = runner.createFilm({ topicHint: 'Switch Flow project test' });
    const film = runner.loadFilm(created.activeId);
    const raw2 = JSON.parse(sampleBibleRaw.replace(/^```json\n|\n```$/g, ''));
    raw2.episodes = [
      { episodeNumber: 1, title: 'Tập 1', summaryVi: 'Tập 1', targetDurationSeconds: 72 },
      { episodeNumber: 2, title: 'Tập 2', summaryVi: 'Tập 2', targetDurationSeconds: 72 }
    ];
    Object.assign(film, parseSeriesBible(JSON.stringify(raw2)));
    const validScenes = Array.from({ length: 8 }, (_, i) => ({
      id: i + 1,
      duration_seconds: 8,
      characterIds: ['linh'],
      settingId: 'phong_tro',
      description_vi: 'Cảnh ' + (i + 1),
      video_prompt_en: '9:16 scene ' + (i + 1),
      audio: { mode: 'native', dialogue: [{ speaker: 'linh', text: 'Thoại ' + (i + 1) }] }
    }));
    film.episodes[0].storyboard = parseEpisodeStoryboard(JSON.stringify({ scenes: validScenes }), film, film.episodes[0]);
    film.episodes[0].done = ['script'];
    film.episodes[0].stage = 'videos';
    film.episodes[0].status = 'error';
    film.episodes[0].error = 'Old error';
    film.episodes[1].storyboard = parseEpisodeStoryboard(JSON.stringify({ scenes: validScenes }), film, film.episodes[1]);
    film.episodes[1].done = ['script'];
    film.episodes[1].stage = 'videos';
    film.episodes[1].status = 'paused';
    film.status = 'error';
    film.error = 'Old error';
    runner.saveFilm(film);

    // Episode 1 has 0 downloaded scenes and a failed scene linked to profile-a
    const ep1Root = path.join(runner.filmDir(film.id), 'episodes', 'ep-01');
    runner.saveEpisodeWorkspace(ep1Root, {
      activeProjectId: `${film.id}-ep-01`,
      activeBrowserProfileId: 'profile-a',
      flowProject: {
        url: 'https://flow.google.com/project/old-project-ep1',
        toolProjectId: `${film.id}-ep-01`,
        profileId: 'profile-a',
        name: 'Old Ep1'
      },
      flowProjectCreation: { status: 'linked', url: 'https://flow.google.com/project/old-project-ep1' },
      flowPrepared: { sceneId: 1, prompt: 'old', projectUrl: 'https://flow.google.com/project/old-project-ep1' },
      flowReferences: [{ id: 'r1', name: 'sf-char-linh.png', assetId: 'old-asset-1', projectUrl: 'https://flow.google.com/project/old-project-ep1', bindings: { 'https://flow.google.com/project/old-project-ep1': 'old-asset-1' } }],
      productionPipeline: { id: 'pipe-ep1', projectId: `${film.id}-ep-01`, status: 'paused', stage: 'videos', done: ['script'], error: 'Old error' },
      flowBatch: {
        id: 'batch-ep1',
        projectId: `${film.id}-ep-01`,
        pipelineId: 'pipe-ep1',
        projectUrl: 'https://flow.google.com/project/old-project-ep1',
        profileId: 'profile-a',
        status: 'paused',
        error: 'Old error',
        options: { references: [{ id: 'r1', name: 'sf-char-linh.png', assetId: 'old-asset-1', projectUrl: 'https://flow.google.com/project/old-project-ep1' }] },
        jobs: [
          { id: 'j1', sceneId: 1, status: 'needs_review', projectUrl: 'https://flow.google.com/project/old-project-ep1', profileId: 'profile-a', submittedAt: '2026-01-01T00:00:00Z', error: 'Old error' },
          { id: 'j2', sceneId: 2, status: 'queued', projectUrl: 'https://flow.google.com/project/old-project-ep1', profileId: 'profile-a' }
        ]
      }
    });

    // Episode 2 has 1 downloaded scene (kept) + 1 needs_review scene linked to profile-a
    const ep2Root = path.join(runner.filmDir(film.id), 'episodes', 'ep-02');
    runner.saveEpisodeWorkspace(ep2Root, {
      activeProjectId: `${film.id}-ep-02`,
      activeBrowserProfileId: 'profile-a',
      flowProject: {
        url: 'https://flow.google.com/project/old-project-ep2',
        toolProjectId: `${film.id}-ep-02`,
        profileId: 'profile-a',
        name: 'Old Ep2'
      },
      productionPipeline: { id: 'pipe-ep2', projectId: `${film.id}-ep-02`, status: 'paused', stage: 'videos', done: ['script'] },
      flowBatch: {
        id: 'batch-ep2',
        projectId: `${film.id}-ep-02`,
        pipelineId: 'pipe-ep2',
        projectUrl: 'https://flow.google.com/project/old-project-ep2',
        profileId: 'profile-a',
        status: 'paused',
        options: { references: [{ id: 'r1', name: 'sf-char-linh.png', assetId: 'old-asset-2', projectUrl: 'https://flow.google.com/project/old-project-ep2', bindings: { 'https://flow.google.com/project/old-project-ep2': 'old-asset-2' } }] },
        jobs: [
          { id: 'ep2-j1', sceneId: 1, status: 'downloaded', file: 'scene-001.mp4', assetId: 'vid-1', projectUrl: 'https://flow.google.com/project/old-project-ep2', profileId: 'profile-a' },
          { id: 'ep2-j2', sceneId: 2, status: 'needs_review', assetId: 'vid-2', submittedAt: '2026-01-01T00:00:00Z', projectUrl: 'https://flow.google.com/project/old-project-ep2', profileId: 'profile-a', error: 'stuck' }
        ]
      }
    });

    // Same profile -> no mismatch
    const snapA = runner.snapshot(film.id);
    assert.equal(snapA.activeProfile.id, 'profile-a');
    assert.equal(snapA.film.episodes[0].flowProfileMismatch, false);
    assert.equal(snapA.film.episodes[0].flowProject.url, 'https://flow.google.com/project/old-project-ep1');
    assert.equal(snapA.film.episodes[1].downloadedScenesCount, 1);

    // Switch active profile to profile-b -> mismatch detected immediately!
    activeProfileId = 'profile-b';
    const snapB = runner.snapshot(film.id);
    assert.equal(snapB.activeProfile.id, 'profile-b');
    assert.equal(snapB.activeProfile.email, 'b@gmail.com');
    assert.equal(snapB.film.episodes[0].flowProfileMismatch, true);
    assert.equal(snapB.film.episodes[0].flowProject.profileName, 'Tài khoản A');
    assert.equal(snapB.film.episodes[1].flowProfileMismatch, true);

    // Attempting to produce ep-01 on profile-b without switching fails fast with clear Vietnamese message (before calling connect)
    const filmForRun = runner.loadFilm(film.id);
    await assert.rejects(
      () => runner.runSingleEpisodePipeline(filmForRun, filmForRun.episodes[0], 'profile-b'),
      /đang gắn project Flow của profile cũ.*Chuyển sang project Flow mới/
    );

    // Switch ep-01 (0 downloaded scenes) -> full clean unlink & reset to ready on profile-b
    const afterEp1Switch = runner.switchEpisodeFlowProject({ filmId: film.id, episodeId: 'ep-01', resetDownloaded: false, startProduce: false });
    assert.equal(afterEp1Switch.film.episodes[0].flowProject, null);
    assert.equal(afterEp1Switch.film.episodes[0].flowProfileMismatch, false);
    assert.equal(afterEp1Switch.film.episodes[0].status, 'ready');
    assert.equal(afterEp1Switch.film.episodes[0].error, null);
    const ep1Ws = JSON.parse(fs.readFileSync(path.join(ep1Root, 'workspace.json'), 'utf8'));
    assert.equal(ep1Ws.activeBrowserProfileId, 'profile-b');
    assert.equal(ep1Ws.flowProject, null);
    assert.equal(ep1Ws.flowProjectCreation, null);
    assert.equal(ep1Ws.flowPrepared, null);
    assert.equal(ep1Ws.flowBatch, null);
    assert.equal(ep1Ws.productionPipeline, null);
    assert.equal(ep1Ws.flowReferences[0].assetId, undefined);
    assert.equal(ep1Ws.flowReferences[0].projectUrl, undefined);
    assert.equal(ep1Ws.flowReferences[0].bindings, undefined);

    // Switch ep-02 preserving downloaded scene 1, resetting scene 2 to queued without old projectUrl/profileId
    const afterEp2Switch = runner.switchEpisodeFlowProject({ filmId: film.id, episodeId: 'ep-02', resetDownloaded: false, startProduce: false });
    assert.equal(afterEp2Switch.film.episodes[1].flowProject, null);
    assert.equal(afterEp2Switch.film.episodes[1].flowProfileMismatch, false);
    assert.equal(afterEp2Switch.film.episodes[1].scenesProgress[0].status, 'downloaded');
    assert.equal(afterEp2Switch.film.episodes[1].scenesProgress[1].status, 'queued');
    const ep2Ws = JSON.parse(fs.readFileSync(path.join(ep2Root, 'workspace.json'), 'utf8'));
    assert.equal(ep2Ws.activeBrowserProfileId, 'profile-b');
    assert.equal(ep2Ws.flowProject, null);
    assert.equal(ep2Ws.flowBatch.projectUrl, null);
    assert.equal(ep2Ws.flowBatch.profileId, 'profile-b');
    assert.equal(ep2Ws.flowBatch.options.references[0].assetId, undefined);
    assert.equal(ep2Ws.flowBatch.options.references[0].bindings, undefined);
    assert.equal(ep2Ws.flowBatch.jobs[0].status, 'downloaded');
    assert.equal(ep2Ws.flowBatch.jobs[0].projectUrl, 'https://flow.google.com/project/old-project-ep2');
    assert.equal(ep2Ws.flowBatch.jobs[0].profileId, 'profile-a');
    assert.equal(ep2Ws.flowBatch.jobs[1].status, 'queued');
    assert.equal(ep2Ws.flowBatch.jobs[1].projectUrl, undefined);
    assert.equal(ep2Ws.flowBatch.jobs[1].profileId, undefined);
    assert.equal(ep2Ws.flowBatch.jobs[1].submittedAt, undefined);
    const ep2Manifest = JSON.parse(fs.readFileSync(path.join(ep2Root, 'batches', 'batch-ep2', 'manifest.json'), 'utf8'));
    assert.equal(ep2Manifest.jobs[1].status, 'queued');
    assert.equal(ep2Manifest.projectUrl, null);

    // Switch ep-02 with resetDownloaded: true clears downloaded scenes too and starts fresh
    let produceCalledWith = null;
    runner.startProduceEpisodes = args => { produceCalledWith = args; return runner.snapshot(film.id); };
    runner.switchEpisodeFlowProject({ filmId: film.id, episodeId: 'ep-02', resetDownloaded: true, startProduce: true });
    assert.deepEqual(produceCalledWith, { filmId: film.id, episodeId: 'ep-02' });
    const ep2WsReset = JSON.parse(fs.readFileSync(path.join(ep2Root, 'workspace.json'), 'utf8'));
    assert.equal(ep2WsReset.flowBatch, null);
    assert.equal(ep2WsReset.productionPipeline, null);

    // Verify UI wires shortfilmSwitchFlowProject & flowResetProject
    const sfUi = fs.readFileSync(require.resolve('../src/short-film-ui.js'), 'utf8');
    assert.match(sfUi, /shortfilmSwitchFlowProject/);
    assert.match(sfUi, /sf-switch-flow-btn/);
    assert.match(sfUi, /sf-flow-project-bar/);
    const rendererUi = fs.readFileSync(require.resolve('../src/renderer.js'), 'utf8');
    assert.match(rendererUi, /flowResetProject/);
    assert.match(rendererUi, /flow-reset-project/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
