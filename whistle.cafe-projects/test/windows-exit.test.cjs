const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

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
      stoppingServices: false, changingWorkspace: false, isWindows: platform === 'win32',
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
      process: { kill(pid, signal) {
        assert.equal(pid, -123);
        if (fail) throw new Error('stop failed');
        if (!alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
        if (signal === 'SIGKILL') { forced = true; alive = false; }
      } },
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
