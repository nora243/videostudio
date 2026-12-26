const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isServiceUrl } = require('./service-urls.cjs');
const { normalizePacing, PACING_PRESETS, SUPPORTED_PLATFORMS, ACTIVE_PLATFORMS } = require('./publish-input.cjs');
const { DEFAULT_TIKTOK_SCHEDULE, DEFAULT_YOUTUBE_SCHEDULE, DEFAULT_FACEBOOK_SCHEDULE, normalizeScheduleConfig, applyAutoScheduleToItems } = require('./tiktok-schedule.cjs');
const {
  STOP_CODE,
  cancellableSleep,
  msUntilActiveWindow,
  computeNextVideoDelaySec
} = require('./human-pacing.cjs');

function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(file + '.tmp', file);
}

const PLATFORM_META = {
  tiktok: {
    id: 'tiktok',
    name: 'TikTok Studio',
    active: true,
    description: 'Tự động tải video, gõ mô tả & hashtag theo nhịp tay, cài đặt hiển thị/AI/lên lịch và giãn cách thời gian tự nhiên.'
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube Shorts',
    active: true,
    description: 'Tự động tải YouTube Shorts, gõ tiêu đề (#Shorts), mô tả, thẻ từ khóa, chọn Không dành cho trẻ em / Nội dung AI và xuất bản hoặc lưu nháp.'
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook Reels',
    active: true,
    description: 'Tự động tải Reels lên Fanpage qua facebook.com/reels/create, gõ mô tả & hashtag theo nhịp tay, bật nhãn AI (Thêm nhãn AI) và lên lịch đăng tối đa 6 video/ngày.'
  }
};

class PublishRunner {
  constructor({
    root,
    connect,
    getProfiles,
    getActiveProfileId,
    adapters = null,
    log = () => {}
  }) {
    this.root = root;
    this.connect = connect;
    this.getProfiles = getProfiles;
    this.getActiveProfileId = getActiveProfileId;
    this.adapters = adapters || {
      tiktok: require('./tiktok-publisher.cjs'),
      youtube: require('./youtube-publisher.cjs'),
      facebook: require('./facebook-publisher.cjs')
    };
    this.log = log;
    this.busy = false;
    this.skipWaitPlatforms = new Set();
    this.pendingPlan = null;
    this.file = path.join(root, 'publish-queue.json');
    this.run = null;
    this.saveTimer = null;

    if (fs.existsSync(this.file)) {
      try {
        this.run = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (this.run && ['running', 'waiting_interval', 'pausing'].includes(this.run.status)) {
          this.run.status = 'paused';
          this.run.pauseRequested = false;
          this.run.waitState = null;
          this.run.waitStates = {};
          for (const item of this.run.items || []) {
            if (['running', 'uploading'].includes(item.status)) {
              item.status = 'interrupted';
              item.error = 'Ứng dụng đã dừng giữa chừng. Kiểm tra lại trên kênh trước khi bấm Thử lại để tránh đăng trùng.';
            }
          }
          this.save();
        }
      } catch {
        this.run = null;
      }
    }
  }

  getAdapter(platform) {
    const adapter = this.adapters[platform];
    if (!adapter) {
      throw new Error(`Nền tảng "${platform}" chưa được kích hoạt (hiện hỗ trợ: ${ACTIVE_PLATFORMS.join(', ')}).`);
    }
    return adapter;
  }

  resolveProfile(profileRef) {
    const all = this.getProfiles();
    if (!all.length) throw new Error('Chưa có profile trình duyệt nào.');
    if (profileRef) {
      const lowered = String(profileRef).trim().toLowerCase();
      const matched = all.find(p => p.id === profileRef || p.name.toLowerCase() === lowered || (p.email || '').toLowerCase() === lowered);
      if (matched) return matched;
    }
    const activeId = this.getActiveProfileId?.();
    return all.find(p => p.id === activeId) || all[0];
  }

  resolveProfileMap(rawMap = {}, fallbackProfileId = null) {
    const out = {};
    for (const p of SUPPORTED_PLATFORMS) {
      const ref = rawMap?.[p] || fallbackProfileId || null;
      const resolved = this.resolveProfile(ref);
      out[p] = { id: resolved.id, name: resolved.name };
    }
    return out;
  }

  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.run) {
      this.run.updatedAt = new Date().toISOString();
      atomicWrite(this.file, this.run);
      if (this.run.directory) {
        atomicWrite(path.join(this.run.directory, 'manifest.json'), this.run);
      }
    } else if (fs.existsSync(this.file)) {
      try { fs.unlinkSync(this.file); } catch {}
    }
  }

  scheduleSave() {
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        try { this.save(); } catch {}
      }, 400);
      this.saveTimer.unref?.();
    }
  }

  event(level, message, fields = {}) {
    const entry = {
      time: new Date().toISOString(),
      level,
      message,
      runId: this.run?.id || null,
      ...fields
    };
    if (this.run) {
      try {
        fs.mkdirSync(this.run.directory, { recursive: true });
        fs.appendFileSync(path.join(this.run.directory, 'events.jsonl'), JSON.stringify(entry) + '\n', 'utf8');
      } catch {}
      this.run.events ||= [];
      this.run.events.push(entry);
      if (this.run.events.length > 600) this.run.events = this.run.events.slice(-600);
      if (level === 'error') this.save();
      else this.scheduleSave();
    }
    this.log(level, message, { action: 'publish', ...fields });
  }

  snapshot() {
    const profiles = this.getProfiles().map(p => ({
      id: p.id,
      name: p.name,
      email: p.email || '',
      ready: Boolean(p.ready)
    }));
    return {
      busy: this.busy,
      run: this.run ? structuredClone(this.run) : null,
      pendingPlan: this.pendingPlan ? structuredClone(this.pendingPlan) : null,
      platforms: SUPPORTED_PLATFORMS.map(id => PLATFORM_META[id]),
      profiles,
      activeProfileId: this.getActiveProfileId?.() || profiles[0]?.id || null,
      pacingPresets: PACING_PRESETS,
      defaultTiktokSchedule: DEFAULT_TIKTOK_SCHEDULE,
      defaultYoutubeSchedule: DEFAULT_YOUTUBE_SCHEDULE,
      defaultFacebookSchedule: DEFAULT_FACEBOOK_SCHEDULE
    };
  }

  setPendingPlan(plan, { file = null } = {}) {
    if (this.busy) throw new Error('Hãy tạm dừng phiên đăng đang chạy trước khi nhập file mới.');
    const resolvedProfiles = this.resolveProfileMap(plan.profiles || {}, plan.profile || null);
    const primary = resolvedProfiles[plan.platform || 'tiktok'] || resolvedProfiles.tiktok;
    this.pendingPlan = {
      ...structuredClone(plan),
      file,
      resolvedProfileId: primary?.id || null,
      resolvedProfileName: primary?.name || null,
      resolvedProfiles,
      importedAt: new Date().toISOString()
    };
    return this.snapshot();
  }

  async checkSession({ platform = 'tiktok', profileId = null } = {}) {
    const adapter = this.getAdapter(platform);
    const profile = this.resolveProfile(profileId);
    const connection = await this.connect(profile.id);
    const context = connection.contexts()[0];
    if (!context) throw new Error('Trình duyệt của profile chưa có phiên làm việc.');
    let page = context.pages().find(p => !p.isClosed() && isServiceUrl(platform, p.url()));
    if (!page) page = await context.newPage();
    const res = await adapter.checkSession(page, { navigate: !isServiceUrl(platform, page.url()) });
    return {
      platform,
      profileId: profile.id,
      profileName: profile.name,
      ...res
    };
  }

  start({
    profileId = null,
    profileMap = null,
    targetPlatforms = null,
    pacing = null,
    tiktokSchedule = null,
    youtubeSchedule = null,
    facebookSchedule = null,
    publishModeOverride = null,
    discardOnDryRun = true
  } = {}) {
    if (this.busy) throw new Error('Hàng đợi đăng bài đang chạy.');
    if (!this.pendingPlan?.ok || !this.pendingPlan.items?.length) {
      throw new Error('Hãy nhập một file JSON danh sách video hợp lệ trước khi chạy.');
    }
    if (this.run && !['completed', 'completed_with_errors', 'cancelled'].includes(this.run.status)) {
      const hasPending = (this.run.items || []).some(i => ['queued', 'interrupted', 'running'].includes(i.status));
      if (hasPending) {
        throw new Error('Đang có hàng đợi cũ chưa kết thúc. Hãy bấm Tiếp tục hoặc Kết thúc hàng đợi cũ trước khi chạy danh sách mới.');
      }
    }

    const baseMap = {};
    for (const p of SUPPORTED_PLATFORMS) {
      baseMap[p] = profileMap?.[p] || this.pendingPlan.resolvedProfiles?.[p]?.id || this.pendingPlan.profiles?.[p] || profileId || null;
    }
    const resolvedProfiles = this.resolveProfileMap(baseMap, profileId || this.pendingPlan.resolvedProfileId);
    const normalizedPacing = normalizePacing(pacing || this.pendingPlan.pacing || {});
    const normalizedTiktokSchedule = normalizeScheduleConfig(tiktokSchedule || this.pendingPlan.tiktokSchedule || {}, { platform: 'tiktok' });
    const normalizedYoutubeSchedule = normalizeScheduleConfig(youtubeSchedule || this.pendingPlan.youtubeSchedule || {}, { platform: 'youtube' });
    const normalizedFacebookSchedule = normalizeScheduleConfig(facebookSchedule || this.pendingPlan.facebookSchedule || {}, { platform: 'facebook' });
    const allowedSet = Array.isArray(targetPlatforms) && targetPlatforms.length
      ? new Set(targetPlatforms.map(p => String(p).toLowerCase()))
      : null;

    const id = randomUUID();
    const directory = path.join(this.root, 'publish-runs', id);
    fs.mkdirSync(directory, { recursive: true });

    const items = this.pendingPlan.items
      .filter(i => !allowedSet || allowedSet.has(i.platform))
      .map(item => {
        const active = ACTIVE_PLATFORMS.includes(item.platform);
        const prof = resolvedProfiles[item.platform];
        return {
          ...structuredClone(item),
          profileId: prof?.id || null,
          profileName: prof?.name || '',
          status: active ? 'queued' : 'skipped',
          stage: active ? 'queued' : 'unsupported_platform',
          detail: active ? 'Chờ đến lượt đăng' : `Nền tảng "${item.platform}" sắp hỗ trợ`,
          error: null,
          result: null,
          startedAt: null,
          finishedAt: null
        };
      });

    if (!items.some(i => i.status === 'queued')) {
      throw new Error('Không có video nào khớp với nền tảng đang chọn trong file JSON.');
    }

    if (normalizedTiktokSchedule.enabled && items.some(i => i.platform === 'tiktok' && i.status === 'queued')) {
      applyAutoScheduleToItems(items, normalizedTiktokSchedule, {
        platform: 'tiktok',
        overwriteExisting: true
      });
      for (const item of items) {
        if (item.platform === 'tiktok' && item.scheduledDisplay) {
          item.detail = `Lịch TikTok: ${item.scheduledDisplay}`;
        }
      }
    }

    if (normalizedYoutubeSchedule.enabled && items.some(i => i.platform === 'youtube' && i.status === 'queued')) {
      applyAutoScheduleToItems(items, normalizedYoutubeSchedule, {
        platform: 'youtube',
        overwriteExisting: true
      });
      for (const item of items) {
        if (item.platform === 'youtube' && item.scheduledDisplay) {
          item.detail = `Lịch YouTube: ${item.scheduledDisplay}`;
        }
      }
    }

    if (normalizedFacebookSchedule.enabled && items.some(i => i.platform === 'facebook' && i.status === 'queued')) {
      applyAutoScheduleToItems(items, normalizedFacebookSchedule, {
        platform: 'facebook',
        overwriteExisting: true
      });
      for (const item of items) {
        if (item.platform === 'facebook' && item.scheduledDisplay) {
          item.detail = `Lịch Facebook: ${item.scheduledDisplay}`;
        }
      }
    }

    const runPlatforms = [...new Set(items.filter(i => i.status === 'queued').map(i => i.platform))];
    const primaryPlatform = runPlatforms[0] || 'tiktok';

    this.run = {
      id,
      directory,
      sourceFile: this.pendingPlan.file || null,
      platform: primaryPlatform,
      platforms: runPlatforms,
      profileId: resolvedProfiles[primaryPlatform]?.id || null,
      profileName: runPlatforms.map(p => `${PLATFORM_META[p]?.name || p}: ${resolvedProfiles[p]?.name}`).join(' · '),
      profiles: resolvedProfiles,
      pacing: normalizedPacing,
      tiktokSchedule: normalizedTiktokSchedule,
      youtubeSchedule: normalizedYoutubeSchedule,
      facebookSchedule: normalizedFacebookSchedule,
      publishModeOverride: publishModeOverride || null,
      discardOnDryRun: Boolean(discardOnDryRun),
      status: 'paused',
      pauseRequested: false,
      waitState: null,
      waitStates: {},
      error: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      publishedCount: 0,
      publishedByPlatform: {},
      events: [],
      items
    };

    this.pendingPlan = null;
    this.event('info', `Khởi tạo hàng đợi đăng ${items.length} tác vụ (${runPlatforms.join(' + ')})`, {
      stage: 'publish.start',
      platforms: runPlatforms
    });
    this.save();
    return this.resume();
  }

  resume({ pacing = null, publishModeOverride = undefined, profileId = null, profileMap = null } = {}) {
    if (this.busy) throw new Error('Hàng đợi đăng bài đang chạy.');
    if (!this.run) throw new Error('Chưa có hàng đợi đăng bài nào.');
    if (['completed', 'completed_with_errors', 'cancelled'].includes(this.run.status)) {
      throw new Error('Hàng đợi đã kết thúc.');
    }
    if (pacing) this.run.pacing = normalizePacing(pacing);
    if (publishModeOverride !== undefined) this.run.publishModeOverride = publishModeOverride || null;
    if (profileMap || profileId) {
      const merged = {};
      for (const p of SUPPORTED_PLATFORMS) {
        merged[p] = profileMap?.[p] || this.run.profiles?.[p]?.id || profileId || this.run.profileId;
      }
      this.run.profiles = this.resolveProfileMap(merged, profileId || this.run.profileId);
      for (const item of this.run.items) {
        if (['queued', 'interrupted'].includes(item.status) && this.run.profiles[item.platform]) {
          item.profileId = this.run.profiles[item.platform].id;
          item.profileName = this.run.profiles[item.platform].name;
        }
      }
      const plats = this.run.platforms || [this.run.platform || 'tiktok'];
      this.run.profileId = this.run.profiles[plats[0]]?.id || this.run.profileId;
      this.run.profileName = plats.map(p => `${PLATFORM_META[p]?.name || p}: ${this.run.profiles[p]?.name}`).join(' · ');
    }

    this.busy = true;
    this.skipWaitPlatforms.clear();
    this.run.pauseRequested = false;
    this.run.status = 'running';
    this.run.error = null;
    this.run.waitState = null;
    this.run.waitStates = {};
    this.save();

    this.completion = this.execute()
      .catch(err => {
        if (err?.code === STOP_CODE) {
          this.run.status = 'paused';
          this.event('info', 'Đã tạm dừng hàng đợi đăng bài.', { stage: 'publish.paused' });
        } else {
          this.run.status = 'paused';
          this.run.error = err.message;
          this.event('error', err.message, { stage: 'publish.error', code: err.code || null });
        }
      })
      .finally(() => {
        this.busy = false;
        this.skipWaitPlatforms.clear();
        if (this.run) {
          this.run.waitState = null;
          this.run.waitStates = {};
        }
        this.save();
      });

    return this.snapshot();
  }

  pause() {
    if (!this.run) return this.snapshot();
    this.run.pauseRequested = true;
    if (this.busy) {
      this.run.status = 'pausing';
      this.event('info', 'Đã nhận lệnh tạm dừng. Nếu đang chờ giãn cách sẽ dừng ngay; nếu đang tải video sẽ dừng sau bước hiện tại.', { stage: 'publish.pause' });
    }
    this.save();
    return this.snapshot();
  }

  skipWait(platform = null) {
    const activeWaits = Object.keys(this.run?.waitStates || {});
    if (!this.busy || (!this.run?.waitState && !activeWaits.length)) {
      throw new Error('Hiện không trong thời gian chờ giãn cách.');
    }
    if (platform) this.skipWaitPlatforms.add(platform);
    else {
      for (const p of ACTIVE_PLATFORMS) this.skipWaitPlatforms.add(p);
    }
    this.event('info', `Bỏ qua thời gian chờ giãn cách${platform ? ` (${platform})` : ''} để chạy video tiếp theo ngay.`, { stage: 'publish.skip_wait' });
    return this.snapshot();
  }

  skip(itemId) {
    const item = this.run?.items?.find(i => i.id === itemId);
    if (!item) throw new Error('Không tìm thấy video trong hàng đợi.');
    if (item.status === 'completed') throw new Error('Video này đã hoàn tất.');
    if (item.status === 'running') throw new Error('Video đang chạy. Hãy tạm dừng trước khi bỏ qua.');
    item.status = 'skipped';
    item.stage = 'skipped';
    item.detail = 'Đã bỏ qua theo yêu cầu';
    this.event('warning', `Đã bỏ qua ${item.id} (${item.title})`, { itemId: item.id, stage: 'publish.skip' });
    this.save();
    return this.snapshot();
  }

  retry(itemId = null) {
    if (this.busy) throw new Error('Hãy tạm dừng hàng đợi trước khi thử lại video lỗi.');
    if (!this.run) throw new Error('Chưa có hàng đợi đăng bài.');
    const targets = this.run.items.filter(i =>
      (itemId === null || itemId === undefined || i.id === itemId) &&
      ['failed', 'interrupted', 'skipped'].includes(i.status) &&
      ACTIVE_PLATFORMS.includes(i.platform)
    );
    if (!targets.length) throw new Error('Không có video lỗi/gián đoạn/bỏ qua để chạy lại.');
    for (const item of targets) {
      item.status = 'queued';
      item.stage = 'queued';
      item.detail = 'Xếp lại vào hàng đợi';
      item.error = null;
      item.finishedAt = null;
    }
    this.run.status = 'paused';
    this.run.error = null;
    this.event('info', `Đưa ${targets.length} tác vụ trở lại hàng đợi để thử lại.`, { stage: 'publish.retry' });
    this.save();
    return this.resume();
  }

  cancel() {
    if (this.busy) throw new Error('Hãy bấm Tạm dừng và chờ dừng hẳn trước khi kết thúc hàng đợi.');
    if (!this.run) return this.snapshot();
    for (const item of this.run.items) {
      if (['queued', 'interrupted'].includes(item.status)) {
        item.status = 'skipped';
        item.detail = 'Hàng đợi đã kết thúc';
      }
    }
    this.run.status = 'cancelled';
    this.run.waitState = null;
    this.run.waitStates = {};
    this.event('info', 'Đã kết thúc hàng đợi đăng bài.', { stage: 'publish.cancel' });
    this.save();
    return this.snapshot();
  }

  clear() {
    if (this.busy) throw new Error('Hãy tạm dừng hàng đợi trước khi xóa.');
    this.run = null;
    this.pendingPlan = null;
    this.save();
    return this.snapshot();
  }

  syncPrimaryWaitState() {
    if (!this.run) return;
    const waits = Object.values(this.run.waitStates || {});
    if (!waits.length) {
      this.run.waitState = null;
      if (this.run.status === 'waiting_interval') this.run.status = this.run.pauseRequested ? 'pausing' : 'running';
      return;
    }
    waits.sort((a, b) => (a.remainingSec || 0) - (b.remainingSec || 0));
    this.run.waitState = waits[0];
    const anyRunning = this.run.items.some(i => i.status === 'running');
    if (!anyRunning && !this.run.pauseRequested) this.run.status = 'waiting_interval';
  }

  async waitWithCountdown({ platform, seconds, reason, kind, nextItemId }) {
    if (seconds <= 0) return;
    const nextRunAt = new Date(Date.now() + seconds * 1000).toISOString();
    const label = PLATFORM_META[platform]?.name || platform;
    this.run.waitStates ||= {};
    this.run.waitStates[platform] = {
      platform,
      kind,
      reason: `[${label}] ${reason}`,
      nextItemId,
      totalSec: seconds,
      remainingSec: seconds,
      nextRunAt
    };
    this.syncPrimaryWaitState();
    this.event('info', `[${label}] ${reason} · chờ ${seconds} giây (dự kiến lúc ${new Date(nextRunAt).toLocaleTimeString('vi-VN')})`, {
      stage: 'publish.wait',
      platform,
      itemId: nextItemId,
      seconds
    });
    this.save();

    this.skipWaitPlatforms.delete(platform);
    try {
      await cancellableSleep(seconds * 1000, {
        shouldStop: () => Boolean(this.run.pauseRequested || this.skipWaitPlatforms.has(platform)),
        onTick: tick => {
          if (this.run?.waitStates?.[platform]) {
            this.run.waitStates[platform].remainingSec = tick.remainingSec;
            this.syncPrimaryWaitState();
          }
        }
      });
    } catch (err) {
      if (this.skipWaitPlatforms.has(platform) && !this.run.pauseRequested) {
        this.skipWaitPlatforms.delete(platform);
        delete this.run.waitStates[platform];
        this.syncPrimaryWaitState();
        this.save();
        return;
      }
      delete this.run.waitStates[platform];
      this.syncPrimaryWaitState();
      throw err;
    }

    delete this.run.waitStates[platform];
    this.syncPrimaryWaitState();
    this.save();
  }

  async runPlatformQueue(platform) {
    const adapter = this.getAdapter(platform);
    const label = PLATFORM_META[platform]?.name || platform;
    const profileRef = this.run.profiles?.[platform]?.id || this.run.profileId;
    const profile = this.resolveProfile(profileRef);
    const connection = await this.connect(profile.id);
    const context = connection.contexts()[0];
    if (!context) throw new Error(`[${label}] Không tìm thấy phiên trình duyệt cho profile ${profile.name}.`);

    let page = context.pages().find(p => !p.isClosed() && isServiceUrl(platform, p.url()));
    if (!page) page = await context.newPage();

    this.event('info', `[${label}] Kiểm tra phiên đăng nhập trên profile ${profile.name}…`, { stage: 'publish.preflight', platform });
    const session = await adapter.checkSession(page, { navigate: true });
    if (!session.ok) {
      const err = new Error(`[${label}] ${session.message || 'Chưa sẵn sàng đăng nhập.'}`);
      err.code = session.code;
      throw err;
    }
    this.event('info', `[${label}] Đã xác nhận phiên đăng nhập${session.account ? ` (${session.account})` : ''}.`, { stage: 'publish.preflight.ok', platform });

    this.run.publishedByPlatform ||= {};
    let processedThisSession = 0;

    while (!this.run.pauseRequested) {
      const item = this.run.items.find(i => i.platform === platform && i.status === 'queued');
      if (!item) break;

      const outsideMs = msUntilActiveWindow(this.run.pacing?.activeWindow);
      if (outsideMs > 0) {
        await this.waitWithCountdown({
          platform,
          seconds: Math.ceil(outsideMs / 1000),
          kind: 'active_window',
          reason: `Ngoài khung giờ hoạt động (${this.run.pacing.activeWindow.start}–${this.run.pacing.activeWindow.end})`,
          nextItemId: item.id
        });
      }

      if (processedThisSession > 0 || (Number.isFinite(item.waitBeforeSec) && item.waitBeforeSec > 0)) {
        const delayPlan = computeNextVideoDelaySec({
          publishedCount: this.run.publishedByPlatform[platform] || 0,
          pacing: this.run.pacing,
          waitBeforeSec: item.waitBeforeSec
        });
        if (delayPlan.seconds > 0) {
          await this.waitWithCountdown({
            platform,
            seconds: delayPlan.seconds,
            kind: delayPlan.kind,
            reason: delayPlan.reason,
            nextItemId: item.id
          });
        }
      }

      if (this.run.pauseRequested) break;

      item.status = 'running';
      item.stage = 'starting';
      item.profileId = profile.id;
      item.profileName = profile.name;
      item.detail = `[${label}] Đang chuẩn bị đăng…`;
      item.error = null;
      item.startedAt = new Date().toISOString();
      this.syncPrimaryWaitState();
      this.save();

      this.event('info', `[${label}] Bắt đầu xử lý ${item.id}: ${item.title}`, {
        itemId: item.id,
        platform,
        stage: 'publish.item.start'
      });

      try {
        if (page.isClosed()) page = await context.newPage();
        const autoSchedActive = (platform === 'tiktok' && this.run.tiktokSchedule?.enabled)
          || (platform === 'youtube' && this.run.youtubeSchedule?.enabled)
          || (platform === 'facebook' && this.run.facebookSchedule?.enabled);
        const effectiveOverride = (this.run.publishModeOverride === 'post' && autoSchedActive)
          ? null
          : this.run.publishModeOverride;
        const result = await adapter.publishVideo(
          page,
          item,
          {
            pacing: this.run.pacing,
            publishModeOverride: effectiveOverride,
            discardOnDryRun: this.run.discardOnDryRun
          },
          {
            shouldStop: () => Boolean(this.run.pauseRequested),
            report: (stage, message) => {
              item.stage = stage;
              item.detail = message;
              this.event('info', `[${label}] ${message}`, { itemId: item.id, platform, stage });
            },
            onTick: tick => {
              item.detail = `[${label}] Đang xem lại trước khi đăng (${tick.remainingSec}s)…`;
            }
          }
        );

        item.status = 'completed';
        item.stage = 'completed';
        item.result = result;
        item.detail = result.mode === 'dry_run'
          ? `Hoàn tất chạy thử trên ${label} (chưa đăng thật)`
          : result.mode === 'draft'
            ? `Đã lưu bản nháp trên ${label}`
            : result.mode === 'schedule'
              ? `Đã lên lịch trên ${label}${result.appliedSchedule ? ` (${result.appliedSchedule.appliedTime} · ${result.appliedSchedule.appliedDate})` : item.scheduledDisplay ? ` (${item.scheduledDisplay})` : ''}`
              : `Đã đăng thành công lên ${label}${result.videoUrl ? ` · ${result.videoUrl}` : ''}`;
        item.finishedAt = new Date().toISOString();
        this.run.publishedCount = (this.run.publishedCount || 0) + 1;
        this.run.publishedByPlatform[platform] = (this.run.publishedByPlatform[platform] || 0) + 1;
        processedThisSession++;
        this.event('info', `[${label}] Hoàn tất ${item.id}: ${item.detail}`, { itemId: item.id, platform, stage: 'publish.item.done' });
        this.save();
      } catch (err) {
        if (err?.code === STOP_CODE) {
          item.status = 'queued';
          item.stage = 'paused';
          item.detail = 'Tạm dừng trước khi gửi bài';
          this.save();
          throw err;
        }
        if (['CAPTCHA_REQUIRED', 'TIKTOK_LOGIN_REQUIRED', 'YOUTUBE_LOGIN_REQUIRED', 'FACEBOOK_LOGIN_REQUIRED'].includes(err?.code)) {
          item.status = 'interrupted';
          item.stage = 'blocked';
          item.error = err.message;
          item.detail = err.message;
          this.save();
          throw err;
        }
        item.status = 'failed';
        item.stage = 'failed';
        item.error = err.message;
        item.detail = err.message;
        item.finishedAt = new Date().toISOString();
        processedThisSession++;
        this.event('error', `[${label}] Lỗi ${item.id}: ${err.message}`, { itemId: item.id, platform, stage: 'publish.item.failed' });
        this.save();
      }
    }
  }

  async execute() {
    const activePlatforms = [...new Set(this.run.items.filter(i => i.status === 'queued').map(i => i.platform))];
    if (!activePlatforms.length) {
      this.finalizeRunStatus();
      return;
    }

    // Group by browser profileId: different profiles run concurrently; same profile runs sequentially to avoid tab conflicts
    const byProfile = new Map();
    for (const platform of activePlatforms) {
      const pid = this.resolveProfile(this.run.profiles?.[platform]?.id || this.run.profileId).id;
      if (!byProfile.has(pid)) byProfile.set(pid, []);
      byProfile.get(pid).push(platform);
    }

    const errors = [];
    await Promise.all(
      [...byProfile.values()].map(async groupPlatforms => {
        for (const platform of groupPlatforms) {
          if (this.run.pauseRequested) break;
          try {
            await this.runPlatformQueue(platform);
          } catch (err) {
            if (err?.code === STOP_CODE) return;
            errors.push(err);
          }
        }
      })
    );

    if (errors.length) {
      throw errors[0];
    }
    this.finalizeRunStatus();
  }

  finalizeRunStatus() {
    if (!this.run) return;
    const hasPending = this.run.items.some(i => ['queued', 'interrupted'].includes(i.status));
    if (this.run.pauseRequested || hasPending) {
      this.run.status = 'paused';
      this.event('info', 'Hàng đợi đang tạm dừng.', { stage: 'publish.paused' });
    } else if (this.run.items.some(i => ['failed', 'skipped'].includes(i.status))) {
      this.run.status = 'completed_with_errors';
      this.event('warning', 'Đã xử lý hết danh sách (có video lỗi hoặc bỏ qua).', { stage: 'publish.done' });
    } else {
      this.run.status = 'completed';
      this.event('info', 'Đã hoàn tất toàn bộ danh sách đăng đa kênh.', { stage: 'publish.done' });
    }
    this.run.waitState = null;
    this.run.waitStates = {};
    this.save();
  }
}

module.exports = {
  PublishRunner,
  PLATFORM_META
};
