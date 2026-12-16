const { createRequire } = require('node:module');
const { join } = require('node:path');
const { report, webpackPaths } = require('./dev-server.cjs');

const projectRequire = createRequire(join(process.cwd(), 'package.json'));
const Server = projectRequire(process.env.WEBPACK_DEV_SERVER_PACKAGE || 'webpack-dev-server');
const start = Server.prototype.start;
if (typeof start === 'function') {
  Server.prototype.start = async function (...args) {
    const result = await start.apply(this, args);
    report(this.server, 'webpack', webpackPaths(this.options.proxy));
    return result;
  };
}
