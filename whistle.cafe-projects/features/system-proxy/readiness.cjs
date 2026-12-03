const { origin, ruleName, readWorkspace } = require('../../shared/config/config.cjs');
const { isLocalProxyEnabled } = require('../workspace/store.cjs');
const { runSync, snapshot } = require('../projects/server.cjs');
const { readWhistleRule } = require('../proxy/whistle-api.cjs');

async function ensureRecoveryReady() {
  if (!readWorkspace()) throw new Error('请先选择有效的项目工作区。');
  if (!isLocalProxyEnabled()) throw new Error('请先开启代理总开关，再恢复 Whistle 代理。');
  if (!await runSync()) {
    const reason = snapshot().syncError;
    throw new Error(reason ? `托管规则同步失败：${reason}` : '托管规则尚未同步成功，请重试同步。');
  }
  const rule = await readWhistleRule(origin, ruleName);
  if (!rule || rule.selected !== true || typeof rule.value !== 'string'
    || !rule.value.startsWith('# cafe-tools managed: cafe-auto-proxy')) {
    throw new Error('本工具的托管规则尚未就绪或未启用，请先重试同步。');
  }
  const response = await fetch(`${origin}/cgi-bin/rules/status`, { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error(`无法确认 Whistle 规则运行状态（HTTP ${response.status}），已取消恢复系统代理。`);
  const status = await response.json();
  if (!Array.isArray(status.list)) throw new Error('Whistle 规则状态接口不兼容，已取消恢复系统代理。');
  if (status.disabled === true || status.disabled === 1) throw new Error('Whistle 已全局停用规则，请先在 Whistle 中启用规则。');
  if (!status.list.some(item => item.name === ruleName && item.selected === true)) {
    throw new Error('Whistle 尚未启用本工具的托管规则，请先重试同步。');
  }
}
module.exports = { ensureRecoveryReady };
