//! Shared desktop service flow; only native environment/process operations vary.
#[cfg(not(target_os = "windows"))]
#[path = "macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod platform;

use std::{net::TcpStream, thread, time::Duration};
use std::sync::OnceLock;
#[cfg(target_os = "macos")]
mod process_tree;
pub use platform::{open_browser_url, state_directory, stop, stop_owned, stop_project_services};
#[cfg(target_os = "windows")]
pub use platform::{lock_desktop_instance, watch_installer_exit};
#[cfg(target_os = "macos")]
pub use platform::repair_plugin;

pub const PANEL_URL: &str = "http://127.0.0.1:8899/plugin.cafe-projects/";
static DESKTOP_OWNER: OnceLock<String> = OnceLock::new();
pub(super) fn desktop_owner() -> &'static str {
    DESKTOP_OWNER.get_or_init(|| format!("{}-{}", std::process::id(),
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos()))
}
pub(super) fn owns_current_whistle() -> bool {
    platform::request("api/token", false).ok()
        .is_some_and(|data| data["desktopOwner"].as_str() == Some(desktop_owner()))
}
const TEST_URL: &str = "https://cloudgametest2.migufun.com:18443/cybercafe-power/#/amsportal";

#[derive(PartialEq, Debug)]
pub enum Status { Offline, PanelUnavailable, Ready }
impl Status {
    pub fn description(&self) -> &'static str {
        match self {
            Self::Offline => "Whistle 未启动",
            Self::PanelUnavailable => "Whistle 端口已监听，但工具插件未就绪，请检查 cafe-projects 插件配置",
            Self::Ready => "Whistle 已连接",
        }
    }
}

fn check_node_version(version: &str, reusing: bool) -> Result<(), String> {
    let version = version.trim();
    let major = version.strip_prefix('v').and_then(|value| value.split('.').next()?.parse::<u32>().ok());
    match major {
        Some(20..) => Ok(()),
        Some(_) if reusing => Err(format!("8899 上运行的 Whistle 使用 Node.js {version}，本工具要求 Node.js 20+；请安装兼容版本，在原启动位置停止旧 Whistle，再点击重试连接")),
        Some(_) => Err(format!("启动 Whistle 的 Node.js 为 {version}，本工具要求 Node.js 20+；请切换到兼容版本后重试连接")),
        None => Err("无法确认 Whistle 使用的 Node.js 版本，请检查 Node.js 安装后重试连接".into()),
    }
}

fn panel_ready_or_error() -> Result<Status, String> {
    let detail = match platform::request("api/token", false) {
        Ok(data) if valid_token(&data) => return Ok(Status::Ready),
        Ok(_) => "插件未返回有效连接令牌".to_owned(),
        Err(error) => error,
    };
    Err(format!("8899 端口已监听，但 cafe-projects 插件未加载或不可用：{detail}；请先在原启动位置停止旧 Whistle，再点击重试连接，应用将重新检测并加载内置插件"))
}

fn valid_token(data: &serde_json::Value) -> bool {
    data["token"].as_str().is_some_and(|token|
        token.len() == 64 && token.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

pub fn status() -> Status {
    if TcpStream::connect_timeout(&"127.0.0.1:8899".parse().unwrap(), Duration::from_millis(300)).is_err() {
        return Status::Offline;
    }
    match platform::request("api/token", false) {
        Ok(data) if valid_token(&data) => Status::Ready,
        _ => Status::PanelUnavailable,
    }
}

pub fn proxy_paused() -> bool {
    state_directory().map(|dir| dir.join("proxy-disabled").is_file()).unwrap_or(false)
}

// Keep the plugin's start guard held through proxy restoration and file cleanup.
fn stop_projects_if_ready(current: Status, stop: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    // A listening Whistle without our plugin has no shutdown API. Do not let
    // its 404 prevent closing the connection window. Local log writers are
    // still checked below, even when the API is unavailable.
    if current == Status::Ready { stop()?; }
    Ok(())
}

pub fn stop_for_exit() -> Result<(), String> {
    stop_projects_if_ready(status(), ||
        platform::request(&format!("api/stop-all?desktop_pid={}", std::process::id()), true).map(|_| ()))?;
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while live_log_writers()? {
        if std::time::Instant::now() >= deadline {
            return Err("项目日志进程尚未结束，已保留应用，请稍后重试退出".into());
        }
        thread::sleep(Duration::from_millis(200));
    }
    Ok(())
}

pub fn cancel_exit() -> Result<(), String> {
    if status() == Status::Ready {
        platform::request(&format!("api/shutdown/cancel?desktop_pid={}", std::process::id()), true)?;
    }
    Ok(())
}

fn live_log_writers() -> Result<bool, String> {
    use std::{collections::HashSet, fs, path::Path, process::Command};
    fn collect(directory: &Path, pids: &mut HashSet<u32>) -> std::io::Result<()> {
        if fs::symlink_metadata(directory).is_ok_and(|info| info.file_type().is_symlink()) { return Ok(()); }
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error),
        };
        for entry in entries {
            let entry = entry?;
            let kind = entry.file_type()?;
            if kind.is_symlink() { continue; }
            if kind.is_dir() { collect(&entry.path(), pids)?; }
            else if entry.file_name().to_string_lossy().ends_with(".log.pid") {
                match fs::read_to_string(entry.path()) {
                    Ok(text) => if let Ok(pid) = text.trim().parse::<u32>() { if pid > 1 { pids.insert(pid); } },
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
                    Err(error) => return Err(error),
                }
            }
        }
        Ok(())
    }
    let mut pids = HashSet::new();
    collect(&state_directory()?.join("logs"), &mut pids).map_err(|error| error.to_string())?;
    for pid in pids {
        #[cfg(not(target_os = "windows"))]
        let output = Command::new("/bin/kill").args(["-0", &pid.to_string()]).output();
        #[cfg(target_os = "windows")]
        let output = {
            use std::os::windows::process::CommandExt;
            Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command",
                &format!("if(Get-Process -Id {pid} -ErrorAction SilentlyContinue){{exit 0}}; exit 1")])
                .creation_flags(0x08000000).output()
        };
        if output.map_err(|error| error.to_string())?.status.success() { return Ok(true); }
    }
    Ok(false)
}

pub fn resume_proxy() -> Result<Status, String> {
    let status = platform::start()?;
    if status != Status::Ready || !proxy_paused() { return Ok(status); }
    let projects = platform::request("api/projects", false)?;
    if !projects["workspace"].as_str().is_some_and(|path| !path.is_empty()) { return Ok(status); }
    for attempt in 0..3 {
        match platform::request("api/proxy/on", true) {
            Ok(_) => return Ok(status),
            Err(error) if error.contains("正在切换") => return Ok(status),
            Err(error) if attempt == 2 => return Err(error),
            Err(_) => thread::sleep(Duration::from_millis(500)),
        }
    }
    Ok(status)
}

pub fn open_test() -> Result<(), String> {
    if status() != Status::Ready { return Err("请先启动 Whistle 并确认面板已连接".into()); }
    open_browser_url(TEST_URL)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disconnected_panel_does_not_call_a_missing_shutdown_api() {
        for current in [Status::Offline, Status::PanelUnavailable] {
            stop_projects_if_ready(current, || panic!("插件不可用时不能调用停止接口")).unwrap();
        }
    }

    #[test]
    fn connected_panel_stops_projects_and_preserves_real_failures() {
        let called = std::cell::Cell::new(false);
        stop_projects_if_ready(Status::Ready, || { called.set(true); Ok(()) }).unwrap();
        assert!(called.get());
        assert_eq!(stop_projects_if_ready(Status::Ready, || Err("项目未停止".into())).unwrap_err(), "项目未停止");
    }
    #[test]
    fn only_a_real_panel_token_counts_as_ready() {
        assert!(valid_token(&serde_json::json!({"token": "a".repeat(64)})));
        for token in ["", "not-a-token", &"z".repeat(64)] {
            assert!(!valid_token(&serde_json::json!({"token": token})));
        }
        assert!(!valid_token(&serde_json::json!({"ok": true})));
    }
}
