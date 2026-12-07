fn main() {
    // Bundle the same shared UI assets locally; the connection page must work without Whistle.
    for asset in ["toast/toast.mjs", "toast/toast.css", "http/connection-state.mjs", "theme/theme.js", "icons/alert.svg", "icons/info.svg"] {
        let source = std::path::Path::new("../whistle.cafe-projects/shared").join(asset);
        let target = std::path::Path::new("ui/shared").join(asset);
        println!("cargo:rerun-if-changed={}", source.display());
        println!("cargo:rerun-if-changed={}", target.display());
        let content = std::fs::read(&source).expect("无法读取公共界面资源");
        if std::fs::read(&target).ok().as_ref() != Some(&content) {
            std::fs::create_dir_all(target.parent().expect("资源目录")).expect("无法创建界面资源目录");
            std::fs::write(&target, content).expect("无法打包公共界面资源");
        }
    }
    println!("cargo:rerun-if-changed=src/lifecycle/macos_quit.m");
    println!("cargo:rerun-if-changed=src/window/macos_controls.m");
    println!("cargo:rerun-if-env-changed=MACOSX_DEPLOYMENT_TARGET");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));
        let arch = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
            Ok("aarch64") => "arm64",
            Ok("x86_64") => "x86_64",
            _ => panic!("不支持的 macOS 架构"),
        };
        let target = std::env::var("MACOSX_DEPLOYMENT_TARGET").unwrap_or_else(|_| "11.0".into());
        let mut objects = Vec::new();
        for (source, name) in [("src/lifecycle/macos_quit.m", "macos_quit.o"), ("src/window/macos_controls.m", "macos_controls.o")] {
            let object = out.join(name);
            let status = std::process::Command::new("xcrun")
                .args(["--sdk", "macosx", "clang", "-arch", arch, "-fobjc-arc"])
                .arg(format!("-mmacosx-version-min={target}"))
                .args(["-c", source, "-o"]).arg(&object)
                .status().expect("无法运行 macOS 编译器");
            assert!(status.success(), "无法编译 macOS 原生模块：{source}");
            objects.push(object);
        }
        let status = std::process::Command::new("xcrun")
            .args(["libtool", "-static", "-o"]).arg(out.join("libcybercafe_quit.a"))
            .args(&objects).status().expect("无法运行 macOS libtool");
        assert!(status.success(), "无法链接 macOS 系统退出处理");
        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=cybercafe_quit");
        println!("cargo:rustc-link-lib=framework=AppKit");
    }
    let attributes = tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["select_project_folder", "exit_application"]),
    );
    tauri_build::try_build(attributes).expect("无法生成桌面命令权限");
}
