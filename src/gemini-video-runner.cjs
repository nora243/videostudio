const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const {
  DEFAULT_SCRIPTS_DIR,
  DEFAULT_OUTPUTS_DIR,
  parseScriptFile,
  softenGeminiVideoPrompt
} = require('./gemini-script-parser.cjs');
const { generateGeminiVideo } = require('./gemini-video.cjs');
const {
  generateGeminiVideoDesktop,
  listDesktopAccounts: defaultListDesktopAccounts,
  switchDesktopAccount: defaultSwitchDesktopAccount,
  readDesktopUsage: defaultReadDesktopUsage
} = require('./gemini-desktop-uia.cjs');
const {
  parseAccountLabel,
  parseUsageSummary,
  mergeDesktopAccounts,
  isAccountAvailable,
  getAccountStatus,
  pickNextDesktopAccount,
  earliestResetInfo
} = require('./gemini-desktop-accounts.cjs');
const { WatermarkQueue, removeVideoWatermarkFile } = require('./video-watermark.cjs');
const { inspectMp4 } = require('./mp4.cjs');

const atomic = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(file + '.tmp', file);
};

function isValidMp4(file) {
  try {
    if (!fs.existsSync(file)) return false;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size < 1024) return false;
    return inspectMp4(file, { maxBytes: Infinity });
  } catch {
    return null;
  }
}

function defaultProfileSelection(profiles) {
  if (!Array.isArray(profiles) || !profiles.length) return [];
  const preferred = profiles.find(p =>
    /hunterhearshort@gmail\.com/i.test(String(p.name || '')) ||
    /hunterhearshort@gmail\.com/i.test(String(p.email || ''))
  );
  return preferred ? [preferred.id] : [profiles[0].id];
}

class GeminiVideoRunner {
  constructor({
    root,
    connect,
    getProfiles,
    executable,
    generateVideo = generateGeminiVideo,
    generateDesktopVideo = generateGeminiVideoDesktop,
    listDesktopAccounts = defaultListDesktopAccounts,
    switchDesktopAccount = defaultSwitchDesktopAccount,
    readDesktopUsage = defaultReadDesktopUsage,
    cleanWatermark = removeVideoWatermarkFile,
    log = () => {},
    defaultScriptsDir = DEFAULT_SCRIPTS_DIR,
    defaultOutputsDir = DEFAULT_OUTPUTS_DIR,
    retryDelayMs = 2000
  }) {
    Object.assign(this, {
      root,
      connect,
      getProfiles,
      executable,
      generateVideo,
      generateDesktopVideo,
      listDesktopAccounts,
      switchDesktopAccount,
      readDesktopUsage,
      cleanWatermark,
      log,
      defaultScriptsDir,
      defaultOutputsDir,
      retryDelayMs
    });

    this.stateFile = path.join(root, 'gemini-video-state.json');
    this.eventsFile = path.join(root, 'gemini-video-events.jsonl');
    this.watermarkQueue = new WatermarkQueue();
    this.busy = false;
    this.pauseRequested = false;
    this.status = 'idle';
    this.profileStates = {};
    this.desktopAccounts = [];
    this.events = [];
    this.tasks = [];
    this.config = {
      scriptsDir: defaultScriptsDir,
      outputsDir: defaultOutputsDir,
      selectedProfileIds: null,
      executionMode: 'browser',
      desktopUseVideoTool: false,
      desktopTaskMode: false,
      desktopAutoRotateAccounts: true,
      removeWatermark: true,
      skipExisting: true,
      useVideoTool: true,
      maxRetries: 1,
      timeoutMinutes: 12
    };
    this._saveTimer = null;
    this.load();
  }

  load() {
    try {
      if (!fs.existsSync(this.stateFile)) return;
      const saved = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      let changed = false;
      if (saved.config && typeof saved.config === 'object') {
        this.config = { ...this.config, ...saved.config };
        if (!saved.config.timeoutCustomized && saved.config.timeoutMinutes === 6) {
          this.config.timeoutMinutes = 12;
          changed = true;
        }
      }
      if (Array.isArray(saved.tasks)) {
        this.tasks = saved.tasks;
      }
      if (Array.isArray(saved.desktopAccounts)) {
        this.desktopAccounts = saved.desktopAccounts;
      }
      if (Array.isArray(saved.events)) {
        this.events = saved.events.slice(-400);
      }
      for (const task of this.tasks) {
        if (task.status === 'running' || task.status === 'retrying') {
          task.status = 'interrupted';
          task.stage = 'interrupted';
          task.error = 'Ứng dụng đã dừng khi đang xử lý cảnh này. Bấm Tiếp tục hoặc Thử lại để chạy lại.';
          changed = true;
        }
      }
      if (changed) {
        this.status = 'paused';
        this.save();
      }
    } catch {}
  }

  save() {
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    atomic(this.stateFile, {
      config: this.config,
      tasks: this.tasks,
      desktopAccounts: this.desktopAccounts,
      events: this.events.slice(-400),
      updatedAt: new Date().toISOString()
    });
  }

  scheduleSave() {
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      try { this.save(); } catch {}
    }, 400);
    this._saveTimer.unref?.();
  }

  event(level, message, fields = {}) {
    const entry = {
      time: new Date().toISOString(),
      level,
      message,
      ...fields
    };
    try {
      fs.mkdirSync(path.dirname(this.eventsFile), { recursive: true });
      fs.appendFileSync(this.eventsFile, JSON.stringify(entry) + '\n');
    } catch {}
    this.events.push(entry);
    if (this.events.length > 400) this.events = this.events.slice(-400);
    this.log(level, message, fields);
    if (level === 'error') this.save();
    else this.scheduleSave();
  }

  effectiveProfileIds() {
    const profiles = this.getProfiles ? this.getProfiles() : [];
    const availableIds = new Set(profiles.map(p => p.id));
    if (Array.isArray(this.config.selectedProfileIds)) {
      return this.config.selectedProfileIds.filter(id => availableIds.has(id));
    }
    return defaultProfileSelection(profiles);
  }

  snapshot() {
    const counts = { total: this.tasks.length, queued: 0, running: 0, completed: 0, failed: 0, interrupted: 0, skipped: 0 };
    for (const t of this.tasks) {
      if (t.status === 'queued') counts.queued++;
      else if (t.status === 'running' || t.status === 'retrying') counts.running++;
      else if (t.status === 'completed') counts.completed++;
      else if (t.status === 'failed') counts.failed++;
      else if (t.status === 'interrupted') counts.interrupted++;
      else if (t.status === 'skipped') counts.skipped++;
    }
    return {
      busy: this.busy,
      status: this.status,
      pauseRequested: this.pauseRequested,
      config: {
        ...this.config,
        selectedProfileIds: this.effectiveProfileIds()
      },
      tasks: this.tasks,
      desktopAccounts: (this.desktopAccounts || []).map(acc => ({
        ...acc,
        available: isAccountAvailable(acc),
        status: getAccountStatus(acc)
      })),
      profileStates: this.profileStates,
      events: this.events.slice(-250),
      metrics: counts
    };
  }

  updateConfig(patch = {}) {
    if (patch.outputsDir !== undefined && this.busy && patch.outputsDir !== this.config.outputsDir) {
      throw new Error('Không thể đổi thư mục lưu kết quả khi hàng đợi đang chạy.');
    }
    if (typeof patch.scriptsDir === 'string' && patch.scriptsDir.trim()) {
      this.config.scriptsDir = path.resolve(patch.scriptsDir.trim());
    }
    if (typeof patch.outputsDir === 'string' && patch.outputsDir.trim()) {
      this.config.outputsDir = path.resolve(patch.outputsDir.trim());
    }
    if (Array.isArray(patch.selectedProfileIds)) {
      const validIds = new Set((this.getProfiles ? this.getProfiles() : []).map(p => p.id));
      this.config.selectedProfileIds = [...new Set(patch.selectedProfileIds.filter(id => validIds.has(id)))];
    }
    if (patch.executionMode !== undefined) {
      if (this.busy && patch.executionMode !== this.config.executionMode) {
        throw new Error('Không thể đổi chế độ chạy khi hàng đợi đang chạy.');
      }
      if (!['browser', 'desktop'].includes(patch.executionMode)) {
        throw new Error('Chế độ chạy không hợp lệ.');
      }
      this.config.executionMode = patch.executionMode;
    }
    if (patch.desktopTaskMode !== undefined) {
      const next = Boolean(patch.desktopTaskMode);
      if (this.busy && next !== Boolean(this.config.desktopTaskMode)) {
        throw new Error('Không thể đổi chế độ Nhiệm vụ khi hàng đợi đang chạy.');
      }
      this.config.desktopTaskMode = next;
    }
    for (const key of ['removeWatermark', 'skipExisting', 'useVideoTool', 'desktopUseVideoTool', 'desktopAutoRotateAccounts']) {
      if (patch[key] !== undefined) this.config[key] = Boolean(patch[key]);
    }
    if (patch.maxRetries !== undefined) {
      const n = Number(patch.maxRetries);
      if (Number.isInteger(n) && n >= 0 && n <= 3) this.config.maxRetries = n;
    }
    if (patch.timeoutMinutes !== undefined) {
      const n = Number(patch.timeoutMinutes);
      if (Number.isFinite(n) && n >= 1 && n <= 30) {
        this.config.timeoutMinutes = n;
        this.config.timeoutCustomized = true;
      }
    }
    this.save();
    return this.snapshot();
  }

  enqueue({ scriptPaths = [], scenes = [] } = {}) {
    const requested = [];
    const parsedCache = new Map();

    const loadScript = scriptPath => {
      const resolved = path.resolve(scriptPath);
      if (!parsedCache.has(resolved)) {
        parsedCache.set(resolved, parseScriptFile(resolved, this.config.outputsDir));
      }
      return parsedCache.get(resolved);
    };

    for (const scriptPath of scriptPaths || []) {
      const parsed = loadScript(scriptPath);
      for (const scene of parsed.scenes) {
        requested.push({ parsed, scene });
      }
    }
    for (const ref of scenes || []) {
      if (!ref?.scriptPath || !ref?.sceneId) continue;
      const parsed = loadScript(ref.scriptPath);
      const scene = parsed.scenes.find(s => s.id === ref.sceneId);
      if (scene) requested.push({ parsed, scene });
    }

    if (!requested.length) {
      throw new Error('Chưa chọn file kịch bản hoặc phân cảnh nào để thêm vào hàng đợi.');
    }

    let added = 0;
    let skippedDup = 0;
    const seenBatch = new Set();

    for (const { parsed, scene } of requested) {
      const key = `${parsed.filePath}::${scene.id}`;
      if (seenBatch.has(key)) continue;
      seenBatch.add(key);

      const existingIdx = this.tasks.findIndex(t => t.key === key);
      if (existingIdx >= 0) {
        const existing = this.tasks[existingIdx];
        if (['queued', 'running', 'retrying', 'interrupted'].includes(existing.status)) {
          skippedDup++;
          continue;
        }
        this.tasks.splice(existingIdx, 1);
      }

      this.tasks.push({
        id: randomUUID(),
        key,
        scriptPath: parsed.filePath,
        scriptFileName: parsed.fileName,
        scriptStem: parsed.scriptStem,
        scriptTitle: parsed.title,
        aspectRatio: parsed.aspectRatio || '9:16',
        sceneId: scene.id,
        sceneTitle: scene.title,
        duration: scene.duration,
        prompt: scene.prompt,
        outputDir: parsed.outputDir,
        outputFile: scene.outputFile,
        status: 'queued',
        stage: 'queued',
        progress: 0,
        attempt: 0,
        profileId: null,
        profileName: null,
        conversationUrl: null,
        error: null,
        errorCode: null,
        watermarkReport: null,
        skippedExisting: false,
        metadata: null,
        createdAt: new Date().toISOString(),
        startedAt: null,
        finishedAt: null
      });
      added++;
    }

    this.event('info', `Đã thêm ${added} phân cảnh vào hàng đợi${skippedDup ? ` (bỏ qua ${skippedDup} cảnh đang chờ/chạy)` : ''}.`);
    this.save();
    return { ...this.snapshot(), added, skippedDup };
  }

  start(overrideProfileIds) {
    if (this.busy) {
      throw new Error('Hàng đợi Gemini Video đang chạy.');
    }
    if (Array.isArray(overrideProfileIds) && this.config.executionMode !== 'desktop') {
      this.updateConfig({ selectedProfileIds: overrideProfileIds });
    }
    const isDesktop = this.config.executionMode === 'desktop';
    let selectedProfiles;
    if (isDesktop) {
      selectedProfiles = [{ id: '__desktop__', name: 'App Gemini Desktop', isDesktop: true }];
    } else {
      const selectedIds = this.effectiveProfileIds();
      const allProfiles = this.getProfiles ? this.getProfiles() : [];
      selectedProfiles = allProfiles.filter(p => selectedIds.includes(p.id));
      if (!selectedProfiles.length) {
        throw new Error('Hãy tick chọn ít nhất một profile trình duyệt để chạy.');
      }
    }
    const pending = this.tasks.filter(t => t.status === 'queued' || t.status === 'interrupted');
    if (!pending.length) {
      throw new Error('Không có phân cảnh nào đang chờ trong hàng đợi.');
    }

    this.busy = true;
    this.pauseRequested = false;
    this.status = 'running';
    this.profileStates = {};
    for (const p of selectedProfiles) {
      this.profileStates[p.id] = {
        id: p.id,
        name: p.name,
        status: 'starting',
        taskId: null,
        sceneId: null,
        stage: 'idle',
        completedCount: 0,
        failedCount: 0,
        error: null
      };
    }

    if (isDesktop) {
      if (this.config.desktopTaskMode) {
        this.event('info', `Bắt đầu chạy qua App Gemini Desktop (1 luồng Nhiệm vụ) cho ${pending.length} phân cảnh…`);
      } else {
        this.event('info', `Bắt đầu chạy qua App Gemini Desktop (Windows) cho ${pending.length} phân cảnh…`);
      }
    } else {
      this.event('info', `Bắt đầu chạy song song ${selectedProfiles.length} profile cho ${pending.length} phân cảnh: ${selectedProfiles.map(p => p.name).join(', ')}`);
    }
    this.save();

    this.completion = this._execute(selectedProfiles)
      .catch(err => {
        this.status = 'paused';
        this.event('error', `Lỗi điều phối hàng đợi: ${err.message}`);
      })
      .finally(() => {
        this.busy = false;
        this.save();
      });

    return this.snapshot();
  }

  async _execute(selectedProfiles) {
    const results = await Promise.allSettled(selectedProfiles.map(p => this.worker(p)));
    for (const res of results) {
      if (res.status === 'rejected') {
        this.event('error', `Worker gặp lỗi không mong muốn: ${res.reason?.message || res.reason}`);
      }
    }

    const hasPending = this.tasks.some(t => t.status === 'queued' || t.status === 'interrupted');
    const hasErrors = this.tasks.some(t => t.status === 'failed' || t.status === 'skipped');
    if (this.pauseRequested || hasPending) {
      this.status = 'paused';
      if (!this.pauseRequested && hasPending) {
        this.event('warning', 'Đã dừng: tất cả profile đã chọn đều tạm ngưng (hết lượt hoặc cần đăng nhập lại).');
      } else {
        this.event('info', 'Đã tạm dừng hàng đợi Gemini Video.');
      }
    } else if (hasErrors) {
      this.status = 'completed_with_errors';
      this.event('warning', 'Hoàn tất hàng đợi (có một số phân cảnh lỗi hoặc bị bỏ qua).');
    } else {
      this.status = 'completed';
      this.event('info', 'Đã hoàn tất toàn bộ phân cảnh trong hàng đợi!');
    }
  }

  claimNextTask() {
    if (this.pauseRequested) return null;
    const task = this.tasks.find(t => t.status === 'queued' || t.status === 'interrupted');
    if (!task) return null;
    task.status = 'running';
    task.stage = 'preparing';
    task.progress = 0;
    task.error = null;
    task.errorCode = null;
    task.skipRequested = false;
    task.startedAt = task.startedAt || new Date().toISOString();
    return task;
  }

  _applyUsageToAccount(email, rawUsage) {
    const key = String(email || '').toLowerCase().trim();
    if (!key || !rawUsage?.found) return null;
    const summary = parseUsageSummary({
      currentItemText: rawUsage.currentItemText,
      weeklyItemText: rawUsage.weeklyItemText,
      planTier: rawUsage.planTier
    });
    let target = this.desktopAccounts.find(a => a.email === key);
    if (!target) {
      this.desktopAccounts = mergeDesktopAccounts(this.desktopAccounts, [{ email: key, name: key, tier: summary.tier }], key);
      target = this.desktopAccounts.find(a => a.email === key);
    }
    if (target) {
      target.currentPercent = summary.currentPercent;
      target.currentResetText = summary.currentResetText;
      target.currentResetAt = summary.currentResetAt;
      target.weeklyPercent = summary.weeklyPercent;
      target.weeklyResetText = summary.weeklyResetText;
      target.weeklyResetAt = summary.weeklyResetAt;
      if (summary.tier) target.tier = summary.tier;
      target.updatedAt = summary.updatedAt;
      if (summary.currentPercent !== null && summary.currentPercent >= 100) {
        target.exhaustedUntil = summary.currentResetAt || new Date(Date.now() + 60 * 60000).toISOString();
      } else if (summary.currentPercent !== null && summary.currentPercent < 100) {
        target.exhaustedUntil = null;
      }
    }
    return target;
  }

  _setActiveDesktopAccount(email) {
    const key = String(email || '').toLowerCase().trim();
    if (!key) return;
    for (const acc of this.desktopAccounts) {
      acc.active = acc.email === key;
    }
  }

  async syncDesktopAccounts({ readUsage = false, email = null } = {}) {
    if (this.busy) {
      throw new Error('Không thể quét/đọc hạn mức khi hàng đợi đang chạy.');
    }
    const listRes = await this.listDesktopAccounts();
    if (!listRes?.ok) {
      throw new Error(listRes?.error || 'Không lấy được danh sách tài khoản trên App Gemini Desktop.');
    }
    const activeParsed = parseAccountLabel(listRes.activeAccount || '');
    this.desktopAccounts = mergeDesktopAccounts(
      this.desktopAccounts,
      listRes.accounts || [],
      activeParsed.email
    );

    if (readUsage) {
      const targetEmail = email ? String(email).toLowerCase().trim() : null;
      const originalActive = activeParsed.email;
      const targets = targetEmail
        ? this.desktopAccounts.filter(a => a.email === targetEmail)
        : this.desktopAccounts.filter(a => a.presentInApp !== false);

      for (const acc of targets) {
        if (!acc.active) {
          const sw = await this.switchDesktopAccount(acc.email);
          if (sw?.switched) {
            this._setActiveDesktopAccount(acc.email);
          } else {
            continue;
          }
        }
        const usageRes = await this.readDesktopUsage().catch(() => null);
        if (usageRes?.ok && usageRes?.found) {
          this._applyUsageToAccount(acc.email, usageRes);
        }
      }

      if (!targetEmail && originalActive) {
        const currentActive = this.desktopAccounts.find(a => a.active)?.email;
        if (currentActive && currentActive !== originalActive) {
          const back = await this.switchDesktopAccount(originalActive).catch(() => null);
          if (back?.switched) this._setActiveDesktopAccount(originalActive);
        }
      }
    }

    this.save();
    return this.snapshot();
  }

  updateDesktopAccount(email, { enabled } = {}) {
    const key = String(email || '').toLowerCase().trim();
    const target = this.desktopAccounts.find(a => a.email === key);
    if (!target) throw new Error('Không tìm thấy tài khoản Desktop.');
    if (enabled !== undefined) target.enabled = Boolean(enabled);
    this.save();
    return this.snapshot();
  }

  async switchDesktopAccountNow(email, { readUsage = true } = {}) {
    if (this.busy) {
      throw new Error('Không thể đổi tài khoản thủ công khi hàng đợi đang chạy.');
    }
    const key = String(email || '').toLowerCase().trim();
    if (!key) throw new Error('Email tài khoản không hợp lệ.');
    const sw = await this.switchDesktopAccount(key);
    if (!sw?.ok || !sw?.switched) {
      throw new Error(sw?.error || `Không chuyển được sang tài khoản ${key}.`);
    }
    const parsed = parseAccountLabel(sw.account || key);
    this.desktopAccounts = mergeDesktopAccounts(this.desktopAccounts, [{ ...parsed, email: key }], key);
    this._setActiveDesktopAccount(key);
    if (readUsage) {
      const usageRes = await this.readDesktopUsage().catch(() => null);
      if (usageRes?.ok && usageRes?.found) {
        this._applyUsageToAccount(key, usageRes);
      }
    }
    this.event('info', `Đã chuyển App Gemini Desktop sang tài khoản ${key}.`);
    this.save();
    return this.snapshot();
  }

  async worker(profile) {
    const pState = this.profileStates[profile.id] || {
      id: profile.id,
      name: profile.name,
      status: 'running',
      completedCount: 0,
      failedCount: 0
    };
    this.profileStates[profile.id] = pState;
    let desktopThreadReady = false;
    const exhaustedEmailsThisRun = new Set();
    let currentDesktopEmail = null;
    if (profile.isDesktop && this.desktopAccounts.length > 0) {
      const activeAcc = this.desktopAccounts.find(a => a.active);
      currentDesktopEmail = activeAcc ? activeAcc.email : null;
      const chosen = pickNextDesktopAccount(this.desktopAccounts, {
        excludeEmails: exhaustedEmailsThisRun,
        preferActive: true
      });
      if (!chosen) {
        const nextReset = earliestResetInfo(this.desktopAccounts);
        const note = nextReset?.resetText ? ` (sớm nhất: ${nextReset.email} · ${nextReset.resetText})` : '';
        pState.status = 'quota_exhausted';
        pState.stage = 'stopped';
        pState.error = `Tất cả tài khoản Desktop đã bật đều đang hết hạn mức${note}.`;
        this.event('warning', pState.error, { profileId: profile.id, code: 'GEMINI_QUOTA_LIMIT' });
        this.save();
        return;
      }
      if (this.config.desktopAutoRotateAccounts && currentDesktopEmail !== chosen.email) {
        this.event('info', `Tài khoản hiện tại không khả dụng — chuyển sang ${chosen.email}…`, { profileId: profile.id });
        const sw = await this.switchDesktopAccount(chosen.email).catch(() => null);
        if (sw?.ok && sw?.switched) {
          this._setActiveDesktopAccount(chosen.email);
          currentDesktopEmail = chosen.email;
          desktopThreadReady = false;
        }
      }
    }

    while (!this.pauseRequested) {
      const task = this.claimNextTask();
      if (!task) {
        const stillInFlight = this.tasks.some(t => t.status === 'running' || t.status === 'retrying');
        if (stillInFlight) {
          pState.status = 'idle';
          pState.stage = 'waiting';
          await new Promise(resolve => setTimeout(resolve, 40));
          continue;
        }
        break;
      }

      task.profileId = profile.id;
      task.profileName = profile.isDesktop && currentDesktopEmail
        ? `Desktop · ${currentDesktopEmail}`
        : profile.name;
      pState.status = 'running';
      pState.taskId = task.id;
      pState.sceneId = task.sceneId;
      pState.stage = 'preparing';
      pState.error = null;
      this.scheduleSave();

      if (this.config.skipExisting) {
        const existingMeta = isValidMp4(task.outputFile);
        if (existingMeta) {
          task.status = 'completed';
          task.stage = 'done';
          task.progress = 1;
          task.metadata = existingMeta;
          task.skippedExisting = true;
          task.finishedAt = new Date().toISOString();
          pState.completedCount++;
          this.event('info', `[${task.scriptStem}/${task.sceneId}] Đã có file hợp lệ trên máy — bỏ qua.`, {
            taskId: task.id, profileId: profile.id, sceneId: task.sceneId
          });
          continue;
        }
      }

      const maxAttempts = 1 + (Number(this.config.maxRetries) || 0);
      let blockedProfile = false;
      let activePrompt = task.prompt;
      let usedSoftenedPrompt = false;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (this.pauseRequested || task.skipRequested) break;
        task.attempt = attempt;
        task.status = attempt === 1 ? 'running' : 'retrying';
        task.error = null;
        this.scheduleSave();

        if (attempt > 1 && this.retryDelayMs > 0) {
          this.event('warning', `[${task.scriptStem}/${task.sceneId}] Thử lại lần ${attempt}/${maxAttempts} trên ${profile.name}…`, {
            taskId: task.id, profileId: profile.id, sceneId: task.sceneId
          });
          await new Promise(resolve => setTimeout(resolve, this.retryDelayMs));
        }

        let page = null;
        const rawDir = path.join(os.tmpdir(), 'vs-gv-raw');
        fs.mkdirSync(rawDir, { recursive: true });
        const rawPath = path.join(rawDir, `${task.id}-${attempt}.mp4`);
        const shouldStop = () => this.pauseRequested || Boolean(task.skipRequested);

        try {
          pState.stage = 'connecting';
          task.stage = 'connecting';
          const reportProgress = (stage, message, extra = {}) => {
            task.stage = stage;
            pState.stage = stage;
            if (extra.conversationUrl) task.conversationUrl = extra.conversationUrl;
            this.event('info', `[${task.scriptStem}/${task.sceneId}] ${message}`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId, stage
            });
          };

          let genResult;
          if (profile.isDesktop) {
            const taskMode = Boolean(this.config.desktopTaskMode);
            this.event('info', `[${task.scriptStem}/${task.sceneId}] Chạy trên App Gemini Desktop${taskMode ? ' (Nhiệm vụ)' : ''} (lần ${attempt}/${maxAttempts})…`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId
            });
            genResult = await this.generateDesktopVideo({
              prompt: activePrompt,
              rawPath,
              aspectRatio: task.aspectRatio || '9:16',
              useVideoTool: Boolean(this.config.desktopUseVideoTool),
              taskMode,
              reuseThread: Boolean(taskMode && desktopThreadReady),
              onThreadReady: () => { desktopThreadReady = true; },
              timeoutMs: (Number(this.config.timeoutMinutes) || 12) * 60000,
              shouldStop,
              report: reportProgress
            });
          } else {
            this.event('info', `[${task.scriptStem}/${task.sceneId}] Kết nối trình duyệt ${profile.name} (lần ${attempt}/${maxAttempts})…`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId
            });

            const connection = await this.connect(profile.id);
            const context = connection.contexts ? connection.contexts()[0] : null;
            if (!context) throw new Error(`Không mở được phiên trình duyệt cho profile ${profile.name}.`);
            page = await context.newPage();

            genResult = await this.generateVideo(page, {
              prompt: activePrompt,
              rawPath,
              aspectRatio: task.aspectRatio || '9:16',
              useVideoTool: Boolean(this.config.useVideoTool),
              timeoutMs: (Number(this.config.timeoutMinutes) || 12) * 60000,
              shouldStop,
              report: reportProgress
            });
          }

          if (genResult?.conversationUrl) task.conversationUrl = genResult.conversationUrl;
          if (shouldStop()) {
            const stopErr = new Error(task.skipRequested ? 'Đã bỏ qua phân cảnh.' : 'Đã tạm dừng.');
            stopErr.code = task.skipRequested ? 'GEMINI_SKIPPED' : 'GEMINI_PAUSED';
            throw stopErr;
          }

          fs.mkdirSync(task.outputDir, { recursive: true });

          if (this.config.removeWatermark) {
            task.stage = 'watermark';
            pState.stage = 'watermark';
            task.progress = 0;
            this.event('info', `[${task.scriptStem}/${task.sceneId}] Chờ hàng đợi xóa watermark…`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId, stage: 'watermark'
            });
            const cleanResult = await this.watermarkQueue.enqueue(async () => {
              if (shouldStop()) {
                const stopErr = new Error(task.skipRequested ? 'Đã bỏ qua phân cảnh.' : 'Đã tạm dừng.');
                stopErr.code = task.skipRequested ? 'GEMINI_SKIPPED' : 'GEMINI_PAUSED';
                throw stopErr;
              }
              this.event('info', `[${task.scriptStem}/${task.sceneId}] Đang xóa watermark video…`, {
                taskId: task.id, profileId: profile.id, sceneId: task.sceneId, stage: 'watermark'
              });
              return this.cleanWatermark({
                inputFile: rawPath,
                outputFile: task.outputFile,
                executable: this.executable,
                onProgress: p => {
                  task.progress = p;
                  this.scheduleSave();
                },
                shouldStop
              });
            });
            task.metadata = cleanResult?.metadata || genResult?.metadata || null;
            task.watermarkReport = cleanResult?.report || null;
          } else {
            task.stage = 'saving';
            pState.stage = 'saving';
            const partFile = task.outputFile + '.part';
            await fs.promises.copyFile(rawPath, partFile);
            fs.renameSync(partFile, task.outputFile);
            task.metadata = genResult?.metadata || isValidMp4(task.outputFile);
          }

          task.status = 'completed';
          task.stage = 'done';
          task.progress = 1;
          task.error = null;
          task.errorCode = null;
          task.skippedExisting = false;
          task.finishedAt = new Date().toISOString();
          pState.completedCount++;
          this.event('info', `[${task.scriptStem}/${task.sceneId}] Hoàn tất -> ${task.outputFile}`, {
            taskId: task.id, profileId: profile.id, sceneId: task.sceneId, stage: 'done'
          });
          this.save();
          break;
        } catch (err) {
          if (err?.conversationUrl) task.conversationUrl = err.conversationUrl;

          if (task.skipRequested || err?.code === 'GEMINI_SKIPPED') {
            task.status = 'skipped';
            task.stage = 'skipped';
            task.error = 'Đã bỏ qua theo yêu cầu.';
            task.finishedAt = new Date().toISOString();
            this.event('warning', `[${task.scriptStem}/${task.sceneId}] Đã bỏ qua.`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId
            });
            break;
          }

          if (this.pauseRequested || err?.code === 'GEMINI_PAUSED') {
            task.status = 'interrupted';
            task.stage = 'paused';
            task.error = 'Đã tạm dừng.';
            this.event('info', `[${task.scriptStem}/${task.sceneId}] Đã tạm dừng.`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId
            });
            break;
          }

          if (err?.profileBlocked) {
            if (profile.isDesktop && err.code === 'GEMINI_QUOTA_LIMIT') {
              const oldEmail = currentDesktopEmail || this.desktopAccounts.find(a => a.active)?.email || '';
              if (oldEmail) exhaustedEmailsThisRun.add(oldEmail);

              let resetNote = '';
              try {
                const usageRes = await this.readDesktopUsage();
                if (usageRes?.ok) {
                  const accParsed = parseAccountLabel(usageRes.account || oldEmail);
                  const targetEmail = accParsed.email || oldEmail;
                  if (targetEmail) {
                    exhaustedEmailsThisRun.add(targetEmail);
                    const updated = this._applyUsageToAccount(targetEmail, usageRes);
                    if (updated) {
                      updated.currentPercent = 100;
                      updated.exhaustedUntil = updated.currentResetAt || new Date(Date.now() + 60 * 60000).toISOString();
                      if (updated.currentResetText) resetNote = ` (${updated.currentResetText})`;
                    }
                  }
                }
              } catch {}

              if (oldEmail) {
                const existingAcc = this.desktopAccounts.find(a => a.email === oldEmail);
                if (existingAcc && !existingAcc.exhaustedUntil) {
                  existingAcc.currentPercent = 100;
                  existingAcc.exhaustedUntil = existingAcc.currentResetAt || new Date(Date.now() + 60 * 60000).toISOString();
                }
              }

              // Re-queue task without retrying on the exhausted account.
              task.status = 'queued';
              task.stage = 'queued';
              task.attempt = 0;
              task.profileId = null;
              task.profileName = null;
              task.error = null;
              task.errorCode = err.code;

              if (this.config.desktopAutoRotateAccounts && this.desktopAccounts.length > 0) {
                const nextAcc = pickNextDesktopAccount(this.desktopAccounts, {
                  excludeEmails: exhaustedEmailsThisRun,
                  preferActive: false
                });
                if (nextAcc) {
                  this.event('warning', `[Desktop] Tài khoản ${oldEmail || 'hiện tại'} đã đạt hạn mức${resetNote}. Không thử lại — chuyển sang ${nextAcc.email}…`, {
                    taskId: task.id, profileId: profile.id, sceneId: task.sceneId, code: err.code
                  });
                  const sw = await this.switchDesktopAccount(nextAcc.email).catch(e => ({ ok: false, error: e.message }));
                  if (sw?.ok && sw?.switched) {
                    this._setActiveDesktopAccount(nextAcc.email);
                    currentDesktopEmail = nextAcc.email;
                    desktopThreadReady = false;
                    pState.status = 'running';
                    pState.stage = 'preparing';
                    this.save();
                    break;
                  }
                  this.event('error', `[Desktop] Không chuyển được sang ${nextAcc.email}: ${sw?.error || 'Lỗi không xác định'}`);
                }
              }

              const earliest = earliestResetInfo(this.desktopAccounts);
              const pauseNote = earliest?.resetText ? ` Đặt lại sớm nhất: ${earliest.email} (${earliest.resetText}).` : '';
              pState.status = 'quota_exhausted';
              pState.error = `Tài khoản ${oldEmail || 'App Gemini Desktop'} đã đạt hạn mức${resetNote}.${pauseNote}`;
              pState.taskId = null;
              pState.sceneId = null;
              pState.stage = 'stopped';
              blockedProfile = true;
              this.event('warning', `${pState.error} Không thử lại trên tài khoản đã hết hạn mức.`, {
                taskId: task.id, profileId: profile.id, sceneId: task.sceneId, code: err.code
              });
              this.save();
              break;
            }

            // Re-queue so another active profile picks up the task immediately.
            task.status = 'queued';
            task.stage = 'queued';
            task.profileId = null;
            task.profileName = null;
            task.error = null;
            task.errorCode = err.code || null;
            pState.status = err.code === 'GEMINI_QUOTA_LIMIT' ? 'quota_exhausted' : 'auth_required';
            pState.error = err.message;
            pState.taskId = null;
            pState.sceneId = null;
            pState.stage = 'stopped';
            blockedProfile = true;
            this.event('warning', `[${profile.name}] ${err.message} Đã trả cảnh ${task.sceneId} về hàng đợi cho profile khác.`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId, code: err.code
            });
            this.save();
            break;
          }

          const canRetry = err?.retryable !== false && attempt < maxAttempts && !(err?.softenPrompt && usedSoftenedPrompt);
          if (!canRetry) {
            task.status = 'failed';
            task.stage = 'failed';
            task.error = err.message || String(err);
            task.errorCode = err.code || 'GEMINI_ERROR';
            task.finishedAt = new Date().toISOString();
            pState.failedCount++;
            this.event('error', `[${task.scriptStem}/${task.sceneId}] Lỗi: ${task.error}`, {
              taskId: task.id, profileId: profile.id, sceneId: task.sceneId, code: task.errorCode
            });
            this.save();
            break;
          }

          if (err?.softenPrompt && !usedSoftenedPrompt) {
            const softened = softenGeminiVideoPrompt(activePrompt);
            if (softened && softened !== activePrompt) {
              activePrompt = softened;
              task.softenedPrompt = softened;
              usedSoftenedPrompt = true;
              this.event('warning', `[${task.scriptStem}/${task.sceneId}] Gemini từ chối prompt gốc (${err.code}). Tự động làm mềm từ khóa nhạy cảm và thử lại…`, {
                taskId: task.id, profileId: profile.id, sceneId: task.sceneId, code: err.code
              });
              continue;
            }
            usedSoftenedPrompt = true;
          }

          this.event('warning', `[${task.scriptStem}/${task.sceneId}] Lỗi tạm thời: ${err.message}. Sẽ tự thử lại.`, {
            taskId: task.id, profileId: profile.id, sceneId: task.sceneId, code: err.code
          });
        } finally {
          try { if (fs.existsSync(rawPath)) fs.unlinkSync(rawPath); } catch {}
          if (page && !page.isClosed?.()) {
            await page.close().catch(() => {});
          }
        }
      }

      if (blockedProfile) break;
      pState.taskId = null;
      pState.sceneId = null;
      pState.stage = 'idle';
      this.scheduleSave();
    }

    if (!['quota_exhausted', 'auth_required'].includes(pState.status)) {
      pState.status = this.pauseRequested ? 'paused' : 'idle';
      pState.stage = 'idle';
      pState.taskId = null;
      pState.sceneId = null;
    }
    this.save();
  }

  pause() {
    this.pauseRequested = true;
    if (this.busy) this.status = 'pausing';
    this.save();
    return this.snapshot();
  }

  retry(taskId) {
    const targets = this.tasks.filter(t =>
      (taskId ? t.id === taskId : true) &&
      ['failed', 'skipped', 'interrupted'].includes(t.status)
    );
    if (!targets.length) {
      throw new Error('Không có phân cảnh lỗi, gián đoạn hoặc bị bỏ qua để thử lại.');
    }
    for (const task of targets) {
      task.status = 'queued';
      task.stage = 'queued';
      task.progress = 0;
      task.attempt = 0;
      task.error = null;
      task.errorCode = null;
      task.skipRequested = false;
      task.finishedAt = null;
    }
    this.event('info', `Đã đưa ${targets.length} phân cảnh trở lại hàng đợi để thử lại.`);
    this.save();
    return this.snapshot();
  }

  skip(taskId) {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) throw new Error('Không tìm thấy phân cảnh trong hàng đợi.');
    if (task.status === 'completed') throw new Error('Phân cảnh này đã hoàn tất.');
    task.skipRequested = true;
    if (!['running', 'retrying'].includes(task.status)) {
      task.status = 'skipped';
      task.stage = 'skipped';
      task.error = 'Đã bỏ qua theo yêu cầu.';
      task.finishedAt = new Date().toISOString();
    }
    this.event('warning', `[${task.scriptStem}/${task.sceneId}] Đã yêu cầu bỏ qua.`);
    this.save();
    return this.snapshot();
  }

  updateTaskPrompt(taskId, prompt) {
    const task = this.tasks.find(t => t.id === taskId);
    if (!task) throw new Error('Không tìm thấy phân cảnh trong hàng đợi.');
    if (['running', 'retrying'].includes(task.status)) {
      throw new Error('Không thể sửa prompt khi phân cảnh đang chạy.');
    }
    const next = String(prompt ?? '').trim();
    if (!next) throw new Error('Prompt không được để trống.');
    task.prompt = next;
    delete task.softenedPrompt;
    this.event('info', `[${task.scriptStem}/${task.sceneId}] Đã cập nhật prompt thủ công.`);
    this.save();
    return this.snapshot();
  }

  remove(taskId) {
    const idx = this.tasks.findIndex(t => t.id === taskId);
    if (idx < 0) throw new Error('Không tìm thấy phân cảnh.');
    const task = this.tasks[idx];
    if (['running', 'retrying'].includes(task.status)) {
      throw new Error('Hãy bỏ qua hoặc tạm dừng trước khi xóa phân cảnh đang chạy.');
    }
    this.tasks.splice(idx, 1);
    this.save();
    return this.snapshot();
  }

  clear(mode = 'finished') {
    if (mode === 'all') {
      if (this.busy) throw new Error('Hãy tạm dừng hàng đợi trước khi xóa toàn bộ.');
      this.tasks = [];
    } else {
      this.tasks = this.tasks.filter(t => !['completed', 'skipped', 'failed'].includes(t.status));
    }
    if (!this.tasks.length && !this.busy) this.status = 'idle';
    this.save();
    return this.snapshot();
  }
}

module.exports = {
  GeminiVideoRunner,
  defaultProfileSelection
};
