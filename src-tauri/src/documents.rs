// Keep the allow-list outside the webview's writable app-data scope. A path
// from workspace preferences alone must never grant access to a file.
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

#[derive(Default)]
pub struct Documents(Mutex<()>);

fn registry(app: &AppHandle) -> Option<PathBuf> {
    Some(
        app.path()
            .home_dir()
            .ok()?
            .join("Library/Preferences")
            .join(format!("{}.documents.json", app.config().identifier)),
    )
}

fn stamp(path: &Path) -> Option<String> {
    let ext = path.extension()?.to_str()?;
    if !ext.eq_ignore_ascii_case("calqo") && !ext.eq_ignore_ascii_case("json") {
        return None;
    }
    let metadata = fs::symlink_metadata(path).ok()?;
    if !path.is_absolute() || !metadata.is_file() {
        return None;
    }
    let modified = metadata
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        (metadata.dev(), metadata.ino())
    };
    #[cfg(not(unix))]
    let identity = fs::canonicalize(path).ok()?;
    Some(format!(
        "{identity:?}:{}:{}",
        metadata.len(),
        modified.as_nanos()
    ))
}

fn read_registry(file: &Path) -> HashMap<String, String> {
    fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn remember_documents(
    app: AppHandle,
    paths: Vec<String>,
    updated: Option<String>,
) -> Result<(), String> {
    let file = registry(&app).ok_or("Missing preferences directory")?;
    let state = app.state::<Documents>();
    let _guard = state.0.lock().unwrap();
    let mut known = read_registry(&file);
    known.retain(|path, _| paths.contains(path));
    if let Some(path) = updated {
        if paths.contains(&path) && app.fs_scope().is_allowed(&path) {
            known.remove(&path);
            if let Some(version) = stamp(Path::new(&path)) {
                known.insert(path, version);
            }
        }
    }
    let temp = file.with_extension("tmp");
    fs::write(
        &temp,
        serde_json::to_vec(&known).map_err(|e| e.to_string())?,
    )
    .and_then(|_| fs::rename(temp, file))
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn restore_document(app: AppHandle, path: String) -> bool {
    let Some(file) = registry(&app) else {
        return false;
    };
    let Some(saved) = read_registry(&file).remove(&path) else {
        return false;
    };
    stamp(Path::new(&path)).as_ref() == Some(&saved) && app.fs_scope().allow_file(path).is_ok()
}

#[cfg(test)]
#[test]
fn unavailable_or_changed_documents_do_not_match() {
    let path = std::env::temp_dir().join(format!("calqo-stamp-{}.calqo", std::process::id()));
    fs::write(&path, "original").unwrap();
    let saved = stamp(&path).unwrap();
    fs::write(&path, "replacement").unwrap();
    assert_ne!(stamp(&path).unwrap(), saved);
    fs::remove_file(&path).unwrap();
    assert!(stamp(&path).is_none());
}
