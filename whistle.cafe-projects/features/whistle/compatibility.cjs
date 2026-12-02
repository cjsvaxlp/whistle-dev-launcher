const { readWhistleRule } = require('../proxy/whistle-api.cjs');
const MARKER = '# cafe-tools managed: cafe-auto-proxy';
const verifiedWrites = new Set();
const writeErrors = new Map();

async function request(origin, route, options, fetcher) {
  let response;
  try { response = await fetcher(origin + route, { ...options, signal: AbortSignal.timeout(3000) }); }
  catch { throw new Error('无法连接 Whistle，请确认正在运行的实例地址和端口。'); }
  return response;
}
function unsupported(capability, status) {
  return new Error(`当前 Whistle 缺少或无法访问${capability}能力（HTTP ${status}）。请检查该实例的版本、访问权限和插件配置；工具不会自动升级全局 Whistle。`);
}
async function readJSON(response, capability) {
  try { return await response.json(); }
  catch { throw new Error(`Whistle ${capability}接口未返回有效 JSON，请检查版本、接口地址和访问权限。`); }
}
async function readStatus(origin, fetcher = fetch) {
  const response = await request(origin, '/cgi-bin/rules/status', {}, fetcher);
  if (!response.ok) throw unsupported('规则状态读取', response.status);
  const status = await readJSON(response, '规则状态');
  if (!status || !Array.isArray(status.list) || (status.ec != null && status.ec !== 0)) throw new Error('Whistle 规则状态接口格式不兼容，请检查版本或访问权限。');
  return status;
}
async function inspectCompatibility(origin, name, fetcher = fetch) {
  const rule = await readWhistleRule(origin, name, fetcher);
  const status = await readStatus(origin, fetcher);
  if (status.pluginsDisabled) throw new Error('Whistle 已全局停用插件，请先启用插件；工具不会自动修改此设置。');
  const plugin = await request(origin, '/plugin.cafe-projects/api/token', {}, fetcher);
  if (!plugin.ok) throw unsupported('本工具插件', plugin.status);
  const data = await readJSON(plugin, '工具插件');
  if (typeof data?.token !== 'string' || !/^[a-f0-9]{64}$/i.test(data.token)) throw new Error('本工具插件未正确加载，请检查 cafe-projects 插件路径并重启 Whistle；不会覆盖其他插件。');
  return { rule, status, writeVerified: verifiedWrites.has(origin + '\n' + name), writeError: writeErrors.get(origin + '\n' + name) };
}
async function writeManagedRule(origin, name, value, enabled, status, fetcher = fetch) {
  const key = origin + '\n' + name;
  try {
    if (!value.startsWith(MARKER)) throw new Error('拒绝写入非工具托管规则。');
    const current = await readWhistleRule(origin, name, fetcher);
    if (current && (typeof current.value !== 'string' || !current.value.startsWith(MARKER))) {
      throw new Error('Whistle 已存在同名用户规则，请先重命名后重试；工具不会覆盖它。');
    }
    if (enabled && status.disabled) throw new Error('Whistle 已全局停用规则，请先启用规则后重试同步。');
    const otherSelected = status.list.filter(item => item.name !== name && item.name !== 'Default' && item.selected);
    if (enabled && otherSelected.length && status.multiSelect !== true) {
      throw new Error('Whistle 当前为单选模式且已启用其他规则。请先在 Whistle 设置中允许规则多选后重试；工具不会取消勾选你的规则。');
    }
    const post = async (route, body) => request(origin, route, { method: 'POST', body: new URLSearchParams(body) }, fetcher);
    const check = async (response, capability) => {
      if (!response.ok) throw unsupported(capability, response.status);
      const data = await readJSON(response, capability);
      if (!data || data.ec !== 0) throw new Error(`Whistle ${capability}失败，请检查访问权限；未确认同步成功。`);
    };
    const action = enabled ? 'select' : 'unselect';
    const response = await post('/cgi-bin/rules/' + action, { name, value });
    if (response.status === 404) {
      // Some builds separate writing content from changing selection. Neither
      // request changes Default or any other user-owned rule.
      await check(await post('/cgi-bin/rules/add', { name, value }), '规则写入');
      await check(await post('/cgi-bin/rules/' + action + '2', { name }), '规则启停');
    } else await check(response, '规则写入及启停');
    const saved = await readWhistleRule(origin, name, fetcher);
    if (!saved || saved.value !== value || saved.selected !== enabled) throw new Error('Whistle 未保留托管规则内容或启用状态，请检查版本兼容性和访问权限。');
    if (enabled) verifiedWrites.add(key);
    writeErrors.delete(key);
  } catch (error) {
    verifiedWrites.delete(key);
    writeErrors.set(key, error.message);
    throw error;
  }
}
module.exports = { inspectCompatibility, readStatus, writeManagedRule };
