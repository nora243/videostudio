const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { inspectMp4 } = require('./mp4.cjs');

class WatermarkQueue {
  constructor() {
    this._tail = Promise.resolve();
  }
  enqueue(fn) {
    const run = this._tail.then(fn, fn);
    this._tail = run.catch(() => {});
    return run;
  }
}

async function removeVideoWatermarkFile({
  inputFile,
  outputFile,
  executable,
  trimStartSeconds = 0,
  onProgress = () => {},
  shouldStop = () => false
}) {
  if (shouldStop()) throw new Error('Đã tạm dừng khi chuẩn bị xóa watermark.');
  if (!inputFile || !fs.existsSync(inputFile)) {
    throw new Error(`Không tìm thấy video đầu vào để xóa watermark: ${inputFile}`);
  }
  const execPath = typeof executable === 'function' ? executable() : executable;
  if (!execPath) {
    throw new Error('Cần cài Chrome hoặc Microsoft Edge để xóa watermark video.');
  }
  const engine = path.join(__dirname, 'vendor/gwr/video-engine.js');
  if (!fs.existsSync(engine)) {
    throw new Error('Không tìm thấy engine xóa watermark (vendor/gwr/video-engine.js).');
  }

  let browser, server, staging;
  const partFile = outputFile + '.part';
  try {
    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    server = http.createServer((req, res) => {
      if (req.url === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end('<input type="file" id="files"><script type="module">import * as engine from "/engine.js";window.engine=engine;</script>');
      } else if (req.url === '/engine.js') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        fs.createReadStream(engine).pipe(res);
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    const { chromium } = require('playwright-core');
    browser = await chromium.launch({ executablePath: execPath, headless: true });
    if (shouldStop()) throw new Error('Đã tạm dừng khi khởi chạy xóa watermark.');

    const page = await browser.newPage({ acceptDownloads: true });
    page.setDefaultTimeout(30 * 60 * 1000);
    await page.exposeFunction('gvwProgress', p => {
      const value = typeof p === 'number' ? p : Number(p?.progress) || 0;
      onProgress(Math.max(0, Math.min(1, value)));
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => !!window.engine);

    const base = path.join(os.tmpdir(), 'vs-gvw');
    fs.mkdirSync(base, { recursive: true });
    staging = fs.mkdtempSync(path.join(base, 'job-'));
    const stagedInput = path.join(staging, 'input.mp4');
    await fs.promises.copyFile(inputFile, stagedInput);

    await page.locator('#files').setInputFiles([stagedInput]);
    const readable = await page.evaluate(async () => {
      const file = document.querySelector('#files').files[0];
      if (!file) return { size: 0, bytes: 0 };
      const bytes = (await file.slice(0, 32).arrayBuffer()).byteLength;
      return { size: file.size, bytes };
    });
    if (!readable.size || readable.bytes < 8) {
      throw new Error('Không đọc được dữ liệu video đầu vào để xóa watermark.');
    }
    if (shouldStop()) throw new Error('Đã tạm dừng khi chuẩn bị xóa watermark.');

    const trimStart = Number.isFinite(Number(trimStartSeconds)) && Number(trimStartSeconds) > 0
      ? Number(trimStartSeconds)
      : 0;
    const report = await page.evaluate(async ({ trimStart }) => {
      const blob = document.querySelector('#files').files[0];
      const metadata = await window.engine.inspectGeminiVideoFile(blob);
      const bitrate = Math.max(40000000, Math.ceil((blob.size * 8) / Math.max(metadata.duration || 1, 1) * 1.5));
      const r = await window.engine.removeGeminiVideoWatermark(blob, {
        videoBitrate: bitrate,
        preserveAudio: true,
        allowLowConfidence: true,
        denoiseBackend: 'none',
        trimStartSeconds: trimStart,
        onProgress: p => window.gvwProgress(p)
      });
      window.gvwBlob = r.blob;
      return {
        metadata: r.metadata,
        detection: {
          isConfident: Boolean(r.detection?.isConfident),
          watermarkKind: r.detection?.watermarkKind || null,
          position: r.detection?.position || null
        },
        audioCopied: Boolean(r.audioCopied),
        audioSkipReason: r.audioSkipReason || null,
        processedFrames: r.processedFrames || 0,
        trimmedStartSec: trimStart
      };
    }, { trimStart });

    if (shouldStop()) throw new Error('Đã tạm dừng trước khi lưu file đã xóa watermark.');

    const dlPromise = page.waitForEvent('download', { timeout: 120000 });
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(window.gvwBlob);
      a.download = 'clean.mp4';
      a.click();
    });
    const download = await dlPromise;
    await download.saveAs(partFile);

    const metadata = inspectMp4(partFile, { maxBytes: Infinity });
    fs.renameSync(partFile, outputFile);
    onProgress(1);
    return {
      file: outputFile,
      metadata,
      report
    };
  } catch (err) {
    try { if (fs.existsSync(partFile)) fs.unlinkSync(partFile); } catch {}
    throw err;
  } finally {
    await browser?.close().catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
    if (staging) {
      const base = path.resolve(os.tmpdir(), 'vs-gvw');
      if (path.dirname(path.resolve(staging)) === base && path.basename(staging).startsWith('job-')) {
        fs.rmSync(staging, { recursive: true, force: true });
      }
    }
  }
}

async function trimVideoFile({
  inputFile,
  outputFile,
  executable,
  trimStartSeconds = 0,
  onProgress = () => {},
  shouldStop = () => false
}) {
  if (shouldStop()) throw new Error('Đã tạm dừng khi chuẩn bị cắt video.');
  if (!inputFile || !fs.existsSync(inputFile)) {
    throw new Error(`Không tìm thấy video đầu vào để cắt: ${inputFile}`);
  }
  const trimStart = Number.isFinite(Number(trimStartSeconds)) && Number(trimStartSeconds) > 0
    ? Number(trimStartSeconds)
    : 0;
  if (trimStart <= 0) {
    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    const partFile = outputFile + '.part';
    await fs.promises.copyFile(inputFile, partFile);
    fs.renameSync(partFile, outputFile);
    const metadata = inspectMp4(outputFile, { maxBytes: Infinity });
    onProgress(1);
    return { file: outputFile, metadata, strategy: 'copy', audioCopied: true, processedFrames: 0 };
  }
  const execPath = typeof executable === 'function' ? executable() : executable;
  if (!execPath) {
    throw new Error('Cần cài Chrome hoặc Microsoft Edge để cắt video.');
  }
  const engine = path.join(__dirname, 'vendor/gwr/video-engine.js');
  if (!fs.existsSync(engine)) {
    throw new Error('Không tìm thấy engine xử lý video (vendor/gwr/video-engine.js).');
  }

  let browser, server, staging;
  const partFile = outputFile + '.part';
  try {
    fs.mkdirSync(path.dirname(outputFile), { recursive: true });
    server = http.createServer((req, res) => {
      if (req.url === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end('<input type="file" id="files"><script type="module">import * as engine from "/engine.js";window.engine=engine;</script>');
      } else if (req.url === '/engine.js') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        fs.createReadStream(engine).pipe(res);
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

    const { chromium } = require('playwright-core');
    browser = await chromium.launch({ executablePath: execPath, headless: true });
    if (shouldStop()) throw new Error('Đã tạm dừng khi khởi chạy cắt video.');

    const page = await browser.newPage({ acceptDownloads: true });
    page.setDefaultTimeout(30 * 60 * 1000);
    await page.exposeFunction('gvwProgress', p => {
      const value = typeof p === 'number' ? p : Number(p?.progress) || 0;
      onProgress(Math.max(0, Math.min(1, value)));
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => !!window.engine);

    const base = path.join(os.tmpdir(), 'vs-gvw');
    fs.mkdirSync(base, { recursive: true });
    staging = fs.mkdtempSync(path.join(base, 'job-'));
    const stagedInput = path.join(staging, 'input.mp4');
    await fs.promises.copyFile(inputFile, stagedInput);

    await page.locator('#files').setInputFiles([stagedInput]);
    const readable = await page.evaluate(async () => {
      const file = document.querySelector('#files').files[0];
      if (!file) return { size: 0, bytes: 0 };
      const bytes = (await file.slice(0, 32).arrayBuffer()).byteLength;
      return { size: file.size, bytes };
    });
    if (!readable.size || readable.bytes < 8) {
      throw new Error('Không đọc được dữ liệu video đầu vào để cắt.');
    }
    if (shouldStop()) throw new Error('Đã tạm dừng khi chuẩn bị cắt video.');

    const report = await page.evaluate(async ({ trimStart }) => {
      const blob = document.querySelector('#files').files[0];
      const metadata = await window.engine.inspectGeminiVideoFile(blob);
      const bitrate = Math.max(40000000, Math.ceil((blob.size * 8) / Math.max(metadata.duration || 1, 1) * 1.5));
      const r = await window.engine.trimVideo(blob, {
        trimStartSeconds: trimStart,
        videoBitrate: bitrate,
        preserveAudio: true,
        onProgress: p => window.gvwProgress(p)
      });
      window.gvwBlob = r.blob;
      return {
        metadata: r.metadata,
        strategy: r.strategy,
        audioCopied: Boolean(r.audioCopied),
        processedFrames: r.processedFrames || 0,
        trimmedStartSec: trimStart
      };
    }, { trimStart });

    if (shouldStop()) throw new Error('Đã tạm dừng trước khi lưu file đã cắt.');

    const dlPromise = page.waitForEvent('download', { timeout: 120000 });
    await page.evaluate(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(window.gvwBlob);
      a.download = 'trimmed.mp4';
      a.click();
    });
    const download = await dlPromise;
    await download.saveAs(partFile);

    const metadata = inspectMp4(partFile, { maxBytes: Infinity });
    fs.renameSync(partFile, outputFile);
    onProgress(1);
    return {
      file: outputFile,
      metadata,
      strategy: report.strategy,
      audioCopied: report.audioCopied,
      processedFrames: report.processedFrames,
      trimmedStartSec: trimStart
    };
  } catch (err) {
    try { if (fs.existsSync(partFile)) fs.unlinkSync(partFile); } catch {}
    throw err;
  } finally {
    await browser?.close().catch(() => {});
    if (server) await new Promise(resolve => server.close(resolve));
    if (staging) {
      const base = path.resolve(os.tmpdir(), 'vs-gvw');
      if (path.dirname(path.resolve(staging)) === base && path.basename(staging).startsWith('job-')) {
        fs.rmSync(staging, { recursive: true, force: true });
      }
    }
  }
}

module.exports = { WatermarkQueue, removeVideoWatermarkFile, trimVideoFile };
