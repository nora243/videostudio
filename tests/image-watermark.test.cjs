const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cleanRgbaImageData, swapRedBlue } = require('../src/image-watermark.cjs');

test('swapRedBlue converts BGRA to RGBA and back losslessly', () => {
  const input = Buffer.from([10, 20, 30, 255, 40, 50, 60, 128]);
  const swapped = swapRedBlue(input);
  assert.deepEqual([...swapped], [30, 20, 10, 255, 60, 50, 40, 128]);
  assert.deepEqual([...swapRedBlue(swapped)], [...input]);
});

test('cleanRgbaImageData runs bundled Gemini image watermark engine cleanly', () => {
  const width = 128;
  const height = 128;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = 120;
    rgba[i + 1] = 140;
    rgba[i + 2] = 160;
    rgba[i + 3] = 255;
  }
  const result = cleanRgbaImageData(rgba, width, height);
  assert.equal(result.width, width);
  assert.equal(result.height, height);
  assert.equal(result.data.length, rgba.length);
  assert.equal(typeof result.meta, 'object');
});
