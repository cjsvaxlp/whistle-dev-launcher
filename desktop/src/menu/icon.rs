use tauri::image::Image;

// Use the same artwork as the Dock/application icon. The tray backend scales
// the image to the system menu-bar size while retaining its transparent margin.
pub fn tray_icon() -> Image<'static> {
    tauri::include_image!("icons/icon.png")
}
