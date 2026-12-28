const https = require('node:https');

function sanitizeToken(text, token) {
  let out = String(text || '');
  if (token) {
    out = out.split(token).join('[REDACTED]');
  }
  return out;
}

function sendTelegramMessage({ botToken, chatId, text, timeoutMs = 10000 }) {
  const token = String(botToken || '').trim();
  const chat = String(chatId || '').trim();
  const bodyText = String(text || '').trim().slice(0, 4000);

  if (!token) {
    return Promise.reject(new Error('Chưa cấu hình Telegram Bot Token.'));
  }
  if (!chat) {
    return Promise.reject(new Error('Chưa cấu hình Telegram Chat ID.'));
  }
  if (!bodyText) {
    return Promise.reject(new Error('Nội dung thông báo Telegram trống.'));
  }

  const payload = JSON.stringify({
    chat_id: chat,
    text: bodyText,
    disable_web_page_preview: true
  });

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.telegram.org',
      path: `/bot${encodeURIComponent(token)}/sendMessage`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload, 'utf8')
      },
      timeout: timeoutMs
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch {}
        if (res.statusCode >= 200 && res.statusCode < 300 && parsed?.ok) {
          resolve({ ok: true, messageId: parsed.result?.message_id ?? null });
          return;
        }
        const desc = sanitizeToken(parsed?.description || raw.slice(0, 200) || `HTTP ${res.statusCode}`, token);
        reject(new Error(`Telegram API lỗi (${res.statusCode}): ${desc}`));
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error('Hết thời gian kết nối tới Telegram API.'));
    });
    req.on('error', err => {
      reject(new Error(`Không gửi được Telegram: ${sanitizeToken(err.message, token)}`));
    });
    req.write(payload);
    req.end();
  });
}

function formatDuration(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}p ${s}s`;
  const h = Math.floor(m / 60);
  return `${h}g ${m % 60}p`;
}

function summarizeScripts(tasks = []) {
  const byScript = new Map();
  for (const t of tasks || []) {
    const key = t.scriptStem || t.scriptFileName || 'script';
    if (!byScript.has(key)) byScript.set(key, { done: 0, total: 0, failed: 0 });
    const stat = byScript.get(key);
    stat.total += 1;
    if (t.status === 'completed') stat.done += 1;
    if (t.status === 'failed') stat.failed += 1;
  }
  const lines = [];
  for (const [name, stat] of byScript.entries()) {
    lines.push(`• ${name}: ${stat.done}/${stat.total}${stat.failed ? ` (lỗi ${stat.failed})` : ''}`);
    if (lines.length >= 10) {
      if (byScript.size > 10) lines.push(`• … và ${byScript.size - 10} kịch bản khác`);
      break;
    }
  }
  return lines;
}

function formatGeminiRunNotification({
  outcome,
  executionMode = 'browser',
  desktopTaskMode = false,
  metrics = {},
  tasks = [],
  profileStates = {},
  reason = '',
  elapsedSec = 0,
  outputsDir = ''
}) {
  const modeLabel = executionMode === 'desktop'
    ? (desktopTaskMode ? 'App Gemini Desktop (1 luồng Nhiệm vụ)' : 'App Gemini Desktop')
    : 'Chrome đa profile';
  const total = Number(metrics.total || tasks.length || 0);
  const completed = Number(metrics.completed || 0);
  const failed = Number(metrics.failed || 0);
  const skipped = Number(metrics.skipped || 0);
  const pending = Number((metrics.queued || 0) + (metrics.interrupted || 0));

  const lines = [];
  if (outcome === 'completed') {
    lines.push('✅ Video Studio · Hoàn tất tạo video Gemini');
  } else if (outcome === 'completed_with_errors') {
    lines.push('⚠️ Video Studio · Hoàn tất hàng đợi (có lỗi)');
  } else {
    lines.push('🛑 Video Studio · Tool bị dừng do lỗi');
  }

  lines.push(`Chế độ: ${modeLabel}`);
  lines.push(`Tiến độ: ${completed}/${total} hoàn tất${failed ? ` · ${failed} lỗi` : ''}${skipped ? ` · ${skipped} bỏ qua` : ''}${pending ? ` · ${pending} còn chờ` : ''}`);
  if (elapsedSec > 0) {
    lines.push(`Thời gian: ${formatDuration(elapsedSec)}`);
  }

  if (outcome === 'stopped_error') {
    const stateErrors = Object.values(profileStates || {})
      .map(s => s?.error)
      .filter(Boolean);
    const stopReason = String(reason || stateErrors[0] || 'Không rõ nguyên nhân.').trim();
    lines.push(`Lý do dừng: ${stopReason.slice(0, 500)}`);
  }

  const failedTasks = (tasks || []).filter(t => t.status === 'failed');
  if (failedTasks.length > 0) {
    lines.push('', 'Cảnh lỗi:');
    for (const ft of failedTasks.slice(0, 5)) {
      const errMsg = String(ft.error || ft.errorCode || 'Lỗi').replace(/\s+/g, ' ').slice(0, 140);
      lines.push(`• ${ft.scriptStem}/${ft.sceneId}: ${errMsg}`);
    }
    if (failedTasks.length > 5) {
      lines.push(`• … và ${failedTasks.length - 5} cảnh lỗi khác`);
    }
  }

  const scriptLines = summarizeScripts(tasks);
  if (scriptLines.length > 0) {
    lines.push('', 'Kịch bản:', ...scriptLines);
  }

  if (outputsDir) {
    lines.push('', `Output: ${outputsDir}`);
  }
  return lines.join('\n').slice(0, 4000);
}

module.exports = {
  sendTelegramMessage,
  formatGeminiRunNotification
};
