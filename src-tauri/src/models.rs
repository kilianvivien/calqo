//! Optional open-source model packs (roadmap-1.0 §4.3, §4.5).
//!
//! Downloads pinned, permissively licensed weights into the app data
//! directory and verifies every size and sha256 before a pack counts as
//! installed. Mirrors the browser installer (`packInstaller.ts`):
//!
//!   <app data>/models/<pack>/<revision>/<artifact path>   staged files
//!   <app data>/models/<pack>/installed.json                marker, written last
//!
//! Packs are data only: the manifest refuses executable/library extensions and
//! nothing downloaded is ever loaded as code. Paths always resolve through the
//! app-data API, never relative to the (possibly translocated) bundle.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{ipc::Channel, AppHandle, Manager};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

const MARKER: &str = "installed.json";
const PERMISSIVE_LICENSES: &[&str] = &["Apache-2.0", "MIT", "BSD-2-Clause", "BSD-3-Clause"];
const EXECUTABLE_EXTENSIONS: &[&str] = &[
    "dylib", "so", "dll", "exe", "sh", "command", "app", "js", "mjs", "wasm", "py", "node",
];
const USER_AGENT: &str = concat!("Calqo/", env!("CARGO_PKG_VERSION"), " model-pack");

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Upstream {
    pub model: String,
    pub repository: String,
    pub revision: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct License {
    pub spdx: String,
    pub url: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Runtime {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Artifact {
    pub path: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format_version: u32,
    pub id: String,
    pub name: String,
    pub capability: String,
    pub upstream: Upstream,
    pub license: License,
    pub runtime: Runtime,
    pub minimum_free_bytes: u64,
    pub artifacts: Vec<Artifact>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledMarker {
    pub pack_id: String,
    pub revision: String,
    pub installed_at: String,
    pub artifacts: Vec<MarkerArtifact>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct MarkerArtifact {
    pub path: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub received_bytes: u64,
    pub total_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artifact: Option<String>,
    pub phase: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PackError {
    pub code: &'static str,
    pub message: String,
}

impl PackError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

fn is_hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn is_safe_path(path: &str) -> bool {
    !path.is_empty()
        && path.len() <= 200
        && !path.starts_with('/')
        && !path.contains('\\')
        && path.split('/').all(|segment| {
            !segment.is_empty()
                && segment != "."
                && segment != ".."
                && segment
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_' || b == b'-')
        })
}

fn is_executable(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    EXECUTABLE_EXTENSIONS
        .iter()
        .any(|ext| lower.ends_with(&format!(".{ext}")))
}

fn is_pack_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    (2..=64).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && !bytes[0].is_ascii_uppercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_digit() || b.is_ascii_lowercase() || *b == b'-')
}

/// Same rules as `modelPackManifestSchema` on the web side. The Rust side
/// re-checks because it is the one that writes to disk.
pub fn validate_manifest(manifest: &Manifest) -> Result<(), PackError> {
    let invalid = |message: &str| Err(PackError::new("invalid_manifest", message));
    if manifest.format_version != 1 {
        return invalid("unsupported manifest format");
    }
    if !matches!(
        manifest.capability.as_str(),
        "cutout" | "inpaint" | "upscale"
    ) {
        return invalid("unsupported local capability");
    }
    if !is_pack_id(&manifest.id) {
        return invalid("invalid pack id");
    }
    if !PERMISSIVE_LICENSES.contains(&manifest.license.spdx.as_str()) {
        return invalid("licence is not on the permissive allowlist");
    }
    if !is_hex(&manifest.upstream.revision, 40) {
        return invalid("revision must be a full commit hash");
    }
    if manifest.artifacts.is_empty() || manifest.artifacts.len() > 64 {
        return invalid("a pack needs between 1 and 64 artifacts");
    }
    let mut seen = std::collections::HashSet::new();
    for artifact in &manifest.artifacts {
        if !is_safe_path(&artifact.path) || is_executable(&artifact.path) {
            return invalid("unsafe artifact path");
        }
        if !seen.insert(artifact.path.as_str()) {
            return invalid("duplicate artifact path");
        }
        if !artifact.url.starts_with("https://")
            || !artifact.url.contains(&manifest.upstream.revision)
        {
            return invalid("artifact URL must be https and pinned to the revision");
        }
        if artifact.size == 0 || !is_hex(&artifact.sha256, 64) {
            return invalid("artifact needs a size and a sha256");
        }
    }
    Ok(())
}

fn cancel_flags() -> &'static Mutex<HashMap<String, CancellationToken>> {
    static FLAGS: OnceLock<Mutex<HashMap<String, CancellationToken>>> = OnceLock::new();
    FLAGS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn models_dir(app: &AppHandle) -> Result<PathBuf, PackError> {
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("models"))
        .map_err(|err| PackError::new("unsupported", format!("no app data directory: {err}")))
}

fn read_marker(pack_dir: &Path) -> Option<InstalledMarker> {
    let text = std::fs::read_to_string(pack_dir.join(MARKER)).ok()?;
    serde_json::from_str(&text).ok()
}

/// Write the marker through a temp file and rename, so it is never half-written.
fn write_marker(pack_dir: &Path, marker: &InstalledMarker) -> Result<(), PackError> {
    let io = |err: std::io::Error| PackError::new("download_failed", err.to_string());
    let tmp = pack_dir.join(format!("{MARKER}.tmp"));
    let json = serde_json::to_vec(marker)
        .map_err(|err| PackError::new("download_failed", err.to_string()))?;
    std::fs::write(&tmp, json).map_err(io)?;
    std::fs::rename(&tmp, pack_dir.join(MARKER)).map_err(io)
}

fn remove_path(path: &Path) {
    if path.is_dir() {
        let _ = std::fs::remove_dir_all(path);
    } else if path.exists() {
        let _ = std::fs::remove_file(path);
    }
}

#[cfg(unix)]
fn free_bytes_at(path: &Path) -> Option<u64> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let mut probe = path.to_path_buf();
    while !probe.exists() {
        probe = probe.parent()?.to_path_buf();
    }
    let c_path = CString::new(probe.as_os_str().as_bytes()).ok()?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: `c_path` is a valid NUL-terminated path and `stat` is a valid
    // out-pointer for the duration of the call.
    if unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) } != 0 {
        return None;
    }
    #[allow(clippy::unnecessary_cast)]
    Some(stat.f_bavail as u64 * stat.f_frsize as u64)
}

#[cfg(not(unix))]
fn free_bytes_at(_path: &Path) -> Option<u64> {
    None
}

fn http_client() -> Result<reqwest::Client, PackError> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        // A stalled connection fails instead of hanging the install forever.
        .connect_timeout(Duration::from_secs(30))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|err| PackError::new("download_failed", err.to_string()))
}

// Only serve the artifact pinned at build time. The webview never supplies a path.
#[tauri::command]
pub fn model_pack_read(app: AppHandle, pack_id: String) -> Result<tauri::ipc::Response, PackError> {
    let manifest: Manifest = serde_json::from_str(match pack_id.as_str() {
        "migan" => include_str!("../resources/models/migan-manifest.json"),
        "u2netp" => include_str!("../resources/models/u2netp-manifest.json"),
        _ => return Err(PackError::new("unsupported", "Unknown pack")),
    })
    .map_err(|_| PackError::new("invalid_manifest", "Invalid model manifest"))?;
    if pack_id != manifest.id {
        return Err(PackError::new("unsupported", "Unknown pack"));
    }
    let dir = models_dir(&app)?.join(pack_id);
    let revision = manifest.upstream.revision;
    if !read_marker(&dir).is_some_and(|m| m.revision == revision) {
        return Err(PackError::new("unsupported", "Pack is not installed"));
    }
    let io = |err: std::io::Error| PackError::new("integrity", err.to_string());
    let artifact = &manifest.artifacts[0];
    let path = dir.join(revision).join(&artifact.path);
    if std::fs::metadata(&path).map_err(io)?.len() != artifact.size {
        return Err(PackError::new("integrity", "Unexpected model size"));
    }
    let bytes = std::fs::read(path).map_err(io)?;
    if format!("{:x}", Sha256::digest(&bytes)) != artifact.sha256 {
        return Err(PackError::new("integrity", "Unexpected model digest"));
    }
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn model_pack_status(app: AppHandle, manifest: Manifest) -> Result<&'static str, PackError> {
    validate_manifest(&manifest)?;
    let pack_dir = models_dir(&app)?.join(&manifest.id);
    Ok(match read_marker(&pack_dir) {
        Some(marker) if marker.revision == manifest.upstream.revision => "installed",
        _ => "not_installed",
    })
}

#[tauri::command]
pub fn model_pack_free_bytes(app: AppHandle) -> Option<u64> {
    models_dir(&app).ok().and_then(|dir| free_bytes_at(&dir))
}

#[tauri::command]
pub fn model_pack_cancel(pack_id: String) {
    if let Some(token) = cancel_flags()
        .lock()
        .ok()
        .and_then(|map| map.get(&pack_id).cloned())
    {
        token.cancel();
    }
}

#[tauri::command]
pub fn model_pack_remove(app: AppHandle, pack_id: String) -> Result<(), PackError> {
    if !is_pack_id(&pack_id) {
        return Err(PackError::new("invalid_manifest", "invalid pack id"));
    }
    remove_path(&models_dir(&app)?.join(pack_id));
    Ok(())
}

#[tauri::command]
pub async fn model_pack_install(
    app: AppHandle,
    manifest: Manifest,
    license_accepted: bool,
    on_progress: Channel<Progress>,
) -> Result<(), PackError> {
    validate_manifest(&manifest)?;
    if !license_accepted {
        return Err(PackError::new(
            "license_not_accepted",
            "the model licence was not accepted",
        ));
    }
    let models = models_dir(&app)?;
    let total_bytes: u64 = manifest.artifacts.iter().map(|a| a.size).sum();
    if let Some(free) = free_bytes_at(&models) {
        if free < manifest.minimum_free_bytes.max(total_bytes) {
            return Err(PackError::new(
                "insufficient_space",
                "not enough free space for this model",
            ));
        }
    }

    let cancel = CancellationToken::new();
    {
        let mut flags = cancel_flags()
            .lock()
            .map_err(|_| PackError::new("download_failed", "lock poisoned"))?;
        if flags.contains_key(&manifest.id) {
            return Err(PackError::new(
                "download_failed",
                "this pack is already downloading",
            ));
        }
        flags.insert(manifest.id.clone(), cancel.clone());
    }

    let pack_dir = models.join(&manifest.id);
    let result = match http_client() {
        Ok(client) => {
            let progress = |p: Progress| {
                let _ = on_progress.send(p);
            };
            download_pack(
                &client,
                &manifest,
                &pack_dir,
                total_bytes,
                &cancel,
                &progress,
            )
            .await
        }
        Err(err) => Err(err),
    };
    // Always release the id, so a failed or cancelled install can be retried.
    if let Ok(mut flags) = cancel_flags().lock() {
        flags.remove(&manifest.id);
    }
    result
}

/// Stage, verify and install every artifact. On any error the staged revision
/// is removed and no marker is written. Cancellation interrupts a pending
/// request or a stalled stream, not only the next chunk.
async fn download_pack(
    client: &reqwest::Client,
    manifest: &Manifest,
    pack_dir: &Path,
    total_bytes: u64,
    cancel: &CancellationToken,
    progress: &(dyn Fn(Progress) + Sync),
) -> Result<(), PackError> {
    let revision_dir = pack_dir.join(&manifest.upstream.revision);
    let result = stage_and_install(
        client,
        manifest,
        pack_dir,
        &revision_dir,
        total_bytes,
        cancel,
        progress,
    )
    .await;
    if result.is_err() {
        remove_path(&revision_dir);
    }
    result
}

async fn stage_and_install(
    client: &reqwest::Client,
    manifest: &Manifest,
    pack_dir: &Path,
    revision_dir: &Path,
    total_bytes: u64,
    cancel: &CancellationToken,
    progress: &(dyn Fn(Progress) + Sync),
) -> Result<(), PackError> {
    let io = |err: std::io::Error| PackError::new("download_failed", err.to_string());
    let net = |err: reqwest::Error| PackError::new("download_failed", err.to_string());
    let cancelled = || PackError::new("cancelled", "the download was cancelled");
    std::fs::create_dir_all(pack_dir).map_err(io)?;
    // Re-installing the installed revision: drop the marker before rewriting.
    if read_marker(pack_dir).is_some_and(|m| m.revision == manifest.upstream.revision) {
        remove_path(&pack_dir.join(MARKER));
    }
    remove_path(revision_dir);
    std::fs::create_dir_all(revision_dir).map_err(io)?;

    let mut received_bytes = 0u64;
    for artifact in &manifest.artifacts {
        let target = revision_dir.join(&artifact.path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(io)?;
        }
        let mut response = tokio::select! {
            () = cancel.cancelled() => return Err(cancelled()),
            response = client.get(&artifact.url).send() => response.map_err(net)?,
        };
        if !response.status().is_success() {
            return Err(PackError::new(
                "download_failed",
                format!(
                    "download failed for {} (HTTP {})",
                    artifact.path,
                    response.status()
                ),
            ));
        }
        let mut file = tokio::fs::File::create(&target).await.map_err(io)?;
        let mut hasher = Sha256::new();
        let mut artifact_bytes = 0u64;
        loop {
            let chunk = tokio::select! {
                () = cancel.cancelled() => return Err(cancelled()),
                chunk = response.chunk() => chunk.map_err(net)?,
            };
            let Some(chunk) = chunk else { break };
            artifact_bytes += chunk.len() as u64;
            if artifact_bytes > artifact.size {
                return Err(PackError::new(
                    "integrity",
                    format!("{} is larger than expected", artifact.path),
                ));
            }
            hasher.update(&chunk);
            file.write_all(&chunk).await.map_err(io)?;
            received_bytes += chunk.len() as u64;
            progress(Progress {
                received_bytes,
                total_bytes,
                artifact: Some(artifact.path.clone()),
                phase: "downloading",
            });
        }
        file.flush().await.map_err(io)?;
        file.sync_all().await.map_err(io)?;
        progress(Progress {
            received_bytes,
            total_bytes,
            artifact: Some(artifact.path.clone()),
            phase: "verifying",
        });
        let digest = format!("{:x}", hasher.finalize());
        if artifact_bytes != artifact.size || digest != artifact.sha256 {
            return Err(PackError::new(
                "integrity",
                format!("{} failed its integrity check", artifact.path),
            ));
        }
    }
    if cancel.is_cancelled() {
        return Err(cancelled());
    }
    progress(Progress {
        received_bytes,
        total_bytes,
        artifact: None,
        phase: "finalizing",
    });

    // Older revisions go only once the new one is complete and verified.
    if let Ok(entries) = std::fs::read_dir(pack_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name != manifest.upstream.revision.as_str() && name != MARKER {
                remove_path(&entry.path());
            }
        }
    }
    write_marker(
        pack_dir,
        &InstalledMarker {
            pack_id: manifest.id.clone(),
            revision: manifest.upstream.revision.clone(),
            installed_at: iso_now(),
            artifacts: manifest
                .artifacts
                .iter()
                .map(|a| MarkerArtifact {
                    path: a.path.clone(),
                    size: a.size,
                    sha256: a.sha256.clone(),
                })
                .collect(),
        },
    )
}

/// UTC timestamp in ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`), matching the web marker.
fn iso_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    iso_from_unix(secs)
}

fn iso_from_unix(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil-from-days (Howard Hinnant), valid for the proleptic Gregorian calendar.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3_600,
        (rem % 3_600) / 60,
        rem % 60
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest() -> Manifest {
        let rev = "0123456789abcdef0123456789abcdef01234567".to_string();
        Manifest {
            format_version: 1,
            id: "test-pack".into(),
            name: "Test".into(),
            capability: "cutout".into(),
            upstream: Upstream {
                model: "org/model".into(),
                repository: "https://huggingface.co/org/model".into(),
                revision: rev.clone(),
            },
            license: License {
                spdx: "Apache-2.0".into(),
                url: "https://example.org/LICENSE".into(),
            },
            runtime: Runtime {
                name: "test".into(),
                version: "1".into(),
            },
            minimum_free_bytes: 0,
            artifacts: vec![Artifact {
                path: "onnx/model.onnx".into(),
                url: format!("https://huggingface.co/org/model/resolve/{rev}/onnx/model.onnx"),
                size: 10,
                sha256: "a".repeat(64),
            }],
        }
    }

    #[test]
    fn formats_iso_timestamps() {
        assert_eq!(iso_from_unix(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso_from_unix(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(iso_from_unix(1_797_033_599), "2026-12-11T23:59:59Z");
    }

    #[test]
    fn accepts_pinned_inpaint_manifest() {
        let manifest: Manifest =
            serde_json::from_str(include_str!("../resources/models/migan-manifest.json")).unwrap();
        validate_manifest(&manifest).unwrap();
        assert_eq!(manifest.capability, "inpaint");
        assert_eq!(manifest.artifacts.len(), 1);
    }

    #[test]
    fn accepts_pinned_cutout_manifest() {
        let manifest: Manifest =
            serde_json::from_str(include_str!("../resources/models/u2netp-manifest.json")).unwrap();
        validate_manifest(&manifest).unwrap();
        assert_eq!(manifest.capability, "cutout");
        assert_eq!(manifest.artifacts.len(), 1);
    }

    #[test]
    fn rejects_api_only_packs() {
        for capability in ["imageGeneration", "generativeFill"] {
            let mut item = manifest();
            item.capability = capability.into();
            assert!(validate_manifest(&item).is_err());
        }
    }

    #[test]
    fn accepts_a_valid_manifest() {
        assert!(validate_manifest(&manifest()).is_ok());
    }

    #[test]
    fn refuses_restrictive_licences() {
        let mut m = manifest();
        m.license.spdx = "CC-BY-NC-4.0".into();
        assert_eq!(validate_manifest(&m).unwrap_err().code, "invalid_manifest");
    }

    #[test]
    fn refuses_unpinned_urls_and_traversal_and_code() {
        let mut m = manifest();
        m.artifacts[0].url = "https://huggingface.co/org/model/resolve/main/model.onnx".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = manifest();
        m.artifacts[0].path = "../escape.onnx".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = manifest();
        m.artifacts[0].path = "lib/runtime.dylib".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = manifest();
        m.artifacts[0].url = m.artifacts[0].url.replace("https://", "http://");
        assert!(validate_manifest(&m).is_err());
    }

    #[test]
    fn refuses_bad_ids_and_hashes() {
        let mut m = manifest();
        m.id = "Bad/Id".into();
        assert!(validate_manifest(&m).is_err());
        let mut m = manifest();
        m.artifacts[0].sha256 = "A".repeat(64);
        assert!(validate_manifest(&m).is_err());
    }

    #[test]
    fn sha256_hex_matches_known_vector() {
        let digest = format!("{:x}", Sha256::digest(b"abc"));
        assert_eq!(
            digest,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn marker_round_trips_and_replaces_atomically() {
        let dir = std::env::temp_dir().join(format!("calqo-models-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let marker = InstalledMarker {
            pack_id: "test-pack".into(),
            revision: "r".into(),
            installed_at: "0".into(),
            artifacts: vec![],
        };
        write_marker(&dir, &marker).unwrap();
        assert_eq!(read_marker(&dir).unwrap().revision, "r");
        assert!(!dir.join(format!("{MARKER}.tmp")).exists());
        remove_path(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn reports_free_space_for_missing_paths_via_parent() {
        let free = free_bytes_at(&std::env::temp_dir().join("does/not/exist"));
        assert!(free.is_some_and(|bytes| bytes > 0));
    }

    // --- download path, against a local HTTP server -------------------------

    use axum::{body::Body, extract::Path as UrlPath, routing::get, Router};

    const BODY: &[u8] = b"pretend these bytes are model weights";
    const REV: &str = "0123456789abcdef0123456789abcdef01234567";

    async fn serve() -> String {
        async fn artifact(UrlPath(name): UrlPath<String>) -> Body {
            match name.as_str() {
                "hang" => {
                    std::future::pending::<()>().await;
                    unreachable!()
                }
                // One chunk, then the stream stalls forever.
                "drip" => {
                    Body::from_stream(futures_util::stream::unfold(0u8, |state| async move {
                        if state == 0 {
                            Some((Ok::<_, std::io::Error>(bytes_chunk()), 1))
                        } else {
                            std::future::pending::<()>().await;
                            None
                        }
                    }))
                }
                _ => Body::from(BODY),
            }
        }
        fn bytes_chunk() -> Vec<u8> {
            BODY[..8].to_vec()
        }
        let app = Router::new().route(&format!("/{REV}/{{name}}"), get(artifact));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{addr}/{REV}")
    }

    fn local_manifest(base: &str, name: &str, sha256: String) -> Manifest {
        let mut m = manifest();
        m.upstream.revision = REV.into();
        m.artifacts = vec![Artifact {
            path: "onnx/model.onnx".into(),
            url: format!("{base}/{name}"),
            size: BODY.len() as u64,
            sha256,
        }];
        m
    }

    fn temp_pack_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("calqo-pack-{tag}-{}", std::process::id()));
        remove_path(&dir);
        dir
    }

    fn body_sha() -> String {
        format!("{:x}", Sha256::digest(BODY))
    }

    fn no_progress(_: Progress) {}

    #[tokio::test]
    async fn downloads_verifies_and_writes_marker_last() {
        let base = serve().await;
        let dir = temp_pack_dir("ok");
        let m = local_manifest(&base, "ok", body_sha());
        let phases = Mutex::new(Vec::new());
        let progress = |p: Progress| phases.lock().unwrap().push(p.phase);
        let client = http_client().unwrap();
        download_pack(
            &client,
            &m,
            &dir,
            BODY.len() as u64,
            &CancellationToken::new(),
            &progress,
        )
        .await
        .unwrap();
        assert_eq!(
            std::fs::read(dir.join(REV).join("onnx/model.onnx")).unwrap(),
            BODY
        );
        assert_eq!(read_marker(&dir).unwrap().revision, REV);
        assert_eq!(phases.lock().unwrap().last(), Some(&"finalizing"));
        remove_path(&dir);
    }

    #[tokio::test]
    async fn hash_mismatch_discards_and_writes_no_marker() {
        let base = serve().await;
        let dir = temp_pack_dir("bad");
        let m = local_manifest(&base, "ok", "0".repeat(64));
        let err = download_pack(
            &http_client().unwrap(),
            &m,
            &dir,
            0,
            &CancellationToken::new(),
            &no_progress,
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, "integrity");
        assert!(read_marker(&dir).is_none());
        assert!(!dir.join(REV).exists());
        remove_path(&dir);
    }

    async fn assert_cancel_interrupts(name: &str) {
        let base = serve().await;
        let dir = temp_pack_dir(name);
        let m = local_manifest(&base, name, body_sha());
        let token = CancellationToken::new();
        let trigger = token.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            trigger.cancel();
        });
        let started = std::time::Instant::now();
        let err = tokio::time::timeout(
            Duration::from_secs(5),
            download_pack(&http_client().unwrap(), &m, &dir, 0, &token, &no_progress),
        )
        .await
        .expect("cancel must interrupt a stalled download")
        .unwrap_err();
        assert_eq!(err.code, "cancelled");
        assert!(started.elapsed() < Duration::from_secs(2));
        assert!(read_marker(&dir).is_none());
        assert!(!dir.join(REV).exists());
        remove_path(&dir);
    }

    #[tokio::test]
    async fn cancel_interrupts_a_request_that_never_answers() {
        assert_cancel_interrupts("hang").await;
    }

    #[tokio::test]
    async fn cancel_interrupts_a_stream_that_stalls_mid_body() {
        assert_cancel_interrupts("drip").await;
    }
}
