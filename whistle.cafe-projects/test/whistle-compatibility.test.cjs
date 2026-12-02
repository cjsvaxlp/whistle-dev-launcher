const test = require('node:test');
const assert = require('node:assert/strict');
const { inspectCompatibility, writeManagedRule } = require('../features/whistle/compatibility.cjs');
const name = 'Cafe';
const value = '# cafe-tools managed: cafe-auto-proxy\nexample.test host://127.0.0.1:1234';
function fixture(scenario = 'modern') {
  const rules = new Map([['migu', { value: 'www.migufun.com log://migu', selected: true }]]);
  if (scenario === 'collision') rules.set(name, { value: 'user-created rule', selected: true });
  const requests = [];
  const status = { list: [], multiSelect: scenario !== 'single', disabled: scenario === 'disabled' };
  const fetcher = async (url, options = {}) => {
    const route = new URL(url).pathname;
    requests.push({ route, method: options.method || 'GET', body: options.body && Object.fromEntries(options.body) });
    const response = (code, data) => ({ status: code, ok: code === 200, json: async () => data });
    if (route.endsWith('/status')) return response(200, { ...status, list: [...rules].map(([name, rule]) => ({ name, selected: rule.selected })) });
    if (route.endsWith('/api/token')) return scenario === 'no-plugin' ? response(404, {}) : response(200, { token: 'a'.repeat(64) });
    if (route.endsWith('/value')) return scenario === 'fallback' ? response(404, {}) : response(200, { value: rules.get(new URL(url).searchParams.get('name')) || null });
    if (route.endsWith('/list')) return response(200, { ec: 0, list: [...rules].map(([name, rule]) => ({ name, data: rule.value, selected: rule.selected })) });
    const body = Object.fromEntries(options.body);
    assert.equal(body.name, name, 'never write user rules');
    if (route.endsWith('/select') || route.endsWith('/unselect')) {
      if (['fallback', 'no-write', 'no-enable'].includes(scenario)) return response(404, {});
      rules.set(name, { value: body.value, selected: route.endsWith('/select') });
    } else if (route.endsWith('/add')) {
      if (scenario === 'no-write') return response(404, {});
      rules.set(name, { value: body.value, selected: false });
    } else if (route.endsWith('/select2')) {
      if (scenario === 'no-enable') return response(404, {});
      rules.get(name).selected = true;
    } else return response(404, {});
    return response(200, { ec: 0 });
  };
  return { rules, requests, status, fetcher };
}
for (const scenario of ['modern', 'fallback']) test(`capabilities validate actual managed write and enable: ${scenario}`, async () => {
  const state = fixture(scenario), origin = `http://${scenario}.test`;
  const before = { ...state.rules.get('migu') };
  const initial = await inspectCompatibility(origin, name, state.fetcher);
  assert.equal(initial.writeVerified, false);
  await writeManagedRule(origin, name, value, true, initial.status, state.fetcher);
  const after = await inspectCompatibility(origin, name, state.fetcher);
  assert.equal(after.writeVerified, true);
  assert.equal(after.rule.selected, true);
  assert.equal(after.rule.value, value);
  assert.deepEqual(state.rules.get('migu'), before);
});
for (const scenario of ['single', 'disabled', 'collision', 'no-write', 'no-enable']) test(`missing capability or rule conflict blocks without altering user rules: ${scenario}`, async () => {
  const state = fixture(scenario), origin = `http://${scenario}.test`;
  const before = { ...state.rules.get('migu') };
  const initial = await inspectCompatibility(origin, name, state.fetcher);
  await assert.rejects(writeManagedRule(origin, name, value, true, initial.status, state.fetcher));
  assert.deepEqual(state.rules.get('migu'), before);
  if (['single', 'disabled', 'collision'].includes(scenario)) assert.equal(state.requests.some(req => req.method === 'POST'), false);
  if (scenario === 'collision') assert.equal(state.rules.get(name).value, 'user-created rule');
  const after = await inspectCompatibility(origin, name, state.fetcher);
  assert.equal(after.writeVerified, false);
  assert.ok(after.writeError);
});
test('startup plugin failure reports the missing capability without changing any rules', async () => {
  const state = fixture('no-plugin');
  await assert.rejects(inspectCompatibility('http://plugin.test', name, state.fetcher), /本工具插件/);
  assert.equal(state.requests.some(req => req.method === 'POST'), false);
});
