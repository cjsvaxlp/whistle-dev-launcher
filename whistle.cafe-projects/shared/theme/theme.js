(() => {
  if (window.cafeThemeLoaded) return;
  const key = 'cafe-theme';
  const modes = ['light', 'dark', 'system'];
  const labels = { light: '浅色', dark: '深色', system: '跟随系统' };
  const systemTheme = matchMedia('(prefers-color-scheme: dark)');
  let mode = 'system';
  let button;

  function nextMode() {
    const order = systemTheme.matches ? ['system', 'light', 'dark'] : ['system', 'dark', 'light'];
    return order[(order.indexOf(mode) + 1) % order.length];
  }

  function applyTheme() {
    const theme = mode === 'system' ? (systemTheme.matches ? 'dark' : 'light') : mode;
    document.documentElement.dataset.theme = theme;
    if (!button) return;
    button.dataset.mode = mode;
    const next = nextMode();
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

  function bindButton() {
    button = document.querySelector('#theme-toggle');
    if (!button) return;
    applyTheme();
    button.addEventListener('click', () => {
      mode = nextMode();
      try { localStorage.setItem(key, mode); } catch { /* Keep the selection for this page. */ }
      applyTheme();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindButton, { once: true });
  else bindButton();
  window.cafeThemeLoaded = true;
})();
