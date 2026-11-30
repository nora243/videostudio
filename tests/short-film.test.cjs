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
