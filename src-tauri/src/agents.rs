//! One foreground ACP connection. The private listener shares only the webview
//! response registry with external MCP. Neither token is valid on the other port.
use crate::mcp::{server, McpShared};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{mpsc, Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};

fn paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(home) = dirs::home_dir() {
        for dir in [
            ".local/bin",
            ".npm-global/bin",
            ".bun/bin",
            ".volta/bin",
            ".cargo/bin",
        ] {
            paths.push(home.join(dir));
        }
        if let Ok(nodes) = home.join(".nvm/versions/node").read_dir() {
            paths.extend(nodes.flatten().map(|n| n.path().join("bin")));
        }
    }
    paths.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"].map(PathBuf::from));
    paths.extend(
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .filter(|p| p.is_absolute()),
    );
    paths
}

pub fn find(name: &str) -> Option<PathBuf> {
    paths().into_iter().map(|p| p.join(name)).find(|p| {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            p.is_file()
                && p.metadata()
                    .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
        }
        #[cfg(not(unix))]
        p.is_file()
    })
}

#[tauri::command]
pub fn agent_list() -> Value {
    json!({
        "vibe": find("vibe-acp").is_some(),
        "codex": find("codex").is_some() && find("codex-acp").is_some(),
        "agy": find("agy").is_some(),
        "claude": find("claude").is_some()
    })
}

struct Running {
    id: String,
    window: String,
    child: Child,
    input: mpsc::SyncSender<String>,
    listener: server::ServerHandle,
    cwd: PathBuf,
}

impl Drop for Running {
    fn drop(&mut self) {
        self.listener.shutdown();
        #[cfg(unix)]
        // SAFETY: this child leads a dedicated group and has not been reaped.
        unsafe {
            libc::kill(-(self.child.id() as i32), libc::SIGKILL);
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
        let _ = std::fs::remove_dir_all(&self.cwd);
    }
}

#[derive(Default)]
/// One agent for each window.
pub struct Host(Mutex<Vec<Running>>);

pub fn init(app: &AppHandle) {
    app.manage(Host::default());
}
pub fn shutdown(app: &AppHandle) {
    app.state::<Host>().0.lock().unwrap().clear();
}
pub fn release(app: &AppHandle, window: &str) {
    app.state::<Host>()
        .0
        .lock()
        .unwrap()
        .retain(|running| running.window != window);
}

const LIMIT: u64 = 32 * 1024 * 1024;
fn read_frames(reader: impl Read, mut send: impl FnMut(Value) -> bool) {
    let mut stream = BufReader::new(reader);
    loop {
        let mut line = Vec::new();
        if !matches!(stream.by_ref().take(LIMIT).read_until(b'\n', &mut line), Ok(n) if n > 0 && n < LIMIT as usize)
        {
            break;
        }
        let Ok(value) = serde_json::from_slice::<Value>(&line) else {
            break;
        };
        if !value.is_object() || !send(value) {
            break;
        }
    }
}

/// Where a chat agent may hand Calqo image files by path: its own working
/// folder, plus the folder where the agent's built-in image generator saves
/// (Codex image generation, Antigravity's Nano Banana artifacts). Calqo still
/// accepts only PNG, JPEG or WebP bytes up to the size cap from these folders.
fn image_roots(agent: &str, cwd: &std::path::Path) -> Vec<PathBuf> {
    let mut roots = vec![cwd.to_path_buf()];
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        match agent {
            "codex" => roots.push(home.join(".codex").join("generated_images")),
            "agy" => roots.push(home.join(".gemini").join("antigravity").join("brain")),
            _ => {}
        }
    }
    roots
}

#[tauri::command]
pub async fn agent_start(
    app: AppHandle,
    window: tauri::WebviewWindow,
    mcp: State<'_, McpShared>,
    host: State<'_, Host>,
    agent: String,
    id: String,
) -> Result<Value, String> {
    if !cfg!(target_os = "macos") {
        return Err("unsupported".into());
    }
    let binary = match agent.as_str() {
        "vibe" => "vibe-acp",
        "codex" => "codex-acp",
        "agy" => "agy",
        _ => return Err("unsupported".into()),
    };
    let mut cmd = Command::new(find(binary).ok_or("missing")?);
    cmd.env_clear().env(
        "PATH",
        std::env::join_paths(paths()).map_err(|e| e.to_string())?,
    );
    for key in ["HOME", "USER", "LANG", "TMPDIR", "LOGNAME", "SHELL"] {
        if let Some(val) = std::env::var_os(key) {
            cmd.env(key, val);
        }
    }
    if agent == "agy" {
        cmd.args(["acp", "--process-per-session"]);
    }
    if agent == "codex" {
        cmd.env("CODEX_PATH", find("codex").ok_or("missing")?);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let token = format!(
        "{:032x}{:032x}",
        rand::random::<u128>(),
        rand::random::<u128>()
    );
    let cwd = std::env::temp_dir().join(format!("calqo-{:032x}", rand::random::<u128>()));
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&cwd).map_err(|e| e.to_string())?;
    let label = window.label().to_owned();
    let bridge = Arc::new(mcp.bridge.scoped(
        id.clone(),
        image_roots(&agent, &cwd),
        label.clone(),
    ));
    let listener = match server::start_server(None, bridge, token.clone(), 0).await {
        Ok(listener) => listener,
        Err(e) => {
            let _ = std::fs::remove_dir(&cwd);
            return Err(e);
        }
    };
    let port = listener.port;
    let mut current = host.0.lock().unwrap();
    if current.iter().any(|running| running.window == label) {
        listener.shutdown();
        let _ = std::fs::remove_dir(&cwd);
        return Err("busy".into());
    }
    let mut child = cmd
        .current_dir(&cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| {
            listener.shutdown();
            let _ = std::fs::remove_dir(&cwd);
            e.to_string()
        })?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let (input, rx) = mpsc::sync_channel::<String>(16);
    current.push(Running {
        id: id.clone(),
        window: label.clone(),
        child,
        input,
        listener,
        cwd: cwd.clone(),
    });
    std::thread::spawn(move || {
        for line in rx {
            if writeln!(stdin, "{line}").is_err() {
                break;
            }
        }
    });
    std::thread::spawn(move || {
        read_frames(stdout, |message| {
            app.emit_to(
                label.as_str(),
                "agent-frame",
                json!({"id":id,"message":message}),
            )
            .is_ok()
        });
        stop(&app.state::<Host>(), &id);
        let _ = app.emit_to(
            label.as_str(),
            "agent-frame",
            json!({"id":id,"message":null}),
        );
    });
    Ok(json!({"cwd":cwd,"port":port,"token":token}))
}

#[tauri::command]
pub fn agent_send(host: State<'_, Host>, id: String, message: Value) -> Result<(), String> {
    let line = message.to_string();
    if line.len() >= LIMIT as usize || !message.is_object() {
        return Err("invalid frame".into());
    }
    let current = host.0.lock().unwrap();
    let running = current.iter().find(|p| p.id == id).ok_or("closed")?;
    running.input.try_send(line).map_err(|_| "closed".into())
}

fn stop(host: &Host, id: &str) {
    host.0.lock().unwrap().retain(|p| p.id != id);
}

#[tauri::command]
pub fn agent_stop(host: State<'_, Host>, id: String) {
    stop(&host, &id);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frames_are_ordered_and_fail_closed() {
        let mut out = vec![];
        read_frames(&b"{\"id\":1}\n{\"id\":2}\nbad\n{}\n"[..], |v| {
            out.push(v);
            true
        });
        assert_eq!(out, vec![json!({"id":1}), json!({"id":2})]);
    }
}
