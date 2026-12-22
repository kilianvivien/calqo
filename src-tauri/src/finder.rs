use std::sync::Mutex;

// Finder may deliver documents before the webview has registered its listener.
// The event only wakes the reader. Paths are consumed once, in delivery order.
#[derive(Default)]
pub struct PendingFiles(Mutex<Vec<String>>);

#[tauri::command]
pub fn take_open_files(files: tauri::State<'_, PendingFiles>) -> Vec<String> {
    std::mem::take(&mut *files.0.lock().unwrap())
}

#[cfg(target_os = "macos")]
fn project_path(url: &tauri::Url) -> Option<String> {
    let path = url.to_file_path().ok()?;
    if !path.extension()?.eq_ignore_ascii_case("calqo") {
        return None;
    }
    path.into_os_string().into_string().ok()
}

#[cfg(target_os = "macos")]
pub fn enqueue(app: &tauri::AppHandle, urls: &[tauri::Url]) {
    use tauri::{Emitter, Manager};
    use tauri_plugin_fs::FsExt;

    let paths: Vec<_> = urls.iter().filter_map(project_path).collect();
    if paths.is_empty() {
        return;
    }
    let scope = app.fs_scope();
    for path in &paths {
        // Grant only the selected document. A denied read follows the normal import error path.
        let _ = scope.allow_file(path);
    }
    app.state::<PendingFiles>().0.lock().unwrap().extend(paths);
    let _ = app.emit_to("main", "calqo-open-files", ());
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[cfg(all(test, target_os = "macos"))]
#[test]
fn accepts_only_local_project_urls() {
    let parse = |s| project_path(&tauri::Url::parse(s).unwrap());
    assert_eq!(
        parse("file:///tmp/%C3%89t%C3%A9%20%231.CALQO").as_deref(),
        Some("/tmp/Été #1.CALQO")
    );
    assert_eq!(parse("https://example.org/a.calqo"), None);
    assert_eq!(parse("file:///tmp/a.calqo.json"), None);
}
