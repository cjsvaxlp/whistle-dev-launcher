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
    const document = { hidden: false, createElement: node, documentElement: node(),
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
