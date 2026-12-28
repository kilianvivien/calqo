//! The MCP server surface: tools and resources exposed to local coding agents.
//!
//! Every handler is a thin forward into the webview executor (see `bridge.rs`);
//! nothing here mutates editor state directly. Tool errors come back as
//! client-visible `CallToolResult::error` payloads carrying the structured
//! `{ code, message, recoverable, details }` shape agents can branch on.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use rmcp::handler::server::wrapper::Parameters;
use rmcp::model::{
    CallToolResult, ContentBlock, InitializeResult, ListResourcesResult, PaginatedRequestParams,
    ReadResourceRequestParams, ReadResourceResult, Resource, ResourceContents, ServerCapabilities,
};
use rmcp::service::{RequestContext, RoleServer};
use rmcp::{tool, tool_handler, tool_router, ErrorData, ServerHandler};
use serde_json::{json, Value};

use super::bridge::{BridgeCallError, ClientInfo, McpBridge};
use super::contracts::{ImageFit, McpOperationParam};

/// Plain reads answered from live app state.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// Preview renders an offscreen Konva stage; give it headroom.
const PREVIEW_TIMEOUT: Duration = Duration::from_secs(90);
/// Writes may block on the in-app approval dialog, so wait generously.
const WRITE_TIMEOUT: Duration = Duration::from_secs(180);
/// Keep this in sync with `MAX_AGENT_IMAGE_BYTES` in operationSchemas.ts.
const MAX_AGENT_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
/// Keep this in sync with `MAX_SVG_MARKUP_LENGTH` in src/lib/utils/svg.ts.
const MAX_AGENT_SVG_BYTES: u64 = 2 * 1024 * 1024;

const RESOURCES: &[(&str, &str, &str)] = &[
    (
        "calqo://app/status",
        "app-status",
        "Live Calqo state: active project, artboards, selection, revision, write access.",
    ),
    (
        "calqo://schema/operations",
        "operations-guide",
        "How to draw in Calqo: operation shapes, layer schemas, design rules.",
    ),
    (
        "calqo://project/active/summary",
        "active-project-summary",
        "Compact summary of the active project: artboards, layers, text, palette.",
    ),
    (
        "calqo://presets/artboards",
        "artboard-presets",
        "Available social artboard presets with pixel dimensions.",
    ),
];

#[derive(serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct ApplyOperationsParams {
    /// Target project id; defaults to the active project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Target artboard id; defaults to the active artboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artboard_id: Option<String>,
    /// The `revision` from calqo_get_status; stale values are rejected so the
    /// agent never overwrites the user's concurrent edits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_revision: Option<String>,
    /// Command operations (layers, groups, artboards, and content locales).
    /// Call calqo_get_guide only for advanced fields and design advice.
    #[schemars(with = "Vec<McpOperationParam>")]
    pub operations: Vec<Value>,
}

#[derive(serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectParams {
    /// Project name shown in the Calqo tab bar.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Artboard preset id (see calqo://presets/artboards); defaults to ig-square.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<String>,
    /// Initial content locale, e.g. "en" or "fr".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locale: Option<String>,
}

#[derive(serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct GetPreviewParams {
    /// Project id; defaults to the active project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Artboard id; defaults to the active artboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artboard_id: Option<String>,
}

#[derive(Default, serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct InsertImageParams {
    /// Preferred same-machine handoff: absolute path to a PNG, JPEG, or WebP
    /// already written by the agent. This avoids sending binary through the
    /// model context. Provide exactly one of filePath or dataUrl.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    /// Compatibility fallback: base64 PNG, JPEG, or WebP data URL. ASCII
    /// whitespace is tolerated. Provide exactly one of dataUrl or filePath.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_url: Option<String>,
    /// Asset/layer name; defaults to agent-image with the matching extension.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Target project id; defaults to the active project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Target artboard id; defaults to the active artboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artboard_id: Option<String>,
    /// Revision from calqo_get_status; stale values are rejected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_revision: Option<String>,
    /// Placement in artboard pixels. Omit geometry to fill the artboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub w: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<ImageFit>,
}

#[derive(Default, serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct InsertSvgParams {
    /// SVG markup, for example `<svg viewBox="0 0 24 24"><path d="…" fill="#FACC15"/></svg>`.
    /// Provide exactly one of svg or filePath.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub svg: Option<String>,
    /// Absolute path to a .svg file already written by the agent. In-app chats
    /// accept files from their working folder only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    /// Layer/asset name; defaults to "SVG".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Target project id; defaults to the active project.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    /// Target artboard id; defaults to the active artboard.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artboard_id: Option<String>,
    /// Revision from calqo_get_status; stale values are rejected.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_revision: Option<String>,
    /// Placement in artboard pixels. Omitted size keeps the SVG's aspect ratio,
    /// fitted inside the artboard; omitted position centres it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub x: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub y: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub w: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub h: Option<f64>,
    /// Optional tint applied to every fill and stroke, e.g. "#FFFFFF". The
    /// original artwork stays intact, so the user can remove it later.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Clone)]
pub struct CalqoMcpServer {
    bridge: Arc<McpBridge>,
}

fn client_of(ctx: &RequestContext<RoleServer>) -> Option<ClientInfo> {
    ctx.peer.peer_info().map(|info| ClientInfo {
        name: info.client_info.name.clone(),
        version: Some(info.client_info.version.clone()),
    })
}

fn timeout_error() -> Value {
    json!({
        "code": "APP_NOT_READY",
        "message": "Calqo did not answer in time. Make sure the Calqo window is open and any approval dialog has been answered.",
        "recoverable": true
    })
}

/// Bridge outcome → client-visible tool result.
fn to_tool_result(outcome: Result<Value, BridgeCallError>) -> Result<CallToolResult, ErrorData> {
    match outcome {
        Ok(value) => Ok(CallToolResult::success(vec![ContentBlock::text(
            value.to_string(),
        )])),
        Err(BridgeCallError::Tool(payload)) => Ok(CallToolResult::error(vec![ContentBlock::text(
            json!({ "error": payload }).to_string(),
        )])),
        Err(BridgeCallError::Timeout) => Ok(CallToolResult::error(vec![ContentBlock::text(
            json!({ "error": timeout_error() }).to_string(),
        )])),
        Err(BridgeCallError::Emit(message)) => Err(ErrorData::internal_error(
            format!("Calqo bridge failure: {message}"),
            None,
        )),
    }
}

fn to_args<T: serde::Serialize>(params: &T) -> Result<Value, ErrorData> {
    serde_json::to_value(params)
        .map_err(|err| ErrorData::internal_error(format!("argument encoding failed: {err}"), None))
}

fn validation_error(message: impl Into<String>) -> Value {
    json!({
        "code": "VALIDATION_FAILED",
        "message": message.into(),
        "recoverable": true
    })
}

fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// Resolve an agent-supplied absolute path. External clients may name any
/// file; in-app chats (non-empty `roots`) only files that, after resolving
/// symlinks, sit inside one of their allowed folders.
fn resolve_agent_file(file_path: &str, roots: &[PathBuf], kind: &str) -> Result<PathBuf, Value> {
    let path = Path::new(file_path);
    if !path.is_absolute() {
        return Err(validation_error(
            "filePath must be an absolute path on the machine running Calqo.",
        ));
    }
    if roots.is_empty() {
        return Ok(path.to_path_buf());
    }
    let resolved = fs::canonicalize(path).map_err(|error| {
        validation_error(format!("Could not read {kind} file {file_path:?}: {error}"))
    })?;
    let allowed = roots
        .iter()
        .filter_map(|root| fs::canonicalize(root).ok())
        .any(|root| resolved.starts_with(root));
    if allowed {
        return Ok(resolved);
    }
    let folders = roots
        .iter()
        .map(|root| root.display().to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Err(validation_error(format!(
        "This chat can import {kind} files only from {folders}. Copy the file into your working folder and retry, or use dataUrl."
    )))
}

/// Turn a same-machine file reference into the existing webview data URL
/// contract. Binary bytes travel only inside Calqo (Rust -> webview), never
/// through the agent's model context.
fn materialize_insert_image_params(
    mut params: InsertImageParams,
    roots: &[PathBuf],
) -> Result<InsertImageParams, Value> {
    let file_path = match (params.file_path.take(), params.data_url.as_ref()) {
        (Some(_), Some(_)) => {
            return Err(validation_error(
                "Provide exactly one image source: filePath (preferred) or dataUrl.",
            ));
        }
        (None, None) => {
            return Err(validation_error(
                "Missing image source. Provide filePath (preferred) or dataUrl.",
            ));
        }
        (None, Some(_)) => return Ok(params),
        (Some(file_path), None) => file_path,
    };

    let resolved = resolve_agent_file(&file_path, roots, "image")?;
    let path = resolved.as_path();
    let metadata = fs::metadata(path).map_err(|error| {
        validation_error(format!("Could not read image file {file_path:?}: {error}"))
    })?;
    if !metadata.is_file() {
        return Err(validation_error(format!(
            "filePath is not a regular file: {file_path:?}."
        )));
    }
    if metadata.len() > MAX_AGENT_IMAGE_BYTES {
        return Err(validation_error(format!(
            "Image is {} bytes; the cap is {MAX_AGENT_IMAGE_BYTES} bytes. Resize or recompress it and retry.",
            metadata.len()
        )));
    }
    let bytes = fs::read(path).map_err(|error| {
        validation_error(format!("Could not read image file {file_path:?}: {error}"))
    })?;
    if bytes.len() as u64 > MAX_AGENT_IMAGE_BYTES {
        return Err(validation_error(format!(
            "Image is {} bytes; the cap is {MAX_AGENT_IMAGE_BYTES} bytes. Resize or recompress it and retry.",
            bytes.len()
        )));
    }
    let mime = detect_image_mime(&bytes).ok_or_else(|| {
        validation_error(
            "filePath must contain a PNG, JPEG, or WebP image with a valid file signature.",
        )
    })?;
    if params.name.is_none() {
        params.name = Path::new(&file_path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned());
    }
    params.data_url = Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    ));
    Ok(params)
}

/// Read an agent's .svg file into `svg` so the webview never sees the path.
fn materialize_insert_svg_params(
    mut params: InsertSvgParams,
    roots: &[PathBuf],
) -> Result<InsertSvgParams, Value> {
    let file_path = match (params.file_path.take(), params.svg.as_ref()) {
        (Some(_), Some(_)) => {
            return Err(validation_error(
                "Provide exactly one SVG source: svg markup or filePath.",
            ));
        }
        (None, None) => {
            return Err(validation_error(
                "Missing SVG source. Pass the markup in svg, e.g. \"<svg viewBox='0 0 24 24'>…</svg>\".",
            ));
        }
        (None, Some(_)) => return Ok(params),
        (Some(file_path), None) => file_path,
    };
    let resolved = resolve_agent_file(&file_path, roots, "SVG")?;
    let metadata = fs::metadata(&resolved).map_err(|error| {
        validation_error(format!("Could not read SVG file {file_path:?}: {error}"))
    })?;
    if !metadata.is_file() || metadata.len() > MAX_AGENT_SVG_BYTES {
        return Err(validation_error(format!(
            "filePath must be a regular SVG file of at most {MAX_AGENT_SVG_BYTES} bytes."
        )));
    }
    let markup = fs::read_to_string(&resolved).map_err(|error| {
        validation_error(format!("Could not read SVG file {file_path:?} as UTF-8: {error}"))
    })?;
    if params.name.is_none() {
        params.name = Path::new(&file_path)
            .file_stem()
            .map(|name| name.to_string_lossy().into_owned());
    }
    params.svg = Some(markup);
    Ok(params)
}

/// Tool results that carry an edit summary plus the refreshed artboard PNG.
fn with_preview(key: &str, value: Value) -> CallToolResult {
    let edit = value.get(key).cloned().unwrap_or(Value::Null);
    let preview = value.get("preview").cloned().unwrap_or(Value::Null);
    let data = preview
        .get("data")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let mime = preview
        .get("mimeType")
        .and_then(Value::as_str)
        .unwrap_or("image/png");
    let result = json!({
        key: edit,
        "preview": {
            "artboardId": preview.get("artboardId"),
            "width": preview.get("width"),
            "height": preview.get("height"),
        },
        "previewError": value.get("previewError"),
    });
    let mut content = Vec::new();
    if !data.is_empty() {
        content.push(ContentBlock::image(data, mime));
    }
    content.push(ContentBlock::text(result.to_string()));
    CallToolResult::success(content)
}

fn error_result(payload: Value) -> CallToolResult {
    CallToolResult::error(vec![ContentBlock::text(
        json!({ "error": payload }).to_string(),
    )])
}

#[tool_router]
impl CalqoMcpServer {
    pub fn new(bridge: Arc<McpBridge>) -> Self {
        Self { bridge }
    }

    #[tool(
        name = "calqo_get_status",
        description = "Required first call. Returns live project/artboard state, the current revision, write access, and the exact next action so you can begin editing immediately."
    )]
    pub async fn get_status(
        &self,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        to_tool_result(
            self.bridge
                .call("get_status", Value::Null, client_of(&ctx), READ_TIMEOUT)
                .await,
        )
    }

    #[tool(
        name = "calqo_get_guide",
        description = "Get a compact workflow and communication guide. Optional for ordinary text-and-shape work because tool schemas are complete; read calqo://schema/operations only for advanced features or troubleshooting."
    )]
    pub async fn get_guide(
        &self,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        to_tool_result(
            self.bridge
                .call("get_guide", Value::Null, client_of(&ctx), READ_TIMEOUT)
                .await,
        )
    }

    #[tool(
        name = "calqo_request_control",
        description = "Ask the Calqo user to approve agent writes for this session. Optional: the first write triggers the same approval dialog."
    )]
    pub async fn request_control(
        &self,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        to_tool_result(
            self.bridge
                .call(
                    "request_control",
                    Value::Null,
                    client_of(&ctx),
                    WRITE_TIMEOUT,
                )
                .await,
        )
    }

    #[tool(
        name = "calqo_create_project",
        description = "Create a new Calqo project from a social preset and open it in the editor. Requires user approval like any write."
    )]
    pub async fn create_project(
        &self,
        Parameters(params): Parameters<CreateProjectParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let args = to_args(&params)?;
        to_tool_result(
            self.bridge
                .call("create_project", args, client_of(&ctx), WRITE_TIMEOUT)
                .await,
        )
    }

    #[tool(
        name = "calqo_apply_operations",
        description = "Same edits as calqo_apply_and_preview (see its examples), without the PNG: apply a substantial batch atomically as one undo step. Validation is included, so do not dry-run ordinary edits."
    )]
    pub async fn apply_operations(
        &self,
        Parameters(params): Parameters<ApplyOperationsParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let args = to_args(&params)?;
        to_tool_result(
            self.bridge
                .call("apply_operations", args, client_of(&ctx), WRITE_TIMEOUT)
                .await,
        )
    }

    #[tool(
        name = "calqo_apply_and_preview",
        description = r##"Preferred drawing path: apply one complete atomic edit batch (one undo step) and return its PNG in the same call. Start with the full composition, then make only meaningful refinements; one or two preview passes are normally enough. Key text by the project's active content locale from calqo_get_status. Gradient angles: 0 = left to right, 90 = top to bottom.
Copyable `operations` items:
- Background: {"type":"setArtboardBackground","background":{"type":"linear","angle":90,"stops":[{"offset":0,"color":"#0F172A"},{"offset":1,"color":"#1E3A8A"}]}}
- Text: {"type":"addLayer","layer":{"type":"text","id":"title","name":"Title","x":80,"y":120,"w":920,"h":200,"text":{"en":"Winter Sale"},"style":{"fontFamily":"Inter","fontSize":96,"fontWeight":800,"color":"#FFFFFF","align":"center"}}}
- Shape: {"type":"addLayer","layer":{"type":"shape","shape":"rect","id":"badge","name":"Badge","x":390,"y":820,"w":300,"h":96,"cornerRadius":48,"fill":{"type":"solid","color":"#F59E0B"}}}
- Chart (column, bar, line, pie, donut, progress, counter, countdown): {"type":"addLayer","layer":{"type":"chart","chart":"column","id":"sales","name":"Sales","x":90,"y":420,"w":900,"h":480,"data":{"columns":[{"id":"c1","name":{"en":"Sales"}}],"rows":[{"id":"r1","label":{"en":"2024"},"values":[38]},{"id":"r2","label":{"en":"2025"},"values":[61]}]},"colors":["#2563EB"],"style":{"fontFamily":"Inter","fontSize":36,"fontWeight":600,"color":"#FFFFFF","align":"center"}}}
- Edit: {"type":"updateLayer","layerId":"title","patch":{"y":160,"style":{"color":"#FDE68A"}}}
SVG artwork: call calqo_insert_svg with the markup. Photos or generated images: calqo_insert_image. An svg or image layer in addLayer can only reuse an assetId the project already has."##
    )]
    pub async fn apply_and_preview(
        &self,
        Parameters(params): Parameters<ApplyOperationsParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let args = to_args(&params)?;
        match self
            .bridge
            .call("apply_and_preview", args, client_of(&ctx), WRITE_TIMEOUT)
            .await
        {
            Ok(value) => Ok(with_preview("apply", value)),
            other => to_tool_result(other),
        }
    }

    #[tool(
        name = "calqo_insert_image",
        description = r##"Import a PNG/JPEG/WebP produced by your image-generation capability (Codex image generation, Imagen, Nano Banana…) or fetched from the web, place it as one editable image layer in a single undo step, and return a preview. Pass the absolute filePath of the saved image; in-app chats accept files from their working folder and from the agent's own generated-image folder (copy anything else into the working folder first). dataUrl is a fallback. Calqo never fetches URLs. Use image generation only when the user asks for it. Omit geometry to fill the artboard.
Example: {"filePath":"/absolute/path/forest.png","name":"Snowy forest","fit":"cover"}
Example (placed): {"filePath":"/absolute/path/mascot.png","x":340,"y":420,"w":400,"h":400,"fit":"contain"}"##
    )]
    pub async fn insert_image(
        &self,
        Parameters(params): Parameters<InsertImageParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let params = match materialize_insert_image_params(params, self.bridge.image_roots()) {
            Ok(params) => params,
            Err(payload) => return Ok(error_result(payload)),
        };
        let args = to_args(&params)?;
        match self
            .bridge
            .call("insert_image", args, client_of(&ctx), WRITE_TIMEOUT)
            .await
        {
            Ok(value) => Ok(with_preview("insert", value)),
            other => to_tool_result(other),
        }
    }

    #[tool(
        name = "calqo_insert_svg",
        description = r##"Add SVG artwork as ONE editable SVG layer (one undo step) and return a preview. Pass the markup directly in svg, or the absolute filePath of a .svg file. Scripts, external links and fonts are stripped; text inside the SVG stays artwork, so use text layers for copy. Omitted size keeps the aspect ratio fitted to the artboard; omitted position centres it. color optionally tints every fill and stroke.
Example: {"svg":"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><path d='M12 2l2.9 6.9L22 9.3l-5.5 4.8L18.2 21 12 17.3 5.8 21l1.7-6.9L2 9.3l7.1-.4z' fill='#FACC15'/></svg>","name":"Star","x":440,"y":400,"w":200,"h":200}"##
    )]
    pub async fn insert_svg(
        &self,
        Parameters(params): Parameters<InsertSvgParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        // Chats may hand over .svg files from their working folder only, the
        // first root; generated-image folders hold rasters.
        let roots = self.bridge.image_roots();
        let params = match materialize_insert_svg_params(params, &roots[..roots.len().min(1)]) {
            Ok(params) => params,
            Err(payload) => return Ok(error_result(payload)),
        };
        let args = to_args(&params)?;
        match self
            .bridge
            .call("insert_svg", args, client_of(&ctx), WRITE_TIMEOUT)
            .await
        {
            Ok(value) => Ok(with_preview("insert", value)),
            other => to_tool_result(other),
        }
    }

    #[tool(
        name = "calqo_validate_operations",
        description = "Dry-run a calqo_apply_operations batch: validates and simulates without changing anything. Returns validity, warnings, and structured errors."
    )]
    pub async fn validate_operations(
        &self,
        Parameters(params): Parameters<ApplyOperationsParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let args = to_args(&params)?;
        to_tool_result(
            self.bridge
                .call("validate_operations", args, client_of(&ctx), READ_TIMEOUT)
                .await,
        )
    }

    #[tool(
        name = "calqo_get_preview",
        description = "Render an artboard to a PNG preview (longest edge 1024px) so you can look at the current design and refine it."
    )]
    pub async fn get_preview(
        &self,
        Parameters(params): Parameters<GetPreviewParams>,
        ctx: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let args = to_args(&params)?;
        let outcome = self
            .bridge
            .call("get_preview", args, client_of(&ctx), PREVIEW_TIMEOUT)
            .await;
        match outcome {
            Ok(value) => {
                let data = value
                    .get("data")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let mime = value
                    .get("mimeType")
                    .and_then(Value::as_str)
                    .unwrap_or("image/png");
                let meta = json!({
                    "artboardId": value.get("artboardId"),
                    "width": value.get("width"),
                    "height": value.get("height"),
                });
                Ok(CallToolResult::success(vec![
                    ContentBlock::image(data, mime),
                    ContentBlock::text(meta.to_string()),
                ]))
            }
            other => to_tool_result(other),
        }
    }
}

#[tool_handler]
impl ServerHandler for CalqoMcpServer {
    fn get_info(&self) -> InitializeResult {
        let mut info = InitializeResult::new(
            ServerCapabilities::builder()
                .enable_tools()
                .enable_resources()
                .build(),
        );
        info.server_info.name = "calqo".into();
        info.server_info.title = Some("Calqo".into());
        info.server_info.version = env!("CARGO_PKG_VERSION").into();
        info.instructions = Some(
            "Draw editable social graphics in the live Calqo app. Call calqo_get_status once, \
             follow its next action, and begin editing immediately. For ordinary text-and-shape \
             work, do not read resources, inspect source code, or call the guide: tool schemas \
             are sufficient. Prefer calqo_apply_and_preview and build the complete first draft \
             in one substantial atomic batch. Validation is included; do not dry-run ordinary \
             edits. Inspect the PNG and make only meaningful corrections, normally no more than \
             one or two refinement calls, then finish when the user's brief is satisfied. \
             Use calqo_get_guide or calqo://schema/operations only for advanced features or \
             troubleshooting. \
             For SVG artwork, pass the markup to calqo_insert_svg; it becomes one editable SVG layer. \
             If the user asks for generated imagery, or wants an image found on the web, use your \
             own image/search capability, save the result locally, and pass its absolute filePath \
             to calqo_insert_image. Use dataUrl only when no local file is available. \
             Never erase existing work unless asked. Writes require one in-app approval per session. \
             While working, give brief plain-language updates about visible design changes. Keep \
             MCP calls, JSON, schemas, operation batches, ids, revisions, and validation mechanics \
             out of user-facing messages unless the user needs them to solve a problem. Do not \
             narrate every internal step. At completion, describe the visible result and confirm \
             that its text and design elements remain editable."
                .into(),
        );
        info
    }

    async fn list_resources(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListResourcesResult, ErrorData> {
        let resources = RESOURCES
            .iter()
            .map(|(uri, name, description)| {
                Resource::new(*uri, *name)
                    .with_description(*description)
                    .with_mime_type(if *uri == "calqo://schema/operations" {
                        "text/markdown"
                    } else {
                        "application/json"
                    })
            })
            .collect();
        Ok(ListResourcesResult::with_all_items(resources))
    }

    async fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<ReadResourceResult, ErrorData> {
        let uri = request.uri.as_str();
        let method = match uri {
            "calqo://app/status" => "get_status",
            "calqo://schema/operations" => "get_guide",
            "calqo://project/active/summary" => "get_project_summary",
            "calqo://presets/artboards" => "get_presets",
            _ => {
                return Err(ErrorData::resource_not_found(
                    format!("unknown resource: {uri}"),
                    None,
                ));
            }
        };
        let outcome = self
            .bridge
            .call(
                method,
                if method == "get_guide" {
                    json!({ "full": true })
                } else {
                    Value::Null
                },
                client_of(&context),
                READ_TIMEOUT,
            )
            .await;
        match outcome {
            Ok(value) => {
                // The guide is markdown wrapped as { guide }; unwrap it for readers.
                let text = if method == "get_guide" {
                    value
                        .get("guide")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                        .unwrap_or_else(|| value.to_string())
                } else {
                    value.to_string()
                };
                Ok(ReadResourceResult::new(vec![ResourceContents::text(
                    text, uri,
                )]))
            }
            Err(BridgeCallError::Tool(payload)) => Err(ErrorData::internal_error(
                format!("Calqo rejected the read: {payload}"),
                Some(payload),
            )),
            Err(BridgeCallError::Timeout) => Err(ErrorData::internal_error(
                "Calqo did not answer in time; is the app window open?",
                None,
            )),
            Err(BridgeCallError::Emit(message)) => Err(ErrorData::internal_error(
                format!("Calqo bridge failure: {message}"),
                None,
            )),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use std::path::PathBuf;

    use super::{
        materialize_insert_image_params, materialize_insert_svg_params, ApplyOperationsParams,
        CalqoMcpServer, InsertImageParams, InsertSvgParams,
    };
    use crate::mcp::contracts::McpOperationParam;

    #[test]
    fn operation_tool_schema_is_typed() {
        let schema = schemars::schema_for!(ApplyOperationsParams);
        let json = serde_json::to_string(&schema).expect("schema serializes");
        assert!(json.contains("addLayer"));
        assert!(json.contains("updateLayer"));
        assert!(json.contains("setArtboardBackground"));
        assert!(json.contains("layerId"));
        assert!(json.contains("fontSize"));
        assert!(json.contains("assetId"));
        assert!(!json.contains("\"items\":true"));
    }

    #[test]
    fn operation_tool_schema_covers_the_webview_contract() {
        let schema = schemars::schema_for!(ApplyOperationsParams);
        let json = serde_json::to_string(&schema).expect("schema serializes");
        for name in [
            "resizeArtboard",
            "setCarousel",
            "applyTheme",
            "applyMotionTheme",
            "setLayerPreset",
            "setCamera",
            "setLayerDistance",
            "backface",
            "setLayerMotionKeyframe",
            "setSceneTransition",
            "layerMask",
            "maskStrokes",
            "sourceId",
            "textEffects",
            "startAngle",
            "pathSegments",
            "\"move\"",
            "fillRule",
            "filters",
            "vibrance",
            "resizeHints",
            "keepAspect",
            "isolated",
            "soft-light",
            "luminosity",
        ] {
            assert!(json.contains(name), "missing {name}");
        }
        // Provider calls and saved image edits are never offered to agents.
        for name in ["rasterEdits", "apiKey", "prompt", "subject"] {
            assert!(!json.contains(name), "unexpected {name}");
        }
    }

    #[test]
    fn image_tool_schema_exposes_preferred_file_path_and_data_url_fallback() {
        let schema = schemars::schema_for!(InsertImageParams);
        let json = serde_json::to_string(&schema).expect("schema serializes");
        assert!(json.contains("filePath"));
        assert!(json.contains("dataUrl"));
        assert!(json.contains("baseRevision"));
        assert!(json.contains("fit"));
    }

    #[test]
    fn image_file_is_materialized_without_exposing_the_path_to_the_webview() {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "calqo-mcp-image-{}-{nonce}.png",
            std::process::id()
        ));
        fs::write(&path, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).expect("writes fixture");

        let params = materialize_insert_image_params(InsertImageParams {
            file_path: Some(path.to_string_lossy().into_owned()),
            ..InsertImageParams::default()
        }, &[])
        .expect("materializes image");

        fs::remove_file(&path).expect("removes fixture");
        assert!(params.file_path.is_none());
        assert_eq!(
            params.name.as_deref(),
            path.file_name().and_then(|name| name.to_str())
        );
        assert!(params
            .data_url
            .as_deref()
            .is_some_and(|url| url.starts_with("data:image/png;base64,")));
    }

    #[test]
    fn image_source_must_be_unambiguous() {
        let error = match materialize_insert_image_params(InsertImageParams {
            file_path: Some("/tmp/image.png".into()),
            data_url: Some("data:image/png;base64,AAAA".into()),
            ..InsertImageParams::default()
        }, &[]) {
            Ok(_) => panic!("accepted two image sources"),
            Err(error) => error,
        };
        assert_eq!(error["code"], "VALIDATION_FAILED");
    }

    fn scratch_dir(label: &str) -> PathBuf {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock after epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "calqo-mcp-{label}-{}-{nonce}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("creates scratch dir");
        dir
    }

    #[test]
    fn chat_image_paths_must_stay_inside_allowed_folders() {
        let allowed = scratch_dir("allowed");
        let outside = scratch_dir("outside");
        let png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
        fs::write(allowed.join("ok.png"), png).expect("writes fixture");
        fs::write(outside.join("secret.png"), png).expect("writes fixture");
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.join("secret.png"), allowed.join("link.png"))
            .expect("creates symlink");
        let roots = vec![allowed.clone()];
        let import = |path: PathBuf| {
            materialize_insert_image_params(
                InsertImageParams {
                    file_path: Some(path.to_string_lossy().into_owned()),
                    ..InsertImageParams::default()
                },
                &roots,
            )
        };

        assert!(import(allowed.join("ok.png")).is_ok());
        assert!(import(outside.join("secret.png")).is_err());
        assert!(import(allowed.join("..").join(outside.file_name().unwrap()).join("secret.png")).is_err());
        #[cfg(unix)]
        assert!(import(allowed.join("link.png")).is_err());

        fs::remove_dir_all(&allowed).ok();
        fs::remove_dir_all(&outside).ok();
    }

    #[test]
    fn svg_file_is_read_into_markup() {
        let dir = scratch_dir("svg");
        let path = dir.join("star.svg");
        fs::write(&path, "<svg viewBox='0 0 1 1'><rect width='1' height='1'/></svg>")
            .expect("writes fixture");
        let params = materialize_insert_svg_params(
            InsertSvgParams {
                file_path: Some(path.to_string_lossy().into_owned()),
                ..InsertSvgParams::default()
            },
            &[dir.clone()],
        )
        .expect("reads svg");
        fs::remove_dir_all(&dir).ok();
        assert!(params.file_path.is_none());
        assert_eq!(params.name.as_deref(), Some("star"));
        assert!(params.svg.is_some_and(|svg| svg.starts_with("<svg")));

        let missing = materialize_insert_svg_params(InsertSvgParams::default(), &[]);
        assert!(missing.is_err());
    }

    /// The copyable examples in tool descriptions must match the contract.
    /// `mcpToolExamples.test.ts` runs the same lines through the executor.
    #[test]
    fn description_examples_parse() {
        let tools = CalqoMcpServer::tool_router().list_all();
        let find = |name: &str| {
            tools
                .iter()
                .find(|tool| tool.name == name)
                .and_then(|tool| tool.description.clone())
                .expect("tool has a description")
        };
        let operations = find("calqo_apply_and_preview");
        let mut count = 0;
        for line in operations.lines().filter(|line| line.starts_with("- ")) {
            let (_, example) = line.split_once(": ").expect("labelled example");
            let parsed: Result<McpOperationParam, _> = serde_json::from_str(example);
            assert!(parsed.is_ok(), "example does not match the contract: {example}");
            count += 1;
        }
        assert!(count >= 4);
        for (tool, params) in [("calqo_insert_svg", "svg"), ("calqo_insert_image", "image")] {
            for line in find(tool).lines().filter(|line| line.starts_with("Example")) {
                let (_, example) = line.split_once(": ").expect("labelled example");
                let ok = if params == "svg" {
                    serde_json::from_str::<InsertSvgParams>(example).is_ok()
                } else {
                    serde_json::from_str::<InsertImageParams>(example).is_ok()
                };
                assert!(ok, "{tool} example does not parse: {example}");
            }
        }
    }
}
