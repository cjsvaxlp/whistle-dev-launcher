param([string]$Action, [string]$StateDir)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
$pac = 'http://127.0.0.1:8899/plugin.cafe-projects/cybercafe.pac'
$backup = Join-Path $StateDir 'windows-system-proxy-backup.json'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class CafeWinInet {
 [DllImport("wininet.dll", SetLastError=true)] public static extern bool InternetSetOption(IntPtr h, int option, IntPtr buffer, int length);
 [StructLayout(LayoutKind.Explicit)] public struct Value { [FieldOffset(0)] public int Number; [FieldOffset(0)] public IntPtr Pointer; }
 [StructLayout(LayoutKind.Sequential)] public struct Option { public int Kind; public Value Data; }
 [StructLayout(LayoutKind.Sequential)] public struct List { public int Size; public IntPtr Connection; public int Count; public int Error; public IntPtr Options; }
 [DllImport("wininet.dll", EntryPoint="InternetSetOptionW", SetLastError=true)] static extern bool Set(IntPtr h, int option, ref List list, int length);
 [DllImport("wininet.dll", EntryPoint="InternetQueryOptionW", SetLastError=true)] static extern bool Query(IntPtr h, int option, ref List list, ref int length);
 public static int Flags() {
   int size = Marshal.SizeOf(typeof(Option));
   IntPtr data = Marshal.AllocHGlobal(size);
   try {
     Marshal.StructureToPtr(new Option { Kind = 1 }, data, false);
     List list = new List { Size = Marshal.SizeOf(typeof(List)), Count = 1, Options = data };
     int length = list.Size;
     if (!Query(IntPtr.Zero, 75, ref list, ref length)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
     return ((Option)Marshal.PtrToStructure(data, typeof(Option))).Data.Number;
   } finally { Marshal.FreeHGlobal(data); }
 }
 public static void SetPac(string url, int flags) {
   int size = Marshal.SizeOf(typeof(Option));
   IntPtr data = Marshal.AllocHGlobal(size * 2);
   IntPtr text = Marshal.StringToHGlobalUni(url ?? "");
   try {
     Marshal.StructureToPtr(new Option { Kind = 1, Data = new Value { Number = flags } }, data, false);
     Marshal.StructureToPtr(new Option { Kind = 4, Data = new Value { Pointer = text } }, IntPtr.Add(data, size), false);
     List list = new List { Size = Marshal.SizeOf(typeof(List)), Count = 2, Options = data };
     if (!Set(IntPtr.Zero, 75, ref list, list.Size)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
   } finally { Marshal.FreeHGlobal(text); Marshal.FreeHGlobal(data); }
 }

}
'@
function Notify {
 if (![CafeWinInet]::InternetSetOption([IntPtr]::Zero, 39, [IntPtr]::Zero, 0)) { throw '无法通知 Windows 更新代理配置。' }
 if (![CafeWinInet]::InternetSetOption([IntPtr]::Zero, 37, [IntPtr]::Zero, 0)) { throw '无法刷新 Windows 代理配置。' }
}
function Restore {
 if (!(Test-Path -LiteralPath $backup)) { return }
 $old = Get-Content -LiteralPath $backup -Raw | ConvertFrom-Json
 $current = Get-ItemProperty -LiteralPath $key
 # Never overwrite a later proxy choice made by the user or another application.
 if ($current.AutoConfigURL -eq $pac -and [CafeWinInet]::Flags() -eq 5) {
   [CafeWinInet]::SetPac([string]$old.AutoConfigURL.value, [int]$old.flags)
   foreach ($name in @('AutoConfigURL', 'ProxyEnable')) {
     $item = $old.$name
     if ($item.exists) { New-ItemProperty -LiteralPath $key -Name $name -Value $item.value -PropertyType $item.kind -Force | Out-Null }
     else { Remove-ItemProperty -LiteralPath $key -Name $name -ErrorAction SilentlyContinue }
   }
   Notify
 }
 Remove-Item -LiteralPath $backup -Force
}
if ($Action -eq 'restore') { Restore; exit 0 }
$current = Get-ItemProperty -LiteralPath $key
if ($Action -eq 'check') {
 if ($current.AutoConfigURL -ne $pac -or [CafeWinInet]::Flags() -ne 5) { throw '系统代理已被其他软件更改。请点击「恢复 Whistle 代理」后重试。' }
 exit 0
}
if (!(Test-Path -LiteralPath $backup) -or $current.AutoConfigURL -ne $pac -or [CafeWinInet]::Flags() -ne 5) {
 $old = @{ flags = [CafeWinInet]::Flags() }
 $registry = Get-Item -LiteralPath $key
 foreach ($name in @('AutoConfigURL', 'ProxyEnable')) {
   $exists = $registry.GetValueNames() -contains $name
   $old[$name] = @{ exists = $exists; value = $(if ($exists) { $registry.GetValue($name) } else { $null }); kind = $(if ($exists) { $registry.GetValueKind($name).ToString() } else { 'String' }) }
 }
 New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
 $temporary = $backup + '.' + $PID + '.tmp'
 [IO.File]::WriteAllText($temporary, ($old | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
 Move-Item -LiteralPath $temporary -Destination $backup -Force
}
try {
 [CafeWinInet]::SetPac($pac, 5)
 New-ItemProperty -LiteralPath $key -Name AutoConfigURL -Value $pac -PropertyType String -Force | Out-Null
 New-ItemProperty -LiteralPath $key -Name ProxyEnable -Value 0 -PropertyType DWord -Force | Out-Null
 Notify
} catch { Restore; throw }

} catch {
 # Keep diagnostic details out of the UI. Store only the latest failure.
 $failure = $_
 try {
   New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
   [IO.File]::WriteAllText((Join-Path $StateDir 'windows-system-proxy-error.log'), ($failure | Out-String), [Text.UTF8Encoding]::new($false))
 } catch { }
 [Console]::Error.WriteLine($failure.Exception.Message)
 exit 1
}
