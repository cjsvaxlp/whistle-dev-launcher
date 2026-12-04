const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const vm = require('node:vm');
const { projectPageUrl } = require('../shared/config/config.cjs');

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: workspace is explicitly selected, persisted and restored`, t => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'cafe-workspace-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const context = { module: { exports: {} }, __dirname: dir,
      process: { platform, env: { CAFE_STATE_DIR: dir } },
      require: name => name === 'node:os' ? { homedir: () => dir } : require(name) };
    vm.runInNewContext(fs.readFileSync(join(__dirname, '../features/workspace/store.cjs'), 'utf8'), context);
    const { readWorkspace } = context.module.exports;
    assert.equal(readWorkspace(), '');
    fs.writeFileSync(join(dir, 'workspace'), join(dir, 'chosen-project') + '\n');
    assert.equal(readWorkspace(), join(dir, 'chosen-project'));
  });

  test(`${platform}: project links use the default browser without a separate profile or global proxy`, async () => {
    const calls = [];
    const context = { module: { exports: {} }, process: { platform }, require: name => {
      if (name === 'node:child_process') return { execFile(command, args, options, callback) {
        calls.push({ command, args, options }); callback(null, '', '');
      } };
      if (name.endsWith('/config.cjs')) return { isWindows: platform === 'win32', POWERSHELL: 'powershell.exe', tools: '/tools',
        entryUrl: 'https://cloudgametest2.migufun.com:18443/cybercafe-power/',
        projectPageUrl: project => `https://cloudgametest2.migufun.com:18443/cybercafe-${project}/` };
      if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (response, status, data) => Object.assign(response, { status, data }) };
      if (name.endsWith('/store.cjs')) return { listProjects: () => ['demo'] };
      if (name.endsWith('/launcher.cjs')) return require('../features/terminal/launcher.cjs');
      return require(name);
    } };
    vm.runInNewContext(fs.readFileSync(join(__dirname, '../features/browser/server.cjs'), 'utf8'), context);
    const response = {};
    await context.module.exports.openBrowser({}, response, new URL('http://localhost/'), ['', 'demo']);
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    const launch = calls[0];
    const script = platform === 'win32' ? Buffer.from(launch.args.at(-1), 'base64').toString('utf16le') : launch.args.join(' ');
    assert.ok(script.includes('https://cloudgametest2.migufun.com:18443/cybercafe-demo/'));
    assert.doesNotMatch(script, /--proxy-server|--user-data-dir|chrome\.exe/);
    if (platform === 'win32') {
      assert.equal(launch.options.windowsHide, true);
      assert.match(script, /Start-Process/);
    }
  });
}

// Exercise the injected adapter without touching a business checkout or issuing login requests.
function portalAdapterFixture({ forceChangePassword = 0, returnCode = '000000', enabled = true, dialog = false, hash = '#/freeLogin', project = 'store', targetUrl = '', buttonLabel = '门店运营模块', profile = true, polling = false, portalRoot = null, origin = 'https://cloudgametest2.migufun.com:18443' } = {}) {
  const timers = new Map();
  const listeners = new Map();
  const observed = [];
  let requests = 0;
  let nextTimer = 0;
  let clicked = 0;
  let attempted = false;
  const redirects = [];
  let cancelled = false;
  class XHR {
    open(...args) { this.args = args; return 'original'; }
    addEventListener(name, callback) { this[name] = callback; }
  }
  const originalOpen = XHR.prototype.open;
  const button = {
    textContent: buttonLabel, disabled: !enabled, hidden: false,
    getClientRects: () => [1], getAttribute: () => null,
    click() { clicked++; },
  };
  const window = {
    __cafeReturn: {
      read: () => cancelled ? null : ({ project, url: targetUrl || ('https://cloudgametest2.migufun.com:18443/cybercafe-' + project + '/#/merchant/store/list') }),
      cancel() { cancelled = true; },
      beginExchange() { if (attempted) return false; attempted = true; return true; },
    },
    addEventListener(type, callback) { listeners.set(type, callback); },
    removeEventListener(type) { listeners.delete(type); },
    ...(polling ? { fetch: async () => { requests++; return { status: 401, clone: () => ({ json: async () => ({ returnCode: '070008' }) }) }; } } : {}),
  };
  const document = {
    addEventListener() {}, removeEventListener() {},
    querySelector(selector) { return selector === '.business-portal' ? portalRoot : null; },
    querySelectorAll(selector) {
      return selector.includes('service-entry') ? [button] : dialog ? [{ hidden: false, getClientRects: () => [1] }] : [];
    },
  };
  const context = {
    window, document, XMLHttpRequest: XHR, URL,
    AbortController,
    location: { origin, pathname: '/cybercafe-power/', href: 'https://cloudgametest2.migufun.com:18443/cybercafe-power/' + hash, hash, replace: value => redirects.push(value) },
    MutationObserver: class { observe(target, options) { observed.push({ target, options }); } disconnect() {} },
    setTimeout(callback, delay) { timers.set(++nextTimer, { callback, delay }); return nextTimer; },
    clearTimeout(id) { timers.delete(id); },
    setInterval(callback, delay) { timers.set(++nextTimer, { callback, delay }); return nextTimer; },
    clearInterval(id) { timers.delete(id); },
  };
  vm.runInNewContext(fs.readFileSync(join(__dirname, '../../business/navigation/portal.js'), 'utf8'), context);
  if (profile) {
    const xhr = new XHR();
    assert.equal(xhr.open('POST', '/cybercafe-ruiyun-api/cmsapi/v2/street/account/profile'), 'original');
    xhr.status = 200;
    xhr.responseType = 'json';
    xhr.response = { returnCode, resultData: { forceChangePassword } };
    xhr.loadend?.();
  }
  for (const [id, timer] of [...timers]) if (timer.delay === 0) { timers.delete(id); timer.callback(); }
  return { get clicked() { return clicked; }, attempted, restored: XHR.prototype.open === originalOpen, redirects, timers, context, listeners, observed, requests: () => requests };
}

test('门户运行时适配仅在已有校验成功后触发原模块入口，并恢复观察包装', () => {
  const result = portalAdapterFixture();
  assert.equal(result.clicked, 1);
  assert.equal(result.attempted, true);
  assert.equal(result.restored, true);
});

test('登录后停在门户 amsportal 时也会自动进入目标模块', () => {
  const result = portalAdapterFixture({ hash: '#/amsportal' });
  assert.equal(result.clicked, 1);
  assert.equal(result.attempted, true);
  assert.equal(result.restored, true);
});

test('store 入口落到门店商品列表，登录后返回该页', () => {
  const url = new URL(projectPageUrl('store'));
  assert.equal(url.pathname, '/cybercafe-store/');
  assert.equal(url.hash, '#/merchant/store/list');
  assert.equal(url.searchParams.get('__cafe_return'), '/cybercafe-store/#/merchant/store/list');

  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-store/#/merchant/store/list';
  const page = returnPage(origin + '/cybercafe-store/?__cafe_return=' + encodeURIComponent(target) + '#/login');
  page.location.hash = '/home';
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + target]);
});

test('门户校验失败、强制改密、弹窗及禁用入口不触发自动进入', () => {
  for (const options of [{ returnCode: '070008' }, { forceChangePassword: 1 }, { dialog: true }, { enabled: false }]) {
    const result = portalAdapterFixture(options);
    assert.equal(result.clicked, 0);
    assert.equal(result.attempted, false);
  }
});

function returnPage(href, values = new Map(), name = '', referrer = '', targets = {}, cookie = '', localValues = new Map()) {
  const events = new Map();
  const redirects = [];
  const routeTimers = new Map();
  let nextTimer = 0;
  class Storage {
    getItem(key) { return values.get(key) ?? null; }
    setItem(key, value) { values.set(key, String(value)); }
    removeItem(key) { values.delete(key); }
    clear() { values.clear(); }
  }
  const sessionStorage = new Storage();
  const location = new URL(href);
  location.replace = value => redirects.push(value);
  const history = {
    state: null,
    pushState(state, title, url) { location.href = new URL(url, location).href; },
    replaceState(state, title, url) { location.href = new URL(url, location).href; },
  };
  const window = { name, Storage, sessionStorage, localStorage: { getItem: key => localValues.get(key) ?? null }, __cafeLoginTargets: targets, setTimeout: callback => { routeTimers.set(++nextTimer, callback); return nextTimer; }, clearTimeout(id) { routeTimers.delete(id); },
    addEventListener(type, callback) { events.set(type, callback); }, removeEventListener(type) { events.delete(type); } };
  window.top = window.self = window;
  const documentEvents = new Map();
  let cookieValue = cookie;
  const document = {
    addEventListener(name, callback) { documentEvents.set(name, callback); },
    removeEventListener(name) { documentEvents.delete(name); }, referrer,
    get cookie() { return cookieValue; },
    set cookie(value) {
      const pair = String(value).split(';')[0];
      const index = pair.indexOf('=');
      const name = index < 0 ? pair : pair.slice(0, index);
      if (name === 'cafe_project') cookieValue = pair;
    },
  };
  const originalClear = Storage.prototype.clear;
  vm.runInNewContext(fs.readFileSync(join(__dirname, '../../business/navigation/return.js'), 'utf8'), { window, location, history, document, URL, Date });
  return { window, location, history, redirects, events, sessionStorage, originalClear, documentEvents,
    flushRouteTimers() { const callbacks = [...routeTimers.values()]; routeTimers.clear(); for (const callback of callbacks) callback(); } };
}

test('登录跨页面后 window.name 丢失、会话被清理，仍返回原深链接，取消跟踪后清除临时记录', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-hub/#/enterprise/detail?id=42';
  const values = new Map([['business-token', 'old']]);
  const first = returnPage(origin + '/cybercafe-hub/?__cafe_return=' + encodeURIComponent(target) + '#/login', values);
  first.sessionStorage.clear();
  assert.equal(values.has('business-token'), false);
  assert.equal(values.has('__cafe_return_state'), true);
  const next = returnPage(origin + '/cybercafe-hub/#/login', values, '');
  assert.equal(next.window.__cafeReturn.read().url, origin + target);
  next.location.hash = '/enterprise/manage';
  next.events.get('hashchange')();
  assert.deepEqual(next.redirects, [origin + target]);
  next.window.__cafeReturn.cancel();
  assert.equal(values.has('__cafe_return_state'), false);
  assert.equal(next.window.Storage.prototype.clear, next.originalClear);
});

test('普通页面不注入回跳，过期记录不能触发跳转', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const plain = returnPage(origin + '/cybercafe-hub/#/login');
  assert.equal(plain.window.__cafeReturn, undefined);
  assert.equal(plain.window.Storage.prototype.clear, plain.originalClear);
  const values = new Map([['__cafe_return_state', JSON.stringify({ url: origin + '/cybercafe-hub/#/enterprise/detail', expiresAt: Date.now() - 1 })]]);
  const expired = returnPage(origin + '/cybercafe-hub/#/enterprise/manage', values);
  assert.equal(expired.window.__cafeReturn, undefined);
  assert.equal(values.size, 0);
  assert.deepEqual(expired.redirects, []);
});

for (const project of ['store', 'hub']) {
  test(`${project}: 工具入口后的实际业务路径随导航更新，登录后恢复最新路径及参数`, () => {
    const origin = 'https://cloudgametest2.migufun.com:18443';
    const base = `/cybercafe-${project}/`;
    const page = returnPage(origin + base + '?__cafe_return=' + encodeURIComponent(base + '#/noPower') + '#/noPower');
    page.location.hash = '/home';
    page.events.get('hashchange')();
    const expected = origin + base + '?view=compact#/merchant/store/list?page=3';
    page.location.href = expected;
    page.events.get('hashchange')();
    assert.equal(page.window.__cafeReturn.read().url, expected);
    page.location.hash = '/login';
    page.events.get('hashchange')();
    page.sessionStorage.clear();
    page.location.hash = '/home';
    page.events.get('hashchange')();
    assert.deepEqual(page.redirects, [expected]);
  });
}


test('newcms 打开指定商品列表并携带登录回跳目标', () => {
  const url = new URL(projectPageUrl('newcms'));
  assert.equal(url.pathname, '/cybercafe-newcms/');
  assert.equal(url.hash, '#/bercafe/product/productlist');
  assert.equal(url.searchParams.get('__cafe_return'),
    '/cybercafe-newcms/#/bercafe/product/productlist');
});

test('cms 打开指定商品列表并携带登录回跳目标', () => {
  const url = new URL(projectPageUrl('cms'));
  assert.equal(url.pathname, '/cybercafe-cms/');
  assert.equal(url.hash, '#/businessManagement/product/productList');
  assert.equal(url.searchParams.get('__cafe_return'),
    '/cybercafe-cms/#/businessManagement/product/productList');
});

test('CMS 登录完成后从 cms 交接到 newcms 登录态初始化页', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-newcms/#/bercafe/product/productlist';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.sessionStorage.setItem('Token_berCafe', 'cms-session');
  page.location.href = origin + '/cybercafe-cms/#/home';
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + '/cybercafe-newcms/#/noPower']);
  assert.equal(page.window.__cafeReturn.read().url, origin + target);
});

test('CMS 登录后被统一门户重定向到 power/amsportal 时回到 CMS 商品列表', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-cms/#/businessManagement/product/productList';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.location.href = origin + '/cybercafe-power/#/amsportal';
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + target]);
});

test('CMS 登录后被统一门户重定向到 power/amsportal 时先初始化 newcms 登录态', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-newcms/#/bercafe/product/productlist';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.sessionStorage.setItem('Token_berCafe', 'cms-session');
  page.location.href = origin + '/cybercafe-power/#/amsportal';
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + '/cybercafe-newcms/#/noPower']);
});


test('newcms 只有 CMS 登录态时复用业务初始化，不重登或直接进入商品列表', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const values = new Map([['Token_berCafe', 'cms-session']]);
  const page = returnPage(projectPageUrl('newcms'), values);
  assert.deepEqual(page.redirects, [origin + '/cybercafe-newcms/#/noPower']);
  assert.equal(values.has('cybercafe_newcms_user'), false, '工具不写业务登录态');
  const initialized = returnPage(origin + '/cybercafe-newcms/#/noPower', values, page.window.name);
  assert.equal(initialized.redirects.length, 0, '等待业务页面初始化及权限检查');
  initialized.sessionStorage.setItem('cybercafe_newcms_user', JSON.stringify({ userinfo_newCms: { token: 'cms-session' } }));
  initialized.location.href = origin + '/cybercafe-newcms/#/authorized-home';
  initialized.events.get('hashchange')();
  assert.deepEqual(initialized.redirects, [origin + '/cybercafe-newcms/#/bercafe/product/productlist']);
});

test('CMS 未真正登录时不交接 newcms，损坏的 newcms 登录态进入 CMS 测试登录', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-newcms/#/bercafe/product/productlist';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.location.href = origin + '/cybercafe-cms/#/home';
  page.events.get('hashchange')();
  assert.equal(page.redirects.length, 0);
  const invalid = returnPage(projectPageUrl('newcms'), new Map([['cybercafe_newcms_user', '{invalid']]));
  assert.deepEqual(invalid.redirects, [origin + '/cybercafe-cms/#/testLogin']);
});

test('普通 store referrer 不激活工具回跳', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-store/#/merchant/store/list';
  const page = returnPage(origin + '/cybercafe-power/#/amsportal', new Map(), '',
    origin + '/cybercafe-store/', { store: target });
  assert.equal(page.window.__cafeReturn, undefined);
});

test('普通 hub referrer 不激活工具回跳', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-hub/#/enterprise/manage';
  const page = returnPage(origin + '/cybercafe-power/#/amsportal', new Map(), '',
    origin + '/cybercafe-hub/#/enterprise/manage', { hub: target });
  assert.equal(page.window.__cafeReturn, undefined);
});


test('仅有项目 cookie 不激活工具回跳', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-store/#/merchant/store/list';
  const page = returnPage(origin + '/cybercafe-power/#/amsportal', new Map(), '', '',
    { store: target }, 'cafe_project=cybercafe-store');
  assert.equal(page.window.__cafeReturn, undefined);
});


test('open 入口登录后返回 open 实例管理页', () => {
  const url = new URL(projectPageUrl('open'));
  assert.equal(url.pathname, '/cybercafe-power/');
  assert.equal(url.hash, '#/amsportal');
  assert.equal(url.searchParams.get('__cafe_return'), '/cybercafe-open/#/resource/instance');
});

test('power 入口登录后返回 power 资源页', () => {
  const url = new URL(projectPageUrl('power'));
  assert.equal(url.pathname, '/cybercafe-power/');
  assert.equal(url.hash, '#/amsportal');
  assert.equal(url.searchParams.get('__cafe_return'), '/cybercafe-power/#/resource/system/server');
});

for (const hash of ['#/freeLogin', '#/amsportal']) {
  for (const buttonLabel of ['云网吧接入服务', '云网吧服务模块']) {
    test(`hub 门户 ${hash} 识别 ${buttonLabel}，触发原入口完成交换`, () => {
      const result = portalAdapterFixture({ project: 'hub', targetUrl: 'https://cloudgametest2.migufun.com:18443/cybercafe-hub/#/enterprise/manage', hash, buttonLabel });
      assert.equal(result.clicked, 1);
      assert.equal(result.attempted, true);
      assert.deepEqual(result.redirects, []);
    });
  }
}

test('hub 新名称入口未登录、无权限或强制改密时不自动点击', () => {
  for (const restriction of [{ profile: false }, { enabled: false }, { forceChangePassword: 1 }, { dialog: true }]) {
    const result = portalAdapterFixture({ project: 'hub', buttonLabel: '云网吧接入服务', ...restriction });
    assert.equal(result.clicked, 0);
  }
});

test('hub 未登录进入 hub/freeLogin 时转到 power/amsportal', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-hub/#/enterprise/manage';
  const page = returnPage(origin + '/cybercafe-hub/?__cafe_return=' + encodeURIComponent(target) + '#/freeLogin');
  assert.deepEqual(page.redirects, [origin + '/cybercafe-power/#/amsportal']);
});

test('门户已经交换登录态后允许 hub/freeLogin 初始化，不再次退回门户', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-hub/#/enterprise/manage';
  const values = new Map();
  const portal = returnPage(origin + '/cybercafe-power/?__cafe_return=' + encodeURIComponent(target) + '#/amsportal', values);
  assert.equal(portal.window.__cafeReturn.beginExchange('hub'), true);
  const hub = returnPage(origin + '/cybercafe-hub/#/freeLogin', values, portal.window.name);
  assert.deepEqual(hub.redirects, []);
  hub.location.href = origin + '/cybercafe-hub/#/authorized-home';
  hub.events.get('hashchange')();
  assert.deepEqual(hub.redirects, [origin + target]);
});

test('hub 已有业务登录态时不被工具送回 power 登录入口', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-hub/#/enterprise/manage';
  const local = new Map([['userinfo_hub', JSON.stringify({ token: 'hub-session' })]]);
  const page = returnPage(origin + '/cybercafe-hub/?__cafe_return=' + encodeURIComponent(target) + '#/freeLogin', new Map(), '', '', {}, '', local);
  assert.deepEqual(page.redirects, []);
  page.location.href = origin + '/cybercafe-hub/#/authorized-home';
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + target]);
});


test('power 登录后通过算力管理模块完成会话交换', () => {
  const target = 'https://cloudgametest2.migufun.com:18443/cybercafe-power/#/resource/system/server';
  const result = portalAdapterFixture({ project: 'power', targetUrl: target, hash: '#/amsportal', buttonLabel: '算力管理模块v2.0' });
  assert.equal(result.clicked, 1);
  assert.equal(result.redirects.length, 0);
});


test('service 从 power 门户启动时带项目标记，避免复用 power 标签页', () => {
  const url = new URL(projectPageUrl('service'));
  assert.equal(url.pathname, '/cybercafe-power/');
  assert.equal(url.searchParams.get('__cafe_project'), 'service');
  assert.equal(url.searchParams.get('__cafe_return'), '/cybercafe-service/#/project/view/list');
});

test('power 登录页优先按 __cafe_project 标记恢复项目配置', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-service/#/project/view/list';
  const page = returnPage(origin + '/cybercafe-power/?__cafe_project=service#/amsportal', new Map(), '', '', {
    service: target,
  });
  assert.equal(page.window.__cafeReturn.read().url, origin + target);
});


test('profile 补查只在 power 登录入口执行，最多 40 次且不残留定时器', async () => {
  const page = portalAdapterFixture({ profile: false, polling: true });
  for (let i = 0; i < 45; i++) {
    const entry = [...page.timers].find(([, timer]) => timer.delay === 1200);
    if (!entry) break;
    page.timers.delete(entry[0]);
    await entry[1].callback();
  }
  assert.equal(page.requests(), 40);
  assert.equal([...page.timers.values()].some(timer => timer.delay === 1200 || timer.delay === 5000), false);
  page.context.location.hash = '#/resource/system/server';
  page.listeners.get('hashchange')();
  assert.equal(page.timers.size, 0);
  for (const options of [{ hash: '#/resource/system/server' }, { origin: 'https://example.com' }]) {
    const ordinary = portalAdapterFixture({ profile: false, polling: true, ...options });
    assert.equal(ordinary.requests(), 0);
    assert.equal(ordinary.timers.size, 0);
    assert.equal(ordinary.restored, true);
  }
});

test('profile 成功后立即清除补查定时器', () => {
  const page = portalAdapterFixture({ polling: true });
  assert.equal([...page.timers.values()].some(timer => timer.delay === 1200), false);
});


test('门户属性监听只覆盖门户节点，父节点仅监听直接增删', () => {
  const parent = {};
  const portal = { parentNode: parent };
  const page = portalAdapterFixture({ profile: false, portalRoot: portal });
  assert.equal(page.observed.length, 2);
  assert.equal(page.observed[0].target, portal);
  assert.equal(page.observed[0].options.attributes, true);
  assert.equal(page.observed[1].target, parent);
  assert.equal(page.observed[1].options.subtree, undefined);
  assert.equal(page.observed[1].options.attributes, undefined);
});

test('登录脚本入口仅在测试域名、顶层工具标签页载入资源', () => {
  for (const file of ['return.html', 'portal.html']) {
    const source = fs.readFileSync(join(__dirname, '../../business/navigation/', file), 'utf8').replace(/^<script>\s*/, '').replace(/<\/script>\s*$/, '');
    for (const active of [false, true]) {
      const writes = [];
      const window = { name: '' }; window.top = window.self = window;
      const location = { origin: 'https://cloudgametest2.migufun.com:18443', search: active ? '?__cafe_return=x' : '' };
      const context = { window, location, document: { write: value => writes.push(value) }, sessionStorage: { getItem: () => null } };
      vm.runInNewContext(source, context);
      assert.equal(writes.length, active ? 1 : 0);
      writes.length = 0;
      location.origin = 'https://example.com';
      vm.runInNewContext(source, context);
      assert.equal(writes.length, 0);
    }
  }
});


test('power 普通页面不轮询，之后同页跳到登录入口才启动有限补查', () => {
  const page = portalAdapterFixture({ profile: false, polling: true, hash: '#/resource/system/server' });
  assert.equal(page.timers.size, 0);
  page.context.location.hash = '#/amsportal';
  page.listeners.get('hashchange')();
  assert.equal([...page.timers.values()].filter(timer => timer.delay === 1200).length, 1);
  assert.equal(page.requests(), 0);
});

for (const project of ['cms', 'newcms']) {
  for (const authenticated of [false, true]) {
    test(`${project}: project entry ${authenticated ? 'keeps authenticated target' : 'opens test login and retains target'}`, () => {
      const url = projectPageUrl(project);
      const values = new Map();
      if (authenticated) values.set(project === 'cms' ? 'Token_berCafe' : 'cybercafe_newcms_user',
        project === 'cms' ? 'session-token' : JSON.stringify({ userinfo_newCms: { token: 'session-token' } }));
      const page = returnPage(url, values);
      assert.equal(page.redirects.length, authenticated ? 0 : 1);
      if (!authenticated) assert.equal(page.redirects[0], 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin');
      assert.equal(page.window.__cafeReturn.read().project, project);
    });
  }
}


test('store 主动点击标题返回门户清除工具回跳，普通点击保留登录恢复', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const values = new Map([['business-token', 'keep']]);
  const page = returnPage(projectPageUrl('store'), values);
  const handler = page.documentEvents.get('click');
  handler({ target: { closest: () => null } });
  assert.equal(page.window.__cafeReturn.read().project, 'store');
  handler({ target: { closest: selector => selector === '.header .logo' ? {} : null } });
  assert.equal(page.window.__cafeReturn.read(), null);
  assert.equal(values.has('__cafe_return_state'), false);
  assert.equal(values.get('business-token'), 'keep');
  assert.equal(page.documentEvents.has('click'), false);
  const portal = returnPage(origin + '/cybercafe-power/#/freeLogin', values, page.window.name);
  assert.equal(portal.window.__cafeReturn, undefined);
  assert.deepEqual(page.redirects, []);
});

test('CMS does not treat a non-login route as authenticated before its token exists', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-cms/#/businessManagement/product/productList';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.location.hash = '/businessManagement/home';
  for (let i = 0; i < 30; i++) page.events.get('hashchange')();
  assert.deepEqual(page.redirects, []);
  assert.equal(page.sessionStorage.getItem('Token_berCafe'), null);
});

test('CMS authorized return is attempted once and stops when the business rejects its target', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-cms/#/businessManagement/product/productList';
  const values = new Map();
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin', values);
  page.sessionStorage.setItem('Token_berCafe', 'business-session');
  page.location.hash = '/businessManagement/home';
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + target]);
  const reloaded = returnPage(origin + target, values, page.window.name);
  assert.equal(reloaded.window.__cafeReturn.read(), null);
  for (let i = 0; i < 30; i++) {
    reloaded.location.hash = i % 2 ? '/businessManagement/home' : '/404';
    reloaded.events.get('hashchange')?.();
  }
  assert.deepEqual(reloaded.redirects, []);
  assert.equal(values.get('Token_berCafe'), 'business-session');
});

test('CMS waits for history updates to settle and does not reload solely to remove tool entry parameters', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-cms/#/businessManagement/product/productList';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_project=cms&__cafe_open=entry&__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.sessionStorage.setItem('Token_berCafe', 'business-session');
  page.history.pushState(null, '', '#/businessManagement/home');
  assert.deepEqual(page.redirects, []);
  page.history.replaceState(null, '', '#/businessManagement/product/productList');
  page.flushRouteTimers();
  assert.deepEqual(page.redirects, []);
  assert.equal(page.window.__cafeReturn.read(), null);
  assert.equal(page.sessionStorage.getItem('Token_berCafe'), 'business-session');
});

test('CMS route rejection in the same document cannot restart tool-driven login return', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-cms/#/businessManagement/product/productList';
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin');
  page.sessionStorage.setItem('Token_berCafe', 'business-session');
  page.history.pushState(null, '', '#/businessManagement/home');
  page.flushRouteTimers();
  assert.deepEqual(page.redirects, [origin + target]);
  // The business router rejects the target and chooses its own fallback.
  page.location.hash = '/404';
  page.events.get('hashchange')?.();
  for (let i = 0; i < 100; i++) {
    page.history.replaceState(null, '', i % 2 ? '#/testLogin' : '#/businessManagement/home');
    page.events.get('hashchange')?.();
    page.flushRouteTimers();
  }
  assert.deepEqual(page.redirects, [origin + target]);
  assert.equal(page.window.__cafeReturn.read(), null);
  assert.equal(page.sessionStorage.getItem('Token_berCafe'), 'business-session');
});

function adaptCmsLoginScript(source) {
  const replacements = require('../../business/navigation/cms-login-replacements.json');
  for (const [pattern, value] of Object.entries(replacements)) {
    const end = pattern.lastIndexOf('/');
    source = source.replace(new RegExp(pattern.slice(1, end), pattern.slice(end + 1)), value);
  }
  return source;
}

test('New CMS expired native session still clears credentials but returns to CMS test login and can initialize again', async () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const values = new Map([
    ['cybercafe_newcms_user', JSON.stringify({ userinfo_newCms: { token: 'expired' } })],
    ['Token_berCafe', 'old-cms-token'],
  ]);
  const page = returnPage(projectPageUrl('newcms'), values);
  const before = page.window.__cafeReturn.read().url;
  // An expired response follows the native business logout/clear flow. The
  // adapter only changes its final login URL, never the API result or token.
  const script = adaptCmsLoginScript(`globalThis.expire = async () => {
    sessionStorage.clear();
    location.href = "http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp";
    throw new Error('expired session');
  };`);
  const context = vm.createContext({ window: page.window, location: page.location, sessionStorage: page.sessionStorage });
  vm.runInContext(script, context);
  await assert.rejects(context.expire(), /expired session/);
  assert.equal(page.location.href, origin + '/cybercafe-cms/#/testLogin');
  assert.equal(values.has('cybercafe_newcms_user'), false);
  assert.equal(values.has('Token_berCafe'), false);
  assert.equal(page.window.__cafeReturn.read().url, before);
  const login = returnPage(page.location.href, values, page.window.name);
  login.sessionStorage.setItem('Token_berCafe', 'fresh-business-token');
  login.location.hash = '/authorized-home';
  login.events.get('hashchange')();
  assert.deepEqual(login.redirects, [origin + '/cybercafe-newcms/#/noPower']);
});

for (const quote of ['"', "'", '`']) test(`New CMS login URL adaptation is scoped and does not alter module state: ${quote}`, () => {
  const original = 'http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp';
  const script = adaptCmsLoginScript(`globalThis.portal = ${quote}${original}${quote};`);
  const page = returnPage(projectPageUrl('newcms'), new Map([['cybercafe_newcms_user', JSON.stringify({ userinfo_newCms: { token: 'existing' } })]]));
  const before = page.window.name;
  const context = vm.createContext({ window: page.window });
  vm.runInContext(script, context);
  assert.equal(context.portal, 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin');
  assert.equal(page.window.name, before, 'evaluating a portal constant must not mark login complete');
  const ordinary = vm.createContext({ window: {} });
  vm.runInContext(script, ordinary);
  assert.equal(ordinary.portal, original);
  const cms = returnPage(projectPageUrl('cms'), new Map([['Token_berCafe', 'existing-session']]));
  assert.equal(cms.window.__cafeReturn.loginURL(original), original);
});

test('New CMS returning to test login resets only the old handoff marker, not business authentication', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-newcms/#/bercafe/product/productlist';
  const values = new Map();
  const firstLogin = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin', values);
  firstLogin.sessionStorage.setItem('Token_berCafe', 'old-session');
  firstLogin.location.hash = '/home'; firstLogin.events.get('hashchange')();
  assert.equal(JSON.parse(values.get('__cafe_return_state')).handoff, true);
  const relogin = returnPage(origin + '/cybercafe-cms/#/testLogin', values, firstLogin.window.name);
  relogin.sessionStorage.setItem('Token_berCafe', 'fresh-session');
  relogin.location.hash = '/home'; relogin.events.get('hashchange')();
  assert.deepEqual(relogin.redirects, [origin + '/cybercafe-newcms/#/noPower']);
});

test('CMS login adapter rule matches only CMS and New CMS JavaScript resources', async () => {
  const { buildRule } = await import('../features/proxy/sync.mjs');
  const rule = buildRule(['newcms'], {}).split('\n').find(line => line.includes('cms-login-replacements.json'));
  assert.ok(rule);
  const pattern = rule.split(' ')[0];
  const regex = new RegExp(pattern.slice(1, pattern.lastIndexOf('/')));
  const origin = 'https://cloudgametest2.migufun.com:18443';
  assert.equal(regex.test(origin + '/cybercafe-newcms/assets/index.js?v=1'), true);
  assert.equal(regex.test(origin + '/cybercafe-newcms/src/stores/login.js'), true);
  assert.equal(regex.test(origin + '/cybercafe-cms/index.js'), true);
  for (const resource of ['/cybercafe-power/index.js', '/cybercafe-hub/index.js', '/cybercafe-newcms/config.json', '/cybercafe-newcms/', '/cybercafe-console-api/cmsapi/login/loginOut']) {
    assert.equal(regex.test(origin + resource), false);
  }
});

test('desktop resource collection includes the CMS login adapter for installed apps', { timeout: 60000 }, t => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'cafe navigation resources '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3', [
    join(__dirname, '../../desktop/packaging/resources.py'), '--platform', 'windows', '--output', directory,
  ], { encoding: 'utf8', timeout: 55000 });
  assert.equal(result.status, 0, result.stderr);
  const copied = fs.readFileSync(join(directory, 'business/navigation/cms-login-replacements.json'), 'utf8');
  assert.deepEqual(JSON.parse(copied), require('../../business/navigation/cms-login-replacements.json'));
  assert.ok(fs.existsSync(join(directory, 'business/navigation/cms-session.js')), '安装包必须包含 CMS 登录共享脚本');
  const config = JSON.parse(fs.readFileSync(join(directory, 'business/config.json'), 'utf8'));
  assert.deepEqual(config, require('../../business/config.json'));
  const packaged = require(join(directory, 'business/config.cjs'));
  assert.equal(packaged.entryUrl, require('../../business/config.cjs').entryUrl);
  assert.equal(fs.existsSync(join(directory, 'business/README.md')), false, '配置指南不进入运行资源');
});

for (const toolEntry of [true, false]) for (const ticket of [true, false]) {
  test(`CMS expired session keeps native logout and changes only tool-entry Ticket destination: tool=${toolEntry}, ticket=${ticket}`, async () => {
    const original = 'http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp';
    const values = new Map([['Token_berCafe', 'expired'], ['userinfo_berCafe', '{}'], ['unrelated-session', 'keep']]);
    if (ticket) values.set('Ticket', 'old-4a-ticket');
    const href = toolEntry ? projectPageUrl('cms') : 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/businessManagement/product/productList';
    const page = returnPage(href, values);
    let logouts = 0;
    const pushed = [];
    const script = adaptCmsLoginScript(`globalThis.logout = async () => {
      await loginOut();
      sessionStorage.removeItem('Token_berCafe');
      sessionStorage.removeItem('userinfo_berCafe');
      if (sessionStorage.getItem('Ticket')) {
        sessionStorage.removeItem('Ticket');
        location.href = ${JSON.stringify(original)};
      } else { routerPush('/testLogin'); }
    };`);
    const context = vm.createContext({ window: page.window, location: page.location, sessionStorage: page.sessionStorage,
      loginOut: async () => { logouts++; }, routerPush: route => pushed.push(route) });
    vm.runInContext(script, context);
    await context.logout();
    assert.equal(logouts, 1);
    assert.equal(values.has('Token_berCafe'), false);
    assert.equal(values.has('userinfo_berCafe'), false);
    assert.equal(values.has('Ticket'), false);
    assert.equal(values.get('unrelated-session'), 'keep');
    if (ticket) {
      assert.equal(page.location.href, toolEntry ? 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin' : original);
      assert.deepEqual(pushed, []);
    } else {
      assert.deepEqual(pushed, ['/testLogin']);
    }
  });
}

test('CMS login adaptation does not change authenticated permission/portal decisions or restart completed return tracking', () => {
  const original = 'http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp';
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-cms/#/businessManagement/product/productList';
  const values = new Map();
  const page = returnPage(origin + '/cybercafe-cms/?__cafe_return=' + encodeURIComponent(target) + '#/testLogin', values);
  page.sessionStorage.setItem('Token_berCafe', 'business-session');
  assert.equal(page.window.__cafeReturn.loginURL(original), original, 'an authenticated role decision must keep its native portal');
  page.location.hash = '/businessManagement/product/productList';
  page.events.get('hashchange')();
  assert.equal(page.window.__cafeReturn.read(), null);
  page.sessionStorage.removeItem('Token_berCafe');
  assert.equal(page.window.__cafeReturn.loginURL(original), origin + '/cybercafe-cms/#/testLogin');
  assert.equal(page.window.__cafeReturn.read(), null);
  assert.deepEqual(page.redirects, []);
});

test('resource packaging resolves npm Windows shims to JavaScript without executing shell wrappers', t => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'cafe terser shims '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const { spawnSync } = require('node:child_process');
  const code = `
import importlib.util, os, pathlib, subprocess, sys
spec = importlib.util.spec_from_file_location('resources', sys.argv[1])
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)
root = pathlib.Path(sys.argv[2])
for local in (False, True):
    prefix = root / ('local/node_modules' if local else 'global')
    shim = prefix / ('.bin/terser.CMD' if local else 'terser.CMD')
    cli = prefix / ('terser/bin/terser' if local else 'node_modules/terser/bin/terser')
    shim.parent.mkdir(parents=True, exist_ok=True)
    cli.parent.mkdir(parents=True, exist_ok=True)
    shim.write_text('@ECHO off\\ninvalid JavaScript')
    cli.write_text('console.log("resolved CLI")')
    for explicit in (False, True):
        os.environ.pop('TERSER_CLI', None)
        r.shutil.which = lambda name: str(shim)
        if explicit: os.environ['TERSER_CLI'] = str(shim)
        resolved = r.resolve_terser()
        assert pathlib.Path(resolved) == cli
        assert subprocess.check_output(['node', resolved], text=True).strip() == 'resolved CLI'
    cli.unlink()
    try: r.resolve_terser()
    except FileNotFoundError: pass
    else: raise AssertionError('broken shim must fail clearly')
os.environ['TERSER_CLI'] = str(root / 'plain-cli.js')
assert r.resolve_terser() == os.environ['TERSER_CLI']
os.environ.pop('TERSER_CLI', None)
r.shutil.which = lambda name: None
assert r.resolve_terser() is None
`;
  const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-c', code,
    join(__dirname, '../../desktop/packaging/resources.py'), directory], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
});


test('显式打开 Hub/Power 时不能沿用上次 CMS/NewCMS 的回跳目标', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  for (const previous of ['cms', 'newcms']) for (const project of ['hub', 'power']) {
    const values = new Map();
    const oldTarget = `/cybercafe-${previous}/#/business`;
    const old = returnPage(origin + `/cybercafe-${previous}/?__cafe_return=` + encodeURIComponent(oldTarget) + '#/testLogin', values);
    const target = `/cybercafe-${project}/#/target`;
    const page = returnPage(origin + `/cybercafe-power/?__cafe_project=${project}#/amsportal`, values, old.window.name, '', { [project]: target });
    assert.equal(page.window.__cafeReturn.read()?.project, project);
    assert.equal(page.window.__cafeReturn.read()?.url, origin + target);
  }
});


test('明确回跳地址优先于项目标记，登录中没有新标记时保留原目标', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-hub/#/enterprise/manage';
  const values = new Map();
  const page = returnPage(origin + '/cybercafe-power/?__cafe_project=power&__cafe_return=' + encodeURIComponent(target) + '#/amsportal', values, '', '', { power: '/cybercafe-power/#/target' });
  assert.equal(page.window.__cafeReturn.read().project, 'hub');
  const login = returnPage(origin + '/cybercafe-power/#/amsportal', values, page.window.name);
  assert.equal(login.window.__cafeReturn.read().url, origin + target);
});

const allLoginTargets = require('../../business/config.cjs').loginTargets;
for (const [project, target] of Object.entries(allLoginTargets)) test(`${project}: 项目入口携带正确目标且不把工具参数带入业务回跳`, () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const entry = new URL(projectPageUrl(project));
  assert.equal(entry.searchParams.get('__cafe_project'), project);
  assert.equal(entry.searchParams.get('__cafe_return'), target);
  const page = returnPage(entry.href);
  assert.equal(page.window.__cafeReturn.read()?.url, origin + target);
});

for (const project of ['power', 'hub', 'service', 'open', 'store', 'inter', 'monitor']) test(`${project}: 登录失效、重新登录和业务初始化后恢复原目标`, () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = allLoginTargets[project];
  const values = new Map();
  const entry = returnPage(projectPageUrl(project), values);
  assert.equal(entry.window.__cafeReturn.read().url, origin + target);
  const login = returnPage(origin + '/cybercafe-power/#/amsportal', values, entry.window.name);
  assert.equal(login.window.__cafeReturn.read().url, origin + target);
  login.sessionStorage.clear();
  assert.equal(login.window.__cafeReturn.beginExchange(project), true);
  const landing = returnPage(origin + `/cybercafe-${project}/#/` + (project === 'hub' || project === 'power' ? 'freeLogin' : 'noPower'), values, '');
  assert.deepEqual(landing.redirects, [], '业务登录态初始化完成前不能抢先回跳');
  landing.location.href = origin + `/cybercafe-${project}/#/first-authorized-page`;
  landing.events.get('hashchange')();
  if (['inter', 'monitor'].includes(project)) {
    assert.deepEqual(landing.redirects, [], 'noPower 是业务初始化入口，不应把已授权业务页退回初始化');
  } else assert.deepEqual(landing.redirects, [origin + target]);
});

for (const project of ['client', 'web-client', 'h5', 'game', 'cloud', 'external']) test(`${project}: 保留自身登录流程和登录后的目标`, () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = allLoginTargets[project];
  const values = new Map();
  const entry = returnPage(projectPageUrl(project), values);
  entry.location.href = origin + `/cybercafe-${project}/#/login`;
  entry.events.get('hashchange')();
  entry.sessionStorage.clear();
  const login = returnPage(origin + `/cybercafe-${project}/#/login`, values, '');
  login.location.href = origin + `/cybercafe-${project}/#/first-authorized-page`;
  login.events.get('hashchange')();
  if (['cloud', 'external'].includes(project)) assert.deepEqual(login.redirects, [], '登录入口型目标不应登录后退回登录页');
  else assert.deepEqual(login.redirects, [origin + target]);
});


for (const project of ['client', 'web-client']) test(`${project}: sonLogin 不得覆盖打开项目页面的目标`, () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const page = returnPage(projectPageUrl(project));
  page.location.href = origin + `/cybercafe-${project}/#/sonLogin`;
  page.events.get('hashchange')();
  assert.equal(page.window.__cafeReturn.read().url, origin + allLoginTargets[project]);
  page.location.href = origin + `/cybercafe-${project}/#/authorized-home`;
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + allLoginTargets[project]]);
});

test('清理回跳地址中的工具参数时保留业务参数', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const page = returnPage(origin + '/cybercafe-hub/?view=compact&__cafe_project=hub&__cafe_open=123&__cafe_return=' + encodeURIComponent('/cybercafe-hub/?view=compact#/enterprise/manage?id=42') + '#/enterprise/manage?id=42');
  assert.equal(page.window.__cafeReturn.read().url, origin + '/cybercafe-hub/?view=compact#/enterprise/manage?id=42');
});

for (const project of ['power', 'hub', 'service', 'open', 'store', 'client', 'web-client', 'h5', 'game', 'newcms']) test(`${project}: 回跳目标被拒绝后不反复重试（同页及刷新）`, () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = allLoginTargets[project];
  const values = new Map();
  const page = returnPage(origin + `/cybercafe-${project}/?__cafe_return=` + encodeURIComponent(target) + '#/login', values);
  page.location.href = origin + `/cybercafe-${project}/#/first-authorized-page`;
  page.events.get('hashchange')();
  assert.deepEqual(page.redirects, [origin + target]);
  for (let i = 0; i < 30; i++) {
    page.location.hash = i % 2 ? '/first-authorized-page' : '/404';
    page.events.get('hashchange')?.();
  }
  assert.equal(page.redirects.length, 1);
  const reload = returnPage(origin + `/cybercafe-${project}/#/404`, values, '');
  reload.location.hash = '/first-authorized-page';
  reload.events.get('hashchange')?.();
  assert.deepEqual(reload.redirects, []);
});

test('初始化异常的自动跳转有跨刷新次数上限，保留业务登录数据', () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const target = '/cybercafe-newcms/#/bercafe/product/productlist';
  const values = new Map([['business-data', 'keep']]);
  const first = returnPage(origin + '/cybercafe-newcms/?__cafe_return=' + encodeURIComponent(target) + '#/bercafe/product/productlist', values);
  assert.equal(first.redirects.length, 1);
  const state = JSON.parse(values.get('__cafe_return_state'));
  assert.equal(state.redirectCount, 1);
  // Continue the same pending login after its allowed initialization hops.
  values.set('__cafe_return_state', JSON.stringify({ ...state, redirectCount: 6, loginSeen: false }));
  const blocked = returnPage(origin + target, values, '');
  assert.deepEqual(blocked.redirects, []);
  assert.equal(blocked.window.__cafeReturn.read(), null);
  assert.equal(values.get('business-data'), 'keep');
});

for (const project of ['hub', 'power']) for (const endpoint of ['loginIn', 'checkVerifyCodeLoginIn']) test(`${project}: 真实 loginCloud/${endpoint} 登录后从统一平台继续进入模块`, () => {
  const page = portalAdapterFixture({ project, profile: false, hash: '#/amsportal', buttonLabel: project === 'hub' ? '云网吧服务模块' : '算力管理模块v2.0' });
  const xhr = new page.context.XMLHttpRequest();
  xhr.open('POST', '/cybercafe-ruiyun-api/cmsapi/loginCloud/' + endpoint);
  xhr.status = 200; xhr.responseType = 'json';
  xhr.response = { returnCode: '000000', resultData: { token: 'native-login-token', status: 2 } };
  xhr.loadend?.();
  page.context.location.hash = '#/freeLogin';
  page.listeners.get('hashchange')?.();
  for (const [id, timer] of [...page.timers]) if (timer.delay === 0) { page.timers.delete(id); timer.callback(); }
  assert.equal(page.clicked, 1);
});

for (const [url, response, status] of [
  ['/cybercafe-ruiyun-api/cmsapi/loginCloud/loginIn', { returnCode: '070008' }, 200],
  ['/cybercafe-ruiyun-api/cmsapi/loginCloud/loginIn', { returnCode: '000000', resultData: {} }, 200],
  ['/cybercafe-ruiyun-api/cmsapi/loginCloud/loginIn', { returnCode: '000000', resultData: { token: 'token', forceChangePassword: 1 } }, 200],
  ['/cybercafe-ruiyun-api/cmsapi/loginCloud/sendLoginVerifyCode', { returnCode: '000000', resultData: { token: 'not-login' } }, 200],
  ['https://other.example/cybercafe-ruiyun-api/cmsapi/loginCloud/loginIn', { returnCode: '000000', resultData: { token: 'foreign' } }, 200],
  ['/cybercafe-ruiyun-api/cmsapi/loginCloud/loginIn', { returnCode: '000000', resultData: { token: 'token' } }, 500],
]) test(`登录观察不把失败、验证码发送、外域或强制改密当作可进入：${url} ${JSON.stringify(response)} ${status}`, () => {
  const page = portalAdapterFixture({ profile: false });
  const xhr = new page.context.XMLHttpRequest();
  xhr.open('POST', url); xhr.status = status; xhr.responseType = 'json'; xhr.response = response;
  xhr.loadend?.();
  for (const [id, timer] of [...page.timers]) if (timer.delay === 0) { page.timers.delete(id); timer.callback(); }
  assert.equal(page.clicked, 0);
});

for (const project of ['hub', 'power']) test(`${project}: 再次真正登录成功可恢复旧目标，但权限拒绝本身不能重启回跳`, () => {
  const origin = 'https://cloudgametest2.migufun.com:18443';
  const values = new Map();
  const target = allLoginTargets[project];
  const page = returnPage(origin + `/cybercafe-${project}/?__cafe_return=` + encodeURIComponent(target) + '#/login', values);
  page.location.hash = '/first-authorized-page'; page.events.get('hashchange')();
  assert.equal(page.redirects.length, 1);
  page.location.hash = '/404'; page.events.get('hashchange')();
  assert.equal(page.window.__cafeReturn.beginExchange(project), false);
  const login = returnPage(origin + '/cybercafe-power/#/amsportal', values, '');
  assert.equal(login.window.__cafeReturn.resumeAfterLogin(), true);
  assert.equal(login.window.__cafeReturn.beginExchange(project), true);
  const landing = returnPage(origin + `/cybercafe-${project}/#/freeLogin`, values, '');
  landing.location.hash = '/first-authorized-page'; landing.events.get('hashchange')();
  assert.deepEqual(landing.redirects, [origin + target]);
  assert.equal(JSON.parse(values.get('__cafe_return_state')).redirectCount, 2, '真正登录后也不重置累计跳转预算');
});

for (const original of [
  'http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp',
  'https://172.25.45.215:8443/amsportal/page/mg/newportal/main_frame.jsp',
  'http://172.25.45.217:19090/amsportal/page/mg/newportal/main_frame.jsp',
  'https://172.25.45.217:8443/amsportal/page/mg/newportal/main_frame.jsp',
]) for (const quote of ['"', "'", '`']) test(`CMS 登录适配覆盖已知 4A 地址且保留普通页面原地址：${original} ${quote}`, () => {
  const script = adaptCmsLoginScript(`globalThis.portal = ${quote}${original}${quote};`);
  const newcms = returnPage(projectPageUrl('newcms'));
  const tool = vm.createContext({ window: newcms.window });
  vm.runInContext(script, tool);
  assert.equal(tool.portal, 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin');
  const ordinary = vm.createContext({ window: {} });
  vm.runInContext(script, ordinary);
  assert.equal(ordinary.portal, original);
  const authenticatedCms = returnPage(projectPageUrl('cms'), new Map([['Token_berCafe', 'valid-session']]));
  const cms = vm.createContext({ window: authenticatedCms.window });
  vm.runInContext(script, cms);
  assert.equal(cms.portal, original, 'CMS 有效登录态下的原权限流程不能更改');
});


test('NewCMS 工具回跳停止后，当前页面登录失效仍进入 CMS 测试登录而非 4A', () => {
  const page = returnPage(projectPageUrl('newcms'));
  page.window.__cafeReturn.cancel();
  assert.equal(page.window.__cafeReturn.read(), null);
  for (const original of [
    'http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp',
    'https://172.25.45.215:8443/amsportal/page/mg/newportal/main_frame.jsp',
  ]) {
    assert.equal(page.window.__cafeReturn.loginURL(original), 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin');
  }
  assert.deepEqual(page.redirects, ['https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin']);
  assert.equal(page.window.__cafeReturn.read(), null, '改登录地址不能重新启动已停止的回跳任务');
});


test('4A 地址适配仅覆盖已知主机、端口与入口路径', () => {
  for (const address of [
    'https://172.25.45.216:8443/amsportal/page/mg/newportal/main_frame.jsp',
    'https://172.25.45.217:8443/unrelated',
    'https://172.25.45.217:9443/amsportal/page/mg/newportal/main_frame.jsp',
    'https://example.com:8443/amsportal/page/mg/newportal/main_frame.jsp',
  ]) {
    const context = vm.createContext({ window: returnPage(projectPageUrl('newcms')).window });
    vm.runInContext(adaptCmsLoginScript(`globalThis.address = "${address}";`), context);
    assert.equal(context.address, address);
  }
});

for (const project of ['power', 'hub']) test(`${project}: 已有有效登录态的 checkTokenCloud 成功后继续进入原模块`, () => {
  const page = portalAdapterFixture({ project, profile: false, hash: '#/amsportal', buttonLabel: project === 'power' ? '算力管理模块v2.0' : '云网吧服务模块' });
  const xhr = new page.context.XMLHttpRequest();
  xhr.open('POST', '/cybercafe-ruiyun-api/publicapi/checkTokenCloud');
  xhr.status = 200; xhr.responseType = 'json'; xhr.response = { returnCode: '000000' };
  xhr.loadend?.();
  page.context.location.hash = '#/freeLogin'; page.listeners.get('hashchange')?.();
  for (const [id, timer] of [...page.timers]) if (timer.delay === 0) { page.timers.delete(id); timer.callback(); }
  assert.equal(page.clicked, 1);
});

for (const restriction of [{ forceChangePassword: 1 }, { enabled: false }, { dialog: true }]) test(`已有登录态校验成功仍保留业务限制：${JSON.stringify(restriction)}`, () => {
  const page = portalAdapterFixture({ project: 'power', buttonLabel: '算力管理模块v2.0', ...restriction });
  const xhr = new page.context.XMLHttpRequest();
  xhr.open('POST', '/cybercafe-ruiyun-api/publicapi/checkTokenCloud');
  xhr.status = 200; xhr.responseType = 'json'; xhr.response = { returnCode: '000000' };
  xhr.loadend?.();
  for (const [id, timer] of [...page.timers]) if (timer.delay === 0) { page.timers.delete(id); timer.callback(); }
  assert.equal(page.clicked, 0);
});


test('已有 token 校验成功时仍等待业务 profile，强制改密不能被抢先跳过', () => {
  const page = portalAdapterFixture({ project: 'power', profile: false, buttonLabel: '算力管理模块v2.0' });
  const profile = new page.context.XMLHttpRequest(); profile.open('POST', '/cybercafe-ruiyun-api/cmsapi/v2/street/account/profile');
  const check = new page.context.XMLHttpRequest(); check.open('POST', '/cybercafe-ruiyun-api/publicapi/checkTokenCloud');
  check.status = 200; check.responseType = 'json'; check.response = { returnCode: '000000' }; check.loadend();
  for (const [id, timer] of [...page.timers]) if (timer.delay === 0) { page.timers.delete(id); timer.callback(); }
  assert.equal(page.clicked, 0);
  profile.status = 200; profile.responseType = 'json'; profile.response = { returnCode: '000000', resultData: { forceChangePassword: 1 } }; profile.loadend();
  for (const [id, timer] of [...page.timers]) if (timer.delay === 0) { page.timers.delete(id); timer.callback(); }
  assert.equal(page.clicked, 0);
});
