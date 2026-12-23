import '../../panel/live.mjs';
import { showError, reportError } from '../../shared/toast/toast.mjs';
import { confirmAction, post } from '../../shared/http/client.mjs';

const params = new URLSearchParams(location.search);
let project = params.get('project') || '';
let workspace = params.get('workspace') || '';
let workspaceChanged = false;
const title = document.querySelector('#title');
const status = document.querySelector('#status');
status.hidden = params.get('embedded') === '1';
const dot = document.querySelector('#dot');
const output = document.querySelector('#output');
const diags = document.querySelector('#diags');
const back = document.querySelector('#back');
const notice = document.querySelector('#notice');
const noticeText = document.querySelector('#notice-text');
const takeover = document.querySelector('#takeover');

let pending = false;
let logRequest;
const scrollPositions = new Map();
let restoringScroll = false;
let stopLogSubscription;
let diagnosticsKey;
let projectRevision = 0;

if (!/^[a-z0-9-]+$/.test(project)) {
  title.textContent = '项目参数无效';
  output.textContent = '请从面板重新打开终端';
  throw new Error('invalid project');
}

title.textContent = `cybercafe-${project}`;
document.title = `终端 · cybercafe-${project}`;

function setStatus(text, state) {
  if (status.textContent !== text) status.textContent = text;
  dot.title = text;
  const className = 'dot' + (state ? ' ' + state : '');
  if (dot.className !== className) dot.className = className;
}

function renderDiagnostics(list) {
  list = list.filter(item => item.text !== 'Node 版本不匹配');
  const key = JSON.stringify(list);
  if (diagnosticsKey === key) return;
  diagnosticsKey = key;
  if (!list.length) {
    diags.replaceChildren();
    return;
  }
  diags.replaceChildren(...list.map(item => {
    const chip = document.createElement('span');
    chip.className = 'diag';
    chip.textContent = item.text + '：' + item.action;
    return chip;
  }));
}

function readScrollPosition() {
  return output.scrollTop + output.clientHeight >= output.scrollHeight - 30 ? null : output.scrollTop;
}

function subscribeLogs() {
  stopLogSubscription?.();
  if (document.hidden || workspaceChanged) return;
  const query = workspace ? '?' + new URLSearchParams({ workspace }) : '';
  stopLogSubscription = window.cafeLive.subscribe('/api/logs/' + project + query, refresh);
}

async function refresh(pushed) {
  if (logRequest || pending || document.hidden || workspaceChanged) return;
  const request = new AbortController();
  logRequest = request;
  const deadline = setTimeout(() => request.abort(new DOMException('读取日志超时', 'TimeoutError')), 5000);
  const revision = projectRevision;
  try {
    const query = workspace ? '?' + new URLSearchParams({ workspace }) : '';
    const response = pushed || await window.cafeLive.read(`/api/logs/${project}${query}`, { signal: request.signal });
    const data = await response.json();
    if (revision !== projectRevision) return;
    if (!response.ok) {
      workspaceChanged = response.status === 409;
      throw new Error(data.message || '读取失败');
    }
    workspaceChanged = false;
    workspace ||= data.workspace || '';
    if (workspace) title.title = workspace;
    reportError('terminal-load', '');
    const idle = data.source === 'none' && data.job?.status !== 'running'
      && data.job?.status !== 'failed' && data.startup?.stage !== 'failed';
    const text = idle ? '' : data.lines.join('\n');
    if (restoringScroll || output.textContent !== text) {
      const position = restoringScroll ? scrollPositions.get(project) : readScrollPosition();
      if (output.textContent !== text) output.textContent = text;
      output.scrollTop = position ?? output.scrollHeight;
      restoringScroll = false;
    }
    renderDiagnostics(idle ? [] : data.diagnostics || []);
    if (data.source === 'external') {
      notice.hidden = false;
      noticeText.textContent = '这个服务是在外部终端启动的，工具读不到它的实时输出。可以到原终端查看，或让工具接管并重启（会结束当前进程）';
      takeover.hidden = false;
    } else {
      notice.hidden = true;
      takeover.hidden = true;
    }
    if (data.job && data.job.status === 'running') {
      setStatus(data.job.type === 'install' ? '正在安装依赖…' : '正在运行…', 'on');
    } else if (data.job?.status === 'failed' || data.startup?.stage === 'failed') {
      setStatus(data.job?.type === 'install' ? '依赖安装失败' : '服务启动失败', 'warn');
    } else if (data.source === 'none') {
      setStatus('服务未运行', '');
    } else if (data.source === 'external' || data.pid) {
      setStatus('运行中', 'on');
    } else {
      setStatus('等待启动…', '');
    }
  } catch (error) {
    if (revision !== projectRevision) return;
    setStatus(workspaceChanged ? '工作区已切换，请从主面板重新打开终端' : '等待 Whistle…', 'warn');
    reportError('terminal-load', error.message);
    if (workspaceChanged) {
      stopLogSubscription?.();
      output.textContent = '';
      diags.replaceChildren();
      notice.hidden = false;
      noticeText.textContent = '原目录终端已关闭，运行日志已保留；请从当前工作目录重新打开终端';
    }
    takeover.hidden = true;
  } finally {
    clearTimeout(deadline);
    if (logRequest === request) logRequest = undefined;
  }
}

async function serviceAction(button, action, message, pendingText) {
  if (pending || button.disabled || workspaceChanged || !workspace) return;
  const revision = projectRevision;
  pending = true;
  button.disabled = true;
  try {
    if (!await confirmAction(message) || revision !== projectRevision) return;
    setStatus(pendingText, '');
    const response = await post(`./api/${action}/${encodeURIComponent(project)}`, undefined, { workspace });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || '操作失败');
  } catch (error) {
    if (revision !== projectRevision) return;
    setStatus('操作失败', 'warn');
    showError(error.message);
  } finally {
    pending = false;
    button.disabled = false;
    await refresh();
  }
}

takeover.addEventListener('click', () => serviceAction(
  takeover, 'restart-service', '会结束当前外部启动的进程，再由工具重新启动并接管日志。继续？', '正在接管并重启…',
));

back.hidden = new URLSearchParams(location.search).get('embedded') === '1';

back.addEventListener('click', () => {
  location.href = './?project=' + encodeURIComponent(project);
});

if (params.get('embedded') === '1') {
  document.addEventListener('cafe-terminal-project', event => {
    if (!/^[a-z0-9-]+$/.test(event.detail) || workspaceChanged) return;
    event.preventDefault();
    if (project === event.detail) return;
    if (!restoringScroll) scrollPositions.set(project, readScrollPosition());
    restoringScroll = true;
    project = event.detail;
    projectRevision++;
    logRequest?.abort();
    logRequest = undefined;
    title.textContent = `cybercafe-${project}`;
    document.title = `终端 · cybercafe-${project}`;
    output.textContent = '';
    renderDiagnostics([]);
    notice.hidden = true;
    takeover.hidden = true;
    setStatus('正在读取日志…', '');
    subscribeLogs();
    refresh();
  });
}

subscribeLogs();
refresh();
document.addEventListener('visibilitychange', subscribeLogs);
window.addEventListener('pagehide', () => stopLogSubscription?.());
window.addEventListener('pageshow', event => {
  if (event.persisted) subscribeLogs();
});
