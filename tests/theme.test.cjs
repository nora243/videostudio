const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const srcDir = path.join(__dirname, '..', 'src');
const themeJsSource = fs.readFileSync(path.join(srcDir, 'theme.js'), 'utf8');

function createHarness(initialStored = null, setThemeImpl = null) {
  const storage = new Map();
  if (initialStored !== null) storage.set('studio-theme', initialStored);
  const attrs = new Map();
  const listeners = new Map();
  const nativeCalls = [];

  const toggleBtn = {
    textContent: '',
    title: '',
    dataset: {},
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.get(name); },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    click() {
      for (const fn of listeners.get('click') || []) fn();
    }
  };

  const doc = {
    readyState: 'complete',
    documentElement: { dataset: {} },
    getElementById(id) { return id === 'theme-toggle' ? toggleBtn : null; },
    addEventListener() {}
  };

  const win = {
    studio: setThemeImpl
      ? { setTheme: theme => { nativeCalls.push(theme); return setThemeImpl(theme); } }
      : { setTheme: theme => { nativeCalls.push(theme); return Promise.resolve({ ok: true, data: { theme } }); } }
  };

  const context = vm.createContext({
    document: doc,
    window: win,
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value))
    }
  });

  vm.runInContext(themeJsSource, context);
  return { doc, win, storage, toggleBtn, nativeCalls };
}

test('theme.js defaults to dark, toggles to light, persists and syncs native theme', () => {
  const h = createHarness();
  assert.equal(h.doc.documentElement.dataset.theme, 'dark');
  assert.equal(h.win.themeUI.get(), 'dark');
  assert.equal(h.toggleBtn.textContent, '☀ Sáng');
  assert.equal(h.toggleBtn.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(h.nativeCalls, ['dark']);

  h.toggleBtn.click();
  assert.equal(h.doc.documentElement.dataset.theme, 'light');
  assert.equal(h.win.themeUI.get(), 'light');
  assert.equal(h.storage.get('studio-theme'), 'light');
  assert.equal(h.toggleBtn.textContent, '☾ Tối');
  assert.equal(h.toggleBtn.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(h.nativeCalls, ['dark', 'light']);

  h.win.themeUI.toggle();
  assert.equal(h.doc.documentElement.dataset.theme, 'dark');
  assert.equal(h.storage.get('studio-theme'), 'dark');
});

test('theme.js restores saved light mode and falls back to dark on invalid values', () => {
  const restored = createHarness('light');
  assert.equal(restored.doc.documentElement.dataset.theme, 'light');
  assert.equal(restored.toggleBtn.textContent, '☾ Tối');
  assert.equal(restored.toggleBtn.getAttribute('aria-pressed'), 'true');

  const invalid = createHarness('sepia');
  assert.equal(invalid.doc.documentElement.dataset.theme, 'dark');
  assert.equal(invalid.win.themeUI.get(), 'dark');
});

test('theme.js ignores rejected setTheme IPC errors so UI toggle still works', () => {
  const h = createHarness('dark', () => Promise.reject(new Error('No handler')));
  assert.doesNotThrow(() => h.toggleBtn.click());
  assert.equal(h.doc.documentElement.dataset.theme, 'light');
  assert.equal(h.storage.get('studio-theme'), 'light');
});

test('index.html, theme.css, preload.cjs and main.cjs wire light/dark mode properly', () => {
  const indexHtml = fs.readFileSync(path.join(srcDir, 'index.html'), 'utf8');
  const themeCss = fs.readFileSync(path.join(srcDir, 'theme.css'), 'utf8');
  const preloadCjs = fs.readFileSync(path.join(srcDir, 'preload.cjs'), 'utf8');
  const mainCjs = fs.readFileSync(path.join(srcDir, 'main.cjs'), 'utf8');

  assert.match(indexHtml, /<link rel="stylesheet" href="theme\.css">/);
  assert.match(indexHtml, /<script src="theme\.js"><\/script>/);
  assert.match(indexHtml, /id="theme-toggle"/);
  assert.ok(indexHtml.indexOf('publish.css') < indexHtml.indexOf('theme.css'), 'theme.css must load last');
  assert.match(themeCss, /:root\[data-theme="light"\]/);
  assert.match(themeCss, /color-scheme:\s*light/);
  assert.match(preloadCjs, /setTheme:\s*theme\s*=>\s*ipcRenderer\.invoke\('theme-set',\s*theme\)/);
  assert.match(mainCjs, /nativeTheme/);
  assert.match(mainCjs, /handle\('theme-set'/);
});
