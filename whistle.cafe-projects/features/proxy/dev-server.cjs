// Only publish matchers. Targets, rewrites and credentials stay with the dev server.
const fs = require('node:fs');
const { join } = require('node:path');

function reportPath(stateDir, pid, port) {
  return join(stateDir, 'cache', `dev-proxy-${pid}-${port}.json`);
}

function report(server, engine, paths) {
  if (!server) return;
  const publish = () => {
    const port = server.address()?.port;
    if (!port || !process.env.CAFE_STATE_DIR) return;
    const file = reportPath(process.env.CAFE_STATE_DIR, process.pid, port);
    try {
      fs.mkdirSync(join(process.env.CAFE_STATE_DIR, 'cache'), { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify({ engine, paths }));
      fs.renameSync(file + '.tmp', file);
      server.once('close', () => {
        try { fs.rmSync(file, { force: true }); } catch {}
      });
    } catch (error) {
      console.warn('[Cybercafe] 无法上报开发服务器代理规则', error.code || error.message);
    }
  };
  if (server.listening) publish();
  else server.once('listening', publish);
}

function webpackPaths(proxy) {
  if (!Array.isArray(proxy)) return Object.entries(proxy || {})
    .filter(([, options]) => !options?.bypass && !options?.pathFilter)
    .map(([path]) => path);
  return proxy.flatMap(options => {
    if (!options || options.bypass) return [];
    const filter = options.pathFilter ?? options.context;
    return typeof filter === 'string' ? [filter] : Array.isArray(filter) ? filter : [];
  });
}

module.exports = { report, reportPath, webpackPaths };
