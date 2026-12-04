import { post, confirmAction } from '../../shared/http/client.mjs';
import { isExpectedDisconnect, isExpectedConnectionError } from '../../shared/http/connection-state.mjs';
import { showError, showInfo } from '../../shared/toast/toast.mjs';
export function bindNodeVersions() {
  const panel = document.querySelector('#node-versions');
  const status = document.querySelector('#node-version-status');
  const errorDetails = document.querySelector('#node-install-error');
  const errorText = document.querySelector('#node-install-error-text');
  document.querySelector('#node-install-error-copy').addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    try { await navigator.clipboard.writeText(errorText.textContent); showInfo('已复制失败日志'); }
    catch { showError('复制失败，请手动选择详情复制'); }
  });
  const select = document.querySelector('#node-version-select');
  const refresh = document.querySelector('#node-version-refresh');
  const projectRuntime = document.querySelector('#project-node-runtime');
  const menu = document.querySelector('#node-version-menu');
  const options = document.querySelector('#node-version-options');
  const installedList = document.querySelector('#node-installed-list');
  const dialog = document.querySelector('#node-version-dialog');
  const entry = document.querySelector('#open-node-versions');
  const failures = new Map();
  const failureKey = () => JSON.stringify([workspace, project]);
  function markFailure() {
    const unread = Boolean(failures.get(failureKey())?.unread);
    projectRuntime.dataset.installFailed = String(unread);
    projectRuntime.title = unread ? 'Node 安装失败，打开安装与管理查看日志' : '用于后续安装依赖和启动，运行中的服务保持原版本';
  }
  entry.addEventListener('click', () => {
    menu.open = false;
    const failure = failures.get(failureKey());
    if (failure) failure.unread = false;
    markFailure();
    document.querySelector('#node-install-panel').open = true;
    dialog.showModal();
  });
  document.querySelector('#close-node-versions').addEventListener('click', () => dialog.close());
  document.addEventListener('click', event => { if (!menu.contains(event.target)) menu.open = false; });
  menu.addEventListener('keydown', event => { if (event.key === 'Escape') { menu.open = false; menu.querySelector('summary').focus(); } });
  menu.addEventListener('toggle', () => { if (menu.open) request(null); });
  function renderOptions() {
    options.replaceChildren();
    for (const option of select.options) {
      const button = document.createElement('button');
      button.type = 'button';
      const label = option.textContent.replace(/（(?:不兼容|安装不完整|已不存在)）/g, '');
      button.textContent = label;
      if (!option.value || /（(?:nvm|本机)）/.test(option.textContent)) {
        const automatic = !option.value;
        const nvm = option.textContent.includes('（nvm）');
        button.textContent = automatic ? label.replace(/（自动匹配）|^自动匹配$/g, '') : label.replace(/（(?:nvm|本机)）/, '');
        const tag = document.createElement('span'); tag.className = 'node-source-tag'; tag.dataset.source = automatic ? 'auto' : nvm ? 'nvm' : 'local'; tag.textContent = automatic ? '自动匹配' : nvm ? 'nvm' : '本机';
        button.append(tag);
      }
      const warning = option.textContent.match(/（(不兼容|安装不完整|已不存在)）/);
      if (warning) {
        const tag = document.createElement('span');
        tag.className = 'node-source-tag';
        tag.dataset.source = 'warning';
        tag.textContent = warning[1];
        button.append(tag);
      }
      button.title = option.title || '';
      if (option.value === '') {
        const help = document.createElement('span');
        help.className = 'node-auto-help';
        help.title = '依据项目的 Node 版本要求，从本机已安装版本中选择。\n版本要求来自 .nvmrc、.node-version 或 package.json 中的 volta.node，并同时满足 engines.node。项目未指定时，会读取工作区的版本声明。\n优先使用与工具运行环境相同的兼容版本，否则选最高兼容版本；没有兼容版本时提示安装，不会自动下载';
        help.setAttribute('aria-label', help.title);
        help.innerHTML = '<svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true"><use href="./shared/icons/info.svg#icon"/></svg>';
        help.addEventListener('click', event => event.stopPropagation());
        button.append(help);
      }

      button.disabled = select.disabled || option.disabled;
      button.setAttribute('aria-pressed', String(option.value === savedChoice));
      button.addEventListener('click', async () => {
        menu.open = false;
        if (option.value === savedChoice) return;
        select.value = option.value;
        await request('save');
      });
      options.append(button);
    }
  }
  let activeAction = '';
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
    const installingNode = busy && activeAction.startsWith('install');
    const progress = document.querySelector('#node-install-progress');
    progress.hidden = !installingNode;
    progress.textContent = activeAction === 'install' ? '正在安装 Node ' + document.querySelector('#node-version-input').value.trim() + '，请稍候…'
      : activeAction === 'install-manager' ? '正在安装 nvm，请完成可能出现的系统授权…' : '正在匹配兼容版本，缺少时会下载安装，请稍候…';
    status.hidden = installingNode;
    for (const [id, action, label] of [['node-version-install', 'install', '安装指定版本'], ['node-version-match', 'install-matched', '匹配并安装'], ['node-manager-install', 'install-manager', '安装 nvm']]) {
      const button = document.querySelector('#' + id);
      const loading = installingNode && activeAction === action;
      button.dataset.loading = String(loading);
      button.setAttribute('aria-busy', String(loading));
      button.textContent = loading ? '安装中…' : label;
    }
    for (const button of buttons) button.disabled = locked || !project;
    document.querySelector('#node-project-task').hidden = !projectBusy;
    refresh.disabled = busy || confirming || !project;
    refresh.dataset.refreshing = String(refreshing);
    refresh.ariaBusy = String(refreshing);
    const ready = loadedRevision === revision;
    select.disabled = locked || !project || !ready;
    menu.hidden = !project;
    menu.querySelector('summary').setAttribute('aria-disabled', String(select.disabled));
    entry.disabled = busy || confirming || !project;
    renderOptions();
    markFailure();
    installedList.querySelectorAll('button').forEach(button => { button.disabled = locked || button.dataset.blocked === 'true'; });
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
  select.addEventListener('change', () => request('save'));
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
        document.querySelector('#node-dialog-project').textContent = project ? 'cybercafe-' + project : '当前项目';
        document.querySelector('#node-dialog-version').textContent = '正在读取…';
        document.querySelector('#node-dialog-requirements').textContent = '正在读取…';
        errorDetails.hidden = true; errorText.textContent = '';
        savedChoice = ''; managerInstalled = false; method.value = 'matched';
        projectRuntime.hidden = !project;
        projectRuntime.textContent = 'Node';
        menu.open = false;
        dialog.close();
        installationStage = '';
        document.querySelector('#node-install-panel').open = false;
        document.querySelector('#node-version-input').value = '';
        select.replaceChildren(new Option('自动匹配', ''));
        status.textContent = '请刷新版本列表以查看当前选择';
        const failure = failures.get(failureKey());
        if (failure) {
          status.textContent = failure.message;
          errorText.textContent = failure.details || '';
          errorDetails.hidden = !failure.details;
          errorDetails.open = false;
        }
        if (!busy && project) request(null);
      }
      const stage = event.detail.projects?.find(item => item.name === project)?.startup?.stage || '';
      const finished = installationStage === 'installing' && stage !== 'installing';
      installationStage = stage;
      if (finished) { loadedRevision = -1; if (!busy && project) request(null); }
      controls();
    });
  });
  async function request(action, animate = false, version = '') {
    if (isExpectedDisconnect()) return;
    if (busy || confirming || !project) return;
    if (action && projectBusy) { showInfo('当前项目正在安装依赖或启动，请等待任务结束后再切换版本'); return; }
    if (action === 'install') {
      const value = document.querySelector('#node-version-input').value.trim();
      if (value.length > 25 || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)) { showError('请输入完整版本号，如 22.14.0，不能包含命令或版本范围'); return; }
    }
    const current = revision;
    const targetKey = failureKey();
    confirming = true;
    let confirmed;
    try { confirmed = action === 'remove'
      ? await confirmAction(`删除 Node ${version}？这会从本机 nvm 中卸载该版本`, { title: '删除 Node 版本', label: '删除版本' })
      : !action?.startsWith('install') || await confirmAction(action === 'install-manager'
      ? '安装 nvm 到当前用户环境？Windows 使用官方 winget 软件包，可能需要系统授权。不会切换 Whistle 的 Node'
      : '下载并安装指定 Node 版本到 nvm？不会停止现有项目或删除依赖'); }
    finally { confirming = false; }
    if (!confirmed || current !== revision) return;
    if (action && projectBusy) { showInfo('当前项目已有任务正在执行，请等待任务结束'); return; }
    const startedAt = Date.now();
    busy = true; activeAction = action || ''; refreshing = !action; controls();
    status.dataset.kind = '';
    if (action) { errorDetails.hidden = true; errorText.textContent = ''; }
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
            if (current === revision) status.textContent = '已取消，版本和运行中的服务保持不变';
            return;
          }
          if (current !== revision) return;
          status.textContent = '正在停止项目并准备重新安装依赖…';
          response = await switchVersion(true); data = await response.json();
        }
        if (!response.ok) throw new Error(data.message || '切换 Node 版本失败');
        if (current === revision) {
          savedChoice = choice;
          projectBusy = true;
          loadedRevision = -1;
          installationStage = 'installing';
          status.dataset.kind = 'success';
        status.textContent = data.message; showInfo(data.message);
          document.dispatchEvent(new CustomEvent('cafe-node-dependencies-installing', { detail: { project: target, workspace: targetWorkspace } }));
        }
        return;
      }
      status.textContent = action === 'remove' ? '正在删除版本…' : action?.startsWith('install') ? '正在安装，请保持面板打开…' : '正在读取…';
      const response = action ? await post(path(), new URLSearchParams({ action, confirmed: action === 'remove' ? 'yes' : 'no', version: action === 'remove' ? version : action === 'install' ? document.querySelector('#node-version-input').value.trim() : select.value }))
        : await fetch(path(), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(data.message || 'Node 版本操作失败');
        error.details = data.details;
        throw error;
      }
      if (action) failures.delete(targetKey);
      if (current !== revision) return;
      if (action) {
        if (action === 'save') savedChoice = select.value;
        else { loadedRevision = -1; document.querySelector('#node-install-panel').open = false; }
        status.dataset.kind = 'success';
        status.textContent = data.message; showInfo(data.message);
      }
      else {
        loadedRevision = current;
        managerInstalled = data.installed; savedChoice = data.selected || '';
        projectBusy = data.projectBusy === true;
        projectRuntime.hidden = false;
        projectRuntime.textContent = data.effectiveVersion || 'Node 不可用';
        document.querySelector('#node-menu-label').textContent = data.installed ? 'Node 版本 · NVM' : '系统 Node';
        document.querySelector('#node-management-label').textContent = data.installed ? '安装与管理…' : '安装 NVM…';
        projectRuntime.title = '运行中的服务保持原版本；实际安装、启动时会重新检查所选 Node 是否可用';
        document.querySelector('#node-manager-install').hidden = data.installed;
        const autoVersion = data.autoVersion || (!data.selected ? data.effectiveVersion : '');
        select.replaceChildren(new Option(autoVersion ? `${autoVersion}（自动匹配）` : '自动匹配', ''));
        for (const item of data.versions) {
          if (autoVersion && item.version === autoVersion && data.selected !== item.version) continue;
          const option = new Option(item.version + (item.source === 'local' ? '（本机）' : '（nvm）'), item.version); option.title = item.unavailableReason ? item.unavailableReason + '\n' + item.node : item.node; if (item.available === false) { option.textContent += '（安装不完整）'; option.disabled = true; } else if (!item.compatible) { option.textContent += '（不兼容）'; option.disabled = true; } select.append(option);
        }
        if (data.selected && !data.versions.some(item => item.version === data.selected)) select.append(new Option(data.selected + '（已不存在）', data.selected));
        select.value = data.selected;
        installedList.replaceChildren();
        for (const item of data.versions) {
          const row = document.createElement('div'); row.className = 'node-installed-row';
          const label = document.createElement('span'); label.className = 'node-installed-version'; label.textContent = item.version;
          const tag = document.createElement('span'); tag.className = 'node-source-tag'; tag.dataset.source = item.source === 'nvm' ? 'nvm' : 'local'; tag.textContent = item.source === 'nvm' ? 'nvm' : '本机';
          label.append(tag);
          const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary node-version-delete';
          remove.setAttribute('aria-label', '删除 Node ' + item.version);
          remove.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><use href="./shared/icons/trash.svg#icon"/></svg>';
          const reason = typeof item.removeReason === 'string' ? item.removeReason : '暂时无法确认使用状态，请重启 Whistle 后刷新';
          remove.title = reason || '删除 ' + item.version;
          remove.dataset.blocked = String(Boolean(reason));
          remove.disabled = Boolean(reason);
          if (reason) {
            const note = document.createElement('small'); note.className = 'node-removal-reason'; note.textContent = reason; label.append(note);
          }
          remove.addEventListener('click', () => request('remove', false, item.version));
          row.append(label, remove); installedList.append(row);
        }
        const dialogVersion = document.querySelector('#node-dialog-version');
        dialogVersion.textContent = data.effectiveVersion || '暂不可用';
        if (data.effectiveVersion && !data.selected) {
          const tag = document.createElement('span');
          tag.className = 'node-source-tag';
          tag.dataset.source = 'auto';
          tag.textContent = '自动匹配';
          dialogVersion.append(tag);
        }
        document.querySelector('#node-dialog-requirements').textContent = data.requirements.join(' 且 ') || '未声明';
        const failure = failures.get(failureKey());
        status.dataset.kind = failure ? 'error' : '';
        status.textContent = failure?.message || data.runtimeError || (data.installed ? '' : '未检测到 nvm，可先使用兼容的本机 Node');
      }
    } catch (error) {
      if (isExpectedConnectionError(error)) return;
      if (action?.startsWith('install')) failures.set(targetKey, {
        message: error.message, details: error.details, unread: current !== revision || !dialog.open,
      });
      if (current === revision) {
        status.dataset.kind = 'error';
        status.textContent = error.message || '操作未完成，请重试';
        if (error.details) { errorText.textContent = error.details; errorDetails.hidden = false; errorDetails.open = false; }
        if (action === 'save') loadedRevision = -1;
        if (!action) projectRuntime.textContent = '暂时无法读取项目 Node 版本，请重试';
      }
      showError(error.details ? '操作失败，请查看弹窗中的日志' : error.message);
    }
    finally {
      // Keep a fast local refresh visible for one rotation.
      if (animate) await new Promise(resolve => setTimeout(resolve, Math.max(0, 800 - (Date.now() - startedAt))));
      if (current === revision) select.value = savedChoice;
      busy = false; activeAction = ''; refreshing = false; controls();
      if (project && (current !== revision || (loadedRevision !== revision && action))) await request(null);
    }
  }
  for (const [id, action] of [['refresh', null], ['install', 'install'], ['manager', 'install-manager'], ['match', 'install-matched']]) {
    const selector = id === 'manager' ? '#node-manager-install' : '#node-version-' + id;
    document.querySelector(selector).addEventListener('click', event => {
      if (id === 'refresh') { event.preventDefault(); event.stopPropagation(); }
      return request(action, id === 'refresh');
    });
  }
  panel.addEventListener('toggle', () => { if (panel.open && loadedRevision !== revision) request(null); });
  dialog.addEventListener('close', () => { if (project && !busy) request(null); });
  controls();
}
