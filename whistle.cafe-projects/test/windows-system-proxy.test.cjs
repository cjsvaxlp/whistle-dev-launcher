const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');

test('Windows PAC applies and restores original values, preserves later external changes', { skip: process.platform !== 'win32', timeout: 60000 }, t => {
  const directory = mkdtempSync(join(tmpdir(), 'cafe win pac '));
  const registry = 'HKCU:\\Software\\CybercafeProxyTest-' + process.pid;
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const invoke = source => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(source, 'utf16le').toString('base64')], {
    encoding: 'utf8', windowsHide: true, timeout: 15000, env: { ...process.env, CAFE_TEST_FLAGS: join(directory, 'flags') },
  });
  t.after(() => { invoke(`Remove-Item -LiteralPath ${quote(registry)} -Recurse -Force -ErrorAction SilentlyContinue`); rmSync(directory, { recursive: true, force: true }); });
  invoke(`New-Item -Path ${quote(registry)} -Force | Out-Null; New-ItemProperty -Path ${quote(registry)} -Name AutoConfigURL -Value 'http://original/pac' -Force | Out-Null; New-ItemProperty -Path ${quote(registry)} -Name ProxyEnable -Value 1 -PropertyType DWord -Force | Out-Null`);
  writeFileSync(join(directory, 'flags'), '3');
  let script = readFileSync(join(__dirname, '../../desktop/src/system_proxy/windows.ps1'), 'utf8');
  script = script.replace("$key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'", '$key = ' + quote(registry));
  // Compile the real native API declarations, but run only a fake implementation
  // against an isolated test registry key. Never change the runner's proxy.
  script = script.replaceAll('[CafeWinInet]', '[CafeWinInetFake]');
  script = script.replace('function Notify {', `Add-Type @'
using System;
using System.IO;
public static class CafeWinInetFake {
 public static int Flags() { return int.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("CAFE_TEST_FLAGS"))); }
 public static void SetPac(string url, int flags) { File.WriteAllText(Environment.GetEnvironmentVariable("CAFE_TEST_FLAGS"), flags.ToString()); }
 public static bool InternetSetOption(IntPtr h, int option, IntPtr buffer, int length) { return true; }
}
'@
function Notify {`);
  const action = name => invoke(`& { ${script} } -Action ${name} -StateDir ${quote(directory)}`);
  action('apply'); action('check');
  const values = () => JSON.parse(invoke(`Get-ItemProperty -LiteralPath ${quote(registry)} | Select-Object AutoConfigURL,ProxyEnable | ConvertTo-Json -Compress`));
  assert.equal(values().ProxyEnable, 0);
  assert.match(values().AutoConfigURL, /127\.0\.0\.1:8899/);
  action('restore');
  assert.deepEqual(values(), { AutoConfigURL: 'http://original/pac', ProxyEnable: 1 });
  action('apply');
  invoke(`Set-ItemProperty -LiteralPath ${quote(registry)} -Name AutoConfigURL -Value 'http://later/pac'`);
  assert.throws(() => action('check'), error => {
    const message = String(error.stderr);
    assert.match(message, /系统代理已被其他软件更改/);
    assert.doesNotMatch(message, /CategoryInfo|FullyQualifiedErrorId|所在位置|OperationStopped/);
    const details = readFileSync(join(directory, 'windows-system-proxy-error.log'), 'utf8');
    assert.match(details, /系统代理已被其他软件更改/);
    return true;
  });
  action('restore');
  assert.equal(values().AutoConfigURL, 'http://later/pac');
});
