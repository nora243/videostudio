const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const gemini = require('./gemini.cjs');
const { generateAndCleanGeminiImage } = require('./gemini-image.cjs');
const { urls } = require('./service-urls.cjs');
const { VideoLibrary } = require('./library.cjs');
const { FlowProjects, browserDriver } = require('./flow-projects.cjs');
const { projectUrl } = require('./flow.cjs');
const { FlowRunner } = require('./flow-runner.cjs');
const { UpscaleRunner } = require('./upscale-runner.cjs');
const { PostProduction } = require('./postproduction.cjs');
const { ProductionPipeline } = require('./production-pipeline.cjs');
const { pipelineSteps } = require('./pipeline-steps.cjs');
const { inspect1080 } = require('./media-quality.cjs');
const {
  EPISODE_STAGES,
  isPlushSilentStyle,
  isWartimeNostalgiaStyle,
  buildSeriesBiblePrompt,
  parseSeriesBible,
  buildCharacterImagePrompt,
  buildSettingImagePrompt,
  buildEpisodeScriptPrompt,
  buildEpisodeSpeakers,
  parseEpisodeStoryboard,
  createEmptyShortFilm
} = require('./short-film.cjs');

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(temp, file);
}

function safeFilename(value, fallback = 'tap') {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || fallback;
}

function isPolicyErrorText(text) {
  return /vi phạm.*chính sách|violat.*polic|content polic|safety polic/i.test(text || '');
}

function formatEpisodeRange(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const contiguous = sorted.every((n, i) => i === 0 || n === sorted[i - 1] + 1);
  if (contiguous && sorted.length > 1) {
    return { slug: `${sorted[0]}-${sorted[sorted.length - 1]}`, label: `Tập ${sorted[0]}–${sorted[sorted.length - 1]}` };
  }
  return { slug: sorted.join('-'), label: `Tập ${sorted.join(', ')}` };
}

class ShortFilmRunner {
  constructor({
    root,
    connect,
    getActiveProfileId,
    getProfiles = () => [],
    getFlow,
    executable,
    recordBalance,
    log = () => {},
    cleanWatermark,
    createPostProduction = opts => new PostProduction(opts),
    inspectMp4 = file => require('./mp4.cjs').inspectMp4(file, { maxBytes: Infinity })
  }) {
    Object.assign(this, {
      root,
      connect,
      getActiveProfileId,
      getProfiles,
      getFlow,
      executable,
      recordBalance,
      log,
      cleanWatermark,
      createPostProduction,
      inspectMp4
    });
    this.baseDir = path.join(root, 'short-films');
    this.indexFile = path.join(this.baseDir, 'index.json');
    fs.mkdirSync(this.baseDir, { recursive: true });
    this.busy = false;
    this.pauseRequested = false;
    this.activeTask = null;
    this.activeEpisodeContext = null;
    this.episodeWsCache = new Map();
    this.index = this.loadIndex();
    this.recoverInterruptedStates();
  }

  resolveProfileInfo(profileId) {
    const id = profileId || 'default';
    let list = [];
    try { list = this.getProfiles?.() || []; } catch {}
    const found = Array.isArray(list) ? list.find(p => p.id === id) : null;
    if (found) {
      return {
        id: found.id,
        name: found.name || found.email || found.id,
        email: found.email || ''
      };
    }
    return {
      id,
      name: id === 'default' ? 'Tài khoản mặc định' : id,
      email: ''
    };
  }

  readEpisodeWorkspaceCached(stateFile) {
    if (!fs.existsSync(stateFile)) return null;
    try {
      const stat = fs.statSync(stateFile);
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      const cached = this.episodeWsCache.get(stateFile);
      if (cached && cached.stamp === stamp) return cached.data;
      const data = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      this.episodeWsCache.set(stateFile, { stamp, data });
      return data;
    } catch {
      return null;
    }
  }

  loadIndex() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.indexFile, 'utf8'));
      if (parsed && Array.isArray(parsed.films)) return parsed;
    } catch {}
    return { version: 1, activeId: null, films: [] };
  }

  saveIndex() {
    atomicWrite(this.indexFile, this.index);
  }

  filmDir(filmId) {
    if (!/^[a-zA-Z0-9-]+$/.test(String(filmId || ''))) throw new Error('Mã phim ngắn không hợp lệ.');
    return path.join(this.baseDir, filmId);
  }

  filmFile(filmId) {
    return path.join(this.filmDir(filmId), 'film.json');
  }

  loadFilm(filmId) {
    const file = this.filmFile(filmId);
    if (!fs.existsSync(file)) throw new Error('Không tìm thấy dự án phim ngắn này.');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  saveFilm(film) {
    film.updatedAt = new Date().toISOString();
    if (Array.isArray(film.events) && film.events.length > 300) {
      film.events = film.events.slice(-300);
    }
    atomicWrite(this.filmFile(film.id), film);
    const summary = {
      id: film.id,
      title: film.title || 'Phim ngắn 9:16',
      genre: film.genre || '',
      status: film.status || 'draft',
      episodesCount: film.episodes?.length || 0,
      completedEpisodes: (film.episodes || []).filter(e => e.status === 'completed').length,
      createdAt: film.createdAt,
      updatedAt: film.updatedAt
    };
    const idx = this.index.films.findIndex(f => f.id === film.id);
    if (idx >= 0) this.index.films[idx] = summary;
    else this.index.films.unshift(summary);
    this.index.activeId = film.id;
    this.saveIndex();
  }

  recoverInterruptedStates() {
    for (const meta of this.index.films) {
      try {
        const film = this.loadFilm(meta.id);
        let changed = false;
        if (film.status === 'running') {
          film.status = 'paused';
          film.error = 'Ứng dụng vừa khởi động lại. Bấm Tiếp tục hoặc Thử lại bước đang dở.';
          changed = true;
        }
        for (const list of [film.characters || [], film.settings || []]) {
          for (const item of list) {
            if (item.asset?.status === 'generating') {
              item.asset.status = 'failed';
              item.asset.error = 'Bị gián đoạn khi đóng ứng dụng. Bấm Tạo lại.';
              changed = true;
            }
          }
        }
        for (const ep of film.episodes || []) {
          if (ep.status === 'running') {
            ep.status = 'paused';
            ep.error = 'Bị gián đoạn khi đóng ứng dụng. Bấm Tiếp tục / Thử lại.';
            changed = true;
          }
        }
        if (changed) this.saveFilm(film);
      } catch {}
    }
  }

  addEvent(film, level, stage, message, extra = {}) {
    film.events ||= [];
    film.events.push({
      id: randomUUID(),
      time: new Date().toISOString(),
      level,
      stage,
      message,
      ...extra
    });
    this.saveFilm(film);
    this.log(level, message, { action: 'short-film', filmId: film.id, stage, ...extra });
  }

  snapshot(filmId = this.index.activeId) {
    let activeFilm = null;
    const targetId = filmId || this.index.activeId || this.index.films[0]?.id || null;
    if (targetId) {
      try {
        activeFilm = this.hydrateFilmProgress(this.loadFilm(targetId));
        this.index.activeId = targetId;
      } catch {
        activeFilm = null;
      }
    }
    return {
      busy: this.busy,
      pauseRequested: this.pauseRequested,
      activeTask: this.activeTask,
      activeProfile: this.resolveProfileInfo(this.getActiveProfileId?.()),
      activeId: activeFilm?.id || null,
      films: this.index.films,
      film: activeFilm
    };
  }

  saveEpisodeWorkspace(epRoot, epState) {
    const stateFile = path.join(epRoot, 'workspace.json');
    atomicWrite(stateFile, epState);
    this.episodeWsCache.delete(stateFile);
    if (epState.flowBatch?.id) {
      atomicWrite(path.join(epRoot, 'batches', epState.flowBatch.id, 'manifest.json'), epState.flowBatch);
    }
    new VideoLibrary(epRoot).saveWorkspace(epState);
  }

  hydrateFilmProgress(film) {
    if (!film || !Array.isArray(film.episodes)) return film;
    const activeProfileId = this.getActiveProfileId?.() || 'default';
    for (const ep of film.episodes) {
      const stateFile = path.join(this.filmDir(film.id), 'episodes', ep.id, 'workspace.json');
      const epState = this.readEpisodeWorkspaceCached(stateFile);
      if (epState) {
        const jobs = epState?.flowBatch?.jobs;
        if (Array.isArray(ep.scenesProgress) && ep.scenesProgress.length && Array.isArray(jobs)) {
          for (const prog of ep.scenesProgress) {
            if (!['downloaded', 'queued'].includes(prog.status) && prog.lastFlowError === undefined) {
              const job = jobs.find(j => j.sceneId === prog.sceneId);
              if (!job) continue;
              prog.lastFlowError = job.lastFlowError || null;
              prog.policyBlocked = Boolean(job.policyBlocked || isPolicyErrorText(job.lastFlowError));
            }
          }
        }
        if (epState.flowProject?.url) {
          const ownerId = epState.flowProject.profileId || epState.flowBatch?.profileId || epState.activeBrowserProfileId || 'default';
          const ownerInfo = this.resolveProfileInfo(ownerId);
          ep.flowProject = {
            url: epState.flowProject.url,
            name: epState.flowProject.name || '',
            profileId: ownerId,
            profileName: ownerInfo.name,
            profileEmail: ownerInfo.email,
            boundAt: epState.flowProject.boundAt || null
          };
        } else if (epState.flowProjectCreation?.status === 'submitting') {
          const ownerId = epState.activeBrowserProfileId || 'default';
          const ownerInfo = this.resolveProfileInfo(ownerId);
          ep.flowProject = {
            url: epState.flowProjectCreation.url || '',
            name: epState.flowProjectCreation.name || '',
            profileId: ownerId,
            profileName: ownerInfo.name,
            profileEmail: ownerInfo.email,
            pendingCreation: true
          };
        } else {
          ep.flowProject = null;
        }
        ep.downloadedScenesCount = Array.isArray(jobs)
          ? jobs.filter(j => j.status === 'downloaded').length
          : (ep.scenesProgress || []).filter(p => p.status === 'downloaded').length;
        ep.has720OnlyDownloaded = Array.isArray(jobs)
          ? jobs.some(j => j.status === 'downloaded' && !j.renditions?.['1080p'])
          : false;
      } else {
        ep.flowProject = ep.flowProject || null;
        ep.downloadedScenesCount = (ep.scenesProgress || []).filter(p => p.status === 'downloaded').length;
        ep.has720OnlyDownloaded = false;
      }
      const needsFlow = !(Array.isArray(ep.done) && ep.done.includes('videos') && ep.done.includes('upscale'));
      ep.flowProfileMismatch = Boolean(
        ep.status !== 'completed' &&
        needsFlow &&
        ep.flowProject &&
        (ep.flowProject.profileId || 'default') !== activeProfileId
      );
    }
    return film;
  }

  createFilm(config = {}) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn. Hãy tạm dừng trước khi tạo phim mới.');
    const film = createEmptyShortFilm(config);
    this.saveFilm(film);
    return this.snapshot(film.id);
  }

  selectFilm(filmId) {
    const film = this.loadFilm(filmId);
    this.index.activeId = film.id;
    this.saveIndex();
    return this.snapshot(film.id);
  }

  updateAssetPrompt({ filmId, kind, id, imagePromptEn }) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn.');
    const film = this.loadFilm(filmId);
    const list = kind === 'character' ? film.characters : film.settings;
    const item = list.find(x => x.id === id);
    if (!item) throw new Error('Không tìm thấy nhân vật hoặc bối cảnh.');
    item.imagePromptEn = String(imagePromptEn || '').trim().slice(0, 3000);
    this.saveFilm(film);
    return this.snapshot(film.id);
  }

  setLocalAsset({ filmId, kind, id, sourcePath }) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn.');
    const film = this.loadFilm(filmId);
    const list = kind === 'character' ? film.characters : film.settings;
    const item = list.find(x => x.id === id);
    if (!item) throw new Error('Không tìm thấy nhân vật hoặc bối cảnh.');
    const ext = path.extname(sourcePath).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) throw new Error('Chỉ hỗ trợ ảnh PNG/JPG/WebP.');
    const target = path.join(this.filmDir(film.id), 'assets', `${kind}-${item.id}${ext}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(sourcePath, target);
    item.asset = {
      status: 'ready',
      file: target,
      watermarkRemoved: false,
      source: 'local',
      updatedAt: new Date().toISOString(),
      error: null
    };
    this.addEvent(film, 'info', 'assets.local', `Đã gắn ảnh từ máy cho ${item.name}`);
    return this.snapshot(film.id);
  }

  pause() {
    if (!this.busy) return this.snapshot();
    this.pauseRequested = true;
    const ctx = this.activeEpisodeContext;
    if (ctx) {
      try { ctx.pipeline?.pause(); } catch {}
      try { ctx.runner?.pause(); } catch {}
      try { ctx.upscaler?.pause(); } catch {}
      try { void ctx.postproduction?.cancel(); } catch {}
    }
    return this.snapshot();
  }

  async runTask(taskInfo, fn) {
    if (this.busy) throw new Error('Hệ thống phim ngắn đang chạy một tác vụ khác. Hãy chờ hoặc bấm Tạm dừng.');
    this.busy = true;
    this.pauseRequested = false;
    this.activeTask = { ...taskInfo, startedAt: new Date().toISOString() };
    this.currentCompletion = (async () => {
      try {
        await fn();
      } finally {
        this.busy = false;
        this.pauseRequested = false;
        this.activeTask = null;
        this.activeEpisodeContext = null;
      }
    })();
    return this.snapshot(taskInfo.filmId);
  }

  async openFreshGeminiPage(profileId) {
    const browser = await this.connect(profileId);
    const context = browser.contexts()[0];
    if (!context) throw new Error('Trình duyệt của profile chưa sẵn sàng.');
    const page = await context.newPage();
    await page.goto(urls.gemini, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.bringToFront().catch(() => {});
    return page;
  }

  async askGeminiText(profileId, prompt, marker, onProgress = () => {}) {
    const page = await this.openFreshGeminiPage(profileId);
    try {
      const job = { marker, conversationUrl: page.url(), baseline: { count: 0, key: '' } };
      await gemini.sendGemini(page, prompt, baseline => {
        job.baseline = baseline;
        job.conversationUrl = page.url();
      });
      return await gemini.collectGemini(page, job, onProgress, 240000);
    } finally {
      await page.close().catch(() => {});
    }
  }

  startGenerateBible({ filmId, config = {} }) {
    let film;
    if (filmId) {
      film = this.loadFilm(filmId);
      film.config = { ...film.config, ...config, ratio: '9:16', resolution: '720p' };
    } else {
      film = createEmptyShortFilm(config);
    }
    film.status = 'running';
    film.stage = 'bible';
    film.error = null;
    this.saveFilm(film);

    return this.runTask({ type: 'bible', filmId: film.id, label: 'Tổng hợp chủ đề hot & viết kịch bản phim' }, async () => {
      const profileId = this.getActiveProfileId();
      try {
        this.addEvent(film, 'info', 'bible.start', 'Đang yêu cầu Gemini phân tích chủ đề hot và viết kịch bản phim ngắn 9:16…');
        const marker = 'SHORT_FILM_BIBLE_' + randomUUID();
        const prompt = buildSeriesBiblePrompt(film.config, marker);
        const raw = await this.askGeminiText(profileId, prompt, marker);
        if (this.pauseRequested) throw new Error('Đã tạm dừng theo yêu cầu.');
        const bible = parseSeriesBible(raw, film.config);
        Object.assign(film, bible, {
          status: 'ready',
          stage: 'assets',
          error: null,
          bibleRaw: raw
        });
        this.addEvent(
          film,
          'info',
          'bible.done',
          `Đã lên kịch bản "${film.title}": ${film.episodes.length} tập (>1 phút/tập), ${film.characters.length} nhân vật, ${film.settings.length} bối cảnh.`
        );
      } catch (error) {
        film.status = 'error';
        film.stage = 'bible';
        film.error = error.message;
        this.addEvent(film, 'error', 'bible.error', error.message);
      }
    });
  }

  getBiblePrompt({ filmId = null, config = {} } = {}) {
    const mergedConfig = filmId
      ? { ...this.loadFilm(filmId).config, ...config, ratio: '9:16', resolution: '720p' }
      : createEmptyShortFilm(config).config;
    return { prompt: buildSeriesBiblePrompt(mergedConfig) };
  }

  importBible({ filmId = null, config = {}, raw = '' } = {}) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn.');
    const film = filmId ? this.loadFilm(filmId) : createEmptyShortFilm(config);
    const mergedConfig = filmId
      ? { ...film.config, ...config, ratio: '9:16', resolution: '720p' }
      : film.config;

    const bible = parseSeriesBible(raw, mergedConfig);
    film.config = { ...mergedConfig, style: bible.style || mergedConfig.style };
    Object.assign(film, bible, {
      status: 'ready',
      stage: 'assets',
      error: null,
      bibleRaw: String(raw || '').trim()
    });

    this.addEvent(
      film,
      'info',
      'bible.import',
      `Đã nhập thủ công kịch bản tổng thể JSON "${film.title}": ${film.episodes.length} tập, ${film.characters.length} nhân vật, ${film.settings.length} bối cảnh.`
    );
    return this.snapshot(film.id);
  }

  startGenerateAssets({ filmId, only = null }) {
    const film = this.loadFilm(filmId);
    if (!film.characters.length && !film.settings.length) {
      throw new Error('Chưa có danh sách nhân vật và bối cảnh. Hãy lên kịch bản phim trước.');
    }
    film.status = 'running';
    film.stage = 'assets';
    film.error = null;
    this.saveFilm(film);

    return this.runTask({ type: 'assets', filmId: film.id, label: 'Tạo ảnh nhân vật & bối cảnh trên Gemini' }, async () => {
      const profileId = this.getActiveProfileId();
      const queue = [];
      if (only && only.kind && only.id) {
        queue.push({ kind: only.kind, id: only.id });
      } else {
        for (const c of film.characters) if (c.asset?.status !== 'ready') queue.push({ kind: 'character', id: c.id });
        for (const s of film.settings) if (s.asset?.status !== 'ready') queue.push({ kind: 'setting', id: s.id });
      }
      if (!queue.length) {
        film.status = 'ready';
        this.addEvent(film, 'info', 'assets.done', 'Tất cả ảnh nhân vật và bối cảnh đã sẵn sàng.');
        return;
      }

      let page = null;
      let failedCount = 0;
      try {
        page = await this.openFreshGeminiPage(profileId);
        for (const [idx, itemRef] of queue.entries()) {
          if (this.pauseRequested) break;
          const list = itemRef.kind === 'character' ? film.characters : film.settings;
          const item = list.find(x => x.id === itemRef.id);
          if (!item) continue;

          item.asset = { ...(item.asset || {}), status: 'generating', error: null };
          this.activeTask.detail = `${idx + 1}/${queue.length} · ${item.name}`;
          this.addEvent(film, 'info', 'assets.item', `Đang tạo ảnh ${itemRef.kind === 'character' ? 'nhân vật' : 'bối cảnh'} (${idx + 1}/${queue.length}): ${item.name}`);

          const targetPath = path.join(this.filmDir(film.id), 'assets', `${itemRef.kind}-${item.id}.png`);
          const prompt = itemRef.kind === 'character'
            ? buildCharacterImagePrompt(item, film)
            : buildSettingImagePrompt(item, film);

          try {
            const result = await generateAndCleanGeminiImage(page, {
              prompt,
              targetPath,
              shouldStop: () => this.pauseRequested,
              cleanWatermark: this.cleanWatermark,
              report: (stage, message) => this.addEvent(film, 'info', stage, `${item.name}: ${message}`)
            });
            item.asset = {
              status: 'ready',
              file: result.file,
              width: result.width,
              height: result.height,
              watermarkRemoved: result.watermarkRemoved,
              watermarkReason: result.watermarkReason,
              downloadMethod: result.downloadMethod,
              updatedAt: new Date().toISOString(),
              error: null
            };
            this.addEvent(
              film,
              'info',
              'assets.ready',
              `Đã tạo xong ảnh ${item.name} (${result.width}×${result.height}${result.watermarkRemoved ? ' · đã xóa watermark' : ''}).`
            );
          } catch (error) {
            failedCount++;
            item.asset = {
              ...(item.asset || {}),
              status: 'failed',
              error: error.message,
              updatedAt: new Date().toISOString()
            };
            this.addEvent(film, 'error', 'assets.error', `Lỗi tạo ảnh ${item.name}: ${error.message}`);
            if (this.pauseRequested) break;
          }
        }
        film.status = this.pauseRequested ? 'paused' : (failedCount ? 'error' : 'ready');
        film.error = failedCount ? `Có ${failedCount} ảnh tạo lỗi. Bạn có thể bấm Tạo lại trên từng thẻ bị lỗi.` : null;
        this.saveFilm(film);
      } catch (error) {
        film.status = 'error';
        film.error = error.message;
        this.addEvent(film, 'error', 'assets.fatal', error.message);
      } finally {
        await page?.close().catch(() => {});
      }
    });
  }

  async runEpisodeScriptStep(film, episode, profileId) {
    episode.stage = 'script';
    episode.detail = 'Đang viết kịch bản phân cảnh chi tiết (>1 phút)…';
    episode.error = null;
    this.saveFilm(film);

    const prev = film.episodes.filter(e => e.episodeNumber < episode.episodeNumber);
    const marker = `SHORT_FILM_EP_${episode.episodeNumber}_${randomUUID()}`;
    const prompt = buildEpisodeScriptPrompt(film, episode, prev, marker);
    this.addEvent(film, 'info', 'episode.script.start', `Bắt đầu viết kịch bản chi tiết cho Tập ${episode.episodeNumber}: ${episode.title}`, { episodeId: episode.id });

    const raw = await this.askGeminiText(profileId, prompt, marker);
    if (this.pauseRequested) throw new Error('Đã tạm dừng theo yêu cầu.');
    const board = parseEpisodeStoryboard(raw, film, episode);
    episode.storyboard = board;
    episode.scriptRaw = raw;
    if (!episode.done.includes('script')) episode.done.push('script');
    episode.detail = `${board.scenes.length} cảnh · ${board.totalDurationSeconds} giây`;
    this.addEvent(film, 'info', 'episode.script.done', `Đã hoàn tất kịch bản Tập ${episode.episodeNumber}: ${board.scenes.length} cảnh (${board.totalDurationSeconds} giây).`, { episodeId: episode.id });
  }

  startGenerateScripts({ filmId, episodeId = null }) {
    const film = this.loadFilm(filmId);
    const targets = episodeId
      ? film.episodes.filter(e => e.id === episodeId)
      : film.episodes.filter(e => !e.done.includes('script'));
    if (!targets.length) throw new Error('Tất cả tập đã có kịch bản chi tiết.');

    film.status = 'running';
    film.stage = 'episodes';
    film.error = null;
    this.saveFilm(film);

    return this.runTask({ type: 'scripts', filmId: film.id, episodeId, label: episodeId ? `Viết kịch bản ${episodeId}` : 'Viết kịch bản chi tiết các tập' }, async () => {
      const profileId = this.getActiveProfileId();
      let failed = 0;
      for (const ep of targets) {
        if (this.pauseRequested) break;
        ep.status = 'running';
        this.saveFilm(film);
        try {
          await this.runEpisodeScriptStep(film, ep, profileId);
          ep.status = ep.done.length === EPISODE_STAGES.length ? 'completed' : 'ready';
          this.saveFilm(film);
        } catch (error) {
          failed++;
          ep.status = 'error';
          ep.error = error.message;
          this.addEvent(film, 'error', 'episode.script.error', `Tập ${ep.episodeNumber}: ${error.message}`, { episodeId: ep.id });
          if (episodeId || this.pauseRequested) break;
        }
      }
      film.status = this.pauseRequested ? 'paused' : (failed ? 'error' : 'ready');
      film.error = failed ? `Có ${failed} tập lỗi khi viết kịch bản.` : null;
      this.saveFilm(film);
    });
  }

  getEpisodeScriptPrompt({ filmId, episodeId }) {
    const film = this.loadFilm(filmId);
    const ep = (film.episodes || []).find(e => e.id === episodeId);
    if (!ep) throw new Error('Không tìm thấy tập phim.');
    const prev = (film.episodes || []).filter(e => e.episodeNumber < ep.episodeNumber);
    return { prompt: buildEpisodeScriptPrompt(film, ep, prev) };
  }

  importEpisodeScript({ filmId, episodeId, raw }) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn.');
    const film = this.loadFilm(filmId);
    const ep = (film.episodes || []).find(e => e.id === episodeId);
    if (!ep) throw new Error('Không tìm thấy tập phim.');

    const board = parseEpisodeStoryboard(raw, film, ep);
    ep.storyboard = board;
    ep.scriptRaw = String(raw || '').trim();
    ep.done = ['script'];
    ep.stage = 'script';
    ep.status = 'ready';
    ep.error = null;
    ep.detail = `${board.scenes.length} cảnh · ${board.totalDurationSeconds} giây (nhập JSON thủ công)`;
    ep.scenesProgress = [];
    ep.output = null;
    ep.spent = 0;

    const epRoot = path.join(this.filmDir(film.id), 'episodes', ep.id);
    const stateFile = path.join(epRoot, 'workspace.json');
    if (fs.existsSync(stateFile)) {
      const epState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      epState.storyboard = structuredClone(board);
      epState.productionPipeline = null;
      epState.flowBatch = null;
      epState.flowPrepared = null;
      this.saveEpisodeWorkspace(epRoot, epState);
    }

    if (film.status === 'completed' || (film.status === 'error' && !film.episodes.some(e => e.status === 'error'))) {
      film.error = null;
      film.status = 'ready';
    }
    this.addEvent(
      film,
      'info',
      'episode.script.import',
      `Đã nhập thủ công kịch bản JSON cho Tập ${ep.episodeNumber}: ${board.scenes.length} cảnh (${board.totalDurationSeconds} giây).`,
      { episodeId: ep.id }
    );
    return this.snapshot(film.id);
  }

  buildEpisodeReferences(film, episodeRoot) {
    const refDir = path.join(episodeRoot, 'references');
    fs.mkdirSync(refDir, { recursive: true });
    const plushSilent = isPlushSilentStyle(film);
    const wartimeNostalgia = !plushSilent && isWartimeNostalgiaStyle(film);
    const refs = [];
    for (const c of film.characters) {
      if (!c.asset?.file || !fs.existsSync(c.asset.file)) continue;
      const ext = path.extname(c.asset.file) || '.png';
      const name = `sf-char-${c.id}${ext}`;
      const target = path.join(refDir, name);
      fs.copyFileSync(c.asset.file, target);
      refs.push({
        id: `character-${c.id}-${name}`,
        name,
        path: target,
        role: 'character_portrait',
        managedPortrait: true,
        speakerId: c.id,
        speakerName: c.name,
        displayName: `Nhân vật ${c.name}`,
        description: plushSilent
          ? `Full-body real physical plush toy identity for ${c.id} (${c.name}).`
          : wartimeNostalgia
            ? `Character face and locked 1945-1975 wartime outfit identity for ${c.id} (${c.name}).`
            : `Facial identity for ${c.id} (${c.name}).`
      });
    }
    for (const s of film.settings) {
      if (!s.asset?.file || !fs.existsSync(s.asset.file)) continue;
      const ext = path.extname(s.asset.file) || '.png';
      const name = `sf-setting-${s.id}${ext}`;
      const target = path.join(refDir, name);
      fs.copyFileSync(s.asset.file, target);
      refs.push({
        id: `setting-${s.id}-${name}`,
        name,
        path: target,
        role: 'setting',
        managedSetting: true,
        settingId: s.id,
        displayName: `Bối cảnh ${s.name}`,
        description: `Setting layout for ${s.name}.`
      });
    }
    return refs;
  }

  async runSingleEpisodePipeline(film, episode, profileId) {
    const epRoot = path.join(this.filmDir(film.id), 'episodes', episode.id);
    fs.mkdirSync(epRoot, { recursive: true });
    const stateFile = path.join(epRoot, 'workspace.json');

    episode.status = 'running';
    episode.error = null;
    this.saveFilm(film);

    // Stage 1: Detailed script (> 1 minute) if not yet done
    if (!episode.done.includes('script') || !episode.storyboard?.scenes?.length) {
      await this.runEpisodeScriptStep(film, episode, profileId);
      if (this.pauseRequested) {
        episode.status = 'paused';
        this.saveFilm(film);
        return;
      }
    }

    const refs = this.buildEpisodeReferences(film, epRoot);
    const speakers = buildEpisodeSpeakers(film);
    const plushSilent = isPlushSilentStyle(film);
    const wartimeNostalgia = !plushSilent && isWartimeNostalgiaStyle(film);
    const epProject = {
      title: `${film.title} - Tập ${episode.episodeNumber}: ${episode.title}`,
      brief: episode.summaryVi,
      style: film.style,
      ratio: '9:16',
      scenes: episode.storyboard.scenes.length,
      sceneDuration: 'auto',
      credits: 1000,
      cost: 24,
      production: {
        channel: film.title,
        direction: 'short-film',
        instructions: film.fullStoryArc,
        character: film.characters.map(c => `${c.name}: ${c.faceIdentityEn}`).join('; '),
        lockReference: wartimeNostalgia,
        audioMode: 'native',
        narration: !plushSilent,
        dialogue: !plushSilent,
        ambience: wartimeNostalgia ? 'Tiếng làng quê thời xưa nhẹ nhàng, gió tre, ánh đèn dầu.' : 'Âm thanh môi trường tự nhiên.',
        music: wartimeNostalgia ? 'Nhạc nền hoài niệm mộc mạc dịu nhẹ, không lấn lời thoại.' : 'Nhạc nền điện ảnh nhẹ.',
        speakers
      }
    };

    let epState;
    if (fs.existsSync(stateFile)) {
      epState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      epState.project = epProject;
      epState.storyboard = structuredClone(episode.storyboard);
      epState.flowReferences = refs;
      const boundProfileId = epState.flowProject?.profileId || epState.flowBatch?.profileId || epState.activeBrowserProfileId || 'default';
      const doneStages = epState.productionPipeline?.done || [];
      const needsFlow = !(doneStages.includes('videos') && doneStages.includes('upscale'));
      if (needsFlow && (epState.flowProject?.url || epState.flowProjectCreation?.status === 'submitting') && boundProfileId !== profileId) {
        const oldInfo = this.resolveProfileInfo(boundProfileId);
        const newInfo = this.resolveProfileInfo(profileId);
        const oldLabel = oldInfo.email ? `${oldInfo.name} (${oldInfo.email})` : oldInfo.name;
        const newLabel = newInfo.email ? `${newInfo.name} (${newInfo.email})` : newInfo.name;
        const err = new Error(`Tập ${episode.episodeNumber} đang gắn project Flow của profile cũ (${oldLabel}), không thể mở bằng profile hiện tại (${newLabel}). Hãy bấm "Chuyển sang project Flow mới" để tạo project mới trên profile hiện tại.`);
        episode.status = 'error';
        episode.stage = epState.productionPipeline?.stage || 'videos';
        episode.error = err.message;
        this.addEvent(film, 'error', 'episode.flow.mismatch', `Tập ${episode.episodeNumber}: ${err.message}`, { episodeId: episode.id });
        throw err;
      }
      epState.activeBrowserProfileId = profileId;
    } else {
      epState = {
        activeProjectId: `${film.id}-${episode.id}`,
        activeBrowserProfileId: profileId,
        project: epProject,
        storyboard: structuredClone(episode.storyboard),
        flowReferences: refs,
        confirmations: {}
      };
    }

    const browser = await this.connect(profileId);
    const library = new VideoLibrary(epRoot);
    library.bootstrap(epState);
    const ownedPages = new Set();
    const persistEp = () => {
      atomicWrite(stateFile, epState);
      this.episodeWsCache.delete(stateFile);
      library.saveWorkspace(epState);
      // Mirror live progress onto the film episode record
      const pJob = epState.productionPipeline;
      if (pJob) {
        episode.stage = pJob.stage;
        episode.done = [...new Set(['script', ...pJob.done])];
        episode.detail = pJob.detail || '';
      }
      if (epState.flowProject?.url) {
        const ownerId = epState.flowProject.profileId || epState.activeBrowserProfileId || profileId;
        const ownerInfo = this.resolveProfileInfo(ownerId);
        episode.flowProject = {
          url: epState.flowProject.url,
          name: epState.flowProject.name || '',
          profileId: ownerId,
          profileName: ownerInfo.name,
          profileEmail: ownerInfo.email,
          boundAt: epState.flowProject.boundAt || null
        };
      } else {
        episode.flowProject = null;
      }
      if (epState.flowBatch) {
        episode.spent = epState.flowBatch.spent || 0;
        episode.scenesProgress = epState.flowBatch.jobs.map(j => ({
          sceneId: j.sceneId,
          status: j.status,
          upscale: j.upscale?.status || null,
          error: j.error || null,
          lastFlowError: j.lastFlowError || null,
          policyBlocked: Boolean(j.policyBlocked || isPolicyErrorText(j.lastFlowError))
        }));
      }
      this.saveFilm(film);
    };

    const driver = {
      ...browserDriver,
      home: async (...args) => { const p = await browserDriver.home(...args); ownedPages.add(p); return p; },
      openLinked: async (...args) => { const p = await browserDriver.openLinked(...args); ownedPages.add(p); return p; },
      findOwned: async (...args) => { const p = await browserDriver.findOwned(...args); if (p) ownedPages.add(p); return p; }
    };

    const flowProjects = new FlowProjects({ state: epState, persist: persistEp, connect: async () => browser, driver });
    const ensureFlow = async () => {
      epState.activeBrowserProfileId = profileId;
      const p = await flowProjects.ensure();
      epState.flowProject.profileId = profileId;
      epState.flowProfileLinks ||= {};
      epState.flowProfileLinks[profileId] = {
        flowProject: epState.flowProject,
        flowProjectCreation: epState.flowProjectCreation || null
      };
      if (epState.flowBatch && !epState.flowBatch.projectUrl) {
        epState.flowBatch.projectUrl = epState.flowProject.url;
        epState.flowBatch.profileId = profileId;
      }
      persistEp();
      return p;
    };
    const openFlowUrl = async (url, ownerProfileId) => {
      const targetProfileId = ownerProfileId || profileId;
      if (targetProfileId === profileId) {
        return flowProjects.open(url);
      }
      const ownerBrowser = await this.connect(targetProfileId);
      const p = await browserDriver.openLinked(ownerBrowser, projectUrl(url));
      ownedPages.add(p);
      return p;
    };

    const baseFlow = this.getFlow();
    const getAdapter = () => ({
      ...baseFlow,
      download1080: async (page, job, file, save, progress, timeout, options) => {
        if (job.upscale?.requestedAt && !['completed', 'failed'].includes(job.upscale.status)) {
          const temporary = file + '.part.mp4';
          if (fs.existsSync(temporary)) {
            try {
              const metadata = inspect1080(temporary, job);
              fs.renameSync(temporary, file);
              job.renditions ||= {};
              job.renditions['1080p'] = { file, metadata, downloadedAt: new Date().toISOString(), source: 'Flow upscale recovery' };
              job.upscale.status = 'completed';
              await save();
              return metadata;
            } catch {}
          }
        }
        return baseFlow.download1080(page, job, file, save, progress, Math.max(timeout || 0, 600000), {
          ...options,
          shouldStop: () => this.pauseRequested || options?.shouldStop?.()
        });
      }
    });

    const epLog = (level, message, fields = {}) => {
      this.addEvent(film, level, fields.stage || 'episode', `Tập ${episode.episodeNumber}: ${message}`, { episodeId: episode.id, ...fields });
    };

    const runner = new FlowRunner({
      state: epState,
      root: epRoot,
      persist: persistEp,
      getAdapter,
      getPage: openFlowUrl,
      getSubmissionPage: ensureFlow,
      recordBalance: amount => this.recordBalance?.(amount, profileId),
      log: epLog
    });
    const upscaler = new UpscaleRunner({
      state: epState,
      root: epRoot,
      library,
      persist: persistEp,
      getPage: openFlowUrl,
      getAdapter,
      log: epLog
    });
    const postproduction = new PostProduction({
      root: epRoot,
      library,
      executable: this.executable,
      log: (level, message) => epLog(level, message, { stage: 'postproduction' })
    });

    const steps = pipelineSteps({
      state: epState,
      root: epRoot,
      library,
      getRunner: () => runner,
      ensureFlow,
      openGemini: async () => this.openFreshGeminiPage(profileId),
      generateScript: async () => {},
      recoverScript: async () => {},
      upscaler,
      postproduction,
      persist: persistEp
    });

    // Script stage is already completed and stored in episode.storyboard.
    steps.script = async (job, save) => {
      job.sceneIds = episode.storyboard.scenes.map(s => s.id);
      job.storyboard = structuredClone(episode.storyboard);
      save();
      return { scenes: job.sceneIds.length, totalDurationSeconds: episode.storyboard.totalDurationSeconds };
    };

    const pipeline = new ProductionPipeline({
      state: epState,
      persist: persistEp,
      steps,
      log: epLog
    });
    this.activeEpisodeContext = { pipeline, runner, upscaler, postproduction };

    const options = { model: film.config?.model || 'Omni 1.2 Flash', resolution: '720p', ratio: '9:16' };
    try {
      let job = epState.productionPipeline;
      if (!job || job.status === 'cancelled') {
        job = pipeline.start({ project: epProject, options, references: refs });
      } else if (job.status !== 'completed') {
        job.input.options = options;
        job.input.references = refs;
        pipeline.resume();
      }
      if (pipeline.completion) await pipeline.completion;

      job = epState.productionPipeline;
      if (job.status !== 'completed' || !job.output?.file) {
        if (this.pauseRequested) {
          episode.status = 'paused';
          episode.detail = 'Đã tạm dừng theo yêu cầu.';
          this.saveFilm(film);
          return;
        }
        throw new Error(job.error || 'Chưa hoàn tất quy trình sản xuất tập phim.');
      }

      const outDir = path.join(this.filmDir(film.id), 'outputs');
      fs.mkdirSync(outDir, { recursive: true });
      const finalName = `Tap-${String(episode.episodeNumber).padStart(2, '0')}-${safeFilename(episode.title)}.mp4`;
      const finalFile = path.join(outDir, finalName);
      fs.copyFileSync(job.output.file, finalFile);

      episode.status = 'completed';
      episode.stage = 'merge';
      episode.done = [...EPISODE_STAGES];
      episode.error = null;
      episode.detail = `Hoàn tất ${job.output.metadata.width}×${job.output.metadata.height} · ${Math.round(job.output.metadata.duration)}s`;
      episode.output = { file: finalFile, metadata: job.output.metadata, completedAt: new Date().toISOString() };
      this.addEvent(film, 'info', 'episode.done', `Hoàn tất Tập ${episode.episodeNumber}: ${finalName} (${job.output.metadata.width}×${job.output.metadata.height})`, { episodeId: episode.id });
    } catch (error) {
      episode.status = 'error';
      episode.error = error.message;
      this.addEvent(film, 'error', 'episode.error', `Tập ${episode.episodeNumber} dừng ở bước ${episode.stage}: ${error.message}`, { episodeId: episode.id });
      throw error;
    } finally {
      this.activeEpisodeContext = null;
      await Promise.allSettled([...ownedPages].filter(p => !p.isClosed()).map(p => p.close()));
    }
  }

  updateEpisodeScene({ filmId, episodeId, sceneId, video_prompt_en, description_vi, voiceover_vi, dialogue }) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn.');
    const film = this.loadFilm(filmId);
    const ep = (film.episodes || []).find(e => e.id === episodeId);
    if (!ep) throw new Error('Không tìm thấy tập phim.');
    const numSceneId = Number(sceneId);
    const scene = (ep.storyboard?.scenes || []).find(s => s.id === numSceneId);
    if (!scene) throw new Error(`Không tìm thấy Cảnh ${numSceneId} trong kịch bản tập.`);

    if (video_prompt_en !== undefined) {
      const trimmedPrompt = String(video_prompt_en || '').trim().slice(0, 4000);
      if (!trimmedPrompt) throw new Error('Prompt video không được để trống.');
      scene.video_prompt_en = trimmedPrompt;
    }
    if (description_vi !== undefined) {
      scene.description_vi = String(description_vi || '').trim().slice(0, 2000);
    }
    if (voiceover_vi !== undefined) {
      scene.voiceover_vi = String(voiceover_vi || '').trim().slice(0, 1500);
    }
    if (Array.isArray(dialogue)) {
      scene.audio = scene.audio || { mode: 'native', dialogue: [] };
      const existing = Array.isArray(scene.audio.dialogue) ? scene.audio.dialogue : [];
      scene.audio.dialogue = dialogue
        .map((line, i) => {
          const text = String(line?.text ?? '').trim().slice(0, 1000);
          if (!text) return null;
          const speaker = String(line?.speaker || existing[i]?.speaker || '').trim();
          const next = { speaker, text };
          const delivery = line?.delivery !== undefined ? String(line.delivery || '').trim() : (existing[i]?.delivery || '');
          if (delivery) next.delivery = delivery;
          return next;
        })
        .filter(Boolean);
    }

    const epRoot = path.join(this.filmDir(film.id), 'episodes', ep.id);
    const stateFile = path.join(epRoot, 'workspace.json');
    if (fs.existsSync(stateFile)) {
      const epState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const syncBoardScene = board => {
        const list = board?.scenes;
        if (!Array.isArray(list)) return;
        const idx = list.findIndex(s => s.id === numSceneId);
        if (idx >= 0) list[idx] = structuredClone(scene);
      };
      syncBoardScene(epState.storyboard);
      syncBoardScene(epState.productionPipeline?.storyboard);
      for (const job of epState.flowBatch?.jobs || []) {
        if (job.sceneId === numSceneId) {
          job.scene = structuredClone(scene);
        }
      }
      this.saveEpisodeWorkspace(epRoot, epState);
    }

    this.addEvent(film, 'info', 'episode.scene.edit', `Tập ${ep.episodeNumber}: Đã cập nhật prompt/lời thoại Cảnh ${numSceneId}.`, { episodeId: ep.id, sceneId: numSceneId });
    return this.snapshot(film.id);
  }

  resetEpisodeScene({ filmId, episodeId, sceneId }) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn.');
    const film = this.loadFilm(filmId);
    const ep = (film.episodes || []).find(e => e.id === episodeId);
    if (!ep) throw new Error('Không tìm thấy tập phim.');
    const numSceneId = Number(sceneId);
    const scene = (ep.storyboard?.scenes || []).find(s => s.id === numSceneId);
    if (!scene) throw new Error(`Không tìm thấy Cảnh ${numSceneId} trong kịch bản tập.`);

    const epRoot = path.join(this.filmDir(film.id), 'episodes', ep.id);
    const stateFile = path.join(epRoot, 'workspace.json');
    if (fs.existsSync(stateFile)) {
      const epState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      const job = (epState.flowBatch?.jobs || []).find(j => j.sceneId === numSceneId);
      if (job) {
        if (job.status === 'downloaded') {
          throw new Error('Cảnh này đã tải video thành công; không cần đặt lại.');
        }
        job.scene = structuredClone(scene);
        job.status = 'queued';
        job.retryCount = 0;
        for (const key of [
          'submittedAt',
          'generationWaitStartedAt',
          'generatedAt',
          'assetId',
          'baseline',
          'retryPending',
          'reserved',
          'error',
          'lastFlowError',
          'policyBlocked',
          'prompt',
          'cost',
          'referenceId',
          'referenceIds',
          'frameIds',
          'voiceNames',
          'voiceMentions',
          'configuration'
        ]) {
          delete job[key];
        }
        delete epState.flowBatch.error;
        epState.flowBatch.status = 'paused';
        epState.flowBatch.pauseRequested = false;
        epState.flowPrepared = null;
        if (epState.productionPipeline) {
          delete epState.productionPipeline.error;
          delete epState.productionPipeline.errorCode;
          if (epState.productionPipeline.status === 'running') {
            epState.productionPipeline.status = 'paused';
          }
        }
        this.saveEpisodeWorkspace(epRoot, epState);
        ep.scenesProgress = epState.flowBatch.jobs.map(j => ({
          sceneId: j.sceneId,
          status: j.status,
          upscale: j.upscale?.status || null,
          error: j.error || null,
          lastFlowError: j.lastFlowError || null,
          policyBlocked: Boolean(j.policyBlocked || isPolicyErrorText(j.lastFlowError))
        }));
      }
    }

    ep.error = null;
    if (ep.status === 'error') ep.status = 'paused';
    if (film.status === 'error') {
      film.error = null;
      film.status = 'ready';
    }
    this.addEvent(film, 'info', 'episode.scene.reset', `Tập ${ep.episodeNumber}: Đã đặt lại Cảnh ${numSceneId} để tạo lại trên Flow (giữ nguyên các cảnh đã tải).`, { episodeId: ep.id, sceneId: numSceneId });
    return this.snapshot(film.id);
  }

  startRecreateScene({ filmId, episodeId, sceneId, video_prompt_en, description_vi, voiceover_vi, dialogue }) {
    if (
      video_prompt_en !== undefined ||
      description_vi !== undefined ||
      voiceover_vi !== undefined ||
      dialogue !== undefined
    ) {
      this.updateEpisodeScene({ filmId, episodeId, sceneId, video_prompt_en, description_vi, voiceover_vi, dialogue });
    }
    this.resetEpisodeScene({ filmId, episodeId, sceneId });
    return this.startProduceEpisodes({ filmId, episodeId });
  }

  switchEpisodeFlowProject({ filmId, episodeId = null, resetDownloaded = false, startProduce = false }) {
    if (this.busy) throw new Error('Đang chạy tác vụ phim ngắn. Hãy tạm dừng trước khi chuyển project Flow.');
    const film = this.loadFilm(filmId);
    const targets = episodeId
      ? film.episodes.filter(e => e.id === episodeId)
      : film.episodes.filter(e => e.status !== 'completed');
    if (!targets.length) {
      throw new Error(episodeId ? 'Không tìm thấy tập phim.' : 'Không có tập phim nào chưa hoàn tất để chuyển project Flow.');
    }

    const targetProfileId = this.getActiveProfileId?.() || 'default';
    const targetInfo = this.resolveProfileInfo(targetProfileId);
    const targetLabel = targetInfo.email ? `${targetInfo.name} (${targetInfo.email})` : targetInfo.name;
    const clearRefBindings = list => {
      for (const r of list || []) {
        delete r.assetId;
        delete r.projectUrl;
        delete r.bindings;
      }
    };
    const jobResetKeys = [
      'submittedAt',
      'generationWaitStartedAt',
      'generatedAt',
      'assetId',
      'baseline',
      'retryPending',
      'reserved',
      'error',
      'lastFlowError',
      'policyBlocked',
      'prompt',
      'cost',
      'referenceId',
      'referenceIds',
      'frameIds',
      'voiceNames',
      'voiceMentions',
      'configuration',
      'projectUrl',
      'profileId',
      'upscale'
    ];

    const switchedNumbers = [];
    for (const ep of targets) {
      const epRoot = path.join(this.filmDir(film.id), 'episodes', ep.id);
      const stateFile = path.join(epRoot, 'workspace.json');
      if (fs.existsSync(stateFile)) {
        const epState = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        const oldProfileId = epState.flowProject?.profileId || epState.flowBatch?.profileId || epState.activeBrowserProfileId || null;
        epState.flowProfileLinks ||= {};
        if (oldProfileId && oldProfileId !== targetProfileId && epState.flowProject) {
          epState.flowProfileLinks[oldProfileId] = {
            flowProject: epState.flowProject,
            flowProjectCreation: epState.flowProjectCreation || null
          };
        }
        delete epState.flowProfileLinks[targetProfileId];
        epState.activeBrowserProfileId = targetProfileId;
        epState.flowProject = null;
        epState.flowProjectCreation = null;
        epState.flowPrepared = null;
        clearRefBindings(epState.flowReferences);
        clearRefBindings(epState.productionPipeline?.input?.references);
        clearRefBindings(epState.flowBatch?.options?.references);

        const jobs = Array.isArray(epState.flowBatch?.jobs) ? epState.flowBatch.jobs : [];
        const hasDownloaded = !resetDownloaded && jobs.some(j => j.status === 'downloaded');
        if (!hasDownloaded) {
          epState.flowBatch = null;
          epState.productionPipeline = null;
          ep.done = ep.storyboard?.scenes?.length ? ['script'] : [];
          ep.stage = 'script';
          ep.status = ep.storyboard?.scenes?.length ? 'ready' : 'pending';
          ep.error = null;
          ep.scenesProgress = [];
          ep.output = null;
          ep.spent = 0;
          ep.detail = `Đã chuyển sang profile ${targetLabel} — sẽ tạo project Flow mới khi chạy`;
        } else {
          for (const job of jobs) {
            if (['downloaded', 'cancelled'].includes(job.status)) continue;
            job.status = 'queued';
            job.retryCount = 0;
            for (const key of jobResetKeys) delete job[key];
          }
          epState.flowBatch.projectUrl = null;
          epState.flowBatch.profileId = targetProfileId;
          delete epState.flowBatch.error;
          epState.flowBatch.status = 'paused';
          epState.flowBatch.pauseRequested = false;
          if (epState.productionPipeline) {
            delete epState.productionPipeline.error;
            delete epState.productionPipeline.errorCode;
            if (['running', 'failed'].includes(epState.productionPipeline.status)) {
              epState.productionPipeline.status = 'paused';
            }
            const hasPending = jobs.some(j => !['downloaded', 'cancelled'].includes(j.status));
            if (hasPending) {
              epState.productionPipeline.done = (epState.productionPipeline.done || []).filter(s => s === 'script');
              epState.productionPipeline.stage = 'videos';
            }
          }
          const keptCount = jobs.filter(j => j.status === 'downloaded').length;
          ep.scenesProgress = jobs.map(j => ({
            sceneId: j.sceneId,
            status: j.status,
            upscale: j.upscale?.status || null,
            error: j.error || null,
            lastFlowError: j.lastFlowError || null,
            policyBlocked: Boolean(j.policyBlocked || isPolicyErrorText(j.lastFlowError))
          }));
          ep.done = epState.productionPipeline?.done?.length
            ? [...new Set(['script', ...epState.productionPipeline.done])]
            : ['script'];
          ep.stage = epState.productionPipeline?.stage || 'videos';
          ep.status = 'paused';
          ep.error = null;
          ep.detail = `Đã chuyển sang profile ${targetLabel} (giữ ${keptCount} cảnh đã tải) — sẽ tạo project Flow mới cho các cảnh còn lại`;
        }
        ep.flowProject = null;
        this.saveEpisodeWorkspace(epRoot, epState);
      } else {
        ep.flowProject = null;
        if (ep.status === 'error') {
          ep.status = ep.storyboard?.scenes?.length ? 'ready' : 'pending';
          ep.error = null;
        }
        ep.detail = `Đã chọn profile ${targetLabel} — sẽ tạo project Flow mới khi chạy`;
      }
      switchedNumbers.push(ep.episodeNumber);
    }

    if (film.status === 'error' && !film.episodes.some(e => e.status === 'error')) {
      film.status = 'ready';
      film.error = null;
    }
    const scopeLabel = switchedNumbers.length === 1 ? `Tập ${switchedNumbers[0]}` : `${switchedNumbers.length} tập (${switchedNumbers.join(', ')})`;
    this.addEvent(
      film,
      'info',
      'episode.flow.switch',
      `Đã chuyển ${scopeLabel} sang project Flow mới trên profile ${targetLabel}${resetDownloaded ? ' (tạo lại toàn bộ cảnh)' : ' (giữ các cảnh đã tải)'}.`,
      episodeId ? { episodeId } : {}
    );
    if (startProduce) {
      return this.startProduceEpisodes({ filmId: film.id, episodeId });
    }
    return this.snapshot(film.id);
  }

  startProduceEpisodes({ filmId, episodeId = null }) {
    const film = this.loadFilm(filmId);
    const targets = episodeId
      ? film.episodes.filter(e => e.id === episodeId)
      : film.episodes.filter(e => e.status !== 'completed');
    if (!targets.length) throw new Error('Không có tập phim nào cần sản xuất.');

    film.status = 'running';
    film.stage = 'episodes';
    film.error = null;
    this.saveFilm(film);

    return this.runTask({
      type: 'produce',
      filmId: film.id,
      episodeId,
      label: episodeId ? `Sản xuất ${targets[0].title}` : `Sản xuất tự động ${targets.length} tập`
    }, async () => {
      const profileId = this.getActiveProfileId();
      try {
        for (const ep of targets) {
          if (this.pauseRequested) break;
          await this.runSingleEpisodePipeline(film, ep, profileId);
          if (this.pauseRequested) break;
        }
        const allDone = film.episodes.every(e => e.status === 'completed');
        film.status = this.pauseRequested ? 'paused' : (allDone ? 'completed' : 'ready');
        film.error = null;
        this.saveFilm(film);
      } catch (error) {
        film.status = this.pauseRequested ? 'paused' : 'error';
        film.error = error.message;
        this.saveFilm(film);
      }
    });
  }

  startMergeEpisodes({ filmId, episodeIds, title = '' }) {
    const film = this.loadFilm(filmId);
    if (!Array.isArray(episodeIds) || episodeIds.length < 2 || new Set(episodeIds).size !== episodeIds.length) {
      throw new Error('Hãy chọn ít nhất 2 tập phim khác nhau để ghép thành video dài.');
    }

    const picked = episodeIds.map(id => {
      const ep = (film.episodes || []).find(e => e.id === id);
      if (!ep) throw new Error(`Không tìm thấy tập ${id}.`);
      if (!ep.output?.file || !fs.existsSync(ep.output.file)) {
        throw new Error(`Tập ${ep.episodeNumber} chưa hoàn tất hoặc thiếu file video trên máy.`);
      }
      return ep;
    }).sort((a, b) => a.episodeNumber - b.episodeNumber);

    const prepared = picked.map(ep => {
      const meta = this.inspectMp4(ep.output.file);
      return { ep, meta };
    });
    const first = prepared[0].meta;
    for (const item of prepared) {
      if (item.meta.width !== first.width || item.meta.height !== first.height) {
        throw new Error(`Tập ${item.ep.episodeNumber} có kích thước ${item.meta.width}×${item.meta.height}, khác các tập khác (${first.width}×${first.height}).`);
      }
    }

    const range = formatEpisodeRange(prepared.map(p => p.ep.episodeNumber));
    const mergeTitle = String(title || '').trim().slice(0, 160) || `${range.label} · ${film.title}`;

    film.status = 'running';
    film.stage = 'merge-episodes';
    film.error = null;
    this.saveFilm(film);

    return this.runTask({
      type: 'merge-episodes',
      filmId: film.id,
      label: `Ghép ${prepared.length} tập thành video dài`,
      detail: 'Chuẩn bị ghép…'
    }, async () => {
      const mergeRoot = path.join(this.filmDir(film.id), 'compilations');
      fs.mkdirSync(mergeRoot, { recursive: true });
      const clips = prepared.map(p => ({
        sceneId: p.ep.episodeNumber,
        file: p.ep.output.file,
        version: { metadata: p.meta }
      }));

      const postproduction = this.createPostProduction({
        root: mergeRoot,
        library: null,
        executable: this.executable,
        log: (level, message) => this.addEvent(film, level, 'merge.post', message)
      });
      this.activeEpisodeContext = { postproduction };

      let progressTimer;
      try {
        this.addEvent(film, 'info', 'merge.start', `Bắt đầu ghép ${prepared.length} tập (${range.label}) thành video dài…`);
        const job = postproduction.start({ projectId: film.id, mode: 'merge' }, clips);
        progressTimer = setInterval(() => {
          if (this.activeTask) {
            this.activeTask.detail = `${Math.round((job.progress || 0) * 100)}% · ${prepared.length} tập`;
          }
        }, 500);

        await postproduction.completion;
        if (this.pauseRequested || job.status === 'cancelled') {
          film.status = 'paused';
          film.error = null;
          this.addEvent(film, 'info', 'merge.paused', 'Đã dừng ghép nhiều tập theo yêu cầu.');
          return;
        }
        if (job.status !== 'completed' || !job.outputs?.[0]?.file) {
          throw new Error(job.error || 'Ghép nhiều tập thất bại.');
        }

        const outDir = path.join(this.filmDir(film.id), 'outputs');
        fs.mkdirSync(outDir, { recursive: true });
        const finalName = `Ghep-${range.slug}-${safeFilename(mergeTitle, 'phim-dai')}-${job.id.slice(0, 6)}.mp4`;
        const finalFile = path.join(outDir, finalName);
        fs.copyFileSync(job.outputs[0].file, finalFile);

        film.compilations ||= [];
        film.compilations.unshift({
          id: job.id,
          title: mergeTitle,
          episodeIds: prepared.map(p => p.ep.id),
          episodeNumbers: prepared.map(p => p.ep.episodeNumber),
          file: finalFile,
          metadata: job.outputs[0].metadata,
          warnings: job.warnings || [],
          createdAt: new Date().toISOString()
        });
        const allDone = film.episodes.every(e => e.status === 'completed');
        film.status = allDone ? 'completed' : 'ready';
        film.error = null;
        this.addEvent(
          film,
          'info',
          'merge.done',
          `Đã ghép xong "${mergeTitle}" (${job.outputs[0].metadata.width}×${job.outputs[0].metadata.height} · ${Math.round(job.outputs[0].metadata.duration)}s): ${finalName}`
        );
      } catch (error) {
        film.status = this.pauseRequested ? 'paused' : 'error';
        film.error = error.message;
        this.addEvent(film, 'error', 'merge.error', `Lỗi ghép nhiều tập: ${error.message}`);
      } finally {
        clearInterval(progressTimer);
        this.activeEpisodeContext = null;
      }
    });
  }
}

module.exports = { ShortFilmRunner };
