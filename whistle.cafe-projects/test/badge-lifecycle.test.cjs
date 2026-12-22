const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const timing = require('../features/badge/timing.js');

function fixture(proof) {
  const events = {}, docEvents = {}, fields = new Map(), sockets = [], timers = new Map();
  let sequence = 0;
  const node = () => ({ setAttribute() {}, getAttribute: () => proof, attachShadow: () => node(),
    append() {}, addEventListener() {}, querySelector(selector) {
      if (!fields.has(selector)) fields.set(selector, node());
      return fields.get(selector);
    }, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {} } });
  const document = { hidden: false, querySelector: () => node(), createElement: node, documentElement: node(),
    addEventListener: (name, fn) => { docEvents[name] = fn; } };
  class WebSocket {
    constructor(url) { this.url = url; this.events = {}; sockets.push(this); }
    addEventListener(name, fn) { this.events[name] = fn; }
    close() { this.closed = true; this.events.close?.(); }
    message(value) { this.events.message({ data: JSON.stringify(value) }); }
  }
  const business = require('../../business/config.json');
  const window = { __cafeBusiness: business, __cafeBadgeTiming: timing, WebSocket,
    location: new URL('/cybercafe-demo/', business.origin),
    addEventListener: (name, fn) => { events[name] = fn; },
    setTimeout: (fn, delay) => { timers.set(++sequence, { fn, delay }); return sequence; },
    clearTimeout: id => timers.delete(id) };
  window.top = window.self = window;
  vm.runInNewContext(fs.readFileSync(require.resolve('../features/badge/badge.js'), 'utf8'), {
    window, document, Date, URL, fetch() { assert.fail('badge must use WebSocket only'); },
  });
  return { events, docEvents, document, sockets, timers, fields };
}

test('badge reconnects after cached navigation without duplicate sockets', () => {
  const { events, docEvents, document, sockets, timers } = fixture('');
  assert.equal(sockets.length, 1);
  for (let i = 0; i < 3; i++) {
    events.pagehide();
    assert.equal(sockets.at(-1).closed, true);
    assert.equal(timers.size, 0);
    events.pageshow();
    events.pageshow();
    assert.equal(sockets.length, i + 2);
    assert.equal(timers.size, 1);
  }
  document.hidden = true;
  docEvents.visibilitychange();
  assert.equal(timers.size, 0);
  document.hidden = false;
  docEvents.visibilitychange();
  assert.equal(sockets.length, 5);
  sockets.at(-1).close();
  const retry = [...timers.values()][0];
  assert.equal(retry.delay, timing.refreshInterval);
  retry.fn();
  assert.equal(sockets.length, 6);
});

for (const proof of ['', 'demo-5173-456', 'demo-5173-old']) {
  test(`WebSocket confirmation respects the document proof: ${proof || 'remote'}`, () => {
    const { fields, sockets } = fixture(proof);
    const state = { workspaceId: 'a', updatedAt: new Date().toISOString(), proxyEnabled: true,
      projects: { demo: { port: 5173, pid: '456', since: new Date().toISOString() } } };
    sockets[0].message({ state, confirmed: true });
    const label = fields.get('.pill-label');
    if (!proof) assert.equal(label.textContent, '测试部署');
    else if (proof === 'demo-5173-456') assert.match(label.textContent, /^本地/);
    else assert.doesNotMatch(label.textContent, /^本地/);
    sockets[0].close();
    assert.doesNotMatch(label.textContent, /^本地/);
  });
}
