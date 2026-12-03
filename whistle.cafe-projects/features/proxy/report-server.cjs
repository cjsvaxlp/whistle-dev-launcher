const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { recordBrowserReport } = require('./browser-status.cjs');
const { readState } = require('../projects/store.cjs');
const { json } = require('../../shared/http/http.cjs');
const { config, browserScript } = require('../../../business/config.cjs');

// A plugin protocol handles this request inside Whistle. Mapping it back to
// Whistle's listening/UI port would issue a 302 to http://127.0.0.1 instead.
function handleReport(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(request.originalReq?.url || request.url, config.origin);
    if (url.origin === config.origin && url.pathname === '/__cafe/login-targets.js' && request.method === 'GET') {
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      return response.end(browserScript());
    }
    const asset = { '/__cafe/badge.js': ['badge.js', 'text/javascript'], '/__cafe/badge.css': ['badge.css', 'text/css'] }[url.pathname];
    if (url.origin === config.origin && asset && request.method === 'GET') {
      response.setHeader('Content-Type', asset[1] + '; charset=utf-8');
      const body = readFileSync(join(__dirname, '../badge', asset[0]), 'utf8');
      return response.end(asset[0] === 'badge.js'
        ? browserScript() + '\n' + readFileSync(join(__dirname, '../badge/timing.js'), 'utf8') + '\nwindow.__cafeBadgeStyles = ' + JSON.stringify(readFileSync(join(__dirname, '../badge/badge.css'), 'utf8')) + ';\n' + body : body);
    }
    if (url.origin !== config.origin || url.pathname !== '/__cafe/confirm') {
      return json(response, 404, { message: '接口不存在' });
    }
    if (request.method !== 'GET') return json(response, 405, { message: '请求方式不支持' });
    const accepted = recordBrowserReport(readState(), url.searchParams, request.headers.referer);
    return json(response, accepted ? 200 : 409, { accepted });
  } catch {
    return json(response, 400, { message: '回报参数无效' });
  }
}
exports.reportServer = server => server.on('request', handleReport);
