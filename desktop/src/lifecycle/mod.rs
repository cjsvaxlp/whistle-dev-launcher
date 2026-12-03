//! A single, serialized shutdown path for the panel, tray menu and OS quit.
use std::sync::{atomic::{AtomicBool, Ordering}, Mutex, MutexGuard};
use tauri::{AppHandle, Manager};
mod generated;

static EXITING: AtomicBool = AtomicBool::new(false);
static EXIT_READY: AtomicBool = AtomicBool::new(false);
static OPERATIONS: Mutex<()> = Mutex::new(());

#[cfg(target_os = "macos")]
static MAC_APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
pub fn install_system_quit(app: &AppHandle) -> Result<(), String> {
    extern "C" { fn cybercafe_install_quit_handler() -> bool; }
    MAC_APP.set(app.clone()).map_err(|_| "系统退出处理已初始化".to_string())?;
    // Setup runs on the AppKit main thread after Tao has installed its delegate.
    if unsafe { cybercafe_install_quit_handler() } { Ok(()) }
    else { Err("无法注册 macOS 系统退出处理".into()) }
}

#[cfg(target_os = "macos")]
#[no_mangle]
extern "C" fn cybercafe_exit_ready() -> bool { exit_ready() }

#[cfg(target_os = "macos")]
#[no_mangle]
extern "C" fn cybercafe_request_exit() {
    if let Some(app) = MAC_APP.get() { request_exit(app); }
}

pub fn is_exiting() -> bool { EXITING.load(Ordering::Acquire) }
pub fn exit_ready() -> bool { EXIT_READY.load(Ordering::Acquire) }
pub fn operation_lock() -> MutexGuard<'static, ()> {
    OPERATIONS.lock().unwrap_or_else(|error| error.into_inner())
}

fn clean_up(
    stop_projects: impl FnOnce() -> Result<(), String>,
    restore_proxy: impl FnOnce() -> Result<(), String>,
    stop_whistle: impl FnOnce() -> Result<(), String>,
    clear_generated: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let mut errors = Vec::new();
    if let Err(error) = stop_projects() { errors.push(format!("停止项目服务失败：{error}")); }
    // Restore connectivity even when stopping a project fails. Keep Whistle
    // alive on failure so the panel can show the reason and retry cleanup.
    if let Err(error) = restore_proxy() { errors.push(format!("恢复代理配置失败：{error}")); }
    if !errors.is_empty() { return Err(errors.join("；")); }
    stop_whistle().map_err(|error| format!("停止 Whistle 失败：{error}"))?;
    clear_generated().map_err(|error| format!("清理生成文件失败：{error}"))
}

fn stop_projects_for_exit() -> Result<(), String> {
    crate::services::stop_for_exit().or_else(|_| {
        // A child or log writer can finish just after the first stop deadline.
        // Repeat the idempotent cleanup before asking the user to retry.
        std::thread::sleep(std::time::Duration::from_millis(300));
        crate::services::stop_for_exit()
    })
}

pub fn request_exit(app: &AppHandle) {
    if EXITING.swap(true, Ordering::AcqRel) { return; }
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    crate::system_proxy::pause();
    let app = app.clone();
    std::thread::spawn(move || {
        let result = {
            let _operation = operation_lock();
            clean_up(
                stop_projects_for_exit,
                || {
                    #[cfg(any(target_os = "macos", target_os = "windows"))]
                    crate::system_proxy::restore()?;
                    Ok(())
                },
                crate::services::stop_owned,
                || generated::clear(&crate::services::state_directory()?),
            )
        };
        match result {
            Ok(()) => {
                #[cfg(any(target_os = "macos", target_os = "windows"))]
                crate::system_proxy::finish_shutdown();
                EXIT_READY.store(true, Ordering::Release);
                app.exit(0);
            }
            Err(error) => {
                let error = match crate::services::cancel_exit() {
                    Ok(()) => error,
                    Err(recovery) => format!("{error}；恢复项目操作失败：{recovery}"),
                };
                // Leave the monitor paused: it must not replace the restored
                // settings while the user handles a failed exit.
                EXITING.store(false, Ordering::Release);
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if let Some(window) = handle.get_webview_window("panel") {
                        let _ = window.show();
                        let _ = window.set_focus();
                        let message = serde_json::to_string(&error).unwrap_or_default();
                        let script = format!(
                            "(() => {{ const fallback = () => window.__TAURI__.core.invoke('exit_application', {{ nativeConfirmation: true }}); if (document.querySelector('#confirm-action')) import('{}features/window-controls/client.mjs').then(m => m.confirmExit({message})).catch(fallback); else fallback(); }})()",
                            crate::services::PANEL_URL,
                        );
                        if window.eval(script).is_err() { crate::window::confirm_native_exit(&handle); }
                    } else if let Some(window) = handle.get_webview_window("connection") {
                        let message = serde_json::to_string(&error).unwrap_or_default();
                        let _ = window.eval(format!("document.getElementById('connection-status').textContent = {message};"));
                    }
                    eprintln!("退出未完成：{error}");
                });
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn cleanup_restores_proxy_before_stopping_whistle() {
        let order = RefCell::new(Vec::new());
        clean_up(
            || { order.borrow_mut().push("projects"); Ok(()) },
            || { order.borrow_mut().push("proxy"); Ok(()) },
            || { order.borrow_mut().push("whistle"); Ok(()) },
            || { order.borrow_mut().push("files"); Ok(()) },
        ).unwrap();
        assert_eq!(order.into_inner(), vec!["projects", "proxy", "whistle", "files"]);
    }

    #[test]
    fn failure_restores_connectivity_but_keeps_whistle_for_retry() {
        let restored = RefCell::new(false);
        let error = clean_up(
            || Err("still running".into()),
            || { *restored.borrow_mut() = true; Ok(()) },
            || panic!("Whistle must remain available"),
            || panic!("must retain files for retry"),
        ).unwrap_err();
        assert!(*restored.borrow());
        assert!(error.contains("still running"));
    }

    #[test]
    fn failed_whistle_stop_keeps_logs_and_cleanup_failure_prevents_exit() {
        assert!(clean_up(|| Ok(()), || Ok(()), || Err("still running".into()),
            || panic!("must not delete active logs")).is_err());
        assert!(clean_up(|| Ok(()), || Ok(()), || Ok(()),
            || Err("file locked".into())).unwrap_err().contains("file locked"));
    }

    #[test]
    fn proxy_restore_failure_prevents_exit() {
        assert!(clean_up(|| Ok(()), || Err("cancelled".into()),
            || panic!("must not stop Whistle before restoring proxy"),
            || panic!("must retain files for retry")).is_err());
    }
}
