//! macOS PAC ownership and recovery. Never replace a user's later proxy choice.
use std::{fs, path::PathBuf, process::Command, sync::{Mutex, atomic::{AtomicBool, AtomicU64, Ordering}}};
use serde_json::{json, Value};
mod session;

const PAC: &str = "http://127.0.0.1:8899/plugin.cafe-projects/cybercafe.pac";
static LOCK: Mutex<()> = Mutex::new(());
static QUITTING: AtomicBool = AtomicBool::new(false);
static PAUSED: AtomicBool = AtomicBool::new(false);
static RETRY: AtomicU64 = AtomicU64::new(0);
static ACTIVE: AtomicBool = AtomicBool::new(false);

fn backup_path() -> Result<PathBuf, String> {
    Ok(crate::services::state_directory()?.join("system-proxy-backup.json"))
}
fn network(args: &[&str]) -> Result<String, String> {
    let out = Command::new("/usr/sbin/networksetup").args(args).env("LC_ALL", "C").output().map_err(|e| e.to_string())?;
    if !out.status.success() { return Err(String::from_utf8_lossy(&out.stderr).into_owned()); }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}
fn field(text: &str, name: &str) -> String {
    text.lines().find_map(|line| line.strip_prefix(name)).unwrap_or("").trim().to_owned()
}
fn restore_file(path: &PathBuf) -> Result<(), String> {
    if !path.exists() { return Ok(()); }
    let rows: Value = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    if !rows.is_array() { return Err("系统代理备份无效。".into()); }
    session::apply(&rows, true)?;
    fs::remove_file(path).map_err(|e| e.to_string())
}

fn startup_backup_row(current: Value, previous: &[Value]) -> Value {
    if current["url"].as_str() == Some(PAC) && current["pac"] == true
        && current["web"] == false && current["secureweb"] == false && current["discovery"] == false {
        if let Some(original) = previous.iter().find(|row| row["service"] == current["service"]) {
            return original.clone();
        }
    }
    current
}

fn system_proxy_matches(text: &str) -> bool {
    let value = |key: &str| text.lines().find_map(|line| {
        let (name, value) = line.trim().split_once(':')?;
        (name.trim() == key).then(|| value.trim())
    });
    value("ProxyAutoConfigEnable") == Some("1")
        && value("ProxyAutoConfigURLString") == Some(PAC)
        && value("HTTPEnable") != Some("1")
        && value("HTTPSEnable") != Some("1")
        && value("ProxyAutoDiscoveryEnable") != Some("1")
}

pub fn enable() -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    if QUITTING.load(Ordering::Acquire) || PAUSED.load(Ordering::Acquire) { return Ok(()); }
    let path = backup_path()?;
    if ACTIVE.load(Ordering::Acquire) {
        let output = Command::new("/usr/sbin/scutil").arg("--proxy").output().map_err(|e| e.to_string())?;
        if !output.status.success() { return Err("无法检查当前系统代理配置。".into()); }
        if system_proxy_matches(&String::from_utf8_lossy(&output.stdout)) { return Ok(()); }
        ACTIVE.store(false, Ordering::Release);
        return Err("系统代理已被其他软件或网络切换更改，Whistle 接管已失效。请点击「恢复 Whistle 代理」；使用 TUN 时还需检查其路由与 DNS。".into());
    }
    // Carry the original settings forward when an interrupted session still
    // owns the PAC. Restoring and re-enabling separately would prompt twice.
    let previous = if path.exists() {
        let value: Value = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let rows = value.as_array().ok_or("系统代理备份无效。")?;
        if rows.iter().any(|row| !row["service"].is_string() || !row["url"].is_string()
            || ["pac", "web", "secureweb", "discovery"].iter().any(|key| !row[*key].is_boolean())) {
            return Err("系统代理备份字段无效。".into());
        }
        rows.clone()
    } else { Vec::new() };
    let services = network(&["-listallnetworkservices"])?;
    let mut rows = Vec::new();
    for service in services.lines().skip(1).filter(|s| !s.starts_with('*') && !s.is_empty()) {
        let pac = network(&["-getautoproxyurl", service])?;
        let web = network(&["-getwebproxy", service])?;
        let secureweb = network(&["-getsecurewebproxy", service])?;
        let discovery = network(&["-getproxyautodiscovery", service])?;
        let url = field(&pac, "URL:");
        let url = if url == "(null)" { String::new() } else { url };
        let current = json!({"service":service,"url":url,"pac":field(&pac,"Enabled:")=="Yes","web":field(&web,"Enabled:")=="Yes","secureweb":field(&secureweb,"Enabled:")=="Yes","discovery":field(&discovery,"Auto Proxy Discovery:")=="On"});
        rows.push(startup_backup_row(current, &previous));
    }
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    use std::os::unix::fs::OpenOptionsExt;
    use std::io::Write;
    let temporary = path.with_extension(format!("{}.tmp", std::process::id()));
    let save = (|| -> Result<(), String> {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(&temporary).map_err(|e| e.to_string())?;
        file.write_all(serde_json::to_string_pretty(&rows).unwrap().as_bytes()).and_then(|_|file.sync_all()).map_err(|e| e.to_string())?;
        fs::rename(&temporary, &path).map_err(|e| e.to_string())
    })();
    if let Err(error) = save { let _ = fs::remove_file(&temporary); return Err(error); }
    if let Err(error) = session::apply(&json!(rows), false) {
        // The timeout dialog was dismissed. Retain recovery data, but do not
        // immediately create another authorization prompt through rollback.
        // A dead helper cannot perform rollback either. Keep the recovery
        // backup instead of spawning the same failing helper two more times.
        if session::timed_out(&error) || session::connection_lost(&error) { return Err(error); }
        if let Err(rollback) = restore_file(&path) { return Err(format!("{error}；恢复失败：{rollback}")); }
        return Err(error);
    }
    ACTIVE.store(true, Ordering::Release);
    Ok(())
}
pub fn restore() -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    restore_file(&backup_path()?)?;
    ACTIVE.store(false, Ordering::Release);
    Ok(())
}


pub fn pause() { PAUSED.store(true, Ordering::Release); }
pub fn resume() {
    RETRY.fetch_add(1, Ordering::AcqRel);
    PAUSED.store(false, Ordering::Release);
}
pub fn finish_shutdown() {
    QUITTING.store(true, Ordering::Release);
    session::close();
}

fn write_status(dir: &std::path::Path, value: Value) {
    if fs::create_dir_all(dir).is_err() { return; }
    let temporary = dir.join(format!("proxy-mode-status.{}.tmp", std::process::id()));
    if fs::write(&temporary, value.to_string()).is_ok() {
        let _ = fs::rename(temporary, dir.join("proxy-mode-status.json"));
    }
}

pub fn monitor(app: tauri::AppHandle) {
    use tauri::Manager;
    // Clear the previous session's error before opening the panel. A new
    // authorization prompt must not display an old cancellation toast.
    if let Ok(dir) = crate::services::state_directory() {
        write_status(&dir, serde_json::json!({"mode":null,"error":null,"pending":true,"message":"正在检查代理"}));
    }
    std::thread::spawn(move || {
        let mut previous_error = String::new();
        let mut failed_intent = None;
        while !QUITTING.load(Ordering::Acquire) {
            if PAUSED.load(Ordering::Acquire) {
                std::thread::sleep(std::time::Duration::from_millis(200));
                continue;
            }
            let result = (|| {
                let dir = crate::services::state_directory()?;
                let mode_file = dir.join("proxy-mode");
                let mode = fs::read_to_string(&mode_file).unwrap_or_else(|_| "system".into());
                let requested = mode.trim() == "system" && !crate::services::proxy_paused();
                let intent = (requested, fs::metadata(&mode_file).and_then(|m| m.modified()).ok(), RETRY.load(Ordering::Acquire));
                // An authorization cancellation belongs to the user selection,
                // never to a transient Whistle readiness check.
                if failed_intent == Some(intent) { return Ok(()); }
                let target = if requested {
                    match crate::services::status() {
                        crate::services::Status::Ready => true,
                        crate::services::Status::PanelUnavailable => return Ok(()),
                        crate::services::Status::Offline if crate::menu::is_busy(&app) => return Ok(()),
                        crate::services::Status::Offline => false,
                    }
                } else { false };
                let changes = if target { !ACTIVE.load(Ordering::Acquire) } else { backup_path()?.exists() };
                if changes {
                    write_status(&dir, serde_json::json!({"mode":null,"error":null,"pending":true,"message":"正在配置系统代理…"}));
                }
                let applied = if target { enable() } else { restore() };
                if applied.is_err() { failed_intent = Some(intent); } else { failed_intent = None; }
                let status = match &applied {
                    Ok(()) => serde_json::json!({"mode":if target {"system"} else {"browser"}, "error":null,"pending":false}),
                    Err(error) => serde_json::json!({"mode":null,"error":error,"pending":false}),
                };
                write_status(&dir, status);
                applied
            })();
            match result {
                Err(error) if error != previous_error => {
                    previous_error = error.clone();
                    let handle = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        if let Some(window) = handle.get_webview_window("panel") {
                            let message = serde_json::to_string(&error).unwrap_or_default();
                            let _ = window.eval(format!("import('./shared/toast/toast.mjs').then(m => m.showError({message}))"));
                        }
                    });
                }
                Ok(()) => previous_error.clear(),
                _ => {}
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checks_real_pac_and_external_proxy_changes() {
        let valid = format!("  ProxyAutoConfigEnable : 1\n  ProxyAutoConfigURLString : {PAC}\n  HTTPEnable : 0\n  HTTPSEnable : 0");
        assert!(system_proxy_matches(&valid));
        assert!(!system_proxy_matches(&valid.replace("Enable : 1", "Enable : 0")));
        assert!(!system_proxy_matches(&valid.replace(PAC, "http://other/pac")));
        assert!(!system_proxy_matches(&valid.replace("HTTPSEnable : 0", "HTTPSEnable : 1")));
        assert!(!system_proxy_matches(&format!("{valid}\n  ProxyAutoDiscoveryEnable : 1")));
        assert!(!system_proxy_matches(""));
    }
    #[test]
    fn restarting_keeps_original_backup_only_for_our_pac() {
        let original = json!({"service":"Wi-Fi","url":"http://vpn/pac","pac":true,"web":true,"secureweb":true,"discovery":false});
        let current = json!({"service":"Wi-Fi","url":PAC,"pac":true,"web":false,"secureweb":false,"discovery":false});
        assert_eq!(startup_backup_row(current.clone(), &[original.clone()]), original);
        for key in ["web", "secureweb", "discovery", "pac"] {
            let mut changed = current.clone();
            changed[key] = json!(key != "pac");
            assert_eq!(startup_backup_row(changed.clone(), &[original.clone()]), changed);
        }
        let later = json!({"service":"Wi-Fi","url":"http://new-vpn/pac","pac":true,"web":false,"secureweb":false,"discovery":false});
        assert_eq!(startup_backup_row(later.clone(), &[original]), later);
    }

}
