// Tool-opened navigation only. Keep return metadata in this tab across login redirects.
(() => {
  'use strict';
  if (window.top !== window.self || window.__cafeReturn) return;
  const ORIGIN = 'https://cloudgametest2.migufun.com:18443';
  if (location.origin !== ORIGIN) return;
  const PREFIX = '__cafe_return__:';
  const PARAM = '__cafe_return';
  const STORAGE_KEY = '__cafe_return_state';
  const PROJECT_COOKIE = 'cafe_project';
  const TTL = 15 * 60 * 1000;
  const bootstrap = /\/(?:login(?:_4A)?|sonLogin|testLogin|freeLogin|amsportal|noPower|404|review|accountCenter|register|forgotPassword|changePhone|certification)(?:\/|$)/i;
  let state;
  let explicitTarget = false;
  let previousName = window.name || '';
  let pushWrapper;
  let replaceWrapper;
  let storage;
  let clearWrapper;
  let originalClear;
  let routeTimer;
  try { storage = window.sessionStorage; originalClear = window.Storage?.prototype.clear; } catch { /* Storage may be unavailable. */ }

  function targetOf(value) {
    try {
      if (typeof value !== 'string' || value.length > 4096) return null;
      const url = new URL(value, ORIGIN);
      const match = /^\/cybercafe-([a-z0-9-]+)\//.exec(url.pathname);
      if (url.origin !== ORIGIN || url.username || url.password || !match) return null;
      for (const key of [PARAM, '__cafe_project', '__cafe_open']) url.searchParams.delete(key);
      return { url: url.href, project: match[1] };
    } catch { return null; }
  }
  function save() {
    const value = JSON.stringify({ ...state, previousName });
    try { window.name = PREFIX + value; } catch { /* Keep the sessionStorage fallback. */ }
    try { storage?.setItem(STORAGE_KEY, value); } catch { /* Keep the window.name fallback. */ }
  }
  function cancel() {
    state = null;
    if (routeTimer != null) { window.clearTimeout(routeTimer); routeTimer = null; }
    try { if (window.name.startsWith(PREFIX)) window.name = previousName; } catch { /* No authentication state is stored here. */ }
    try { storage?.removeItem(STORAGE_KEY); } catch { /* Storage may be unavailable. */ }
    if (clearWrapper && window.Storage.prototype.clear === clearWrapper) window.Storage.prototype.clear = originalClear;
    document.removeEventListener('click', onExplicitPortalNavigation, true);
    window.removeEventListener('hashchange', check);
    window.removeEventListener('popstate', check);
    if (history.pushState === pushWrapper) history.pushState = originalPush;
    if (history.replaceState === replaceWrapper) history.replaceState = originalReplace;
  }
  function read() {
    if (!state || Date.now() > state.expiresAt) return null;
    return targetOf(state.url);
  }
  function redirect(destination) {
    if (!state || destination === location.href) return;
    const count = Number.isSafeInteger(state.redirectCount) ? state.redirectCount : 0;
    // Persist the budget across document reloads; the 15-minute TTL alone
    // cannot prevent a fast redirect loop after a failed initialization.
    if (count >= 6) { cancel(); return; }
    state.redirectCount = count + 1;
    save();
    location.replace(destination);
  }
  function configuredTarget(project) {
    const value = window.__cafeLoginTargets?.[project];
    return typeof value === 'string' ? targetOf(value) : null;
  }
  function hasCmsSession() {
    try { return Boolean(storage?.getItem('Token_berCafe')); } catch { return false; }
  }
  function hasNewCmsSession() {
    try { return Boolean(JSON.parse(storage?.getItem('cybercafe_newcms_user') || '{}').userinfo_newCms?.token); }
    catch { return false; }
  }
  function hasHubSession() {
    try { return Boolean(JSON.parse(window.localStorage?.getItem('userinfo_hub') || '{}').token); }
    catch { return false; }
  }
  function newCmsDestination(target) {
    // Let the business /noPower page initialize Pinia and its authorized menus
    // from the CMS session. Do not copy tokens or skip its permission checks.
    if (hasNewCmsSession()) return target.url;
    return new URL(hasCmsSession() ? '/cybercafe-newcms/#/noPower' : '/cybercafe-cms/#/testLogin', ORIGIN).href;
  }
  function linkProject() {
    try { return new URL(location.href).searchParams.get('__cafe_project') || ''; } catch { return ''; }
  }
  function setProjectCookie(project) {
    if (!project || project === 'power') return;
    try {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = PROJECT_COOKIE + '=' + encodeURIComponent('cybercafe-' + project)
        + '; Path=/; Max-Age=900; SameSite=Lax' + secure;
    } catch { /* Cookie may be unavailable. */ }
  }
  const originalPush = history.pushState;
  const originalReplace = history.replaceState;
  try {
    const stored = window.name.startsWith(PREFIX) ? window.name.slice(PREFIX.length) : storage?.getItem(STORAGE_KEY);
    if (stored) {
      const saved = JSON.parse(stored);
      previousName = typeof saved.previousName === 'string' ? saved.previousName : '';
      if (saved.expiresAt > Date.now() && saved.expiresAt <= Date.now() + TTL && targetOf(saved.url)) state = saved;
      else { window.name = previousName; storage?.removeItem(STORAGE_KEY); }
    }
  } catch { /* Unavailable storage or damaged metadata must not prevent a new tool entry. */ }
  try {
    const url = new URL(location.href);
    if (url.searchParams.has(PARAM)) {
      const target = targetOf(url.searchParams.get(PARAM));
      if (target) {
        explicitTarget = true;
        state = { ...target, expiresAt: Date.now() + TTL, loginSeen: false, attempted: false };
        save();
      }
      url.searchParams.delete(PARAM);
      originalReplace.call(history, history.state, '', url.href);
    }
  } catch { /* Invalid or expired return metadata never changes the application's navigation. */ }
  if (location.pathname === '/cybercafe-power/') {
    // Only explicit tool metadata can activate login adaptation. A cookie or
    // ordinary referrer alone must not alter a normal business login.
    const project = linkProject();
    const configured = project && configuredTarget(project);
    // A new explicit project choice takes precedence over a previous tab's
    // pending return. An explicit deep-link return URL still has highest priority.
    if (!explicitTarget && configured && state?.project !== project) {
      state = { ...configured, expiresAt: Date.now() + TTL, loginSeen: false, attempted: false };
      save();
    }
    if (!state) {
      if (configured) {
        state = { ...configured, expiresAt: Date.now() + TTL, loginSeen: false, attempted: false };
        save();
      }
    } else {
      const route = new URL(state.url).hash.slice(1).split('?')[0] || '/';
      if (route === '/' || bootstrap.test(route)) {
        const configured = configuredTarget(state.project);
        if (configured) {
          state = { ...configured, expiresAt: Date.now() + TTL, loginSeen: false, attempted: false };
          save();
        }
      }
    }
  }
  if (!state) return;
  // Keep only this document's tool-entry scope after its one-shot CMS return
  // completes; business logout can happen later without reactivating routing.
  const loginEntry = { project: state.project, expiresAt: state.expiresAt };
  setProjectCookie(state.project);
  // Login clears business session data. Preserve only our expiring return URL,
  // never account credentials; mirror it because window.name can be reset on navigation.
  if (originalClear) {
    clearWrapper = window.Storage.prototype.clear = function (...args) {
      const result = originalClear.apply(this, args);
      if (this === storage && read()) save();
      return result;
    };
  }

  window.__cafeReturn = {
    read,
    cancel,
    loginURL(fallback) {
      const target = read();
      const cmsEntry = target?.project === 'cms'
        || (!target && loginEntry.project === 'cms' && Date.now() <= loginEntry.expiresAt);
      if (cmsEntry && location.pathname === '/cybercafe-cms/' && !hasCmsSession()) {
        return new URL('/cybercafe-cms/#/testLogin', ORIGIN).href;
      }
      const newCmsEntry = target?.project === 'newcms'
        || (!target && loginEntry.project === 'newcms');
      if (!newCmsEntry || location.pathname !== '/cybercafe-newcms/') return fallback;
      // The business response handler still rejects expired sessions and
      // clears its own credentials. Only adapt its final login destination.
      return new URL('/cybercafe-cms/#/testLogin', ORIGIN).href;
    },
    resumeAfterLogin() {
      if (!read()) return false;
      // Only portal.js calls this after a successful native login response.
      // A genuine new login may resume the target; rejected routes alone may not.
      if ((state.redirectCount || 0) >= 6) { cancel(); return false; }
      state.returnAttempted = false;
      state.attempted = false;
      state.hubPortalRedirect = false;
      state.loginSeen = true;
      save();
      return true;
    },
    beginExchange(project) {
      const target = read();
      if (!target || target.project !== project || state.attempted || state.returnAttempted) return false;
      state.attempted = true;
      state.loginSeen = true;
      save();
      return true;
    },
  };
  function check() {
    const target = read();
    if (!target) { cancel(); return; }
    const current = /^\/cybercafe-([a-z0-9-]+)\//.exec(location.pathname)?.[1];
    if (current && current !== target.project && current !== 'power' && !(current === 'cms' && target.project === 'newcms')) { cancel(); return; }
    const route = location.hash.slice(1).split('?')[0] || '/';
    // One final business-page return per explicit tool entry. Keep the login
    // adapter scoped, but leave rejected routes to the business router.
    if (state.returnAttempted) return;
    if (current === 'cms' && target.project === 'newcms' && route === '/testLogin'
        && (state.handoff || state.attempted)) {
      state.handoff = false;
      state.attempted = false;
      state.loginSeen = true;
      save();
    }
    // CMS owns authentication, menu installation and rejected-route handling.
    // A tool return is one-shot, including across a document reload. Never
    // bounce an unavailable target back through login/404 repeatedly.
    if (current === 'cms' && target.project === 'cms' && state.cmsReturnAttempted) { cancel(); return; }
    // After the portal exchange, /freeLogin must initialize hub's own session.
    // Re-entering the portal here strands an already authenticated user there.
    if (current === 'hub' && route === '/freeLogin' && state && !state.hubPortalRedirect
        && !state.attempted && !hasHubSession()) {
      state.hubPortalRedirect = true;
      save();
      redirect(new URL('/cybercafe-power/#/amsportal', ORIGIN).href);
      return;
    }
    // CMS / New CMS have their own login, but the unified SSO may land on the
    // power portal. Return only these two targets to their business pages;
    // portal projects continue to use portal.js, and all other projects keep
    // their existing login flow.
    if (current === 'power' && route === '/amsportal' && state.loginSeen
        && (target.project === 'cms' || target.project === 'newcms') && !state.powerReturned) {
      state.loginSeen = false;
      state.powerReturned = true;
      save();
      redirect(target.project === 'newcms' ? newCmsDestination(target) : target.url);
      return;
    }
    if (current === target.project && (current === 'cms' || current === 'newcms')
        && !bootstrap.test(route) && route !== '/' && !state.loginSeen) {
      const authenticated = current === 'cms' ? hasCmsSession() : hasNewCmsSession();
      if (!authenticated) {
        state.loginSeen = true;
        save();
        redirect(current === 'newcms' ? newCmsDestination(target) : new URL('/cybercafe-cms/#/testLogin', ORIGIN).href);
        return;
      }
    }
    const isBootstrap = route === '/' || bootstrap.test(route);
    if (isBootstrap) {
      if (!state.loginSeen) { state.loginSeen = true; save(); }
    } else if (state.loginSeen && current === target.project) {
      if (current === 'cms' && !hasCmsSession()) return;
      const targetRoute = new URL(target.url).hash.slice(1).split('?')[0] || '/';
      if (current === 'cms') {
        const destination = new URL(target.url);
        const currentPage = new URL(location.href);
        // Tool-only entry parameters must not force a reload of an otherwise
        // identical authorized route.
        for (const key of [PARAM, '__cafe_project', '__cafe_open']) {
          destination.searchParams.delete(key);
          currentPage.searchParams.delete(key);
        }
        if (targetRoute === '/' || bootstrap.test(targetRoute) || currentPage.href === destination.href) { cancel(); return; }
        state.cmsReturnAttempted = true;
        state.loginSeen = false;
        save();
        redirect(target.url);
        return;
      }
      state.loginSeen = false;
      state.attempted = false;
      state.handoff = false;
      // Entry/login routes mean "this module"; do not bounce back from its first authorized page.
      if (targetRoute !== '/' && !bootstrap.test(targetRoute) && location.href !== target.url) {
        state.returnAttempted = true;
        save();
        redirect(target.url);
        return;
      }
      state.url = location.href;
      save();
    } else if (state.loginSeen && current === 'cms' && target.project === 'newcms' && !state.handoff && hasCmsSession()) {
      // CMS login is shared by New CMS. After CMS authenticates, hand off to the
      // New CMS session initialization instead of skipping straight to a business page.
      state.handoff = true;
      save();
      redirect(newCmsDestination(target));
      return;
    } else if (!state.loginSeen && current === target.project) {
      // Follow normal in-module navigation, so a later login resumes the latest page.
      state.url = location.href;
      save();
    }
  }
  // Store's header logo is an explicit return to the shared portal, not an
  // expired-login redirect. Cancel before Vue's click handler navigates away.
  function onExplicitPortalNavigation(event) {
    if (location.pathname === '/cybercafe-store/'
        && event.target?.closest?.('.header .logo')) cancel();
  }
  document.addEventListener('click', onExplicitPortalNavigation, true);
  function schedule() {
    if (location.pathname !== '/cybercafe-cms/' || read()?.project !== 'cms') { check(); return; }
    if (routeTimer != null) return;
    routeTimer = window.setTimeout(() => { routeTimer = null; check(); }, 0);
  }
  pushWrapper = history.pushState = function (...args) { const result = originalPush.apply(this, args); schedule(); return result; };
  replaceWrapper = history.replaceState = function (...args) { const result = originalReplace.apply(this, args); schedule(); return result; };
  window.addEventListener('hashchange', check);
  window.addEventListener('popstate', check);
  window.addEventListener('DOMContentLoaded', check, { once: true });
  check();
})();
