const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const vm = require('node:vm');

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: Node 删除接口要求确认并转交保护检查`, async () => {
    let reason = '', active = false;
    const calls = [];
    const context = vm.createContext({ module: { exports: {} }, process: { platform, env: {} }, console, URLSearchParams,
      require: name => {
        if (name === 'node:child_process') return { execFile() { assert.fail('删除应转交 removal 模块'); } };
        if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (res, status, data) => Object.assign(res, { status, data }) };
        if (name === '../projects/store.cjs') return { listProjects: () => ['demo'], readState: () => ({ projects: {} }) };
        if (name === '../projects/server.cjs') return { isProjectBusy: () => false, nodeRemovalBusyReason: () => active ? '请先停止项目' : '' };
        if (name === '../terminal/launcher.cjs') return { hasLaunchedServices: () => active };
        if (name === '../workspace/store.cjs') return { readWorkspace: () => '/work' };
        if (name === '../runtime/runtime.cjs') return { nodeRequirements: () => ({ ranges: [], semver: {} }) };
        if (name === './catalog.cjs') return {};
        if (name === './removal.cjs') return { isRemoving: () => false, async removeVersion(store, version, run, busyReason) { if (reason || busyReason()) throw new Error(reason || busyReason()); calls.push(version); } };
        if (name === './store.cjs') return {};
        return require(name);
      },
    });
    vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/server.cjs'), 'utf8'), context);
    async function remove(confirmed = 'yes') {
      const response = {};
      await context.module.exports.handle({ method: 'POST', async *[Symbol.asyncIterator]() { yield 'action=remove&version=v20.19.0&confirmed=' + confirmed; } }, response, new URL('http://local/api/node-versions?project=demo'));
      return response;
    }
    assert.equal((await remove('no')).status, 409);
    reason = 'Whistle 正在使用';
    assert.match((await remove()).data.message, /Whistle/);
    reason = ''; active = true;
    assert.match((await remove()).data.message, /先停止/);
    assert.equal(calls.length, 0);
    active = false;
    assert.equal((await remove()).status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0], 'v20.19.0');
  });
}

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: nvm selections isolated by workspace; missing and incompatible versions fail`, t => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'cafe-node-versions-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const root = join(directory, 'nvm');
    let workspace = '/clone-a';
    const context = vm.createContext({ module: { exports: {} }, process: { platform, pid: process.pid, env: { NVM_DIR: root, NVM_HOME: root } }, require: name => {
      if (name === 'node:os') return { homedir: () => directory };
      if (name === '../workspace/store.cjs') return { stateDir: directory, readWorkspace: () => workspace };
      if (name === './removal.cjs') return { reason: () => '', isRemoving: () => false };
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
    store.save('/project', '');
    context.process.version = 'v22.14.0';
    context.process.version = undefined;
    store.save('/project', 'v22.14.0');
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
      if (name === './removal.cjs') return { reason: () => '', isRemoving: () => false };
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
      if (name === './removal.cjs') return { reason: () => '', isRemoving: () => false };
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

for (const platform of ['darwin', 'win32']) for (const action of ['install', 'install-matched']) for (const incomplete of (platform === 'win32' ? [false, true] : [false])) {
  test(`${platform}: ${action} validates nvm installation without switching services (incomplete=${incomplete})`, { skip: platform === 'darwin' && process.platform === 'win32' }, async () => {
    const directory = fs.mkdtempSync(join(tmpdir(), 'cafe nvm install '));
    const script = join(directory, 'nvm.sh');
    fs.writeFileSync(script, `
[ "$1" = '--no-use' ] || return 41
nvm() {
  [ "$#" = 2 ] && [ "$1" = install ] && [ "$2" = 20.19.0 ] || return 42
  printf '%s' "$2" > "$NVM_DIR/installed"
}
`);
    const calls = [], saved = [];
    let installed = false;
    const context = vm.createContext({ module: { exports: {} }, process: { platform, env: { PATH: process.env.PATH, NVM_HOME: 'stale-nvm-home', NVM_SYMLINK: 'keep-global-node-link' } }, console: { error() {} }, URLSearchParams,
      require: name => {
        if (name === 'node:child_process') return { execFile(command, args, options, callback) {
          calls.push({ command, args, options });
          if (platform === 'win32') {
            assert.equal(options.env.NVM_HOME, directory);
            assert.equal(options.cwd, directory);
            assert.equal(options.env.NVM_SYMLINK, 'keep-global-node-link');
            assert.equal(options.env.PATH, process.env.PATH);
            installed = !incomplete;
            return callback(null, incomplete ? 'Download failed' : 'Installation complete', '');
          }
          require('node:child_process').execFile(command, args, options, (error, stdout, stderr) => {
            installed = !error && fs.readFileSync(join(directory, 'installed'), 'utf8') === '20.19.0';
            callback(error, stdout, stderr);
          });
        } };
        if (name.endsWith('/http.cjs')) return { authorized: () => true, json: (res, status, data) => Object.assign(res, { status, data }) };
        if (name === '../projects/store.cjs') return { listProjects: () => ['store'] };
        if (name === '../projects/server.cjs') return { isProjectBusy: () => false };
        if (name === '../workspace/store.cjs') return { readWorkspace: () => '/workspace' };
        if (name === './windows-install.cjs') return require('../features/node-versions/windows-install.cjs');
        if (name === './catalog.cjs') return { validateVersion: value => assert.equal(value, '20.19.0'), match: async () => '20.19.0' };
        if (name === './store.cjs') return { installed: () => true, versions: () => installed ? [{ version: 'v20.19.0', source: 'nvm' }] : [], manager: () => platform === 'win32' ? 'nvm.exe' : script,
          root: () => directory, selected: () => '', save: (project, version) => { assert.ok(installed); saved.push(version); } };
        if (name === '../runtime/runtime.cjs') return { nodeRequirements: () => ({ ranges: [], semver: {} }) };
        if (name === './removal.cjs') return { reason: () => '', isRemoving: () => false };
    return require(name);
      },
    });
    try {
      vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/server.cjs'), 'utf8'), context);
      const response = {};
      await context.module.exports.handle({ method: 'POST', async *[Symbol.asyncIterator]() { yield 'action=' + action + '&version=20.19.0'; } }, response,
        new URL('http://localhost/api/node-versions?project=store'));
      if (incomplete) {
        assert.equal(response.status, 400);
        assert.match(response.data.message, /未检测到安装完成.*未修改项目版本/);
        assert.deepEqual(saved, []);
      } else {
        assert.equal(response.status, 200, JSON.stringify(response.data));
        assert.deepEqual(saved, ['v20.19.0']);
      }
      const state = {};
      await context.module.exports.handle({ method: 'GET' }, state, new URL('http://localhost/api/node-versions?project=store'));
      assert.equal(state.data.installing, false, '安装成功或失败后都要释放安装锁');
      assert.equal(calls.length, 1, '只安装 Node，不调用停止或重启服务');
      if (platform === 'win32') {
        assert.deepEqual(Array.from(calls[0].args), ['install', '20.19.0']);
        assert.equal(calls[0].options.windowsHide, true);
      }
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
}


test('installation failures retain nvm stdout and distinguish configuration, permissions and timeouts', () => {
  const context = vm.createContext({ module: { exports: {} }, process: { platform: 'win32' }, require: name => {
    if (name === './store.cjs' || name === './catalog.cjs') return {};
    if (name.startsWith('../') || name.startsWith('../../')) return {};
    if (name === './removal.cjs') return { reason: () => '', isRemoving: () => false };
    return require(name);
  } });
  vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/server.cjs'), 'utf8'), context);
  const message = context.module.exports.installationError;
  const details = context.module.exports.installationDetails({ cmd: 'nvm.exe install 20.19.0', code: 1, stdout: 'download failed https://user:secret@example.test/file', stderr: 'archive missing' });
  assert.match(details, /20.19.0/); assert.match(details, /退出码：1/); assert.match(details, /archive missing/); assert.ok(!details.includes('secret'));
  assert.match(message({ cmd: 'nvm install', stdout: 'error installing 20.12.2: npm archive not found', code: 1 }), /查看安装失败详情/);
  assert.match(message({ cmd: 'nvm install', stdout: 'x509: certificate is valid for taobao.com, not npm.taobao.org', code: 1 }), /旧淘宝镜像的证书不匹配/);
  assert.match(message({ cmd: 'nvm install', stdout: 'open settings.txt: The system cannot find the file specified', code: 1 }), /配置文件 settings.txt 缺失/);
  assert.match(message({ cmd: 'nvm install', stderr: 'Access is denied', code: 1 }), /没有写入权限/);
  assert.match(message({ cmd: 'nvm install', killed: true }), /超时/);
  assert.match(message({ cmd: 'nvm install', code: 1 }), /退出（1）/);
  assert.ok(!message({ cmd: 'nvm install', stdout: 'download https://name:secret@example.test/archive failed' }).includes('secret'));
});


for (const fail of [false, true]) test(`Windows legacy mirror uses temporary settings and cleans up (failure=${fail})`, async t => {
  const { installWindowsNode, compatibleSettings } = require('../features/node-versions/windows-install.cjs');
  const root = fs.mkdtempSync(join(tmpdir(), 'cafe mirror test '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const original = 'root: ' + (fail ? '%NVM_HOME%' : root) + '\r\nnode_mirror: https://npm.taobao.org/mirrors/node/\r\nnpm_mirror: http://npm.taobao.org/mirrors/npm/\r\nproxy: http://127.0.0.1:7890\r\narch: 64\r\n';
  fs.writeFileSync(join(root, 'settings.txt'), original);
  const custom = 'node_mirror: https://private.example/mirrors/node/\n';
  assert.equal(compatibleSettings(custom), custom);
  assert.equal(compatibleSettings('proxy: https://npm.taobao.org/mirrors/npm/'), 'proxy: https://npm.taobao.org/mirrors/npm/');
  let home;
  const install = installWindowsNode('D:\\NVM\\nvm.exe', root, '20.19.0', async (command, args, options) => {
    home = options.env.NVM_HOME;
    assert.notEqual(home, root);
    assert.equal(options.windowsHide, true);
    assert.equal(options.cwd, root);
    assert.deepEqual(args, ['install', '20.19.0']);
    const settings = fs.readFileSync(join(home, 'settings.txt'), 'utf8');
    assert.match(settings, /https:\/\/npmmirror.com\/mirrors\/node\//);
    assert.match(settings, /https:\/\/npmmirror.com\/mirrors\/npm\//);
    assert.ok(settings.includes('root: ' + root));
    assert.ok(settings.includes('proxy: http://127.0.0.1:7890'));
    if (fail) throw new Error('download failed');
    return { stdout: 'done', stderr: '' };
  });
  if (fail) await assert.rejects(install, /download failed/); else await install;
  assert.equal(fs.readFileSync(join(root, 'settings.txt'), 'utf8'), original);
  assert.equal(fs.existsSync(home), false);
});

for (const mode of ['absolute', 'environment', 'relative']) test(`Windows 按 settings.txt 的真实 root 识别新增版本（${mode}）`, t => {
  const directory = fs.mkdtempSync(join(tmpdir(), 'cafe nvm roots '));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const managerRoot = join(directory, 'manager'), versionsRoot = join(directory, 'versions');
  fs.mkdirSync(managerRoot); fs.mkdirSync(versionsRoot);
  fs.writeFileSync(join(managerRoot, 'nvm.exe'), '');
  const rootValue = mode === 'absolute' ? versionsRoot : mode === 'environment' ? '%Node_Versions%' : '../versions';
  const settings = '\ufeffroot: ' + rootValue + '\r\narch: 64\r\n';
  fs.writeFileSync(join(managerRoot, 'settings.txt'), settings);
  const context = vm.createContext({ module: { exports: {} }, process: { platform: 'win32', pid: process.pid,
    env: { NVM_HOME: managerRoot, NODE_VERSIONS: versionsRoot, PATH: '' } }, require: name => {
    if (name === 'node:os') return { homedir: () => directory };
    if (name === '../workspace/store.cjs') return { stateDir: directory, readWorkspace: () => '/workspace' };
    if (name === './removal.cjs') return { reason: () => '', isRemoving: () => false };
    return require(name);
  } });
  vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/store.cjs'), 'utf8'), context);
  const store = context.module.exports;
  assert.equal(store.root(), managerRoot); assert.equal(store.versionsRoot(), versionsRoot);
  assert.equal(store.versions().length, 0);
  fs.mkdirSync(join(versionsRoot, 'v20.19.0'));
  assert.equal(store.versions().length, 0, '只有目录不能认定安装成功');
  assert.equal(store.unavailableVersions()[0].version, 'v20.19.0');
  fs.writeFileSync(join(versionsRoot, 'v20.19.0', 'node.exe'), '');
  assert.equal(store.versions()[0].version, 'v20.19.0', '同一进程立即识别新安装，不必重启');
  assert.equal(store.unavailableVersions().length, 0);
  store.save('/project', 'v20.19.0'); assert.equal(store.selected('/project'), 'v20.19.0');
  assert.equal(fs.readFileSync(join(managerRoot, 'settings.txt'), 'utf8'), settings);
});

for (const mode of ['legacy', 'existing', 'wrong-version']) test('Windows 旧 nvm node64.exe 安装兼容：' + mode, async t => {
  const { installWindowsNode } = require('../features/node-versions/windows-install.cjs');
  const root = fs.mkdtempSync(join(tmpdir(), 'cafe old nvm '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const managerRoot = join(root, 'manager'); fs.mkdirSync(managerRoot);
  const base = join(root, 'separate-version-root');
  const directory = join(base, 'v20.19.0'); fs.mkdirSync(directory, { recursive: true });
  const legacy = join(directory, 'node64.exe'), node = join(directory, 'node.exe');
  fs.writeFileSync(legacy, 'fixture-node64');
  if (mode === 'existing') fs.writeFileSync(node, 'existing-node-untouched');
  const settings = 'root: ' + base + '\r\npath: original-link\r\n';
  fs.writeFileSync(join(managerRoot, 'settings.txt'), settings);
  const calls = [];
  const result = installWindowsNode(join(managerRoot, 'nvm.exe'), managerRoot, '20.19.0', async (command, args, options) => {
    calls.push({ command, args });
    assert.equal(options.windowsHide, true);
    assert.equal(options.env.NVM_SYMLINK, 'original-link');
    assert.ok(!args.includes('use'), '不能切换全局 Node');
    if (command === legacy) {
      assert.deepEqual(args, ['--version']);
      return { stdout: mode === 'wrong-version' ? 'v18.17.0\r\n' : 'v20.19.0\r\n', stderr: '' };
    }
    assert.deepEqual(args, ['install', '20.19.0']);
    return { stdout: 'Installation complete. nvm use 20.19.0', stderr: '' };
  }, { NVM_SYMLINK: 'original-link' }, base);
  if (mode === 'wrong-version') {
    await assert.rejects(result, /版本与请求不符/);
    assert.equal(fs.existsSync(node), false);
  } else {
    await result;
    assert.equal(fs.readFileSync(node, 'utf8'), mode === 'existing' ? 'existing-node-untouched' : 'fixture-node64');
  }
  assert.equal(fs.readFileSync(legacy, 'utf8'), 'fixture-node64');
  assert.equal(fs.readFileSync(join(managerRoot, 'settings.txt'), 'utf8'), settings);
  assert.equal(calls.length, mode === 'existing' ? 1 : 2);
  fs.writeFileSync(join(managerRoot, 'nvm.exe'), 'fixture-manager');
  const context = vm.createContext({ module: { exports: {} }, process: { platform: 'win32', pid: process.pid, env: { NVM_HOME: managerRoot, PATH: '' } }, require: name => {
    if (name === '../workspace/store.cjs') return { stateDir: root, readWorkspace: () => '/workspace' };
    return require(name);
  } });
  vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/store.cjs'), 'utf8'), context);
  const store = context.module.exports;
  assert.equal(store.versions().length, mode === 'wrong-version' ? 0 : 1);
  if (mode !== 'wrong-version') {
    assert.equal(store.versions()[0].node, node, '安装后使用真实扫描器识别 node.exe');
    store.save('/project', 'v20.19.0');
    assert.equal(store.selected('/project'), 'v20.19.0');
  }
});
