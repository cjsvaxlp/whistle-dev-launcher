const test = require('node:test');
const assert = require('node:assert/strict');
const { browserStatus, recordBrowserReport } = require('../features/proxy/browser-status.cjs');
const now = Date.now();
const local = { port: 5173, pid: '456', since: new Date(now - 5000).toISOString() };
const state = { proxyEnabled: true, workspaceId: 'workspace-a', updatedAt: new Date(now).toISOString(), projects: { demo: local } };
const query = () => new URLSearchParams({ project: 'demo', proof: 'demo-5173-456', since: local.since, workspace: state.workspaceId });
const referer = 'https://cloudgametest2.migufun.com:18443/cybercafe-demo/';

test('local readiness alone is not browser confirmation; reports expire and cannot carry over to a new instance', () => {
  assert.equal(browserStatus(state, 'demo', now).confirmed, false);
  assert.equal(recordBrowserReport(state, query(), referer, now), true);
  assert.equal(browserStatus(state, 'demo', now + 1000).confirmed, true);
  assert.equal(browserStatus(state, 'demo', now + 21000).confirmed, false);
  assert.equal(browserStatus({ ...state, workspaceId: 'different' }, 'demo', now).confirmed, false);
  assert.equal(browserStatus({ ...state, proxyEnabled: false }, 'demo', now).confirmed, false);
  assert.equal(browserStatus({ ...state, projects: { demo: { ...local, pid: '789' } } }, 'demo', now).confirmed, false);
  assert.equal(browserStatus({ ...state, projects: { demo: { ...local, since: 'new-start' } } }, 'demo', now).confirmed, false);
});

test('reports must match the test-page origin, project, local marker and fresh state', () => {
  assert.equal(recordBrowserReport(state, query(), 'https://example.com/cybercafe-demo/', now), false);
  assert.equal(recordBrowserReport(state, query(), referer.replace('demo', 'other'), now), false);
  assert.equal(recordBrowserReport(state, query(), undefined, now), false);
  const wrong = query(); wrong.set('proof', 'demo-5173-999');
  assert.equal(recordBrowserReport(state, wrong, referer, now), false);
  assert.equal(recordBrowserReport(state, query(), referer, now + 31000), false);
  assert.equal(recordBrowserReport({ ...state, proxyEnabled: false }, query(), referer, now), false);
});

test('generated rules expose local markers and the same-origin report route', async () => {
  const { buildRule } = await import('../features/proxy/sync.mjs');
  const rules = buildRule(['demo', 'compat'], { demo: { port: 5173, pid: '456', engine: 'vite' } }, { compat: { port: 5174, pid: '789' } });
  assert.match(rules, /__cafe\/confirm cafe-projects:\/\/browser-report/);
  assert.doesNotMatch(rules, /__cafe\/confirm http:\/\/127\.0\.0\.1:8899/);
  assert.match(rules, /resHeaders:\/\/x-cafe-local=demo-5173-456/);
  assert.match(rules, /resHeaders:\/\/x-cafe-local=compat-5174-789/);
  assert.match(rules, /cafe-badge-html-demo[\s\S]*data-cafe-page-proof="demo-5173-456"/);
  assert.match(rules, /cafe-badge-html-compat[\s\S]*data-cafe-page-proof="compat-5174-789"/);
});

test('badge injection and assets do not depend on native file paths', async () => {
  const { buildRule } = await import('../features/proxy/sync.mjs');
  const rules = buildRule(['cms'], {});
  assert.match(rules, /htmlAppend:\/\/\{cafe-badge-html\}/);
  assert.match(rules, /``` cafe-badge-html\n<script src="\/__cafe\/badge.js" data-cafe-page-proof="" defer>/);
  assert.match(rules, /__cafe\/badge.js cafe-projects:\/\/badge-js/);
  assert.match(rules, /__cafe\/badge.css cafe-projects:\/\/badge-css/);
});

test('badge refresh and confirmation expiry share timing and renew without extending stale proof', () => {
  const { refreshInterval, confirmationMaxAge } = require('../features/badge/timing.js');
  assert.equal(refreshInterval, 5000);
  assert.equal(confirmationMaxAge, refreshInterval * 4);
  const start = Date.now();
  const state = { workspaceId: 'timing-test', updatedAt: new Date(start).toISOString(), proxyEnabled: true,
    projects: { timing: { port: 5173, pid: '42', since: 'same-instance' } } };
  const query = new URLSearchParams({ project: 'timing', workspace: state.workspaceId, since: 'same-instance', proof: 'timing-5173-42' });
  const referer = 'https://cloudgametest2.migufun.com:18443/cybercafe-timing/';
  assert.equal(recordBrowserReport(state, query, referer, start), true);
  assert.equal(browserStatus(state, 'timing', start + confirmationMaxAge).confirmed, true);
  assert.equal(browserStatus(state, 'timing', start + confirmationMaxAge + 1).confirmed, false);
  const renewed = start + refreshInterval * 3;
  assert.equal(recordBrowserReport(state, query, referer, renewed), true);
  assert.equal(browserStatus(state, 'timing', start + confirmationMaxAge + 1).confirmed, true);
  assert.equal(browserStatus(state, 'timing', renewed + confirmationMaxAge + 1).confirmed, false);
});

test('Windows CLI matching handles quoted Unicode paths and extended-length prefixes without matching other files', async () => {
  const { windowsCommandMatches } = await import('../features/proxy/sync.mjs');
  const cli = 'D:\\项目 空格\\node_modules\\vite\\bin\\vite.js';
  assert.equal(windowsCommandMatches('"D:\\NVM\\node.exe" "' + cli + '" --host 127.0.0.1', cli), true);
  assert.equal(windowsCommandMatches('node "\\\\?\\' + cli + '"', cli), true);
  assert.equal(windowsCommandMatches('node "' + cli + '.backup"', cli), false);
  assert.equal(windowsCommandMatches('node D:/another/node_modules/vite/bin/vite.js', cli), false);
});

test('Windows listener scan discovers a real local Node server', { skip: process.platform !== 'win32', timeout: 40000 }, async t => {
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  const server = createServer((request, response) => response.end('test'));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { windowsListeners } = await import('../features/proxy/sync.mjs');
  const rows = await windowsListeners();
  const row = rows.find(item => Number(item.pid) === process.pid && Number(item.port) === server.address().port);
  assert.ok(row, 'The process and bound port must be present in the Windows scan');
  assert.equal(typeof row.commandLine, 'string');
});
