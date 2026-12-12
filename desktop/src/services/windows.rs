use std::os::windows::process::CommandExt;
use std::{
    env,
    path::PathBuf,
    process::{Command, Output},
    sync::Mutex,
    thread,
    time::Duration,
};

use super::{status, Status, PANEL_URL};
static OWNED_PID: Mutex<Option<u32>> = Mutex::new(None);

pub fn lock_desktop_instance() -> Result<std::fs::File, String> {
    let directory = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or("无法读取本机应用数据目录")?
        .join("Cybercafe");
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let lock = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(directory.join("desktop.lock"))
        .map_err(|error| error.to_string())?;
    lock.try_lock().map_err(|error| error.to_string())?;
    Ok(lock)
}

pub fn watch_installer_exit(app: tauri::AppHandle) -> std::io::Result<()> {
    let request = PathBuf::from(env::var_os("LOCALAPPDATA").ok_or_else(|| {
        std::io::Error::other("无法读取本机应用数据目录")
    })?)
    .join("Cybercafe")
    .join(format!("upgrade-exit-{}", std::process::id()));
    match std::fs::remove_file(&request) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    thread::spawn(move || loop {
        if std::fs::remove_file(&request).is_ok() {
            crate::lifecycle::request_exit(&app);
        }
        thread::sleep(Duration::from_millis(250));
    });
    Ok(())
}

fn shell(script: &str) -> Result<Output, String> {
    let script =
        format!("[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); {script}");
    let output = Command::new("powershell.exe")
        .env("CAFE_DESKTOP_OWNER", super::desktop_owner())
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(output)
    } else {
        Err(String::from_utf8_lossy(&output.stderr).trim().to_owned())
    }
}
fn literal(value: &str) -> String {
    format!("'{}'", value.replace(char::from(39), "''"))
}
fn tools() -> Result<PathBuf, String> {
    Ok(env::current_exe()
        .map_err(|e| e.to_string())?
        .parent()
        .ok_or("找不到应用目录")?
        .join("tools"))
}
pub(super) fn request(route: &str, post: bool) -> Result<serde_json::Value, String> {
    let timeout = 45;
    let script = if post {
        format!("$ErrorActionPreference='Stop'; $b='{PANEL_URL}'; $t=(Invoke-RestMethod ($b+'api/token') -TimeoutSec 4).token; Invoke-RestMethod ($b+{}) -Method Post -Headers @{{'X-Cafe-Token'=$t}} -TimeoutSec {timeout} | ConvertTo-Json -Depth 12 -Compress", literal(route))
    } else {
        format!("$ErrorActionPreference='Stop'; Invoke-RestMethod {} -TimeoutSec 4 | ConvertTo-Json -Depth 12 -Compress", literal(&format!("{PANEL_URL}{route}")))
    };
    let script = format!(
        "try {{ {script} }} catch {{ $message = $_.Exception.Message; try {{ $body = $_.ErrorDetails.Message | ConvertFrom-Json -ErrorAction Stop; if ($body.message) {{ $message = $body.message }} }} catch {{}}; @{{ cafeRequestError = $message }} | ConvertTo-Json -Compress }}; exit 0"
    );
    let data: serde_json::Value =
        serde_json::from_slice(&shell(&script)?.stdout).map_err(|e| e.to_string())?;
    if let Some(message) = data["cafeRequestError"].as_str() {
        return Err(message.to_owned());
    }
    Ok(data)
}
pub fn state_directory() -> Result<PathBuf, String> {
    if let Some(dir) = env::var_os("CAFE_STATE_DIR") { return Ok(PathBuf::from(dir)); }
    env::var_os("LOCALAPPDATA").map(PathBuf::from)
        .map(|path| path.join("Cybercafe/data"))
        .ok_or_else(|| "无法读取本机应用数据目录".into())
}
fn check_running_node() -> Result<(), String> {
    let output = shell(r#"$ErrorActionPreference='Stop'
$owners = @(Get-NetTCPConnection -LocalPort 8899 -State Listen -ErrorAction Stop | Where-Object { $_.LocalAddress -in @('127.0.0.1','0.0.0.0','::','::1') } | Select-Object -ExpandProperty OwningProcess -Unique)
if ($owners.Count -ne 1) { throw '无法确认 8899 端口的监听进程，请检查占用后重试连接' }
$process = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $owners[0]) -ErrorAction Stop
if ($process.Name -ne 'node.exe' -or !$process.ExecutablePath) { throw '8899 端口的进程不是可识别的 Node.js，请在原启动位置停止占用后重试连接' }
& $process.ExecutablePath --version
if ($LASTEXITCODE -ne 0) { throw '现有 Whistle 的 Node.js 无法运行，请修复 Node.js 并停止旧实例后重试连接' }
"#)?;
    super::check_node_version(&String::from_utf8_lossy(&output.stdout), true)
}

pub fn start() -> Result<Status, String> {
    let mut owned = OWNED_PID.lock().map_err(|e| e.to_string())?;
    let current = status();
    if current != Status::Offline {
        check_running_node()?;
        return super::panel_ready_or_error();
    }
    let root = tools()?;
    let output = shell(&format!(
        "& {{ {} }} -ToolsRoot {}",
        include_str!("windows-environment.ps1"),
        literal(&root.to_string_lossy()),
    ))?;
    let started = String::from_utf8_lossy(&output.stdout)
        .lines()
        .any(|line| line.contains("Whistle@") && line.trim_end().ends_with(" started"));
    if started {
        let output = shell("(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8899 -State Listen -ErrorAction Stop | Select-Object -First 1).OwningProcess")?;
        *owned = String::from_utf8_lossy(&output.stdout).trim().parse().ok();
    }
    for _ in 0..20 {
        if status() == Status::Ready {
            break;
        }
        thread::sleep(Duration::from_millis(250));
    }
    if status() != Status::Ready {
        return if status() == Status::PanelUnavailable { super::panel_ready_or_error() }
            else { Err("Whistle 启动后未监听 8899，请检查启动配置后重试连接".into()) };
    }
    Ok(Status::Ready)
}
pub fn stop_owned() -> Result<(), String> { stop().map(|_| ()) }

pub fn stop() -> Result<Status, String> {
    let mut owned = OWNED_PID.lock().map_err(|e| e.to_string())?;
    if super::owns_current_whistle() {
        let output = shell("(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8899 -State Listen -ErrorAction Stop | Select-Object -First 1).OwningProcess")?;
        *owned = Some(String::from_utf8_lossy(&output.stdout).trim().parse::<u32>()
            .map_err(|_| "无法确认本工具启动的 Whistle 进程".to_string())?);
    }
    if let Some(pid) = *owned {
        shell(&format!("$ErrorActionPreference='Stop'; $p=Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8899 -State Listen -ErrorAction SilentlyContinue; if($p.OwningProcess -contains {pid}){{& taskkill.exe /PID {pid} /T /F | Out-Null; if($LASTEXITCODE -ne 0){{throw 'Whistle 进程树未能停止，请重试'}}; $deadline=(Get-Date).AddSeconds(10); while(Get-Process -Id {pid} -ErrorAction SilentlyContinue){{if((Get-Date) -gt $deadline){{throw 'Whistle 尚未停止，请重试'}}; Start-Sleep -Milliseconds 100}}}}"))?;
        *owned = None;
    }
    Ok(status())
}
pub fn open_browser_url(url: &str) -> Result<(), String> {
    shell(&format!("Start-Process {}", literal(url))).map(|_| ())
}
pub fn stop_project_services() -> Result<(), String> {
    if status() != Status::Offline {
        request("api/stop-all", true)?;
    }
    Ok(())
}
