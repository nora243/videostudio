const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

const EN_MONTHS = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11
};

function parseAccountLabel(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const emailMatch = text.match(EMAIL_RE);
  const email = emailMatch ? emailMatch[0].toLowerCase() : '';

  let tier = '';
  if (/\bultra\b/i.test(text)) tier = 'ULTRA';
  else if (/\bpro\b/i.test(text)) tier = 'PRO';
  else if (/\bfree\b/i.test(text)) tier = 'FREE';

  let name = text
    .replace(/^(Tài khoản Google|Google Account)\s*:\s*/i, '')
    .replace(EMAIL_RE, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\b(Pro|Ultra|Free)\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!name) name = email || text;
  return { email, name, tier };
}

function to24Hour(hour, minute, meridiem) {
  let h = Number(hour);
  const m = Number(minute);
  if (!Number.isFinite(h) || !Number.isFinite(m) || m < 0 || m > 59) return null;
  if (meridiem) {
    const ap = String(meridiem).toUpperCase();
    if (h < 1 || h > 12) return null;
    if (ap === 'PM' && h < 12) h += 12;
    if (ap === 'AM' && h === 12) h = 0;
  } else if (h < 0 || h > 23) {
    return null;
  }
  return { h, m };
}

function parseResetTime(text, now = new Date()) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return { resetText: '', resetAt: null };
  const ref = now instanceof Date ? now : new Date(now);
  const refMs = ref.getTime();

  // Extract concise reset label
  const labelMatch = raw.match(/(Đặt lại[^Đ]*|Resets?[^R]*)/i);
  const resetText = (labelMatch ? labelMatch[0] : raw).trim().slice(0, 80);

  // 1) Vietnamese date + time: "Đặt lại vào 31 thg 12 lúc 19:41"
  const viDateMatch = raw.match(/(?:vào\s+)?(\d{1,2})\s*(?:thg|tháng|\/|-)\s*(\d{1,2})(?:\s*(?:lúc|,)?\s*(\d{1,2}):(\d{2}))?/i);
  if (viDateMatch) {
    const day = Number(viDateMatch[1]);
    const month = Number(viDateMatch[2]) - 1;
    const h = viDateMatch[3] !== undefined ? Number(viDateMatch[3]) : 0;
    const m = viDateMatch[4] !== undefined ? Number(viDateMatch[4]) : 0;
    if (day >= 1 && day <= 31 && month >= 0 && month <= 11 && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      const candidate = new Date(ref.getFullYear(), month, day, h, m, 0, 0);
      if (candidate.getTime() < refMs - 24 * 60 * 60000) {
        candidate.setFullYear(candidate.getFullYear() + 1);
      }
      return { resetText, resetAt: candidate.toISOString() };
    }
  }

  // 2) English date + time: "Resets Dec 31 at 7:41 PM"
  const enDateMatch = raw.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:\s*(?:at|,)?\s*(\d{1,2}):(\d{2})\s*(AM|PM)?)?/i);
  if (enDateMatch) {
    const month = EN_MONTHS[enDateMatch[1].toLowerCase()];
    const day = Number(enDateMatch[2]);
    const tm = enDateMatch[3] !== undefined ? to24Hour(enDateMatch[3], enDateMatch[4], enDateMatch[5]) : { h: 0, m: 0 };
    if (month !== undefined && day >= 1 && day <= 31 && tm) {
      const candidate = new Date(ref.getFullYear(), month, day, tm.h, tm.m, 0, 0);
      if (candidate.getTime() < refMs - 24 * 60 * 60000) {
        candidate.setFullYear(candidate.getFullYear() + 1);
      }
      return { resetText, resetAt: candidate.toISOString() };
    }
  }

  // 3) Time only: "Đặt lại lúc 21:41" / "Resets at 21:41" / "Resets at 9:41 PM"
  const timeMatch = raw.match(/(?:lúc|at)\s*(\d{1,2}):(\d{2})\s*(AM|PM)?/i) || raw.match(/\b(\d{1,2}):(\d{2})\s*(AM|PM)?\b/i);
  if (timeMatch) {
    const tm = to24Hour(timeMatch[1], timeMatch[2], timeMatch[3]);
    if (tm) {
      const candidate = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate(), tm.h, tm.m, 0, 0);
      if (candidate.getTime() <= refMs - 2 * 60000) {
        candidate.setDate(candidate.getDate() + 1);
      }
      return { resetText, resetAt: candidate.toISOString() };
    }
  }

  return { resetText, resetAt: null };
}

function parsePercent(text) {
  const m = String(text || '').match(/(\d{1,3})\s*%/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return n;
}

function parseUsageSummary({ currentItemText = '', weeklyItemText = '', planTier = '', now = new Date() } = {}) {
  const currentPercent = parsePercent(currentItemText);
  const currentReset = parseResetTime(
    String(currentItemText || '').replace(/Mức sử dụng hiện tại|Current usage|Đã sử dụng\s*\d+%|\d+%\s*used/gi, '').trim(),
    now
  );
  const weeklyPercent = parsePercent(weeklyItemText);
  const weeklyReset = parseResetTime(
    String(weeklyItemText || '').replace(/Hạn mức hằng tuần|Weekly limit|Đã sử dụng\s*\d+%|\d+%\s*used/gi, '').trim(),
    now
  );

  let tier = String(planTier || '').trim().toUpperCase();
  if (!['ULTRA', 'PRO', 'FREE'].includes(tier)) tier = '';

  return {
    currentPercent,
    currentResetText: currentReset.resetText,
    currentResetAt: currentReset.resetAt,
    weeklyPercent,
    weeklyResetText: weeklyReset.resetText,
    weeklyResetAt: weeklyReset.resetAt,
    tier,
    updatedAt: (now instanceof Date ? now : new Date(now)).toISOString()
  };
}

function mergeDesktopAccounts(existingList = [], discoveredAccounts = [], activeEmail = '') {
  const activeKey = String(activeEmail || '').toLowerCase().trim();
  const byEmail = new Map();
  const result = [];

  for (const prev of existingList || []) {
    if (!prev?.email) continue;
    const key = String(prev.email).toLowerCase().trim();
    const copy = { ...prev, email: key, active: false };
    byEmail.set(key, copy);
    result.push(copy);
  }

  for (const item of discoveredAccounts || []) {
    const parsed = typeof item === 'string' ? parseAccountLabel(item) : {
      ...parseAccountLabel(item.rawLabel || item.label || item.name || ''),
      ...(item.email ? { email: String(item.email).toLowerCase().trim() } : {}),
      ...(item.name ? { name: String(item.name).trim() } : {}),
      ...(item.tier ? { tier: String(item.tier).toUpperCase().trim() } : {})
    };
    if (!parsed.email) continue;
    if (byEmail.has(parsed.email)) {
      const target = byEmail.get(parsed.email);
      if (parsed.name && parsed.name !== parsed.email) target.name = parsed.name;
      if (parsed.tier) target.tier = parsed.tier;
      target.presentInApp = true;
    } else {
      const fresh = {
        email: parsed.email,
        name: parsed.name || parsed.email,
        tier: parsed.tier || '',
        enabled: true,
        active: false,
        presentInApp: true,
        currentPercent: null,
        currentResetText: '',
        currentResetAt: null,
        weeklyPercent: null,
        weeklyResetText: '',
        weeklyResetAt: null,
        exhaustedUntil: null,
        updatedAt: null
      };
      byEmail.set(parsed.email, fresh);
      result.push(fresh);
    }
  }

  if (activeKey) {
    for (const acc of result) {
      acc.active = acc.email === activeKey;
    }
  }
  return result;
}

function normalizeExpiredWindows(acc, nowMs = Date.now()) {
  if (!acc) return acc;
  if (acc.exhaustedUntil) {
    const until = Date.parse(acc.exhaustedUntil);
    if (Number.isFinite(until) && until <= nowMs) {
      acc.exhaustedUntil = null;
      if (acc.currentPercent !== null && acc.currentPercent >= 100) {
        acc.currentPercent = 0;
        acc.currentResetAt = null;
        acc.currentResetText = '';
      }
    }
  }
  if (acc.currentPercent !== null && acc.currentPercent >= 100 && acc.currentResetAt) {
    const resetMs = Date.parse(acc.currentResetAt);
    if (Number.isFinite(resetMs) && resetMs <= nowMs) {
      acc.currentPercent = 0;
      acc.currentResetAt = null;
      acc.currentResetText = '';
    }
  }
  if (acc.weeklyPercent !== null && acc.weeklyPercent >= 100 && acc.weeklyResetAt) {
    const resetMs = Date.parse(acc.weeklyResetAt);
    if (Number.isFinite(resetMs) && resetMs <= nowMs) {
      acc.weeklyPercent = 0;
      acc.weeklyResetAt = null;
      acc.weeklyResetText = '';
    }
  }
  return acc;
}

function isAccountAvailable(acc, now = Date.now()) {
  if (!acc || acc.enabled === false) return false;
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  normalizeExpiredWindows(acc, nowMs);

  if (acc.exhaustedUntil) {
    const until = Date.parse(acc.exhaustedUntil);
    if (Number.isFinite(until) && until > nowMs) return false;
  }
  if (acc.currentPercent !== null && acc.currentPercent >= 100) {
    if (!acc.currentResetAt) return false;
    const resetMs = Date.parse(acc.currentResetAt);
    if (!Number.isFinite(resetMs) || resetMs > nowMs) return false;
  }
  if (acc.weeklyPercent !== null && acc.weeklyPercent >= 100) {
    if (!acc.weeklyResetAt) return false;
    const resetMs = Date.parse(acc.weeklyResetAt);
    if (!Number.isFinite(resetMs) || resetMs > nowMs) return false;
  }
  return true;
}

function getAccountStatus(acc, now = Date.now()) {
  if (!acc || acc.enabled === false) return 'disabled';
  if (!isAccountAvailable(acc, now)) return 'exhausted';
  const maxPct = Math.max(
    acc.currentPercent === null || acc.currentPercent === undefined ? 0 : acc.currentPercent,
    acc.weeklyPercent === null || acc.weeklyPercent === undefined ? 0 : acc.weeklyPercent
  );
  if (maxPct >= 80) return 'warning';
  return 'available';
}

function pickNextDesktopAccount(accounts = [], { excludeEmails = new Set(), preferActive = true, now = Date.now() } = {}) {
  const excluded = new Set([...excludeEmails].map(e => String(e || '').toLowerCase().trim()));
  const candidates = (accounts || []).filter(acc => {
    if (!acc?.email) return false;
    if (excluded.has(String(acc.email).toLowerCase().trim())) return false;
    return isAccountAvailable(acc, now);
  });
  if (!candidates.length) return null;
  if (preferActive) {
    const active = candidates.find(a => a.active);
    if (active) return active;
  }
  return candidates
    .map((acc, index) => ({
      acc,
      index,
      score: acc.currentPercent === null || acc.currentPercent === undefined ? 50 : acc.currentPercent
    }))
    .sort((a, b) => a.score - b.score || a.index - b.index)[0].acc;
}

function earliestResetInfo(accounts = [], now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  let best = null;
  for (const acc of accounts || []) {
    if (!acc || acc.enabled === false) continue;
    const candidates = [
      { iso: acc.exhaustedUntil, text: acc.currentResetText },
      { iso: acc.currentResetAt, text: acc.currentResetText },
      { iso: acc.weeklyResetAt, text: acc.weeklyResetText }
    ];
    for (const c of candidates) {
      if (!c.iso) continue;
      const ms = Date.parse(c.iso);
      if (!Number.isFinite(ms) || ms <= nowMs) continue;
      if (!best || ms < best.ms) {
        best = { email: acc.email, resetAt: c.iso, resetText: c.text || '', ms };
      }
    }
  }
  if (!best) return null;
  return { email: best.email, resetAt: best.resetAt, resetText: best.resetText };
}

module.exports = {
  parseAccountLabel,
  parseResetTime,
  parseUsageSummary,
  mergeDesktopAccounts,
  normalizeExpiredWindows,
  isAccountAvailable,
  getAccountStatus,
  pickNextDesktopAccount,
  earliestResetInfo
};
