const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { projectPageUrl } = require('../shared/config/config.cjs');
const source = fs.readFileSync(join(__dirname, '../../business/navigation/cms-session.js'), 'utf8');
const returnSource = fs.readFileSync(join(__dirname, '../../business/navigation/return.js'), 'utf8');
const KEY = '__cafe_cms_session_v1';
const TOKEN = 'Token_berCafe', USER = 'userinfo_berCafe', PINIA = 'cybercafe_newcms_user';
const user = { phone: 'test-phone', nickname: 'tester', oldRouteIds: ['1', '1-1'], routeIds: ['2', '2-1'], roleIds: ['role'], configKeys: ['key'] };

function page(project, shared = new Map(), values = new Map(), options = {}) {
  let now = options.now || 1000000;
  const events = new Map(), redirects = [], timers = [];
  class Storage {
    constructor(map) { this.values = map; }
    getItem(key) { return this.values.get(String(key)) ?? null; }
    setItem(key, value) { this.values.set(String(key), String(value)); }
    removeItem(key) { this.values.delete(String(key)); }
    clear() { this.values.clear(); }
  }
  const originalSet = Storage.prototype.setItem;
  const sessionStorage = new Storage(values), localStorage = new Storage(shared);
  const location = new URL(options.href || projectPageUrl(project));
  location.replace = url => redirects.push(url);
  const window = { name: options.name || '', Storage, sessionStorage, localStorage,
    addEventListener: (name, callback) => events.set(name, callback), removeEventListener: name => events.delete(name),
    setTimeout: callback => { timers.push(callback); return timers.length; }, clearTimeout() {},
  };
  window.top = options.iframe ? {} : window;
  window.self = window;
  const document = { addEventListener() {}, removeEventListener() {}, cookie: '' };
  const history = { pushState(state, title, url) { location.href = new URL(url, location).href; },
    replaceState(state, title, url) { location.href = new URL(url, location).href; } };
  const Clock = class extends Date { static now() { return now; } };
  const context = vm.createContext({ window, location, history, document, URL, Date: Clock });
  vm.runInContext(source, context);
  if (options.navigation) vm.runInContext(returnSource, context);
  return { window, location, events, redirects, values, shared, sessionStorage, localStorage,
    originalSet, context, tick: milliseconds => { now += milliseconds; },
    flush() { while (timers.length) timers.shift()(); },
    login(token = 'token-a', profile = user) {
      sessionStorage.setItem(TOKEN, token);
      sessionStorage.setItem(USER, JSON.stringify(profile));
      if (project === 'newcms') sessionStorage.setItem(PINIA, JSON.stringify({ userinfo_newCms: { token, phone: profile.phone, menuIds: profile.routeIds } }));
    },
  };
}

for (const project of ['cms', 'newcms']) {
  const other = project === 'cms' ? 'newcms' : 'cms';
  test(`${project} login is reusable by a separate tool-opened ${other} tab with all native permissions`, () => {
    const shared = new Map(), first = page(project, shared);
    first.login();
    const second = page(other, shared);
    assert.equal(second.sessionStorage.getItem(TOKEN), 'token-a');
    assert.deepEqual(JSON.parse(second.sessionStorage.getItem(USER)), user);
    assert.equal(second.redirects.length, 0, 'sharing itself must not navigate or submit a login');
    assert.equal(second.sessionStorage.getItem(PINIA), null, 'NewCMS must initialize its own Pinia');
  });
  test(`${project} native logout and session-expiry clearing prevent old credentials being restored`, () => {
    for (const operation of ['token', 'user', 'pinia', 'clear']) {
      const shared = new Map(), first = page(project, shared);
      first.login();
      const stale = new Map(first.values);
      if (operation === 'clear') first.sessionStorage.clear();
      else first.sessionStorage.removeItem({ token: TOKEN, user: USER, pinia: PINIA }[operation]);
      const second = page(other, shared, stale);
      assert.equal(second.sessionStorage.getItem(TOKEN), null);
      assert.equal(second.sessionStorage.getItem(USER), null);
      assert.equal(second.sessionStorage.getItem(PINIA), null);
      assert.equal(JSON.parse(shared.get(KEY)).token, '');
    }
  });
}

test('CMS initialization reaches the existing deep link and NewCMS still passes through native noPower', () => {
  const shared = new Map(), first = page('cms', shared);
  first.login();
  const cms = page('cms', shared, new Map(), { navigation: true });
  assert.deepEqual(cms.redirects, [], 'existing CMS deep link must not bounce through login');
  assert.equal(new URL(cms.window.__cafeReturn.read().url).hash, '#/businessManagement/product/productList');
  const next = page('newcms', shared, new Map(), { navigation: true });
  assert.deepEqual(next.redirects, ['https://cloudgametest2.migufun.com:18443/cybercafe-newcms/#/noPower']);
  // The native noPower page initializes Pinia from CMS credentials and chooses
  // the first permitted route. The existing return adapter then resumes the target.
  next.sessionStorage.setItem(PINIA, JSON.stringify({ userinfo_newCms: { token: 'token-a', menuIds: user.routeIds } }));
  next.location.hash = '#/authorized-page';
  next.events.get('hashchange')();
  assert.equal(next.redirects.length, 2);
  assert.match(next.redirects[1], /cybercafe-newcms\/#\/bercafe\/product\/productlist$/);
});

test('a stale NewCMS Pinia cache is discarded on import without revoking the new session', () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const stale = new Map([[PINIA, JSON.stringify({ userinfo_newCms: { token: 'old-token', menuIds: ['old'] } })]]);
  const next = page('newcms', shared, stale);
  assert.equal(next.sessionStorage.getItem(PINIA), null);
  assert.equal(next.sessionStorage.getItem(TOKEN), 'token-a');
  assert.equal(JSON.parse(shared.get(KEY)).token, 'token-a');
});

test('switching accounts publishes only a complete native pair and blocks stale tabs from overwriting it', () => {
  const shared = new Map(), oldTab = page('cms', shared); oldTab.login();
  const active = page('newcms', shared);
  active.sessionStorage.setItem(TOKEN, 'token-b');
  assert.equal(JSON.parse(shared.get(KEY)).token, 'token-a', 'do not mix new token with old user');
  const profile = { ...user, phone: 'account-b', oldRouteIds: ['3'], routeIds: [] };
  active.sessionStorage.setItem(USER, JSON.stringify(profile));
  oldTab.sessionStorage.setItem(USER, JSON.stringify({ ...user, firstPath: '/old' }));
  assert.equal(JSON.parse(shared.get(KEY)).token, 'token-b');
  oldTab.sessionStorage.clear();
  assert.equal(JSON.parse(shared.get(KEY)).token, 'token-b', 'old tab logout must not erase a newer account');
  const next = page('cms', shared);
  assert.equal(next.sessionStorage.getItem(TOKEN), 'token-b');
  assert.deepEqual(JSON.parse(next.sessionStorage.getItem(USER)), profile);
});

test('expired shared credentials are not restored or renewed from an old tab', () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const record = JSON.parse(shared.get(KEY));
  const expiredTime = record.expiresAt + 1;
  const next = page('newcms', shared, new Map(), { now: expiredTime });
  assert.equal(next.sessionStorage.getItem(TOKEN), null);
  const stale = page('cms', shared, new Map(first.values), { now: expiredTime });
  stale.sessionStorage.setItem(USER, JSON.stringify(user));
  assert.equal(JSON.parse(shared.get(KEY)).expiresAt, record.expiresAt);
});

test('incomplete Pinia state cannot manufacture CMS permissions or a shared login', () => {
  const shared = new Map(), next = page('newcms', shared);
  next.sessionStorage.setItem(PINIA, JSON.stringify({ userinfo_newCms: { token: 'partial', phone: 'test-phone', menuIds: ['1'] } }));
  assert.equal(shared.has(KEY), false);
  next.sessionStorage.setItem(TOKEN, 'partial');
  next.sessionStorage.setItem(USER, '{}');
  assert.equal(shared.has(KEY), false);
});

test('empty Pinia credentials invalidate sharing even before native sessionStorage.clear', () => {
  const shared = new Map(), next = page('newcms', shared); next.login();
  next.sessionStorage.setItem(PINIA, JSON.stringify({ userinfo_newCms: { token: '' } }));
  assert.equal(page('cms', shared).sessionStorage.getItem(TOKEN), null);
});

for (const [project, options] of [
  ['cms', { href: 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin' }],
  ['newcms', { href: 'https://cloudgametest2.migufun.com:18443/cybercafe-newcms/#/noPower' }],
  ['store', {}], ['hub', {}], ['power', {}],
  ['cms', { iframe: true }],
  ['cms', { href: projectPageUrl('cms').replace('cloudgametest2.migufun.com', 'example.com') }],
]) test(`${project} non-tool/other-project/foreign-origin scope is unchanged: ${JSON.stringify(options)}`, () => {
  const shared = new Map(), next = page(project, shared, new Map(), options);
  next.login();
  assert.equal(next.window.Storage.prototype.setItem, next.originalSet);
  assert.equal(next.window.__cafeCmsSession, undefined);
  assert.equal(shared.has(KEY), false);
});

test('saved tool scope works across native redirects but expired metadata does not activate sharing', () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const state = { url: '/cybercafe-newcms/#/bercafe/product/productlist', expiresAt: 1000000 + 5000 };
  const name = '__cafe_return__:' + JSON.stringify(state);
  const next = page('newcms', shared, new Map(), { href: 'https://cloudgametest2.migufun.com:18443/cybercafe-newcms/#/noPower', name });
  assert.equal(next.sessionStorage.getItem(TOKEN), 'token-a');
  const expired = page('newcms', shared, new Map(), { href: next.location.href, name, now: 1006000 });
  assert.equal(expired.window.__cafeCmsSession, undefined);
});

test('storage failures leave native application startup usable', () => {
  const shared = new Map([[KEY, '{bad-json']]);
  const next = page('cms', shared);
  assert.doesNotThrow(() => next.login());
  const before = next.sessionStorage.getItem(TOKEN);
  next.localStorage.clear();
  assert.equal(next.sessionStorage.getItem(TOKEN), before, 'localStorage.clear must not clear business sessionStorage');
});

test('injected login sharing runs before return adapter and is mapped into bundled resources', async () => {
  const html = fs.readFileSync(join(__dirname, '../../business/navigation/return.html'), 'utf8');
  assert.ok(html.indexOf('/__cafe/cms-session.js') < html.indexOf('/__cafe/return.js'));
  const { buildRule } = await import('../features/proxy/sync.mjs');
  const rules = buildRule(['cms', 'newcms'], {});
  assert.match(rules, /\/__cafe\/cms-session\.js file:\/\//);
});

test('return loader requests the sharing script only for tool-opened CMS or NewCMS', () => {
  const html = fs.readFileSync(join(__dirname, '../../business/navigation/return.html'), 'utf8')
    .replace(/^<script>\s*/, '').replace(/<\/script>\s*$/, '');
  for (const project of ['cms', 'newcms', 'store', 'hub', 'power']) for (const active of [false, true]) {
    const writes = [], window = { name: '' };
    window.top = window.self = window;
    const location = new URL(active ? projectPageUrl(project) : `https://cloudgametest2.migufun.com:18443/cybercafe-${project}/`);
    vm.runInNewContext(html, { window, location, document: { write: text => writes.push(text) }, sessionStorage: { getItem: () => null } });
    assert.equal(writes.length, active ? 1 : 0);
    assert.equal(writes.join('').includes('/__cafe/cms-session.js'), active && ['cms', 'newcms'].includes(project));
  }
});

test('shared localStorage denial does not prevent a native login or logout', () => {
  const next = page('cms');
  Object.defineProperty(next.window, '__cafeCmsSession', { value: undefined, configurable: true });
  Object.defineProperty(next.window, 'localStorage', { get() { throw new Error('storage blocked'); } });
  assert.doesNotThrow(() => vm.runInContext(source, next.context));
  assert.doesNotThrow(() => next.login());
  assert.doesNotThrow(() => next.sessionStorage.clear());
});

test('an existing tool login tab resumes once through its saved target after the other tab logs in', () => {
  const shared = new Map();
  const waiting = page('newcms', shared, new Map(), {
    navigation: true,
    href: projectPageUrl('newcms').replace('#/bercafe/product/productlist', '#/noPower'),
  });
  const first = page('cms', shared); first.login();
  waiting.events.get('focus')();
  waiting.events.get('focus')();
  assert.equal(waiting.redirects.length, 1);
  const destination = new URL(waiting.redirects[0]);
  assert.equal(destination.hash, '#/bercafe/product/productlist');
  assert.equal(destination.searchParams.get('__cafe_return'), 'https://cloudgametest2.migufun.com:18443/cybercafe-newcms/#/bercafe/product/productlist');
  assert.equal(waiting.sessionStorage.getItem(TOKEN), null, 'do not modify a running Pinia instance');
  const reopened = page('newcms', shared, new Map(), { href: destination.href, navigation: true });
  assert.deepEqual(reopened.redirects, ['https://cloudgametest2.migufun.com:18443/cybercafe-newcms/#/noPower']);
});

test('sharing updates do not redirect authenticated tabs or native ticket exchange routes', () => {
  for (const route of ['#/authorized-page', '#/login_4A?iamcaspticket=native-ticket']) {
    const shared = new Map(), waiting = page('cms', shared, new Map(), { href: projectPageUrl('cms').replace('#/businessManagement/product/productList', route), navigation: true });
    const before = waiting.redirects.length;
    const first = page('newcms', shared); first.login();
    waiting.events.get('focus')();
    assert.equal(waiting.redirects.length, before);
  }
  const shared = new Map(), active = page('cms', shared, new Map(), { navigation: true }); active.login();
  const before = active.redirects.length;
  const other = page('newcms', shared); other.login('token-b');
  active.events.get('storage')({ key: KEY });
  assert.equal(active.redirects.length, before);
  assert.equal(active.sessionStorage.getItem(TOKEN), 'token-a');
});

function adapt(source) {
  for (const [pattern, value] of Object.entries(require('../../business/navigation/cms-login-replacements.json'))) {
    const end = pattern.lastIndexOf('/');
    source = source.replace(new RegExp(pattern.slice(1, end), pattern.slice(end + 1)), value);
  }
  return source;
}

for (const compact of [false, true]) test(`CMS menus use the native filter, preserve permission rejection and drop component functions (compact=${compact})`, () => {
  const shared = new Map(), first = page('newcms', shared); first.login();
  const cms = page('cms', shared);
  const declaration = compact
    ? 'function f(r,i){return r.filter(t=>{const {routeId,authIgnore}=t.meta||{};return i.includes(routeId)||authIgnore}).map(t=>({...t}))}'
    : 'function filterRouterNew(routes, menuIds) { return routes.filter(route => { const {routeId, authIgnore} = route.meta || {}; return menuIds.includes(routeId) || authIgnore; }).map(route => ({...route})); }';
  const functionName = compact ? 'f' : 'filterRouterNew';
  vm.runInContext(adapt(declaration) + `
    globalThis.allowed = ${functionName}([
      {path: '/allowed', meta: {routeId: '1'}, component: () => {}},
      {path: '/denied', meta: {routeId: 'secret'}, component: () => {}}
    ], ['1', '1-1']);
  `, cms.context);
  assert.equal(cms.context.allowed.length, 1, 'native permission filter remains authoritative');
  const menus = JSON.parse(cms.sessionStorage.getItem('MenuList'));
  assert.equal(menus.length, 1);
  assert.equal(menus[0].path, '/allowed');
  assert.equal(menus[0].component, undefined);
  assert.equal(JSON.parse(shared.get(KEY)).menus.length, 1);
  cms.sessionStorage.clear();
  assert.equal(cms.sessionStorage.getItem('MenuList'), null, 'logout cannot regenerate old menus');
});

test('native CMS MenuList is shared unchanged and old account menus are discarded on account switch', () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const menus = [{ path: '/native-menu', children: [] }];
  first.sessionStorage.setItem('MenuList', JSON.stringify(menus));
  const next = page('cms', shared);
  assert.deepEqual(JSON.parse(next.sessionStorage.getItem('MenuList')), menus);
  next.sessionStorage.setItem(TOKEN, 'new-account');
  next.sessionStorage.setItem(USER, JSON.stringify({ ...user, phone: 'other-account' }));
  assert.equal(next.sessionStorage.getItem('MenuList'), null);
  assert.equal(JSON.parse(shared.get(KEY)).menus, undefined);
});

test('CMS native filter source is unchanged in behavior without tool scope', () => {
  const source = 'function filterRouterNew(routes, menuIds) { return routes.filter(route => menuIds.includes(route.meta.routeId)); }';
  const context = vm.createContext({ window: {} });
  vm.runInContext(adapt(source), context);
  assert.equal(context.filterRouterNew([{ meta: { routeId: '1' } }], []).length, 0);
});

test('tool CMS reload keeps logout revocation after the one-shot return has completed', () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const reloaded = page('cms', shared, new Map(first.values), {
    href: 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/?__cafe_project=cms#/businessManagement/product/productList',
  });
  assert.ok(reloaded.window.__cafeCmsSession);
  reloaded.sessionStorage.clear();
  assert.equal(page('newcms', shared).sessionStorage.getItem(TOKEN), null);
});

for (const project of ['cms', 'newcms']) test(`${project}: shared login expiry keeps the test-login destination and never revives credentials or goes to 4A`, () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const native = new Map();
  if (project === 'newcms') native.set(PINIA, JSON.stringify({ userinfo_newCms: { token: 'token-a' } }));
  const current = page(project, shared, native, { navigation: true });
  // Native CMS removes credentials; NewCMS clears the complete session. Keep
  // the portal URL replacement exactly as before sharing was introduced.
  current.sessionStorage.setItem('Ticket', 'old-native-ticket');
  if (project === 'cms') {
    current.sessionStorage.removeItem(TOKEN);
    current.sessionStorage.removeItem(USER);
    current.sessionStorage.removeItem('Ticket');
  } else current.sessionStorage.clear();
  vm.runInContext(adapt('globalThis.loginDestination = "http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp";'), current.context);
  assert.equal(current.context.loginDestination, 'https://cloudgametest2.migufun.com:18443/cybercafe-cms/#/testLogin');
  assert.equal(page(project, shared).sessionStorage.getItem(TOKEN), null);
  const returnState = current.window.__cafeReturn.read();
  assert.ok(returnState, 'native session clearing must retain only the tool return target');
  assert.match(returnState.url, new RegExp('/cybercafe-' + project + '/'));
});

test('native CMS permission rejection with an existing token keeps its original destination', () => {
  const shared = new Map(), first = page('cms', shared); first.login();
  const current = page('cms', shared, new Map(), { navigation: true });
  vm.runInContext(adapt('globalThis.loginDestination = "http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp";'), current.context);
  assert.equal(current.context.loginDestination, 'http://172.25.45.215:19090/amsportal/page/mg/newportal/main_frame.jsp');
});
