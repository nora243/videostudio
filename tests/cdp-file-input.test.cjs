const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setLocalInputFiles, setFileChooserLocalFiles } = require('../src/cdp-file-input.cjs');

function makeTempFile(t, sizeBytes = 128) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-cdp-fi-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'video.mp4');
  fs.writeFileSync(file, Buffer.alloc(sizeBytes));
  return file;
}

function makeFakePage() {
  const cdpCalls = [];
  let detached = false;
  let cleaned = false;
  const page = {
    context: () => ({
      newCDPSession: async () => ({
        send: async (method, params) => {
          cdpCalls.push({ method, params });
          if (method === 'Runtime.evaluate') {
            return { result: { objectId: 'obj-123' } };
          }
          return {};
        },
        detach: async () => { detached = true; }
      })
    }),
    evaluate: async () => { cleaned = true; }
  };
  return { page, cdpCalls, isDetached: () => detached, isCleaned: () => cleaned };
}

test('setLocalInputFiles uses Playwright setInputFiles for small files', async t => {
  const file = makeTempFile(t, 1024);
  const { page, cdpCalls } = makeFakePage();
  let seenFiles = null;
  const locator = {
    setInputFiles: async files => { seenFiles = files; },
    evaluate: async () => {}
  };

  const res = await setLocalInputFiles(page, locator, file);
  assert.equal(res.method, 'playwright');
  assert.deepEqual(seenFiles, [path.resolve(file)]);
  assert.equal(cdpCalls.length, 0);
});

test('setLocalInputFiles uses CDP DOM.setFileInputFiles directly when file >= threshold', async t => {
  const file = makeTempFile(t, 2048);
  const { page, cdpCalls, isDetached, isCleaned } = makeFakePage();
  let pwCalled = false;
  const locator = {
    setInputFiles: async () => { pwCalled = true; },
    evaluate: async () => {}
  };

  const res = await setLocalInputFiles(page, locator, file, { thresholdBytes: 1024 });
  assert.equal(res.method, 'cdp');
  assert.equal(pwCalled, false);
  assert.equal(cdpCalls.length, 2);
  assert.equal(cdpCalls[0].method, 'Runtime.evaluate');
  assert.equal(cdpCalls[1].method, 'DOM.setFileInputFiles');
  assert.deepEqual(cdpCalls[1].params, { files: [path.resolve(file)], objectId: 'obj-123' });
  assert.equal(isDetached(), true);
  assert.equal(isCleaned(), true);
});

test('setLocalInputFiles and setFileChooserLocalFiles fall back to CDP on 50MB transfer error', async t => {
  const file = makeTempFile(t, 512);
  const err50 = new Error('locator.setInputFiles: Cannot transfer files larger than 50Mb to a browser not co-located with the server');

  const p1 = makeFakePage();
  const locator = {
    setInputFiles: async () => { throw err50; },
    evaluate: async () => {}
  };
  const r1 = await setLocalInputFiles(p1.page, locator, file);
  assert.equal(r1.method, 'cdp-fallback');
  assert.equal(p1.cdpCalls[1].method, 'DOM.setFileInputFiles');

  const p2 = makeFakePage();
  const el = { evaluate: async () => {} };
  const chooser = {
    element: () => el,
    setFiles: async () => { throw err50; }
  };
  const r2 = await setFileChooserLocalFiles(p2.page, chooser, file);
  assert.equal(r2.method, 'cdp-fallback');
  assert.equal(p2.cdpCalls[1].method, 'DOM.setFileInputFiles');
  assert.equal(p2.isDetached(), true);
});
