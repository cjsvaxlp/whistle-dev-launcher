fn main() {
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["select_project_folder", "exit_application"]),
    );
    tauri_build::try_build(attributes).expect("无法生成桌面命令权限");
}
