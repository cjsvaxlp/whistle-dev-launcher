const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function harness(file, extra = {}) {
  const nodes = new Map();
  function element() {
    return {
      hidden: false, disabled: false, dataset: {}, children: [], listeners: {}, classList: { toggle() {} },
      addEventListener(name, handler) { this.listeners[name] = handler; },
      click() { if (!this.disabled) return this.listeners.click?.({ target: this }); },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      querySelectorAll() { return []; },
      querySelector(selector) {
        this.queries ||= new Map();
        if (!this.queries.has(selector)) this.queries.set(selector, element());
        return this.queries.get(selector);
      },
      setAttribute() {}, removeAttribute() {}, focus() {},
    };
  }
  const document = {
    hidden: false, listeners: {},
    querySelector(id) { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); },
    createElement: element, createDocumentFragment: element,
    addEventListener(name, handler) { this.listeners[name] = handler; },
    dispatchEvent(event) { this.listeners[event.type]?.(event); },
  };
  document.querySelector('#cafe-business-config').textContent = JSON.stringify(require('../../business/config.json'));
  const values = new Map();
  const context = vm.createContext({
    document, window: { addEventListener() {} }, URLSearchParams, location: { search: '' },
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    showTerminal() {}, focusTerminal() {}, showError() {}, showInfo() {}, reportError() {},
    isExpectedDisconnect: () => false, isExpectedConnectionError: () => false, setExpectedDisconnect() {},
    setTimeout() {}, clearTimeout() {}, AbortSignal, AbortController, DOMException,
    ...extra,
  });
  const source = readFileSync(require.resolve(file), 'utf8').replace(/\r\n?/g, '\n').replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(source, context);
  return { context, nodes, document, values };
}

test('终端流光减速复用同一动画，到最低速度后不切换或重置', () => {
  let nextFrame, creations = 0;
  const rates = [];
  const flow = { playState: 'running', updatePlaybackRate(rate) { rates.push(rate); }, cancel() {}, pause() {}, play() {} };
  const { context, nodes } = harness('../features/terminal/embedded.mjs', {
    window: { matchMedia: () => ({ matches: false, addEventListener() {} }) },
    requestAnimationFrame(callback) { nextFrame = callback; return 1; },
    cancelAnimationFrame() { nextFrame = undefined; },
  });
  nodes.get('#project-page').hidden = false;
  nodes.get('#inline-terminal').animate = () => { creations++; return flow; };
  context.showTerminal('hub', true, 'starting');
  context.showTerminal('hub', true, 'running');
  for (const time of [0, 3000, 6000, 9000, 12000]) {
    const callback = nextFrame;
    nextFrame = undefined;
    callback(time);
  }
  assert.equal(creations, 1);
  assert.ok(Math.abs(rates.at(-1) - 1 / 3) < 1e-10);
  assert.equal(nextFrame, undefined);
  const count = rates.length;
  context.showTerminal('hub', true, 'running');
  assert.equal(creations, 1);
  assert.equal(rates.length, count);
});

test('只看收藏的勾选和取消在重新打开面板后恢复', () => {
  const values = new Map();
  const localStorage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  let panel = harness('../features/projects/client.mjs', { localStorage });
  assert.equal(panel.nodes.get('#only-fav').checked, false);
  for (const checked of [true, false]) {
    vm.runInContext('render=()=>{};', panel.context);
    panel.nodes.get('#only-fav').checked = checked;
    panel.nodes.get('#only-fav').listeners.change();
    panel = harness('../features/projects/client.mjs', { localStorage });
    assert.equal(panel.nodes.get('#only-fav').checked, checked);
    assert.equal(vm.runInContext('favoritesOnly', panel.context), checked);
  }
});

test('预期断连窗口供同源终端共享，有时间上限且不隐藏权限错误', () => {
  let now = 1000;
  const parent = {};
  const { context } = harness('../shared/http/connection-state.mjs', { window: parent, Date: { now: () => now } });
  context.setExpectedDisconnect(true);
  assert.equal(context.isExpectedConnectionError(new Error('Load failed')), true);
  assert.equal(context.isExpectedConnectionError(new Error('权限不足')), false);
  const { context: terminal } = harness('../shared/http/connection-state.mjs', { window: { top: parent }, Date: { now: () => now } });
  assert.equal(terminal.isExpectedConnectionError('Failed to fetch'), true);
  now += 180001;
  assert.equal(terminal.isExpectedConnectionError('Failed to fetch'), false);
  context.setExpectedDisconnect(true);
  context.setExpectedDisconnect(false);
  assert.equal(context.isExpectedDisconnect(), false);
});

for (const outcome of ['reconnected', 'rejected', 'timeout']) {
  test(`Whistle 重启 ${outcome}：预期断连不误报，真实失败恢复操作`, async () => {
    const timers = [], statuses = [];
    let restarting = false, reloaded = 0, loads = 0;
    const { context, nodes, document } = harness('../features/whistle/client.mjs', {
      navigator: { platform: 'Linux' }, confirmAction: async () => true,
      setExpectedDisconnect: value => { restarting = value; },
      isExpectedConnectionError: error => restarting && error.message === 'Load failed',
      post: async () => {
        if (outcome === 'rejected') return { ok: false, json: async () => ({ message: '找不到 Whistle CLI' }) };
        throw new Error('Load failed');
      },
      currentServerToken: async () => outcome === 'reconnected' ? 'new-token' : 'old-token',
      setTimeout: callback => timers.push(callback), location: { reload() { reloaded++; } },
    });
    document.querySelector('meta[name="cafe-token"]').content = 'old-token';
    context.bindWhistleControls({ load() { loads++; }, setStatus: (...args) => statuses.push(args), shouldOpenDirectly: () => false });
    await nodes.get('#restart').click();
    if (outcome !== 'rejected') {
      assert.equal(restarting, true);
      assert.equal(statuses.some(([text]) => text === 'Load failed'), false);
    }
    for (let i = 0; timers.length && i < 50; i++) await timers.shift()();
    assert.equal(restarting, false);
    assert.equal(reloaded, outcome === 'reconnected' ? 1 : 0);
    if (outcome !== 'reconnected') {
      assert.equal(nodes.get('#restart').disabled, false);
      assert.equal(statuses.at(-1)[1], 'error');
      assert.match(statuses.at(-1)[0], outcome === 'rejected' ? /CLI/ : /未检测到 Whistle 重启/);
    }
    assert.equal(loads, outcome === 'reconnected' ? 0 : 1);
  });
}

test('重启期间暂停项目轮询，在途断连不覆盖现有列表', async () => {
  let restarting = false, requests = 0, finish;
  const notifications = [];
  const { context, nodes } = harness('../features/projects/client.mjs', {
    isExpectedDisconnect: () => restarting,
    isExpectedConnectionError: error => restarting && error.message === 'Load failed',
    reportError: (_key, message) => { if (message) notifications.push(message); },
    fetch: () => { requests++; return new Promise((_resolve, reject) => { finish = reject; }); },
  });
  const inFlight = context.load();
  restarting = true;
  finish(new Error('Load failed'));
  await inFlight;
  await context.load();
  assert.equal(requests, 1);
  assert.deepEqual(notifications, []);
  assert.notEqual(nodes.get('#sync').textContent, '暂时无法读取状态');
});

test('删除依赖取消不提交删除，确认后仅操作原项目工作区', async () => {
  for (const accepted of [false, true]) {
    const requests = [];
    const { context } = harness('../features/projects/client.mjs', {
      confirmAction: async () => accepted,
      post: async (path, body, options) => {
        requests.push({ path, body, options });
        return body
          ? { ok: true, json: async () => ({ message: '已删除' }) }
          : { status: 409, ok: false, json: async () => ({ action: 'confirm-delete-dependencies', message: '删除当前项目依赖？' }) };
      },
    });
    vm.runInContext("selected='demo'; snapshot={workspace:'/work'}; render=()=>{}; load=async()=>{};", context);
    await context.projectAction('delete-dependencies', '检查中');
    assert.equal(requests.length, accepted ? 2 : 1);
    if (accepted) {
      assert.equal(requests[1].path, './api/delete-dependencies/demo');
      assert.equal(requests[1].body.get('confirmed'), 'yes');
      assert.equal(requests[1].options.workspace, '/work');
    }
  }
});

test('接管失败后的重试保留原确认弹窗，取消不会请求后台', async () => {
  let confirmations = 0;
  let requests = 0;
  const { context, nodes } = harness('../features/projects/client.mjs', {
    confirmAction: async () => { confirmations++; return false; },
    post: async () => { requests++; },
  });
  vm.runInContext("selected = 'hub'; retryAction = 'takeover';", context);
  await nodes.get('#issue-retry').click();
  assert.equal(confirmations, 1);
  assert.equal(requests, 0);
  nodes.get('#takeover').disabled = true;
  await nodes.get('#issue-retry').click();
  assert.equal(confirmations, 1);
  nodes.get('#takeover').disabled = false;
  nodes.get('#takeover').hidden = true;
  await nodes.get('#issue-retry').click();
  assert.equal(confirmations, 1);
});

test('停止失败后的重试沿用直接停止，不增加确认；安装后启动重试沿用启动入口', async () => {
  const { context, nodes } = harness('../features/projects/client.mjs');
  const actions = [];
  context.record = action => actions.push(action);
  vm.runInContext("projectAction = action => record(action); retryAction = 'stop';", context);
  await nodes.get('#issue-retry').click();
  vm.runInContext("retryAction = 'install-and-start';", context);
  await nodes.get('#issue-retry').click();
  assert.deepEqual(actions, ['stop', 'start']);
});

test('服务失败后刷新未返回也释放操作锁，隐藏重启按钮不阻止重试', async () => {
  let finishRefresh;
  const { context, nodes } = harness('../features/projects/client.mjs', {
    post: async () => { throw new Error('停止超时'); },
  });
  context.refresh = () => new Promise(resolve => { finishRefresh = resolve; });
  vm.runInContext("selected='hub'; snapshot={workspace:'/work'}; render=()=>{}; load=refresh;", context);
  const action = context.projectAction('restart-service', '重启中');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(vm.runInContext('busy', context), false);
  assert.equal(vm.runInContext('pendingAction', context), '');
  finishRefresh();
  await action;
  const actions = [];
  context.record = action => actions.push(action);
  vm.runInContext("projectAction=action=>record(action); retryAction='restart-service';", context);
  nodes.get('#restart-service').hidden = true;
  await nodes.get('#issue-retry').click();
  assert.deepEqual(actions, ['restart-service']);
  nodes.get('#start').disabled = true;
  await nodes.get('#issue-retry').click();
  assert.equal(actions.length, 1);
});

test('并发体检复用请求，手动打开的体检不被自动关闭', async () => {
  let resolve;
  let reads = 0;
  const { context, nodes } = harness('../features/doctor/client.mjs', {
    fetch: () => { reads++; return new Promise(done => { resolve = done; }); },
  });
  vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
  const concurrentRequest = context.readDoctor();
  const automatic = context.doctor.showDoctor({ auto: true });
  const manual = context.doctor.showDoctor();
  assert.equal(reads, 1);
  resolve({ ok: true, json: async () => ({ ok: true, checks: [], proxyMode: 'browser' }) });
  await Promise.all([concurrentRequest, automatic, manual]);
  assert.equal(nodes.get('#doctor-modal').hidden, false);
});

test('工作区选择器缩短路径并保留完整提示，切换沿用明确目录', async () => {
  const a = '/work/a/cybercafe-front';
  const b = '/work/b/cybercafe-front';
  let current = a;
  const calls = [];
  const directories = [a, b];
  const messages = [];
  const { context, nodes, document } = harness('../features/workspace/selector.mjs', {
    showInfo: message => messages.push(message),
    fetch: async () => ({ ok: true, json: async () => ({ current, branch: current === a ? 'feature/a' : 'hotfix/b', workspaces: directories.map(directory => ({ directory, label: 'cybercafe-front', available: true })) }) }),
  });
  context.update = async directory => {
    calls.push(['switch', directory]);
    current = directory;
    document.dispatchEvent({ type: 'cafe-projects-updated', detail: { workspace: current, projects: [] } });
    document.dispatchEvent({ type: 'cafe-workspace-saved', detail: { message: '原服务继续运行' } });
  };
  vm.runInContext('bindWorkspaceSelector({ updateWorkspace: update, showDoctor: async () => {} });', context);
  document.dispatchEvent({ type: 'cafe-projects-updated', detail: { workspace: a, projects: [] } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.get('#current-workspace-path').textContent, '…/a/cybercafe-front');
  assert.equal(nodes.get('#current-workspace-path').title, a);
  assert.equal(nodes.get('#current-workspace-branch').textContent, '分支：feature/a');
  assert.match(nodes.get('#workspace-select').children[1].textContent, /cybercafe-front.*\/work\/b\/cybercafe-front/);
  nodes.get('#workspace-select').value = b;
  nodes.get('#workspace-select').listeners.change();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.get('#current-workspace-path').textContent, '…/b/cybercafe-front');
  assert.equal(nodes.get('#current-workspace-path').title, b);
  assert.equal(nodes.has('#workspace-change-note'), false);
  assert.deepEqual(messages, ['原服务继续运行']);
  assert.equal(nodes.get('#current-workspace-branch').textContent, '分支：hotfix/b');
  assert.deepEqual(calls, [['switch', b]]);
  document.dispatchEvent({ type: 'cafe-projects-updated', detail: { workspace: b, projects: [{ installing: true }] } });
  assert.equal(nodes.get('#workspace-select').disabled, true);
  assert.equal(nodes.get('#save-workspace').disabled, true);
  document.dispatchEvent({ type: 'cafe-projects-updated', detail: { workspace: b, workspaceUnavailable: true, projects: [] } });
  assert.equal(nodes.get('#workspace-select').children.find(option => option.value === b).textContent, 'cybercafe-front');
  assert.equal(nodes.get('#current-workspace-branch').textContent, '目录已失效');
  assert.equal(nodes.get('#workspace-select').title, b);
});

test('切换目录后的刷新等待旧请求完成，再读取新目录，普通轮询仍合并', async () => {
  const requests = [];
  const rendered = [];
  const { context } = harness('../features/projects/client.mjs', {
    fetch: () => new Promise(resolve => requests.push(resolve)),
    capture: directory => rendered.push(directory),
  });
  vm.runInContext('render = () => capture(snapshot.workspace);', context);
  const first = context.load();
  assert.equal(context.load(), first);
  const switched = context.load({ fresh: true });
  assert.equal(requests.length, 1);
  requests[0]({ ok: true, json: async () => ({ workspace: '/old', projects: [] }) });
  await first;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 2);
  requests[1]({ ok: true, json: async () => ({ workspace: '/new', projects: [] }) });
  await switched;
  assert.deepEqual(rendered, ['/old', '/new']);
});

for (const directory of [undefined, '/work/b', '/manually-entered/b']) {
  test(`目录切换取消时不保存或停止，入口：${directory || '系统选择器'}`, async () => {
    const calls = [];
    let loads = 0;
    const { context, nodes } = harness('../features/workspace/actions.mjs', {
      post: async (path, body) => { calls.push({ path, body }); return { status: 409, ok: false, json: async () => ({ action: 'confirm-switch', previousWorkspace: '/work/a', workspace: '/work/b' }) }; },
      confirmAction: async (message, options) => {
        assert.match(message, /停止.*所有服务/);
        assert.match(message, /日志会保留/);
        assert.equal(options.label, '停止并切换');
        return false;
      },
      load: async () => { loads++; },
    });
    vm.runInContext('globalThis.actions = bindWorkspaceActions({ load, showDoctor: async () => {} });', context);
    await context.actions.updateWorkspace(directory);
    assert.equal(calls.length, 1);
    assert.equal(loads, 0);
    assert.equal(nodes.get('#save-workspace').disabled, false);
    assert.equal(nodes.has('#workspace-status'), false);
  });
}

test('确认后提交明确的新旧目录；保存后不等待完整体检才释放按钮', async () => {
  const calls = [];
  const loads = [];
  let checks = 0;
  const { context, nodes } = harness('../features/workspace/actions.mjs', {
    post: async (path, body) => {
      calls.push(body && Object.fromEntries(body));
      return calls.length === 1
        ? { status: 409, ok: false, json: async () => ({ action: 'confirm-switch', previousWorkspace: '/work/a', workspace: '/work/b' }) }
        : { status: 200, ok: true, json: async () => ({ workspace: '/work/b', message: '已切换' }) };
    },
    confirmAction: async () => true,
    load: async options => { loads.push(options.fresh); },
    doctor: () => { checks++; return new Promise(() => {}); },
  });
  vm.runInContext('globalThis.actions = bindWorkspaceActions({ load, showDoctor: doctor });', context);
  context.document.querySelector('#doctor-modal').hidden = false;
  await context.actions.updateWorkspace('/work/b');
  assert.deepEqual(calls[1], { directory: '/work/b', confirmed: '1', previousWorkspace: '/work/a' });
  assert.deepEqual(loads, [true]);
  assert.equal(checks, 1);
  assert.equal(nodes.get('#save-workspace').disabled, false);
});

test('只读预览返回空响应时显示明确提示，不重复提交目录操作', async () => {
  const errors = [];
  let requests = 0;
  const { context, nodes } = harness('../features/workspace/actions.mjs', {
    post: async () => { requests++; return { status: 405, ok: false, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } }; },
    showError: message => errors.push(message),
  });
  vm.runInContext('globalThis.actions = bindWorkspaceActions({ load: async () => {}, showDoctor: async () => {} });', context);
  await context.actions.updateWorkspace();
  assert.equal(requests, 1);
  assert.match(errors[0], /当前页面不支持目录操作/);
  assert.doesNotMatch(errors[0], /Unexpected end/);
  assert.equal(nodes.get('#save-workspace').disabled, false);
});

test('确认切换后响应不完整时提示先确认状态，不误报成功或自动重试', async () => {
  const errors = [];
  let requests = 0;
  let loads = 0;
  const { context } = harness('../features/workspace/actions.mjs', {
    post: async () => {
      requests++;
      return requests === 1
        ? { status: 409, ok: false, json: async () => ({ action: 'confirm-switch', workspace: '/b', previousWorkspace: '/a' }) }
        : { status: 200, ok: true, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } };
    },
    confirmAction: async () => true,
    showError: message => errors.push(message),
    load: async () => { loads++; },
  });
  vm.runInContext('globalThis.actions = bindWorkspaceActions({ load, showDoctor: async () => {} });', context);
  await context.actions.updateWorkspace('/b');
  assert.equal(requests, 2);
  assert.equal(loads, 0);
  assert.match(errors[0], /刷新面板确认当前工作目录后再重试/);
});

const source = readFileSync(join(__dirname, '../shared/http/client.mjs'), 'utf8').replace(/^export /gm, '');
function setup(dialog) {
  const context = vm.createContext({
    document: { querySelector: selector => selector.startsWith('meta') ? { content: 'test' } : dialog },
    window: { confirm: () => { throw new Error('WebView native confirmation must not be called'); } },
  });
  vm.runInContext(source, context);
  return context;
}
function createDialog() {
  return {
    open: false, returnValue: '', fields: {}, listeners: {},
    querySelector(selector) { return this.fields[selector] ||= {}; },
    addEventListener(event, listener) { this.listeners[event] = listener; },
    showModal() { this.open = true; },
    close(value) { this.returnValue = value; this.open = false; this.listeners.close(); },
  };
}
test('embedded terminal confirms through its dialog without a desktop flag', async () => {
  const dialog = createDialog(), context = setup(dialog);
  const choice = context.confirmAction('停止服务？', { title: '停止服务', label: '停止' });
  assert.equal(dialog.open, true);
  assert.equal(dialog.fields['#confirm-message'].textContent, '停止服务？');
  assert.equal(context.confirmAction('重复操作'), false);
  dialog.close('confirm');
  assert.equal(await choice, true);
});
test('cancelling the page dialog does not confirm the service action', async () => {
  const dialog = createDialog(), context = setup(dialog);
  const choice = context.confirmAction('停止服务？');
  dialog.close('cancel');
  assert.equal(await choice, false);
});

function render(overrides = {}, projectOverrides = {}, error) {
  const nodes = new Map();
  function element() { return { dataset: {}, children: [], replaceChildren() { this.children = []; }, append(child) { this.children.push(child); } }; }
  const document = { querySelector(id) { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); }, createElement: element };
  const info = { active: true, browser: { confirmed: true }, ...projectOverrides };
  const context = { document, snapshot: { proxyEnabled: true, updatedAt: 'now', workspace: '/work', ...overrides }, selected: 'hub', actionErrors: new Map(error ? [['hub', error]] : []), loadError: '', busy: false, info };
  vm.createContext(context);
  const source = readFileSync(require.resolve('../features/projects/client.mjs'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('function updateText('), source.indexOf('function render()')) + source.slice(source.indexOf('function renderReadiness(info)'), source.indexOf("document.querySelector('#issue-retry').addEventListener")) + '\nrenderReadiness(info);', context);
  return nodes;
}

test('只有服务、规则和浏览器均确认时才标记测试链接已代理', () => {
  assert.equal(render().get('#readiness-steps').children[1].dataset.complete, 'true');
  for (const override of [{ stale: true }, { syncError: '同步失败' }, { proxyEnabled: false }]) {
    const nodes = render(override);
    assert.equal(nodes.get('#readiness-steps').children[1].dataset.complete, 'false');
  }
  assert.equal(render({}, { active: false }).get('#readiness-steps').children[1].dataset.complete, 'false');
});
test('启动失败保留实际原因，操作重试保留原动作', () => {
  const nodes = render({}, { active: false, startup: { stage: 'failed', message: '端口被占用，请停止占用进程' } });
  assert.equal(nodes.get('#project-issue').hidden, false);
  assert.match(nodes.get('#issue-detail').textContent, /端口被占用/);
  assert.equal(nodes.get('#issue-retry').disabled, false);
  const action = render({}, {}, { message: '停止失败', action: 'stop' });
  assert.equal(action.get('#issue-detail').textContent, '停止失败');
});
test('等待浏览器确认时保持未完成，同步错误可进入体检', () => {
  assert.equal(render({}, { browser: {} }).get('#readiness-steps').children[1].dataset.complete, 'false');
  const nodes = render({ syncError: '规则写入失败' });
  assert.equal(nodes.get('#issue-detail').textContent, '规则写入失败');
  assert.equal(nodes.get('#issue-retry').hidden, true);
});

test('主动关闭代理时不把旧同步状态显示为同步故障', () => {
  const nodes = render({ proxyEnabled: false, stale: true, syncError: '旧错误' });
  assert.equal(nodes.get('#project-issue').hidden, true);
  assert.equal(nodes.get('#readiness-steps').children[0].dataset.complete, 'false');
});

test('清理生成文件后尚未完成首次同步时不短暂显示同步过期警告', () => {
  const initial = render({ proxyEnabled: true, stale: true, updatedAt: null, syncError: null });
  assert.equal(initial.get('#project-issue').hidden, true);
  const restarting = render({ proxyEnabled: true, stale: true, updatedAt: Date.now() - 60000, syncPending: true, syncError: null });
  assert.equal(restarting.get('#project-issue').hidden, true, '启动自动同步时不把上次缓存当作本次失败');
  assert.equal(restarting.get('#readiness-steps').children[0].textContent, '正在准备代理…');
  assert.equal(restarting.get('#readiness-steps').children[0].dataset.pending, 'true');
  const failed = render({ proxyEnabled: true, stale: true, updatedAt: Date.now() - 60000, syncPending: false, syncError: '同步请求失败' });
  assert.equal(failed.get('#project-issue').hidden, false);
  const expired = render({ proxyEnabled: true, stale: true, updatedAt: Date.now() - 60000, syncError: null });
  assert.equal(expired.get('#project-issue').hidden, false);
  assert.equal(expired.get('#readiness-steps').children[0].dataset.pending, 'false');
});

test('Windows 窗口按钮在平台标记提前或延迟到达时均显示，只绑定一次操作', async () => {
  for (const delayed of [false, true]) {
    const events = {};
    const calls = [];
    const maximize = { querySelector: () => ({ setAttribute() {} }) };
    const controls = { hidden: true, dataset: {}, querySelector: () => maximize,
      addEventListener: (name, callback) => { events[name] = callback; } };
    const native = { isMaximized: async () => false, close: async () => calls.push('close') };
    const windowEvents = {};
    const window = { cafeDesktopPlatform: delayed ? undefined : 'windows',
      __TAURI__: { window: { getCurrentWindow: () => native } },
      addEventListener: (name, callback) => { windowEvents[name] = callback; } };
    const document = { readyState: 'interactive', documentElement: { dataset: {} },
      querySelector: selector => selector === '.window-controls' ? controls : { addEventListener() {} },
      addEventListener() {} };
    const context = vm.createContext({ window, document, showError: error => assert.fail(error) });
    const source = readFileSync(require.resolve('../features/window-controls/client.mjs'), 'utf8')
      .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    vm.runInContext(source + '\nbindWindowControls();', context);
    if (delayed) {
      assert.equal(controls.hidden, true);
      window.cafeDesktopPlatform = 'windows';
      windowEvents['cafe-desktop-ready']();
    }
    assert.equal(controls.hidden, false);
    vm.runInContext('bindWindowControls();', context);
    await events.click({ target: { closest: () => ({ dataset: { windowAction: 'close' } }) } });
    assert.deepEqual(calls, ['close']);
  }
});

test('退出确认取消不退出，确认去重，失败回调可以重试退出', async () => {
  const capability = JSON.parse(readFileSync(join(__dirname, '../../desktop/capabilities/panel-drag.json'), 'utf8'));
  const build = readFileSync(join(__dirname, '../../desktop/build.rs'), 'utf8');
  const main = readFileSync(join(__dirname, '../../desktop/src/main.rs'), 'utf8');
  const commands = main.match(/generate_handler!\[([^\]]+)\]/)[1].split(',').map(value => value.trim()).filter(Boolean);
  assert.ok(commands.includes('exit_application'));
  for (const command of commands) {
    assert.ok(build.includes(`"${command}"`), `${command} 需要生成权限`);
    assert.ok(capability.permissions.includes('allow-' + command.replaceAll('_', '-')), `${command} 需要授予面板权限`);
    assert.ok(main.includes(command));
  }
  assert.deepEqual(capability.windows, ['panel']);
  assert.deepEqual(capability.remote.urls, ['http://127.0.0.1:8899']);
  const source = readFileSync(require.resolve('../features/window-controls/client.mjs'), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const prompts = [], calls = [];
  let choice = false;
  const context = vm.createContext({
    window: { __TAURI__: { core: { invoke: async command => calls.push(command) } } },
    confirmAction: async (message, options) => { prompts.push({ message, options }); return choice; },
    showInfo: () => {}, showError: error => assert.fail(error),
  });
  vm.runInContext(source, context);
  await vm.runInContext('confirmExit()', context);
  assert.equal(calls.length, 0);
  choice = true;
  await vm.runInContext('confirmExit()', context);
  await vm.runInContext('confirmExit()', context);
  assert.deepEqual(calls, ['exit_application']);
  await vm.runInContext('confirmExit("日志进程尚未结束")', context);
  assert.equal(calls.length, 2);
  assert.equal(prompts.at(-1).options.label, '重试退出');
  assert.match(prompts.at(-1).message, /日志进程尚未结束/);
});

test('桌面平台标记不依赖尚未触发的 DOMContentLoaded，已加载页面也会通知控件', () => {
  const rust = readFileSync(join(__dirname, '../../desktop/src/window/mod.rs'), 'utf8');
  const template = rust.match(/"(if \(location\.origin[^\n]+)"/)[1];
  const source = template.replaceAll('{{', '{').replaceAll('}}', '}').replace("'{}'", "'windows'");
  for (const readyState of ['loading', 'interactive', 'complete']) {
    let onReady;
    const events = [];
    const window = { dispatchEvent: event => events.push(event.type) };
    window.top = window.self = window;
    const document = { readyState, documentElement: { dataset: {} }, addEventListener: (_, callback) => { onReady = callback; } };
    vm.runInNewContext(source, { window, document, location: { origin: 'http://127.0.0.1:8899' }, Event });
    assert.equal(window.cafeDesktopPlatform, 'windows');
    if (readyState === 'loading') onReady();
    assert.equal(document.documentElement.dataset.desktopPlatform, 'windows');
    assert.deepEqual(events, ['cafe-desktop-ready']);
  }
});

test('高级浏览器选项控制工具栏显示，勾选不切模式，取消后回到系统代理', async () => {
  const state = { mode: 'system', browserEnabled: false, supported: true, status: null };
  const requests = [];
  const { context, nodes } = harness('../features/system-proxy/client.mjs', {
    window: { cafeDesktop: true, addEventListener() {} },
    fetch: async () => ({ ok: true, json: async () => ({ ...state }) }),
    post: async path => {
      requests.push(path);
      state.browserEnabled = path.endsWith('/on');
      if (!state.browserEnabled) state.mode = 'system';
      return { ok: true, json: async () => ({ ...state }) };
    },
  });
  await context.bindProxyMode();
  const picker = nodes.get('#proxy-mode-picker');
  const option = nodes.get('#enable-browser-proxy');
  assert.equal(picker.hidden, true);
  option.checked = true;
  await option.listeners.change();
  assert.equal(picker.hidden, false);
  assert.equal(state.mode, 'system');
  state.mode = 'browser';
  option.checked = false;
  await option.listeners.change();
  assert.equal(picker.hidden, true);
  assert.equal(state.mode, 'system');
  assert.deepEqual(requests, ['./api/browser-proxy-option/on', './api/browser-proxy-option/off']);
});

test('面板失败刷新逐步退避，恢复后还原间隔，准备中保持快速刷新，隐藏时停止', async () => {
  const intervals = [];
  let failing = true;
  let projects = [];
  const { context, document } = harness('../features/projects/client.mjs', {
    setTimeout(callback, delay) { intervals.push(delay); return intervals.length; },
    fetch: async () => {
      if (failing) throw new Error('offline');
      return { ok: true, json: async () => ({ workspace: '/work', projects }) };
    },
  });
  vm.runInContext('render = () => {};', context);
  for (let i = 0; i < 5; i++) await context.load();
  assert.deepEqual(intervals, [15000, 30000, 60000, 120000, 120000]);
  failing = false;
  await context.load();
  assert.equal(intervals.at(-1), 15000);
  projects = [{ launching: true }];
  await context.load();
  assert.equal(intervals.at(-1), 3000);
  document.hidden = true;
  const scheduled = intervals.length;
  await context.load();
  assert.equal(intervals.length, scheduled);
});

test('macOS 目录选择仍走服务端，不调用 Windows 原生命令', async () => {
  let requests = 0;
  const { context, nodes } = harness('../features/workspace/actions.mjs', {
    window: { cafeDesktopPlatform: 'macos', __TAURI__: { core: {
      invoke: () => { throw new Error('macOS must retain its existing picker'); },
    } } },
    post: async (url, body) => {
      requests++;
      assert.equal(body, undefined);
      return { ok: true, json: async () => ({ cancelled: true }) };
    },
  });
  vm.runInContext('bindWorkspaceActions({ load: async () => {}, showDoctor: async () => {} });', context);
  await nodes.get('#save-workspace').click();
  assert.equal(requests, 1);
});

for (const outcome of ['cancel', 'error', 'select']) {
  test(`Windows 系统目录选择：${outcome}，不依赖 IPC 且防止重复打开`, async () => {
    let requests = 0;
    let finish;
    let loads = 0;
    const errors = [];
    const { context, nodes } = harness('../features/workspace/actions.mjs', {
      window: { cafeDesktopPlatform: 'windows', __TAURI__: { core: {
        invoke: () => { throw new Error('must not use native IPC'); },
      } } },
      post: async (url, body) => {
        requests++;
        assert.equal(body, undefined);
        return new Promise(resolve => { finish = () => resolve({
          ok: outcome !== 'error', json: async () => outcome === 'cancel' ? { cancelled: true }
            : outcome === 'error' ? { message: '无法打开系统选择器' }
              : { workspace: 'D:/项目/cybercafe-front' },
        }); });
      },
      showError: message => errors.push(message),
      load: async () => { loads++; },
    });
    vm.runInContext('bindWorkspaceActions({ load, showDoctor: async () => {} });', context);
    const picker = nodes.get('#save-workspace');
    const first = picker.listeners.click();
    await picker.listeners.click();
    assert.equal(requests, 1);
    finish();
    await first;
    assert.equal(loads, outcome === 'select' ? 1 : 0);
    assert.equal(errors.length, outcome === 'error' ? 1 : 0);
    assert.equal(picker.disabled, false);
  });
}

test('项目列表失败展示接口具体原因', async () => {
  const { context, nodes } = harness('../features/projects/client.mjs', {
    fetch: async () => ({ ok: false, json: async () => ({ workspace: 'D:/missing', message: '找不到项目工作区，请重新选择目录' }) }),
  });
  await context.load();
  assert.equal(nodes.get('#issue-title').textContent, '项目列表读取失败');
  assert.equal(nodes.get('#issue-detail').textContent, '找不到项目工作区，请重新选择目录');
});

for (const platform of ['macos', 'windows']) {
  test(`${platform}: 已删除的工作区显示恢复入口，恢复后回到正常状态`, async () => {
    let mode = 'missing';
    let picks = 0;
    const notifications = [];
    const { context, nodes } = harness('../features/projects/client.mjs', {
      window: { cafeDesktopPlatform: platform },
      reportError: (key, message) => { if (message) notifications.push(message); },
      fetch: async () => {
        if (mode === 'network') throw new Error('连接中断');
        return mode === 'missing' ? { ok: false, json: async () => ({ workspace: '/old/project', workspaceUnavailable: true,
          message: '之前选择的项目目录已不存在或已移动。原路径：/old/project。请重新选择项目目录' }) }
          : { ok: true, json: async () => ({ workspace: '/new/project', projects: [], proxyEnabled: false }) };
      },
    });
    context.document.querySelector('#save-workspace').addEventListener('click', () => { picks++; });
    await context.load();
    assert.equal(nodes.get('#issue-title').textContent, '项目目录已失效');
    assert.match(nodes.get('#issue-detail').textContent, /old\/project/);
    assert.equal(nodes.get('#issue-retry').textContent, '重新选择项目目录');
    assert.equal(nodes.get('#issue-retry').disabled, false);
    assert.equal(nodes.get('#issue-doctor').hidden, true);
    assert.equal(nodes.get('#local-proxy').disabled, true);
    vm.runInContext('render();', context);
    assert.equal(nodes.get('#sync').textContent, '等待重新选择工作区');
    assert.equal(nodes.get('#sync-now').hidden, true);
    await nodes.get('#issue-retry').click();
    assert.equal(picks, 1);
    await context.load();
    assert.deepEqual(notifications, []);
    mode = 'network';
    await context.load();
    assert.equal(nodes.get('#issue-title').textContent, '项目列表读取失败');
    assert.equal(nodes.get('#issue-detail').textContent, '连接中断');
    assert.equal(nodes.get('#issue-retry').textContent, '重试');
    mode = 'ready';
    await context.load();
    assert.equal(nodes.get('#project-issue').hidden, true);
    assert.equal(nodes.get('#issue-doctor').hidden, false);
    assert.equal(nodes.get('#local-proxy').disabled, false);
  });
}

for (const state of ['unconfigured', 'missing', 'empty']) {
  test(`Windows 无项目时的目录入口仍复用选择流程：${state}`, async () => {
    let requests = 0;
    let refreshes = 0;
    const { context, nodes } = harness('../features/projects/client.mjs', {
      window: { cafeDesktopPlatform: 'windows' },
      post: async (url, body) => {
        requests++;
        assert.equal(url, './api/workspace');
        assert.equal(body, undefined);
        return { ok: true, json: async () => ({ cancelled: true }) };
      },
      refresh: async () => { refreshes++; },
    });
    const actionsSource = readFileSync(require.resolve('../features/workspace/actions.mjs'), 'utf8')
      .replace(/\r\n?/g, '\n')
      .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
    vm.runInContext(actionsSource + '\nbindWorkspaceActions({ load: refresh, showDoctor: async () => {} });', context);
    context.fixture = { workspace: state === 'unconfigured' ? '' : 'D:/workspace', projects: [], workspaceUnavailable: state === 'missing' };
    vm.runInContext('snapshot = fixture; renderList();', context);
    const entries = nodes.get('#projects').children[0].children[0].children;
    const choose = entries.find(element => element.listeners.click);
    assert.ok(choose);
    assert.equal(choose.textContent, state === 'unconfigured' ? '选择项目目录' : '重新选择项目目录');
    await choose.click();
    assert.equal(requests, 1);
    assert.equal(refreshes, 0); // Cancelling must not save, refresh or stop services.
    assert.equal(nodes.get('#save-workspace').disabled, false);
  });
}

test('系统代理失效不显示顶部恢复入口，也不自动重新接管', async () => {
  const state = { mode: 'system', supported: true, browserEnabled: false, status: { error: '系统代理已被更改' } };
  const requests = [];
  const { context } = harness('../features/system-proxy/client.mjs', {
    window: { cafeDesktop: true, addEventListener() {} },
    fetch: async () => ({ ok: true, json: async () => state }),
    post: async path => { requests.push(path); state.status = { mode: 'system', pending: false }; return { ok: true, json: async () => state }; },
  });
  await context.bindProxyMode();
  assert.deepEqual(requests, []);
  assert.doesNotMatch(require('node:fs').readFileSync(require.resolve('../panel/index.html'), 'utf8'), /id="retry-system-proxy"/);
});

for (const message of ['Load failed', 'Failed to fetch']) {
  test(`本机连接失败保留已有列表，重试恢复：${message}`, async () => {
    let failing = false;
    const { context, nodes } = harness('../features/projects/client.mjs', {
      fetch: async () => {
        if (failing) throw new TypeError(message);
        return { ok: true, json: async () => ({ workspace: '/project', projects: [], proxyEnabled: false }) };
      },
    });
    await context.load();
    failing = true;
    await context.load();
    assert.equal(nodes.get('#issue-title').textContent, '本机面板连接中断');
    assert.match(nodes.get('#issue-detail').textContent, /上次读取的结果/);
    assert.equal(vm.runInContext('snapshot.workspace', context), '/project');
    assert.equal(nodes.get('#issue-retry').textContent, '重试');
    failing = false;
    await nodes.get('#issue-retry').click();
    assert.equal(nodes.get('#project-issue').hidden, true);
  });
}

test('Windows 与 macOS 一样按 Advanced 显示代理模式', async () => {
  const { context, nodes } = harness('../features/system-proxy/client.mjs', {
    window: { cafeDesktop: true, cafeDesktopPlatform: 'windows', addEventListener() {} },
    fetch: async () => ({ ok: true, json: async () => ({ mode: 'system', supported: true, browserEnabled: false, status: null }) }),
  });
  await context.bindProxyMode();
  assert.equal(nodes.get('#proxy-mode-picker').hidden, true);
  assert.equal(nodes.get('#system-proxy-mode').disabled, false);
});

for (const platform of ['MacIntel', 'Win32']) {
  test(`${platform}: 移除测试入口后仍正常绑定项目页面、重启及同步操作`, () => {
    const { context, nodes, document } = harness('../features/whistle/client.mjs', { navigator: { platform } });
    const query = document.querySelector.bind(document);
    document.querySelector = selector => selector === '#entry' ? null : query(selector);
    assert.doesNotThrow(() => context.bindWhistleControls({ load() {}, setStatus() {}, shouldOpenDirectly: () => false }));
    assert.equal(typeof nodes.get('#open').listeners.click, 'function');
    assert.equal(typeof nodes.get('#restart').listeners.click, 'function');
    assert.equal(typeof nodes.get('#sync-now').listeners.click, 'function');
  });
}

test('缺依赖时禁用启动服务与删除依赖，有依赖时放开禁用', async () => {
  let depStatus = 'missing';
  const { context, nodes } = harness('../features/projects/client.mjs', {
    fetch: async () => ({
      ok: true,
      json: async () => ({
        workspace: '/work',
        proxyEnabled: false,
        projects: [{
          name: 'store',
          url: 'http://localhost:8080/cybercafe-store/',
          active: false,
          unmatched: null,
          installing: false,
          launching: false,
          canStop: false,
          deps: { status: depStatus },
        }],
      }),
    }),
  });
  await context.load();
  assert.equal(nodes.get('#start').disabled, true);
  assert.equal(nodes.get('#delete-dependencies').disabled, true);

  for (const status of ['stale', 'ready']) {
    depStatus = status;
    await context.load();
    assert.equal(nodes.get('#start').disabled, false);
    assert.equal(nodes.get('#delete-dependencies').disabled, false);
  }
});


test('首次打开不依赖工作区或项目列表，自动体检可在预览模式禁用', () => {
  const source = readFileSync(require.resolve('../panel/app.mjs'), 'utf8');
  const start = source.slice(source.indexOf('  const params = new URLSearchParams(location.search);'), source.indexOf('  await load();'));
  for (const [seen, search, expected] of [[false, '', 1], [true, '', 0], [false, '?doctor=0', 0]]) {
    let opened = 0;
    vm.runInNewContext(start, {
      URLSearchParams, location: { search },
      localStorage: { getItem: () => seen ? '1' : null },
      showDoctor(options) { assert.equal(options.auto, true); opened++; },
    });
    assert.equal(opened, expected);
  }
});

test('首次桌面体检自动请求 CA 授权，成功后复检；浏览器和手动体检只检查', async () => {
  for (const [desktop, auto] of [[true, true], [false, true], [true, false]]) {
    let trusted = false, writes = 0, confirmations = 0;
    const { context, nodes } = harness('../features/doctor/client.mjs', {
      window: { cafeDesktop: desktop, addEventListener() {} },
      fetch: async () => ({ ok: true, json: async () => ({ ok: trusted, proxyMode: 'system',
        checks: [{ id: 'ca', label: 'Whistle CA', status: trusted ? 'ok' : 'warn', fix: trusted ? '' : 'install-ca' }] }) }),
      confirmAction: async () => { confirmations++; return true; },
      post: async path => { assert.equal(path, './api/fix/install-ca'); writes++; trusted = true; return { ok: true, json: async () => ({}) }; },
    });
    vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
    await context.doctor.showDoctor({ auto });
    assert.equal(writes, desktop && auto ? 1 : 0);
    assert.equal(confirmations, 0);
    assert.equal(nodes.get('#doctor-modal').hidden, desktop && auto);
  }
});

test('首次 CA 授权取消后保留失败原因，不自动重复授权', async () => {
  let writes = 0;
  const errors = [];
  const { context, nodes } = harness('../features/doctor/client.mjs', {
    window: { cafeDesktop: true, addEventListener() {} },
    fetch: async () => ({ ok: true, json: async () => ({ ok: false, proxyMode: 'system',
      checks: [{ id: 'ca', label: 'Whistle CA', status: 'warn', fix: 'install-ca' }] }) }),
    post: async () => { writes++; return { ok: false, json: async () => ({ message: '用户取消授权' }) }; },
    showError: message => errors.push(message),
  });
  vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
  await context.doctor.showDoctor({ auto: true });
  assert.equal(nodes.get('#doctor-modal').hidden, false);
  assert.deepEqual(errors, ['用户取消授权']);
  await context.doctor.showDoctor({ auto: true });
  assert.equal(writes, 1);
});


test('终端停止后清空显示，未启动保持空框，重新启动和失败时展示对应日志', async () => {
  let data = { workspace: '/work', source: 'panel', pid: 123, lines: ['运行日志'], diagnostics: [], job: null, startup: null };
  const { context, nodes } = harness('../features/terminal/client.mjs', {
    location: { search: '?project=demo&workspace=/work&embedded=1' },
    fetch: async () => ({ ok: true, json: async () => data }),
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(nodes.get('#output').textContent, '运行日志');
  data = { ...data, source: 'none', pid: null };
  await context.refresh();
  assert.equal(nodes.get('#output').textContent, '');
  assert.equal(nodes.get('#notice').hidden, true);
  data = { ...data, lines: [] };
  await context.refresh();
  assert.equal(nodes.get('#output').textContent, '');
  data = { ...data, source: 'panel', pid: 456, lines: ['新运行日志'] };
  await context.refresh();
  assert.equal(nodes.get('#output').textContent, '新运行日志');
  data = { ...data, source: 'none', pid: null, lines: ['启动失败原因'], startup: { stage: 'failed' } };
  await context.refresh();
  assert.equal(nodes.get('#output').textContent, '启动失败原因');
});

test('嵌入终端立即切换日志请求并恢复各项目滚动位置', async () => {
  const requests = [];
  const { document, nodes } = harness('../features/terminal/client.mjs', {
    location: { search: '?project=alpha&workspace=/work&embedded=1' },
    fetch: (url, { signal }) => new Promise(resolve => requests.push({ url, signal, resolve })),
  });
  const output = nodes.get('#output');
  Object.assign(output, { scrollHeight: 1000, clientHeight: 200, scrollTop: 0 });
  const select = name => document.listeners['cafe-terminal-project']({ detail: name, preventDefault() {} });
  const respond = async (index, text) => {
    requests[index].resolve({ ok: true, json: async () => ({ source: 'panel', lines: [text] }) });
    await new Promise(resolve => setImmediate(resolve));
  };
  select('beta');
  assert.equal(requests[0].signal.aborted, true);
  assert.match(requests[1].url, /logs\/beta/);
  await respond(0, '旧日志');
  assert.equal(output.textContent, '');
  await respond(1, 'beta 日志');
  assert.equal(output.scrollTop, 1000);
  output.scrollTop = 125;
  select('alpha');
  await respond(2, 'alpha 日志');
  select('beta');
  await respond(3, 'beta 新日志');
  assert.equal(output.scrollTop, 125);
  assert.equal(output.textContent, 'beta 新日志');
});

test('停止进度和成功只通过 Toast 提示，不占据终端上方状态行', async () => {
  const notices = [];
  const { context, nodes } = harness('../features/projects/client.mjs', {
    showInfo: message => notices.push(message),
    post: async () => ({ ok: true, json: async () => ({ message: '已停止本地服务' }) }),
  });
  vm.runInContext("selected='demo'; snapshot={workspace:'/work'}; render=()=>{}; load=async()=>{};", context);
  await context.projectAction('stop', '正在停止本地服务…');
  assert.deepEqual(notices, ['正在停止本地服务…', '已停止本地服务']);
  assert.equal(nodes.get('#status').textContent, '');
});


test('启动进度仅用 Toast，同一持续状态轮询去重，下一次启动可再次提示', () => {
  const notices = [];
  const { context, nodes } = harness('../features/projects/client.mjs', { showInfo: text => notices.push(text) });
  vm.runInContext("selected='demo'; snapshot={workspace:'/work'};", context);
  const waiting = { stage: 'waiting', message: 'Node v22.23.2 · 启动命令已提交，正在等待本地服务和 Whistle 接管…' };
  context.notifyStartup(waiting);
  context.notifyStartup(waiting);
  assert.deepEqual(notices, [waiting.message]);
  context.notifyStartup({ stage: 'ready' });
  context.notifyStartup(waiting);
  assert.equal(notices.length, 2);
  context.setStatus('正在启动服务…', 'busy');
  assert.equal(nodes.get('#status').textContent, '');
  assert.equal(notices.at(-1), '正在启动服务…');
});


test('启停共用按钮，运行后直接停止，停止成功后恢复启动，不新增确认', async () => {
  let active = false;
  const actions = [];
  const { context, nodes } = harness('../features/projects/client.mjs', {
    fetch: async () => ({ ok: true, json: async () => ({ workspace: '/work', proxyEnabled: true,
      projects: [{ name: 'demo', active, canStop: active, deps: { status: 'ready' }, url: 'http://localhost/' }] }) }),
    post: async path => {
      actions.push(path);
      active = !path.includes('/stop/');
      return { ok: true, json: async () => ({ message: '已提交' }) };
    },
    confirmAction: () => { throw new Error('停止不需要确认'); },
  });
  await context.load();
  const button = nodes.get('#start');
  assert.equal(button.textContent, '启动服务');
  assert.equal(nodes.get('#restart-service').hidden, true);
  assert.equal(nodes.get('#restart-service').disabled, true);
  await button.click();
  assert.equal(button.textContent, '停止服务');
  assert.equal(button.dataset.action, 'stop');
  assert.equal(button.disabled, false);
  assert.equal(nodes.get('#restart-service').hidden, false);
  await nodes.get('#restart-service').click();
  assert.equal(button.textContent, '停止服务');
  await button.click();
  assert.equal(button.textContent, '启动服务');
  assert.equal(button.dataset.action, 'start');
  assert.equal(nodes.get('#restart-service').hidden, true);
  assert.equal(nodes.get('#restart-service').disabled, true);
  assert.deepEqual(actions, ['./api/start/demo', './api/restart-service/demo', './api/stop/demo']);
});


test('首次体检等待系统代理完成后自动复检，不需要手动重试', async () => {
  let reads = 0;
  const { context, nodes } = harness('../features/doctor/client.mjs', {
    window: { cafeDesktop: true, addEventListener() {} },
    setTimeout: callback => callback(),
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, checks: [], proxyMode: 'system', proxyPending: ++reads < 3 }) }),
  });
  vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
  await context.doctor.showDoctor({ auto: true });
  assert.equal(reads, 3);
  assert.equal(nodes.get('#doctor-modal').hidden, true);
});

test('关闭首次体检后停止等待，不继续发起证书授权', async () => {
  let reads = 0, writes = 0;
  const { context, nodes } = harness('../features/doctor/client.mjs', {
    window: { cafeDesktop: true, addEventListener() {} },
    setTimeout: callback => { nodes.get('#doctor-modal').hidden = true; callback(); },
    fetch: async () => { reads++; return { ok: true, json: async () => ({ ok: false, proxyPending: true, proxyMode: 'system',
      checks: [{ id: 'ca', label: 'CA', status: 'warn', fix: 'install-ca' }] }) }; },
    post: () => { writes++; throw new Error('关闭后不应请求授权'); },
  });
  vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
  await context.doctor.showDoctor({ auto: true });
  assert.equal(reads, 1);
  assert.equal(writes, 0);
});

for (const outcome of ['success', 'cancelled', 'disconnected', 'rejected']) {
  test(`recovery click reaches backend and records a fresh intent: ${outcome}`, async t => {
    const fs = require('node:fs');
    const stateDir = fs.mkdtempSync(join(require('node:os').tmpdir(), 'cafe-recovery-'));
    t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
    const statusFile = join(stateDir, 'proxy-mode-status.json');
    fs.writeFileSync(join(stateDir, 'proxy-mode'), 'system\n');
    fs.writeFileSync(statusFile, JSON.stringify({ error: 'old error', pending: false }));
    const http = { authorized: () => outcome !== 'rejected', json: (res, status, data) => Object.assign(res, { status, data }) };
    const mode = vm.createContext({ process: { platform: 'darwin' }, module: { exports: {} }, require(name) {
      if (name.startsWith('node:')) return require(name);
      if (name.endsWith('/store.cjs')) return { stateDir };
      if (name.endsWith('/http.cjs')) return http;
      throw new Error(name);
    } });
    vm.runInContext(readFileSync(require.resolve('../features/system-proxy/mode.cjs'), 'utf8'), mode);
    const server = vm.createContext({ module: { exports: {} }, require(name) {
      if (name.startsWith('node:')) return require(name);
      if (name.endsWith('/http.cjs')) return http;
      if (name.endsWith('/mode.cjs')) return mode.module.exports;
      if (name.endsWith('/readiness.cjs')) return { ensureRecoveryReady: async () => {} };
      return {};
    } });
    vm.runInContext(readFileSync(require.resolve('../features/doctor/server.cjs'), 'utf8'), server);
    let calls = 0, loads = 0, finishPost;
    const errors = [];
    const { context, nodes } = harness('../features/doctor/client.mjs', {
      showError: message => errors.push(message),
      fetch: async () => {
        const status = mode.module.exports.modeSnapshot().status;
        const ready = status.mode === 'system' && !status.error && !status.pending;
        return { ok: true, json: async () => ({ ok: ready, proxyMode: 'system', proxyPending: status.pending === true,
          checks: [{ id: 'proxy', label: 'Whistle proxy', status: ready ? 'ok' : 'warn', detail: status.error || '',
            fix: !ready && !status.pending ? 'system-proxy' : '' }] }) };
      },
      post: async route => {
        calls++; assert.equal(route, './api/fix/system-proxy');
        const response = {};
        await server.module.exports.fix({}, response, 'system-proxy');
        if (outcome !== 'rejected') {
          assert.equal(fs.readFileSync(join(stateDir, 'proxy-mode'), 'utf8'), 'system\n');
          const pending = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
          assert.equal(pending.error, null);
          assert.equal(pending.pending, true);
          await new Promise(resolve => { finishPost = resolve; });
          // Simulate the desktop monitor's eventual result; no OS settings touched.
          fs.writeFileSync(statusFile, JSON.stringify(outcome === 'success'
            ? { mode: 'system', pending: false, error: null }
            : { mode: null, pending: false, error: outcome }));
        }
        return { ok: response.status === 200, json: async () => response.data };
      },
    });
    context.recordLoad = () => { loads++; };
    vm.runInContext('globalThis.doctor = bindDoctor({ load: recordLoad });', context);
    await context.doctor.showDoctor();
    const button = nodes.get('#doctor-list').children[0].children.at(-1);
    const click = button.click();
    if (outcome !== 'rejected') {
      while (!finishPost) await new Promise(resolve => setImmediate(resolve));
      await button.click();
      assert.equal(calls, 1);
      finishPost();
    }
    await click;
    const check = nodes.get('#doctor-list').children[0];
    if (outcome === 'success') {
      assert.equal(check.children[0].textContent, '正常');
      assert.equal(check.children.some(item => item.type === 'button'), false);
    } else if (outcome !== 'rejected') {
      assert.equal(check.children[0].textContent, '注意');
      assert.equal(check.children.at(-1).type, 'button');
      assert.notEqual(check.children[0].textContent, '正常');
    } else {
      assert.equal(errors.length, 1);
      assert.equal(JSON.parse(fs.readFileSync(statusFile, 'utf8')).error, 'old error');
    }
    assert.equal(calls, 1);
    assert.equal(loads, outcome === 'rejected' ? 0 : 1);
  });
}

test('doctor refresh retains findings while pending and on failure, then replaces them on success', async () => {
  let resolveRead, rejectRead;
  const { context, nodes } = harness('../features/doctor/client.mjs', {
    fetch: () => new Promise((resolve, reject) => { resolveRead = resolve; rejectRead = reject; }),
  });
  vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
  const list = nodes.get('#doctor-list');
  let request = context.doctor.showDoctor();
  assert.equal(list.inert, true);
  resolveRead({ ok: true, json: async () => ({ ok: true, checks: [{ id: 'proxy', label: 'first', status: 'ok' }] }) });
  await request;
  const first = list.children[0];
  request = nodes.get('#rerun-doctor').click();
  assert.equal(list.children[0], first);
  assert.equal(list.inert, true);
  rejectRead(new Error('inspection failed'));
  await request;
  assert.equal(list.children[0], first);
  assert.equal(list.inert, false);
  request = nodes.get('#doctor').click();
  assert.equal(list.children[0], first);
  resolveRead({ ok: true, json: async () => ({ ok: true, checks: [{ id: 'proxy', label: 'second', status: 'ok' }] }) });
  await request;
  assert.notEqual(list.children[0], first);
  assert.equal(list.inert, false);
});

for (const statuses of [[], ['fail', 'warn', 'unknown']]) {
  test(`manual doctor rerun reports actual findings via Toast: ${statuses.join(',') || 'healthy'}`, async () => {
    const messages = [];
    const { context, nodes } = harness('../features/doctor/client.mjs', {
      showInfo: message => messages.push(message),
      fetch: async () => ({ ok: true, json: async () => ({ ok: !statuses.length,
        checks: statuses.map(status => ({ id: status, label: status, status })) }) }),
    });
    vm.runInContext('globalThis.doctor = bindDoctor({ load: async () => {} });', context);
    await context.doctor.showDoctor();
    assert.equal(messages.length, 0);
    await nodes.get('#rerun-doctor').click();
    assert.equal(messages.length, 1);
    if (!statuses.length) assert.match(messages[0], /全部正常/);
    else {
      assert.match(messages[0], /1 项异常/);
      assert.match(messages[0], /1 项需注意/);
      assert.match(messages[0], /1 项待确认/);
      assert.doesNotMatch(messages[0], /全部正常/);
    }
  });
}
for (const ok of [true, false]) {
  test(`cleanup Toast reflects server outcome: ${ok}`, async () => {
    const infos = [], errors = [];
    const { context, nodes } = harness('../features/cleanup/client.mjs', {
      confirmAction: async () => true,
      showInfo: text => infos.push(text), showError: text => errors.push(text),
      post: async () => ({ ok, json: async () => ({ message: ok ? '没有可清理的文件' : '仍有服务运行' }) }),
    });
    vm.runInContext('bindCleanup({load: async () => {}})', context);
    await nodes.get('#cleanup').click();
    assert.deepEqual(infos, ok ? ['没有可清理的文件'] : []);
    assert.deepEqual(errors, ok ? [] : ['仍有服务运行']);
    assert.equal(nodes.get('#cleanup').disabled, false);
  });
}
