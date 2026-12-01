import { confirmAction, post, currentServerToken } from '../../shared/http/client.mjs';
import { setExpectedDisconnect, isExpectedConnectionError } from '../../shared/http/connection-state.mjs';

export function bindWhistleControls({ load, setStatus, shouldOpenDirectly }) {
  const syncNow = document.querySelector('#sync-now');
  const restart = document.querySelector('#restart');

  if (/^(Mac|Win)/.test(navigator.platform)) {
    for (const id of ['entry', 'open']) {
      const link = document.querySelector('#' + id);
      if (!link) continue;
      link.title = '在默认浏览器中打开';
      link.addEventListener('click', async event => {
        if (event.defaultPrevented) return;
        if (shouldOpenDirectly()) {
          if (window.cafeDesktop) {
            event.preventDefault();
            location.assign(link.href);
          }
          return;
        }
        event.preventDefault();
        const project = link.dataset.project;
        let path = project ? './api/open-chrome/' + encodeURIComponent(project) : './api/open-chrome';
        if (project === 'game') {
          const channelCode = new URLSearchParams(new URL(link.href).hash.split('?')[1]).get('channelCode');
          path += '?' + new URLSearchParams({ channelCode });
        }
        try {
          const response = await post(path);
          const data = await response.json();
          if (!response.ok) {
            throw new Error(response.status === 404 && !project
              ? '请重启 Whistle 以加载浏览器入口。'
              : data.message || '打开浏览器失败。');
          }
          setStatus('');
        } catch (error) {
          setStatus(error.message, 'error');
        }
      });
    }
  }

  restart.addEventListener('click', async () => {
    if (restart.disabled) return;
    if (!await confirmAction('代理连接会短暂断开，通常约 2 秒后恢复。', {
      title: '重启 Whistle',
      label: '重启',
    })) return;
    restart.disabled = true;
    setExpectedDisconnect(true);
    const previousToken = document.querySelector('meta[name="cafe-token"]').content;
    setStatus('正在重启 Whistle，页面会自动重连…', 'busy');
    try {
      const response = await post('./api/restart', undefined, { signal: AbortSignal.timeout(8000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '重启失败。');
    } catch (error) {
      // A restart can close the response pipe after accepting the command.
      // Keep probing its new token instead of treating that as a failed restart.
      if (!isExpectedConnectionError(error) && error.name !== 'SyntaxError') {
        setExpectedDisconnect(false);
        setStatus(error.message, 'error');
        restart.disabled = false;
        load();
        return;
      }
    }
    let tries = 0;
    let sawDown = false;
    async function pollRestart() {
      tries += 1;
      const next = await currentServerToken();
      if (next && next !== previousToken) {
        setExpectedDisconnect(false);
        location.reload();
        return;
      }
      if (!next) sawDown = true;
      if ((tries === 10 && !sawDown) || tries >= 40) {
        setExpectedDisconnect(false);
        restart.disabled = false;
        setStatus('未检测到 Whistle 重启，请查看 .cafe-tools/logs/whistle-restart.log 或执行 w2 restart。', 'error');
        load();
        return;
      }
      setTimeout(pollRestart, 1000);
    }
    setTimeout(pollRestart, 1000);
  });

  syncNow.addEventListener('click', async () => {
    try {
      await post('./api/sync');
      setStatus('已触发同步，稍后刷新状态。', 'busy');
      setTimeout(load, 1200);
    } catch (error) {
      setStatus(error.message, 'error');
    }
  });
}
