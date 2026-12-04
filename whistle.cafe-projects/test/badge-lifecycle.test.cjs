const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const timing = require('../features/badge/timing.js');

for (const platform of ['windows', 'macos']) {
  test(`${platform}: badge resumes after repeated cached navigation without duplicate polling`, async () => {
    const events = {}, docEvents = {}, timers = new Map();
    let reads = 0, sequence = 0, finish;
    const node = () => ({ setAttribute() {}, attachShadow: () => node(), append() {},
      addEventListener() {}, querySelector: () => node(), querySelectorAll: () => [],
      classList: { add() {}, remove() {}, toggle() {} } });
    const document = { hidden: false, querySelector: () => null, createElement: node, documentElement: node(),
      addEventListener: (name, fn) => { docEvents[name] = fn; } };
    const window = { __cafeBusiness: require('../../business/config.json'), __cafeBadgeTiming: timing, cafeDesktopPlatform: platform,
      location: { pathname: '/cybercafe-demo/' },
      addEventListener: (name, fn) => { events[name] = fn; },
      setInterval: (fn, delay) => { assert.equal(delay, timing.refreshInterval); timers.set(++sequence, fn); return sequence; },
      clearInterval: id => timers.delete(id) };
    window.top = window.self = window;
    vm.runInNewContext(fs.readFileSync(require.resolve('../features/badge/badge.js'), 'utf8'), {
      window, document, localStorage: { getItem() {}, setItem() {} }, Date, AbortSignal, URL,
      fetch: () => { reads++; return new Promise(resolve => { finish = () => resolve({ ok: true, json: async () => ({}) }); }); },
    });
    const settle = async () => { finish(); for (let i = 0; i < 5; i++) await Promise.resolve(); };
    assert.equal(timers.size, 1);
    await settle();
    for (let i = 0; i < 3; i++) {
      events.pagehide({ persisted: true });
      assert.equal(timers.size, 0);
      events.pageshow({ persisted: true });
      events.pageshow({ persisted: true });
      assert.equal(timers.size, 1);
      assert.equal(reads, i + 2);
      await settle();
    }
    document.hidden = true; docEvents.visibilitychange();
    assert.equal(timers.size, 0);
    events.pageshow({ persisted: true });
    assert.equal(timers.size, 0);
    document.hidden = false; docEvents.visibilitychange();
    assert.equal(timers.size, 1);
    await settle();
    events.pagehide({ persisted: true });
    assert.equal(timers.size, 0);
  });
}

for (const pageProof of ['', 'demo-5173-456', 'demo-5173-old']) {
  test(`徽标依据当前文档来源而非后续探测请求：${pageProof || '远端页面'}`, async () => {
    const fields = new Map(), requests = [];
    let poll;
    const node = () => ({ setAttribute() {}, getAttribute: () => pageProof, attachShadow: () => node(), append() {},
      addEventListener() {}, querySelector: selector => {
        if (!fields.has(selector)) fields.set(selector, node());
        return fields.get(selector);
      }, querySelectorAll: () => [], classList: { add() {}, remove() {}, toggle() {} } });
    const document = { hidden: false, querySelector: () => node(), createElement: node, documentElement: node(), addEventListener() {} };
    const state = { workspaceId: 'a', updatedAt: new Date().toISOString(), proxyEnabled: true, projects: {} };
    const window = { __cafeBusiness: require('../../business/config.json'), __cafeBadgeTiming: timing,
      location: { pathname: '/cybercafe-demo/' }, addEventListener() {},
      setInterval: callback => { poll = callback; return 1; }, clearInterval() {} };
    window.top = window.self = window;
    vm.runInNewContext(fs.readFileSync(require.resolve('../features/badge/badge.js'), 'utf8'), {
      window, document, Date, AbortSignal, URL, URLSearchParams,
      fetch: async (url, options) => {
        requests.push(url);
        assert.notEqual(options.method, 'HEAD', '不能用新的 HEAD 请求冒充当前文档来源');
        return { ok: true, json: async () => state };
      },
    });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    state.projects.demo = { port: 5173, pid: '456', since: new Date().toISOString() };
    await poll();
    const label = fields.get('.pill-label').textContent;
    if (!pageProof) assert.equal(label, '测试部署', '本地服务后来启动不能把原远端页面误标为本地');
    else if (pageProof === 'demo-5173-456') assert.match(label, /^本地/);
    else assert.doesNotMatch(label, /^本地/, '旧实例文档不能确认新服务实例');
    assert.equal(requests.some(url => url.startsWith('/__cafe/confirm?')), pageProof === 'demo-5173-456');
  });
}
