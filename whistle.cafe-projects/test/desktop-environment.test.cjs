const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, delimiter } = require('node:path');
const { spawnSync } = require('node:child_process');

// Exercise Windows PowerShell itself on the Windows Actions runner, including
// paths with spaces. Only npm/Whistle are fixtures; Node is the runner's Node.
test('Windows reuses Whistle or installs it silently when missing, and reports npm errors', {
  skip: process.platform !== 'win32', timeout: 60000,
}, t => {
  const dir = mkdtempSync(join(tmpdir(), 'cafe local environment '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'global modules');
  const tools = join(dir, 'app tools');
  const cli = join(root, 'whistle', 'bin', 'whistle.js');
  mkdirSync(join(root, 'whistle', 'bin'), { recursive: true });
  mkdirSync(join(tools, 'whistle.cafe-projects'), { recursive: true });
  writeFileSync(join(tools, 'whistle.cafe-projects', 'package.json'), '{}');
  writeFileSync(cli, 'console.log(JSON.stringify(process.argv.slice(2)));');
  writeFileSync(join(dir, 'npm.cmd'), '@echo off\r\n"%CAFE_TEST_NODE%" "%~dp0npm-stub.cjs" %*\r\nexit /b %errorlevel%\r\n');
  writeFileSync(join(dir, 'npm-stub.cjs'), `
const fs = require('node:fs');
const path = require('node:path');
if (process.env.CAFE_TEST_NPM_FAIL) process.exit(1);
if (process.argv[2] === 'install') {
  fs.appendFileSync(process.env.CAFE_TEST_INSTALL_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
  if (process.env.CAFE_TEST_INSTALL_FAIL) { console.error('registry unavailable'); process.exit(1); }
  const cli = path.join(process.env.CAFE_TEST_NPM_ROOT, 'whistle/bin/whistle.js');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(cli, 'console.log(JSON.stringify(process.argv.slice(2)));');
} else console.log(process.env.CAFE_TEST_NPM_ROOT);
`);
  const source = readFileSync(join(__dirname, '../../desktop/src/services/windows-environment.ps1'), 'utf8');
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const invoke = (checkOnly, extraEnv = {}) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
    Buffer.from(`& { ${source} } -ToolsRoot ${quote(tools)} ${checkOnly ? '-CheckOnly' : ''}`, 'utf16le').toString('base64')], {
    encoding: 'utf8', windowsHide: true, timeout: 30000,
    env: { ...process.env, PATH: dir + delimiter + process.env.PATH,
      CAFE_TEST_NODE: process.execPath, CAFE_TEST_NPM_ROOT: root, CAFE_TEST_INSTALL_LOG: join(dir, 'install.log'), ...extraEnv },
  });
  let result = invoke(true);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).whistle, cli);
  result = invoke(false);
  assert.equal(result.status, 0, result.stderr);
  const args = JSON.parse(result.stdout.trim());
  assert.deepEqual(args, ['start', '-H', '127.0.0.1', '-p', '8899', '--addon', tools]);
  rmSync(cli);
  result = invoke(false);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /不会自动升级或覆盖/);
  rmSync(join(root, 'whistle'), { recursive: true });
  result = invoke(true);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /npm install -g whistle/);
  result = invoke(false);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), args);
  let installs = readFileSync(join(dir, 'install.log'), 'utf8').trim().split('\n');
  assert.equal(installs.length, 1);
  assert.deepEqual(JSON.parse(installs[0]).slice(0, 3), ['install', '-g', 'whistle']);
  result = invoke(false);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, 'install.log'), 'utf8').trim().split('\n').length, 1);
  rmSync(join(root, 'whistle'), { recursive: true });
  result = invoke(false, { CAFE_TEST_INSTALL_FAIL: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /自动安装 Whistle 失败/);
  assert.match(result.stderr, /registry unavailable/);
  result = invoke(true, { CAFE_TEST_NPM_FAIL: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /npm root -g/);
});

test('macOS installs missing Whistle, reuses it on restart and reports installation errors', {
  skip: process.platform !== 'darwin',
}, t => {
  const dir = mkdtempSync(join(tmpdir(), 'cafe mac environment '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = join(dir, 'w2');
  writeFileSync(join(dir, 'node'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(join(dir, 'npm'), `#!/bin/sh
if [ "$1" = root ]; then printf '%s\\n' "$CAFE_TEST_BIN/global"; exit 0; fi
printf '%s\\n' "$*" >> "$CAFE_TEST_BIN/install.log"
if [ "$CAFE_TEST_INSTALL_FAIL" = 1 ]; then echo 'registry unavailable' >&2; exit 1; fi
printf '#!/bin/sh\\nexit 0\\n' > "$CAFE_TEST_BIN/w2"
/bin/chmod +x "$CAFE_TEST_BIN/w2"
`, { mode: 0o755 });
  const script = readFileSync(join(__dirname, '../../desktop/src/services/macos-environment.sh'), 'utf8');
  const invoke = (extra = {}) => spawnSync('/bin/zsh', ['-c', script], {
    encoding: 'utf8', timeout: 5000,
    env: { ...process.env, PATH: dir, CAFE_TEST_BIN: dir, ...extra },
  });
  let result = invoke();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), cli);
  const installed = readFileSync(join(dir, 'install.log'), 'utf8');
  assert.match(installed, /^install -g whistle /);
  result = invoke();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(dir, 'install.log'), 'utf8'), installed);
  rmSync(cli);
  result = invoke({ CAFE_TEST_INSTALL_FAIL: '1' });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /自动安装 Whistle 失败/);
  assert.match(result.stderr, /registry unavailable/);
  mkdirSync(join(dir, 'global/whistle'), { recursive: true });
  result = invoke();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /不会自动覆盖/);
});


test('macOS 原生代理计划保留 VPN、原始 PAC 和用户后改的代理，不触发真实授权', {
  skip: process.platform !== 'darwin', timeout: 60000,
}, t => {
  const dir = mkdtempSync(join(tmpdir(), 'cafe native proxy '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(join(__dirname, '../../desktop/src/system_proxy/session.swift'), 'utf8');
  const checks = `
let original: [String: Any] = ["service":"Wi-Fi", "url":"", "pac":false, "web":true, "secureweb":true, "discovery":false]
let proxies: [String: Any] = ["ProxyAutoConfigURLString":managedPAC, "ProxyAutoConfigEnable":1, "HTTPEnable":0, "HTTPProxy":"company", "HTTPPort":8080, "SOCKSEnable":1, "ExceptionsList":["*.local"]]
let services: [String: [String: Any]] = ["wifi":["UserDefinedName":"Wi-Fi", "Proxies":proxies, "VPN":["remote":"unchanged"]]]
let restored = try planChanges([original], services, restore:true)
assert(restored.count == 1)
assert(restored[0].proxies["ProxyAutoConfigURLString"] == nil)
assert(restored[0].proxies["ProxyAutoConfigEnable"] as? Int == 0)
assert(restored[0].proxies["HTTPEnable"] as? Int == 1)
assert(restored[0].proxies["HTTPSEnable"] as? Int == 1)
assert(restored[0].proxies["HTTPProxy"] as? String == "company")
assert(restored[0].proxies["SOCKSEnable"] as? Int == 1)
assert(restored[0].proxies["ExceptionsList"] as? [String] == ["*.local"])
var later = services
var laterProxy = proxies
laterProxy["ProxyAutoConfigURLString"] = "https://vpn/new.pac"
later["wifi"]?["Proxies"] = laterProxy
let external = try planChanges([original], later, restore:true)
assert(external.isEmpty)
var saved = original
saved["url"] = "https://vpn/original.pac"
saved["pac"] = true
let nonempty = try planChanges([saved], services, restore:true)
assert(nonempty[0].proxies["ProxyAutoConfigURLString"] as? String == "https://vpn/original.pac")
assert(nonempty[0].proxies["ProxyAutoConfigEnable"] as? Int == 1)
let enabled = try planChanges([original], later, restore:false)
assert(enabled[0].proxies["ProxyAutoConfigURLString"] as? String == managedPAC)
assert(enabled[0].proxies["HTTPEnable"] as? Int == 0)
assert(enabled[0].proxies["HTTPProxy"] as? String == "company")
let ambiguous: [String: [String: Any]] = ["a":["UserDefinedName":"Wi-Fi"], "b":["UserDefinedName":"Wi-Fi"]]
let duplicate = try planChanges([original], ambiguous, restore:false)
assert(duplicate.isEmpty)
let fallback: [String: [String: Any]] = ["usb":["Interface":["UserDefinedName":"Wi-Fi"], "Proxies":proxies]]
let interface = try planChanges([original], fallback, restore:true)
assert(interface.count == 1)
for key in ["HTTPEnable", "HTTPSEnable", "ProxyAutoDiscoveryEnable", "ProxyAutoConfigEnable"] {
    var changed = proxies
    changed[key] = key == "ProxyAutoConfigEnable" ? 0 : 1
    let externalServices: [String: [String: Any]] = ["wifi":["UserDefinedName":"Wi-Fi", "Proxies":changed]]
    let preserved = try planChanges([original], externalServices, restore:true)
    assert(preserved.isEmpty)
    // Explicit recovery is allowed and leaves unrelated VPN settings intact.
    let recovered = try planChanges([original], externalServices, restore:false)
    assert(recovered.count == 1)
    assert(recovered[0].proxies["ProxyAutoConfigEnable"] as? Int == 1)
    assert(recovered[0].proxies["HTTPEnable"] as? Int == 0)
    assert(recovered[0].proxies["HTTPSEnable"] as? Int == 0)
    assert(recovered[0].proxies["ProxyAutoDiscoveryEnable"] as? Int == 0)
    assert(recovered[0].proxies["SOCKSEnable"] as? Int == 1)
    let repeated = try planChanges([original], ["wifi":["UserDefinedName":"Wi-Fi", "Proxies":recovered[0].proxies]], restore:false)
    assert(repeated.isEmpty)
}
do { _ = try planChanges([["service":"Wi-Fi"]], services, restore:false); fatalError("invalid backup accepted") } catch {}
print("Native proxy planning passed")
`;
  const file = join(dir, 'checks.swift');
  writeFileSync(file, source.slice(0, source.lastIndexOf('runSession()')) + checks);
  const result = spawnSync('/usr/bin/swift', ['-module-cache-path', join(dir, 'cache'), file], { encoding: 'utf8', timeout: 55000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Native proxy planning passed/);
});

test('macOS first use without developer tools fails promptly with actionable prerequisites and never installs blindly', {
  skip: process.platform !== 'darwin', timeout: 10000,
}, t => {
  const dir = mkdtempSync(join(tmpdir(), 'cafe fresh machine '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'home'); mkdirSync(home);
  const source = readFileSync(join(__dirname, '../../desktop/src/services/macos-environment.sh'), 'utf8');
  // Isolate discovery from the host's Homebrew/global commands. Execute every
  // prerequisite check and branch of the actual script under the real zsh.
  const script = source.replace('export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"', 'export PATH="$CAFE_TEST_BIN"');
  for (const scenario of ['no-tools', 'node-only', 'old-node']) {
    const bin = join(dir, scenario); mkdirSync(bin);
    if (scenario !== 'no-tools') writeFileSync(join(bin, 'node'), '#!/bin/sh\nexit ' + (scenario === 'old-node' ? '1' : '0') + '\n', { mode: 0o755 });
    if (scenario === 'old-node') writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexit 99\n', { mode: 0o755 });
    const result = spawnSync('/bin/zsh', ['-c', script], {
      env: { PATH: bin, HOME: home, CAFE_TEST_BIN: bin }, encoding: 'utf8', timeout: 2000,
    });
    assert.equal(result.error, undefined, scenario);
    assert.equal(result.status, 1, scenario);
    assert.match(result.stderr, scenario === 'old-node' ? /版本低于 20/ : /缺少 Node.js\/npm/);
    assert.match(result.stderr, /安装 Node.js LTS/);
    assert.equal(result.stdout, '');
    assert.equal(require('node:fs').existsSync(join(bin, 'w2')), false);
    assert.equal(require('node:fs').existsSync(join(home, '.nvm')), false);
  }
});

test('packaged macOS authorization helper targets macOS 11 instead of the build host OS', {
  skip: process.platform !== 'darwin', timeout: 60000,
}, t => {
  const dir = mkdtempSync(join(tmpdir(), 'cafe helper deployment '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const binary = join(dir, 'cybercafe-proxy-session');
  const result = spawnSync('/bin/zsh', [join(__dirname, '../../desktop/packaging/build-proxy-session.sh'), binary, join(dir, 'module-cache')], {
    env: { ...process.env, MACOSX_DEPLOYMENT_TARGET: '' }, encoding: 'utf8', timeout: 55000,
  });
  assert.equal(result.status, 0, result.stderr);
  const metadata = spawnSync('/usr/bin/otool', ['-l', binary], { encoding: 'utf8', timeout: 3000 });
  assert.equal(metadata.status, 0, metadata.stderr);
  assert.match(metadata.stdout, /\bminos\s+11\.0\b/);
  const signature = spawnSync('/usr/bin/codesign', ['--verify', '--strict', binary], { encoding: 'utf8', timeout: 3000 });
  assert.equal(signature.status, 0, signature.stderr);
  const plist = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print LSMinimumSystemVersion', join(__dirname, '../../desktop/Info.plist')], { encoding: 'utf8' });
  assert.equal(plist.status, 0, plist.stderr);
  assert.equal(plist.stdout.trim(), '11.0');
  const checker = join(__dirname, '../../desktop/packaging/check-macos-target.py');
  const supported = spawnSync('python3', [checker, '--minimum', '14.2.1', binary], { encoding: 'utf8' });
  assert.equal(supported.status, 0, supported.stderr);
  // Reproduce the colleague's deployment mismatch without executing the
  // incompatible program or requesting authorization on this machine.
  const newer = join(dir, 'macos15-helper');
  const fixture = join(dir, 'fixture.swift');
  writeFileSync(fixture, 'print("deployment check")\n');
  const architecture = spawnSync('/usr/bin/uname', ['-m'], { encoding: 'utf8' }).stdout.trim();
  const compile = spawnSync('/usr/bin/swiftc', ['-target', `${architecture}-apple-macosx15.0`, '-module-cache-path', join(dir, 'module-cache'), fixture, '-o', newer], { encoding: 'utf8', timeout: 15000 });
  assert.equal(compile.status, 0, compile.stderr);
  const rejected = spawnSync('python3', [checker, '--minimum', '14.2.1', newer], { encoding: 'utf8' });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /minimum macOS 15\.0 exceeds package target 14\.2\.1/);
});
