use tauri::{
    webview::{DownloadEvent, NewWindowResponse},
    AppHandle, Manager, Url, WebviewUrl, WebviewWindowBuilder,
};

use crate::services::{Status, PANEL_URL};
fn confirm_close(app: &AppHandle) {
    if crate::lifecycle::is_exiting() { return; }
    if let Some(window) = app.get_webview_window("panel") {
        let script = format!(
            "const fallback = () => window.__TAURI__.core.invoke('exit_application', {{ nativeConfirmation: true }}); if (document.querySelector('#confirm-action')) import('{PANEL_URL}features/window-controls/client.mjs').then(m => m.confirmExit()).catch(fallback); else fallback();"
        );
        if window.eval(format!("(() => {{ {script} }})()")).is_ok() { return; }
    }
    confirm_native_exit(app);
}

pub fn confirm_native_exit(app: &AppHandle) {
    if crate::lifecycle::is_exiting() { return; }
    let result = rfd::MessageDialog::new()
        .set_title("退出 Cybercafe？")
        .set_description("将停止所有托管项目服务和本工具启动的 Whistle，恢复代理配置后退出")
        .set_level(rfd::MessageLevel::Info)
        .set_buttons(rfd::MessageButtons::OkCancelCustom("退出".into(), "取消".into()))
        .show();
    if matches!(result, rfd::MessageDialogResult::Custom(label) if label == "退出") {
        crate::lifecycle::request_exit(app);
    }
}

fn is_local(url: &Url) -> bool {
    url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(8899)
}

fn is_rules_page(url: &Url) -> bool {
    // WebKit can report the iframe request before applying its fragment.
    is_local(url)
        && url.path() == "/whistle/"
        && url.query().is_none()
        && matches!(url.fragment(), None | Some("rules"))
}

const TERMINAL_PATH: &str = "/plugin.cafe-projects/terminal.html";

fn is_plugin_page(url: &Url) -> bool {
    // Whistle opens plugin tabs relative to its /whistle/ management page.
    is_local(url)
        && matches!(url.path(), "/plugin.cafe-projects/" | "/whistle/plugin.cafe-projects/")
}

fn terminal_project(url: &Url) -> Option<String> {
    if !is_local(url)
        || !matches!(url.path(), TERMINAL_PATH | "/whistle/plugin.cafe-projects/terminal.html")
    {
        return None;
    }
    let project = url
        .query_pairs()
        .find(|(key, _)| key == "project")
        .map(|(_, value)| value.into_owned())?;
    if project.is_empty()
        || !project
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
    {
        return None;
    }
    Some(project)
}

fn is_log_download(url: &Url) -> bool {
    is_local(url)
        && url.path().starts_with("/plugin.cafe-projects/api/logs/")
        && url
            .query_pairs()
            .any(|(key, value)| key == "download" && value == "1")
}

fn is_test_page(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str() == Some("cloudgametest2.migufun.com")
        && url.port() == Some(18443)
        && url.username().is_empty()
        && url.password().is_none()
        && url.path().starts_with("/cybercafe-")
}

fn is_proxy_help(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some("github.com")
        && url.username().is_empty() && url.password().is_none() && url.port().is_none()
        && url.path() == "/zero-peak/ZeroOmega"
}

fn open_test_page(url: &Url) {
    let url = url.as_str().to_owned();
    std::thread::spawn(move || {
        if let Err(error) = crate::services::open_browser_url(&url) {
            eprintln!("打开测试页面失败：{error}");
        }
    });
}

fn open_panel(app: &AppHandle) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("panel") {
        window.unminimize()?;
        window.show()?;
        #[cfg(target_os = "macos")]
        center_native_controls(&window);
        return window.set_focus();
    }

    let url = PANEL_URL.parse().expect("panel URL");
    let handle = app.clone();
    let builder = WebviewWindowBuilder::new(app, "panel", WebviewUrl::External(url));
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    #[cfg(target_os = "windows")]
    let builder = builder.decorations(false);
    let window = builder
        .title("Cybercafe 本地调试")
        .inner_size(1100.0, 740.0)
        .min_inner_size(560.0, 400.0)
        .initialization_script(format!(
            "if (location.origin === 'http://127.0.0.1:8899') {{ window.cafeDesktop = true; window.cafeDesktopTerminal = true; window.cafeDesktopPlatform = '{}'; if (window.top === window.self) {{ const ready = () => {{ document.documentElement.dataset.desktopPlatform = window.cafeDesktopPlatform; window.dispatchEvent(new Event('cafe-desktop-ready')); }}; if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, {{ once: true }}); else ready(); }} }}",
            if cfg!(target_os = "macos") { "macos" } else { "windows" },
        ))
        .on_navigation(|url| {
            if is_test_page(url) || is_proxy_help(url) {
                open_test_page(url);
                return false;
            }
            if terminal_project(url).is_some() {
                return true;
            }
            is_plugin_page(url)
                || is_rules_page(url)
                || is_log_download(url)
        })
        .on_new_window(|url, _| {
            if is_proxy_help(&url) { open_test_page(&url); }
            NewWindowResponse::Deny
        })
        .on_download(|_, event| match event {
            DownloadEvent::Requested { url, .. } => is_log_download(&url),
            _ => true,
        })
        .build()?;
    #[cfg(target_os = "macos")]
    center_native_controls(&window);
    window.on_window_event(move |event| {
        #[cfg(target_os = "macos")]
        if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Focused(_) | tauri::WindowEvent::ScaleFactorChanged { .. }) {
            if let Some(window) = handle.get_webview_window("panel") { center_native_controls(&window); }
        }
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            confirm_close(&handle);
        }
    });
    window.set_focus()
}

fn is_tauri_asset(url: &Url) -> bool {
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
}

fn is_start_proxy_action(url: &Url) -> bool {
    is_tauri_asset(url)
        && url.path() == "/start-proxy"
        && url.query().is_none()
        && url.fragment().is_none()
}

fn is_connection_page(url: &Url) -> bool {
    // Tauri simplifies App("index.html") to tauri://localhost on macOS,
    // whose custom-scheme URL has an empty path rather than "/".
    is_tauri_asset(url) && matches!(url.path(), "" | "/" | "/index.html")
}

fn is_repair_action(url: &Url) -> bool {
    is_tauri_asset(url) && url.path() == "/repair-whistle"
        && url.query().is_none() && url.fragment().is_none()
}

fn error_toast_script(message: &str) -> String {
    let message = serde_json::to_string(message).expect("JSON error");
    format!("(() => {{ const show = () => import('./shared/toast/toast.mjs').then(m => m.showError({message})); if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show, {{ once: true }}); else show(); }})()")
}

pub fn show_error(app: &AppHandle, message: &str) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("panel") {
        return window.eval(error_toast_script(message));
    }
    open_connection_window(app, Some(message))
}

fn open_connection_window(app: &AppHandle, error: Option<&str>) -> tauri::Result<()> {
    if let Some(window) = app.get_webview_window("connection") {
        window.unminimize()?;
        window.show()?;
        if let Some(error) = error { window.eval(error_toast_script(error))?; }
        return window.set_focus();
    }

    let handle = app.clone();
    let window = WebviewWindowBuilder::new(app, "connection", WebviewUrl::App("index.html".into()))
        .initialization_script(error.map(error_toast_script).unwrap_or_default())
        .title("Cybercafe 本地调试")
        .inner_size(560.0, 340.0)
        .min_inner_size(440.0, 300.0)
        .on_navigation(move |url| {
            #[cfg(target_os = "macos")]
            if is_repair_action(url) {
                let app = handle.clone();
                let _ = handle.run_on_main_thread(move || crate::menu::run_action(&app, "repair"));
                return false;
            }
            if is_start_proxy_action(url) {
                let app = handle.clone();
                let _ = handle.run_on_main_thread(move || crate::menu::run_action(&app, "start"));
                return false;
            }
            is_connection_page(url)
        })
        .build()?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            // Opening the ready panel closes this temporary window as well.
            if handle.get_webview_window("panel").is_none() && !crate::lifecycle::exit_ready() {
                api.prevent_close();
                confirm_native_exit(&handle);
            }
        }
    });
    window.set_focus()
}

pub fn show_window(app: &AppHandle, status: &Status) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    app.show()?;
    if *status == Status::Ready {
        open_panel(app)?;
        if let Some(window) = app.get_webview_window("connection") {
            window.close()?;
        }
        return Ok(());
    }
    open_connection_window(app, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_recovery_only_accepts_the_local_connection_action() {
        for (url, allowed) in [
            ("tauri://localhost/repair-whistle", true),
            ("http://tauri.localhost/repair-whistle", true),
            ("https://example.com/repair-whistle", false),
            ("http://127.0.0.1:8899/repair-whistle", false),
            ("tauri://localhost/repair-whistle?extra=1", false),
            ("tauri://localhost/repair-whistle#extra", false),
        ] {
            assert_eq!(is_repair_action(&url.parse().unwrap()), allowed, "{url}");
        }
    }

    #[test]
    fn plugin_tabs_accept_whistles_relative_entry_without_allowing_other_pages() {
        for (url, allowed) in [
            ("http://127.0.0.1:8899/plugin.cafe-projects/", true),
            ("http://127.0.0.1:8899/whistle/plugin.cafe-projects/", true),
            ("http://127.0.0.1:8899/whistle/plugin.other/", false),
            ("http://127.0.0.1:8899/whistle/plugin.cafe-projects/other.html", false),
            ("http://127.0.0.1:8898/whistle/plugin.cafe-projects/", false),
            ("https://example.com/whistle/plugin.cafe-projects/", false),
        ] {
            assert_eq!(is_plugin_page(&url.parse().unwrap()), allowed, "{url}");
        }
        assert_eq!(
            terminal_project(&"http://127.0.0.1:8899/whistle/plugin.cafe-projects/terminal.html?project=store".parse().unwrap()).as_deref(),
            Some("store")
        );
        assert!(terminal_project(&"http://127.0.0.1:8899/whistle/plugin.cafe-projects/terminal.html?project=../etc".parse().unwrap()).is_none());
    }

    #[test]
    fn connection_page_accepts_platform_home_urls_and_rejects_other_pages() {
        for (url, allowed) in [
            ("tauri://localhost", true),
            ("tauri://localhost/", true),
            ("tauri://localhost/index.html", true),
            ("http://tauri.localhost/", true),
            ("https://tauri.localhost/index.html", true),
            ("tauri://localhost/other.html", false),
            ("tauri://localhost/start-proxy?extra=1", false),
            ("tauri://other/index.html", false),
            ("http://localhost/index.html", false),
            ("https://example.com/", false),
            ("about:blank", false),
        ] {
            assert_eq!(is_connection_page(&url.parse().unwrap()), allowed, "{url}");
        }
    }

    #[test]
    fn start_proxy_action_only_accepts_the_local_connection_route() {
        assert!(is_start_proxy_action(
            &"tauri://localhost/start-proxy".parse().unwrap()
        ));
        assert!(is_start_proxy_action(
            &"http://tauri.localhost/start-proxy".parse().unwrap()
        ));
        assert!(!is_start_proxy_action(
            &"http://localhost/start-proxy".parse().unwrap()
        ));
        assert!(!is_start_proxy_action(
            &"tauri://localhost/start-proxy?extra=1".parse().unwrap()
        ));
    }

    #[test]
    fn direct_browser_navigation_is_limited_to_the_test_project_origin() {
        for (url, allowed) in [
            (
                "https://cloudgametest2.migufun.com:18443/cybercafe-power/#/amsportal",
                true,
            ),
            (
                "http://cloudgametest2.migufun.com:18443/cybercafe-power/",
                false,
            ),
            ("https://cloudgametest2.migufun.com/cybercafe-power/", false),
            ("https://cloudgametest2.migufun.com:18443/admin/", false),
            ("https://somewhere.example:18443/cybercafe-power/", false),
        ] {
            assert_eq!(is_test_page(&url.parse().unwrap()), allowed, "{url}");
        }
    }

    #[test]
    fn whistle_editor_allows_webkit_requests_with_or_without_fragment() {
        for url in [
            "http://127.0.0.1:8899/whistle/",
            "http://127.0.0.1:8899/whistle/#rules",
        ] {
            assert!(is_rules_page(&url.parse().unwrap()), "{url}");
        }
    }

    #[test]
    fn terminal_page_opens_only_for_valid_local_projects() {
        for (url, expected) in [
            (
                "http://127.0.0.1:8899/plugin.cafe-projects/terminal.html?project=store",
                Some("store"),
            ),
            (
                "http://127.0.0.1:8899/plugin.cafe-projects/terminal.html?project=web-client",
                Some("web-client"),
            ),
            (
                "http://127.0.0.1:8899/plugin.cafe-projects/terminal.html?project=../etc",
                None,
            ),
            (
                "http://127.0.0.1:8899/plugin.cafe-projects/terminal.html",
                None,
            ),
            (
                "http://127.0.0.1:8898/plugin.cafe-projects/terminal.html?project=store",
                None,
            ),
        ] {
            assert_eq!(
                terminal_project(&url.parse().unwrap()).as_deref(),
                expected,
                "{url}"
            );
        }
    }

    #[test]
    fn rules_and_log_navigation_stay_on_the_local_whistle_origin() {
        for url in [
            "https://127.0.0.1:8899/whistle/#rules",
            "http://localhost:8899/whistle/#rules",
            "http://127.0.0.1:8898/whistle/#rules",
            "http://127.0.0.1:8899/whistle/?other=1#rules",
        ] {
            assert!(!is_rules_page(&url.parse().unwrap()), "{url}");
        }
        let log = "http://127.0.0.1:8899/plugin.cafe-projects/api/logs/hub";
        assert!(is_log_download(
            &format!("{log}?download=1").parse().unwrap()
        ));
        assert!(!is_log_download(&log.parse().unwrap()));
    }
}

// Window events cover resize, focus and restoration; no web-to-native sizing IPC.
#[cfg(target_os = "macos")]
fn center_native_controls(window: &tauri::WebviewWindow) {
    let target = window.clone();
    let _ = window.run_on_main_thread(move || {
        extern "C" { fn cybercafe_center_window_controls(window: *mut std::ffi::c_void); }
        if let Ok(native) = target.ns_window() {
            unsafe { cybercafe_center_window_controls(native); }
        }
    });
}
