mod icon;

use std::{
    sync::atomic::{AtomicBool, Ordering},
    thread,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::TrayIconBuilder,
    App, AppHandle, Manager,
};

use crate::{
    services::{self, Status},
    window::show_window,
};

struct MenuState {
    status: MenuItem<tauri::Wry>,
    busy: AtomicBool,
}

fn update_connection_status(app: &AppHandle, busy: bool) {
    if let Some(window) = app.get_webview_window("connection") {
        #[cfg(target_os = "macos")]
        let _ = window.eval("document.getElementById('repair-help').hidden = false;");
        let _ = window.eval(format!(
            "(() => {{ const action = document.getElementById('start-proxy'); action.setAttribute('aria-disabled', '{busy}'); action.textContent = {busy} ? '正在检查…' : '启动 / 重试连接'; if ({busy}) import('./shared/toast/toast.mjs').then(m => m.showInfo('正在启动 Whistle…')); }})()"
        ));
    }
}

#[cfg(target_os = "macos")]
pub fn is_busy(app: &AppHandle) -> bool {
    app.state::<MenuState>().busy.load(Ordering::Acquire)
}

pub fn run_action(app: &AppHandle, action: &str) {
    if crate::lifecycle::is_exiting() { return; }
    let state = app.state::<MenuState>();
    if state.busy.swap(true, Ordering::AcqRel) {
        return;
    }
    if action == "repair" {
        let confirmed = rfd::MessageDialog::new()
            .set_title("重新加载工具插件？")
            .set_description("将停止当前 Whistle，再使用应用内插件启动。期间代理会暂时中断，当前 Whistle 的其他使用者也会受影响。不会删除已有规则。")
            .set_buttons(rfd::MessageButtons::OkCancelCustom("重启并加载".into(), "取消".into()))
            .show();
        if !matches!(confirmed, rfd::MessageDialogResult::Custom(label) if label == "重启并加载") {
            state.busy.store(false, Ordering::Release);
            return;
        }
    }
    let panel = matches!(action, "panel" | "start" | "repair");
    if matches!(action, "start" | "repair") {
        update_connection_status(app, true);
    }
    let task = action.to_owned();
    let _ = state.status.set_text(match action {
        "start" => "正在启动 Whistle…",
        "stop" => "正在停止 Whistle…",
        _ => "正在检查…",
    });
    let app = app.clone();

    thread::spawn(move || {
        let result = {
            let _operation = crate::lifecycle::operation_lock();
            if crate::lifecycle::is_exiting() {
                Err("正在退出应用".into())
            } else {
                match task.as_str() {
                    #[cfg(target_os = "macos")]
                    "repair" => services::repair_plugin().and_then(|_| services::resume_proxy()),
                    "start" => {
                        #[cfg(any(target_os = "macos", target_os = "windows"))]
                        crate::system_proxy::resume();
                        services::resume_proxy()
                    }
                    "stop" => {
                        #[cfg(any(target_os = "macos", target_os = "windows"))]
                        crate::system_proxy::pause();
                        services::stop_project_services().and_then(|_| {
                            #[cfg(any(target_os = "macos", target_os = "windows"))]
                            crate::system_proxy::restore()?;
                            services::stop()
                        })
                    }
                    "test" => services::open_test().map(|_| Status::Ready),
                    _ => Ok(services::status()),
                }
            }
        };
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let state = handle.state::<MenuState>();
            state.busy.store(false, Ordering::Release);
            if crate::lifecycle::is_exiting() { return; }
            let text = match result {
                Ok(status) if panel => {
                    if task == "start" && status == Status::Ready {
                        if let Some(window) = handle.get_webview_window("panel") {
                            let _ = window.reload();
                        }
                    }
                    let opened = if status == Status::Ready { show_window(&handle, &status) }
                        else { crate::window::show_error(&handle, status.description()) };
                    match opened {
                        Ok(()) => status.description().to_owned(),
                        Err(error) => {
                            let message = format!("打开面板失败：{error}");
                            let _ = crate::window::show_error(&handle, &message);
                            message
                        }
                    }
                }
                Ok(status) => {
                    if task == "stop" && status == Status::Offline {
                        if let Some(window) = handle.get_webview_window("panel") {
                            let _ = window.close();
                        }
                    }
                    status.description().to_owned()
                }
                Err(error) => {
                    let _ = crate::window::show_error(&handle, &error);
                    error
                }
            };
            if matches!(task.as_str(), "start" | "repair") {
                update_connection_status(&handle, false);
            }
            let _ = state.status.set_text(text);
        });
    });
}

pub fn setup(app: &App) -> tauri::Result<()> {
    let status = MenuItem::with_id(app, "status", "正在检查…", false, None::<&str>)?;
    let panel = MenuItem::with_id(app, "panel", "打开面板", true, None::<&str>)?;
    let start = MenuItem::with_id(app, "start", "开启代理 / 启动 Whistle", true, None::<&str>)?;
    let stop = MenuItem::with_id(app, "stop", "停止 Whistle", true, None::<&str>)?;
    let test = MenuItem::with_id(app, "test", "打开测试入口", true, None::<&str>)?;
    let refresh = MenuItem::with_id(app, "refresh", "刷新连接状态", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出桌面应用", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &status, &panel, &start, &stop, &test, &refresh, &separator, &quit,
        ],
    )?;
    app.manage(MenuState {
        status,
        busy: AtomicBool::new(false),
    });

    TrayIconBuilder::new()
        .icon(icon::tray_icon())
        .icon_as_template(cfg!(target_os = "macos"))
        .tooltip("Cybercafe 本地调试")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => crate::lifecycle::request_exit(app),
            action => run_action(app, action),
        })
        .build(app)?;
    Ok(())
}
