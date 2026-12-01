const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const vm = require('node:vm');

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: nvm selections isolated by workspace; missing and incompatible versions fail`, t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'cafe-node-versions-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const root = join(directory, 'nvm');
    let workspace = '/clone-a';
    const context = vm.createContext({ module: { exports: {} }, process: { platform, pid: process.pid, env: { NVM_DIR: root, NVM_HOME: root } }, require: name => {
      if (name === 'node:os') return { homedir: () => directory };
      if (name === '../workspace/store.cjs') return { stateDir: directory, readWorkspace: () => workspace };
      return require(name);
    } });
    vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/store.cjs'), 'utf8'), context);
    const store = context.module.exports;
    const semver = { satisfies: (version, range) => version === range, rcompare: (a, b) => b.localeCompare(a) };
    assert.equal(store.installed(), false);
    assert.throws(() => store.choose('/project', [], semver), /安装 nvm/);
    fs.mkdirSync(root);
    fs.writeFileSync(join(root, platform === 'win32' ? 'nvm.exe' : 'nvm.sh'), '');
    const bin = platform === 'win32' ? join(root, 'v22.14.0') : join(root, 'versions/node/v22.14.0/bin');
    fs.mkdirSync(bin, { recursive: true });
    const executable = join(bin, platform === 'win32' ? 'node.exe' : 'node');
    fs.writeFileSync(executable, '');
    assert.equal(store.versions().length, 1);
    assert.equal(store.choose('/project', [], semver).node, executable);
    store.save('/project', 'v22.14.0');
    assert.equal(store.selected('/project'), 'v22.14.0');
    assert.throws(() => store.choose('/project', ['v20.0.0'], semver), /不符合/);
    workspace = '/clone-b';
    assert.equal(store.selected('/project'), '');
    workspace = '/clone-a';
    fs.unlinkSync(executable);
    assert.throws(() => store.choose('/project', [], semver), /已被删除/);
    store.save('/project', '');
    assert.equal(store.selected('/project'), '');
    assert.throws(() => store.save('/project', 'v99.0.0'), /已不存在/);
  });
}

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: no nvm reuses compatible local Node without installation`, t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'cafe-local-node-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const context = vm.createContext({ module: { exports: {} }, process: { platform, pid: process.pid,
      version: process.version, execPath: process.execPath, env: { NVM_DIR: join(directory, 'missing'), NVM_HOME: join(directory, 'missing'), PATH: '' } }, require: name => {
      if (name === 'node:os') return { homedir: () => directory };
      if (name === '../workspace/store.cjs') return { stateDir: directory, readWorkspace: () => '/workspace' };
      return require(name);
    } });
    vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/store.cjs'), 'utf8'), context);
    const store = context.module.exports;
    const semver = require('../features/runtime/runtime.cjs').nodeRequirements('/nonexistent-project').semver;
    assert.equal(store.choose('/project', [process.version], semver).node, process.execPath);
    assert.equal(fs.existsSync(join(directory, 'missing')), false);
  });
}

test('Windows nvm installer uses a hidden direct winget process and silent flags', async () => {
  const calls = [];
  let projectBusy = false;
  const context = vm.createContext({ module: { exports: {} }, process: { platform: 'win32' }, console, URLSearchParams,
    require: name => {
      if (name === 'node:child_process') return { execFile(command, args, options, callback) { calls.push({ command, args, options }); callback(null, ''); } };
      if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (res, status, data) => Object.assign(res, { status, data }) };
      if (name === '../projects/store.cjs') return { listProjects: () => ['demo'] };
      if (name === '../projects/server.cjs') return { isProjectBusy: () => projectBusy };
      if (name === '../workspace/store.cjs') return { readWorkspace: () => '/workspace' };
      if (name === './catalog.cjs') return {};
      if (name === './store.cjs') return { installed: () => false };
      if (name === '../runtime/runtime.cjs') return { nodeRequirements: () => ({ ranges: [], semver: {} }) };
      return require(name);
    },
  });
  vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/server.cjs'), 'utf8'), context);
  const request = { method: 'POST', async *[Symbol.asyncIterator]() { yield 'action=install-manager'; } };
  const response = {};
  await context.module.exports.handle(request, response, new URL('http://localhost/api/node-versions?project=demo'));
  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, 'winget.exe');
  assert.equal(calls[0].options.windowsHide, true);
  assert.ok(calls[0].args.includes('--silent'));
  assert.ok(calls[0].args.includes('--disable-interactivity'));
  projectBusy = true;
  const blocked = {};
  await context.module.exports.handle(request, blocked, new URL('http://localhost/api/node-versions?project=demo'));
  assert.equal(blocked.status, 409);
  assert.equal(calls.length, 1, '项目安装中不得再启动安装命令');
});
