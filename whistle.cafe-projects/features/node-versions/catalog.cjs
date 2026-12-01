function validateVersion(value, semver, ranges) {
  if (value !== value.trim() || value.length > 25 || !/^\d+\.\d+\.\d+$/.test(value) || !semver.valid(value)) throw new Error('请输入有效完整版本号，如 22.14.0；不能包含空格、命令或版本范围。');
  if (!ranges.every(range => semver.satisfies(value, range))) throw new Error('该版本不符合当前项目要求：' + ranges.join(' 且 '));
  return value;
}
async function releases() {
  const response = await fetch('https://nodejs.org/dist/index.json', { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('无法查询 Node 官方版本，请检查网络后重试。');
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error('官方版本列表无效。');
  return data;
}
async function match(ranges, semver, requested = '') {
  if (requested) validateVersion(requested, semver, ranges);
  const candidates = (await releases()).filter(item => semver.valid(item.version)
    && ranges.every(range => semver.satisfies(item.version, range))
    && (!requested || item.version === 'v' + requested));
  candidates.sort((a, b) => Number(Boolean(b.lts)) - Number(Boolean(a.lts)) || semver.rcompare(a.version, b.version));
  if (!candidates.length) throw new Error('官方没有符合项目要求的已发布版本。');
  return candidates[0].version.slice(1);
}
module.exports = { validateVersion, match };
