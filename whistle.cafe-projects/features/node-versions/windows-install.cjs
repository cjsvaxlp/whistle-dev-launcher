const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

function compatibleSettings(settings) {
  // Only migrate the two known legacy archive mirrors, never arbitrary user URLs.
  return settings.replace(/^(\s*(?:node_mirror|npm_mirror)\s*:\s*)https?:\/\/npm\.taobao\.org(\/mirrors\/(?:node|npm)\/?)(\s*)$/gmi,
    '$1https://npmmirror.com$2$3');
}

async function installWindowsNode(manager, root, version, run, environment = process.env) {
  let temporary;
  let home = root;
  try {
    let settings;
    try { settings = fs.readFileSync(join(root, 'settings.txt'), 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (settings !== undefined) {
      const compatible = compatibleSettings(settings);
      if (compatible !== settings) {
        // nvm reads settings from NVM_HOME, but installs into its configured root.
        // Keep the global file, proxy and active Node symlink untouched.
        temporary = fs.mkdtempSync(join(tmpdir(), 'cafe-nvm-'));
        fs.writeFileSync(join(temporary, 'settings.txt'), compatible.replace(/%NVM_HOME%/gi, () => root), { mode: 0o600 });
        home = temporary;
      }
    }
    return await run(manager, ['install', version], {
      timeout: 300000, windowsHide: true, cwd: root,
      env: { ...environment, NVM_HOME: home },
    });
  } finally {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  }
}
module.exports = { compatibleSettings, installWindowsNode };
