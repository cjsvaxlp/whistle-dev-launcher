const { macCaTrusted } = require('./mac-ca.cjs');
const { proxyChecks } = require('./proxy-checks.cjs');
const { modeSnapshot } = require('../system-proxy/mode.cjs');
const { browserStatus } = require('../proxy/browser-status.cjs');
const { pacBody, pacUrl } = require('../system-proxy/pac.cjs');
const { execFile } = require('node:child_process');
const { randomBytes, X509Certificate } = require('node:crypto');
const { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, symlinkSync, unlinkSync, writeFileSync } = require('node:fs');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir, homedir } = require('node:os');
const { dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { pluginDir, isWindows, POWERSHELL, readWorkspace, stateDir, origin, ruleName, pacFile } = require('../../shared/config/config.cjs');
const { listProjects, readState } = require('../projects/store.cjs');
const { depInfo, windowsCommand } = require('../terminal/launcher.cjs');
const { runSync } = require('../projects/server.cjs');
const { json, authorized } = require('../../shared/http/http.cjs');
const run = promisify(execFile);

function npmCliPath() {
  const candidate = join(dirname(process.execPath), isWindows ? 'npm.cmd' : 'npm');
  return existsSync(candidate) ? candidate : 'npm';
}

async function globalPluginTarget() {
  try {
    const npm = npmCliPath();
    const args = ['root', '-g'];
    const npmCli = join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    const direct = isWindows && existsSync(npmCli);
    const { stdout } = await run(direct ? process.execPath : isWindows ? POWERSHELL : npm, direct ? [npmCli, ...args] : isWindows ? windowsCommand(npm, args) : args, {
      encoding: 'utf8', timeout: 5000, windowsHide: true,
    });
    const root = stdout.trim();
    return root ? join(root, 'whistle.cafe-projects') : '';
  } catch {
    return '';
  }
}

async function pluginLinkCheck() {
  if (existsSync(join(dirname(pluginDir), '.installed'))) {
    return { status: 'ok', detail: '已加载安装包内置的插件' };
  }
  const target = await globalPluginTarget();
  if (!target) {
    return { status: 'unknown', detail: '无法定位全局 node_modules', action: '' };
  }
  try {
    if (realpathSync(target) === realpathSync(pluginDir)) {
      return { status: 'ok', detail: target, action: '' };
    }
    return {
      status: 'warn', detail: '链接指向 ' + realpathSync(target),
      action: '重新链接到当前工具目录', fix: 'link-plugin',
    };
  } catch {
    return existsSync(target)
      ? { status: 'warn', detail: '全局位置已有同名目录', action: '检查并重新链接', fix: 'link-plugin' }
      : { status: 'warn', detail: '未链接到全局 node_modules', action: '自动创建链接', fix: 'link-plugin' };
  }
}

async function legacyRuleNames() {
  try {
    const response = await fetch(`${origin}/cgi-bin/rules/list2`, { signal: AbortSignal.timeout(2500) });
    const list = await response.json();
    return Object.keys(list).filter(name => name && name !== 'Default' && name !== ruleName
      && (/→ 本地$/.test(name) || name.startsWith('Cafe 自动代理：')));
  } catch {
    return [];
  }
}

async function withWhistleCA(use) {
  const response = await fetch(origin + '/cgi-bin/rootca', {
    redirect: 'error', signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error('无法读取当前 Whistle 的 CA。');
  const cert = new X509Certificate(Buffer.from(await response.arrayBuffer()));
  if (!cert.ca || !cert.checkIssued(cert) || !cert.verify(cert.publicKey)) {
    throw new Error('Whistle 返回的证书不是自签名根 CA。');
  }
  const directory = await mkdtemp(join(tmpdir(), 'cafe-ca-'));
  try {
    const file = join(directory, 'whistle.cer');
    await writeFile(file, cert.raw);
    return await use(file, cert);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function caTrusted(file, cert) {
  try {
    if (isWindows) {
      const fingerprint = cert.fingerprint.replaceAll(':', '');
      const { stdout } = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
        `Test-Path Cert:\\CurrentUser\\Root\\${fingerprint}; Test-Path Cert:\\LocalMachine\\Root\\${fingerprint}`,
      ], { timeout: 5000, windowsHide: true });
      return /^True$/im.test(stdout.trim());
    }
    return await macCaTrusted(file, cert, run);
  } catch {
    return false;
  }
}

async function doctor() {
  const checks = [];
  const major = Number(process.versions.node.split('.')[0]);
  checks.push({
    id: 'node', label: 'Whistle 运行环境', status: major >= 20 ? 'ok' : 'fail',
    detail: major >= 20 ? '运行正常' : 'Whistle 使用的 Node 版本过低，需要 Node 20 或以上版本。',
    action: major >= 20 ? '' : '请使用 Node 20 或以上版本重新启动 Whistle；项目 Node 版本在项目面板单独选择。',
  });
  const workspace = readWorkspace();
  let workspaceAvailable = Boolean(workspace);
  let projects = [];
  try { projects = listProjects(); }
  catch (error) { if (error.workspaceUnavailable) workspaceAvailable = false; else throw error; }
  checks.push({
    id: 'workspace', label: '项目工作区', status: workspaceAvailable ? 'ok' : 'fail',
    detail: workspaceAvailable ? workspace : workspace ? '之前选择的项目目录已不存在或已移动，请重新选择。' : '尚未选择目录',
    action: workspaceAvailable ? '' : '在面板重新选择项目目录',
  });
  const link = await pluginLinkCheck();
  checks.push({ id: 'plugin', label: '插件链接', ...link });

  const ca = { id: 'ca', label: 'Whistle CA' };
  try {
    if (!isWindows && process.platform !== 'darwin') throw new Error('请在 Whistle 的 HTTPS 页面查看信任状态。');
    const trusted = await withWhistleCA(caTrusted);
    checks.push({ ...ca, status: trusted ? 'ok' : 'warn',
      detail: trusted ? '当前 Whistle CA 已受系统信任' : '当前 Whistle CA 尚未受系统信任',
      fix: trusted ? '' : 'install-ca' });
  } catch (error) {
    checks.push({ ...ca, status: 'warn', detail: error.message, fix: 'open-ca' });
  }

  const modeConfig = modeSnapshot();
  const mode = modeConfig.mode;
  if (mode === 'browser') {
    const state = readState();
    const confirmed = Object.keys(state?.projects || {}).filter(project => browserStatus(state, project).confirmed);
    checks.push(...proxyChecks(mode, { confirmed }));
  } else {
    let proxy = { status: 'unknown', detail: '当前系统未做检测', fix: 'write-pac' };
    if (process.platform === 'darwin') {
      try {
        const { stdout } = await run('scutil', ['--proxy'], { timeout: 2000 });
        const setting = name => stdout.match(new RegExp('^\\s*' + name + '\\s*:\\s*(.+)$', 'm'))?.[1].trim();
        const localProxy = setting('HTTPSEnable') === '1'
          && ['127.0.0.1', 'localhost'].includes(setting('HTTPSProxy')) && setting('HTTPSPort') === '8899';
        const usingPAC = setting('ProxyAutoConfigEnable') === '1'
          && (setting('ProxyAutoConfigURLString') === pacUrl
            || (setting('ProxyAutoConfigURLString') === pathToFileURL(pacFile).href && existsSync(pacFile)));
        const manualEnabled = setting('HTTPEnable') === '1' || setting('HTTPSEnable') === '1';
        const discoveryEnabled = setting('ProxyAutoDiscoveryEnable') === '1';
        const httpCompatible = setting('HTTPEnable') !== '1'
          || (['127.0.0.1', 'localhost'].includes(setting('HTTPProxy')) && setting('HTTPPort') === '8899');
        const ready = usingPAC ? !manualEnabled && !discoveryEnabled : localProxy && httpCompatible && !discoveryEnabled;
        proxy = ready
          ? { status: 'ok', detail: usingPAC ? '已启用本工具生成的 PAC' : 'HTTPS 代理为本机 Whistle' }
          : {
              status: 'warn',
              detail: usingPAC ? '系统 PAC 与其他代理设置冲突，Whistle 接管已失效' : 'Whistle 代理尚未生效',
              action: '把测试域名代理到 127.0.0.1:8899',
              fix: 'write-pac',
            };
      } catch {
        proxy = { status: 'unknown', detail: '无法读取系统代理设置', fix: 'write-pac' };
      }
    }
    delete proxy.fix;
    if (proxy.status !== 'ok') {
      proxy.action = '请重新检查系统代理设置。';
    }
    if (isWindows) {
      try {
        const { stdout } = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
          "Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' | Select-Object AutoConfigURL,ProxyEnable | ConvertTo-Json -Compress"], { timeout: 5000, windowsHide: true });
        const settings = JSON.parse(stdout);
        proxy = settings.AutoConfigURL === pacUrl && Number(settings.ProxyEnable) === 0
          ? { status: 'ok', detail: '已启用本工具的 Windows 系统 PAC' }
          : { status: 'warn', detail: 'Windows 系统代理尚未接管测试域名' };
      } catch { proxy = { status: 'unknown', detail: '无法读取 Windows 当前用户代理配置' }; }
    }
    // A saved authorization error alone does not prove that PAC is broken.
    if (proxy.status === 'warn' && !modeConfig.status?.pending) {
      proxy.fix = 'system-proxy';
      proxy.action = '恢复系统 PAC，让测试域名请求经过 Whistle。';
      if (modeConfig.status?.error) proxy.detail += `：${modeConfig.status.error}`;
    }
    checks.push(...proxyChecks(mode, { systemProxy: proxy }));
  }

  try {
    const rule = await require('../proxy/whistle-api.cjs').readWhistleRule(origin, ruleName);
    const selected = Boolean(rule && rule.selected);
    checks.push({
      id: 'rule', label: 'Whistle 规则', status: selected ? 'ok' : 'warn',
      detail: ruleName + (selected ? '（已启用）' : '（未启用）'),
      action: selected ? '' : '立即同步一次',
      fix: selected ? '' : 'sync',
    });
  } catch (error) {
    checks.push({
      id: 'rule', label: 'Whistle 规则', status: 'fail', detail: error.message || '读取失败',
      action: '确认 Whistle 在 127.0.0.1:8899 运行后重试同步', fix: 'sync',
    });
  }

  try {
    const compatibility = await require('../whistle/compatibility.cjs').inspectCompatibility(origin, ruleName);
    if (compatibility.writeError) throw new Error(compatibility.writeError);
    if (compatibility.status?.disabled) throw new Error('Whistle 已全局停用规则，请先在 Whistle 中启用规则。');
    checks.push({ id: 'compatibility', label: 'Whistle 接口兼容性',
      status: compatibility.writeVerified ? 'ok' : workspaceAvailable ? 'warn' : 'unknown',
      detail: compatibility.writeVerified ? '规则读取、写入、启用及工具插件已验证' : '规则读取及插件可用，写入和启用将在托管规则同步时验证',
      fix: compatibility.writeVerified ? '' : 'sync' });
  } catch (error) {
    checks.push({ id: 'compatibility', label: 'Whistle 接口兼容性', status: 'fail', detail: error.message,
      action: '检查现有 Whistle 的版本、接口访问权限和 cafe-projects 插件；不会自动升级或覆盖全局安装。', fix: 'sync' });
    const proxy = checks.find(check => check.id === 'proxy');
    if (proxy?.status === 'ok') {
      proxy.status = 'warn';
      proxy.detail = mode === 'system'
        ? '系统代理配置已接入，但 Whistle 必要能力未就绪，尚不能确认代理正常。'
        : '浏览器曾回报本地访问，但 Whistle 必要能力未就绪，尚不能确认代理正常。';
      delete proxy.fix;
    }
  }

  const legacy = await legacyRuleNames();
  if (legacy.length) {
    checks.push({
      id: 'legacy', label: '旧规则', status: 'warn',
      detail: `存在 ${legacy.length} 条旧规则：${legacy.join('、')}`,
      action: '删除后只保留「Cafe 自动代理」', fix: 'clean-legacy',
    });
  }

  const notReady = projects.filter(name => depInfo(name).status !== 'ready');
  checks.push({
    id: 'deps', label: '项目依赖', status: !workspaceAvailable ? 'unknown' : notReady.length ? 'warn' : 'ok',
    detail: !workspaceAvailable ? '等待选择有效的项目目录后检查依赖。' : notReady.length ? `${notReady.length} 个项目未就绪：${notReady.join('、')}` : '全部就绪',
    action: !workspaceAvailable ? '' : notReady.length ? '用面板里的「安装依赖」处理' : '',
  });

  return { proxyMode: mode, proxyPending: modeConfig.status?.pending === true, checks, ok: checks.every(check => check.status === 'ok' || check.status === 'unknown') };
}

async function fix(request, response, action) {
  if (!authorized(request)) {
    json(response, 403, { message: '请从本机 Whistle 面板操作。' });
    return;
  }
  try {
    if (action === 'system-proxy') {
      try { await require('../system-proxy/readiness.cjs').ensureRecoveryReady(); }
      catch (error) { return json(response, 503, { message: `暂未恢复系统代理：${error.message}` }); }
      return require('../system-proxy/mode.cjs').setMode(request, response, 'system');
    }
    if (action === 'sync') {
      if (!readWorkspace()) {
        json(response, 409, { message: '请先选择项目工作区。' });
        return;
      }
      const ok = await runSync();
      json(response, ok ? 200 : 503, { message: ok ? '已同步。' : '同步失败，稍后会自动重试。' });
      return;
    }
    if (action === 'open-ca') {
      const target = origin + '/#https';
      if (isWindows) await run(POWERSHELL, windowsCommand('Start-Process', [target]), { timeout: 8000, windowsHide: true });
      else await run(process.platform === 'darwin' ? '/usr/bin/open' : 'xdg-open', [target]);
      json(response, 200, { message: '已打开 Whistle 的 HTTPS 页面，请按页面提示安装并信任证书。' });
      return;
    }
    if (action === 'install-ca' && (isWindows || process.platform === 'darwin')) {
      await withWhistleCA(async (file, cert) => {
        if (await caTrusted(file, cert)) return;
        if (isWindows) {
          await run('certutil.exe', ['-user', '-addstore', 'Root', file], { timeout: 60000, windowsHide: true });
        } else {
          await run('/usr/bin/security', ['add-trusted-cert', '-r', 'trustRoot', '-p', 'ssl', '-k', join(homedir(), 'Library/Keychains/login.keychain-db'), file], { timeout: 60000 });
        }
        if (!(await caTrusted(file, cert))) throw new Error('证书已提交给系统，请在系统证书设置中确认信任。');
      });
      json(response, 200, { message: '当前 Whistle CA 已受系统信任。' });
      return;
    }
    if (action === 'write-pac') {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(pacFile, pacBody);
      json(response, 200, {
        message: `PAC 已生成。请将 ${pacUrl} 填入系统或浏览器的自动代理配置，保存后重新体检。`,
        path: pacFile,
      });
      return;
    }
    if (action === 'link-plugin') {
      const target = await globalPluginTarget();
      if (!target) throw new Error('无法定位全局 node_modules（npm root -g 失败）。');
      const existing = lstatSync(target, { throwIfNoEntry: false });
      if (existing) {
        try {
          if (realpathSync(target) === realpathSync(pluginDir)) {
            json(response, 200, { message: '当前已经是这个工具目录的链接。' });
            return;
          }
        } catch {
          // 继续报冲突
        }
        if (!existing.isSymbolicLink()) throw new Error('全局位置已有同名目录，请手动处理：' + target);
        const temporary = target + '.' + randomBytes(4).toString('hex');
        symlinkSync(pluginDir, temporary, isWindows ? 'junction' : 'dir');
        try {
          renameSync(temporary, target);
        } finally {
          if (lstatSync(temporary, { throwIfNoEntry: false })) unlinkSync(temporary);
        }
      } else {
        mkdirSync(dirname(target), { recursive: true });
        symlinkSync(pluginDir, target, isWindows ? 'junction' : 'dir');
      }
      json(response, 200, { message: '已创建插件链接，重启 Whistle 后生效。' });
      return;
    }
    if (action === 'clean-legacy') {
      const names = await legacyRuleNames();
      let removed = 0;
      for (const name of names) {
        const res = await fetch(origin + '/cgi-bin/rules/remove', {
          method: 'POST',
          body: new URLSearchParams({ name }),
          signal: AbortSignal.timeout(3000),
        });
        const data = await res.json();
        if (data && data.ec === 0) removed += 1;
      }
      json(response, removed === names.length ? 200 : 502, {
        message: `已删除 ${removed}/${names.length} 条旧规则。`, removed,
      });
      return;
    }
    json(response, 404, { message: '不支持的修复动作。' });
  } catch (error) {
    json(response, 500, { message: error.message });
  }
}

module.exports = { doctor, fix };
