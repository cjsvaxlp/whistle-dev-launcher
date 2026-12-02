const test = require('node:test');
const assert = require('node:assert/strict');
const { readWhistleRule } = require('../features/proxy/whistle-api.cjs');
const response = (status, data) => ({ status, ok: status === 200, json: async () => data });

test('旧版规则接口正常时不调用列表接口', async () => {
  const calls = [];
  const rule = await readWhistleRule('http://localhost', 'Cafe', async url => {
    calls.push(url); return response(200, { ec: 0, value: { value: 'saved', selected: true } });
  });
  assert.deepEqual(rule, { value: 'saved', selected: true });
  assert.equal(calls.length, 1);
});
for (const selected of [true, false]) test(`404 时按精确名称读取列表，保留选中状态 ${selected}`, async () => {
  const calls = [];
  const rule = await readWhistleRule('http://localhost', 'Cafe', async url => {
    calls.push(url);
    return calls.length === 1 ? response(404) : response(200, { ec: 0, list: [
      { name: 'migu', data: 'user rules', selected: true },
      { name: 'Cafe', data: 'managed rules', selected },
    ] });
  });
  assert.deepEqual(rule, { value: 'managed rules', selected });
  assert.match(calls[1], /\/rules\/list$/);
});
test('列表中没有托管规则返回 null，不使用其他用户规则', async () => {
  let count = 0;
  assert.equal(await readWhistleRule('http://localhost', 'Cafe', async () => ++count === 1
    ? response(404) : response(200, { ec: 0, list: [{ name: 'migu', data: 'saved', selected: true }] })), null);
});
test('鉴权错误不回退，列表错误不伪装成空规则', async () => {
  let count = 0;
  await assert.rejects(readWhistleRule('http://localhost', 'Cafe', async () => { count++; return response(403); }), /403/);
  assert.equal(count, 1);
  for (const data of [{ ec: 1, list: [] }, {}, { ec: 0, list: [{ name: 'Cafe', selected: true }] }]) {
    count = 0;
    await assert.rejects(readWhistleRule('http://localhost', 'Cafe', async () => ++count === 1 ? response(404) : response(200, data)), /格式无效/);
  }
});
