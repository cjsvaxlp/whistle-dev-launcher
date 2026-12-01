const { signalGroup } = require('../../shared/process/group.cjs');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const run = promisify(execFile);
const { join } = require('node:path');
const { readWorkspace, isWindows, POWERSHELL } = require('../../shared/config/config.cjs');
const { openLog } = require('../logs/run-log.cjs');
const { prepareLog } = require('../logs/store.cjs');
const { windowsCommand } = require('../terminal/launcher.cjs');
const { runtimePath, installPolicy, installInvocation } = require('../runtime/runtime.cjs');
const { failStartup } = require('../startup/startup.cjs');

const runtimeProof = require('./runtime-proof.cjs');
const jobs = new Map();

function startInstall(project, launchAfter, attempt, runtime, launchAfterInstall) {
  const existing = jobs.get(project);
  if (existing && existing.status === 'running') {
    return { error: '这个项目正在安装依赖。' };
  }
  const directory = join(readWorkspace(), 'cybercafe-' + project);
  const policy = installPolicy(directory);
  const { command, args } = installInvocation(runtime, policy);
  attempt.notice = policy.notice;
  const file = prepareLog(project);
  attempt.logFile = file;
  const log = openLog(file);
  log.append(`[Node ${runtime.version}] ${runtime.node}\n`);
  if (policy.notice) log.append(policy.notice + '\n');
  log.append(`$ ${command} ${args.join(' ')}\n`);
  const env = {
    ...process.env,
    PATH: runtimePath(runtime),
    COREPACK_ENABLE_AUTO_PIN: '0',
  };
  runtimeProof.invalidate(directory);
  const child = spawn(isWindows ? POWERSHELL : command, isWindows ? windowsCommand(command, args) : args, {
    cwd: directory,
    env,
    windowsHide: true,
    detached: !isWindows,
  });
  const job = { child, cancelled: false, status: 'running', type: 'install', startedAt: Date.now() };
  const append = data => {
    try {
      log.append(data);
    } catch {
      // 忽略写日志失败
    }
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', error => {
    job.message = error.message;
    append(`\n${error.message}\n`);
  });
  child.on('close', async code => {
    job.exited = true;
    append('\n[install exit ' + code + ']\n');
    if (code === 0 && !job.cancelled && !job.message) {
      try { runtimeProof.record(directory, runtime); }
      catch (error) { job.message = '依赖安装记录保存失败：' + error.message; append('\n' + job.message + '\n'); }
    }
    if (code === 0 && launchAfter && !job.cancelled && !job.message) {
      try {
        await launchAfterInstall(project, attempt, runtime);
      } catch (error) {
        job.message = error.message;
        append('\n[启动失败] ' + error.message + '\n');
      }
    }
    if (code !== 0 || job.message) {
      job.message ||= '依赖安装失败（退出状态 ' + (code ?? '已中止') + '）。';
      failStartup(attempt, job.message);
    } else if (!launchAfter) {
      attempt.stage = 'installed';
      attempt.message = '依赖安装完成，可以启动服务。';
    }
    log.close();
    job.status = code === 0 && !job.message ? 'done' : 'failed';
    const timer = setTimeout(() => {
      if (jobs.get(project) === job) jobs.delete(project);
    }, 60000);
    timer.unref();
  });
  jobs.set(project, job);
  return { message: policy.notice || `开始安装依赖（${policy.manager}，Node ${runtime.version}）…` };
}

async function cancelInstalls() {
  const targets = [...jobs.values()].filter(job => job.status === 'running');
  for (const job of targets) job.cancelled = true;
  const results = await Promise.allSettled(targets.map(async job => {
    if (job.exited) return;
    const pid = job.child.pid;
    if (!pid) throw new Error('安装进程尚未就绪，请稍后重试退出。');
    try {
      if (isWindows) await run('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
      else await signalGroup(pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH' && !job.exited) throw error;
    }
    const started = Date.now();
    let forced = false;
    while (true) {
      let running = !job.exited;
      if (!isWindows) {
        running = await signalGroup(pid, 0);
        if (running && !forced && Date.now() - started > 2000) {
          await signalGroup(pid, 'SIGKILL');
          forced = true;
        }
      }
      if (!running && job.exited) return;
      if (Date.now() - started > 5000) throw new Error('安装任务未能完全停止，请重试退出。');
      await delay(50);
    }
  }));
  const errors = results.filter(result => result.status === 'rejected');
  if (errors.length) throw new Error(errors.map(result => result.reason.message).join('；'));
}

module.exports = { jobs, startInstall, cancelInstalls };
