import { post } from '../../shared/http/client.mjs';
import { isExpectedDisconnect, isExpectedConnectionError } from '../../shared/http/connection-state.mjs';
import { showError, showInfo } from '../../shared/toast/toast.mjs';

export async function bindProxyMode() {
  const control = document.querySelector('#proxy-mode-picker');
  const browserOption = document.querySelector('#enable-browser-proxy');
  const browserTip = document.querySelector('#browser-option-tip');
  let busy = false;
  let lastError = '';
  let lastNotice = '';
  let requestedMode = null;
  let refreshTimer;
  function notifyPending(message) {
    const notice = message ? message.replace(/[…。.]+$/u, '') : '';
    if (notice && notice !== lastNotice) showInfo(message);
    lastNotice = notice;
  }
  let savedMode = 'browser';
  let supported = false;
  function selectMode(mode) {
    for (const input of control.querySelectorAll('input[name="proxy-mode"]')) input.checked = input.value === mode;
  }
  async function readMode() {
    const response = await fetch('./api/proxy-mode', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('无法读取代理接入模式。');
    const data = await response.json();
    document.querySelector('#retry-system-proxy').hidden = !(window.cafeDesktop && data.supported && data.mode === 'system' && data.status?.error);
    savedMode = data.mode;
    selectMode(savedMode);
    browserOption.checked = data.browserEnabled;
    browserOption.disabled = !window.cafeDesktop;
    control.hidden = !data.browserEnabled;
    document.querySelector('#system-proxy-mode').disabled = !data.supported;
    if (!data.supported) browserTip.textContent = '当前平台不支持自动系统代理，请按下方说明配置扩展。';
    supported = Boolean(window.cafeDesktop);
    control.disabled = !supported;
    if (!data.status?.pending && data.status?.error && data.status.error !== lastError) showError(data.status.error);
    lastError = data.status?.error || '';
    control.title = data.mode === 'system'
      ? 'Whistle 代理：自动配置系统 PAC，退出恢复原设置。'
      : '浏览器代理：扩展中启用 HTTP 127.0.0.1:8899 的测试域名规则，无需配置 PAC。详细说明见体检。';
    const pending = data.status && (data.status.pending || data.status.mode !== data.mode) && !data.status.error;
    notifyPending(pending ? (data.status.message || '正在切换代理…') : '');
    if (data.status?.error) {
      control.title = data.status.error;
      requestedMode = null;
    } else if (requestedMode && !pending && data.status?.mode === requestedMode) {
      showInfo(requestedMode === 'system' ? 'Whistle 已接管系统代理' : '已切换到浏览器代理');
      requestedMode = null;
    }
  }
  document.querySelector('#retry-system-proxy').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    const retry = document.querySelector('#retry-system-proxy');
    retry.disabled = true;
    requestedMode = 'system';
    try {
      const response = await post('./api/proxy-mode/system');
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '重新接管失败。');
      await readMode();
    } catch (error) { showError(error.message); }
    finally { busy = false; retry.disabled = false; }
  });
  browserOption.addEventListener('change', async () => {
    if (busy) { browserOption.checked = !browserOption.checked; return; }
    busy = true;
    browserOption.disabled = true;
    control.disabled = true;
    const enabled = browserOption.checked;
    try {
      const response = await post('./api/browser-proxy-option/' + (enabled ? 'on' : 'off'));
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '保存高级设置失败。');
      if (!enabled && data.supported) requestedMode = 'system';
      await readMode();
      if (enabled) showInfo('已显示代理模式切换，请先配置浏览器扩展');
    } catch (error) {
      browserOption.checked = !enabled;
      showError(error.message);
    } finally {
      busy = false;
      browserOption.disabled = !supported;
      control.disabled = !supported;
    }
  });
  control.addEventListener('change', async event => {
    if (busy) { selectMode(savedMode); return; }
    busy = true;
    const mode = event.target.value;
    if (!['browser', 'system'].includes(mode) || mode === savedMode) { busy = false; return; }
    requestedMode = mode;
    control.disabled = true;
    notifyPending('正在切换代理…');
    try {
      const response = await post('./api/proxy-mode/' + mode);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '切换代理模式失败。');
      await readMode();
    } catch (error) {
      selectMode(savedMode);
      lastNotice = '';
      requestedMode = null;
      showError(error.message);
    } finally { busy = false; control.disabled = !supported; }
  });
  async function refresh() {
    clearTimeout(refreshTimer);
    if (!busy && !document.hidden && !isExpectedDisconnect()) {
      busy = true;
      try { await readMode(); } catch (error) {
        if (!isExpectedConnectionError(error)) {
          if (lastError !== error.message) showError(error.message);
          lastError = error.message;
        }
      } finally { busy = false; }
    }
    clearTimeout(refreshTimer);
    if (!document.hidden) refreshTimer = setTimeout(refresh, 3000);
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(refreshTimer);
    if (!document.hidden) refresh();
  });
  window.addEventListener('pagehide', () => clearTimeout(refreshTimer));
  window.addEventListener('pageshow', event => {
    if (event.persisted && !document.hidden) refresh();
  });
  await refresh();
}
