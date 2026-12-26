const DEFAULT_TIKTOK_SCHEDULE = {
  enabled: false,
  maxPerDay: 4,
  slots: ['08:00', '12:00', '16:00', '20:00'],
  startDate: null,
  minLeadMinutes: 20,
  maxDaysAhead: 10
};

const DEFAULT_YOUTUBE_SCHEDULE = {
  enabled: false,
  maxPerDay: 6,
  slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
  startDate: null,
  minLeadMinutes: 20,
  maxDaysAhead: 365
};

const DEFAULT_FACEBOOK_SCHEDULE = {
  enabled: false,
  maxPerDay: 6,
  slots: ['08:00', '11:00', '14:00', '17:00', '20:00', '23:00'],
  startDate: null,
  minLeadMinutes: 25,
  maxDaysAhead: 29
};

function defaultScheduleForPlatform(platform = 'tiktok') {
  if (platform === 'youtube') return DEFAULT_YOUTUBE_SCHEDULE;
  if (platform === 'facebook') return DEFAULT_FACEBOOK_SCHEDULE;
  return DEFAULT_TIKTOK_SCHEDULE;
}

function parseSlotClock(value, { minuteStep = 5, platformLabel = 'TikTok Studio' } = {}) {
  const s = String(value || '').trim();
  const m = /^(\d{1,2})(?::(\d{2})|h(\d{2})?)?$/i.exec(s);
  if (!m) throw new Error(`Khung giờ không hợp lệ: "${s}". Dùng dạng HH:mm (ví dụ 08:00, 11:00, 14:00).`);
  const hh = Number(m[1]);
  const mm = m[2] !== undefined ? Number(m[2]) : m[3] !== undefined ? Number(m[3]) : 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw new Error(`Khung giờ ngoài phạm vi 00:00–23:59: "${s}".`);
  }
  if (minuteStep > 1 && mm % minuteStep !== 0) {
    throw new Error(`${platformLabel} chỉ cho chọn phút chia hết cho ${minuteStep} (00, ${String(minuteStep).padStart(2, '0')}…); khung giờ "${s}" không hợp lệ.`);
  }
  return {
    hh,
    mm,
    minutes: hh * 60 + mm,
    label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  };
}

function normalizeSlots(rawSlots, fallback = DEFAULT_TIKTOK_SCHEDULE.slots, options = {}) {
  const input = rawSlots === undefined || rawSlots === null
    ? fallback
    : Array.isArray(rawSlots)
      ? rawSlots
      : String(rawSlots).split(/[,;\s]+/).filter(Boolean);
  if (!input.length) throw new Error('Cần ít nhất 1 khung giờ đăng trong ngày.');
  const seen = new Set();
  const parsed = [];
  for (const token of input) {
    const p = parseSlotClock(token, options);
    if (seen.has(p.label)) continue;
    seen.add(p.label);
    parsed.push(p);
  }
  parsed.sort((a, b) => a.minutes - b.minutes);
  return parsed.map(p => p.label);
}

function normalizeStartDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    throw new Error(`Ngày bắt đầu không hợp lệ ("${s}"). Dùng dạng YYYY-MM-DD, ví dụ 2026-12-16.`);
  }
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    throw new Error(`Ngày bắt đầu không tồn tại: "${s}".`);
  }
  return s;
}

function normalizeScheduleConfig(raw = {}, { platform = 'tiktok' } = {}) {
  const defaults = defaultScheduleForPlatform(platform);
  const isYoutube = platform === 'youtube';
  const isFacebook = platform === 'facebook';
  const minuteStep = isYoutube ? 15 : isFacebook ? 1 : 5;
  const platformLabel = isYoutube ? 'YouTube Studio' : isFacebook ? 'Meta Business Suite (Facebook)' : 'TikTok Studio';
  const maxAllowedDays = isYoutube ? 365 : isFacebook ? 29 : 10;

  const enabled = Boolean(raw?.enabled);
  const maxPerDay = raw?.maxPerDay === undefined || raw?.maxPerDay === null || raw?.maxPerDay === ''
    ? defaults.maxPerDay
    : Math.round(Number(raw.maxPerDay));
  if (!Number.isInteger(maxPerDay) || maxPerDay < 1 || maxPerDay > 24) {
    throw new Error('Số video tối đa mỗi ngày (maxPerDay) phải từ 1 đến 24.');
  }
  const slots = normalizeSlots(raw?.slots, defaults.slots, { minuteStep, platformLabel });
  const startDate = normalizeStartDate(raw?.startDate);
  const minLeadMinutes = raw?.minLeadMinutes === undefined || raw?.minLeadMinutes === null
    ? defaults.minLeadMinutes
    : Math.max(15, Math.min(180, Math.round(Number(raw.minLeadMinutes))));
  const maxDaysAhead = raw?.maxDaysAhead === undefined || raw?.maxDaysAhead === null
    ? defaults.maxDaysAhead
    : Math.max(1, Math.min(maxAllowedDays, Math.round(Number(raw.maxDaysAhead))));

  return {
    enabled,
    maxPerDay,
    slots,
    startDate,
    minLeadMinutes,
    maxDaysAhead
  };
}

function localDateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function formatLocalSchedule(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${hh}:${mm} · ${dd}/${mo}/${yyyy}`;
}

/**
 * Generate ordered schedule slots guaranteeing <= maxPerDay videos/day
 * at the configured local time slots, respecting platform [minLeadMinutes, maxDaysAhead] window.
 */
function generateScheduleSlots(count, rawConfig = {}, {
  platform = 'tiktok',
  now = new Date(),
  dayCounts = {},
  occupiedSlotKeys = new Set()
} = {}) {
  const cfg = normalizeScheduleConfig(rawConfig, { platform });
  const needed = Math.max(0, Math.round(Number(count) || 0));
  if (needed === 0) return [];

  const minuteStep = platform === 'youtube' ? 15 : platform === 'facebook' ? 1 : 5;
  const platformLabel = platform === 'youtube' ? 'YouTube Studio' : platform === 'facebook' ? 'Meta Business Suite (Facebook)' : 'TikTok Studio';
  const parsedSlots = cfg.slots.map(s => parseSlotClock(s, { minuteStep, platformLabel }));
  const earliestMs = now.getTime() + cfg.minLeadMinutes * 60 * 1000;
  const latestMs = now.getTime() + cfg.maxDaysAhead * 24 * 60 * 60 * 1000 - 10 * 60 * 1000;

  let baseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  if (cfg.startDate) {
    const [y, m, d] = cfg.startDate.split('-').map(Number);
    const chosen = new Date(y, m - 1, d, 0, 0, 0, 0);
    if (chosen.getTime() > baseDate.getTime()) baseDate = chosen;
  }

  const usedPerDay = { ...dayCounts };
  const occupied = new Set(occupiedSlotKeys);
  const results = [];

  for (let dayOffset = 0; dayOffset <= cfg.maxDaysAhead + 1 && results.length < needed; dayOffset++) {
    const dayDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + dayOffset, 0, 0, 0, 0);
    const dKey = localDateKey(dayDate);
    if ((usedPerDay[dKey] || 0) >= cfg.maxPerDay) continue;

    for (const slot of parsedSlots) {
      if (results.length >= needed) break;
      if ((usedPerDay[dKey] || 0) >= cfg.maxPerDay) break;

      const candidate = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), slot.hh, slot.mm, 0, 0);
      const ts = candidate.getTime();
      if (ts < earliestMs) continue;
      if (ts > latestMs) continue;

      const slotKey = `${dKey} ${slot.label}`;
      if (occupied.has(slotKey)) continue;

      occupied.add(slotKey);
      usedPerDay[dKey] = (usedPerDay[dKey] || 0) + 1;
      results.push({
        iso: candidate.toISOString(),
        localDate: dKey,
        time: slot.label,
        display: formatLocalSchedule(candidate)
      });
    }
  }

  if (results.length < needed) {
    throw new Error(
      `${platformLabel} chỉ hỗ trợ hẹn lịch tối đa ${cfg.maxDaysAhead} ngày tới. Với cấu hình tối đa ${cfg.maxPerDay} video/ngày (${cfg.slots.join(', ')}), chỉ đủ ${results.length}/${needed} khung giờ hợp lệ.`
    );
  }
  return results;
}

/**
 * Apply auto-scheduling to items of a given platform while strictly respecting maxPerDay.
 */
function applyAutoScheduleToItems(items, rawConfig, {
  now = new Date(),
  platform = 'tiktok',
  overwriteExisting = false
} = {}) {
  const cfg = normalizeScheduleConfig(rawConfig, { platform });
  if (!cfg.enabled) return items;

  const targets = items.filter(i => i.platform === platform);
  const dayCounts = {};
  const occupied = new Set();

  if (!overwriteExisting) {
    for (const item of targets) {
      if (item.publishMode === 'schedule' && item.scheduleAt) {
        const dt = new Date(item.scheduleAt);
        if (!Number.isNaN(dt.getTime())) {
          const dKey = localDateKey(dt);
          const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
          dayCounts[dKey] = (dayCounts[dKey] || 0) + 1;
          occupied.add(`${dKey} ${timeStr}`);
        }
      }
    }
  }

  const toAssign = targets.filter(i => overwriteExisting || !(itemHasExplicitSchedule(i)));
  const assignedSlots = generateScheduleSlots(toAssign.length, cfg, {
    platform,
    now,
    dayCounts,
    occupiedSlotKeys: occupied
  });

  toAssign.forEach((item, idx) => {
    const slot = assignedSlots[idx];
    item.publishMode = 'schedule';
    item.scheduleAt = slot.iso;
    item.scheduledDisplay = slot.display;
    item.autoScheduled = true;
  });

  return items;
}

function itemHasExplicitSchedule(item) {
  return Boolean(item.publishMode === 'schedule' && item.scheduleAt);
}

module.exports = {
  DEFAULT_TIKTOK_SCHEDULE,
  DEFAULT_YOUTUBE_SCHEDULE,
  DEFAULT_FACEBOOK_SCHEDULE,
  defaultScheduleForPlatform,
  parseSlotClock,
  normalizeSlots,
  normalizeScheduleConfig,
  localDateKey,
  formatLocalSchedule,
  generateScheduleSlots,
  applyAutoScheduleToItems
};
