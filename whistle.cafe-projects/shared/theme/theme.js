(() => {
  const key = 'cafe-theme';
  const modes = ['light', 'dark', 'system'];
  const labels = { light: '浅色', dark: '深色', system: '跟随系统' };
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  let mode = 'system';
  let button;

  function applyTheme() {
    const theme = mode === 'system' ? (systemTheme.matches ? 'dark' : 'light') : mode;
    document.documentElement.dataset.theme = theme;
    if (!button) return;
    button.dataset.mode = mode;
    const next = modes[(modes.indexOf(mode) + 1) % modes.length];
    const label = `当前主题为${labels[mode]}，点击切换为${labels[next]}`;
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function readMode(value) {
    mode = modes.includes(value) ? value : 'system';
  }

  try { readMode(localStorage.getItem(key)); } catch { /* Storage can be unavailable. */ }
  applyTheme();
  systemTheme.addEventListener('change', applyTheme);
  window.addEventListener('storage', event => {
    if (event.key !== key && event.key !== null) return;
    readMode(event.newValue);
    applyTheme();
  });

  document.addEventListener('DOMContentLoaded', () => {
    button = document.querySelector('#theme-toggle');
    if (!button) return;
    applyTheme();
    button.addEventListener('click', () => {
      mode = modes[(modes.indexOf(mode) + 1) % modes.length];
      try { localStorage.setItem(key, mode); } catch { /* Keep the selection for this page. */ }
      applyTheme();
    });
  });
})();
