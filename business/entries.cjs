const { config, entryUrl, loginTargets } = require('./config.cjs');

function loginTarget(project) {
  const value = loginTargets[project];
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, entryUrl);
    if (url.origin !== new URL(entryUrl).origin) return null;
    return url;
  } catch { return null; }
}

function projectPageUrl(project, { channelCode } = {}) {
  const target = new URL('/cybercafe-' + project + '/', entryUrl);
  const route = config.projects[project]?.route;
  if (route) target.hash = route;
  if (project === 'game' && channelCode) target.hash += '?' + new URLSearchParams({ channelCode });
  // Preserve the existing login/session-exchange entry, carrying the intended module separately.
  const launch = config.projects[project]?.portal ? new URL(entryUrl)
    : config.projects[project]?.cms ? (loginTarget(project) || new URL(target)) : new URL(target);
  const returnTarget = loginTarget(project) || target;
  launch.searchParams.set('__cafe_return', returnTarget.pathname + returnTarget.search + returnTarget.hash);
  // The launch URL can be the shared power portal. Keep the intended project
  // so the browser opener does not reuse an unrelated power tab.
  launch.searchParams.set('__cafe_project', project);
  // Make every open a fresh URL so a reused tab navigates instead of showing a
  // stale page whose old remote chunk may already be gone.
  launch.searchParams.set('__cafe_open', Date.now().toString(36));
  return launch.href;
}

module.exports = { projectPageUrl, loginTarget };
