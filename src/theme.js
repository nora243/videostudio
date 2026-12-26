(() => {
  const KEY = 'studio-theme';
  const normalize = value => (value === 'light' ? 'light' : 'dark');
  const readStored = () => {
    try {
      return normalize(localStorage.getItem(KEY));
    } catch {
      return 'dark';
    }
  };
  let current = readStored();
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.dataset.theme = current;
  }

  function syncNative(theme) {
    try {
      const fn = typeof window !== 'undefined' ? window.studio?.setTheme : null;
      if (typeof fn !== 'function') return;
      const result = fn(theme);
      if (result && typeof result.catch === 'function') result.catch(() => {});
    } catch {}
  }

  function syncButton(theme) {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const btn = document.getElementById('theme-toggle');
    if (!btn) return;
    if (theme === 'light') {
      btn.textContent = '☾ Tối';
      btn.setAttribute('aria-pressed', 'true');
      btn.title = 'Chuyển sang chế độ tối';
    } else {
      btn.textContent = '☀ Sáng';
      btn.setAttribute('aria-pressed', 'false');
      btn.title = 'Chuyển sang chế độ sáng';
    }
  }

  function apply(next, persist = true) {
    current = normalize(next);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = current;
    }
    if (persist) {
      try {
        localStorage.setItem(KEY, current);
      } catch {}
    }
    syncButton(current);
    syncNative(current);
    return current;
  }

  function bind() {
    syncButton(current);
    syncNative(current);
    const btn = typeof document !== 'undefined' && typeof document.getElementById === 'function'
      ? document.getElementById('theme-toggle')
      : null;
    if (btn && !btn.dataset?.themeBound) {
      if (btn.dataset) btn.dataset.themeBound = '1';
      btn.addEventListener('click', () => apply(current === 'light' ? 'dark' : 'light', true));
    }
  }

  if (typeof document !== 'undefined') {
    if (document.readyState !== 'loading') bind();
    else document.addEventListener('DOMContentLoaded', bind);
  }

  if (typeof window !== 'undefined') {
    window.themeUI = {
      get: () => current,
      set: value => apply(value, true),
      toggle: () => apply(current === 'light' ? 'dark' : 'light', true)
    };
  }
})();
