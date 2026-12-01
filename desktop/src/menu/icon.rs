use tauri::image::Image;

// Windows keeps the application artwork; macOS supplies a transparent template
// so AppKit chooses the menu-bar color, including dark mode and selection.
#[cfg(not(target_os = "macos"))]
pub fn tray_icon() -> Image<'static> {
    tauri::include_image!("icons/icon.png")
}

#[cfg(target_os = "macos")]
pub fn tray_icon() -> Image<'static> {
    // Four window outlines retain the application's motif without its colored
    // background. Render at 2x for a crisp 18-point menu-bar symbol.
    const SIZE: u32 = 36;
    let mut rgba = vec![0; (SIZE * SIZE * 4) as usize];
    for (left, top) in [(3, 3), (20, 3), (3, 20), (20, 20)] {
        for y in 0..13 {
            for x in 0..13 {
                let corner = (x == 0 || x == 12) && (y == 0 || y == 12);
                let edge = x < 2 || x > 10 || y < 2 || y > 10 || y == 4;
                if edge && !corner {
                    let offset = (((top + y) * SIZE + left + x) * 4) as usize;
                    rgba[offset + 3] = 255;
                }
            }
        }
    }
    Image::new_owned(rgba, SIZE, SIZE)
}
