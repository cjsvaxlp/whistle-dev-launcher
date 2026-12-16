const { signalGroup } = require('../../shared/process/group.cjs');
const { execFile, spawn } = require('node:child_process');
const { accessSync, constants, existsSync, statSync } = require('node:fs');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { basename, dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { pluginDir, readWorkspace, tools, stateDir, isWindows, POWERSHELL } = require('../../shared/config/config.cjs');
const { installPolicy, runtimePath } = require('../runtime/runtime.cjs');
const run = promisify(execFile);
const { testHost, prefixOf } = require('../../../business/config.cjs');
const launched = new Map();

function hasDevDependency(directory, vite) {
  if (isWindows) return existsSync(cliFor(directory, vite));
  try {
    accessSync(join(directory, 'node_modules/.bin', vite ? 'vite' : 'webpack'), constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function depInfo(name) {
  const directory = join(readWorkspace(), 'cybercafe-' + name);
  const vite = ['vite.config.js', 'vite.config.ts'].some(file => existsSync(join(directory, file)));
  let policy;
  try {
    policy = installPolicy(directory);
  } catch {
    // Install requests report manifest errors for the selected project.
  }
  const { lockfile = null, manager = 'npm' } = policy || {};
  const installed = hasDevDependency(directory, vite);
  let lockAt = 0;
  let installedAt = 0;
  try {
    lockAt = lockfile ? statSync(join(directory, lockfile)).mtimeMs : 0;
  } catch {
    lockAt = 0;
  }
  for (const file of ['node_modules/.package-lock.json', 'node_modules/.modules.yaml', 'node_modules']) {
    try {
      installedAt = Math.max(installedAt, statSync(join(directory, file)).mtimeMs);
    } catch {
      // 忽略
    }
  }
  let status = installed ? 'ready' : 'missing';
  if (installed && lockAt && installedAt && lockAt > installedAt + 5000) status = 'stale';
  return {
    status,
    manager,
    lockfile,
    lockAt: lockAt || null,
    installedAt: installedAt || null,
  };
}

function psLiteral(value) {
  return '\'' + value.replaceAll('\'', '\'\'') + '\'';
}

function cliFor(directory, vite) {
  const name = vite ? 'vite' : 'webpack';
  const bin = vite ? 'vite.js' : 'webpack.js';
  try {
    const pkg = require.resolve(name + '/package.json', { paths: [directory] });
    return join(dirname(pkg), 'bin', bin);
  } catch {
    return join(directory, 'node_modules', name, 'bin', bin);
  }
}

function powershellEncoded(value) {
  return Buffer.from(value, 'utf16le').toString('base64');
}

function windowsCommand(command, args) {
  const script = "$ErrorActionPreference = 'Stop'\n& "
    + [command, ...args].map(psLiteral).join(' ') + '\nexit $LASTEXITCODE';
  return ['-NoProfile', '-NonInteractive', '-EncodedCommand', powershellEncoded(script)];
}

async function openWindowsTerminal(project, file, launchId, runtime) {
  const directory = join(readWorkspace(), 'cybercafe-' + project);
  const vite = ['vite.config.js', 'vite.config.ts'].some(file => existsSync(join(directory, file)));
  const cli = cliFor(directory, vite);
  if (!existsSync(cli)) {
    throw new Error('项目缺少开发依赖。请先安装依赖');
  }
  const mode = ['.env.test', 'env/.env.test'].some(file => existsSync(join(directory, file)))
    ? 'test'
    : 'development';
  const prefix = prefixOf(project);
  const host = testHost;
  const args = vite
    ? ['--mode', mode, '--host', '127.0.0.1', '--base', prefix]
    : [
        'serve', '--config', 'build/webpack.dev.conf.js', '--host', '127.0.0.1', '--no-open',
        '--allowed-hosts', host,
        '--client-web-socket-url', 'wss://' + host + ':18443' + prefix + '__hmr',
      ];
  const proxyTools = join(pluginDir, 'features/proxy');
  const commandArgs = vite
    ? [join(proxyTools, 'vite-server.cjs'), ...args]
    : ['--require', join(proxyTools, 'webpack-preload.cjs'), cli, ...args];
  await launchLogged(file, runtime.node, commandArgs, {
    cwd: directory,
    env: {
      ...process.env,
      PATH: runtimePath(runtime),
      NODE_ENV: 'development',
      CAFE_WORKSPACE: readWorkspace(),
      CAFE_STATE_DIR: stateDir,
      CAFE_LAUNCH_ID: launchId,
      HOST: '127.0.0.1',
      __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: host,
    },
  });
}

async function openTerminal(project, file, launchId, runtime) {
  if (isWindows) return openWindowsTerminal(project, file, launchId, runtime);
  const workspace = readWorkspace();
  const projectDir = join(workspace, 'cybercafe-' + project);
  const vite = ['vite.config.js', 'vite.config.ts'].some(name => existsSync(join(projectDir, name)));
  if (!hasDevDependency(projectDir, vite)) {
    throw new Error('项目缺少开发依赖。请先安装依赖');
  }

  await launchLogged(file, '/bin/zsh', [join(tools, 'scripts/commands/启动任意项目.command'), project], {
    cwd: projectDir,
    env: {
      ...process.env,
      PATH: runtimePath(runtime),
      CAFE_WORKSPACE: workspace,
      CAFE_STATE_DIR: stateDir,
      CAFE_LAUNCH_ID: launchId,
      CAFE_NODE_BIN: runtime.node,
    },
  });
}

let logSession;
let sequence = 0;
const pendingLaunches = new Map();
const sessionRecords = new Map();
async function loggingSession() {
  if (logSession?.connected) return logSession;
  const child = spawn(process.execPath, [join(pluginDir, 'features/logs/session.cjs')], {
    detached: !isWindows, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  logSession = child;
  child.on('message', message => {
    const pending = pendingLaunches.get(message.id);
    if (message.type === 'started' && pending) {
      const record = { ...pending.record, exited: false, stopping: false };
      launched.set(message.pid, record);
      sessionRecords.set(message.id, { pid: message.pid, record });
      pendingLaunches.delete(message.id);
      pending.resolve();
    } else if (message.type === 'error' && pending) {
      pendingLaunches.delete(message.id);
      pending.reject(new Error(message.message));
    } else if (message.type === 'closed') {
      const entry = sessionRecords.get(message.id);
      if (entry) {
        entry.record.exited = true;
        if (!entry.record.stopping && launched.get(entry.pid) === entry.record) launched.delete(entry.pid);
        sessionRecords.delete(message.id);
      }
    }
  });
  const disconnected = () => {
    if (logSession !== child) return;
    logSession = null;
    for (const pending of pendingLaunches.values()) pending.reject(new Error('日志会话已断开，服务启动结果无法确认'));
    pendingLaunches.clear();
  };
  child.once('disconnect', disconnected);
  child.once('error', disconnected);
  await once(child, 'spawn');
  child.unref();
  child.channel?.unref();
  return child;
}
async function launchLogged(file, command, args, options) {
  const session = await loggingSession();
  const id = ++sequence;
  await new Promise((resolve, reject) => {
    pendingLaunches.set(id, { resolve, reject, record: {
      workspace: options.env.CAFE_WORKSPACE, project: basename(options.cwd).replace(/^cybercafe-/, ''),
    } });
    session.send({ type: 'start', id, file, command, args, options }, error => {
      if (!error || !pendingLaunches.has(id)) return;
      pendingLaunches.delete(id);
      reject(error);
    });
  });
}

async function stopLaunchedServices(workspace, project) {
  const targets = [...launched.entries()].filter(([, record]) =>
    (workspace === undefined || record.workspace === workspace) && (project === undefined || record.project === project));
  const results = await Promise.allSettled(targets.map(async ([pid, record]) => {
    // The registry contains only this plugin instance's children. Never infer ownership from a project name.
    if (launched.get(pid) !== record) return;
    record.stopping = true;
    try {
      if (isWindows) {
        await run('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
      } else {
        await signalGroup(pid, 'SIGTERM');
      }
    } catch (error) {
      if (error.code !== 'ESRCH' && launched.get(pid) === record) throw error;
    }
    const started = Date.now();
    const deadline = started + 5000;
    let forced = false;
    while (true) {
      let running = !record.exited;
      if (!isWindows) {
        running = await signalGroup(pid, 0);
      }
      if (!isWindows && running && !forced && Date.now() - started > 2000) {
        await signalGroup(pid, 'SIGKILL');
        forced = true;
      }
      if (!running && record.exited) {
        if (launched.get(pid) === record) launched.delete(pid);
        return;
      }
      if (Date.now() >= deadline) throw new Error(`cybercafe-${record.project} 未能完全停止${workspace === undefined ? '' : '，工作目录未切换'}`);
      await delay(50);
    }
  }));
  const errors = results.filter(result => result.status === 'rejected');
  if (errors.length) throw new Error(errors.map(result => result.reason.message).join('；'));
  // An externally owned Whistle can outlive the desktop. Close our idle log
  // worker explicitly after stop-all instead of waiting for the plugin to exit.
  if (workspace === undefined && logSession && !launched.size && !pendingLaunches.size) {
    const session = logSession;
    const exited = session.exitCode != null || session.signalCode != null
      ? Promise.resolve() : once(session, 'exit');
    // Confirm process termination rather than waiting indefinitely for IPC/stdio
    // close events. All registered services and their descendants are gone here.
    if (session.connected) session.send({ type: 'shutdown' }, () => {});
    const wait = ms => Promise.race([exited.then(() => true), delay(ms, false, { ref: false })]);
    if (!await wait(5000)) {
      session.kill('SIGTERM');
      if (!await wait(2000)) {
        session.kill('SIGKILL');
        if (!await wait(2000)) throw new Error('日志会话进程未能终止，请重试退出');
      }
    }
    if (logSession === session) logSession = null;
  }
  return [...new Set(targets.map(([, record]) => record.project))];
}

module.exports = { hasLaunchedServices: () => launched.size > 0, depInfo, cliFor, windowsCommand, openTerminal, stopLaunchedServices };
