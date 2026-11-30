const fs = require('node:fs');
const path = require('node:path');
const { removeWatermarkFromImageDataSync } = require('./vendor/gwr/image-engine.cjs');

function swapRedBlue(buffer) {
  const out = Buffer.allocUnsafe(buffer.length);
  for (let i = 0; i < buffer.length; i += 4) {
    out[i] = buffer[i + 2];
    out[i + 1] = buffer[i + 1];
    out[i + 2] = buffer[i];
    out[i + 3] = buffer[i + 3];
  }
  return out;
}

function cleanRgbaImageData(rgba, width, height, options = {}) {
  const data = rgba instanceof Uint8ClampedArray ? new Uint8ClampedArray(rgba) : new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  const result = removeWatermarkFromImageDataSync({ data, width, height }, options);
  return {
    data: result.imageData.data,
    width: result.imageData.width,
    height: result.imageData.height,
    meta: result.meta || {}
  };
}

function removeImageWatermarkFile(inputPath, outputPath = inputPath, options = {}) {
  let nativeImage;
  try {
    ({ nativeImage } = require('electron'));
  } catch {
    throw new Error('Không thể nạp Electron nativeImage để xóa watermark ảnh.');
  }
  const image = nativeImage.createFromPath(inputPath);
  if (image.isEmpty()) throw new Error('Ảnh tải về không hợp lệ hoặc không đọc được.');
  const { width, height } = image.getSize();
  if (!width || !height) throw new Error('Kích thước ảnh không hợp lệ.');

  // Electron nativeImage.toBitmap() uses BGRA byte order on Windows/Linux.
  const bgra = image.toBitmap();
  const rgba = swapRedBlue(bgra);
  const cleaned = cleanRgbaImageData(rgba, width, height, options);
  const outBgra = swapRedBlue(Buffer.from(cleaned.data.buffer, cleaned.data.byteOffset, cleaned.data.byteLength));
  const outImage = nativeImage.createFromBitmap(outBgra, { width: cleaned.width, height: cleaned.height });
  const png = outImage.toPNG();

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const temp = outputPath + '.tmp';
  fs.writeFileSync(temp, png);
  fs.renameSync(temp, outputPath);

  return {
    width: cleaned.width,
    height: cleaned.height,
    watermarkRemoved: Boolean(cleaned.meta?.applied),
    skipped: Boolean(cleaned.meta?.skipped),
    reason: cleaned.meta?.skipReason || null,
    confidence: cleaned.meta?.confidence ?? null,
    outputPath
  };
}

module.exports = {
  cleanRgbaImageData,
  removeImageWatermarkFile,
  swapRedBlue
};
