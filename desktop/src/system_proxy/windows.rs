//! Windows current-user PAC ownership. No WinHTTP or machine-wide settings.
use std::{fs, process::Command, sync::{Mutex, atomic::{AtomicBool, Ordering}}, time::Duration};
use std::os::windows::process::CommandExt;
static LOCK: Mutex<()> = Mutex::new(());
static PAUSED: AtomicBool = AtomicBool::new(false);
static QUITTING: AtomicBool = AtomicBool::new(false);
static ACTIVE: AtomicBool = AtomicBool::new(false);
fn run(action: &str) -> Result<(), String> {
    let _lock = LOCK.lock().map_err(|e| e.to_string())?;
    if action != "restore" && (PAUSED.load(Ordering::Acquire) || QUITTING.load(Ordering::Acquire)) { return Ok(()); }
    let dir = crate::services::state_directory()?;
    let literal = |value: &str| format!("'{}'", value.replace('\'', "''"));
    let script = format!("& {{ {} }} -Action {} -StateDir {}", include_str!("windows.ps1"), literal(action), literal(&dir.to_string_lossy()));
    let result = Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(0x08000000).output().map_err(|e| e.to_string())?;
    if result.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&result.stderr).trim().to_owned()) }
}
pub fn restore() -> Result<(), String> { run("restore")?; ACTIVE.store(false, Ordering::Release); Ok(()) }
pub fn pause() { PAUSED.store(true, Ordering::Release); }
pub fn resume() { PAUSED.store(false, Ordering::Release); }
pub fn finish_shutdown() { QUITTING.store(true, Ordering::Release); }
pub fn monitor(_app: tauri::AppHandle) {
    std::thread::spawn(move || {
        let mut last_intent = None;
        let mut failed = false;
        while !QUITTING.load(Ordering::Acquire) {
            if !PAUSED.load(Ordering::Acquire) {
                if let Ok(dir) = crate::services::state_directory() {
                    let mode = fs::read_to_string(dir.join("proxy-mode")).unwrap_or_else(|_| "system".into());
                    let requested = mode.trim() == "system" && !crate::services::proxy_paused();
                    let intent = (requested, fs::metadata(dir.join("proxy-mode")).and_then(|m| m.modified()).ok());
                    if last_intent != Some(intent) { failed = false; }
                    last_intent = Some(intent);
                    if !failed {
                        let result = if requested {
                            match crate::services::status() {
                                crate::services::Status::Ready => run(if ACTIVE.load(Ordering::Acquire) { "check" } else { "apply" }).map(|_| true),
                                crate::services::Status::PanelUnavailable => { std::thread::sleep(Duration::from_secs(2)); continue; }
                                crate::services::Status::Offline => restore().map(|_| false),
                            }
                        } else { restore().map(|_| false) };
                        let status = match result {
                            Ok(ready) => {
                                ACTIVE.store(ready, Ordering::Release);
                                serde_json::json!({"mode":if ready {"system"} else {"browser"},"pending":false,"error":null})
                            }
                            Err(error) => { failed = true; ACTIVE.store(false, Ordering::Release); serde_json::json!({"mode":null,"pending":false,"error":error}) }
                        };
                        let _ = fs::create_dir_all(&dir);
                        let temporary = dir.join("proxy-mode-status.windows.tmp");
                        if fs::write(&temporary, status.to_string()).is_ok() { let _ = fs::rename(temporary, dir.join("proxy-mode-status.json")); }
                    }
                }
            }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
}
