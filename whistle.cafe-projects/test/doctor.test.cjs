const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { X509Certificate } = require('node:crypto');
const { rootCertificates } = require('node:tls');
const { macCaTrusted } = require('../features/doctor/mac-ca.cjs');
const { proxyChecks } = require('../features/doctor/proxy-checks.cjs');

for (const platform of ['darwin', 'win32']) {
  test(`${platform}: 已删除工作区的体检仍返回结果，不扫描依赖或抛出 ENOENT`, async () => {
    const context = vm.createContext({
      process: { platform, versions: process.versions }, Buffer, AbortSignal,
      module: { exports: {} },
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ value: { selected: true } }) }),
      require(name) {
        if (name.startsWith('node:')) return require(name);
        if (name.endsWith('/config.cjs')) return { readWorkspace: () => '/deleted/project', origin: 'http://localhost:8899', ruleName: 'Cafe', isWindows: platform === 'win32' };
        if (name.endsWith('/projects/store.cjs')) return { readState: () => null, listProjects() { throw Object.assign(new Error('ENOENT scandir'), { workspaceUnavailable: true }); } };
        if (name.endsWith('/launcher.cjs')) return { depInfo() { assert.fail('不得扫描已删除工作区的依赖'); } };
        if (name.endsWith('/mode.cjs')) return { modeSnapshot: () => ({ mode: 'browser' }) };
        if (name === '../proxy/whistle-api.cjs') return { readWhistleRule: (origin, rule) => require('../features/proxy/whistle-api.cjs').readWhistleRule(origin, rule, context.fetch) };
        if (name === './proxy-checks.cjs') return { proxyChecks: () => [] };
        return {};
      },
    });
    vm.runInContext(readFileSync(require.resolve('../features/doctor/server.cjs'), 'utf8'), context);
    vm.runInContext("pluginLinkCheck = async () => ({status:'ok'}); withWhistleCA = async () => true; legacyRuleNames = async () => [];", context);
    const result = await context.module.exports.doctor();
    assert.equal(result.checks.find(item => item.id === 'workspace').status, 'fail');
    assert.match(result.checks.find(item => item.id === 'workspace').detail, /重新选择/);
    assert.equal(result.checks.find(item => item.id === 'deps').status, 'unknown');
    assert.equal(result.checks.find(item => item.id === 'rule').status, 'ok');
    assert.doesNotMatch(JSON.stringify(result), /ENOENT|scandir/);
  });
}

const cert = new X509Certificate(rootCertificates[0]);

test('a standalone CA validation cannot hide a missing keychain certificate', async () => {
  let verified = false;
  const result = await macCaTrusted('ca.cer', cert, async (_, args) => {
    if (args[0] === 'verify-cert') verified = true;
    return { stdout: '' };
  });
  assert.equal(result, false);
  assert.equal(verified, false);
});

test('another installed CA with a different fingerprint does not count', async () => {
  const result = await macCaTrusted('ca.cer', cert, async () => ({ stdout: rootCertificates[1] }));
  assert.equal(result, false);
});

test('the matching installed CA also needs successful SSL trust evaluation', async () => {
  for (const trusted of [false, true]) {
    const result = await macCaTrusted('ca.cer', cert, async (_, args) => {
      if (args[0] === 'verify-cert') {
        assert.ok(args.includes('ssl'));
        if (!trusted) throw new Error('not trusted');
      }
      return { stdout: rootCertificates[0] };
    });
    assert.equal(result, trusted);
  }
});

test('browser mode omits PAC and system checks while keeping browser verification pending', () => {
  const checks = proxyChecks('browser');
  assert.deepEqual(checks.map(check => check.id), ['proxy']);
  assert.equal(checks[0].label, '浏览器代理');
  assert.equal(checks[0].status, 'unknown');
  assert.equal(checks.some(check => check.fix === 'write-pac'), false);
  const confirmed = proxyChecks('browser', { confirmed: ['inter'] });
  assert.equal(confirmed[0].status, 'ok');
  assert.match(confirmed[0].detail, /inter/);
});

test('Whistle mode retains PAC and actual system proxy findings', () => {
  const checks = proxyChecks('system', { systemProxy: { status: 'warn', detail: '未启用' } });
  assert.deepEqual(checks.map(check => check.id), ['pac', 'proxy']);
  assert.equal(checks[1].label, 'Whistle 代理');
  assert.equal(checks[1].status, 'warn');
  assert.equal(checks[1].detail, '未启用');
});

for (const isWindows of [false, true]) {
  test(`${isWindows ? 'Windows' : 'macOS'} 体检等待 npm 时不阻塞目录请求`, async () => {
    let npmCallback;
    const source = readFileSync(require.resolve('../features/doctor/server.cjs'), 'utf8');
    const context = vm.createContext({ process, Buffer, module: { exports: {} }, require: name => {
      if (name === 'node:child_process') return {
        execFile(command, args, options, callback) { npmCallback = callback; },
        execFileSync() { throw new Error('同步子进程会阻塞目录选择'); },
      };
      if (name.startsWith('node:')) return require(name);
      if (name.endsWith('/config.cjs')) return { isWindows, POWERSHELL: 'powershell.exe' };
      if (name.endsWith('/launcher.cjs')) return { windowsCommand: (command, args) => [command, ...args] };
      return {};
    } });
    vm.runInContext(source, context);
    let finished = false;
    const result = context.globalPluginTarget().then(value => { finished = true; return value; });
    assert.equal(typeof npmCallback, 'function');
    let otherRequestProcessed = false;
    await new Promise(resolve => setImmediate(() => { otherRequestProcessed = true; resolve(); }));
    assert.equal(otherRequestProcessed, true);
    assert.equal(finished, false);
    npmCallback(null, { stdout: '/global/node_modules\n' });
    assert.equal(await result, join('/global/node_modules', 'whistle.cafe-projects'));
  });
}

for (const platform of ['darwin', 'win32']) {
  for (const scenario of ['healthy', 'mismatch', 'unknown', 'pending', 'browser', 'rule-error',
    'compat-error', 'vpn-pac-conflict', 'vpn-system-conflict', 'tun-only',
    ...(platform === 'darwin' ? ['http-conflict', 'https-conflict', 'discovery-conflict', 'direct-whistle', 'direct-conflict'] : [])]) {
    test(`${platform} recovery action follows real proxy state: ${scenario}`, async () => {
      const pacUrl = 'http://127.0.0.1:8899/cafe.pac';
      const context = vm.createContext({
        process: { platform, versions: process.versions }, Buffer, AbortSignal,
        module: { exports: {} },
        require(name) {
          if (name.startsWith('node:')) return require(name);
          if (name.endsWith('/config.cjs')) return { readWorkspace: () => '/project', isWindows: platform === 'win32', pacFile: '/fake/cafe.pac' };
          if (name.endsWith('/projects/store.cjs')) return { readState: () => null, listProjects: () => [] };
          if (name.endsWith('/mode.cjs')) return { modeSnapshot: () => ({ mode: scenario === 'browser' ? 'browser' : 'system', status: { error: 'old authorization error', pending: scenario === 'pending' } }) };
          if (name.endsWith('/pac.cjs')) return { pacUrl };
          if (name.endsWith('/browser-status.cjs')) return { browserStatus: () => ({ confirmed: false }) };
          if (name === '../whistle/compatibility.cjs') return { inspectCompatibility: async () => {
            if (scenario === 'compat-error') throw new Error('missing write capability');
            return { writeVerified: true };
          } };
          if (name === './proxy-checks.cjs') return { proxyChecks };
          if (name === '../proxy/whistle-api.cjs') return { readWhistleRule: async () => {
            if (scenario === 'rule-error') throw new Error('HTTP 404');
            return { selected: true };
          } };
          return {};
        },
      });
      vm.runInContext(readFileSync(require.resolve('../features/doctor/server.cjs'), 'utf8').replace('const run = promisify(execFile);', 'const run = async () => { if (readFails) throw new Error("inspection failed"); return {stdout:proxyOutput}; };'), context);
      context.proxyOutput = platform === 'win32'
        ? JSON.stringify({ AutoConfigURL: scenario === 'mismatch' || scenario === 'pending' ? 'http://other/pac' : pacUrl, ProxyEnable: 0 })
        : `ProxyAutoConfigEnable : 1\nProxyAutoConfigURLString : ${scenario === 'mismatch' || scenario === 'pending' ? 'http://other/pac' : pacUrl}`;
      context.readFails = scenario === 'unknown';
      if (scenario === 'http-conflict') context.proxyOutput += '\nHTTPEnable : 1\nHTTPProxy : 127.0.0.1\nHTTPPort : 7890';
      if (scenario === 'https-conflict') context.proxyOutput += '\nHTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 7890';
      if (scenario === 'discovery-conflict') context.proxyOutput += '\nProxyAutoDiscoveryEnable : 1';
      if (scenario.startsWith('direct-')) context.proxyOutput = 'HTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 8899'
        + (scenario === 'direct-conflict' ? '\nHTTPEnable : 1\nHTTPProxy : 127.0.0.1\nHTTPPort : 7890' : '');
      if (scenario === 'vpn-pac-conflict') context.proxyOutput = platform === 'win32'
        ? JSON.stringify({ AutoConfigURL: 'http://127.0.0.1:7890/vpn.pac', ProxyEnable: 0 })
        : 'ProxyAutoConfigEnable : 1\nProxyAutoConfigURLString : http://127.0.0.1:7890/vpn.pac';
      if (scenario === 'vpn-system-conflict') context.proxyOutput = platform === 'win32'
        ? JSON.stringify({ AutoConfigURL: pacUrl, ProxyEnable: 1 })
        : 'ProxyAutoConfigEnable : 0\nHTTPEnable : 1\nHTTPProxy : 127.0.0.1\nHTTPPort : 7890\nHTTPSEnable : 1\nHTTPSProxy : 127.0.0.1\nHTTPSPort : 7890';
      vm.runInContext("pluginLinkCheck = async () => ({status:'ok'}); withWhistleCA = async () => true; legacyRuleNames = async () => [];", context);
      const result = await context.module.exports.doctor();
      const proxy = result.checks.find(item => item.id === 'proxy');
      assert.equal(proxy.fix === 'system-proxy', scenario === 'mismatch' || scenario.endsWith('-conflict'));
      assert.equal(result.checks.some(item => item.id === 'proxy-mode'), false);
      // A TUN-only change is invisible to scutil --proxy. This confirms only
      // the PAC configuration, not VPN routing/DNS or browser reachability.
      if (['healthy', 'rule-error', 'direct-whistle', 'tun-only'].includes(scenario)) {
        assert.equal(proxy.status, 'ok');
        assert.doesNotMatch(proxy.detail, /old authorization error/);
      }
      if (scenario === 'rule-error') assert.equal(result.checks.find(item => item.id === 'rule').fix, 'sync');
      if (scenario === 'compat-error') {
        assert.equal(proxy.status, 'warn');
        assert.equal(result.checks.find(item => item.id === 'compatibility').status, 'fail');
        assert.equal(result.ok, false);
      }
    });
  }
}
