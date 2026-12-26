const STOP_CODE = 'PUBLISH_STOPPED';

function makeStopError(reason = 'Đã dừng theo yêu cầu.') {
  const err = new Error(reason);
  err.code = STOP_CODE;
  return err;
}

/**
 * Triangular-ish random in [min, max] so timings cluster naturally near the middle
 * like real human behavior instead of robotic uniform edges.
 */
function naturalRandom(min, max, rng = Math.random) {
  const lo = Math.min(Number(min) || 0, Number(max) || 0);
  const hi = Math.max(Number(min) || 0, Number(max) || 0);
  if (hi <= lo) return lo;
  const u = (rng() + rng()) / 2;
  return lo + u * (hi - lo);
}

function randomInt(min, max, rng = Math.random) {
  return Math.round(naturalRandom(min, max, rng));
}

function randomRange(range, rng = Math.random) {
  if (!Array.isArray(range) || range.length < 2) return Number(range) || 0;
  return randomInt(range[0], range[1], rng);
}

async function cancellableSleep(totalMs, { shouldStop = () => false, onTick = null, sliceMs = 500 } = {}) {
  const start = Date.now();
  const target = Math.max(0, Math.round(totalMs));
  if (target === 0) return;
  while (true) {
    if (shouldStop()) throw makeStopError();
    const elapsed = Date.now() - start;
    const remaining = Math.max(0, target - elapsed);
    if (onTick) {
      onTick({
        elapsedMs: elapsed,
        remainingMs: remaining,
        totalMs: target,
        remainingSec: Math.ceil(remaining / 1000),
        totalSec: Math.ceil(target / 1000)
      });
    }
    if (remaining <= 0) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(sliceMs, remaining)));
  }
}

async function actionPause(pacing, { shouldStop = () => false, multiplier = 1 } = {}) {
  const ms = Math.round(randomRange(pacing?.actionDelayMs || [900, 2600]) * multiplier);
  await cancellableSleep(ms, { shouldStop });
}

function parseClockMinutes(clock) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(clock || '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function msUntilActiveWindow(activeWindow, now = new Date()) {
  if (!activeWindow?.enabled) return 0;
  const startMin = parseClockMinutes(activeWindow.start);
  const endMin = parseClockMinutes(activeWindow.end);
  if (startMin === null || endMin === null || startMin === endMin) return 0;
  const curMin = now.getHours() * 60 + now.getMinutes();
  const curSec = now.getSeconds();
  const inside = startMin < endMin
    ? (curMin >= startMin && curMin < endMin)
    : (curMin >= startMin || curMin < endMin);
  if (inside) return 0;
  let diffMin = startMin - curMin;
  if (diffMin <= 0) diffMin += 24 * 60;
  return Math.max(1000, diffMin * 60 * 1000 - curSec * 1000);
}

/**
 * Compute natural delay before the next video (index >= 1).
 * Supports per-video waitBeforeSec override and periodic long breaks.
 */
function computeNextVideoDelaySec({ publishedCount, pacing, waitBeforeSec = null, rng = Math.random }) {
  if (Number.isFinite(waitBeforeSec) && waitBeforeSec >= 0) {
    return {
      seconds: Math.round(waitBeforeSec),
      kind: 'custom',
      reason: `Giãn cách riêng của video (${Math.round(waitBeforeSec)} giây)`
    };
  }
  const every = Number(pacing?.longBreakEvery || 0);
  if (every > 0 && publishedCount > 0 && publishedCount % every === 0) {
    const seconds = randomRange(pacing.longBreakSec || [600, 1200], rng);
    return {
      seconds,
      kind: 'long_break',
      reason: `Nghỉ dài tự nhiên sau ${publishedCount} video`
    };
  }
  const seconds = randomRange(pacing?.delayBetweenVideosSec || [180, 420], rng);
  return {
    seconds,
    kind: 'between_videos',
    reason: 'Giãn cách tự nhiên giữa 2 video'
  };
}

/**
 * Human-like mouse hover + curved approach + click on a Playwright locator.
 */
async function humanMoveAndClick(page, locator, pacing, { shouldStop = () => false, timeout = 15000 } = {}) {
  if (shouldStop()) throw makeStopError();
  await locator.waitFor({ state: 'visible', timeout });
  await locator.scrollIntoViewIfNeeded({ timeout }).catch(() => {});
  await cancellableSleep(randomInt(220, 620), { shouldStop });
  const box = await locator.boundingBox().catch(() => null);
  if (box && box.width > 4 && box.height > 4) {
    const targetX = box.x + box.width * naturalRandom(0.25, 0.75);
    const targetY = box.y + box.height * naturalRandom(0.25, 0.75);
    const steps = randomInt(8, 18);
    await page.mouse.move(targetX, targetY, { steps }).catch(() => {});
    await cancellableSleep(randomInt(120, 380), { shouldStop });
    await page.mouse.click(targetX, targetY, { delay: randomInt(45, 130) });
  } else {
    await locator.click({ timeout, delay: randomInt(45, 130) });
  }
  await actionPause(pacing, { shouldStop, multiplier: 0.55 });
}

/**
 * Human-like typing into the focused element:
 * - Natural per-character delay with triangular jitter
 * - Slight pauses after punctuation and newlines
 * - Occasional brief "thinking" pause every ~25–55 characters
 */
async function humanTypeText(page, text, pacing, { shouldStop = () => false } = {}) {
  const [minMs, maxMs] = pacing?.typingDelayMs || [45, 130];
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let charsSincePause = 0;
  let nextThinkThreshold = randomInt(25, 55);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = lines[lineIndex];
    for (const ch of Array.from(line)) {
      if (shouldStop()) throw makeStopError();
      await page.keyboard.type(ch, { delay: 0 });
      let delay = randomInt(minMs, maxMs);
      if (/[.!?,;:]/.test(ch)) delay += randomInt(140, 380);
      else if (ch === ' ') delay += randomInt(20, 90);
      charsSincePause++;
      if (charsSincePause >= nextThinkThreshold && ch === ' ') {
        delay += randomInt(320, 950);
        charsSincePause = 0;
        nextThinkThreshold = randomInt(25, 55);
      }
      await cancellableSleep(delay, { shouldStop, sliceMs: 120 });
    }
    if (lineIndex < lines.length - 1) {
      if (shouldStop()) throw makeStopError();
      await page.keyboard.press('Enter');
      await cancellableSleep(randomInt(220, 560), { shouldStop, sliceMs: 120 });
    }
  }
}

/**
 * Subtle scroll gestures mimicking a creator reviewing video preview & settings before posting.
 */
async function humanReviewBrowse(page, pacing, { shouldStop = () => false, onTick = null } = {}) {
  const reviewSec = randomRange(pacing?.reviewBeforePostSec || [4, 10]);
  if (reviewSec <= 0) return;
  const totalMs = reviewSec * 1000;
  const half = Math.round(totalMs * 0.45);
  await page.mouse.wheel(0, randomInt(120, 260)).catch(() => {});
  await cancellableSleep(half, { shouldStop, onTick });
  await page.mouse.wheel(0, -randomInt(60, 160)).catch(() => {});
  await cancellableSleep(Math.max(0, totalMs - half), { shouldStop, onTick });
}

module.exports = {
  STOP_CODE,
  makeStopError,
  naturalRandom,
  randomInt,
  randomRange,
  cancellableSleep,
  actionPause,
  msUntilActiveWindow,
  computeNextVideoDelaySec,
  humanMoveAndClick,
  humanTypeText,
  humanReviewBrowse
};
