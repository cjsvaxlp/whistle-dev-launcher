//! Keep the native authorization session alive for this desktop process only.
use std::{io::{BufRead, BufReader, Write}, process::{Child, ChildStdin, Command, Stdio}, sync::{Arc, Mutex, mpsc}, thread, time::Duration};
use serde_json::{json, Value};

const AUTHORIZATION_TIMEOUT: Duration = Duration::from_secs(30);
const TIMEOUT_ERROR: &str = "系统授权等待已超过 30 秒，本次授权已结束。";
const CONNECTION_ERROR: &str = "原生授权会话已断开";

struct Session {
    child: Child,
    input: ChildStdin,
    responses: mpsc::Receiver<Result<Value, String>>,
    usable: bool,
    diagnostics: Arc<Mutex<String>>,
}
impl Session {
    fn start() -> Result<Self, String> {
        let executable = std::env::current_exe().map_err(|e| e.to_string())?
            .with_file_name("cybercafe-proxy-session");
        let mut child = Command::new(executable).stdin(Stdio::piped()).stdout(Stdio::piped())
            .stderr(Stdio::piped()).spawn().map_err(|e| format!("{CONNECTION_ERROR}：无法启动授权助手，请重新安装桌面端：{e}"))?;
        let diagnostics = Arc::new(Mutex::new(String::new()));
        if let Some(stderr) = child.stderr.take() {
            let messages = diagnostics.clone();
            thread::spawn(move || {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if let Ok(mut text) = messages.lock() {
                        text.push_str(&line.chars().take(2048).collect::<String>());
                        text.push('\n');
                        *text = text.chars().rev().take(2048).collect::<String>().chars().rev().collect();
                    }
                }
            });
        }
        let input = child.stdin.take().ok_or("无法打开授权会话输入")?;
        let output = BufReader::new(child.stdout.take().ok_or("无法打开授权会话输出")?);
        let (sender, responses) = mpsc::channel();
        thread::spawn(move || {
            for line in output.lines() {
                let response = line.map_err(|e| e.to_string()).and_then(|line|
                    serde_json::from_str(&line).map_err(|e| format!("授权响应无效：{e}")));
                let failed = response.is_err();
                if sender.send(response).is_err() || failed { break; }
            }
        });
        Ok(Self { child, input, responses, usable: true, diagnostics })
    }
    fn connection_error(&mut self, reason: &str) -> String {
        let status = self.child.try_wait().ok().flatten()
            .map(|status| format!("授权助手已退出：{status}"))
            .unwrap_or_else(|| if reason == CONNECTION_ERROR { "未收到授权响应".to_owned() } else { reason.to_owned() });
        let detail = self.diagnostics.lock().ok()
            .map(|text| text.trim().chars().take(400).collect::<String>()).unwrap_or_default();
        format!("{CONNECTION_ERROR}（{status}）{}。请检查安装包的 macOS 兼容性及签名，原代理恢复备份已保留。",
            if detail.is_empty() { String::new() } else { format!("：{detail}") })
    }
    fn request(&mut self, rows: &Value, restore: bool) -> Result<(), String> {
        if let Err(error) = writeln!(self.input, "{}", json!({"rows": rows, "restore": restore})).and_then(|_| self.input.flush()) {
            self.usable = false;
            return Err(self.connection_error(&format!("授权会话连接失败：{error}")));
        }
        // Allow time for password/Touch ID interaction, but never hold shutdown
        // forever if the native helper or SecurityAgent stops responding.
        let response = match receive_response(&self.responses, AUTHORIZATION_TIMEOUT) {
            Ok(response) => response,
            Err(error) => {
                self.usable = false;
                return Err(if timed_out(&error) { error } else { self.connection_error(&error) });
            }
        };
        if response["ok"] == true { Ok(()) }
        else { Err(response["error"].as_str().unwrap_or("无法更新系统代理，请确认网络设置授权后重试。").into()) }
    }
}
fn receive_response(responses: &mpsc::Receiver<Result<Value, String>>, timeout: Duration) -> Result<Value, String> {
    match responses.recv_timeout(timeout) {
        Ok(response) => response,
        Err(mpsc::RecvTimeoutError::Timeout) => Err(TIMEOUT_ERROR.into()),
        Err(_) => Err(CONNECTION_ERROR.into()),
    }
}

impl Drop for Session {
    fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); }
}
static SESSION: Mutex<Option<Session>> = Mutex::new(None);

pub fn timed_out(error: &str) -> bool { error == TIMEOUT_ERROR }
pub fn connection_lost(error: &str) -> bool { error.starts_with(CONNECTION_ERROR) }

fn retry_after_timeout(
    mut request: impl FnMut() -> Result<(), String>,
    mut confirm_retry: impl FnMut() -> bool,
) -> Result<(), String> {
    loop {
        let result = request();
        if !result.as_ref().err().is_some_and(|error| timed_out(error)) || !confirm_retry() { return result; }
    }
}

fn retry_broken_connection(mut request: impl FnMut() -> (Result<(), String>, bool)) -> Result<(), String> {
    let (result, broken) = request();
    if broken { request().0 } else { result }
}

pub fn apply(rows: &Value, restore: bool) -> Result<(), String> {
    let mut session = SESSION.lock().map_err(|e| e.to_string())?;
    retry_after_timeout(|| {
        if let Some(current) = session.as_mut() {
            if current.child.try_wait().map_err(|e| e.to_string())?.is_some() { *session = None; }
        }
        if session.is_none() { *session = Some(Session::start()?); }
        retry_broken_connection(|| {
            if session.is_none() {
                match Session::start() {
                    Ok(started) => *session = Some(started),
                    Err(error) => return (Err(error), false),
                }
            }
            let current = session.as_mut().unwrap();
            let result = current.request(rows, restore);
            let broken = !current.usable && !result.as_ref().err().is_some_and(|error| timed_out(error));
            if !current.usable { *session = None; }
            (result, broken)
        })
    }, || {
        let result = rfd::MessageDialog::new()
            .set_title("系统授权已超时")
            .set_description("30 秒内未完成系统授权，本次授权已结束。点击“重新授权”再次打开系统验证窗口，或取消后稍后重试。")
            .set_level(rfd::MessageLevel::Warning)
            .set_buttons(rfd::MessageButtons::OkCancelCustom("重新授权".into(), "取消".into()))
            .show();
        matches!(result, rfd::MessageDialogResult::Custom(label) if label == "重新授权")
    })
}

pub fn close() {
    if let Ok(mut session) = SESSION.lock() { *session = None; }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn helper_disconnect_is_distinct_from_timeout_or_authorization_rejection() {
        assert!(connection_lost(&format!("{CONNECTION_ERROR}：helper exited")));
        assert!(!connection_lost(TIMEOUT_ERROR));
        assert!(!connection_lost("用户取消授权"));
        assert!(!connection_lost("无法保存网络代理"));
    }
    #[test]
    fn broken_channel_reconnects_once_but_valid_error_responses_do_not_retry() {
        let mut attempts = 0;
        retry_broken_connection(|| {
            attempts += 1;
            if attempts == 1 { (Err("disconnected".into()), true) } else { (Ok(()), false) }
        }).unwrap();
        assert_eq!(attempts, 2);
        attempts = 0;
        assert!(retry_broken_connection(|| { attempts += 1; (Err("broken".into()), true) }).is_err());
        assert_eq!(attempts, 2);
        for error in ["cancelled", TIMEOUT_ERROR] {
            attempts = 0;
            assert!(retry_broken_connection(|| { attempts += 1; (Err(error.into()), false) }).is_err());
            assert_eq!(attempts, 1);
        }
    }
    #[test]
    fn unresponsive_or_disconnected_helper_does_not_wait_forever() {
        let (sender, receiver) = mpsc::channel();
        assert!(receive_response(&receiver, Duration::from_millis(1)).unwrap_err().contains("30 秒"));
        drop(sender);
        assert!(receive_response(&receiver, Duration::from_secs(1)).unwrap_err().contains("断开"));
    }
    #[test]
    fn authorization_cancellation_is_a_response_and_keeps_the_channel_reusable() {
        let (sender, receiver) = mpsc::channel();
        sender.send(Ok(json!({"ok":false,"error":"cancelled"}))).unwrap();
        sender.send(Ok(json!({"ok":true}))).unwrap();
        assert_eq!(receive_response(&receiver, Duration::from_secs(1)).unwrap()["ok"], false);
        assert_eq!(receive_response(&receiver, Duration::from_secs(1)).unwrap()["ok"], true);
    }
    #[test]
    fn timeout_retries_only_after_user_confirmation() {
        let mut attempts = 0;
        let mut prompts = 0;
        retry_after_timeout(|| {
            attempts += 1;
            if attempts == 1 { Err(TIMEOUT_ERROR.into()) } else { Ok(()) }
        }, || { prompts += 1; true }).unwrap();
        assert_eq!((attempts, prompts), (2, 1));
    }
    #[test]
    fn dismissing_timeout_or_other_errors_does_not_retry() {
        let mut attempts = 0;
        assert!(retry_after_timeout(|| {
            attempts += 1;
            Err(TIMEOUT_ERROR.into())
        }, || false).is_err());
        assert_eq!(attempts, 1);
        assert!(retry_after_timeout(|| Err("cancelled".into()),
            || panic!("only timeout should open the dialog")).is_err());
        assert_eq!(AUTHORIZATION_TIMEOUT, Duration::from_secs(30));
    }

}
