const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../shared/theme/theme.js'), 'utf8');
for (const readyState of ['loading', 'complete']) for (const dark of [true, false]) {
 test(`主题切换 ${readyState} 系统深色=${dark}：延迟绑定、重复加载及有效切换`, () => {
  const callbacks = {}, button = { dataset: {}, setAttribute() {}, addEventListener(name, callback) { (callbacks[name] ||= []).push(callback); } };
  const events = {}, system = { matches: dark, addEventListener(name, callback) { events.system = callback; } };
  const document = { readyState, documentElement: { dataset: {} }, querySelector: () => button, addEventListener(name, callback) { events[name] = callback; } };
  let saved = null;
  const window = { addEventListener(name, callback) { events[name] = callback; } };
  const context = vm.createContext({ document, window, matchMedia: () => system, localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value; } } });
  vm.runInContext(source, context);
  vm.runInContext(source, context);
  if (readyState === 'loading') events.DOMContentLoaded();
  assert.equal(callbacks.click.length, 1, 'classic script 和 module 回退不会重复绑定');
  assert.equal(button.dataset.mode, 'system');
  callbacks.click[0]();
  assert.equal(document.documentElement.dataset.theme, dark ? 'light' : 'dark', '跟随系统时首次点击切换到相反外观');
  callbacks.click[0](); callbacks.click[0]();
  assert.equal(button.dataset.mode, 'system');
  system.matches = !dark; events.system();
  assert.equal(document.documentElement.dataset.theme, dark ? 'light' : 'dark');
 });
}
