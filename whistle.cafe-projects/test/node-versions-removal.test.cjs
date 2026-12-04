const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const vm = require('node:vm');
for (const platform of ['darwin', 'win32']) test(platform + ': 删除保护、命令及删除后确认', async t => {
  const root = fs.mkdtempSync(join(tmpdir(), 'cafe-remove-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = platform === 'darwin' ? join(root, 'versions/node') : join(root, 'separate-node-root');
  const directory = join(base, 'v20.19.0');
  fs.mkdirSync(join(directory, 'bin'), { recursive: true });
  const node = join(directory, platform === 'darwin' ? 'bin/node' : 'node.exe'); fs.writeFileSync(node, '');
  const env = {};
  const processMock = { platform, execPath: '/not-the-target/node', env };
  const context = vm.createContext({ module: { exports: {} }, require, process: processMock });
  vm.runInContext(fs.readFileSync(require.resolve('../features/node-versions/removal.cjs'), 'utf8'), context);
  const removal = context.module.exports;
  let users = [];
  const item = { source: 'nvm', version: 'v20.19.0', node };
  const store = { versions: () => [item], versionsRoot: () => base, root: () => root,
    manager: () => join(root, platform === 'darwin' ? 'nvm.sh' : 'nvm.exe'), installed: () => true, users: () => users };
  assert.equal(removal.reason(item, store), '');
  processMock.execPath = node;
  assert.match(removal.reason(item, store, '删除 Node 版本前，请先停止项目运行。'), /Whistle 正在使用此版本，不能删除/);
  processMock.version = item.version;
  processMock.execPath = '/changed-symlink/node';
  assert.match(removal.reason(item, store, '项目正在运行'), /Whistle/, '切换全局链接后仍保护 Whistle 原运行版本');
  await assert.rejects(removal.removeVersion(store, item.version, () => assert.fail('不能执行卸载'), () => ''), /Whistle/);
  processMock.version = 'v99.0.0';
  processMock.execPath = '/not-the-target/node';
  if (platform === 'win32') {
    const link = join(root, 'active-node');
    fs.symlinkSync(directory, link, 'dir');
    fs.writeFileSync(join(root, 'settings.txt'), '\uFEFFroot: ' + base + '\r\npath: %NVM_HOME%/active-node\r\n');
    assert.match(removal.reason(item, store), /本机环境中使用/, '环境变量未更新时也读取 settings 的活动链接');
    fs.unlinkSync(link);
  }
  users = ['store']; assert.match(removal.reason(item, store), /store/); users = [];
  await assert.rejects(removal.removeVersion(store, '../bad', () => assert.fail(), () => ''), /有效/);
  await assert.rejects(removal.removeVersion(store, item.version, () => assert.fail(), () => '项目正在运行'), /项目正在运行/);
  assert.equal(removal.isRemoving(), false);
  await assert.rejects(removal.removeVersion(store, item.version, async () => ({ stdout: '', stderr: '' }), () => ''), /未删除/);
  await removal.removeVersion(store, item.version, async (command, args, options) => {
    assert.equal(removal.isRemoving(), true);
    await assert.rejects(removal.removeVersion(store, item.version, () => assert.fail(), () => ''), /正在执行/);
    if (platform === 'win32') {
      assert.deepEqual(Array.from(args), ['uninstall', '20.19.0']);
      assert.equal(options.windowsHide, true);
      assert.equal(options.env.NVM_HOME, root);
      assert.notEqual(root, base, '配置目录与真实版本目录分开验证');
    } else {
      assert.equal(command, '/bin/bash');
      assert.match(args[1], /--no-use.*nvm uninstall/);
      assert.equal(args.at(-1), '20.19.0');
    }
    fs.rmSync(directory, { recursive: true }); return { stdout: 'removed', stderr: '' };
  }, () => '');
  assert.equal(removal.isRemoving(), false);
  assert.equal(fs.existsSync(directory), false);
});
