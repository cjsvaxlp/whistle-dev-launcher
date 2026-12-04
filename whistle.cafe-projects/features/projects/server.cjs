const { browserStatus } = require('../proxy/browser-status.cjs');
const { modeSnapshot } = require('../system-proxy/mode.cjs');
const { execFile } = require('node:child_process');
const { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { stateDir, proxyDisabledFile, isLocalProxyEnabled } = require('../workspace/store.cjs');
const { openLog } = require('../logs/run-log.cjs');
const { pluginDir, readWorkspace, ruleName, entryUrl, projectPageUrl, isWindows } = require('../../shared/config/config.cjs');
const { listProjects, readState, readPrefs, writePrefs, stateEntry } = require('./store.cjs');
const { archiveNames, logPath, prepareLog, isRunning, logWriterPid } = require('../logs/store.cjs');
const { depInfo, cliFor, openTerminal, stopLaunchedServices } = require('../terminal/launcher.cjs');
const { authorized, json } = require('../../shared/http/http.cjs');
const { nodeRuntime } = require('../runtime/runtime.cjs');
const {
  beginStartup, waitForService, failStartup, observeStartup, startupSnapshot,
  hasPendingStartup, hasWaitingStartup, clearStartup,
} = require('../startup/startup.cjs');
const run = promisify(execFile);

const SYNC_INTERVAL = 10000;
const STALE_AFTER = 30000;
const { jobs, startInstall, cancelInstalls } = require('../dependencies/installer.cjs');
const operations = new Set();
let stoppingServices = false;
let shutdownOwner = null;
function isStoppingServices() {
  if (shutdownOwner && !isRunning(shutdownOwner)) shutdownOwner = null;
  return stoppingServices || shutdownOwner !== null;
}
function cancelShutdown(request, response) {
  if (!authorized(request)) return json(response, 403, { message: '请从本机面板操作。' });
  const owner = Number(new URL(request.url, 'http://localhost').searchParams.get('desktop_pid'));
  if (owner === shutdownOwner) shutdownOwner = null;
  return json(response, 200, { message: '已恢复项目操作。' });
}
let changingWorkspace = false;
let logCleanups = 0;

function hasPendingWorkspaceStartup() {
  try { return listProjects().some(project => hasPendingStartup(project)); }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false; throw error; }
}
function beginWorkspaceChange() {
  if (changingWorkspace || isStoppingServices() || changingProxy || operations.size || logCleanups
    || [...jobs.values()].some(job => job.status === 'running')
    || hasPendingWorkspaceStartup()
    || require('../cleanup/server.cjs').isCleaning()) {
    const error = new Error('项目正在启动、安装、停止、清理或切换代理，请等待操作完成后再切换工作区。');
    error.code = 'WORKSPACE_BUSY';
    throw error;
  }
  changingWorkspace = true;
}
function endWorkspaceChange() { changingWorkspace = false; }
function isChangingWorkspace() { return changingWorkspace; }
async function stopWorkspaceServices(workspace) {
  if (!changingWorkspace || workspace !== readWorkspace()) throw new Error('工作目录已变化，请重新选择。');
  return stopLaunchedServices(workspace);
}
function beginLogCleanup() {
  if (changingWorkspace || isStoppingServices()) {
    const error = new Error('正在切换工作目录，请稍后清理日志。');
    error.code = 'WORKSPACE_BUSY';
    throw error;
  }
  logCleanups += 1;
  return () => { logCleanups -= 1; };
}

function snapshot() {
  const state = readState();
  const prefs = readPrefs();
  const updatedAt = state && state.updatedAt;
  const age = updatedAt ? Date.now() - Date.parse(updatedAt) : Infinity;
  const projects = listProjects().map(name => {
    const local = state && state.projects && state.projects[name];
    const unmatched = state && state.unmatched && state.unmatched[name];
    const job = jobs.get(name);
    const browser = browserStatus(state, name);
    const startup = startupSnapshot(name, browser.confirmed);
    const entry = local || unmatched;
    let log = false;
    let logError = '';
    try { log = existsSync(logPath(name)) || archiveNames(name).length > 0; }
    catch (error) { logError = `无法读取项目日志：${error.message}`; }
    const terminalSource = isRunning(logWriterPid(name))
      ? 'panel'
      : entry && isRunning(Number(entry.pid)) ? 'external' : 'none';
    return {
      name,
      url: projectPageUrl(name),
      active: Boolean(local),
      browser,
      port: local ? local.port : null,
      engine: local ? local.engine : null,
      since: local ? local.since : null,
      compat: Boolean(local && local.compat),
      canStop: Boolean((local || unmatched)?.pid),
      launching: startup?.stage === 'starting' || startup?.stage === 'waiting',
      startup,
      unmatched: !local && unmatched ? { port: unmatched.port } : null,
      deps: depInfo(name),
      installing: Boolean(job && job.status === 'running'),
      installStatus: job ? job.status : null,
      favorite: prefs.favorites.includes(name),
      recentAt: prefs.recent[name] || null,
      log,
      logError,
      terminalSource,
    };
  });
  return {
    workspace: readWorkspace(),
    syncError,
    syncPending: syncedWorkspace !== readWorkspace() && !syncError,
    proxyMode: modeSnapshot().mode,
    proxyEnabled: state?.proxyEnabled ?? isLocalProxyEnabled(),
    updatedAt: updatedAt || null,
    stale: !(age <= STALE_AFTER),
    rule: ruleName,
    entryUrl,
    projects,
  };
}

async function pidMatches(entry, project) {
  const pid = Number(entry.pid);
  if (!Number.isSafeInteger(pid) || pid < 2 || pid === process.pid) return false;
  const directory = realpathSync(join(readWorkspace(), 'cybercafe-' + project));
  if (isWindows) {
    const { windowsListeners } = await import(pathToFileURL(syncScript).href);
    const cli = cliFor(directory, entry.engine === 'vite').replaceAll('\\', '/').toLowerCase();
    return (await windowsListeners()).some(row => Number(row.pid) === pid && Number(row.port) === entry.port
      && (String(row.commandLine).replaceAll('\\', '/').toLowerCase().match(/"[^"]*"|[^\s"]+/g) || [])
        .some(arg => arg.replace(/^"|"$/g, '') === cli));
  }
  try {
    const { stdout } = await run('lsof', ['-nP', '-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { timeout: 2000 });
    if (!stdout.split('\n').includes('n' + directory)) return false;
    const port = Number(entry.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
    await run('lsof', ['-nP', '-a', '-p', String(pid), '-iTCP:' + port, '-sTCP:LISTEN'], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

async function stopProject(project) {
  const stopped = await stopLaunchedServices(readWorkspace(), project);
  if (stopped.includes(project)) return;
  const entry = stateEntry(project);
  if (!entry || !entry.pid || !isRunning(Number(entry.pid))) return;
  if (!(await pidMatches(entry, project))) {
    if (!isRunning(Number(entry.pid))) return;
    throw new Error('进程归属校验失败（可能已经退出），已取消停止。');
  }
  try {
    if (isWindows) {
      await run('taskkill.exe', ['/PID', String(entry.pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
    } else {
      process.kill(entry.pid, 'SIGTERM');
    }
  } catch (error) {
    if (error.code !== 'ESRCH') throw new Error('停止失败：' + error.message);
  }
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      process.kill(entry.pid, 0);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('服务在 5 秒内未退出，请查看项目日志。');
}

function isProjectBusy(project) {
  return operations.has(project) || jobs.get(project)?.status === 'running' || hasPendingStartup(project);
}

async function launchProject(project, attempt, runtime) {
  if (isStoppingServices()) throw new Error('面板正在关闭，已取消启动服务。');
  attempt.stage = 'starting';
  attempt.logFile = prepareLog(project);
  const log = openLog(attempt.logFile);
  try {
    log.append(`[Node ${runtime.version}] ${runtime.node}\n`);
    await openTerminal(project, attempt.logFile, attempt.id, runtime);
  } catch (error) {
    log.append('[启动失败] ' + error.message + '\n');
    throw error;
  } finally {
    log.close();
  }
  waitForService(attempt);
  const prefs = readPrefs();
  prefs.recent[project] = Date.now();
  writePrefs(prefs);
  scheduleSync(1000);
}

async function launchAfterInstall(project, attempt, runtime) {
  if (depInfo(project).status === 'missing') throw new Error('安装完成后仍未找到开发依赖。');
  await runSync();
  const entry = stateEntry(project);
  if (entry && await pidMatches(entry, project)) throw new Error('项目已有运行中的服务。');
  await launchProject(project, attempt, runtime);
}

// 插件自己按节奏同步规则和状态；在进程内调用，避免每 5 秒起一个 node 子进程。
const syncScript = join(pluginDir, 'features/proxy/sync.mjs');
let syncInFlight;
let syncTimer;
let syncError = null;
let syncedWorkspace = null;

function runSync() {
  if (syncInFlight) return syncInFlight;
  const workspace = readWorkspace();
  if (!workspace) {
    syncInFlight = require('../whistle/compatibility.cjs').inspectCompatibility(
      require('../../shared/config/config.cjs').origin, ruleName,
    ).then(() => { syncError = null; return false; })
      .catch(error => { syncError = error.message; return false; })
      .finally(() => { syncInFlight = null; });
    return syncInFlight;
  }
  const scanStartedAt = Date.now();
  syncInFlight = import(pathToFileURL(syncScript).href)
    .then(module => module.sync(workspace))
    .then(state => {
      if (readWorkspace() !== workspace) return false;
      syncError = null;
      syncedWorkspace = workspace;
      observeStartup(state, scanStartedAt);
      return true;
    })
    .catch(error => {
      if (readWorkspace() !== workspace) return false;
      syncError = error.message;
      observeStartup(null, scanStartedAt);
      return false;
    })
    .finally(() => { syncInFlight = null; });
  return syncInFlight;
}

let changingProxy = false;

function saveProxyEnabled(enabled) {
  if (enabled) {
    rmSync(proxyDisabledFile, { force: true });
  } else {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(proxyDisabledFile, '');
  }
}

async function changeProxy(request, response, enabled) {
  if (!authorized(request)) return json(response, 403, { message: '请从本机 Whistle 面板操作。' });
  if (isStoppingServices()) return json(response, 409, { message: '应用正在退出，请稍后重试。' });
  if (!readWorkspace()) return json(response, 409, { message: '请先选择项目工作区。' });
  if (changingWorkspace) return json(response, 409, { message: '正在切换工作区，请稍后再切换代理。' });
  if (changingProxy) return json(response, 409, { message: '正在切换本地代理。' });
  changingProxy = true;
  const previous = isLocalProxyEnabled();
  try {
    await syncInFlight;
    saveProxyEnabled(enabled);
    if (!await runSync()) {
      saveProxyEnabled(previous);
      return json(response, 503, { message: syncError || '切换本地代理失败。' });
    }
    return json(response, 200, {
      proxyEnabled: enabled,
      message: enabled
        ? '已开启本地代理，刷新测试页面即可生效。'
        : '已停用转发，测试域名改走测试部署；可以随时在面板重新开启。',
    });
  } catch (error) {
    return json(response, 503, { message: error.message });
  } finally {
    changingProxy = false;
  }
}

function scheduleSync(delay) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    await runSync();
    scheduleSync(hasWaitingStartup() ? 2000 : SYNC_INTERVAL);
  }, delay);
  syncTimer.unref();
}

scheduleSync(1500);

function nodeRemovalBusyReason() {
  if (changingWorkspace || isStoppingServices() || operations.size
      || [...jobs.values()].some(job => job.status === 'running') || hasPendingWorkspaceStartup()) return '请等待项目操作或安装任务结束后再删除 Node 版本。';
  const state = readState();
  if (require('../terminal/launcher.cjs').hasLaunchedServices()
      || [...Object.values(state?.projects || {}), ...Object.values(state?.unmatched || {})].some(entry => isRunning(Number(entry.pid)))) return '删除 Node 版本前，请先停止项目运行。';
  return '';
}

async function projectAction(request, response, action, project) {
  if (request.method !== 'POST' || !authorized(request)) {
    json(response, 403, { message: '请从本机 Whistle 面板操作。' });
    return;
  }
  if (request.headers['x-cafe-workspace']) {
    let requested;
    try { requested = decodeURIComponent(request.headers['x-cafe-workspace']); } catch { requested = ''; }
    if (requested !== readWorkspace()) return json(response, 409, { message: '工作区已切换，请从当前工作区重新操作。' });
  }
  if (!listProjects().includes(project)) {
    json(response, 404, { message: '项目不存在。' });
    return;
  }
  if (isStoppingServices() || changingWorkspace) return json(response, 409, { message: '正在停止服务或切换工作区，请稍后重试。' });
  if (require('../cleanup/server.cjs').isCleaning()) {
    return json(response, 409, { message: '正在清理生成文件，请稍后再操作。' });
  }
  if (['start', 'install', 'switch-node'].includes(action) && require('../node-versions/removal.cjs').isRemoving()) return json(response, 409, { message: '正在删除 Node 版本，请稍后再启动或安装项目。' });
  const lifecycle = action !== 'favorite' && action !== 'touch';
  if (lifecycle) {
    if (isProjectBusy(project)) {
      json(response, 409, { message: '项目正在处理启动、停止或安装操作，请稍候。' });
      return;
    }
    operations.add(project);
  }
  let attempt;
  try {
    if (action === 'favorite') {
      const prefs = readPrefs();
      prefs.favorites = prefs.favorites.includes(project)
        ? prefs.favorites.filter(name => name !== project)
        : [...prefs.favorites, project];
      writePrefs(prefs);
      json(response, 200, { favorite: prefs.favorites.includes(project) });
      return;
    }
    if (action === 'touch') {
      const prefs = readPrefs();
      prefs.recent[project] = Date.now();
      writePrefs(prefs);
      json(response, 200, { ok: true });
      return;
    }
    if (action === 'stop') {
      await runSync();
      await stopProject(project);
      await runSync();
      clearStartup(project);
      json(response, 200, { message: '已停止本地服务。' });
      return;
    }
    if (action === 'start' && depInfo(project).status === 'missing') {
      json(response, 409, { message: '项目缺少开发依赖。', action: 'install' });
      return;
    }
    await runSync();
    const entry = stateEntry(project);
    if (action === 'delete-dependencies') {
      let raw = '';
      for await (const chunk of request) { raw += chunk; if (raw.length > 4096) throw new Error('请求过大。'); }
      const running = entry && await pidMatches(entry, project);
      if (entry && isRunning(Number(entry.pid)) && !running) throw new Error('无法确认项目进程归属，请先停止项目后再删除依赖。');
      if (new URLSearchParams(raw).get('confirmed') !== 'yes') return json(response, 409, {
        action: 'confirm-delete-dependencies',
        message: (running ? '将停止当前项目正在运行的终端和服务，并删除依赖。' : '确定删除当前项目的依赖？若项目开始运行，会先停止当前项目终端和服务。') + '仅删除 node_modules，保留源码和锁文件；下次启动需重新安装依赖。',
      });
      if (running) { await stopProject(project); await runSync(); }
      await require('../dependencies/remove.cjs').removeDependencies(join(readWorkspace(), 'cybercafe-' + project));
      clearStartup(project);
      await runSync();
      return json(response, 200, { message: '已删除当前项目依赖。' });
    }
    if (action === 'switch-node') {
      let raw = '';
      for await (const chunk of request) { raw += chunk; if (raw.length > 4096) throw new Error('请求过大。'); }
      const body = new URLSearchParams(raw);
      const directory = join(readWorkspace(), 'cybercafe-' + project);
      const versions = require('../node-versions/store.cjs');
      const { ranges, semver } = require('../runtime/runtime.cjs').nodeRequirements(directory);
      const choice = body.get('version') || '';
      const runtime = versions.choose(directory, ranges, semver, choice);
      // Validate the installer before interrupting an existing service.
      const { installPolicy, installInvocation } = require('../runtime/runtime.cjs');
      installInvocation(runtime, installPolicy(directory));
      const running = entry && await pidMatches(entry, project);
      if (running && body.get('confirmed') !== 'yes') return json(response, 409, {
        action: 'confirm-stop', message: '切换版本并重新安装依赖会停止当前项目正在运行的终端和服务。安装完成后需要手动启动，是否继续？',
      });
      if (running) { await stopProject(project); await runSync(); }
      versions.save(directory, choice);
      // Recreate dependencies under the selected runtime, including native modules.
      // Keep the manifest and lockfiles so the existing package policy still applies.
      await require('node:fs/promises').rm(join(directory, 'node_modules'), { recursive: true, force: true });
      attempt = beginStartup(project, 'installing');
      attempt.nodeVersion = runtime.version;
      const result = startInstall(project, false, attempt, runtime, launchAfterInstall);
      return json(response, result.error ? 409 : 200, result.error ? { message: result.error } : result);
    }
    const restarting = action === 'restart-service' || action === 'takeover';
    if (!restarting && entry && await pidMatches(entry, project)) {
      json(response, 409, { message: '项目正在运行，请先停止本地服务。' });
      return;
    }
    if (action === 'install' || action === 'install-and-start') {
      const runtime = nodeRuntime(join(readWorkspace(), 'cybercafe-' + project));
      if (action === 'install-and-start' && depInfo(project).status !== 'missing') {
        attempt = beginStartup(project, 'starting');
        attempt.nodeVersion = runtime.version;
        await launchProject(project, attempt, runtime);
        json(response, 200, { message: '依赖已就绪，启动命令已提交。' });
        return;
      }
      attempt = beginStartup(project, 'installing');
      attempt.nodeVersion = runtime.version;
      const result = startInstall(project, action === 'install-and-start', attempt, runtime, launchAfterInstall);
      json(response, result.error ? 409 : 200, result.error ? { message: result.error } : result);
      return;
    }
    const deps = depInfo(project);
    if (deps.status === 'missing') {
      json(response, 409, { message: '项目缺少开发依赖。', action: 'install' });
      return;
    }
    const runtime = nodeRuntime(join(readWorkspace(), 'cybercafe-' + project));
    if (restarting) {
      await stopProject(project);
      await runSync();
    }
    attempt = beginStartup(project, 'starting');
    attempt.nodeVersion = runtime.version;
    await launchProject(project, attempt, runtime);
    json(response, 200, { message: '启动命令已提交，服务就绪后会自动接管。' });
  } catch (error) {
    if (attempt) failStartup(attempt, error.message);
    json(response, 503, { message: error.code === 'ENOENT'
      ? '无法读取项目工作区，请检查 CAFE_WORKSPACE。'
      : error.message });
  } finally {
    if (lifecycle) operations.delete(project);
  }
}

async function refreshWorkspace(previousProjects = null) {
  syncError = null;
  await syncInFlight;
  if (previousProjects) {
    for (const project of previousProjects) clearStartup(project);
    jobs.clear();
  }
  return runSync();
}

async function stopAllServices(request, response) {
  if (!authorized(request)) return json(response, 403, { message: '请从本机面板操作。' });
  if (stoppingServices || changingWorkspace) return json(response, 409, { message: '正在停止所有服务或切换工作区。' });
  const owner = Number(new URL(request.url || '/', 'http://localhost').searchParams.get('desktop_pid'));
  if (Number.isSafeInteger(owner) && owner > 1 && isRunning(owner)) shutdownOwner = owner;
  stoppingServices = true;
  try {
    await cancelInstalls();
    // Finish any start command already being dispatched before collecting its processes.
    for (let tries = 0; operations.size && tries < 100; tries++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (operations.size) throw new Error('项目操作尚未结束，请稍后再次关闭面板。');
    // The registry covers every workspace started by this plugin on either OS,
    // including checkouts that have since been moved or removed.
    await stopLaunchedServices();
    return json(response, 200, { message: '工具启动的项目服务已停止。' });
  } catch (error) {
    shutdownOwner = null;
    return json(response, 503, { message: error.message });
  } finally {
    stoppingServices = false;
  }
}

module.exports = { cancelShutdown, isStoppingServices, stopWorkspaceServices, beginLogCleanup, beginWorkspaceChange, endWorkspaceChange, isChangingWorkspace, stopAllServices, refreshWorkspace, snapshot, projectAction, nodeRemovalBusyReason, runSync, jobs, isProjectBusy, changeProxy };
