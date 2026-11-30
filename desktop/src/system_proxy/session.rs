//! Keep the native authorization session alive for this desktop process only.
use std::{io::{BufRead, BufReader, Write}, process::{Child, ChildStdin, ChildStdout, Command, Stdio}, sync::Mutex};
use serde_json::{json, Value};

struct Session {
    child: Child,
    input: ChildStdin,
    output: BufReader<ChildStdout>,
}
impl Session {
    fn start() -> Result<Self, String> {
        let executable = std::env::current_exe().map_err(|e| e.to_string())?
            .with_file_name("cybercafe-proxy-session");
        let mut child = Command::new(executable).stdin(Stdio::piped()).stdout(Stdio::piped())
            .stderr(Stdio::inherit()).spawn().map_err(|e| format!("无法启动原生代理授权会话，请重新安装桌面端：{e}"))?;
        let input = child.stdin.take().ok_or("无法打开授权会话输入")?;
        let output = BufReader::new(child.stdout.take().ok_or("无法打开授权会话输出")?);
        Ok(Self { child, input, output })
    }
    fn request(&mut self, rows: &Value, restore: bool) -> Result<(), String> {
        writeln!(self.input, "{}", json!({"rows": rows, "restore": restore})).and_then(|_| self.input.flush())
            .map_err(|e| format!("授权会话连接失败：{e}"))?;
        let mut line = String::new();
        if self.output.read_line(&mut line).map_err(|e| e.to_string())? == 0 {
            return Err("原生授权会话已退出，请重试。".into());
        }
        let response: Value = serde_json::from_str(&line).map_err(|e| format!("授权响应无效：{e}"))?;
        if response["ok"] == true { Ok(()) }
        else { Err(response["error"].as_str().unwrap_or("无法更新系统代理，请确认网络设置授权后重试。").into()) }
    }
}
impl Drop for Session {
    fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); }
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

pub fn apply(rows: &Value, restore: bool) -> Result<(), String> {
    let mut session = SESSION.lock().map_err(|e| e.to_string())?;
    if let Some(current) = session.as_mut() {
        if current.child.try_wait().map_err(|e| e.to_string())?.is_some() { *session = None; }
    }
    if session.is_none() { *session = Some(Session::start()?); }
    // Do not automatically retry an authorization cancellation or a failed write.
    session.as_mut().unwrap().request(rows, restore)
}
pub fn close() {
    if let Ok(mut session) = SESSION.lock() { *session = None; }
}
