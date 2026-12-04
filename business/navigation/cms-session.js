// Share native CMS credentials only between tool-opened CMS / NewCMS documents.
// Run before the business bundles: their routers and API checks remain authoritative.
(() => {
  'use strict';
  const ORIGIN = 'https://cloudgametest2.migufun.com:18443';
  const KEY = '__cafe_cms_session_v1';
  const TTL = 15 * 60 * 1000;
  const TOKEN = 'Token_berCafe';
  const USER = 'userinfo_berCafe';
  const PINIA = 'cybercafe_newcms_user';
  const MENUS = 'MenuList';
  if (window.top !== window.self || location.origin !== ORIGIN
      || !/^\/cybercafe-(?:cms|newcms)\//.test(location.pathname) || window.__cafeCmsSession) return;

  function cmsTarget(value) {
    const url = new URL(value, ORIGIN);
    return url.origin === ORIGIN && /^\/cybercafe-(?:cms|newcms)\//.test(url.pathname);
  }
  let storage, shared;
  try {
    storage = window.sessionStorage;
    shared = window.localStorage;
    const url = new URL(location.href);
    let scoped = url.searchParams.has('__cafe_return')
      ? cmsTarget(url.searchParams.get('__cafe_return'))
      : ['cms', 'newcms'].includes(url.searchParams.get('__cafe_project'));
    if (!scoped) {
      const raw = window.name.startsWith('__cafe_return__:')
        ? window.name.slice('__cafe_return__:'.length) : storage.getItem('__cafe_return_state');
      const state = JSON.parse(raw || 'null');
      scoped = state && state.expiresAt > Date.now() && state.expiresAt <= Date.now() + TTL && cmsTarget(state.url);
    }
    if (!scoped || !window.Storage || !shared) return;
  } catch { return; }

  const proto = window.Storage.prototype;
  const set = proto.setItem, get = proto.getItem, remove = proto.removeItem, clear = proto.clear;
  const read = key => get.call(storage, key);
  let menuFactory, buildingMenus = false;
  function parse(raw) { try { return JSON.parse(raw || 'null'); } catch { return null; } }
  function record() {
    try {
      const value = parse(get.call(shared, KEY));
      if (value?.version === 1 && Number.isFinite(value.expiresAt)
          && value.expiresAt <= Date.now() + TTL && Array.isArray(value.revoked)) return value;
    } catch { /* Private browsing/storage errors never interrupt native login. */ }
    return null;
  }
  function validUser(user) {
    return user && typeof user === 'object' && !Array.isArray(user)
      && typeof user.phone === 'string'
      && (Array.isArray(user.oldRouteIds) || Array.isArray(user.routeIds));
  }
  function nativeSession() {
    const token = read(TOKEN);
    const user = parse(read(USER));
    return typeof token === 'string' && token && validUser(user) ? { token, user } : null;
  }
  function piniaToken() { return parse(read(PINIA))?.userinfo_newCms?.token || ''; }
  function write(value) {
    try { set.call(shared, KEY, JSON.stringify(value)); } catch { /* Native login remains usable. */ }
  }
  let lastToken = read(TOKEN) || piniaToken();
  let awaitingUser = false;
  function publish() {
    if (awaitingUser) return;
    const session = nativeSession();
    if (!session) return;
    const previous = record();
    // An old tab must not revive a logged-out/expired token, or renew its TTL.
    if (previous?.revoked.includes(session.token)) return;
    if (previous?.token === session.token && previous.expiresAt <= Date.now()) return;
    const revoked = previous?.expiresAt > Date.now() ? [...previous.revoked] : [];
    if (previous?.token && previous.token !== session.token) revoked.push(previous.token);
    const menus = parse(read(MENUS));
    write({ version: 1, ...session, ...(Array.isArray(menus) ? { menus } : {}),
      expiresAt: previous?.token === session.token ? previous.expiresAt : Date.now() + TTL,
      revoked: [...new Set(revoked)].slice(-16),
    });
    lastToken = session.token;
  }
  function revoke(token) {
    if (!token) return;
    const previous = record();
    const revoked = [...new Set([...(previous?.revoked || []), token])].slice(-16);
    if (previous?.token && previous.token !== token && previous.expiresAt > Date.now()) {
      write({ ...previous, revoked });
    } else {
      write({ version: 1, token: '', user: null, expiresAt: Date.now() + TTL, revoked });
    }
  }

  // Only a new document adopts the shared session. Never overwrite a running
  // Vuex/Pinia instance or redirect another tab while it is being used.
  try {
    const previous = record();
    if (previous?.expiresAt > Date.now() && previous.token && validUser(previous.user)
        && !previous.revoked.includes(previous.token)) {
      set.call(storage, TOKEN, previous.token);
      set.call(storage, USER, JSON.stringify(previous.user));
      if (piniaToken() && piniaToken() !== previous.token) remove.call(storage, PINIA);
      if (Array.isArray(previous.menus)) set.call(storage, MENUS, JSON.stringify(previous.menus));
      else remove.call(storage, MENUS);
      lastToken = previous.token;
    } else if (previous?.revoked.includes(lastToken)) {
      remove.call(storage, TOKEN);
      remove.call(storage, USER);
      remove.call(storage, PINIA);
      remove.call(storage, MENUS);
      lastToken = '';
    } else {
      publish();
    }
  } catch { return; }

  proto.setItem = function (key, value) {
    const result = set.apply(this, arguments);
    if (this !== storage) return result;
    try {
      if (key === TOKEN) {
        const token = read(TOKEN);
        if (!token) { revoke(lastToken); awaitingUser = true; }
        else if (token !== lastToken) {
          awaitingUser = true;
          menuFactory = null;
          remove.call(storage, MENUS);
        }
      } else if (key === USER) {
        awaitingUser = false;
        publish();
      } else if (key === PINIA) {
        const token = piniaToken();
        if (!token) revoke(lastToken);
        else if (token === read(TOKEN)) publish();
      } else if (key === MENUS) {
        publish();
      }
    } catch { /* Never change the return value/error behavior of native storage. */ }
    return result;
  };
  proto.removeItem = function (key) {
    const result = remove.apply(this, arguments);
    if (this === storage && [TOKEN, USER, PINIA].includes(key)) {
      try { revoke(lastToken); awaitingUser = true; } catch { /* Keep native logout. */ }
    }
    return result;
  };
  proto.clear = function () {
    const result = clear.apply(this, arguments);
    if (this === storage) {
      try { revoke(lastToken); awaitingUser = true; } catch { /* Keep native logout. */ }
    }
    return result;
  };
  proto.getItem = function (key) {
    let value = get.apply(this, arguments);
    if (this === storage && key === MENUS && !value && read(TOKEN) && menuFactory && !buildingMenus) {
      try {
        buildingMenus = true;
        // Use CMS's actual permission filter; only remove component functions
        // when serializing, just like its native filterComponents helper.
        const menus = menuFactory();
        value = JSON.stringify(menus, (name, item) => name === 'component' ? undefined : item);
        set.call(storage, MENUS, value);
        publish();
      } catch { /* Unsupported CMS builds keep their native behavior. */ }
      finally { buildingMenus = false; }
    }
    return value;
  };
  // A tab already waiting at login can resume through its original tool target.
  // Reload the document instead of mutating the already-created app stores.
  let resumed = false;
  function resumeLogin() {
    if (resumed || read(TOKEN) || piniaToken() || document.visibilityState === 'hidden'
        || !/^#\/(?:login|testLogin|noPower)(?:\?|$)/.test(location.hash)) return;
    const value = record();
    const target = window.__cafeReturn?.read();
    if (!value?.token || value.expiresAt <= Date.now() || !validUser(value.user)
        || value.revoked.includes(value.token) || !target || !cmsTarget(target.url)) return;
    const url = new URL(target.url);
    url.searchParams.set('__cafe_return', target.url);
    resumed = true;
    location.replace(url.href);
  }
  window.addEventListener('focus', resumeLogin);
  window.addEventListener('storage', event => { if (event.key === KEY) resumeLogin(); });
  window.__cafeCmsSession = {
    captureMenus(routes, ids, filter) {
      if (location.pathname !== '/cybercafe-cms/' || menuFactory || buildingMenus
          || !Array.isArray(routes) || !Array.isArray(ids) || typeof filter !== 'function') return;
      const allowed = parse(read(USER))?.oldRouteIds;
      if (!Array.isArray(allowed) || JSON.stringify(ids) !== JSON.stringify(allowed)) return;
      menuFactory = () => filter(routes, ids);
    },
  };
})();
