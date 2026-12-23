// Local interactive preview using repository assets and in-memory demo APIs.
const http = require('node:http');
const { readFileSync } = require('node:fs');
const { resolve, sep } = require('node:path');
const root = resolve(__dirname, '../whistle.cafe-projects');
const port = Number(process.env.CAFE_PREVIEW_PORT || 18997);
const { renderHtml } = require('../whistle.cafe-projects/server/templates.cjs');
// All APIs below are in-memory fixtures. Never forward mutations to Whistle.
const state = { workspace: process.env.CAFE_PREVIEW_EMPTY === '1' ? '' : '/preview/cybercafe-front', mode: 'system', browserEnabled: true, proxyEnabled: true, token: 'a'.repeat(64) };
const projects = ['hub', 'inter', 'monitor', 'store', 'newcms'].map((name, i) => ({
  name, active: i === 0, canStop: i === 0, favorite: i < 3,
  port: i === 0 ? 5173 : null, deps: { status: i === 4 ? 'missing' : 'ready' },
  url: '/?doctor=0&project=' + name, browser: { confirmed: i === 0 },
}));
const selections = new Map();
const nodeVersions = ['v22.23.2', 'v20.19.0'];
let failNodeInstall = false;
const previewScript = `import('/features/holidays/client.mjs').then(({ holidays }) => {
  const select = document.querySelector('#preview-holiday');
  if (!select) return;
  for (const holiday of holidays) select.add(new Option(holiday.label, holiday.id));
  select.addEventListener('change', () => window.dispatchEvent(new CustomEvent('cafe-preview-holiday', { detail: select.value })));
}); document.addEventListener('click', async event => {
  if (event.target.closest('[data-preview-node-error]')) {
    await fetch('/__preview/node-install-failure', { method: 'POST' });
    document.querySelector('#open-node-versions').click();
    const method = document.querySelector('#node-install-method');
    method.value = 'exact'; method.dispatchEvent(new Event('change'));
    const input = document.querySelector('#node-version-input');
    input.value = '22.14.0'; input.dispatchEvent(new Event('input'));
    document.querySelector('#node-version-install').click();
    return;
  }
  const toastPreview = event.target.closest('[data-preview-toast]');
  if (toastPreview) {
    import('/shared/toast/toast.mjs').then(m => {
      if (toastPreview.dataset.previewToast === 'error') m.showError('演示错误：服务启动失败，请重试');
      else m.showInfo('演示提示：本地服务已就绪');
    });
    return;
  }
  if (!event.target.closest('#entry, #open')) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  import('/shared/toast/toast.mjs').then(m => m.showInfo('界面预览：不会打开真实测试页面'));
}, true); window.cafeDesktop = true;`;
async function api(request, response, url) {
  let raw = '';
  for await (const chunk of request) { raw += chunk; if (raw.length > 65536) return json(response, 413, { message: '请求过大' }); }
  const body = new URLSearchParams(raw);
  const parts = url.pathname.split('/');
  const action = parts[2], name = parts[3];
  const project = projects.find(item => item.name === name);
  const message = '预览操作已完成，未修改本机环境';
  if (request.method === 'POST') {
    // Show the fast startup border before the shared CSS gradually slows it down.
    if (project && ['start', 'install-and-start', 'restart-service'].includes(action)) {
      project.active = project.canStop = false;
      project.launching = true;
      project.browser.confirmed = false;
      await new Promise(resolve => setTimeout(resolve, 4000));
      project.launching = false;
    }
    if (action === 'restart') state.token = (state.token[0] === 'a' ? 'b' : 'a').repeat(64);
    if (action === 'workspace') {
      state.workspace = body.get('directory') || '/preview/another-workspace';
      return json(response, 200, { workspace: state.workspace, message });
    }
    if (action === 'proxy-mode') state.mode = name;
    if (action === 'browser-proxy-option') { state.browserEnabled = name === 'on'; if (!state.browserEnabled) state.mode = 'system'; }
    if (action === 'proxy') state.proxyEnabled = name !== 'off';
    if (action === 'node-versions') {
      const version = body.get('version') || '';
      if (failNodeInstall && ['install', 'install-matched'].includes(body.get('action'))) {
        failNodeInstall = false;
        await new Promise(resolve => setTimeout(resolve, 1500));
        return json(response, 400, {
          message: 'Node 下载失败：证书校验未通过。请检查网络或 nvm 镜像设置后重试',
          details: ['系统：macOS（模拟）', '命令：nvm install ' + (version || '22.14.0'), '退出码：1',
            '标准输出：\nDownloading and installing node v22.14.0...\nDownloading [下载地址]\nComputing checksum with shasum -a 256',
            '错误输出：\ncurl: (60) SSL certificate problem: unable to get local issuer certificate\nBinary download failed.\n请检查网络、证书或镜像设置后重试'].join('\n\n'),
        });
      }
      if (body.get('action') === 'remove') {
        if (version === 'v22.23.2' || [...selections.values()].includes(version)) return json(response, 409, { message: '此版本正在使用，请先切换版本' });
        const index = nodeVersions.indexOf(version);
        if (index >= 0) nodeVersions.splice(index, 1);
      } else {
        const installed = body.get('action') === 'install' ? 'v' + version : version;
        if (installed && !nodeVersions.includes(installed)) nodeVersions.push(installed);
        selections.set(url.searchParams.get('project'), installed);
      }
    }
    if (action === 'switch-node') selections.set(name, body.get('version') || '');
    if (project) {
      if (action === 'favorite') project.favorite = !project.favorite;
      if (['start', 'install-and-start', 'restart-service', 'takeover'].includes(action)) {
        project.active = project.canStop = true; project.port = 5173 + projects.indexOf(project);
      }
      if (action === 'stop') { project.active = project.canStop = false; project.port = null; }
      if (['install', 'install-and-start', 'switch-node'].includes(action)) project.deps.status = 'ready';
      if (action === 'delete-dependencies') project.deps.status = 'missing';
      project.browser.confirmed = project.active;
    }
    return json(response, 200, { message, favorite: project?.favorite, removed: 0 });
  }
  if (action === 'token') return json(response, 200, { token: state.token });
  if (action === 'projects') return json(response, 200, {
    workspace: state.workspace, updatedAt: new Date().toISOString(), stale: false, syncPending: false,
    proxyMode: state.mode, proxyEnabled: state.proxyEnabled, rule: 'Cafe 自动代理', entryUrl: '/?doctor=0',
    projects: state.workspace ? projects.map(item => ({ ...item, terminalSource: item.active ? 'panel' : 'none' })) : [],
  });
  if (action === 'workspaces') return json(response, 200, { current: state.workspace, branch: state.workspace ? 'preview' : '', workspaces: state.workspace ? [state.workspace, '/preview/another-workspace'].map(directory => ({ directory, label: directory.split('/').at(-1) })) : [] });
  if (action === 'proxy-mode') return json(response, 200, { mode: state.mode, browserEnabled: state.browserEnabled, supported: true, status: { mode: state.mode, pending: false } });
  if (action === 'node-versions') {
    const selected = selections.get(url.searchParams.get('project')) || '';
    return json(response, 200, { installed: true, selected, effectiveVersion: selected || 'v22.23.2', autoVersion: 'v22.23.2', requirements: ['^20.19.0 || >=22.12.0'], versions: nodeVersions.map(version => ({ version, compatible: true, source: 'nvm', removeReason: version === 'v22.23.2' ? 'Whistle 正在使用此版本，不能删除' : '', node: '/preview/node/' + version })) });
  }
  if (action === 'doctor') return json(response, 200, { ok: true, proxyMode: state.mode, checks: [
    { id: 'node', label: 'Whistle 运行环境', detail: '运行正常（预览）' },
    { id: 'workspace', label: '项目工作区', detail: state.workspace },
    { id: 'plugin', label: '插件链接', detail: '预览资源已加载' },
    { id: 'ca', label: 'Whistle CA', detail: '证书信任状态演示' },
    { id: 'rules', label: 'Whistle 规则', detail: 'Cafe 自动代理（演示）' },
  ].map(check => ({ ...check, status: 'ok' })) });
  if (action === 'rule') return json(response, 200, { name: 'Cafe 自动代理', selected: true, value: '# 界面预览规则\nexample.test/cybercafe-hub/ http://127.0.0.1:5173/' });
  if (action === 'logs') return json(response, 200, { workspace: state.workspace, source: project?.active ? 'panel' : 'none', pid: project?.active ? 1 : null, lines: project?.active ? ['[界面预览] 本地服务已就绪', 'VITE ready in 186 ms', '➜ Local: http://127.0.0.1:' + project.port + '/cybercafe-' + name + '/'] : [], diagnostics: [], runs: [] });
  return json(response, 404, { message: '此接口不在预览范围内' });
}

function json(response, code, data) {
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

http.createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (url.pathname.startsWith('/api/')) return api(request, response, url);
  if (url.pathname === '/__preview/node-install-failure' && request.method === 'POST') {
    failNodeInstall = true;
    return json(response, 200, { ok: true });
  }
  if (request.method !== 'GET') return json(response, 405, { message: '不支持此请求' });
  if (url.pathname === '/__preview/icon.png' || url.pathname === '/shared/icons/logo.png') {
    try {
      const icon = readFileSync(resolve(__dirname, '../desktop/icons/icon.png'));
      response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return response.end(icon);
    } catch { return json(response, 404, { message: '预览图标不存在' }); }
  }
  if (url.pathname === '/__preview/demo.js') {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return response.end(previewScript);
  }
  const relative = url.pathname === '/' ? 'panel/index.html' : url.pathname === '/terminal.html' ? 'features/terminal/terminal.html' : url.pathname.slice(1);
  const file = resolve(root, relative);
  if (!file.startsWith(root + sep)) return json(response, 403, { message: '路径无效' });
  try {
    if (file.endsWith('.png')) {
      response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return response.end(readFileSync(file));
    }
    const type = /\.(?:mjs|js)$/.test(file) ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : file.endsWith('.svg') ? 'image/svg+xml' : 'text/html';
    let text = readFileSync(file, 'utf8');
    // Preview runs without a Whistle plugin process. Only its demo data
    // uses this adapter, which is never served by the installed application.
    if (relative === 'panel/live.mjs') text = `
      window.cafeLive = {
        read(path, options) { return fetch(path, options); },
        subscribe(path, listener) {
          const timer = setInterval(async () => {
            if (!document.hidden) listener(await this.read(path));
          }, 3000);
          return () => clearInterval(timer);
        },
      };
    `;
    if (type === 'text/html') {
      text = renderHtml(text, name => readFileSync(resolve(root, name), 'utf8'));
      text = text.replaceAll('CAFE_CSRF', state.token);
      text = text.replace('</title>', '</title><link rel="icon" type="image/png" href="/__preview/icon.png">');
      text = text.replace(/<header\b/, '<script src="/__preview/demo.js" defer></script><header');
      if (relative === 'panel/index.html') text = text.replace('<header class="toolbar">', '<aside style="flex:none;display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 16px;background:var(--warning-bg);color:var(--warning);font:12px/1.5 -apple-system,sans-serif"><span>交互预览 · 操作仅更新演示状态，不影响本机服务与代理</span><button type="button" data-preview-toast="info">普通提示</button><button type="button" data-preview-toast="error">错误提示</button><button type="button" data-preview-node-error>Node 安装失败</button><label>节日背景 <select id="preview-holiday"><option value="auto">按月份自动</option><option value="none">不显示</option></select></label></aside><header class="toolbar">');
    }
    response.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(text);
  } catch { json(response, 404, { message: '预览资源不存在' }); }
}).listen(port, '127.0.0.1', () => console.log(`Interactive preview: http://127.0.0.1:${port}/?doctor=0`));
