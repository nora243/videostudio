const fs = require('node:fs');
const path = require('node:path');
const { isServiceUrl, urls } = require('./service-urls.cjs');
const { sendGemini, responseSnapshot } = require('./gemini.cjs');
const { beginDownload } = require('./download-file.cjs');
const { removeImageWatermarkFile } = require('./image-watermark.cjs');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stopPattern = /Ngừng tạo câu trả lời|Dừng tạo câu trả lời|Stop response|Stop generating/i;

function upgradeGoogleImageUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  if (/googleusercontent\.com|ggpht\.com/i.test(value)) {
    return value.replace(/=w\d+(?:-h\d+)?(?:-rj)?(?:-[a-z0-9]+)*$/i, '=s0').replace(/=s\d+(?:-rj)?(?:-[a-z0-9]+)*$/i, '=s0');
  }
  return value;
}

async function inspectGeneratedImage(page) {
  return page.evaluate(() => {
    const responses = Array.from(document.querySelectorAll('model-response'));
    if (!responses.length) return { count: 0, found: false };
    const last = responses[responses.length - 1];
    const uploaderSel = '[data-test-id="image-preview"],uploader-file-preview,uploader-file-preview-container,.attachment-preview-wrapper,.file-preview-container';
    const containers = Array.from(last.querySelectorAll('generated-image, .generated-image-container, single-image'));
    const imgs = containers.length
      ? containers.flatMap(c => Array.from(c.querySelectorAll('img')))
      : Array.from(last.querySelectorAll('img'));
    const valid = imgs.filter(img => {
      if (img.closest(uploaderSel)) return false;
      const src = img.currentSrc || img.src || '';
      if (!src || src.includes('googleusercontent.com/a/')) return false;
      const w = Math.max(img.naturalWidth || 0, img.width || 0);
      const h = Math.max(img.naturalHeight || 0, img.height || 0);
      return img.complete && w >= 200 && h >= 200;
    });
    if (!valid.length) return { count: responses.length, found: false, text: (last.innerText || '').trim().slice(0, 400) };
    const target = valid[valid.length - 1];
    return {
      count: responses.length,
      found: true,
      src: target.currentSrc || target.src || '',
      width: target.naturalWidth || target.width || 0,
      height: target.naturalHeight || target.height || 0
    };
  });
}

async function waitForGeneratedImage(page, baseline, timeout = 180000, shouldStop = () => false) {
  const deadline = Date.now() + timeout;
  let noImageCompleteSince = 0;
  while (Date.now() < deadline) {
    if (shouldStop()) throw new Error('Đã tạm dừng tạo ảnh trên Gemini.');
    if (page.isClosed() || !isServiceUrl('gemini', page.url())) {
      throw new Error('Tab Gemini đã đóng hoặc chuyển trang khi đang tạo ảnh.');
    }
    const snap = await responseSnapshot(page);
    const isNew = snap.key ? snap.key !== baseline.key : snap.count > baseline.count;
    if (isNew) {
      const img = await inspectGeneratedImage(page);
      const generating = await page.getByRole('button', { name: stopPattern }).isVisible().catch(() => false);
      if (img.found && !generating) {
        await pause(1200);
        return img;
      }
      if (!img.found && snap.complete && !generating) {
        if (!noImageCompleteSince) noImageCompleteSince = Date.now();
        if (Date.now() - noImageCompleteSince >= 4000) {
          throw new Error('Gemini không trả về hình ảnh. Phản hồi: ' + (img.text || snap.text || 'Trống').slice(0, 240));
        }
      } else {
        noImageCompleteSince = 0;
      }
    }
    await pause(900);
  }
  throw new Error('Hết thời gian chờ Gemini tạo ảnh (3 phút). Bấm Thử lại để tạo lại ảnh này.');
}

async function downloadGeminiImageToFile(page, imageInfo, rawPath) {
  fs.mkdirSync(path.dirname(rawPath), { recursive: true });

  // Method A: Click Gemini's built-in full-size download button inside the last model-response.
  try {
    const lastResponse = page.locator('model-response').last();
    const container = lastResponse.locator('generated-image, .generated-image-container, single-image').last();
    if (await container.count()) {
      await container.hover({ timeout: 3000 }).catch(() => {});
      await pause(300);
    }
    const downloadBtn = lastResponse.locator(
      'button[aria-label*="Tải xuống" i], button[aria-label*="Download" i], button[data-test-id*="download" i]'
    ).first();
    if (await downloadBtn.isVisible().catch(() => false)) {
      const transfer = await beginDownload(page, rawPath);
      try {
        const pending = page.waitForEvent('download', { timeout: 25000 });
        pending.catch(() => {});
        await downloadBtn.click({ timeout: 5000 });
        const dl = await pending;
        await transfer.save(dl, 30000);
        if (fs.existsSync(rawPath) && fs.statSync(rawPath).size > 1024) return 'download-button';
      } finally {
        await transfer.close();
      }
    }
  } catch { /* Fallback to authenticated fetch or canvas */ }

  // Method B: Fetch full-res URL using browser session cookies.
  const fullUrl = upgradeGoogleImageUrl(imageInfo.src);
  if (fullUrl) {
    const fetched = await page.evaluate(async url => {
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) return null;
        const blob = await res.blob();
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return { base64: btoa(binary), type: blob.type || 'image/png' };
      } catch {
        return null;
      }
    }, fullUrl);
    if (fetched?.base64) {
      const buffer = Buffer.from(fetched.base64, 'base64');
      if (buffer.length > 1024) {
        fs.writeFileSync(rawPath, buffer);
        return 'session-fetch';
      }
    }
  }

  // Method C: Canvas extraction from the rendered generated <img>.
  const canvasData = await page.evaluate(() => {
    const responses = Array.from(document.querySelectorAll('model-response'));
    if (!responses.length) return null;
    const last = responses[responses.length - 1];
    const imgs = Array.from(last.querySelectorAll('generated-image img, .generated-image-container img, single-image img, img'))
      .filter(i => i.complete && (i.naturalWidth || 0) >= 200 && (i.naturalHeight || 0) >= 200);
    const img = imgs[imgs.length - 1];
    if (!img) return null;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
      return canvas.toDataURL('image/png').split(',')[1] || null;
    } catch {
      return null;
    }
  });
  if (canvasData) {
    fs.writeFileSync(rawPath, Buffer.from(canvasData, 'base64'));
    return 'canvas';
  }

  throw new Error('Đã thấy ảnh trên Gemini nhưng không tải được file ảnh gốc về máy.');
}

async function generateAndCleanGeminiImage(page, { prompt, targetPath, report = () => {}, shouldStop = () => false, cleanWatermark = removeImageWatermarkFile }) {
  if (shouldStop()) throw new Error('Đã tạm dừng tạo ảnh.');
  report('gemini.image.open', 'Mở hội thoại Gemini mới để tạo ảnh sạch, không lẫn ngữ cảnh');
  await page.goto(urls.gemini, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pause(800);

  let baseline = { count: 0, key: '' };
  report('gemini.image.send', 'Gửi prompt tạo ảnh lên Gemini');
  await sendGemini(page, prompt, b => { baseline = b; });

  report('gemini.image.wait', 'Đang chờ Gemini vẽ ảnh…');
  const imageInfo = await waitForGeneratedImage(page, baseline, 180000, shouldStop);

  const rawPath = targetPath + '.raw.png';
  report('gemini.image.download', 'Tải ảnh gốc từ Gemini về máy');
  const downloadMethod = await downloadGeminiImageToFile(page, imageInfo, rawPath);

  report('gemini.image.watermark', 'Kiểm tra và xóa watermark Gemini trên ảnh');
  try {
    const cleanReport = cleanWatermark(rawPath, targetPath);
    try { fs.unlinkSync(rawPath); } catch {}
    return {
      file: targetPath,
      width: cleanReport.width,
      height: cleanReport.height,
      watermarkRemoved: Boolean(cleanReport.watermarkRemoved),
      watermarkSkipped: Boolean(cleanReport.skipped),
      watermarkReason: cleanReport.reason || null,
      confidence: cleanReport.confidence ?? null,
      downloadMethod
    };
  } catch (error) {
    try { fs.unlinkSync(rawPath); } catch {}
    throw error;
  }
}

module.exports = {
  upgradeGoogleImageUrl,
  inspectGeneratedImage,
  waitForGeneratedImage,
  downloadGeminiImageToFile,
  generateAndCleanGeminiImage
};
