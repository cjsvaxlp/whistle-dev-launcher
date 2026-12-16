const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

test('IPv6 loopback detection retains its address without changing IPv4 or accepting remote addresses', async () => {
  const { parseListeners, buildRule } = await import('../features/proxy/sync.mjs');
  assert.deepEqual(parseListeners('p123\nn[::1]:5173\nn127.0.0.1:5174\nn192.168.1.2:5175\n'), [
    { pid: '123', port: 5173, host: '[::1]' }, { pid: '123', port: 5174 },
  ]);
  const rules = buildRule(['store', 'cms', 'demo', 'legacy'], {
    store: { port: 5173, engine: 'vite', host: '[::1]' },
    cms: { port: 8080, engine: 'webpack', host: '[::1]' },
    demo: { port: 5174, engine: 'vite' },
  }, { legacy: { port: 5175, host: '[::1]' } });
  assert.ok(rules.includes('http://[::1]:5173/cybercafe-store/'));
  assert.ok(rules.includes('ws://[::1]:5173/cybercafe-store/'));
  assert.ok(rules.includes('http://127.0.0.1:5174/cybercafe-demo/'));
  assert.ok(rules.includes('http://[::1]:5175/'));
});

test('reported Vite and webpack proxy paths preserve URL and identify the project', t => {
  const { apiRules } = require('../features/proxy/dev-api-rules.cjs');
  const { reportPath, webpackPaths } = require('../features/proxy/dev-server.cjs');
  const state = mkdtempSync(join(tmpdir(), 'cafe-dev-proxy-'));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  mkdirSync(join(state, 'cache'));
  const instances = {
    store: { pid: '123', port: 5173, engine: 'vite' },
    cms: { pid: '345', port: 8080, engine: 'webpack', host: '[::1]' },
  };
  writeFileSync(reportPath(state, 123, 5173), JSON.stringify({ engine: 'vite', paths: ['^/store-api(?:/|$)'] }));
  writeFileSync(reportPath(state, 345, 8080), JSON.stringify({
    engine: 'webpack', paths: webpackPaths([{ context: ['/cmsapi'], target: 'http://localhost' }]),
  }));
  const rules = apiRules('test.example:18443', state, instances);
  for (const [project, path, origin] of [
    ['store', '/store-api/orders?page=1', 'http://127.0.0.1:5173'],
    ['cms', '/cmsapi/orders?page=1', 'http://[::1]:8080'],
  ]) {
    const line = rules.find(rule => rule.endsWith(`${project}-${instances[project].engine}`));
    const [expression, target] = line.split(' ');
    const matcher = new RegExp(expression.slice(1, -1));
    for (const protocol of ['http', 'https']) {
      assert.equal(`${protocol}://test.example:18443${path}`.replace(matcher, target), origin + path);
    }
    assert.equal(matcher.test('https://other.example:18443' + path), false);
  }
  assert.deepEqual(apiRules('test.example:18443', state, { store: { ...instances.store, pid: 999 } }), []);
  writeFileSync(reportPath(state, 123, 5173), JSON.stringify({ engine: 'vite', paths: ['/cmsapi'] }));
  const shared = apiRules('test.example:18443', state, instances);
  assert.match(shared.find(rule => rule.includes('x-cafe-api-proxy=store-vite')), /includeFilter:\/\/reqH\.referer:.*cybercafe-store/);
  assert.match(shared.find(rule => rule.includes('x-cafe-api-proxy=cms-webpack')), /includeFilter:\/\/reqH\.referer:.*cybercafe-cms/);
});

for (const mode of ['prefix', 'compat']) {
  test(`externally started IPv6-only Vite-like server is detected (${mode})`, {
    skip: process.platform === 'win32' || Boolean(spawnSync('lsof', ['-v']).error), timeout: 15000,
  }, async t => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), 'cafe-ipv6-')));
    const project = join(directory, 'cybercafe-store');
    mkdirSync(project);
    writeFileSync(join(project, 'vite.config.js'), '');
    const child = spawn(process.execPath, ['-e', `
      const http = require('node:http');
      const html = '<script src="${mode === 'prefix' ? '/cybercafe-store' : ''}/@vite/client"></script>';
      const server = http.createServer((_req,res) => res.end(html));
      server.listen({host:'::1',port:0,ipv6Only:true},()=>console.log(server.address().port));
    `], { cwd: project });
    t.after(async () => {
      const exited = once(child, 'exit'); child.kill(); await exited;
      rmSync(directory, { recursive: true, force: true });
    });
    const port = Number(String((await once(child.stdout, 'data'))[0]).trim());
    const { detectLocals } = await import('../features/proxy/sync.mjs');
    const result = await detectLocals(['store'], directory);
    const detected = (mode === 'prefix' ? result.locals : result.compat).store;
    assert.equal(detected.port, port);
    assert.equal(detected.host, '[::1]');
    assert.equal(Number(detected.pid), child.pid);
  });
}
