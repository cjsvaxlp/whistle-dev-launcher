const { createRequire } = require('node:module');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');
const { report } = require('./dev-server.cjs');

async function start() {
  const projectRequire = createRequire(join(process.cwd(), 'package.json'));
  const vitePackage = projectRequire.resolve('vite/package.json');
  const viteEntry = new URL('./dist/node/index.js', pathToFileURL(vitePackage));
  const { createServer } = await import(viteEntry);
  const { values: { mode, host, base } } = parseArgs({
    options: { mode: { type: 'string' }, host: { type: 'string' }, base: { type: 'string' } },
  });
  const server = await createServer({
    mode, base, server: { host },
    plugins: [{
      name: 'cybercafe-report-proxy',
      configureServer({ httpServer, config }) {
        const paths = Object.entries(config.server.proxy || {})
          .filter(([, options]) => !options?.bypass)
          .map(([path]) => path);
        report(httpServer, 'vite', paths);
      },
    }],
  });
  await server.listen();
  server.printUrls();
}

start().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
