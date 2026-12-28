const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile, spawn } = require('node:child_process');
const { classifyGeminiVideoError } = require('./gemini-video.cjs');
const { inspectMp4 } = require('./mp4.cjs');

const UIA_SCRIPT_PATH = path.join(__dirname, 'gemini-desktop-uia.ps1');
const JSON_MARKER = '__GV_UIA_JSON__:';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function findGeminiDesktopExecutable() {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  const baseDir = path.join(localAppData, 'Google', 'Gemini');
  if (fs.existsSync(baseDir)) {
    try {
      const appDirs = fs.readdirSync(baseDir, { withFileTypes: true })
        .filter(d => d.isDirectory() && /^app-/i.test(d.name))
        .map(d => d.name)
        .sort()
        .reverse();
      for (const dir of appDirs) {
        const candidate = path.join(baseDir, dir, 'Gemini.exe');
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {}
    const direct = path.join(baseDir, 'Gemini.exe');
    if (fs.existsSync(direct)) return direct;
  }
  return null;
}

function resolveDownloadsDir() {
  const home = process.env.USERPROFILE || os.homedir();
  return path.join(home, 'Downloads');
}

function makeError(code, message, { retryable = false, softenPrompt = false, profileBlocked = false } = {}) {
  const err = new Error(message);
  err.code = code;
  err.retryable = Boolean(retryable);
  err.softenPrompt = Boolean(softenPrompt);
  err.profileBlocked = Boolean(profileBlocked);
  return err;
}

function runUiaAction(action, {
  promptFile,
  aspectRatio = '9:16',
  mode,
  minDownloadCount = 0,
  responseId,
  targetEmail,
  saveAsPath,
  useMouseFallback = false,
  backgroundMode = true,
  timeoutMs = 30000
} = {}) {
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-STA',
    '-ExecutionPolicy', 'Bypass',
    '-File', UIA_SCRIPT_PATH,
    '-Action', String(action)
  ];
  if (promptFile) args.push('-PromptFile', String(promptFile));
  if (aspectRatio) args.push('-AspectRatio', String(aspectRatio));
  if (mode) args.push('-Mode', String(mode));
  if (minDownloadCount > 0) args.push('-MinDownloadCount', String(Math.floor(minDownloadCount)));
  if (responseId) args.push('-ResponseId', String(responseId));
  if (targetEmail) args.push('-TargetEmail', String(targetEmail));
  if (saveAsPath) args.push('-SaveAsPath', String(saveAsPath));
  if (useMouseFallback) args.push('-UseMouseFallback');
  if (backgroundMode) args.push('-BackgroundMode');

  return new Promise((resolve, reject) => {
    execFile('powershell.exe', args, {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8'
    }, (error, stdout = '', stderr = '') => {
      const combined = String(stdout || '');
      const lines = combined.split(/\r?\n/);
      let payloadLine = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        const idx = lines[i].indexOf(JSON_MARKER);
        if (idx >= 0) {
          payloadLine = lines[i].slice(idx + JSON_MARKER.length).trim();
          break;
        }
      }
      if (payloadLine) {
        try {
          const parsed = JSON.parse(payloadLine);
          resolve(parsed);
          return;
        } catch (parseErr) {
          reject(makeError('GEMINI_UIA_PARSE', `Không đọc được phản hồi UIA (${action}): ${parseErr.message}`, { retryable: true }));
          return;
        }
      }
      if (error) {
        const detail = String(stderr || stdout || error.message).trim().slice(0, 300);
        reject(makeError('GEMINI_UIA_ERROR', `Lỗi UIA (${action}): ${detail}`, { retryable: true }));
        return;
      }
      reject(makeError('GEMINI_UIA_EMPTY', `Phản hồi UIA trống cho thao tác "${action}".`, { retryable: true }));
    });
  });
}

async function getGeminiDesktopStatus() {
  if (process.platform !== 'win32') {
    return {
      ok: true,
      installed: false,
      running: false,
      exePath: null,
      windowTitle: '',
      account: '',
      hasComposer: false,
      downloadsDir: resolveDownloadsDir()
    };
  }
  try {
    return await runUiaAction('status', { timeoutMs: 15000 });
  } catch (err) {
    const exePath = findGeminiDesktopExecutable();
    return {
      ok: false,
      installed: Boolean(exePath),
      exePath,
      running: false,
      error: err.message,
      downloadsDir: resolveDownloadsDir()
    };
  }
}

async function openGeminiDesktop() {
  const exePath = findGeminiDesktopExecutable();
  if (!exePath) {
    throw makeError('GEMINI_DESKTOP_NOT_FOUND', 'Chưa tìm thấy App Gemini Desktop (Windows). Hãy cài đặt Gemini trước.', {
      retryable: false,
      profileBlocked: true
    });
  }
  const status = await runUiaAction('focus', { timeoutMs: 40000 });
  if (!status?.ok) {
    // Fallback launch if focus failed before starting process
    try {
      const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
      child.unref();
    } catch {}
    throw makeError(status?.code || 'GEMINI_DESKTOP_ERROR', status?.error || 'Không mở được App Gemini Desktop.', { retryable: true });
  }
  return status;
}

function snapshotDownloads(dir) {
  const map = new Map();
  if (!dir || !fs.existsSync(dir)) return map;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(mp4|crdownload|tmp)$/i.test(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      try {
        const st = fs.statSync(fullPath);
        map.set(fullPath, { size: st.size, mtimeMs: st.mtimeMs });
      } catch {}
    }
  } catch {}
  return map;
}

function isValidMp4File(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 1024) return null;
    return inspectMp4(filePath, { maxBytes: Infinity });
  } catch {
    return null;
  }
}

async function watchDownloadToFile({
  downloadsDir,
  snapshotBefore = new Map(),
  startedAt = Date.now(),
  rawPath,
  timeoutMs = 90000,
  pollIntervalMs = 500,
  retryClickAfterMs = 10000,
  saveDialogCheckIntervalMs = 2000,
  stabilityChecksRequired = 2,
  shouldStop = () => false,
  onRetryClick = null,
  onCheckSaveDialog = null,
  report = () => {}
}) {
  const deadline = Date.now() + timeoutMs;
  let retriedClick = false;
  let lastSaveDialogCheckAt = 0;
  const stability = new Map();

  while (Date.now() < deadline) {
    if (shouldStop()) {
      throw makeError('GEMINI_PAUSED', 'Đã dừng khi đang chờ tải video.');
    }

    // Direct Save As path (if #32770 dialog wrote straight to rawPath)
    if (rawPath && fs.existsSync(rawPath)) {
      const st = fs.statSync(rawPath);
      if (st.size >= 1024) {
        const prev = stability.get(rawPath);
        if (prev && prev.size === st.size) {
          prev.count += 1;
        } else {
          stability.set(rawPath, { size: st.size, count: 1 });
        }
        if (stability.get(rawPath).count >= stabilityChecksRequired) {
          const meta = isValidMp4File(rawPath);
          if (meta) return { filePath: rawPath, metadata: meta, source: 'save-dialog' };
        }
      }
    } else if (typeof onCheckSaveDialog === 'function' && (Date.now() - lastSaveDialogCheckAt >= saveDialogCheckIntervalMs)) {
      lastSaveDialogCheckAt = Date.now();
      const dlg = await onCheckSaveDialog().catch(() => null);
      if (dlg?.handled && dlg?.closed) {
        report('downloading', `Đã tự động xác nhận hộp thoại Lưu file (${dlg.method}). Đang hoàn tất ghi MP4…`);
      }
    }

    let hasActiveTemp = false;
    let mp4Candidates = [];

    if (downloadsDir && fs.existsSync(downloadsDir)) {
      let entries = [];
      try {
        entries = fs.readdirSync(downloadsDir, { withFileTypes: true });
      } catch {}

      const activeTempStems = new Set();
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const fullPath = path.join(downloadsDir, entry.name);
        if (/\.(crdownload|tmp)$/i.test(entry.name)) {
          let st;
          try { st = fs.statSync(fullPath); } catch { continue; }
          const before = snapshotBefore.get(fullPath);
          const isNewOrUpdated = !before || st.mtimeMs > before.mtimeMs + 10 || st.size !== before.size || st.mtimeMs >= startedAt - 2000;
          if (isNewOrUpdated) {
            hasActiveTemp = true;
            activeTempStems.add(entry.name.replace(/\.(crdownload|tmp)$/i, '').toLowerCase());
          }
          continue;
        }
        if (!/\.mp4$/i.test(entry.name)) continue;
        let st;
        try { st = fs.statSync(fullPath); } catch { continue; }
        const before = snapshotBefore.get(fullPath);
        const isNewOrUpdated = !before || st.mtimeMs > before.mtimeMs + 10 || st.size !== before.size;
        if (!isNewOrUpdated && st.mtimeMs < startedAt - 2000) continue;
        mp4Candidates.push({ fullPath, name: entry.name, size: st.size, mtimeMs: st.mtimeMs, lowerName: entry.name.toLowerCase() });
      }

      mp4Candidates = mp4Candidates
        .filter(c => !activeTempStems.has(c.lowerName))
        .sort((a, b) => b.mtimeMs - a.mtimeMs);
    }

    if (!retriedClick && !hasActiveTemp && mp4Candidates.length === 0 && typeof onRetryClick === 'function' && (Date.now() - startedAt >= retryClickAfterMs)) {
      retriedClick = true;
      report('downloading', 'Chưa thấy file tải xuống — thử bấm lại nút "Tải video xuống" bằng chuột…');
      await onRetryClick().catch(() => {});
    }

    for (const candidate of mp4Candidates) {
      if (candidate.size < 1024) continue;
      const prev = stability.get(candidate.fullPath);
      if (prev && prev.size === candidate.size) {
        prev.count += 1;
      } else {
        stability.set(candidate.fullPath, { size: candidate.size, count: 1 });
      }
      if (stability.get(candidate.fullPath).count >= stabilityChecksRequired) {
        const meta = isValidMp4File(candidate.fullPath);
        if (!meta) continue;
        fs.mkdirSync(path.dirname(rawPath), { recursive: true });
        const partPath = rawPath + '.part';
        await fs.promises.copyFile(candidate.fullPath, partPath);
        fs.renameSync(partPath, rawPath);
        const verified = isValidMp4File(rawPath);
        if (!verified) {
          throw makeError('GEMINI_DOWNLOAD_INVALID', 'File video tải về bị lỗi hoặc không đọc được định dạng MP4.', { retryable: true });
        }
        try {
          if (path.resolve(candidate.fullPath) !== path.resolve(rawPath)) {
            fs.unlinkSync(candidate.fullPath);
          }
        } catch {}
        return { filePath: rawPath, metadata: verified, source: 'downloads', originalName: candidate.name };
      }
    }

    await pause(pollIntervalMs);
  }

  throw makeError('GEMINI_DOWNLOAD_TIMEOUT', 'Không phát hiện file MP4 mới sau khi bấm "Tải video xuống" trên App Gemini Desktop.', { retryable: true });
}

function classifyDesktopError(state) {
  if (state?.authRequired) {
    return makeError(
      'GEMINI_AUTH_REQUIRED',
      'App Gemini Desktop chưa đăng nhập Google. Hãy đăng nhập trên App Gemini rồi thử lại.',
      { retryable: false, profileBlocked: true }
    );
  }
  const text = String(state?.latestResponseText || '').trim();
  if (text) {
    const info = classifyGeminiVideoError(text, '');
    if (info) {
      return makeError(info.code, info.message, info);
    }
  }
  return null;
}

async function generateGeminiVideoDesktop({
  prompt,
  rawPath,
  aspectRatio = '9:16',
  useVideoTool = false,
  taskMode = false,
  backgroundMode = true,
  reuseThread = false,
  onThreadReady = null,
  timeoutMs = 12 * 60000,
  shouldStop = () => false,
  report = () => {},
  _runAction = runUiaAction,
  _watchDownload = watchDownloadToFile
}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    throw makeError('GEMINI_INVALID_PROMPT', 'Prompt tạo video đang trống.');
  }

  if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng.');

  report('connecting', 'Kiểm tra App Gemini Desktop (Windows)…');
  let status = await _runAction('status', { backgroundMode, timeoutMs: 15000 });
  if (!status?.installed) {
    throw makeError('GEMINI_DESKTOP_NOT_FOUND', 'Chưa cài đặt App Gemini Desktop (Windows) trên máy này.', {
      retryable: false,
      profileBlocked: true
    });
  }
  if (!status.running) {
    report('connecting', 'Đang mở App Gemini Desktop…');
    status = await openGeminiDesktop();
  }
  const account = status.account || 'App Gemini Desktop';
  const downloadsDir = status.downloadsDir || resolveDownloadsDir();
  if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng.');

  let needsNewThread = true;
  let reusedPoll = null;
  if (taskMode || reuseThread) {
    const curState = await _runAction('poll-state', { backgroundMode, timeoutMs: 15000 }).catch(() => null);
    if (curState?.ok && curState.hasComposer && curState.taskModeActive && !curState.stopVisible) {
      needsNewThread = false;
      reusedPoll = curState;
      if (typeof onThreadReady === 'function') onThreadReady();
      report(
        'preparing',
        reuseThread
          ? `Tiếp tục trong cùng luồng Nhiệm vụ trên App Gemini (${account})…`
          : `Đang ở sẵn trong luồng Nhiệm vụ trên App Gemini — nối tiếp luôn trong luồng này (${account})…`
      );
    }
  }

  if (needsNewThread) {
    report('preparing', `Mở ${taskMode ? 'luồng Nhiệm vụ mới' : 'cuộc trò chuyện mới'} trên App Gemini (${account})…`);
    let chatRes = await _runAction('new-chat', { backgroundMode, timeoutMs: 20000 });
    if (!chatRes?.ok || (!chatRes.cleared && (chatRes.responseCount > 0 || chatRes.downloadCount > 0))) {
      await pause(800);
      chatRes = await _runAction('new-chat', { backgroundMode, timeoutMs: 20000 });
      if (!chatRes?.ok) {
        throw makeError('GEMINI_NEW_CHAT_FAILED', chatRes?.error || 'Không mở được cuộc trò chuyện mới trên App Gemini Desktop.', { retryable: true });
      }
    }
    if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng.');

    const modeTarget = taskMode ? 'task' : 'chat';
    if (taskMode) {
      report('preparing', 'Đang chuyển sang chế độ "Nhiệm vụ" trên App Gemini…');
    }
    const modeRes = await _runAction('select-mode', { mode: modeTarget, backgroundMode, timeoutMs: 20000 }).catch(() => null);
    if (taskMode && (!modeRes?.ok || !modeRes?.selected)) {
      throw makeError(
        'GEMINI_TASK_MODE_UNAVAILABLE',
        'Không tìm thấy hoặc không bật được chế độ "Nhiệm vụ" trên App Gemini Desktop.',
        { retryable: false, profileBlocked: true }
      );
    }
    if (taskMode) {
      report('preparing', `Đã bật chế độ "Nhiệm vụ" (${modeRes.method}).`);
    }
    if (taskMode && typeof onThreadReady === 'function') {
      onThreadReady();
    }
  }
  if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng.');

  if (useVideoTool) {
    report('preparing', 'Đang bật công cụ Tạo video trên App Gemini…');
    const toolRes = await _runAction('select-video-tool', { aspectRatio, backgroundMode, timeoutMs: 20000 }).catch(() => null);
    if (toolRes?.selected) {
      report('preparing', `Đã bật công cụ Tạo video${toolRes.ratioSelected ? ` (${aspectRatio})` : ''}.`);
    } else {
      report('preparing', 'Không thấy nút Tạo video riêng trong App Gemini — tiếp tục gửi prompt trực tiếp.');
    }
  }

  if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng.');

  const beforePoll = reusedPoll || await _runAction('poll-state', { backgroundMode, timeoutMs: 15000 }).catch(() => null);
  const baseline = {
    responseCount: Number(beforePoll?.responseCount || 0),
    userQueryCount: Number(beforePoll?.userQueryCount || 0),
    downloadCount: Array.isArray(beforePoll?.downloadButtons) ? beforePoll.downloadButtons.length : 0,
    videoReadyCount: Number(beforePoll?.videoReadyCount || (beforePoll?.hasVideoReadyText ? 1 : 0)),
    videoPlayerCount: Number(beforePoll?.videoPlayerCount || (beforePoll?.hasVideoPlayer ? 1 : 0)),
    stoppedByUserCount: Number(beforePoll?.stoppedByUserCount || (beforePoll?.stoppedByUser ? 1 : 0)),
    lastResponseId: String(beforePoll?.lastResponseId || '')
  };

  const promptDir = path.join(os.tmpdir(), 'vs-gv-prompts');
  fs.mkdirSync(promptDir, { recursive: true });
  const promptFile = path.join(promptDir, `gv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`);
  fs.writeFileSync(promptFile, cleanPrompt, 'utf8');

  try {
    report('generating', 'Đang gửi prompt vào App Gemini Desktop…');
    const submitRes = await _runAction('submit-prompt', { promptFile, backgroundMode, timeoutMs: 30000 });
    if (submitRes?.needsTaskConsent) {
      throw makeError(
        'GEMINI_TASK_CONSENT_REQUIRED',
        'App Gemini đang hiện hộp thoại xác nhận "Giao nhiệm vụ cho Gemini" (lần đầu trên tài khoản này). Hãy bấm "Tiếp tục" trên App Gemini Desktop rồi bấm chạy lại.',
        { retryable: false, profileBlocked: true }
      );
    }
    if (!submitRes?.ok || !submitRes?.sent) {
      throw makeError(
        submitRes?.code || 'GEMINI_SUBMIT_FAILED',
        submitRes?.error || 'Không gửi được prompt trên App Gemini Desktop.',
        { retryable: true }
      );
    }
    report('generating', `Đã gửi prompt (${submitRes.method}). Đang chờ App Gemini tạo video…`);
  } finally {
    try { if (fs.existsSync(promptFile)) fs.unlinkSync(promptFile); } catch {}
  }

  const startedAt = Date.now();
  const deadline = startedAt + timeoutMs;
  let lastHeartbeatAt = startedAt;
  let textOnlyPolls = 0;
  let readyState = null;

  while (Date.now() < deadline) {
    if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng khi đang chờ video.');
    await pause(2500);
    if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng khi đang chờ video.');

    let poll;
    try {
      poll = await _runAction('poll-state', { backgroundMode, timeoutMs: 20000 });
    } catch {
      continue;
    }
    if (!poll?.ok) continue;

    if (poll.needsTaskConsent) {
      throw makeError(
        'GEMINI_TASK_CONSENT_REQUIRED',
        'App Gemini đang hiện hộp thoại xác nhận "Giao nhiệm vụ cho Gemini" (lần đầu trên tài khoản này). Hãy bấm "Tiếp tục" trên App Gemini Desktop rồi bấm chạy lại.',
        { retryable: false, profileBlocked: true }
      );
    }
    const stoppedCount = Number(poll.stoppedByUserCount ?? (poll.stoppedByUser ? 1 : 0));
    if (stoppedCount > baseline.stoppedByUserCount) {
      throw makeError('GEMINI_STOPPED', 'Phiên tạo video trên App Gemini đã bị dừng ("Bạn đã dừng việc này").', { retryable: true });
    }
    if (poll.authRequired) {
      throw makeError('GEMINI_AUTH_REQUIRED', 'App Gemini Desktop chưa đăng nhập Google.', { retryable: false, profileBlocked: true });
    }

    const dlButtons = Array.isArray(poll.downloadButtons) ? poll.downloadButtons : [];
    const hasNewDlButton = dlButtons.length > baseline.downloadCount;
    const latestDl = hasNewDlButton ? dlButtons[dlButtons.length - 1] : null;
    const isNewResponse = Boolean(poll.lastResponseId && poll.lastResponseId !== baseline.lastResponseId);
    const lastRespDl = poll.lastResponseDownloadButton || null;
    const lastRespDlReady = Boolean(isNewResponse && lastRespDl?.found && lastRespDl.enabled && !lastRespDl.disabledClass);
    const globalDlReady = Boolean(hasNewDlButton && latestDl && latestDl.enabled && !latestDl.disabledClass);

    if (lastRespDlReady || globalDlReady) {
      readyState = poll;
      break;
    }

    const videoReadyCount = Number(poll.videoReadyCount ?? (poll.hasVideoReadyText ? 1 : 0));
    const videoPlayerCount = Number(poll.videoPlayerCount ?? (poll.hasVideoPlayer ? 1 : 0));
    const hasNewResponse =
      Number(poll.responseCount || 0) > baseline.responseCount ||
      isNewResponse;
    const hasNewVideoSignal =
      hasNewDlButton ||
      (isNewResponse && Boolean(lastRespDl?.found || poll.lastResponseHasVideoPlayer)) ||
      videoReadyCount > baseline.videoReadyCount ||
      videoPlayerCount > baseline.videoPlayerCount;

    const latestTextTrim = String(poll.latestResponseText || '').trim();
    if (!poll.stopVisible && hasNewResponse && latestTextTrim && !hasNewVideoSignal) {
      const classifiedNow = classifyDesktopError(poll);
      if (classifiedNow && (classifiedNow.code === 'GEMINI_QUOTA_LIMIT' || classifiedNow.code === 'GEMINI_AUTH_REQUIRED')) {
        throw classifiedNow;
      }
    }
    const looksLikeRefusal = /(cannot|can'?t|unable|sorry|không thể|từ chối|mô hình ngôn ngữ|language model)/i.test(latestTextTrim);
    const isVideoPendingOrReadyText = !looksLikeRefusal && (
      /(?:\bvideo\b.{0,50}\b(?:ready|sẵn sàng)\b|\b(?:ready|sẵn sàng)\b.{0,50}\bvideo\b|generating.*video|đang tạo video)/i.test(latestTextTrim)
    );

    if (!poll.stopVisible && hasNewResponse && latestTextTrim && !hasNewVideoSignal && !isVideoPendingOrReadyText) {
      const classified = classifyDesktopError(poll);
      if (classified && !classified.softenPrompt) {
        throw classified;
      }
      textOnlyPolls += 1;
      if (textOnlyPolls >= 2) {
        if (classified) throw classified;
        const snippet = latestTextTrim.replace(/\s+/g, ' ').slice(0, 220);
        throw makeError(
          'GEMINI_TEXT_ONLY',
          `App Gemini chỉ trả lời văn bản, chưa tạo video: ${snippet}`,
          { retryable: true, softenPrompt: true }
        );
      }
    } else {
      textOnlyPolls = 0;
    }

    if (Date.now() - lastHeartbeatAt >= 20000) {
      lastHeartbeatAt = Date.now();
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      const hint = videoReadyCount > baseline.videoReadyCount
        ? 'Video đã sẵn sàng, chờ nút Tải video xuống khả dụng…'
        : poll.stopVisible
          ? 'Gemini đang tạo video…'
          : 'Đang chờ phản hồi video…';
      report('generating', `${hint} (${elapsedSec}s)`);
    }
  }

  if (!readyState) {
    throw makeError('GEMINI_TIMEOUT', `Hết thời gian chờ App Gemini Desktop tạo video (${Math.round(timeoutMs / 60000)} phút).`, { retryable: true });
  }

  if (shouldStop()) throw makeError('GEMINI_PAUSED', 'Đã tạm dừng trước khi tải video.');

  const targetResponseId = readyState.lastResponseId || '';
  const minDownloadCount = targetResponseId ? 0 : (baseline.downloadCount + 1);
  report('downloading', 'Video đã sẵn sàng! Đang bấm "Tải video xuống" trên App Gemini…');
  const dlStart = Date.now();
  const snapshotBefore = snapshotDownloads(downloadsDir);

  const clickRes = await _runAction('click-download', {
    saveAsPath: rawPath,
    responseId: targetResponseId,
    minDownloadCount,
    backgroundMode,
    timeoutMs: 25000
  });
  if (!clickRes?.clicked) {
    await _runAction('click-download', {
      saveAsPath: rawPath,
      responseId: targetResponseId,
      minDownloadCount,
      backgroundMode,
      useMouseFallback: true,
      timeoutMs: 25000
    });
  }

  const dlResult = await _watchDownload({
    downloadsDir,
    snapshotBefore,
    startedAt: dlStart,
    rawPath,
    timeoutMs: 90000,
    shouldStop,
    report,
    onCheckSaveDialog: async () => {
      return _runAction('save-dialog', { saveAsPath: rawPath, backgroundMode, timeoutMs: 15000 }).catch(() => null);
    },
    onRetryClick: async () => {
      await _runAction('click-download', {
        saveAsPath: rawPath,
        responseId: targetResponseId,
        minDownloadCount,
        backgroundMode,
        useMouseFallback: true,
        timeoutMs: 25000
      });
    }
  });

  report('downloading', `Đã tải video MP4 thành công (${dlResult.metadata.width || '?'}×${dlResult.metadata.height || '?'}, ${Number(dlResult.metadata.duration || 0).toFixed(1)}s).`);
  return {
    rawPath,
    metadata: dlResult.metadata,
    conversationUrl: null,
    account
  };
}

async function listDesktopAccounts({ backgroundMode = true } = {}) {
  if (process.platform !== 'win32') return { ok: true, activeAccount: '', accounts: [] };
  const status = await runUiaAction('status', { backgroundMode, timeoutMs: 15000 });
  if (!status?.installed) {
    throw makeError('GEMINI_DESKTOP_NOT_FOUND', 'Chưa cài đặt App Gemini Desktop (Windows).', { retryable: false, profileBlocked: true });
  }
  if (!status.running) await openGeminiDesktop();
  return runUiaAction('list-accounts', { backgroundMode, timeoutMs: 25000 });
}

async function switchDesktopAccount(email, { backgroundMode = true } = {}) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw makeError('GEMINI_INVALID_ACCOUNT', 'Email tài khoản không hợp lệ.');
  const status = await runUiaAction('status', { backgroundMode, timeoutMs: 15000 });
  if (!status?.installed) {
    throw makeError('GEMINI_DESKTOP_NOT_FOUND', 'Chưa cài đặt App Gemini Desktop (Windows).', { retryable: false, profileBlocked: true });
  }
  if (!status.running) await openGeminiDesktop();
  return runUiaAction('switch-account', { targetEmail: cleanEmail, backgroundMode, timeoutMs: 30000 });
}

async function readDesktopUsage({ backgroundMode = true } = {}) {
  if (process.platform !== 'win32') return { ok: true, found: false };
  const status = await runUiaAction('status', { backgroundMode, timeoutMs: 15000 });
  if (!status?.installed) {
    throw makeError('GEMINI_DESKTOP_NOT_FOUND', 'Chưa cài đặt App Gemini Desktop (Windows).', { retryable: false, profileBlocked: true });
  }
  if (!status.running) await openGeminiDesktop();
  return runUiaAction('read-usage', { backgroundMode, timeoutMs: 25000 });
}

module.exports = {
  UIA_SCRIPT_PATH,
  findGeminiDesktopExecutable,
  resolveDownloadsDir,
  runUiaAction,
  getGeminiDesktopStatus,
  openGeminiDesktop,
  listDesktopAccounts,
  switchDesktopAccount,
  readDesktopUsage,
  snapshotDownloads,
  watchDownloadToFile,
  generateGeminiVideoDesktop
};
