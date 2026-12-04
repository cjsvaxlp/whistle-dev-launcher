const fs = require('node:fs');
const { join, resolve, delimiter } = require('node:path');
const { homedir } = require('node:os');
const { stateDir, readWorkspace } = require('../workspace/store.cjs');
const win = process.platform === 'win32';
const file = join(stateDir, 'node-versions.json');
function root() {
  const candidates = win
    ? [process.env.NVM_HOME, process.env.APPDATA && join(process.env.APPDATA, 'nvm'), process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'nvm'), process.env.ProgramFiles && join(process.env.ProgramFiles, 'nvm'), process.env.ProgramData && join(process.env.ProgramData, 'nvm'), process.env.SystemDrive && join(process.env.SystemDrive + '/', 'nvm4w'), ...(process.env.PATH || '').split(delimiter)]
    : [process.env.NVM_DIR, process.env.XDG_CONFIG_HOME && join(process.env.XDG_CONFIG_HOME, 'nvm'), join(homedir(), '.nvm'), '/opt/homebrew/opt/nvm', '/usr/local/opt/nvm', '/usr/local/share/nvm'];
  return candidates.filter(Boolean).find(path => (fs.existsSync(join(path, win ? 'nvm.exe' : 'nvm.sh')) || (!win && fs.existsSync(join(path, 'versions/node')))))
    || (win ? process.env.NVM_HOME || join(process.env.APPDATA || homedir(), 'nvm') : process.env.NVM_DIR || join(homedir(), '.nvm'));
}
function manager() {
  if (win) return join(root(), 'nvm.exe');
  return [join(root(), 'nvm.sh'), '/opt/homebrew/opt/nvm/nvm.sh', '/usr/local/opt/nvm/nvm.sh'].find(path => fs.existsSync(path)) || join(root(), 'nvm.sh');
}
function installed() { return fs.existsSync(manager()); }
let localCache;
function localVersions() {
  const signature = [process.execPath, process.env.PATH].join('|');
  if (localCache?.signature === signature && Date.now() - localCache.at < 30000) return localCache.items;
  const items = [];
  if (process.execPath && process.version) items.push({ node: process.execPath, version: process.version, source: 'local' });
  const seen = new Set(items.map(item => item.node));
  for (const bin of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    const node = join(bin, win ? 'node.exe' : 'node');
    if (seen.has(node) || !fs.existsSync(node)) continue;
    seen.add(node);
    try {
      const version = require('node:child_process').execFileSync(node, ['--version'], { encoding: 'utf8', timeout: 1500, windowsHide: true }).trim();
      if (/^v\d+\.\d+\.\d+$/.test(version)) items.push({ node, version, source: 'local' });
    } catch { /* An unusable PATH entry must not prevent using another Node. */ }
  }
  localCache = { signature, at: Date.now(), items };
  return items;
}
function versionsRoot() {
  const managerRoot = root();
  if (!win) return join(managerRoot, 'versions/node');
  try {
    const settings = fs.readFileSync(join(managerRoot, 'settings.txt'), 'utf8');
    const configured = /^\s*root\s*:\s*(.*?)\s*$/im.exec(settings)?.[1];
    if (configured) {
      const environment = Object.fromEntries(Object.entries(process.env).map(([key, value]) => [key.toLowerCase(), value]));
      const expanded = configured.replace(/%([^%]+)%/g, (match, key) => environment[key.toLowerCase()] ?? match);
      if (!/%[^%]+%/.test(expanded)) return resolve(managerRoot, expanded);
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  return managerRoot;
}
function unavailableVersions() {
  if (!win || !installed()) return [];
  const base = versionsRoot();
  try {
    return fs.readdirSync(base).filter(name => /^v\d+\.\d+\.\d+$/.test(name))
      .filter(version => !fs.existsSync(join(base, version, 'node.exe')))
      .map(version => ({ version, source: 'nvm', available: false,
        node: join(base, version, 'node.exe'), unavailableReason: '版本目录存在，但缺少 node.exe，请重新安装该版本。' }));
  } catch (error) { if (error.code !== 'ENOENT') throw error; return []; }
}
function versions() {
  const items = [];
  if (installed()) {
    const base = versionsRoot();
    try {
      items.push(...fs.readdirSync(base).filter(name => /^v\d+\.\d+\.\d+$/.test(name)).map(version => ({ version, source: 'nvm',
        node: join(base, version, ...(win ? ['node.exe'] : ['bin/node'])) })).filter(item => fs.existsSync(item.node)));
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const item of localVersions()) if (fs.existsSync(item.node) && !items.some(existing => existing.version === item.version)) items.push(item);
  return items;
}
function prefs() { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; } }
function key(directory) { return JSON.stringify([readWorkspace(), resolve(directory)]); }
function selected(directory) { return prefs()[key(directory)] || ''; }
function save(directory, version) {
  if (version && !versions().some(item => item.version === version)) throw new Error('所选 Node 已不存在，请刷新版本列表');
  const data = prefs(); data[key(directory)] = version;
  fs.mkdirSync(stateDir, { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 }); fs.renameSync(temp, file);
}
function users(version) {
  const names = [];
  for (const [key, value] of Object.entries(prefs())) {
    if (value !== version) continue;
    try {
      const [, directory] = JSON.parse(key);
      if (typeof directory === 'string' && fs.existsSync(join(directory, 'package.json'))) names.push(directory.split(/[\\/]/).pop());
    } catch { /* Ignore obsolete or invalid project records. */ }
  }
  return [...new Set(names)];
}
function choose(directory, ranges, semver, wanted = selected(directory)) {
  const all = versions();
  const matches = item => ranges.every(range => semver.satisfies(item.version, range));
  if (wanted) {
    const item = all.find(item => item.version === wanted);
    if (!item) throw new Error('所选 Node 已被删除，请重新选择');
    if (!matches(item)) throw new Error('所选 Node ' + wanted + ' 不符合项目要求：' + ranges.join(' 且 '));
    return item;
  }
  const compatible = all.filter(matches).sort((a, b) => semver.rcompare(a.version, b.version));
  if (!compatible.length) throw new Error('本机没有兼容的 Node，可安装 nvm 后获取项目要求的版本：' + (ranges.join(' 且 ') || '任意已安装版本'));
  const current = compatible.find(item => {
    try { return item.version === process.version && fs.realpathSync(item.node) === fs.realpathSync(process.execPath); } catch { return false; }
  });
  return current || compatible[0];
}
module.exports = { root, manager, installed, versionsRoot, versions, unavailableVersions, selected, save, choose, users };
