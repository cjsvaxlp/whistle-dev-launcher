const test = require('node:test');
const assert = require('node:assert/strict');

test('节日按月份选择，非节日月份不显示装饰', async () => {
  const { holidayForMonth } = await import('../features/holidays/client.mjs');
  const expected = ['spring', 'spring', undefined, undefined, undefined, 'dragon-boat', undefined, undefined, 'mid-autumn', 'halloween', 'diwali', 'christmas'];
  for (let month = 1; month <= 12; month++) assert.equal(holidayForMonth(month)?.id, expected[month - 1]);
});
