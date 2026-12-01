import { post, confirmAction } from '../../shared/http/client.mjs';
import { showError, showInfo } from '../../shared/toast/toast.mjs';
export function bindNodeVersions() {
  const panel = document.querySelector('#node-versions');
  const status = document.querySelector('#node-version-status');
  const select = document.querySelector('#node-version-select');
  let savedChoice = '', managerInstalled = false;
  const method = document.querySelector('#node-install-method');
  method.value = 'matched';
  let project = '', workspace = '', busy = false, confirming = false, revision = 0, loadedRevision = -1;
  const buttons = [...panel.querySelectorAll('button')];
  const path = () => './api/node-versions?' + new URLSearchParams({ project, workspace });
  function controls() {
    for (const button of buttons) button.disabled = busy || confirming || !project;
    const ready = loadedRevision === revision;
    select.disabled = busy || !project || !ready;
    const save = document.querySelector('#node-version-save');
    save.hidden = !ready || select.value === savedChoice;
    save.disabled = busy || !project || !ready;
    const exact = method.value === 'exact';
    const input = document.querySelector('#node-version-input');
    input.hidden = !exact;
    input.disabled = busy || !managerInstalled;
    method.disabled = busy || !managerInstalled;
    document.querySelector('#node-version-install').hidden = !exact;
    document.querySelector('#node-version-install').disabled = busy || !managerInstalled || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(input.value.trim());
    document.querySelector('#node-version-match').hidden = exact;
    document.querySelector('#node-manager-required').hidden = !ready || managerInstalled;
    document.querySelector('#node-install-options').hidden = !ready || !managerInstalled;
  }
  select.addEventListener('change', controls);
  method.addEventListener('change', controls);
  document.querySelector('#node-version-input').addEventListener('input', controls);
  document.addEventListener('cafe-projects-updated', event => {
    // Project selection is rendered after the event; defer until the render completes.
    queueMicrotask(() => {
      const name = document.querySelector('#title').textContent.replace(/^cybercafe-/, '');
      const valid = event.detail.projects?.some(item => item.name === name) ? name : '';
      if (valid !== project || event.detail.workspace !== workspace) {
        project = valid; workspace = event.detail.workspace; revision++;
        savedChoice = ''; managerInstalled = false; method.value = 'matched';
        document.querySelector('#node-install-panel').open = false;
        document.querySelector('#node-version-input').value = '';
        select.replaceChildren(new Option('自动匹配', ''));
        status.textContent = '请刷新版本列表；保存的选择将在刷新后显示。';
        if (panel.open && !busy && project) request(null);
      }
      controls();
    });
  });
  async function request(action) {
    if (busy || confirming || !project) return;
    if (action === 'install') {
      const value = document.querySelector('#node-version-input').value.trim();
      if (value.length > 25 || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) { showError('请输入完整版本号，如 22.14.0，不能包含命令或版本范围。'); return; }
    }
    const current = revision;
    confirming = true;
    let confirmed;
    try { confirmed = !action?.startsWith('install') || await confirmAction(action === 'install-manager'
      ? '安装 nvm 到当前用户环境？Windows 使用官方 winget 软件包，可能需要系统授权。不会切换 Whistle 的 Node。'
      : '下载并安装指定 Node 版本到 nvm？不会停止现有项目或删除依赖。'); }
    finally { confirming = false; }
    if (!confirmed || current !== revision) return;
    busy = true; controls();
    try {
      status.textContent = action?.startsWith('install') ? '正在安装，请保持面板打开…' : '正在读取…';
      const response = action ? await post(path(), new URLSearchParams({ action, version: action === 'install' ? document.querySelector('#node-version-input').value.trim() : select.value }))
        : await fetch(path(), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Node 版本操作失败。');
      if (current !== revision) return;
      if (action) {
        if (action === 'save') savedChoice = select.value;
        else { loadedRevision = -1; document.querySelector('#node-install-panel').open = false; }
        status.textContent = data.message; showInfo(data.message);
      }
      else {
        loadedRevision = current;
        managerInstalled = data.installed; savedChoice = data.selected || '';
        document.querySelector('#node-manager-install').hidden = data.installed;
        select.replaceChildren(new Option('自动匹配', ''));
        for (const item of data.versions) { const option = new Option(item.version + (item.source === 'local' ? '（本机）' : '（nvm）'), item.version); option.title = item.node; if (!item.compatible) { option.textContent += '（不兼容）'; option.disabled = true; } select.append(option); }
        if (data.selected && !data.versions.some(item => item.version === data.selected)) select.append(new Option(data.selected + '（已不存在）', data.selected));
        select.value = data.selected;
        status.textContent = data.installed ? '项目要求：' + (data.requirements.join(' 且 ') || '未声明') + '；运行中的服务不受选择影响。' : '未检测到 nvm，仍可使用兼容的本机 Node；不会自动安装 nvm。';
      }
    } catch (error) { if (current === revision) { status.textContent = '操作未完成，请重试。'; showError(error.message); } }
    finally { busy = false; controls(); if (current === revision && loadedRevision !== revision && action) request(null); }
  }
  for (const [id, action] of [['refresh', null], ['save', 'save'], ['install', 'install'], ['manager', 'install-manager'], ['match', 'install-matched']]) {
    const selector = id === 'manager' ? '#node-manager-install' : '#node-version-' + id;
    document.querySelector(selector).addEventListener('click', () => request(action));
  }
  panel.addEventListener('toggle', () => { if (panel.open && loadedRevision !== revision) request(null); });
  controls();
}
