use tauri::image::Image;

// AppKit supplies the menu-bar color for this transparent template.
#[cfg(target_os = "macos")]
pub fn tray_icon() -> Image<'static> {
    tauri::include_image!("icons/tray-template.png")
}

#[cfg(not(target_os = "macos"))]
pub fn tray_icon() -> Image<'static> {
    tauri::include_image!("icons/icon.png")
}
