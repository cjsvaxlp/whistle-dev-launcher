const { readdir, lstat, rm } = require('node:fs/promises');
const { join } = require('node:path');
const { stateDir } = require('../../shared/config/config.cjs');
const policy = require('./generated.json');
const { authorized, json } = require('../../shared/http/http.cjs');
const { hasLaunchedServices } = require('../terminal/launcher.cjs');
const { snapshot, jobs, isProjectBusy, runSync, isChangingWorkspace, isStoppingServices } = require('../projects/server.cjs');

let cleaning = false;

async function cleanGeneratedFiles(request, response) {
  if (!authorized(request)) return json(response, 403, { message: '请从本机面板操作。' });
  if (isChangingWorkspace() || isStoppingServices()) return json(response, 409, { message: '正在退出或切换工作区，请稍后清理。' });
  if (cleaning) return json(response, 409, { message: '正在清理，请稍候。' });
  cleaning = true;
  try {
    let directory;
    try { directory = await lstat(stateDir); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (!directory) return json(response, 200, { removed: 0, message: '没有可清理的文件。' });
    if (directory.isSymbolicLink()) throw new Error('应用数据目录是符号链接，已取消清理。');
    await runSync();
    let state;
    try { state = snapshot(); }
    catch (error) {
      if (!error.workspaceUnavailable) throw error;
      // Generated files belong to the tool, not the deleted checkout. Retain
      // the process guards using its last recorded state before cleaning them.
      const previous = require('../projects/store.cjs').readState();
      const { isRunning } = require('../logs/store.cjs');
      const entries = { ...previous?.projects, ...previous?.unmatched };
      state = { projects: Object.entries(entries).map(([name, entry]) => ({
        name, active: isRunning(Number(entry.pid)),
      })) };
    }
    const reasons = [];
    if (hasLaunchedServices() || state.projects.some(project => project.active || project.unmatched)) {
      reasons.push('仍检测到项目服务，请先停止服务');
    }
    if (state.projects.some(project => isProjectBusy(project.name)) || [...jobs.values()].some(job => job.status === 'running')) {
      reasons.push('项目任务尚未结束，请等待任务完成');
    }
    if (state.syncError) reasons.push(`无法确认项目运行状态，请重新检查（${state.syncError}）`);
    if (reasons.length) return json(response, 409, { message: `${reasons.join('；')}后再清理。` });

    const files = [];
    let entries = [];
    try {
      entries = await readdir(stateDir);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    for (const name of entries) {
      const generated = policy.names.includes(name) || policy.patterns.some(pattern => {
        const [prefix, suffix] = pattern.split('*');
        if (!name.startsWith(prefix) || !name.endsWith(suffix)) return false;
        const middle = name.slice(prefix.length, name.length - suffix.length);
        return /^[a-z0-9-]+$/i.test(middle);
      });
      if (generated) files.push(join(stateDir, name));
    }
    let removed = 0;
    const errors = [];
    for (const file of files) {
      try {
        const info = await lstat(file);
        if (info.isSymbolicLink()) continue;
        await rm(file, { recursive: info.isDirectory(), force: true });
        removed++;
      } catch (error) {
        if (error.code !== 'ENOENT') errors.push(error.message);
      }
    }
    return json(response, errors.length ? 503 : 200, {
      removed,
      message: errors.length ? '部分文件清理失败：' + errors.join('；')
        : removed ? '已清理日志、临时文件和生成的代理文件。同步状态会在后续同步时重新生成。'
          : '没有可清理的文件。',
    });
  } catch (error) {
    return json(response, 500, { message: error.message });
  } finally {
    cleaning = false;
  }
}

module.exports = { cleanGeneratedFiles, isCleaning: () => cleaning };
