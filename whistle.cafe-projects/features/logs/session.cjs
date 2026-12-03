const { signalGroup } = require('../../shared/process/group.cjs');
// One detached logging session for all services started by this plugin instance.
// Closing a browser panel keeps services alive; losing the owning plugin stops them.
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const run = promisify(execFile);
const { writeFileSync, unlinkSync, watchFile, unwatchFile } = require('node:fs');
const { openLog } = require('./run-log.cjs');
const writers = new Map();
let connected = true;
let shutdown = Promise.resolve();
const send = message => { if (connected && process.connected) process.send(message, () => {}); };
function remove(file) { try { unlinkSync(file); } catch {} }
function start({ id, file, command, args, options }) {
  let log;
  let child;
  const request = file + '.clear-' + process.pid;
  const ready = request + '.ready';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    unwatchFile(request);
    remove(ready);
    remove(request);
    log?.close();
    remove(file + '.pid');
    writers.delete(id);
    if (!connected && !writers.size) process.exit();
  };
  try {
    log = openLog(file);
    writeFileSync(file + '.pid', String(process.pid));
    watchFile(request, { persistent: false, interval: 200 }, current => {
      if (!current.nlink || !log) return;
      try { log.truncate(); unlinkSync(request); } catch { /* Leave the request unacknowledged on failure. */ }
    });
    writeFileSync(ready, '1');
    child = spawn(command, args, { ...options, detached: process.platform !== 'win32', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    writers.set(id, child);
    const append = chunk => {
      if (!log) return;
      try { log.append(chunk); } catch (error) {
        try { log.close(); } catch {}
        log = null;
        send({ type: 'log-error', id, message: error.message });
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.once('spawn', () => send({ type: 'started', id, pid: child.pid }));
    child.once('error', error => { append(error.message + '\n'); send({ type: 'error', id, message: error.message }); });
    child.once('close', async (code, signal) => {
      // Keep the writer marker until descendants are gone, even if the parent
      // exits before a worker that no longer inherits its stdout/stderr.
      await shutdown;
      const launchId = options.env.CAFE_LAUNCH_ID;
      if (launchId) append('\n[cafe-launch ' + launchId + ' exit ' + (code ?? signal ?? 'unknown') + ']\n');
      close();
      send({ type: 'closed', id });
    });
  } catch (error) {
    close();
    send({ type: 'error', id, message: error.message });
  }
}
process.on('message', message => {
  if (message.type === 'start') start(message);
  else if (message.type === 'shutdown' && process.connected) process.disconnect();
});
process.on('disconnect', () => {
  connected = false;
  if (!writers.size) return process.exit();
  shutdown = Promise.all([...writers.values()].map(async child => {
    if (!child.pid) return;
    if (process.platform === 'win32') {
      await run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      return;
    }
    const started = Date.now();
    let forced = false;
    try {
      if (!await signalGroup(child.pid, 'SIGTERM')) return;
      while (await signalGroup(child.pid, 0)) {
        if (!forced && Date.now() - started >= 2000) {
          await signalGroup(child.pid, 'SIGKILL');
          forced = true;
        }
        await delay(50);
      }
    } catch (error) { if (error.code !== 'ESRCH') throw error; }
  })).catch(error => {
    console.error('项目服务收尾失败：', error.message);
    // Retain writer markers on failure. The desktop must not delete active logs.
    return new Promise(() => { setInterval(() => {}, 1000); });
  });
});
