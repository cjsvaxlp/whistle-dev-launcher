const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

for (const isWindows of [false, true]) {
  test(`${isWindows ? 'Windows' : 'macOS'} Whistle 重启保留桌面实例归属，不把新 PID 当成外部服务`, async () => {
    const tasks = [], launches = [];
    const context = vm.createContext({ module: { exports: {} }, console,
      process: { execPath: '/node/bin/node', env: { CAFE_DESKTOP_OWNER: 'desktop-session', PATH: '/node/bin' } },
      setTimeout: task => tasks.push(task),
      require: name => {
        if (name === 'node:child_process') return { spawn: (...args) => { launches.push(args); return { on() {}, unref() {} }; } };
        if (name === 'node:fs') return { existsSync: () => true, mkdirSync() {}, openSync: () => 1, closeSync() {} };
        if (name.endsWith('/config.cjs')) return { isWindows, logsDir: '/logs' };
        if (name.endsWith('/http.cjs')) return { authorized: () => true, json() {} };
        return require(name);
      },
    });
    vm.runInContext(readFileSync(require.resolve('../features/whistle/server.cjs'), 'utf8'), context);
    await context.module.exports.restartWhistle({}, {});
    tasks[0]();
    assert.equal(launches.length, 1);
    assert.equal(launches[0][2].env.CAFE_DESKTOP_OWNER, 'desktop-session');
    assert.equal(launches[0][1][1], 'restart');
  });
}

for (const [label, rows, stopped] of [
  ['only zombies', '22 S 22 501\n123 Z 123 501\n123 Z+ 124 501', true],
  ['group already removed', '22 S 22 501\n124 S 124 501', true],
  ['foreign-user member still exists', '123 Z 123 501\n123 S 124 0', false],
  ['invalid process listing', 'invalid', false],
  ['empty process listing', '', false],
  ['process listing unavailable', null, false],
]) {
  test(`POSIX group EPERM: ${label}`, async () => {
    const denied = Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
    const { promisify } = require('node:util');
    const execFile = () => {};
    execFile[promisify.custom] = async (command, args) => {
      assert.equal(command, '/bin/ps');
      assert.deepEqual(Array.from(args), ['-axo', 'pgid=,stat=,pid=,uid=']);
      if (rows === null) throw new Error('ps failed');
      return { stdout: rows };
    };
    const context = vm.createContext({
      module: { exports: {} },
      process: { getuid: () => 501, kill: (pid, signal) => { assert.equal(pid, -123); assert.equal(signal, 0); throw denied; } },
      require: name => name === 'node:child_process' ? { execFile } : require(name),
    });
    vm.runInContext(readFileSync(require.resolve('../shared/process/group.cjs'), 'utf8'), context);
    const action = context.module.exports.signalGroup(123, 0);
    if (stopped) assert.equal(await action, false);
    else await assert.rejects(action, error => error === denied);
  });
}

for (const signal of [0, 'SIGTERM', 'SIGKILL']) {
  test(`POSIX group EPERM falls back to owned live members: ${signal}`, async () => {
    const calls = [];
    const { promisify } = require('node:util');
    const execFile = () => {};
    execFile[promisify.custom] = async () => ({ stdout: '123 Z 123 501\n123 S 124 501\n123 S 125 501\n999 S 999 501' });
    const context = vm.createContext({
      module: { exports: {} },
      process: { pid: 10, getuid: () => 501, kill(pid, received) {
        calls.push([pid, received]);
        if (pid === -123) throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' });
        if (pid === 125) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      } },
      require: name => name === 'node:child_process' ? { execFile } : require(name),
    });
    vm.runInContext(readFileSync(require.resolve('../shared/process/group.cjs'), 'utf8'), context);
    assert.equal(await context.module.exports.signalGroup(123, signal), true);
    assert.deepEqual(calls, [[-123, signal], [124, signal], [125, signal]]);
  });
}

// Run the actual route with Windows configuration. A disappeared checkout must
// not prevent registry-based cleanup or cause any external process discovery.
for (const platform of ['darwin', 'win32']) for (const failed of [false, true]) {
  test(`${platform} stop-all with missing workspace, cleanup ${failed ? 'fails' : 'succeeds'}`, async () => {
    const source = readFileSync(require.resolve('../features/projects/server.cjs'), 'utf8');
    const handler = source.slice(source.indexOf('async function stopAllServices('), source.indexOf('\nmodule.exports'));
    let stops = 0;
    const context = vm.createContext({
      authorized: () => true,
      json: (response, status, data) => Object.assign(response, { status, data }),
      URL, shutdownOwner: null, stoppingServices: false, changingWorkspace: false, isWindows: platform === 'win32',
      cancelInstalls() {}, operations: new Set(),
      listProjects() { throw Object.assign(new Error('checkout deleted'), { code: 'ENOENT' }); },
      runSync() { throw new Error('must not scan or sync before cleanup'); },
      stopLaunchedServices: async () => { stops++; if (failed) throw new Error('taskkill failed'); },
    });
    vm.runInContext(handler, context);
    const response = {};
    await context.stopAllServices({}, response);
    assert.equal(stops, 1);
    assert.equal(response.status, failed ? 503 : 200);
    assert.equal(context.stoppingServices, false);
    if (failed) assert.match(response.data.message, /taskkill failed/);
  });
}

for (const isWindows of [false, true]) {
  test(`${isWindows ? 'win32' : 'darwin'} waits for installer process and log closure; failures remain retryable`, async () => {
    const source = readFileSync(require.resolve('../features/dependencies/installer.cjs'), 'utf8');
    const handler = source.slice(source.indexOf('async function cancelInstalls()'), source.indexOf('\nmodule.exports'));
    const job = { child: { pid: 123 }, status: 'running', exited: false };
    let now = 0, alive = true, fail = true, forced = false;
    const context = vm.createContext({
      jobs: new Map([['demo', job]]), isWindows,
      Date: { now: () => now },
      delay: async () => { now += 1000; if (!alive) job.exited = true; },
      signalGroup: async (pid, signal) => {
        assert.equal(pid, 123);
        if (fail) throw new Error('stop failed');
        if (!alive) return false;
        if (signal === 'SIGKILL') { forced = true; alive = false; }
        return true;
      },
      run: async (command, args, options) => {
        assert.equal(command, 'taskkill.exe');
        assert.deepEqual(Array.from(args), ['/PID', '123', '/T', '/F']);
        assert.equal(options.windowsHide, true);
        if (fail) throw new Error('stop failed');
        alive = false;
      },
    });
    vm.runInContext(handler, context);
    await assert.rejects(context.cancelInstalls(), /stop failed/);
    assert.equal(job.cancelled, true);
    assert.equal(job.exited, false);
    fail = false;
    await context.cancelInstalls();
    assert.equal(job.exited, true);
    if (!isWindows) assert.equal(forced, true);
  });
}

test('desktop shutdown guard outlives stop-all and releases on cancel or owner exit', async () => {
  const source = readFileSync(require.resolve('../features/projects/server.cjs'), 'utf8');
  const helpers = source.slice(source.indexOf('let stoppingServices ='), source.indexOf('let changingWorkspace ='));
  const handler = source.slice(source.indexOf('async function stopAllServices('), source.indexOf('\nmodule.exports'));
  let alive = true;
  const context = vm.createContext({
    URL, authorized: () => true, isRunning: () => alive,
    json: (response, status, data) => Object.assign(response, { status, data }),
    changingWorkspace: false, cancelInstalls: async () => {}, operations: new Set(), stopLaunchedServices: async () => {},
  });
  vm.runInContext(helpers + handler, context);
  const response = {};
  await context.stopAllServices({ url: '/api/stop-all?desktop_pid=123' }, response);
  assert.equal(response.status, 200);
  assert.equal(context.isStoppingServices(), true);
  context.cancelShutdown({ url: '/api/shutdown/cancel?desktop_pid=999' }, {});
  assert.equal(context.isStoppingServices(), true);
  context.cancelShutdown({ url: '/api/shutdown/cancel?desktop_pid=123' }, {});
  assert.equal(context.isStoppingServices(), false);
  await context.stopAllServices({ url: '/api/stop-all?desktop_pid=123' }, {});
  alive = false;
  assert.equal(context.isStoppingServices(), false);
});

for (const scenario of ['idle', 'managed', 'external', 'installing', 'pending', 'permission']) {
  test(`工作区已删除时清理 ${scenario}：保留运行保护和用户配置`, async t => {
    const fs = require('node:fs');
    const { join } = require('node:path');
    const stateDir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'cafe-missing-cleanup-'));
    t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
    fs.mkdirSync(join(stateDir, 'logs'));
    fs.writeFileSync(join(stateDir, 'workspace'), '/deleted/project');
    fs.writeFileSync(join(stateDir, 'preferences.json'), '{}');
    const context = vm.createContext({ module: { exports: {} }, require(name) {
      if (name.startsWith('node:')) return require(name);
      if (name.endsWith('/config.cjs')) return { stateDir };
      if (name === './generated.json') return require('../features/cleanup/generated.json');
      if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (response, status, data) => Object.assign(response, { status, data }) };
      if (name.endsWith('/launcher.cjs')) return { hasLaunchedServices: () => scenario === 'managed' };
      if (name.endsWith('/logs/store.cjs')) return { isRunning: () => scenario === 'external' };
      if (name.endsWith('/projects/store.cjs')) return { readState: () => ({ projects: { demo: { pid: 123 } } }) };
      if (name.endsWith('/projects/server.cjs')) return {
        snapshot() { throw Object.assign(new Error(scenario === 'permission' ? 'permission denied' : 'ENOENT scandir'), { workspaceUnavailable: scenario !== 'permission' }); },
        jobs: new Map(scenario === 'installing' ? [['demo', { status: 'running' }]] : []),
        isProjectBusy: () => scenario === 'pending', runSync: async () => false,
        isChangingWorkspace: () => false, isStoppingServices: () => false,
      };
      throw new Error(name);
    } });
    vm.runInContext(readFileSync(require.resolve('../features/cleanup/server.cjs'), 'utf8'), context);
    const response = {};
    await context.module.exports.cleanGeneratedFiles({}, response);
    assert.equal(response.status, scenario === 'idle' ? 200 : scenario === 'permission' ? 500 : 409);
    assert.equal(fs.existsSync(join(stateDir, 'logs')), scenario !== 'idle');
    assert.equal(fs.readFileSync(join(stateDir, 'workspace'), 'utf8'), '/deleted/project');
    assert.equal(fs.existsSync(join(stateDir, 'preferences.json')), true);
  });
}

for (const scenario of ['idle', 'service', 'unmatched', 'task', 'sync']) {
  test(`清理提示只报告实际阻止原因：${scenario}`, async t => {
    const fs = require('node:fs');
    const { join } = require('node:path');
    const stateDir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'cafe-cleanup-reason-'));
    t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
    fs.mkdirSync(join(stateDir, 'logs'));
    const context = vm.createContext({ module: { exports: {} }, require(name) {
      if (name.startsWith('node:')) return require(name);
      if (name.endsWith('/config.cjs')) return { stateDir };
      if (name === './generated.json') return require('../features/cleanup/generated.json');
      if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (response, status, data) => Object.assign(response, { status, data }) };
      if (name.endsWith('/launcher.cjs')) return { hasLaunchedServices: () => false };
      if (name.endsWith('/projects/server.cjs')) return {
        snapshot: () => ({ syncError: scenario === 'sync' ? '扫描失败' : null,
          projects: [{ name: 'demo', active: scenario === 'service', unmatched: scenario === 'unmatched' ? { port: 5173 } : null }] }),
        jobs: new Map(scenario === 'task' ? [['demo', { status: 'running' }]] : []),
        isProjectBusy: () => false, runSync: async () => {},
        isChangingWorkspace: () => false, isStoppingServices: () => false,
      };
      throw new Error(name);
    } });
    vm.runInContext(readFileSync(require.resolve('../features/cleanup/server.cjs'), 'utf8'), context);
    const response = {};
    await context.module.exports.cleanGeneratedFiles({}, response);
    assert.equal(response.status, scenario === 'idle' ? 200 : 409);
    assert.equal(fs.existsSync(join(stateDir, 'logs')), scenario !== 'idle');
    assert.equal(response.data.message.includes('仍检测到项目服务'), ['service', 'unmatched'].includes(scenario));
    assert.equal(response.data.message.includes('任务尚未结束'), scenario === 'task');
    assert.equal(response.data.message.includes('扫描失败'), scenario === 'sync');
  });
}

test('manual cleanup uses the shared desktop policy and preserves configuration and linked files', async t => {
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, symlinkSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const root = mkdtempSync(join(tmpdir(), 'cafe-cleanup-'));
  const stateDir = join(root, 'data');
  mkdirSync(join(stateDir, 'logs/archive'), { recursive: true });
  const removed = ['state.json', 'cafe.pac', 'compat-demo.json', 'workspace.123.tmp', 'proxy-mode-status.123.tmp'];
  const kept = ['workspace', 'workspaces.json', 'preferences.json', 'proxy-mode', 'proxy-disabled', 'system-proxy-backup.json', 'other.tmp'];
  for (const name of [...removed, ...kept]) writeFileSync(join(stateDir, name), 'saved');
  writeFileSync(join(root, 'external'), 'saved');
  if (process.platform !== 'win32') symlinkSync(join(root, 'external'), join(stateDir, 'compat-linked.json'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const context = vm.createContext({
    module: { exports: {} },
    require(name) {
      if (name.endsWith('/config.cjs')) return { stateDir };
      if (name === './generated.json') return require('../features/cleanup/generated.json');
      if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (response, status, data) => Object.assign(response, { status, data }) };
      if (name.endsWith('/launcher.cjs')) return { hasLaunchedServices: () => false };
      if (name.endsWith('/projects/server.cjs')) return {
        snapshot: () => ({ projects: [] }), jobs: new Map(), isProjectBusy: () => false,
        runSync: async () => {}, isChangingWorkspace: () => false, isStoppingServices: () => false,
      };
      return require(name);
    },
  });
  vm.runInContext(readFileSync(require.resolve('../features/cleanup/server.cjs'), 'utf8'), context);
  const response = {};
  await context.module.exports.cleanGeneratedFiles({}, response);
  assert.equal(response.status, 200);
  for (const name of ['logs', ...removed]) assert.equal(existsSync(join(stateDir, name)), false, name);
  for (const name of kept) assert.equal(readFileSync(join(stateDir, name), 'utf8'), 'saved', name);
  assert.equal(readFileSync(join(root, 'external'), 'utf8'), 'saved');
  rmSync(stateDir, { recursive: true, force: true });
  const empty = {};
  await context.module.exports.cleanGeneratedFiles({}, empty);
  assert.equal(empty.status, 200);
  assert.equal(empty.data.removed, 0);
});

for (const shutdown of ['disconnect', 'request']) {
test(`${shutdown}: real log session stops its service and detached-output worker before removing markers`, { timeout: 15000 }, async t => {
  const { spawn, execFileSync } = require('node:child_process');
  const { once } = require('node:events');
  const { setTimeout: delay } = require('node:timers/promises');
  const { mkdtempSync, existsSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const root = mkdtempSync(join(tmpdir(), 'cafe-disconnect-'));
  const file = join(root, 'demo.log');
  const session = spawn(process.execPath, [require.resolve('../features/logs/session.cjs')], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let pid;
  t.after(() => {
    if (pid) {
      try {
        if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        else process.kill(-pid, 'SIGKILL');
      } catch {}
    }
    session.kill();
    rmSync(root, { recursive: true, force: true });
  });
  await once(session, 'spawn');
  const started = once(session, 'message');
  const worker = "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)";
  const service = `process.on('SIGTERM',()=>{});const w=require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(worker)}],{stdio:'ignore'});console.log(w.pid);setInterval(()=>{},1000)`;
  session.send({ type: 'start', id: 1, file, command: process.execPath, args: ['-e', service], options: { cwd: root, env: process.env } });
  const [message] = await started;
  assert.equal(message.type, 'started');
  pid = message.pid;
  for (let i = 0; i < 200 && !/\d+/.test(readFileSync(file, 'utf8')); i++) await delay(10);
  const workerPid = Number(readFileSync(file, 'utf8').trim());
  assert.ok(workerPid > 1);
  assert.equal(existsSync(file + '.pid'), true);
  const ended = once(session, 'exit');
  if (shutdown === 'request') session.send({ type: 'shutdown' });
  else session.disconnect();
  await ended;
  assert.equal(existsSync(file + '.pid'), false);
  for (const child of [pid, workerPid]) assert.throws(() => process.kill(child, 0), { code: 'ESRCH' });
});
}

test('macOS Dock/Cmd+Q waits for cleanup and preserves the application delegate', {
  skip: process.platform !== 'darwin', timeout: 30000,
}, t => {
  const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { execFileSync } = require('node:child_process');
  const directory = mkdtempSync(join(tmpdir(), 'cafe-dock-quit-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'test.m');
  const executable = join(directory, 'test');
  writeFileSync(fixture, String.raw`#import <AppKit/AppKit.h>
#include <stdbool.h>
#include <assert.h>
extern bool cybercafe_install_quit_handler(void);
static bool ready = false;
static int requests = 0;
bool cybercafe_exit_ready(void) { return ready; }
void cybercafe_request_exit(void) { requests++; }
@interface PreviewDelegate : NSObject <NSApplicationDelegate>
@end
@implementation PreviewDelegate
- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)visible { return YES; }
@end
int main(void) {
    @autoreleasepool {
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyProhibited];
        PreviewDelegate *delegate = [PreviewDelegate new];
        app.delegate = delegate;
        assert(cybercafe_install_quit_handler());
        id<NSApplicationDelegate> handler = app.delegate;
        assert([handler applicationShouldTerminate:app] == NSTerminateCancel);
        assert(requests == 1);
        assert([handler applicationShouldHandleReopen:app hasVisibleWindows:YES]);
        ready = true;
        assert([handler applicationShouldTerminate:app] == NSTerminateNow);
        assert(requests == 1);
        assert(app.delegate == delegate);
        puts("Dock/Cmd+Q hook: cleanup before exit; original delegate preserved");
    }
    return 0;
}
`);
  execFileSync('xcrun', ['--sdk', 'macosx', 'clang', '-fobjc-arc', '-mmacosx-version-min=11.0',
    '-framework', 'AppKit', require('node:path').resolve(__dirname, '../../desktop/src/lifecycle/macos_quit.m'),
    fixture, '-o', executable], { timeout: 20000, stdio: 'pipe' });
  assert.match(execFileSync(executable, { encoding: 'utf8', timeout: 5000 }), /cleanup before exit/);
});
