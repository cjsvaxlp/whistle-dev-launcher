const { join } = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { authorized, json } = require('../../shared/http/http.cjs');
const { listProjects } = require('../projects/store.cjs');
const { readWorkspace } = require('../workspace/store.cjs');
const store = require('./store.cjs');
const catalog = require('./catalog.cjs');
const run = promisify(execFile);
let installing = false;
function installationError(error) {
  if (error.incomplete) return error.message;
  if (error.code === 'ENOENT') return '找不到安装命令，请确认 nvm 或 Windows winget 已安装，并重新打开工具';
  if (!error.cmd) return error.message;
  // nvm-windows also reports failures on stdout; do not discard the actual cause.
  const output = [error.stderr, error.stdout].filter(Boolean).join('\n').replace(/\x1b\[[0-9;]*m/g, '').trim();
  if (/x509|certificate|证书/i.test(output)) return /npm\.taobao\.org/i.test(output)
    ? 'Node 安装失败：旧淘宝镜像的证书不匹配，请查看安装失败详情'
    : 'Node 安装失败：下载地址的证书校验未通过，请查看安装失败详情';
  if (/access.*denied|permission denied|拒绝访问|权限不足/i.test(output)) return 'Node 安装失败：nvm 安装目录没有写入权限，请检查该目录权限后重试';
  if (/settings\.txt/i.test(output) && /not found|cannot find|找不到|no such/i.test(output)) return 'Node 安装失败：nvm 配置文件 settings.txt 缺失，请修复 nvm 安装后重试';
  if (error.killed || error.code === 'ETIMEDOUT') return 'Node 安装超时，请检查下载网络和 nvm 镜像配置后重试';
  return 'Node 安装失败：安装命令退出（' + (error.code ?? '未知状态') + '），请查看安装失败详情';
}
function installationDetails(error) {
  if (!error.cmd) return '';
  const clean = value => String(value || '').replace(/\x1b\[[0-9;]*m/g, '')
    .replace(/https?:\/\/[^\s]+/g, '[下载地址]').slice(0, 12000);
  return [
    '系统：' + process.platform,
    '命令：' + clean(error.cmd),
    '退出码：' + (error.code ?? '未知') + (error.signal ? '；信号：' + error.signal : ''),
    '标准输出：\n' + (clean(error.stdout) || '无'),
    '错误输出：\n' + (clean(error.stderr) || '无'),
  ].join('\n\n');
}
async function handle(request, response, url) {
  if (request.method !== 'GET' && !authorized(request)) return json(response, 403, { message: '请从本机面板操作' });
  const project = url.searchParams.get('project');
  const workspace = readWorkspace();
  if (!listProjects().includes(project)) return json(response, 404, { message: '项目不存在' });
  if (url.searchParams.get('workspace') && url.searchParams.get('workspace') !== workspace) return json(response, 409, { message: '工作区已切换，请刷新' });
  const directory = join(workspace, 'cybercafe-' + project);
  try {
    const { ranges, semver } = require('../runtime/runtime.cjs').nodeRequirements(directory);
    if (request.method === 'GET') {
      let effectiveVersion = '', runtimeError = '';
      try { effectiveVersion = require('../runtime/runtime.cjs').nodeRuntime(directory).version; }
      catch (error) { runtimeError = error.message; }
      return json(response, 200, { requirements: ranges, installed: store.installed(), versions: store.versions().map(item => ({ ...item, compatible: ranges.every(range => semver.satisfies(item.version, range)) })), selected: store.selected(directory), effectiveVersion, runtimeError, installing, projectBusy: require('../projects/server.cjs').isProjectBusy(project) });
    }
    let raw = ''; for await (const chunk of request) { raw += chunk; if (raw.length > 4096) throw new Error('请求过大'); }
    const body = new URLSearchParams(raw);
    if (require('../projects/server.cjs').isProjectBusy(project)) return json(response, 409, { message: '当前项目正在安装依赖或启动，请等待任务结束后再修改 Node 版本' });
    if (body.get('action') === 'delete') {
      if (installing) throw new Error('已有 Node 管理任务正在执行');
      const version = body.get('version') || '';
      const reason = store.deletionReason(version);
      if (reason) throw new Error(reason);
      // Running services may have resolved an automatic version, or retained
      // their old version after a selection change. Do not infer from prefs.
      const { readState } = require('../projects/store.cjs');
      const state = readState();
      if (require('../terminal/launcher.cjs').hasLaunchedServices()
        || Object.keys(state?.projects || {}).length || Object.keys(state?.unmatched || {}).length) {
        throw new Error('请先停止项目服务，再删除 Node 版本');
      }
      installing = true;
      try {
        if (process.platform === 'win32') await run(store.manager(), ['uninstall', version.slice(1)], { timeout: 60000, windowsHide: true });
        else await run('/bin/bash', ['-c', '. "$1" --no-use && nvm uninstall "$2"', 'cafe-nvm', store.manager(), version.slice(1)], { timeout: 60000, env: { ...process.env, NVM_DIR: store.root() } });
        if (store.versions().some(item => item.source === 'nvm' && item.version === version)) throw new Error('Node 版本未删除，请检查是否被其他程序使用');
      } finally { installing = false; }
      return json(response, 200, { message: version + ' 已删除' });
    }
    if (body.get('action') === 'install-manager') {
      if (store.installed()) return json(response, 200, { message: 'nvm 已安装' });
      if (installing) throw new Error('已有安装任务正在执行');
      installing = true;
      try {
        if (process.platform === 'win32') {
          await run('winget.exe', ['install', '--id', 'CoreyButler.NVMforWindows', '--version', '1.2.2', '--exact', '--source', 'winget', '--silent', '--disable-interactivity'], { timeout: 300000, windowsHide: true });
        } else {
          const release = await fetch('https://api.github.com/repos/nvm-sh/nvm/releases/latest', { signal: AbortSignal.timeout(15000) });
          if (!release.ok) throw new Error('无法获取官方 nvm 版本');
          const tag = (await release.json()).tag_name;
          if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error('官方版本信息无效');
          const script = await fetch(`https://raw.githubusercontent.com/nvm-sh/nvm/${tag}/install.sh`, { signal: AbortSignal.timeout(15000) });
          if (!script.ok) throw new Error('无法下载官方 nvm 安装程序');
          require('node:fs').mkdirSync(store.root(), { recursive: true });
          await run('/bin/bash', ['-c', await script.text()], { timeout: 300000, env: { ...process.env, NVM_DIR: store.root(), PROFILE: '/dev/null' } });
        }
      } finally { installing = false; }
      return json(response, 200, { message: '安装完成。Windows 请重新打开工具以加载 NVM_HOME，然后刷新' });
    }
    if (['install', 'install-matched'].includes(body.get('action'))) {
      if (installing) throw new Error('正在安装，请稍后刷新');
      const requested = body.get('action') === 'install' ? body.get('version') || '' : '';
      if (body.get('action') === 'install') catalog.validateVersion(requested, semver, ranges);
      const available = store.versions().filter(item => ranges.every(range => semver.satisfies(item.version, range))
        && (!requested || item.version === 'v' + requested)).sort((a, b) => semver.rcompare(a.version, b.version));
      if (available.length) {
        if (workspace !== readWorkspace()) throw new Error('工作区已切换，请重试');
        store.save(directory, available[0].version);
        return json(response, 200, { message: '已选择本机兼容版本 ' + available[0].version + '，无需下载；下次启动生效' });
      }
      if (!store.installed()) throw new Error('未安装 nvm，且本机 Node 不符合项目要求；不会自动安装 nvm，请选择兼容的本机版本或手动安装 nvm');
      installing = true;
      try {
        const version = await catalog.match(ranges, semver, requested);
        if (process.platform === 'win32') {
          const root = store.root();
          const result = await require('./windows-install.cjs').installWindowsNode(store.manager(), root, version, run, process.env);
          // Some nvm-windows failures only print an error and exit successfully.
          if (!store.versions().some(item => item.source === 'nvm' && item.version === 'v' + version)) {
            console.error('[node-versions]', result.stderr || result.stdout || 'nvm did not install the requested version');
            const error = new Error('未检测到安装完成的 Node v' + version + '，未修改项目版本。请检查 nvm 配置、下载网络和安装权限后重试');
            error.cmd = store.manager() + ' install ' + version;
            error.stdout = result.stdout; error.stderr = result.stderr; error.code = 0;
            error.incomplete = true;
            throw error;
          }
        }
        // --no-use belongs to loading nvm.sh, not to `nvm install`.
        // Installation runs in its own shell, so its PATH cannot switch running services.
        else await run('/bin/bash', ['-c', '. "$1" --no-use && nvm install "$2"', 'cafe-nvm', store.manager(), version], { timeout: 300000, env: { ...process.env, NVM_DIR: store.root() } });
        if (workspace === readWorkspace()) {
          if (require('../projects/server.cjs').isProjectBusy(project)) throw new Error('Node 已安装，但当前项目正在执行任务；未修改项目选择，请稍后重试');
          store.save(directory, 'v' + version);
        }
      } finally { installing = false; }
      return json(response, 200, { message: '匹配版本已安装，下次启动生效，请刷新版本列表' });
    }
    if (workspace !== readWorkspace()) throw new Error('工作区已变化，请重新选择项目');
    if (body.get('action') !== 'save') throw new Error('未知的 Node 版本操作');
    const choice = body.get('version') || '';
    if (choice && !ranges.every(range => semver.satisfies(choice, range))) throw new Error('所选版本不符合项目要求：' + ranges.join(' 且 '));
    store.save(directory, choice);
    json(response, 200, { message: '已保存，下次启动生效。运行中的服务保持不变' });
  } catch (error) {
    const message = installationError(error);
    if (error.cmd) console.error('[node-versions]', error.stderr || error.stdout || error.message);
    json(response, 400, { message, details: installationDetails(error) });
  }
}
module.exports = { handle, installationError, installationDetails };
