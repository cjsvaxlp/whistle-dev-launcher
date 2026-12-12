param(
    [Parameter(Mandatory = $true)][string]$RuntimePath,
    [Parameter(Mandatory = $true)][string]$DesktopPath
)

$ErrorActionPreference = 'Stop'
$desktop = [IO.Path]::GetFullPath($DesktopPath)
foreach ($process in @(Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($desktop)) -ErrorAction SilentlyContinue)) {
    if ($process.Path -ne $desktop) { continue }
    $directory = Join-Path $env:LOCALAPPDATA 'Cybercafe'
    $request = Join-Path $directory "upgrade-exit-$($process.Id)"
    try {
        [void][IO.Directory]::CreateDirectory($directory)
        [IO.File]::WriteAllText($request, '')
        if ($process.WaitForExit(2000)) { continue }
        if (Test-Path -LiteralPath $request) {
            # Older versions only support the native window-close request.
            [void]$process.CloseMainWindow()
        }
        if (!$process.WaitForExit(60000)) { exit 2 }
    } catch {
        if (!$process.HasExited) { exit 2 }
    } finally {
        Remove-Item -LiteralPath $request -ErrorAction SilentlyContinue
    }
}

$runtime = [IO.Path]::GetFullPath($RuntimePath)
if (!(Test-Path -LiteralPath $runtime -PathType Leaf)) { exit 0 }

try {
    foreach ($process in @(Get-Process -Name node -ErrorAction SilentlyContinue)) {
        if ($process.Path -eq $runtime) {
            Stop-Process -InputObject $process -ErrorAction Stop
            [void]$process.WaitForExit(5000)
        }
    }

    # Confirm the file is unlocked and writable before the installer copies files.
    $stream = [IO.File]::Open($runtime, 'Open', 'ReadWrite', 'None')
    $stream.Dispose()
    exit 0
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
