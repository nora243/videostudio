const fs = require('node:fs');
const path = require('node:path');
const {
  DEFAULT_TIKTOK_SCHEDULE,
  DEFAULT_YOUTUBE_SCHEDULE,
  DEFAULT_FACEBOOK_SCHEDULE,
  normalizeScheduleConfig,
  applyAutoScheduleToItems
} = require('./tiktok-schedule.cjs');

const SUPPORTED_PLATFORMS = ['tiktok', 'youtube', 'facebook'];
const ACTIVE_PLATFORMS = ['tiktok', 'youtube', 'facebook'];
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.webm', '.m4v', '.avi', '.wmv', '.mpg', '.mpeg']);
const VISIBILITIES = new Set(['public', 'unlisted', 'friends', 'private']);
const PUBLISH_MODES = new Set(['post', 'draft', 'schedule', 'dry_run']);

const PACING_PRESETS = {
  fast_safe: {
    preset: 'fast_safe',
    label: 'Nhanh vừa phải (test / đăng nhanh)',
    delayBetweenVideosSec: [60, 150],
    typingDelayMs: [30, 80],
    actionDelayMs: [500, 1400],
    reviewBeforePostSec: [3, 6],
    longBreakEvery: 5,
    longBreakSec: [180, 360],
    activeWindow: { enabled: false, start: '08:00', end: '23:00' }
  },
  natural: {
    preset: 'natural',
    label: 'Tự nhiên như thao tác tay (Khuyên dùng)',
    delayBetweenVideosSec: [180, 420],
    typingDelayMs: [45, 130],
    actionDelayMs: [900, 2600],
    reviewBeforePostSec: [4, 10],
    longBreakEvery: 4,
    longBreakSec: [600, 1200],
    activeWindow: { enabled: false, start: '08:00', end: '23:00' }
  },
  cautious: {
    preset: 'cautious',
    label: 'Cẩn trọng (kênh mới / đăng dày)',
    delayBetweenVideosSec: [420, 900],
    typingDelayMs: [60, 160],
    actionDelayMs: [1500, 3800],
    reviewBeforePostSec: [8, 16],
    longBreakEvery: 3,
    longBreakSec: [1200, 2100],
    activeWindow: { enabled: false, start: '08:00', end: '23:00' }
  }
};

function normalizeRange(value, fallback, { min = 0, max = 86400, integer = true } = {}) {
  if (value === undefined || value === null) return [...fallback];
  let lo, hi;
  if (typeof value === 'number' && Number.isFinite(value)) {
    lo = value;
    hi = value;
  } else if (Array.isArray(value) && value.length === 2) {
    lo = Number(value[0]);
    hi = Number(value[1]);
  } else {
    throw new Error('Khoảng thời gian phải là số hoặc mảng [min, max].');
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new Error('Khoảng thời gian không hợp lệ.');
  if (lo < min || hi > max || lo > hi) throw new Error(`Khoảng thời gian phải nằm trong [${min}, ${max}] và min <= max.`);
  return integer ? [Math.round(lo), Math.round(hi)] : [lo, hi];
}

function normalizeClock(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const s = String(value).trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) throw new Error(`Giờ hoạt động không hợp lệ (${s}). Dùng định dạng HH:mm, ví dụ 08:00.`);
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) throw new Error(`Giờ hoạt động ngoài phạm vi (${s}).`);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function normalizePacing(raw = {}) {
  const presetKey = typeof raw?.preset === 'string' && PACING_PRESETS[raw.preset] ? raw.preset : 'natural';
  const base = PACING_PRESETS[presetKey];
  const preset = raw?.preset === 'custom' ? 'custom' : presetKey;
  const longBreakEvery = raw?.longBreakEvery === undefined || raw?.longBreakEvery === null
    ? base.longBreakEvery
    : Math.max(0, Math.min(100, Math.round(Number(raw.longBreakEvery))));
  if (!Number.isFinite(longBreakEvery)) throw new Error('longBreakEvery phải là số nguyên >= 0.');
  const activeWindow = {
    enabled: Boolean(raw?.activeWindow?.enabled ?? base.activeWindow.enabled),
    start: normalizeClock(raw?.activeWindow?.start, base.activeWindow.start),
    end: normalizeClock(raw?.activeWindow?.end, base.activeWindow.end)
  };
  return {
    preset,
    delayBetweenVideosSec: normalizeRange(raw?.delayBetweenVideosSec, base.delayBetweenVideosSec, { min: 0, max: 86400 }),
    typingDelayMs: normalizeRange(raw?.typingDelayMs, base.typingDelayMs, { min: 10, max: 2000 }),
    actionDelayMs: normalizeRange(raw?.actionDelayMs, base.actionDelayMs, { min: 100, max: 30000 }),
    reviewBeforePostSec: normalizeRange(raw?.reviewBeforePostSec, base.reviewBeforePostSec, { min: 0, max: 300 }),
    longBreakEvery,
    longBreakSec: normalizeRange(raw?.longBreakSec, base.longBreakSec, { min: 0, max: 86400 }),
    activeWindow
  };
}

function normalizeHashtags(list) {
  if (!list) return [];
  const raw = Array.isArray(list) ? list : String(list).split(/[\s,;]+/);
  const seen = new Set();
  const out = [];
  for (const token of raw) {
    const clean = String(token || '').trim().replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

function normalizeTags(list, maxTotalChars = 480) {
  if (!list) return [];
  const raw = Array.isArray(list) ? list : String(list).split(/[,;\n]+/);
  const seen = new Set();
  const out = [];
  let total = 0;
  for (const item of raw) {
    const clean = String(item || '').trim().replace(/[<>]/g, '');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    if (total + clean.length + 1 > maxTotalChars) break;
    seen.add(key);
    out.push(clean);
    total += clean.length + 1;
  }
  return out;
}

function buildCaption(description, hashtags = []) {
  const desc = String(description || '').trim();
  const existing = new Set((desc.match(/#([\p{L}\p{N}_]+)/gu) || []).map(h => h.slice(1).toLowerCase()));
  const extra = normalizeHashtags(hashtags).filter(tag => !existing.has(tag.toLowerCase()));
  return {
    text: desc,
    hashtags: extra,
    fullPreview: [desc, extra.map(h => '#' + h).join(' ')].filter(Boolean).join(desc ? ' ' : '')
  };
}

function buildYouTubeTitle(rawTitle, { autoAddShortsTag = true } = {}) {
  let title = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (autoAddShortsTag && !/#shorts\b/i.test(title) && title.length + 8 <= 100) {
    title = `${title} #Shorts`.trim();
  }
  if (title.length > 100) {
    title = title.slice(0, 100).trim();
  }
  return title;
}

function buildYouTubeDescription(description, hashtags = [], { autoAddShortsTag = true } = {}) {
  const tags = normalizeHashtags(hashtags);
  const desc = String(description || '').trim();
  const hasShorts = /#shorts\b/i.test(desc) || tags.some(t => t.toLowerCase() === 'shorts');
  const finalTags = autoAddShortsTag && !hasShorts ? [...tags, 'Shorts'] : tags;
  const cap = buildCaption(desc, finalTags);
  const full = [cap.text, cap.hashtags.map(h => '#' + h).join(' ')].filter(Boolean).join(cap.text ? '\n\n' : '');
  return full.slice(0, 5000);
}

function normalizePlatformList(value, fallback = ['tiktok']) {
  if (value === undefined || value === null || value === '') return [...fallback];
  const raw = Array.isArray(value) ? value : [value];
  const out = [];
  for (const item of raw) {
    const p = String(item || '').trim().toLowerCase();
    if (!p) continue;
    if (!SUPPORTED_PLATFORMS.includes(p)) {
      throw new Error(`Nền tảng không hợp lệ: "${p}". Hỗ trợ: ${SUPPORTED_PLATFORMS.join(', ')}.`);
    }
    if (!out.includes(p)) out.push(p);
  }
  if (!out.length) throw new Error('Cần chọn ít nhất một nền tảng (tiktok, youtube).');
  return out;
}

function normalizeProfilesMap(raw, defaultPlatforms) {
  const map = { tiktok: null, youtube: null, facebook: null };
  if (raw?.profiles && typeof raw.profiles === 'object' && !Array.isArray(raw.profiles)) {
    for (const p of SUPPORTED_PLATFORMS) {
      if (typeof raw.profiles[p] === 'string' && raw.profiles[p].trim()) {
        map[p] = raw.profiles[p].trim();
      }
    }
  }
  if (typeof raw?.profile === 'string' && raw.profile.trim()) {
    const fallbackProfile = raw.profile.trim();
    for (const p of defaultPlatforms) {
      if (!map[p]) map[p] = fallbackProfile;
    }
  }
  return map;
}

function normalizeScheduleAt(value) {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value).trim();
  const isoLike = /^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(:\d{2})?$/.test(s) ? s.replace(/\s+/, 'T') : s;
  const date = new Date(isoLike);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`scheduleAt không hợp lệ ("${s}"). Dùng dạng "YYYY-MM-DD HH:mm", ví dụ "2026-12-20 19:30".`);
  }
  return date.toISOString();
}

function validateVideoFile(filePath, baseDirectory, { checkFileExists = true } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error('Thiếu đường dẫn video (videoPath).');
  }
  const resolved = path.isAbsolute(filePath.trim())
    ? path.normalize(filePath.trim())
    : path.resolve(baseDirectory || '.', filePath.trim());
  const ext = path.extname(resolved).toLowerCase();
  if (!VIDEO_EXTENSIONS.has(ext)) {
    throw new Error(`Định dạng video không được hỗ trợ (${ext || 'không có đuôi'}). Dùng MP4, MOV, MKV hoặc WebM.`);
  }
  let sizeBytes = null;
  if (checkFileExists) {
    if (!fs.existsSync(resolved)) throw new Error(`Không tìm thấy file video: ${resolved}`);
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) throw new Error(`Đường dẫn không phải file: ${resolved}`);
    if (stat.size <= 0) throw new Error(`File video rỗng (0 byte): ${resolved}`);
    sizeBytes = stat.size;
  }
  return { filePath: resolved, fileName: path.basename(resolved), sizeBytes };
}

function mapVisibilityForPlatform(visibility, platform) {
  if (platform === 'tiktok') {
    return visibility === 'unlisted' ? 'private' : visibility;
  }
  if (platform === 'youtube') {
    return visibility === 'friends' ? 'unlisted' : visibility;
  }
  return visibility;
}

function validatePublishInput(raw, { baseDirectory = '.', checkFileExists = true } = {}) {
  const errors = [];
  const warnings = [];
  const items = [];
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      errors: ['File JSON không hợp lệ.'],
      warnings,
      items,
      platform: 'tiktok',
      platforms: ['tiktok'],
      profiles: { tiktok: null, youtube: null, facebook: null },
      pacing: normalizePacing({})
    };
  }
  if (raw.version !== undefined && raw.version !== 1) {
    errors.push('File JSON phải có version: 1.');
  }

  let defaultPlatforms = ['tiktok'];
  try {
    defaultPlatforms = normalizePlatformList(raw.platforms ?? raw.platform ?? ['tiktok']);
  } catch (e) {
    errors.push(e.message);
  }
  const profilesMap = normalizeProfilesMap(raw, defaultPlatforms);

  let pacing;
  try {
    pacing = normalizePacing(raw.pacing || {});
  } catch (e) {
    errors.push('pacing: ' + e.message);
    pacing = normalizePacing({});
  }

  let tiktokSchedule = { ...DEFAULT_TIKTOK_SCHEDULE };
  try {
    const rawSched = raw.tiktokSchedule || raw.schedule?.tiktok || raw.defaults?.tiktok?.schedule || null;
    if (rawSched) tiktokSchedule = normalizeScheduleConfig(rawSched, { platform: 'tiktok' });
  } catch (e) {
    errors.push('tiktokSchedule: ' + e.message);
  }

  let youtubeSchedule = { ...DEFAULT_YOUTUBE_SCHEDULE };
  try {
    const rawYtSched = raw.youtubeSchedule || raw.schedule?.youtube || raw.defaults?.youtube?.schedule || null;
    if (rawYtSched) youtubeSchedule = normalizeScheduleConfig(rawYtSched, { platform: 'youtube' });
  } catch (e) {
    errors.push('youtubeSchedule: ' + e.message);
  }

  let facebookSchedule = { ...DEFAULT_FACEBOOK_SCHEDULE };
  try {
    const rawFbSched = raw.facebookSchedule || raw.schedule?.facebook || raw.defaults?.facebook?.schedule || null;
    if (rawFbSched) facebookSchedule = normalizeScheduleConfig(rawFbSched, { platform: 'facebook' });
  } catch (e) {
    errors.push('facebookSchedule: ' + e.message);
  }

  const defaults = raw.defaults && typeof raw.defaults === 'object' ? raw.defaults : {};
  const defaultYoutube = defaults.youtube && typeof defaults.youtube === 'object' ? defaults.youtube : {};
  const defaultTiktok = defaults.tiktok && typeof defaults.tiktok === 'object' ? defaults.tiktok : {};
  const defaultFacebook = defaults.facebook && typeof defaults.facebook === 'object' ? defaults.facebook : {};

  const defaultPublishMode = String(defaults.publishMode || 'post').trim().toLowerCase();
  if (!PUBLISH_MODES.has(defaultPublishMode)) {
    errors.push(`defaults.publishMode phải là một trong: ${[...PUBLISH_MODES].join(', ')}.`);
  }
  const defaultVisibility = String(defaults.visibility || 'public').trim().toLowerCase();
  if (!VISIBILITIES.has(defaultVisibility)) {
    errors.push('defaults.visibility phải là một trong: public, unlisted, friends, private.');
  }
  const defaultHashtags = normalizeHashtags(defaults.hashtags || []);

  const list = Array.isArray(raw.videos) ? raw.videos : Array.isArray(raw.items) ? raw.items : null;
  if (!list || !list.length) {
    errors.push('Thiếu danh sách "videos" (cần ít nhất 1 video).');
    return {
      ok: false,
      errors,
      warnings,
      items,
      videoCount: 0,
      platform: defaultPlatforms[0],
      platforms: defaultPlatforms,
      profile: profilesMap[defaultPlatforms[0]] || null,
      profiles: profilesMap,
      pacing
    };
  }
  if (list.length > 500) {
    errors.push('Tối đa 500 video trong một file JSON.');
  }

  const seenVideoIds = new Set();
  const presentPlatforms = new Set();

  for (const [index, entry] of list.entries()) {
    const label = `Video ${index + 1}${entry?.id ? ` (${entry.id})` : ''}: `;
    try {
      if (!entry || typeof entry !== 'object') throw new Error('Mục video phải là object JSON.');
      const rawId = entry.id ? String(entry.id).trim() : `video-${String(index + 1).padStart(3, '0')}`;
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(rawId)) {
        throw new Error('id chỉ gồm chữ không dấu, số, gạch dưới hoặc gạch ngang (tối đa 80 ký tự).');
      }
      if (seenVideoIds.has(rawId.toLowerCase())) throw new Error(`id bị trùng: ${rawId}`);
      seenVideoIds.add(rawId.toLowerCase());

      const targetPlatforms = normalizePlatformList(entry.platforms ?? entry.platform, defaultPlatforms);
      const rawPath = entry.videoPath ?? entry.path ?? entry.file;
      const videoInfo = validateVideoFile(rawPath, baseDirectory, { checkFileExists });

      const baseTitle = String(entry.title || path.basename(videoInfo.fileName, path.extname(videoInfo.fileName))).trim().slice(0, 200);
      const baseDescription = String(entry.description ?? entry.caption ?? '').trim();
      const baseHashtags = normalizeHashtags([
        ...(entry.inheritDefaultHashtags === false ? [] : defaultHashtags),
        ...(Array.isArray(entry.hashtags) ? entry.hashtags : entry.hashtags ? String(entry.hashtags).split(/[\s,;]+/) : [])
      ]);

      let baseWaitBeforeSec = null;
      if (entry.waitBeforeSec !== undefined && entry.waitBeforeSec !== null && entry.waitBeforeSec !== '') {
        baseWaitBeforeSec = Number(entry.waitBeforeSec);
        if (!Number.isFinite(baseWaitBeforeSec) || baseWaitBeforeSec < 0 || baseWaitBeforeSec > 86400) {
          throw new Error('waitBeforeSec phải từ 0 đến 86400 giây.');
        }
      }

      const ytCfg = entry.youtube && typeof entry.youtube === 'object' ? entry.youtube : {};
      const ttCfg = entry.tiktok && typeof entry.tiktok === 'object' ? entry.tiktok : {};
      const fbCfg = entry.facebook && typeof entry.facebook === 'object' ? entry.facebook : {};

      for (const platform of targetPlatforms) {
        presentPlatforms.add(platform);
        if (!ACTIVE_PLATFORMS.includes(platform)) {
          warnings.push(`${label}Nền tảng "${platform}" đang chờ tích hợp (hiện hỗ trợ tự động TikTok và YouTube Shorts).`);
        }

        const pOverride = platform === 'youtube' ? ytCfg : platform === 'tiktok' ? ttCfg : fbCfg;
        const pDefaults = platform === 'youtube' ? defaultYoutube : platform === 'tiktok' ? defaultTiktok : defaultFacebook;

        const publishMode = String(pOverride.publishMode ?? entry.publishMode ?? pDefaults.publishMode ?? defaultPublishMode).trim().toLowerCase();
        if (!PUBLISH_MODES.has(publishMode)) {
          throw new Error(`[${platform}] publishMode phải là post, draft, schedule hoặc dry_run.`);
        }
        const scheduleAt = normalizeScheduleAt(pOverride.scheduleAt ?? entry.scheduleAt);
        const autoSchedEnabled = (platform === 'tiktok' && tiktokSchedule.enabled)
          || (platform === 'youtube' && youtubeSchedule.enabled)
          || (platform === 'facebook' && facebookSchedule.enabled);
        if (publishMode === 'schedule' && !scheduleAt && !autoSchedEnabled) {
          throw new Error(`[${platform}] Chế độ schedule yêu cầu trường scheduleAt (ví dụ "2026-12-20 19:30") hoặc bật ${platform}Schedule.`);
        }

        const rawVis = String(pOverride.visibility ?? entry.visibility ?? pDefaults.visibility ?? defaultVisibility).trim().toLowerCase();
        if (!VISIBILITIES.has(rawVis)) {
          throw new Error(`[${platform}] visibility phải là public, unlisted, friends hoặc private.`);
        }
        const visibility = mapVisibilityForPlatform(rawVis, platform);

        const descInput = pOverride.description !== undefined && pOverride.description !== null
          ? String(pOverride.description).trim()
          : baseDescription;
        const tagsInput = pOverride.hashtags !== undefined && pOverride.hashtags !== null
          ? normalizeHashtags(pOverride.hashtags)
          : baseHashtags;

        const aiGenerated = Boolean(pOverride.aiGenerated ?? pOverride.alteredContent ?? entry.aiGenerated ?? pDefaults.aiGenerated ?? defaults.aiGenerated ?? false);
        const allowComment = Boolean(pOverride.allowComment ?? entry.allowComment ?? pDefaults.allowComment ?? defaults.allowComment ?? true);
        const allowReuse = Boolean(pOverride.allowReuse ?? entry.allowReuse ?? pDefaults.allowReuse ?? defaults.allowReuse ?? true);
        const discloseContent = Boolean(pOverride.discloseContent ?? entry.discloseContent ?? pDefaults.discloseContent ?? defaults.discloseContent ?? false);
        const waitForChecks = Boolean(pOverride.waitForChecks ?? entry.waitForChecks ?? pDefaults.waitForChecks ?? defaults.waitForChecks ?? true);
        const maxChecksWaitSec = Math.max(10, Math.min(600, Number(pOverride.maxChecksWaitSec ?? entry.maxChecksWaitSec ?? pDefaults.maxChecksWaitSec ?? defaults.maxChecksWaitSec ?? 90) || 90));
        const location = String(pOverride.location ?? entry.location ?? defaults.location ?? '').trim().slice(0, 120);

        let title = baseTitle;
        let captionText = descInput;
        let captionHashtags = tagsInput;
        let captionPreview = '';
        let youtubeData = {};

        if (platform === 'youtube') {
          const autoAddShortsTag = Boolean(ytCfg.autoAddShortsTag ?? defaultYoutube.autoAddShortsTag ?? true);
          title = buildYouTubeTitle(ytCfg.title || baseTitle, { autoAddShortsTag });
          captionPreview = buildYouTubeDescription(descInput, tagsInput, { autoAddShortsTag });
          captionText = captionPreview;
          const ytTags = normalizeTags([
            ...(Array.isArray(defaultYoutube.tags) ? defaultYoutube.tags : []),
            ...(Array.isArray(ytCfg.tags) ? ytCfg.tags : []),
            ...(!defaultYoutube.tags?.length && !ytCfg.tags?.length ? tagsInput : [])
          ]);
          youtubeData = {
            title,
            description: captionPreview,
            tags: ytTags,
            madeForKids: Boolean(ytCfg.madeForKids ?? defaultYoutube.madeForKids ?? false),
            alteredContent: Boolean(ytCfg.alteredContent ?? aiGenerated),
            autoAddShortsTag
          };
          if (!title) throw new Error('[youtube] Thiếu tiêu đề video (title).');
        } else {
          const cap = buildCaption(descInput, tagsInput);
          captionText = cap.text;
          captionHashtags = cap.hashtags;
          captionPreview = cap.fullPreview;
          if (!captionPreview) warnings.push(`${label}[${platform}] Mô tả và hashtag đều trống.`);
          if (platform === 'tiktok' && captionPreview.length > 4000) {
            throw new Error(`[tiktok] Mô tả + hashtag vượt giới hạn 4000 ký tự (${captionPreview.length}).`);
          }
        }

        const taskId = targetPlatforms.length > 1 ? `${rawId}::${platform}` : rawId;
        items.push({
          id: taskId,
          videoId: rawId,
          platform,
          videoPath: videoInfo.filePath,
          fileName: videoInfo.fileName,
          sizeBytes: videoInfo.sizeBytes,
          title,
          description: captionText,
          hashtags: captionHashtags,
          captionPreview,
          publishMode,
          scheduleAt,
          visibility,
          allowComment,
          allowReuse,
          aiGenerated,
          discloseContent,
          waitForChecks,
          maxChecksWaitSec,
          location,
          waitBeforeSec: baseWaitBeforeSec,
          tiktok: structuredClone(ttCfg),
          youtube: youtubeData,
          facebook: {
            reel: Boolean(fbCfg.reel ?? defaultFacebook.reel ?? true),
            pageName: String(fbCfg.pageName ?? defaultFacebook.pageName ?? 'Xưởng Gấu Bông').trim(),
            assetId: String(fbCfg.assetId ?? defaultFacebook.assetId ?? '392477331111007').trim(),
            tags: normalizeTags([
              ...(Array.isArray(defaultFacebook.tags) ? defaultFacebook.tags : []),
              ...(Array.isArray(fbCfg.tags) ? fbCfg.tags : [])
            ])
          }
        });
      }
    } catch (e) {
      errors.push(label + e.message);
    }
  }

  if (tiktokSchedule.enabled && items.some(i => i.platform === 'tiktok')) {
    try {
      applyAutoScheduleToItems(items, tiktokSchedule, { platform: 'tiktok', overwriteExisting: false });
    } catch (e) {
      errors.push('tiktokSchedule: ' + e.message);
    }
  }
  if (youtubeSchedule.enabled && items.some(i => i.platform === 'youtube')) {
    try {
      applyAutoScheduleToItems(items, youtubeSchedule, { platform: 'youtube', overwriteExisting: false });
    } catch (e) {
      errors.push('youtubeSchedule: ' + e.message);
    }
  }
  if (facebookSchedule.enabled && items.some(i => i.platform === 'facebook')) {
    try {
      applyAutoScheduleToItems(items, facebookSchedule, { platform: 'facebook', overwriteExisting: false });
    } catch (e) {
      errors.push('facebookSchedule: ' + e.message);
    }
  }

  const allPlatforms = [...presentPlatforms];
  return {
    ok: errors.length === 0,
    errors,
    warnings,
    videoCount: list.length,
    platform: allPlatforms[0] || defaultPlatforms[0] || 'tiktok',
    platforms: allPlatforms.length ? allPlatforms : defaultPlatforms,
    profile: profilesMap[defaultPlatforms[0]] || null,
    profiles: profilesMap,
    pacing,
    tiktokSchedule,
    youtubeSchedule,
    facebookSchedule,
    defaults: {
      publishMode: defaultPublishMode,
      visibility: defaultVisibility,
      allowComment: Boolean(defaults.allowComment ?? true),
      allowReuse: Boolean(defaults.allowReuse ?? true),
      aiGenerated: Boolean(defaults.aiGenerated ?? false),
      waitForChecks: Boolean(defaults.waitForChecks ?? true),
      maxChecksWaitSec: Math.max(10, Math.min(600, Number(defaults.maxChecksWaitSec ?? 90) || 90)),
      hashtags: defaultHashtags,
      youtube: {
        madeForKids: Boolean(defaultYoutube.madeForKids ?? false),
        alteredContent: Boolean(defaultYoutube.alteredContent ?? defaults.aiGenerated ?? false),
        autoAddShortsTag: Boolean(defaultYoutube.autoAddShortsTag ?? true),
        tags: normalizeTags(defaultYoutube.tags || [])
      }
    },
    items
  };
}

function samplePublishInput({
  platforms = ['tiktok', 'youtube', 'facebook'],
  profiles = { tiktok: 'hunterhearshort@gmail.com', youtube: 'hoangson.hut@gmail.com', facebook: 'hoangson.hut@gmail.com' }
} = {}) {
  const list = Array.isArray(platforms) && platforms.length ? platforms : ['tiktok', 'youtube', 'facebook'];
  return {
    version: 1,
    platforms: list,
    profiles: {
      tiktok: profiles?.tiktok || 'hunterhearshort@gmail.com',
      youtube: profiles?.youtube || 'hoangson.hut@gmail.com',
      facebook: profiles?.facebook || 'hoangson.hut@gmail.com'
    },
    pacing: {
      preset: 'natural',
      delayBetweenVideosSec: [180, 420],
      typingDelayMs: [45, 130],
      actionDelayMs: [900, 2600],
      reviewBeforePostSec: [4, 10],
      longBreakEvery: 4,
      longBreakSec: [600, 1200],
      activeWindow: {
        enabled: false,
        start: '08:00',
        end: '23:00'
      }
    },
    tiktokSchedule: {
      enabled: false,
      maxPerDay: 4,
      slots: ['08:00', '12:00', '16:00', '20:00'],
      startDate: null
    },
    youtubeSchedule: {
      enabled: false,
      maxPerDay: 6,
      slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
      startDate: null
    },
    facebookSchedule: {
      enabled: false,
      maxPerDay: 6,
      slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
      startDate: null
    },
    defaults: {
      publishMode: 'post',
      visibility: 'public',
      allowComment: true,
      allowReuse: true,
      aiGenerated: false,
      discloseContent: false,
      waitForChecks: true,
      maxChecksWaitSec: 90,
      hashtags: ['xuhuong', 'haihuoc', 'shorts'],
      youtube: {
        madeForKids: false,
        alteredContent: false,
        autoAddShortsTag: true,
        tags: ['phim ngắn', 'hài hước', 'shorts']
      },
      facebook: {
        reel: true,
        pageName: 'Xưởng Gấu Bông',
        assetId: '392477331111007'
      }
    },
    videos: [
      {
        id: 'video-01',
        videoPath: 'E:\\Tools\\ComfyColab\\outputs\\pv_11_doi_dep_to_ong\\pv_11_doi_dep_to_ong_vietsub_full.mp4',
        title: 'Đôi dép tổ ong huyền thoại',
        description: 'Ai từng gắn bó với đôi dép tổ ong huyền thoại này điểm danh ngay nhé! Kỷ niệm tuổi thơ khó quên.',
        hashtags: ['doideptoong', 'tuoitho', 'hoainiem'],
        platforms: list,
        publishMode: 'post',
        visibility: 'public',
        aiGenerated: false,
        tiktok: {},
        youtube: {
          tags: ['đôi dép tổ ong', 'tuổi thơ', 'hoài niệm'],
          madeForKids: false
        },
        facebook: {
          reel: true
        }
      },
      {
        id: 'video-02',
        videoPath: 'E:\\Tools\\ComfyColab\\outputs\\pv_11_doi_dep_to_ong\\PV11_SHOT_01.mp4',
        title: 'Ví dụ đăng nháp hoặc chạy thử',
        description: 'Có thể dùng chung 1 file JSON cho cả TikTok và YouTube Shorts, hoặc ghi đè riêng từng kênh trong object tiktok/youtube.',
        hashtags: ['storytime', 'hoainiem'],
        publishMode: 'draft',
        visibility: 'public'
      }
    ]
  };
}

module.exports = {
  SUPPORTED_PLATFORMS,
  ACTIVE_PLATFORMS,
  PACING_PRESETS,
  normalizePacing,
  normalizeHashtags,
  normalizeTags,
  buildCaption,
  buildYouTubeTitle,
  buildYouTubeDescription,
  validatePublishInput,
  samplePublishInput
};
