const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');

test('Node 管理选择项目读取一次，保留已保存选择，轮询不重复扫描，取消安装不执行', async () => {
  const elements = new Map(), events = {}, reads = [], writes = [];
  let versionItems = [{ version: 'v20.0.0', node: '/nvm/node', compatible: true }];
  let effectiveVersion = 'v20.0.0', selectedVersion = 'v20.0.0', taskRunning = false;
  function element() { return { textContent: '', value: '', disabled: false, open: false, listeners: {}, dataset: {},
    setAttribute(name, value) { this[name] = value; },
    querySelector() { return document.querySelector('#summary'); },
    showModal() { this.open = true; }, close() { this.open = false; },
    get options() { return this.children || []; },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    replaceChildren(...children) { this.children = children; }, append(...children) { this.children ||= []; this.children.push(...children); },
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
      selected: selectedVersion, versions: versionItems }) }; },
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
  versionItems.push({ version: 'v20.19.0', source: 'nvm', node: '/nvm/v20.19.0/node.exe', compatible: true });
  versionItems.push({ version: 'v21.0.0', source: 'nvm', node: '/nvm/v21.0.0/node.exe', compatible: true, available: false, unavailableReason: '缺少 node.exe' });
  const nodeMenu = document.querySelector('#node-version-menu');
  const beforeOpen = reads.length;
  nodeMenu.open = true; nodeMenu.listeners.toggle(); await tick();
  assert.equal(reads.length, beforeOpen + 1, '重新打开菜单读取全局新安装的版本');
  assert.ok(options.children.some(button => button.textContent.includes('v20.19.0') && !button.disabled));
  assert.ok(options.children.some(button => button.textContent.includes('安装不完整') && button.disabled));
  assert.equal(writes.length, 1, '刷新版本列表不能自动切换项目版本');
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
  context.post = async () => {
    selectedVersion = 'v20.19.0'; effectiveVersion = 'v20.19.0';
    return { ok: true, json: async () => ({ message: '安装完成' }) };
  };
  document.querySelector('#node-version-input').value = '20.19.0';
  await document.querySelector('#node-version-install').listeners.click();
  assert.equal(document.querySelector('#project-node-runtime').textContent, 'v20.19.0');
  assert.equal(select.value, 'v20.19.0', '安装请求结束前同步已保存版本');
  context.post = async () => ({ ok: false, json: async () => ({ message: 'Node 安装失败：下载失败', details: '命令：nvm.exe install 20.19.0\n退出码：1' }) });
  document.querySelector('#node-version-input').value = '20.19.0';
  await document.querySelector('#node-version-install').listeners.click();
  assert.equal(document.querySelector('#node-install-error').hidden, false);
  assert.equal(document.querySelector('#node-install-error').open, false);
  assert.match(document.querySelector('#node-install-error-text').textContent, /20.19.0/);
  let copied = '';
  context.navigator = { clipboard: { writeText: async text => { copied = text; } } };
  await document.querySelector('#node-install-error-copy').listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.match(copied, /退出码：1/);
  // A successful download is not complete until the selected version and menu
  // have been refreshed from the backend, without reopening the dialog.
  context.post = async () => {
    selectedVersion = effectiveVersion = 'v22.14.0';
    return { ok: true, json: async () => ({ message: '版本已安装' }) };
  };
  context.fetch = async path => {
    const response = await originalFetch(path);
    const data = await response.json();
    data.versions.push({ version: 'v22.14.0', node: '/nvm/new-node', compatible: true });
    return { ok: true, json: async () => data };
  };
  document.querySelector('#node-version-input').value = '22.14.0';
  await document.querySelector('#node-version-install').listeners.click();
  assert.equal(select.value, 'v22.14.0');
  assert.equal(document.querySelector('#project-node-runtime').textContent, 'v22.14.0');
  assert.equal(options.children.find(button => button.textContent.includes('v22.14.0'))['aria-pressed'], 'true');
  assert.equal(select.disabled, false);
  assert.equal(document.querySelector('#node-install-error').hidden, true);
  context.confirmAction = async () => true;
  let failDownload;
  context.post = () => new Promise(resolve => { failDownload = () => resolve({ ok: false, json: async () => ({ message: '下载失败', details: 'curl: (60) certificate error' }) }); });
  await document.querySelector('#open-node-versions').listeners.click();
  document.querySelector('#node-version-input').value = '22.14.0';
  const download = document.querySelector('#node-version-install').listeners.click();
  await tick();
  document.querySelector('#node-version-dialog').close();
  failDownload();
  await download;
  assert.equal(document.querySelector('#node-version-dialog').open, false, '后台失败不强行打开弹框');
  assert.equal(document.querySelector('#project-node-runtime').dataset.installFailed, 'true');
  await document.querySelector('#open-node-versions').listeners.click();
  assert.equal(document.querySelector('#project-node-runtime').dataset.installFailed, 'false');
  assert.match(document.querySelector('#node-install-error-text').textContent, /certificate error/);
  context.fetch = originalFetch;
  versionItems = [{ version: 'v18.0.0', node: '/nvm/18/node', source: 'nvm', compatible: false, removeReason: '' }];
  await document.querySelector('#node-version-refresh').listeners.click({ preventDefault() {}, stopPropagation() {} });
  let removeRequests = 0;
  context.confirmAction = async () => false;
  context.post = async () => { removeRequests++; return { ok: true, json: async () => ({ message: '已删除' }) }; };
  await document.querySelector('#node-removal-list').children[0].children[2].listeners.click();
  assert.equal(removeRequests, 0, '取消删除不执行全局变更');
  context.confirmAction = async () => true;
  context.post = async (path, body) => {
    assert.equal(body.get('action'), 'remove'); assert.equal(body.get('confirmed'), 'yes');
    assert.equal(body.get('version'), 'v18.0.0'); removeRequests++; versionItems = [];
    return { ok: true, json: async () => ({ message: '已删除' }) };
  };
  await document.querySelector('#node-removal-list').children[0].children[2].listeners.click();
  assert.equal(removeRequests, 1);
  assert.equal(document.querySelector('#node-removal-panel').hidden, true, '删除成功后重新获取版本列表');
  versionItems = [{ version: 'v22.19.0', source: 'nvm', compatible: true, removeReason: 'Whistle 正在使用此版本，不能删除。' }];
  await document.querySelector('#node-version-refresh').listeners.click({ preventDefault() {}, stopPropagation() {} });
  const protectedRow = document.querySelector('#node-removal-list').children[0];
  assert.match(protectedRow.children[1].textContent, /Whistle 正在使用/);
  assert.equal(protectedRow.children[2].disabled, true, 'Whistle 运行版本标注并禁用删除');
  versionItems = [{ version: 'v20.20.2', source: 'nvm', compatible: true }];
  await document.querySelector('#node-version-refresh').listeners.click({ preventDefault() {}, stopPropagation() {} });
  const outdatedRow = document.querySelector('#node-removal-list').children[0];
  assert.equal(outdatedRow.children[1].textContent, '暂不可删除');
  assert.match(document.querySelector('#node-removal-notice').textContent, /点击顶部「重启 Whistle」/);
  assert.equal(document.querySelector('#node-removal-notice').hidden, false);
  assert.equal(outdatedRow.children[2]['aria-label'], '删除 Node v20.20.2');
  assert.match(outdatedRow.children[2].innerHTML, /trash.svg#icon/);
  assert.equal(outdatedRow.children[2].disabled, true, '旧插件缺少删除保护信息时不能默认允许删除');
  for (const [id, mode] of [['node-version-install', 'exact'], ['node-version-match', 'matched']]) {
    let finish;
    context.confirmAction = async () => true;
    context.post = () => new Promise(resolve => { finish = () => resolve({ ok: true, json: async () => ({ message: '安装完成' }) }); });
    method.value = mode; method.listeners.change();
    document.querySelector('#node-version-input').value = '20.19.0';
    const pending = document.querySelector('#' + id).listeners.click();
    await tick();
    assert.equal(document.querySelector('#' + id).textContent, '安装中…');
    assert.equal(document.querySelector('#' + id).dataset.loading, 'true');
    assert.equal(document.querySelector('#node-install-progress').hidden, false);
    assert.equal(document.querySelector('#node-version-status').hidden, true, '安装期间不用滚到弹窗底部查看进度');
    finish(); await pending;
    assert.equal(document.querySelector('#' + id).dataset.loading, 'false');
    assert.equal(document.querySelector('#node-install-progress').hidden, true);
  }
  title.textContent = 'cybercafe-other';
  update(); await tick();
  assert.equal(document.querySelector('#node-install-error').hidden, true);
});
