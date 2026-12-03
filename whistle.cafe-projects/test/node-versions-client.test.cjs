const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

test('Node 管理选择项目读取一次，保留已保存选择，轮询不重复扫描，取消安装不执行', async () => {
  const elements = new Map(), events = {}, reads = [], writes = [];
  let effectiveVersion = 'v20.0.0', selectedVersion = 'v20.0.0', taskRunning = false;
  function element() { return { textContent: '', value: '', disabled: false, open: false, listeners: {}, dataset: {},
    setAttribute(name, value) { this[name] = value; },
    querySelector() { return document.querySelector('#summary'); },
    showModal() { this.open = true; }, close() { this.open = false; },
    get options() { return this.children || []; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); },
    querySelectorAll() { return []; } }; }
  const document = { querySelector(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    createElement() { return element(); },
    addEventListener(name, fn) { events[name] = fn; }, dispatchEvent() {} };
  const context = vm.createContext({ document, queueMicrotask, URLSearchParams, AbortSignal, setTimeout,
    isExpectedDisconnect: () => false, isExpectedConnectionError: () => false,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    Option: function(text, value) { this.textContent = text; this.value = value; },
    showInfo() {}, showError(message) { assert.fail(message); }, confirmAction: async () => false,
    fetch: async path => { reads.push(path); return { ok: true, json: async () => ({ installed: true, requirements: [], effectiveVersion, projectBusy: taskRunning,
      selected: selectedVersion, versions: [{ version: 'v20.0.0', node: '/nvm/node', compatible: true }] }) }; },
    post: async (path, body, options) => { writes.push({ path, body, options }); return { ok: true, json: async () => ({ message: 'saved' }) }; },
  });
  const source = readFileSync(require.resolve('../features/node-versions/client.mjs'), 'utf8')
    .replace(/\r\n?/g, '\n').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(source + '\nbindNodeVersions();', context);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const title = document.querySelector('#title'); title.textContent = 'cybercafe-demo';
  const update = () => events['cafe-projects-updated']({ detail: { workspace: '/clone', projects: [{ name: 'demo', installing: taskRunning }] } });
  update(); await tick();
  assert.equal(reads.length, 1);
  assert.equal(document.querySelector('#node-dialog-project').textContent, 'cybercafe-demo');
  assert.equal(document.querySelector('#node-dialog-version').textContent, 'v20.0.0');
  assert.equal(document.querySelector('#node-dialog-requirements').textContent, '未声明');
  const panel = document.querySelector('#node-versions'); panel.open = true;
  panel.listeners.toggle(); await tick();
  assert.equal(reads.length, 1);
  assert.equal(document.querySelector('#node-version-select').value, 'v20.0.0');
  assert.equal(document.querySelector('#project-node-runtime').textContent, 'v20.0.0');
  const select = document.querySelector('#node-version-select');
  const options = document.querySelector('#node-version-options');
  assert.equal(options.children[1]['aria-pressed'], 'true');
  await options.children[1].listeners.click();
  assert.equal(writes.length, 0, '选择当前版本不重复提交');
  await document.querySelector('#open-node-versions').listeners.click();
  assert.equal(document.querySelector('#node-version-dialog').open, true);
  await document.querySelector('#close-node-versions').listeners.click();
  assert.equal(document.querySelector('#node-version-dialog').open, false);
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
  select.value = ''; await select.listeners.change();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].body.get('version'), '');
  assert.equal(writes[0].path, './api/switch-node/demo');
  assert.equal(writes[0].options.workspace, '/clone');
  await tick();
  await document.querySelector('#node-manager-install').listeners.click();
  assert.equal(writes.length, 1);

  // A running service must receive explicit confirmation before any mutation.
  const switches = [];
  context.post = async (path, body) => {
    switches.push(body.get('confirmed'));
    return body.get('confirmed') === 'yes'
      ? { ok: true, json: async () => ({ message: '安装已提交' }) }
      : { status: 409, ok: false, json: async () => ({ action: 'confirm-stop', message: '将停止终端' }) };
  };
  select.value = ''; await select.listeners.change();
  assert.deepEqual(switches, ['no']);
  assert.equal(select.value, 'v20.0.0');
  context.confirmAction = async message => { assert.match(message, /停止终端/); return true; };
  select.value = ''; await select.listeners.change();
  assert.deepEqual(switches, ['no', 'no', 'yes']);
  assert.equal(document.querySelector('#node-version-menu').open, false);
  await tick();
  const beforeFinish = reads.length;
  update(); await tick();
  assert.equal(reads.length, beforeFinish + 1, '依赖安装结束后刷新版本列表');
  const refresh = document.querySelector('#node-version-refresh');
  let prevented = false, stopped = false;
  panel.open = false;
  await refresh.listeners.click({ preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented && stopped, true, '图标刷新阻止 summary 的展开和折叠');
  assert.equal(panel.open, false);
  assert.equal(reads.length, beforeFinish + 2);
  const originalFetch = context.fetch;
  let finishRefresh;
  context.fetch = path => new Promise(resolve => { finishRefresh = async () => resolve(await originalFetch(path)); });
  const pendingRefresh = refresh.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(refresh.dataset.refreshing, 'true');
  assert.equal(refresh.disabled, true);
  await finishRefresh(); await pendingRefresh;
  assert.equal(refresh.dataset.refreshing, 'false');
  assert.equal(refresh.disabled, false);
  context.fetch = originalFetch;
  await refresh.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.doesNotMatch(document.querySelector('#node-version-status').textContent, /未确认|安装版本未知/);
  effectiveVersion = 'v22.19.0'; selectedVersion = '';
  document.querySelector('#node-version-dialog').listeners.close(); await tick();
  assert.match(document.querySelector('#project-node-runtime').textContent, /v22\.19\.0/);
  taskRunning = true;
  update(); await tick();
  assert.equal(select.disabled, true);
  assert.equal(document.querySelector('#node-version-options').children.every(button => button.disabled), true);
  assert.equal(method.disabled, true);
  assert.equal(document.querySelector('#node-version-input').disabled, true);
  assert.equal(document.querySelector('#node-version-install').disabled, true);
  assert.equal(document.querySelector('#node-version-match').disabled, true);
  assert.equal(document.querySelector('#node-project-task').hidden, false);
  const beforeBlockedSave = switches.length;
  panel.open = false;
  document.querySelector('#node-version-dialog').listeners.close(); await tick();
  panel.open = true;
  document.querySelector('#node-version-menu').open = true;
  document.querySelector('#node-version-menu').listeners.toggle(); await tick();
  assert.equal(select.disabled, true, '返回再进入仍然禁止修改版本');
  select.value = 'v20.0.0'; await select.listeners.change();
  assert.equal(switches.length, beforeBlockedSave, '即使绕过禁用控件也不重复请求安装');
  taskRunning = false;
  update(); await tick();
  assert.equal(select.disabled, false);
  assert.equal(document.querySelector('#node-project-task').hidden, true);
  context.confirmAction = async () => true;
  context.showError = () => {};
  context.post = async () => ({ ok: false, json: async () => ({ message: 'Node 安装失败：下载失败', details: '命令：nvm.exe install 20.19.0\n退出码：1' }) });
  document.querySelector('#node-version-input').value = '20.19.0';
  await document.querySelector('#node-version-install').listeners.click();
  assert.equal(document.querySelector('#node-install-error').hidden, false);
  assert.equal(document.querySelector('#node-install-error').open, false);
  assert.match(document.querySelector('#node-install-error-text').textContent, /20.19.0/);
  let copied = '';
  context.navigator = { clipboard: { writeText: async text => { copied = text; } } };
  await document.querySelector('#node-install-error-copy').listeners.click();
  assert.match(copied, /退出码：1/);
  title.textContent = 'cybercafe-other';
  update(); await tick();
  assert.equal(document.querySelector('#node-install-error').hidden, true);
});
