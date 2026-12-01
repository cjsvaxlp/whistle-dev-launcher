const { existsSync, readFileSync, realpathSync } = require('node:fs');
const { createRequire } = require('node:module');
const { delimiter, dirname, join } = require('node:path');
const { isWindows, readWorkspace } = require('../../shared/config/config.cjs');

const LOCKFILES = { npm: 'package-lock.json', pnpm: 'pnpm-lock.yaml', yarn: 'yarn.lock' };

function readOptional(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return '';
  }
}

function projectManifest(directory) {
  return JSON.parse(readOptional(join(directory, 'package.json')) || '{}');
}

function pinAt(directory, manifest) {
  return readOptional(join(directory, '.nvmrc')).trim()
    || readOptional(join(directory, '.node-version')).trim()
    || manifest.volta?.node
    || '';
}

function loadSemver() {
  try {
    return require('semver');
  } catch {
    // Standard Node installations bundle semver with npm.
    const bin = dirname(process.execPath);
    const npm = isWindows ? join(bin, 'node_modules', 'npm', 'package.json') : realpathSync(join(bin, 'npm'));
    return createRequire(npm)('semver');
  }
}

function nodeRequirements(directory) {
  const manifest = projectManifest(directory);
  const workspace = readWorkspace();
  const pin = pinAt(directory, manifest) || (workspace && pinAt(workspace, projectManifest(workspace)));
  const engine = manifest.engines?.node;
  const ranges = [pin, engine].filter(Boolean);
  const semver = ranges.length ? loadSemver() : null;
  for (const range of ranges) {
    if (!semver.validRange(range)) throw new Error('无法识别项目的 Node 版本声明：' + range);
  }
  return { ranges, semver: semver || loadSemver() };
}

function nodeRuntime(directory) {
  const { ranges, semver } = nodeRequirements(directory);
  const { node, version } = require('../node-versions/store.cjs').choose(directory, ranges, semver);
  return { node, version };
}

function runtimePath(runtime) {
  return [dirname(runtime.node), process.env.PATH].filter(Boolean).join(delimiter);
}

function installPolicy(directory) {
  const managerField = projectManifest(directory).packageManager;
  const declared = typeof managerField === 'string' && /^(npm|pnpm|yarn)@(\d+)\./.exec(managerField);
  if (managerField && !declared) throw new Error('暂不支持项目声明的包管理器：' + managerField);
  const existing = Object.keys(LOCKFILES).filter(manager => existsSync(join(directory, LOCKFILES[manager])));
  const manager = declared && (!existing.length || existing.includes(declared[1])) ? declared[1] : existing[0] || 'npm';
  const lockfile = existing.includes(manager) ? LOCKFILES[manager] : null;
  const mismatch = declared && declared[1] !== manager;
  return {
    manager,
    lockfile,
    pin: declared && !mismatch ? managerField : '',
    major: declared && !mismatch ? Number(declared[2]) : null,
    notice: mismatch ? '项目声明 ' + managerField.split('+')[0] + '，缺少对应锁文件，按现有 ' + lockfile + ' 安装。' : '',
  };
}

function installInvocation(runtime, policy) {
  const { manager, lockfile, pin, major } = policy;
  const bin = dirname(runtime.node);
  const commandPath = name => join(bin, isWindows ? name + '.cmd' : name);
  let command = commandPath(manager);
  let args;
  if (manager === 'npm') {
    args = [lockfile ? 'ci' : 'install', '--prefer-offline', '--no-audit', '--no-fund'];
  } else if (manager === 'pnpm') {
    args = ['install', '--prefer-offline', ...(lockfile ? ['--frozen-lockfile'] : [])];
  } else {
    args = ['install', ...(lockfile && major === 1 ? ['--frozen-lockfile'] : lockfile && major ? ['--immutable'] : [])];
  }
  const corepack = commandPath('corepack');
  if (pin || (!existsSync(command) && manager !== 'npm')) {
    if (!existsSync(corepack)) throw new Error('所选 Node ' + runtime.version + ' 缺少 Corepack，无法运行 ' + (pin || manager) + '。');
    command = corepack;
    args.unshift(manager);
  }
  if (!existsSync(command)) throw new Error('所选 Node ' + runtime.version + ' 缺少 ' + manager + '。');
  return { command, args };
}

module.exports = { nodeRequirements, nodeRuntime, runtimePath, installPolicy, installInvocation };
