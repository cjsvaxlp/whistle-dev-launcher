import { post, confirmAction } from '../../shared/http/client.mjs';
import { showError, showInfo } from '../../shared/toast/toast.mjs';
export function bindNodeVersions() {
  const panel = document.querySelector('#node-versions');
  const status = document.querySelector('#node-version-status');
  const select = document.querySelector('#node-version-select');
  const refresh = document.querySelector('#node-version-refresh');
  const projectRuntime = document.querySelector('#project-node-runtime');
  let refreshing = false;
  let projectBusy = false;
  let installationStage = '';
  let savedChoice = '', managerInstalled = false;
  const method = document.querySelector('#node-install-method');
  method.value = 'matched';
  let project = '', workspace = '', busy = false, confirming = false, revision = 0, loadedRevision = -1;
  const buttons = [...panel.querySelectorAll('button')];
  const path = () => './api/node-versions?' + new URLSearchParams({ project, workspace });
  function controls() {
    const locked = busy || confirming || projectBusy;
    for (const button of buttons) button.disabled = locked || !project;
    document.querySelector('#node-project-task').hidden = !projectBusy;
    refresh.disabled = busy || confirming || !project;
    refresh.dataset.refreshing = String(refreshing);
    refresh.ariaBusy = String(refreshing);
    const ready = loadedRevision === revision;
    select.disabled = locked || !project || !ready;
    const save = document.querySelector('#node-version-save');
    save.hidden = !ready || select.value === savedChoice;
    save.disabled = locked || !project || !ready;
    const exact = method.value === 'exact';
    const input = document.querySelector('#node-version-input');
    input.hidden = !exact;
    input.disabled = locked || !managerInstalled;
    method.disabled = locked || !managerInstalled;
    document.querySelector('#node-version-install').hidden = !exact;
    document.querySelector('#node-version-install').disabled = locked || !managerInstalled || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(input.value.trim());
    document.querySelector('#node-version-match').disabled = locked || !managerInstalled;
    document.querySelector('#node-manager-install').disabled = locked || !project;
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
      const info = event.detail.projects?.find(item => item.name === valid);
      projectBusy = Boolean(info?.installing || info?.launching || ['installing', 'starting', 'waiting'].includes(info?.startup?.stage));
      if (valid !== project || event.detail.workspace !== workspace) {
        project = valid; workspace = event.detail.workspace; revision++;
        savedChoice = ''; managerInstalled = false; method.value = 'matched';
        projectRuntime.hidden = !project;
        projectRuntime.textContent = project ? '正在读取项目 Node 版本…' : '';
        installationStage = '';
        document.querySelector('#node-install-panel').open = false;
        document.querySelector('#node-version-input').value = '';
        select.replaceChildren(new Option('自动匹配', ''));
        status.textContent = '请刷新版本列表以查看当前选择。';
        if (!busy && project) request(null);
      }
      const stage = event.detail.projects?.find(item => item.name === project)?.startup?.stage || '';
      const finished = installationStage === 'installing' && stage !== 'installing';
      installationStage = stage;
      if (finished) { loadedRevision = -1; if (!busy && project) request(null); }
      controls();
    });
  });
  async function request(action, animate = false) {
    if (busy || confirming || !project) return;
    if (action && projectBusy) { showInfo('当前项目正在安装依赖或启动，请等待任务结束后再切换版本。'); return; }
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
    if (action && projectBusy) { showInfo('当前项目已有任务正在执行，请等待任务结束。'); return; }
    const startedAt = Date.now();
    busy = true; refreshing = !action; controls();
    try {
      if (action === 'save') {
        const target = project, targetWorkspace = workspace, choice = select.value;
        const switchVersion = confirmed => post('./api/switch-node/' + target,
          new URLSearchParams({ version: choice, confirmed: confirmed ? 'yes' : 'no' }), { workspace: targetWorkspace });
        status.textContent = '正在检查并准备重新安装依赖…';
        let response = await switchVersion(false);
        let data = await response.json();
        if (response.status === 409 && data.action === 'confirm-stop') {
          if (!await confirmAction(data.message, { title: '停止项目并切换 Node 版本', label: '停止并重新安装依赖' })) {
            if (current === revision) status.textContent = '已取消，版本和运行中的服务保持不变。';
            return;
          }
          if (current !== revision) return;
          status.textContent = '正在停止项目并准备重新安装依赖…';
          response = await switchVersion(true); data = await response.json();
        }
        if (!response.ok) throw new Error(data.message || '切换 Node 版本失败。');
        if (current === revision) {
          savedChoice = choice;
          projectBusy = true;
          loadedRevision = -1;
          installationStage = 'installing';
          status.textContent = data.message; showInfo(data.message);
          document.dispatchEvent(new CustomEvent('cafe-node-dependencies-installing', { detail: { project: target, workspace: targetWorkspace } }));
        }
        return;
      }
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
        projectBusy = data.projectBusy === true;
        projectRuntime.hidden = false;
        projectRuntime.textContent = data.effectiveVersion
          ? '当前的 Node 版本：Node ' + data.effectiveVersion + (data.selected ? '' : '（自动匹配）')
          : '项目 Node 版本不可用：' + (data.runtimeError || '请选择兼容版本');
        projectRuntime.title = '运行中的服务保持原版本；实际安装、启动时会重新检查所选 Node 是否可用。';
        document.querySelector('#node-manager-install').hidden = data.installed;
        const autoVersion = data.autoVersion || (!data.selected ? data.effectiveVersion : '');
        select.replaceChildren(new Option(autoVersion ? `自动匹配（${autoVersion}）` : '自动匹配', ''));
        for (const item of data.versions) {
          if (autoVersion && item.version === autoVersion && data.selected !== item.version) continue;
          const option = new Option(item.version + (item.source === 'local' ? '（本机）' : '（nvm）'), item.version); option.title = item.node; if (!item.compatible) { option.textContent += '（不兼容）'; option.disabled = true; } select.append(option);
        }
        if (data.selected && !data.versions.some(item => item.version === data.selected)) select.append(new Option(data.selected + '（已不存在）', data.selected));
        select.value = data.selected;
        status.textContent = data.installed ? '项目要求：' + (data.requirements.join(' 且 ') || '未声明') : '未检测到 nvm，仍可使用兼容的本机 Node；不会自动安装 nvm。';
      }
    } catch (error) { if (current === revision) { status.textContent = '操作未完成，请重试。'; if (action === 'save') loadedRevision = -1; if (!action) projectRuntime.textContent = '暂时无法读取项目 Node 版本，请进入版本管理刷新。'; showError(error.message); } }
    finally {
      // Keep a fast local refresh visible for one rotation.
      if (animate) await new Promise(resolve => setTimeout(resolve, Math.max(0, 800 - (Date.now() - startedAt))));
      busy = false; refreshing = false; controls();
      if (project && (current !== revision || (loadedRevision !== revision && action))) request(null);
    }
  }
  for (const [id, action] of [['refresh', null], ['save', 'save'], ['install', 'install'], ['manager', 'install-manager'], ['match', 'install-matched']]) {
    const selector = id === 'manager' ? '#node-manager-install' : '#node-version-' + id;
    document.querySelector(selector).addEventListener('click', event => {
      if (id === 'refresh') { event.preventDefault(); event.stopPropagation(); }
      return request(action, id === 'refresh');
    });
  }
  panel.addEventListener('toggle', () => { if (panel.open && loadedRevision !== revision) request(null); });
  document.addEventListener('cafe-node-page-open', () => { if (loadedRevision !== revision) request(null); });
  document.addEventListener('cafe-node-page-return', () => request(null));
  controls();
}
