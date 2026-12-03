const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

for (const scenario of ['ready', 'workspace', 'disabled', 'sync', 'unreachable', 'missing', 'unselected', 'foreign', 'global-off', 'not-enabled', 'unsupported', 'malformed']) {
  test(`recovery readiness gate: ${scenario}`, async () => {
    const ruleName = 'Cafe';
    const calls = [];
    const ready = vm.createContext({ module: { exports: {} }, AbortSignal,
      fetch: async () => {
        calls.push('status');
        return { ok: scenario !== 'unsupported', status: 404, json: async () => scenario === 'malformed' ? {} : {
          disabled: scenario === 'global-off', list: [{ name: ruleName, selected: scenario !== 'not-enabled' }],
        } };
      },
      require(name) {
        if (name.endsWith('/config.cjs')) return { origin: 'http://localhost', ruleName, readWorkspace: () => scenario === 'workspace' ? '' : '/workspace' };
        if (name.endsWith('/workspace/store.cjs')) return { isLocalProxyEnabled: () => scenario !== 'disabled' };
        if (name.endsWith('/projects/server.cjs')) return {
          runSync: async () => { calls.push('sync'); return scenario !== 'sync'; }, snapshot: () => ({ syncError: 'HTTP 404' }),
        };
        if (name.endsWith('/whistle-api.cjs')) return { readWhistleRule: async () => {
          calls.push('read-rule');
          if (scenario === 'unreachable') throw new Error('Whistle unreachable');
          if (scenario === 'missing') return null;
          return { selected: scenario !== 'unselected', value: scenario === 'foreign' ? 'user rules' : '# cafe-tools managed: cafe-auto-proxy\ntest' };
        } };
        throw new Error(name);
      },
    });
    vm.runInContext(readFileSync(require.resolve('../features/system-proxy/readiness.cjs'), 'utf8'), ready);
    let applied = 0;
    const server = vm.createContext({ module: { exports: {} }, require(name) {
      if (name.startsWith('node:')) return require(name);
      if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (res, status, data) => Object.assign(res, { status, data }) };
      if (name.endsWith('/readiness.cjs')) return ready.module.exports;
      if (name.endsWith('/mode.cjs')) return { setMode: (_req, res, mode) => { applied++; assert.equal(mode, 'system'); Object.assign(res, { status: 200 }); } };
      return {};
    } });
    vm.runInContext(readFileSync(require.resolve('../features/doctor/server.cjs'), 'utf8'), server);
    const response = {};
    await server.module.exports.fix({}, response, 'system-proxy');
    assert.equal(response.status, scenario === 'ready' ? 200 : 503);
    assert.equal(applied, scenario === 'ready' ? 1 : 0);
    if (scenario !== 'ready') assert.match(response.data.message, /暂未恢复系统代理/);
    if (['workspace', 'disabled'].includes(scenario)) assert.deepEqual(calls, []);
    if (scenario === 'ready') assert.deepEqual(calls, ['sync', 'read-rule', 'status']);
  });
}
