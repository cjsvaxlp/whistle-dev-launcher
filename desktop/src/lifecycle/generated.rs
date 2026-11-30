//! Remove only reproducible runtime files after all managed writers have stopped.
use std::{fs, io, path::Path};

fn generated(name: &str, policy: &serde_json::Value) -> bool {
    policy["names"].as_array().is_some_and(|names| names.iter().any(|item| item.as_str() == Some(name)))
        || policy["patterns"].as_array().is_some_and(|patterns| patterns.iter().any(|item| {
            let Some((prefix, suffix)) = item.as_str().and_then(|pattern| pattern.split_once('*')) else { return false; };
            name.strip_prefix(prefix).and_then(|middle| middle.strip_suffix(suffix))
                .is_some_and(|middle| !middle.is_empty() && middle.bytes().all(|ch| ch.is_ascii_alphanumeric() || ch == b'-'))
        }))
}

pub(super) fn clear(directory: &Path) -> Result<(), String> {
    let policy: serde_json::Value = serde_json::from_str(include_str!("../../../whistle.cafe-projects/features/cleanup/generated.json"))
        .map_err(|error| error.to_string())?;
    match fs::symlink_metadata(directory) {
        Ok(info) if info.file_type().is_symlink() => return Err("应用数据目录是符号链接，已取消清理。".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
        _ => {}
    }
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    let mut errors = Vec::new();
    for entry in entries {
        let result = (|| -> io::Result<()> {
            let entry = entry?;
            if !generated(&entry.file_name().to_string_lossy(), &policy) { return Ok(()); }
            // Never follow a link into a workspace or another application's data.
            let kind = entry.file_type()?;
            if kind.is_symlink() { return Ok(()); }
            if kind.is_dir() { fs::remove_dir_all(entry.path()) } else { fs::remove_file(entry.path()) }
        })();
        if let Err(error) = result { errors.push(error.to_string()); }
    }
    if errors.is_empty() { Ok(()) } else { Err(errors.join("；")) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn removes_generated_files_and_preserves_preferences_and_recovery() {
        let root = std::env::temp_dir().join(format!("cafe-cleanup-{}", std::process::id()));
        fs::create_dir_all(root.join("logs/archive")).unwrap();
        fs::create_dir_all(root.join("cache")).unwrap();
        for name in ["state.json", "cafe.pac", "compat-demo.json", "workspace.123.tmp", "workspace",
            "workspaces.json", "preferences.json", "proxy-mode.json", "proxy-disabled", "system-proxy-backup.json"] {
            fs::write(root.join(name), "saved").unwrap();
        }
        clear(&root).unwrap();
        for name in ["logs", "cache", "state.json", "cafe.pac", "compat-demo.json", "workspace.123.tmp"] {
            assert!(!root.join(name).exists(), "{name}");
        }
        for name in ["workspace", "workspaces.json", "preferences.json", "proxy-mode.json", "proxy-disabled", "system-proxy-backup.json"] {
            assert_eq!(fs::read_to_string(root.join(name)).unwrap(), "saved");
        }
        clear(&root).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
}
