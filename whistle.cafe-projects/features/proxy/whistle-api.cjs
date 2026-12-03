// Support Whistle versions with either a single-rule or list endpoint.
async function readWhistleRule(origin, name, fetcher = fetch) {
  const get = async route => {
    let response;
    try { response = await fetcher(`${origin}${route}`, { signal: AbortSignal.timeout(3000) }); }
    catch { throw new Error(`无法连接 Whistle（${origin}），请确认代理已启动。`); }
    return response;
  };
  const response = await get(`/cgi-bin/rules/value?name=${encodeURIComponent(name)}`);
  if (response.status !== 404) {
    if (!response.ok) throw new Error(`读取 Whistle 规则失败（HTTP ${response.status}）。`);
    const data = await response.json();
    if (data.ec != null && data.ec !== 0) throw new Error('Whistle 规则接口返回错误。');
    return data.value || null;
  }
  const listResponse = await get('/cgi-bin/rules/list');
  if (!listResponse.ok) throw new Error(`读取 Whistle 规则列表失败（HTTP ${listResponse.status}）。`);
  const data = await listResponse.json();
  if (data.ec !== 0 || !Array.isArray(data.list)) throw new Error('Whistle 规则列表格式无效。');
  const rule = data.list.find(item => item && item.name === name);
  if (!rule) return null;
  if (typeof rule.data !== 'string' || typeof rule.selected !== 'boolean') throw new Error('Whistle 规则内容格式无效。');
  return { value: rule.data, selected: rule.selected };
}
module.exports = { readWhistleRule };
