//! Request/response bridge between the embedded MCP server and the webview.
//!
//! The Rust side is a thin authenticated gateway: every tool or resource call
//! is forwarded to the React app as a `calqo-mcp-request` event and answered
//! by the frontend through the `mcp_bridge_respond` command. All validation,
//! permission prompts, and mutations happen in TypeScript so agent edits share
//! the exact command path (undo, autosave, selection) that user edits use.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// MCP client identity (from the protocol `initialize` handshake), forwarded
/// so the approval dialog and activity log can name the connected agent.
#[derive(Clone, serde::Serialize)]
pub struct ClientInfo {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(serde::Serialize, Clone)]
struct BridgeRequestPayload {
    #[serde(rename = "chatId", skip_serializing_if = "Option::is_none")]
    chat_id: Option<String>,
    id: String,
    method: &'static str,
    args: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    client: Option<ClientInfo>,
}

/// Webview answer to one bridge request.
#[derive(serde::Deserialize)]
pub struct BridgeResponse {
    pub ok: bool,
    #[serde(default)]
    pub result: Option<Value>,
    #[serde(default)]
    pub error: Option<Value>,
}

pub enum BridgeCallError {
    /// The event could not reach the webview.
    Emit(String),
    /// The webview did not answer in time (window closed, dialog unanswered…).
    Timeout,
    /// Structured `McpErrorPayload` produced by the frontend executor.
    Tool(Value),
}

#[derive(Clone)]
pub struct McpBridge {
    chat_id: Option<String>,
    /// Folders an in-app chat may import image files from: its working folder
    /// and the agent's own generated-image folder. Empty for external clients,
    /// which may pass any absolute path.
    image_roots: Arc<Vec<PathBuf>>,
    app: AppHandle,
    /// The window that answers: the one with the chat, or the front one when an
    /// external client first calls. An agent stays with the same tabs.
    window: Arc<Mutex<Option<String>>>,
    pending: Arc<Mutex<HashMap<String, oneshot::Sender<BridgeResponse>>>>,
    counter: Arc<AtomicU64>,
}

impl McpBridge {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            chat_id: None,
            window: Default::default(),
            image_roots: Default::default(),
            pending: Default::default(),
            counter: Default::default(),
        }
    }

    /// Each session of a client chooses its window once.
    pub fn for_session(&self) -> Self {
        let window = self.window.lock().expect("mcp bridge lock poisoned").clone();
        Self {
            window: Arc::new(Mutex::new(window)),
            ..self.clone()
        }
    }

    fn target(&self) -> String {
        let mut window = self.window.lock().expect("mcp bridge lock poisoned");
        match &*window {
            // A chat never answers from another window.
            Some(label)
                if self.chat_id.is_some() || self.app.get_webview_window(label).is_some() =>
            {
                label.clone()
            }
            _ => window
                .insert(crate::windows::front(&self.app))
                .clone(),
        }
    }

    pub fn scoped(&self, id: String, image_roots: Vec<PathBuf>, window: String) -> Self {
        Self {
            chat_id: Some(id),
            window: Arc::new(Mutex::new(Some(window))),
            image_roots: Arc::new(image_roots),
            ..self.clone()
        }
    }

    pub fn image_roots(&self) -> &[PathBuf] {
        &self.image_roots
    }

    /// Forward one MCP call to the webview and await its answer.
    pub async fn call(
        &self,
        method: &'static str,
        args: Value,
        client: Option<ClientInfo>,
        timeout: Duration,
    ) -> Result<Value, BridgeCallError> {
        let id = format!("mcp_{}", self.counter.fetch_add(1, Ordering::Relaxed));
        let (sender, receiver) = oneshot::channel();
        self.pending
            .lock()
            .expect("mcp bridge lock poisoned")
            .insert(id.clone(), sender);

        let payload = BridgeRequestPayload {
            chat_id: self.chat_id.clone(),
            id: id.clone(),
            method,
            args,
            client,
        };
        if let Err(err) = self.app.emit_to(self.target(), "calqo-mcp-request", payload) {
            self.forget(&id);
            return Err(BridgeCallError::Emit(err.to_string()));
        }

        match tokio::time::timeout(timeout, receiver).await {
            Ok(Ok(response)) if response.ok => Ok(response.result.unwrap_or(Value::Null)),
            Ok(Ok(response)) => Err(BridgeCallError::Tool(
                response.error.unwrap_or_else(|| Value::String("unknown error".into())),
            )),
            // Sender dropped without an answer (should not happen).
            Ok(Err(_)) => {
                self.forget(&id);
                Err(BridgeCallError::Timeout)
            }
            Err(_) => {
                self.forget(&id);
                Err(BridgeCallError::Timeout)
            }
        }
    }

    /// Resolve a pending request from the `mcp_bridge_respond` command.
    pub fn resolve(&self, id: &str, response: BridgeResponse) {
        let sender = self
            .pending
            .lock()
            .expect("mcp bridge lock poisoned")
            .remove(id);
        if let Some(sender) = sender {
            let _ = sender.send(response);
        }
    }

    fn forget(&self, id: &str) {
        self.pending
            .lock()
            .expect("mcp bridge lock poisoned")
            .remove(id);
    }
}
