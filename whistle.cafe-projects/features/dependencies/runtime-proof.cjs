const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { join, resolve } = require('node:path');
const { stateDir } = require('../workspace/store.cjs');
const fileFor = directory => join(stateDir, 'dependency-runtimes', createHash('sha256').update(resolve(directory)).digest('hex') + '.json');
function fingerprint(directory) {
  const modules = fs.statSync(join(directory, 'node_modules'));
  const hash = createHash('sha256').update(JSON.stringify([modules.ino, modules.birthtimeMs]));
  for (const name of ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) {
    try { hash.update(name).update(fs.readFileSync(join(directory, name))); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const name of ['.package-lock.json', '.modules.yaml']) {
    try { const info = fs.statSync(join(directory, 'node_modules', name)); hash.update(JSON.stringify([name, info.size, info.mtimeMs])); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return hash.digest('hex');
}
function invalidate(directory) { fs.rmSync(fileFor(directory), { force: true }); }
function record(directory, runtime) {
  const file = fileFor(directory);
  const data = { version: runtime.version, fingerprint: fingerprint(directory), installedAt: new Date().toISOString(), arch: process.arch, platform: process.platform };
  fs.mkdirSync(join(stateDir, 'dependency-runtimes'), { recursive: true });
  const temp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600 }); fs.renameSync(temp, file);
}
function check(directory, runtime) {
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(fileFor(directory), 'utf8'));
    if (!saved || typeof saved.version !== 'string' || saved.fingerprint !== fingerprint(directory) || saved.arch !== process.arch || saved.platform !== process.platform) saved = null;
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code) && !(error instanceof SyntaxError)) throw error;
    saved = null;
  }
  if (!saved) return { state: 'unknown', message: '现有依赖没有有效的 Node 安装记录，兼容性未确认。' };
  if (!runtime) return { state: 'recorded', installedVersion: saved.version, message: `依赖由 Node ${saved.version} 安装。` };
  if (saved.version !== runtime.version) return { state: 'mismatch', installedVersion: saved.version, message: `依赖由 Node ${saved.version} 安装，当前选择 Node ${runtime.version}。` };
  return { state: 'matched', installedVersion: saved.version, message: `依赖安装环境与 Node ${runtime.version} 一致。` };
}
module.exports = { invalidate, record, check };
