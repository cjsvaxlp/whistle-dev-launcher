const { readFileSync } = require('node:fs');
const { reportPath } = require('./dev-server.cjs');
const { prefixOf } = require('../../../business/config.cjs');

const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function readPaths(stateDir, { pid, port, engine }) {
  if (!/^[1-9]\d*$/.test(String(pid)) || !Number.isInteger(port)) return [];
  try {
    const data = JSON.parse(readFileSync(reportPath(stateDir, pid, port), 'utf8'));
    return data.engine === engine && Array.isArray(data.paths) ? data.paths : [];
  } catch {
    return [];
  }
}

function matcher(path, engine) {
  if (typeof path !== 'string' || /\s/.test(path)) return;
  if (/^\/[\w./~%-]+$/.test(path)) return escapeRegex(path);
  if (engine !== 'vite' || !path.startsWith('^/') || /\\[1-9]/.test(path)) return;
  try {
    // An anchored Vite matcher is applied to the path, including its query.
    return new RegExp(path.slice(1)).source;
  } catch {
    return;
  }
}

function apiRules(testHost, stateDir, instances) {
  const routes = new Map();
  for (const [project, instance] of Object.entries(instances)) {
    for (const path of new Set(readPaths(stateDir, instance))) {
      const pattern = matcher(path, instance.engine);
      if (!pattern) continue;
      if (!routes.has(pattern)) routes.set(pattern, []);
      routes.get(pattern).push({ project, path, ...instance });
    }
  }
  const rules = [];
  for (const [pattern, owners] of [...routes].sort(([a], [b]) => b.length - a.length)) {
    for (const { project, path, host = '127.0.0.1', port, engine } of owners) {
      // Several projects share the same API prefix. In that case only the
      // originating project page can disambiguate the destination.
      const origin = `^https?:\\/\\/${escapeRegex(testHost)}`;
      const filter = owners.length > 1
        ? ` includeFilter://reqH.referer:/${origin}${escapeRegex(prefixOf(project))}/`
        : '';
      rules.push(`# ${path} → ${project} 的 ${engine} 代理`);
      rules.push(`/${origin}(?=(?:${pattern}))(\\/.*)$/ http://${host}:${port}$1 reqHeaders://host=${host}:${port} cache://no-store resHeaders://x-cafe-api-proxy=${project}-${engine}${filter}`);
    }
  }
  return rules;
}

module.exports = { apiRules };
