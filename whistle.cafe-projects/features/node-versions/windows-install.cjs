const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

function compatibleSettings(settings) {
  // Only migrate the two known legacy archive mirrors, never arbitrary user URLs.
  return settings.replace(/^(\s*(?:node_mirror|npm_mirror)\s*:\s*)https?:\/\/npm\.taobao\.org(\/mirrors\/(?:node|npm)\/?)(\s*)$/gmi,
    '$1https://npmmirror.com$2$3');
}

async function installWindowsNode(manager, root, version, run, environment = process.env, versionsRoot = root) {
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
    const result = await run(manager, ['install', version], {
      timeout: 300000, windowsHide: true, cwd: root,
      env: { ...environment, NVM_HOME: home },
    });
    const directory = join(versionsRoot, 'v' + version);
    const node = join(directory, 'node.exe');
    const legacyNode = join(directory, 'node64.exe');
    // Older nvm-windows keeps the binary under node64.exe until `nvm use`.
    // Supply the standard name without changing the active global symlink.
    if (!fs.existsSync(node) && fs.existsSync(legacyNode)) {
      const checked = await run(legacyNode, ['--version'], {
        timeout: 10000, windowsHide: true, cwd: directory, env: { ...environment, NVM_HOME: root },
      });
      if (String(checked.stdout || '').trim() !== 'v' + version) {
        const error = new Error('安装目录中的 Node 版本与请求不符，未修改项目版本。');
        Object.assign(error, { incomplete: true, cmd: legacyNode + ' --version', code: 0, stdout: checked.stdout, stderr: checked.stderr });
        throw error;
      }
      try { fs.copyFileSync(legacyNode, node, fs.constants.COPYFILE_EXCL); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    return result;
  } finally {
    if (temporary) fs.rmSync(temporary, { recursive: true, force: true });
  }
}
module.exports = { compatibleSettings, installWindowsNode };
