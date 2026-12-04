const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { join, posix, win32 } = require('node:path');
const vm = require('node:vm');
const source = readFileSync(join(__dirname, '../features/terminal/launcher.cjs'), 'utf8');

function fixture(vite, paths, failStop = false) {
  const workspace = paths === win32 ? 'C:\\workspace with spaces' : '/workspace with spaces';
  const calls = [], child = new EventEmitter();
  child.pid = 12345;
  child.unref = () => {};
  child.connected = true;
  child.disconnect = () => {
    child.connected = false;
    child.emit('disconnect');
    // Process exit is sufficient even if IPC/stdio close notification lags.
    process.nextTick(() => child.emit('exit', 0));
  };
  let launchId;
  child.send = (message, callback) => {
    if (message.type === 'shutdown') { child.disconnect(); callback?.(); return; }
    launchId = message.id;
    calls.push({ ...message, args: message.args, options: message.options });
    process.nextTick(() => child.emit('message', { type: 'started', id: launchId, pid: 12345 }));
    callback?.();
  };
  const config = { pluginDir: paths.join(workspace, 'tools', 'plugin'), tools: paths.join(workspace, 'tools'), stateDir: paths.join(workspace, 'state'), isWindows: true,
    POWERSHELL: 'powershell.exe', readWorkspace: () => workspace };
  const mockRequire = name => {
    if (name.endsWith('/process/group.cjs')) return require('../shared/process/group.cjs');
    if (name === 'node:path') return paths;
    if (name === 'node:child_process') return {
      spawn(command, args, options) {
        calls.push({ command, args, options });
        process.nextTick(() => child.emit('spawn'));
        return child;
      },
      execFile(command, args, options, callback) {
        calls.push({ command, args, options });
        if (failStop) return callback(new Error('fixture taskkill failure'));
        child.emit('message', { type: 'closed', id: launchId });
        callback(null, '', '');
      },
    };
    if (name === 'node:fs') return { existsSync: file => vite ? !file.endsWith('webpack.dev.conf.js') : !/vite\.config|\.env\.test/.test(file) };
    if (name.endsWith('/business/config.cjs')) return require('../../business/config.cjs');
    if (name.endsWith('/config.cjs')) return config;
    if (name.endsWith('/runtime.cjs')) return { runtimePath: () => '/selected-node/bin', installPolicy: () => ({}) };
    return require(name);
  };
  mockRequire.resolve = name => paths.join(workspace, 'node_modules', name);
  const context = { require: mockRequire, module: { exports: {} }, process, Buffer };
  vm.runInNewContext(source, context);
  return { api: context.module.exports, calls, workspace, child, setStopFailure(value) { failStop = value; } };
}

for (const paths of [posix, win32]) {
  for (const vite of [true, false]) {
    test(`Windows ${vite ? 'Vite' : 'webpack'} with ${paths === win32 ? 'Windows' : 'POSIX'} paths starts in background and cleans up its process tree`, async () => {
      const { api, calls, workspace, child } = fixture(vite, paths);
      const log = paths.join(workspace, 'logs', 'demo.log');
      const node = paths.join(workspace, 'selected node', 'node.exe');
      await api.openTerminal('demo', log, 'launch-1', { node });
      assert.equal(calls.length, 2);
      const launch = calls[1];
      assert.match(calls[0].args[0], /session\.cjs$/);
      assert.equal(launch.file, log);
      assert.equal(launch.command, node);
      assert.equal(launch.options.cwd, paths.join(workspace, 'cybercafe-demo'));
      assert.equal(calls[0].options.windowsHide, true);
      assert.equal(calls[0].options.detached, false);
      assert.equal(calls[0].options.stdio[3], 'ipc');
      assert.equal(launch.options.env.CAFE_LAUNCH_ID, 'launch-1');
      assert.ok(launch.args.includes('--host'));
      await api.stopLaunchedServices(workspace + '-other');
      assert.equal(calls.length, 2);
      await api.stopLaunchedServices(workspace, 'another-project');
      assert.equal(calls.length, 2, '停止其他项目不能影响当前服务');
      await api.stopLaunchedServices(workspace, 'demo');
      assert.equal(calls[2].command, 'taskkill.exe');
      assert.equal(calls[2].args.join(' '), '/PID 12345 /T /F');
      assert.equal(calls[2].options.windowsHide, true);
      assert.equal(child.connected, true, '切换工作区时日志会话仍可复用');
      await api.stopLaunchedServices();
      assert.equal(child.connected, false, '全部停止后回收空闲日志会话');
      assert.equal(calls.length, 3);
    });
  }
}

test('Windows 停止失败保留托管归属，重试后才能释放', async () => {
  const { api, workspace, setStopFailure } = fixture(true, win32, true);
  await api.openTerminal('demo', win32.join(workspace, 'demo.log'), 'retry', { node: 'node.exe' });
  await assert.rejects(api.stopLaunchedServices(workspace), /fixture taskkill failure/);
  assert.equal(api.hasLaunchedServices(), true);
  setStopFailure(false);
  await api.stopLaunchedServices(workspace);
  assert.equal(api.hasLaunchedServices(), false);
});
