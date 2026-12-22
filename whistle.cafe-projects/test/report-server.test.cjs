const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once, EventEmitter } = require('node:events');
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

test('plugin protocol responds without redirect and shares confirmation with panel', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'cafe-report-server-'));
  const workspace = join(directory, 'repositories');
  mkdirSync(join(workspace, 'cybercafe-demo'), { recursive: true });
  writeFileSync(join(workspace, 'cybercafe-demo/package.json'), '{"name":"demo","scripts":{}}');
  const previous = process.env.CAFE_STATE_DIR;
  process.env.CAFE_STATE_DIR = directory;
  writeFileSync(join(directory, 'workspace'), workspace);
  const since = new Date().toISOString();
  const workspaceId = createHash('sha256').update(workspace).digest('hex');
  writeFileSync(join(directory, 'state.json'), JSON.stringify({ workspaceId, updatedAt: since, proxyEnabled: true,
    projects: { demo: { port: 5173, pid: '456', engine: 'vite', since } } }));
  const plugin = require('../index.cjs');
  assert.equal(typeof plugin.server, 'function');
  const server = createServer(request => {
    request.originalReq = { url: 'https://cloudgametest2.migufun.com:18443' + request.url };
  });
  let pushed;
  plugin.server(server, { wsParser: {
    getSender() {
      const sender = new EventEmitter();
      sender.send = message => { pushed = JSON.parse(message); };
      return sender;
    },
    getReceiver: () => ({}),
  } });
  const panel = createServer();
  plugin.uiServer(panel);
  t.after(() => {
    server.close(); panel.close();
    if (previous === undefined) delete process.env.CAFE_STATE_DIR; else process.env.CAFE_STATE_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1'); panel.listen(0, '127.0.0.1');
  await Promise.all([once(server, 'listening'), once(panel, 'listening')]);
  const origin = 'http://127.0.0.1:' + server.address().port;
  const businessResponse = await fetch(origin + '/__cafe/login-targets.js');
  assert.equal(businessResponse.status, 200);
  const scope = { window: {}, Object };
  require('node:vm').runInNewContext(await businessResponse.text(), scope);
  const business = require('../../business/config.cjs');
  assert.equal(scope.window.__cafeBusiness.origin, business.config.origin);
  assert.deepEqual(JSON.parse(JSON.stringify(scope.window.__cafeLoginTargets)), business.loginTargets);
  const html = await (await fetch('http://127.0.0.1:' + panel.address().port + '/')).text();
  const embedded = /<script id="cafe-business-config" type="application\/json">([^]*?)<\/script>/.exec(html);
  assert.ok(embedded, '面板必须包含同一份业务配置');
  assert.deepEqual(JSON.parse(embedded[1]), business.config);
  for (const [asset, type] of [['badge.js', 'text/javascript'], ['badge.css', 'text/css']]) {
    const resource = await fetch(origin + '/__cafe/' + asset);
    assert.equal(resource.status, 200);
    assert.ok(resource.headers.get('content-type').startsWith(type));
    const body = await resource.text();
    assert.ok(body.length > 100);
    if (asset === 'badge.js') {
      assert.match(body, /window\.__cafeBadgeStyles = /);
      new (require('node:vm').Script)(body);
    }
  }
  const query = new URLSearchParams({ project: 'demo', proof: 'demo-5173-456', page: '/cybercafe-demo/' });
  const upgrade = source => {
    const socket = new EventEmitter();
    socket.write = socket.end = value => { socket.response = value; };
    server.emit('upgrade', { url: '/__cafe/status?' + query, headers: {
      origin: source, 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-version': '13',
    } }, socket);
    socket.emit('close');
    return socket.response;
  };
  assert.match(upgrade(business.config.origin), /^HTTP\/1.1 101/);
  assert.equal(pushed.confirmed, true);
  assert.equal(pushed.state.workspaceId, workspaceId);
  assert.match(upgrade('https://unrelated.example'), /^HTTP\/1.1 403/);
  // A damaged/unwritable logs location must not turn a readable checkout into
  // a failed project-list request (including Windows ENOTDIR/EACCES failures).
  writeFileSync(join(directory, 'logs'), 'blocked log directory');
  const listResponse = await fetch('http://127.0.0.1:' + panel.address().port + '/api/projects');
  assert.equal(listResponse.status, 200);
  const state = await listResponse.json();
  assert.match(state.projects[0].logError, /无法读取项目日志/);
  assert.equal(state.projects[0].log, false);
  rmSync(join(directory, 'logs'));
  const recovered = await (await fetch('http://127.0.0.1:' + panel.address().port + '/api/projects')).json();
  assert.equal(recovered.projects[0].logError, '');
  assert.equal(state.projects.find(project => project.name === 'demo').browser.confirmed, true);
  for (const path of ['/__cafe/confirm', '/__cafe/state.json']) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  const unknown = await fetch(origin + '/other');
  assert.equal(unknown.status, 404);
});
