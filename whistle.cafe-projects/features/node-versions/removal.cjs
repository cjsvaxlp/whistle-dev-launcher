const fs = require('node:fs');
const { join, resolve, relative, isAbsolute, delimiter } = require('node:path');
let removing = false;

function inside(file, directory) {
  try {
    const part = relative(fs.realpathSync(directory), fs.realpathSync(file));
    return part === '' || (!part.startsWith('..') && !isAbsolute(part));
  } catch { return false; }
}
function reason(item, store, busyReason = '') {
  if (item.source !== 'nvm') return '本机 Node 不由 nvm 管理，不能在这里删除。';
  // The plugin runs under Whistle's Node. Keep its runtime protected even if
  // nvm's active symlink was switched after this process started.
  if (item.version === process.version) return 'Whistle 正在使用此版本，不能删除。';
  const directory = join(store.versionsRoot(), item.version);
  try { if (fs.lstatSync(directory).isSymbolicLink()) return '版本目录是符号链接，请在 nvm 中手动处理。'; }
  catch (error) { if (error.code === 'ENOENT') return '该版本已不存在，请刷新。'; throw error; }
  if (inside(process.execPath, directory)) return 'Whistle 正在使用此版本，不能删除。';
  if (busyReason) return busyReason;
  let configuredLink = '';
  if (process.platform === 'win32') {
    try {
      const settings = fs.readFileSync(join(store.root(), 'settings.txt'), 'utf8').replace(/^\uFEFF/, '');
      const value = settings.match(/^\s*path\s*:\s*(.+?)\s*$/mi)?.[1];
      if (value) {
        const expanded = value.replace(/%([^%]+)%/g, (match, key) => {
          if (key.toUpperCase() === 'NVM_HOME') return store.root();
          const name = Object.keys(process.env).find(name => name.toUpperCase() === key.toUpperCase());
          return name ? process.env[name] : match;
        });
        configuredLink = join(resolve(store.root(), expanded), 'node.exe');
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const executables = [configuredLink, process.env.NVM_SYMLINK && join(process.env.NVM_SYMLINK, 'node.exe'),
    ...(process.env.PATH || '').split(delimiter).filter(Boolean).map(bin => join(bin, process.platform === 'win32' ? 'node.exe' : 'node'))];
  if (executables.filter(Boolean).some(file => inside(file, directory))) return '此版本正在本机环境中使用，请先切换默认 Node 版本。';
  const users = store.users?.(item.version) || [];
  if (users.length) return '项目已选择此版本：' + users.join('、') + '。请先为项目选择其他版本。';
  if (process.platform !== 'win32') {
    try {
      const value = fs.readFileSync(join(store.root(), 'alias/default'), 'utf8').trim().replace(/^v/, '');
      if (/^\d+(?:\.\d+){0,2}$/.test(value)
          && (item.version === 'v' + value || item.version.startsWith('v' + value + '.'))) return '此版本是 nvm 的默认版本，请先调整默认版本。';
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return '';
}
async function removeVersion(store, version, run, busyReason) {
  if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version || '')) throw new Error('请选择有效的已安装 Node 版本。');
  if (removing) throw new Error('已有 Node 删除任务正在执行。');
  removing = true;
  try {
    const item = [...store.versions(), ...(store.unavailableVersions?.() || [])].find(item => item.source === 'nvm' && item.version === version);
    if (!item || !store.installed()) throw new Error('该 nvm 版本已不存在，请刷新。');
    const blocked = reason(item, store, busyReason());
    if (blocked) throw new Error(blocked);
    const args = ['uninstall', version.slice(1)];
    const result = process.platform === 'win32'
      ? await run(store.manager(), args, { timeout: 120000, windowsHide: true, cwd: store.root(), env: { ...process.env, NVM_HOME: store.root() } })
      : await run('/bin/bash', ['-c', '. "$1" --no-use && nvm uninstall "$2"', 'cafe-nvm', store.manager(), version.slice(1)], { timeout: 120000, env: { ...process.env, NVM_DIR: store.root() } });
    if (fs.existsSync(join(store.versionsRoot(), version))) {
      const error = new Error('nvm 未删除该版本，请查看失败详情。');
      Object.assign(error, { cmd: store.manager() + ' ' + args.join(' '), code: 0, stdout: result.stdout, stderr: result.stderr });
      throw error;
    }
  } finally { removing = false; }
}
module.exports = { reason, removeVersion, isRemoving: () => removing };
