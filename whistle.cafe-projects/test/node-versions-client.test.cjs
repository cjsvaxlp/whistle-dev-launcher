const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

test('Node 管理按需扫描，保留已保存选择，轮询不重复扫描，取消安装不执行', async () => {
  const elements = new Map(), events = {}, reads = [], writes = [];
  function element() { return { textContent: '', value: '', disabled: false, open: false, listeners: {},
    addEventListener(name, fn) { this.listeners[name] = fn; },
    replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); },
    querySelectorAll() { return []; } }; }
  const document = { querySelector(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    addEventListener(name, fn) { events[name] = fn; } };
  const context = vm.createContext({ document, queueMicrotask, URLSearchParams, AbortSignal,
    Option: function(text, value) { this.textContent = text; this.value = value; },
    showInfo() {}, showError(message) { assert.fail(message); }, confirmAction: async () => false,
    fetch: async path => { reads.push(path); return { ok: true, json: async () => ({ installed: true, requirements: [],
      selected: 'v20.0.0', versions: [{ version: 'v20.0.0', node: '/nvm/node', compatible: true }] }) }; },
    post: async (path, body) => { writes.push({ path, body }); return { ok: true, json: async () => ({ message: 'saved' }) }; },
  });
  const source = readFileSync(require.resolve('../features/node-versions/client.mjs'), 'utf8')
    .replace(/\r\n?/g, '\n').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(source + '\nbindNodeVersions();', context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const title = document.querySelector('#title'); title.textContent = 'cybercafe-demo';
  const update = () => events['cafe-projects-updated']({ detail: { workspace: '/clone', projects: [{ name: 'demo' }] } });
  update(); await tick();
  assert.equal(reads.length, 0);
  assert.equal(document.querySelector('#node-version-save').disabled, true);
  const panel = document.querySelector('#node-versions'); panel.open = true;
  panel.listeners.toggle(); await tick();
  assert.equal(reads.length, 1);
  assert.equal(document.querySelector('#node-version-select').value, 'v20.0.0');
  const save = document.querySelector('#node-version-save');
  const select = document.querySelector('#node-version-select');
  assert.equal(save.hidden, true);
  select.value = ''; select.listeners.change();
  assert.equal(save.hidden, false);
  select.value = 'v20.0.0'; select.listeners.change();
  assert.equal(save.hidden, true);
  const method = document.querySelector('#node-install-method');
  assert.equal(document.querySelector('#node-version-input').hidden, true);
  method.value = 'exact'; method.listeners.change();
  assert.equal(document.querySelector('#node-version-input').hidden, false);
  assert.equal(document.querySelector('#node-version-match').hidden, true);
  assert.equal(document.querySelector('#node-version-install').disabled, true);
  document.querySelector('#node-version-input').value = '22.14.0';
  document.querySelector('#node-version-input').listeners.input();
  assert.equal(document.querySelector('#node-version-install').disabled, false);
  method.value = 'matched'; method.listeners.change();
  assert.equal(document.querySelector('#node-version-input').hidden, true);
  assert.equal(document.querySelector('#node-version-install').hidden, true);

  update(); update(); await tick();
  assert.equal(reads.length, 1);
  await document.querySelector('#node-version-save').listeners.click();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.get('version'), 'v20.0.0');
  assert.ok(writes[0].path.includes('workspace=%2Fclone'));
  await document.querySelector('#node-manager-install').listeners.click();
  assert.equal(writes.length, 1);
});
