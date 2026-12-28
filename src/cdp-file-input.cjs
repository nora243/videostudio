const fs = require('node:fs');
const path = require('node:path');

const LARGE_FILE_THRESHOLD_BYTES = 45 * 1024 * 1024;
const TRANSFER_LIMIT_RE = /Cannot transfer files larger than|not co-located with the server/i;

function normalizeFileList(files) {
  const arr = Array.isArray(files) ? files : [files];
  return arr.filter(Boolean).map(f => path.resolve(String(f)));
}

function maxFileSizeBytes(files) {
  let max = 0;
  for (const f of files) {
    try {
      const st = fs.statSync(f);
      if (st.size > max) max = st.size;
    } catch {}
  }
  return max;
}

async function setFilesViaCdp(page, target, files) {
  const resolved = normalizeFileList(files);
  if (!resolved.length) throw new Error('Không có file để nạp vào trình duyệt.');
  if (!page || typeof page.context !== 'function') {
    throw new Error('Không mở được phiên CDP để nạp file lớn.');
  }

  const tempKey = `__vsFileInput_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  let cdp = null;
  try {
    await target.evaluate((el, key) => {
      window[key] = el;
    }, tempKey);

    cdp = await page.context().newCDPSession(page);
    const evalRes = await cdp.send('Runtime.evaluate', {
      expression: `(function(){ const el = window[${JSON.stringify(tempKey)}]; delete window[${JSON.stringify(tempKey)}]; return el; })()`,
      returnByValue: false
    });

    const objectId = evalRes?.result?.objectId;
    if (!objectId) {
      throw new Error('Không lấy được tham chiếu input file qua CDP để tải lên file > 50MB.');
    }

    await cdp.send('DOM.setFileInputFiles', {
      files: resolved,
      objectId
    });
  } finally {
    await page.evaluate(key => {
      try { delete window[key]; } catch {}
    }, tempKey).catch(() => {});
    if (cdp) {
      await cdp.detach().catch(() => {});
    }
  }
}

async function setLocalInputFiles(page, target, files, { thresholdBytes = LARGE_FILE_THRESHOLD_BYTES } = {}) {
  const resolved = normalizeFileList(files);
  const canCdp = typeof page?.context === 'function' && typeof target?.evaluate === 'function';
  if (canCdp && maxFileSizeBytes(resolved) >= thresholdBytes) {
    await setFilesViaCdp(page, target, resolved);
    return { method: 'cdp' };
  }
  try {
    await target.setInputFiles(resolved);
    return { method: 'playwright' };
  } catch (err) {
    if (canCdp && TRANSFER_LIMIT_RE.test(String(err?.message || ''))) {
      await setFilesViaCdp(page, target, resolved);
      return { method: 'cdp-fallback' };
    }
    throw err;
  }
}

async function setFileChooserLocalFiles(page, chooser, files, { thresholdBytes = LARGE_FILE_THRESHOLD_BYTES } = {}) {
  const resolved = normalizeFileList(files);
  const el = typeof chooser?.element === 'function' ? chooser.element() : null;
  const canCdp = Boolean(el) && typeof page?.context === 'function' && typeof el?.evaluate === 'function';
  if (canCdp && maxFileSizeBytes(resolved) >= thresholdBytes) {
    await setFilesViaCdp(page, el, resolved);
    return { method: 'cdp' };
  }
  try {
    await chooser.setFiles(resolved);
    return { method: 'playwright' };
  } catch (err) {
    if (canCdp && TRANSFER_LIMIT_RE.test(String(err?.message || ''))) {
      await setFilesViaCdp(page, el, resolved);
      return { method: 'cdp-fallback' };
    }
    throw err;
  }
}

module.exports = {
  LARGE_FILE_THRESHOLD_BYTES,
  setFilesViaCdp,
  setLocalInputFiles,
  setFileChooserLocalFiles
};
