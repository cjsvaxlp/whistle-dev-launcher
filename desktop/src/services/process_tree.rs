//! Stop a verified owned Whistle and the children captured before it exits.
use std::{collections::{HashMap, HashSet}, process::Command, thread, time::{Duration, Instant}};
use std::sync::Mutex;
static PENDING: Mutex<Option<(u32, HashSet<u32>)>> = Mutex::new(None);

fn processes() -> Result<HashMap<u32, (u32, bool)>, String> {
    let output = Command::new("/bin/ps").args(["-axo", "pid=,ppid=,stat="])
        .output().map_err(|error| format!("无法检查 Whistle 子进程：{error}"))?;
    if !output.status.success() { return Err("无法检查 Whistle 子进程".into()); }
    let mut rows = HashMap::new();
    for line in String::from_utf8_lossy(&output.stdout).lines() {
        let mut fields = line.split_whitespace();
        if let (Some(pid), Some(parent), Some(state)) = (fields.next(), fields.next(), fields.next()) {
            if let (Ok(pid), Ok(parent)) = (pid.parse(), parent.parse()) {
                rows.insert(pid, (parent, !state.starts_with('Z')));
            }
        }
    }
    Ok(rows)
}

fn descendants(root: u32, rows: &HashMap<u32, (u32, bool)>) -> HashSet<u32> {
    let mut owned = HashSet::from([root]);
    loop {
        let before = owned.len();
        for (&pid, &(parent, _)) in rows {
            if pid > 1 && owned.contains(&parent) { owned.insert(pid); }
        }
        if owned.len() == before { return owned; }
    }
}

fn signal(pid: u32, kind: &str) -> Result<(), String> {
    let output = Command::new("/bin/kill").args([kind, &pid.to_string()])
        .output().map_err(|error| format!("停止 Whistle 进程 {pid} 失败：{error}"))?;
    if !output.status.success() && processes()?.get(&pid).is_some_and(|row| row.1) {
        return Err(format!("停止 Whistle 进程 {pid} 失败：{}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    Ok(())
}

pub(super) fn stop(root: u32) -> Result<(), String> {
    if root < 2 || root == std::process::id() { return Err("Whistle 进程无效，已取消停止".into()); }
    let mut pending = PENDING.lock().map_err(|error| error.to_string())?;
    let owned = match pending.as_ref() {
        Some((pid, tree)) if *pid == root => tree.clone(),
        Some(_) => return Err("上一次 Whistle 子进程清理尚未完成".into()),
        None => descendants(root, &processes()?),
    };
    *pending = Some((root, owned.clone()));
    // Stop the daemon first so page polling cannot cause it to respawn a plugin.
    signal(root, "-TERM")?;
    for &pid in &owned { if pid != root { signal(pid, "-TERM")?; } }
    let started = Instant::now();
    let mut forced = false;
    loop {
        let rows = processes()?;
        let live: Vec<_> = owned.iter().copied().filter(|pid| rows.get(pid).is_some_and(|row| row.1)).collect();
        if live.is_empty() { *pending = None; return Ok(()); }
        if !forced && started.elapsed() >= Duration::from_secs(2) {
            for pid in live { signal(pid, "-KILL")?; }
            forced = true;
        }
        if started.elapsed() >= Duration::from_secs(5) { return Err("Whistle 子进程尚未完全退出，请重试".into()); }
        thread::sleep(Duration::from_millis(100));
    }
}

pub(super) fn finish_pending() -> Result<(), String> {
    let root = PENDING.lock().map_err(|error| error.to_string())?.as_ref().map(|entry| entry.0);
    if let Some(root) = root { stop(root)?; }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ownership_contains_nested_children_but_not_siblings_or_external_processes() {
        let rows = HashMap::from([(10, (1, true)), (20, (10, true)), (30, (20, true)), (40, (1, true))]);
        assert_eq!(descendants(10, &rows), HashSet::from([10, 20, 30]));
    }
    #[test]
    fn stops_real_descendants_after_their_parent_exits() {
        use std::process::Stdio;
        let mut child = Command::new("/bin/sh").args(["-c", "sleep 60 & wait"])
            .stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
        thread::sleep(Duration::from_millis(150));
        let tree = descendants(child.id(), &processes().unwrap());
        assert!(tree.len() >= 2);
        let result = stop(child.id());
        let _ = child.kill();
        let _ = child.wait();
        result.unwrap();
        assert!(tree.iter().all(|pid| !processes().unwrap().get(pid).is_some_and(|row| row.1)));
    }
}
