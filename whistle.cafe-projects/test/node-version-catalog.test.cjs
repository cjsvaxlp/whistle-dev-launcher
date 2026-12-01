const test = require('node:test');
const assert = require('node:assert/strict');
const { validateVersion, match } = require('../features/node-versions/catalog.cjs');
const { nodeRequirements } = require('../features/runtime/runtime.cjs');
const { semver } = nodeRequirements('/nonexistent-node-project');

test('Node input rejects commands, ranges, invalid numbers and incompatible releases', () => {
  for (const input of ['', 'latest', '22', '22.1', 'v22.1.0', '01.2.3', '22.1.0;whoami', '22.1.0\n', '999999999999999999999.0.0']) {
    assert.throws(() => validateVersion(input, semver, []));
  }
  assert.equal(validateVersion('22.14.0', semver, ['>=20']), '22.14.0');
  assert.throws(() => validateVersion('18.20.0', semver, ['>=20']), /不符合/);
});

test('official matching respects constraints, prefers LTS and rejects nonexistent releases', async t => {
  const original = global.fetch;
  t.after(() => { global.fetch = original; });
  global.fetch = async () => ({ ok: true, json: async () => [
    { version: 'v24.0.0', lts: false }, { version: 'v22.14.0', lts: 'test' }, { version: 'v20.20.0', lts: 'test' },
  ] });
  assert.equal(await match(['>=20'], semver), '22.14.0');
  assert.equal(await match(['<22'], semver), '20.20.0');
  await assert.rejects(match(['>=20'], semver, '22.99.99'), /没有符合/);
});
