//! Calqo's windows. Each document window (`main`, then `doc-…`) has its own
//! tabs. The playback window only shows a design.

use serde::Serialize;
use std::sync::Mutex;
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};

pub const PLAYBACK: &str = "playback";
const MAIN: &str = "main";

/// The document window in use, or the last one that was. Menus act on it, also
/// while the playback window has the keyboard.
#[derive(Default)]
pub struct Front(Mutex<Option<String>>);

pub fn is_document(label: &str) -> bool {
    label == MAIN || label.starts_with("doc-")
}

pub fn documents(app: &AppHandle) -> Vec<String> {
    app.webview_windows()
        .into_keys()
        .filter(|label| is_document(label))
        .collect()
}

pub fn front(app: &AppHandle) -> String {
    let last = app.state::<Front>().0.lock().unwrap().clone();
    last.filter(|label| app.get_webview_window(label).is_some())
        .or_else(|| documents(app).into_iter().min())
        .unwrap_or_else(|| MAIN.into())
}

pub fn emit_front<S: Serialize + Clone>(app: &AppHandle, event: &str, payload: S) {
    let _ = app.emit_to(front(app), event, payload);
}

pub fn show(app: &AppHandle, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn playback_has_keyboard(app: &AppHandle) -> bool {
    app.get_webview_window(PLAYBACK)
        .is_some_and(|window| window.is_focused().unwrap_or(false))
}

pub fn handle_event(app: &AppHandle, event: &RunEvent) {
    let RunEvent::WindowEvent { label, event, .. } = event else {
        return;
    };
    if !is_document(label) {
        return;
    }
    match event {
        WindowEvent::Focused(true) => {
            *app.state::<Front>().0.lock().unwrap() = Some(label.clone());
            // The menu bar still shows the state of the window before.
            let _ = app.emit_to(label.as_str(), "calqo-front", ());
        }
        WindowEvent::Destroyed => {
            crate::activity::release(label);
            crate::agents::release(app, label);
            crate::dock::release(label);
            // Playback alone is not a reason to stay open.
            if !documents(app).iter().any(|other| other != label) {
                app.exit(0);
            }
        }
        _ => {}
    }
}

/// Text that goes into a window label or an address.
fn plain(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 64
        && text
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// Remember where the window was. AppKit saves it under this name, and moves a
/// window back when its display is gone.
#[cfg(target_os = "macos")]
pub fn keep_frame(window: &WebviewWindow) {
    let window = window.clone();
    let _ = window.clone().run_on_main_thread(move || {
        let Ok(pointer) = window.ns_window() else {
            return;
        };
        // SAFETY: Tauri owns this live NSWindow; borrow it only on AppKit's main thread.
        if let Some(native) = unsafe { pointer.cast::<objc2_app_kit::NSWindow>().as_ref() } {
            let name =
                objc2_foundation::NSString::from_str(&format!("calqo-{}", window.label()));
            native.setFrameUsingName(&name);
            native.setFrameAutosaveName(&name);
        }
    });
}
#[cfg(not(target_os = "macos"))]
pub fn keep_frame(_window: &WebviewWindow) {}

/// Asynchronous: a window made inside a synchronous command can block the app.
#[tauri::command]
pub async fn open_document_window(
    app: AppHandle,
    window: WebviewWindow,
    label: String,
    project: Option<String>,
) -> Result<(), String> {
    if !label.starts_with("doc-")
        || !plain(&label)
        || project.as_deref().is_some_and(|id| !plain(id))
    {
        return Err("invalid window".into());
    }
    if app.get_webview_window(&label).is_some() {
        show(&app, &label);
        return Ok(());
    }
    let mut config = app
        .config()
        .app
        .windows
        .first()
        .cloned()
        .ok_or("missing window settings")?;
    config.label = label;
    let open = project.map(|id| format!("&open={id}")).unwrap_or_default();
    config.url = WebviewUrl::App(format!("index.html?window=new{open}").into());
    let mut builder =
        WebviewWindowBuilder::from_config(&app, &config).map_err(|error| error.to_string())?;
    // Beside the window it comes from, until it has a place of its own.
    if let (Ok(position), Ok(scale)) = (window.outer_position(), window.scale_factor()) {
        let position = position.to_logical::<f64>(scale);
        builder = builder.position(position.x + 28.0, position.y + 28.0);
    }
    let made = builder.build().map_err(|error| error.to_string())?;
    keep_frame(&made);
    Ok(())
}

/// Show a design alone, on another display when there is one.
#[tauri::command]
pub async fn open_playback_window(
    app: AppHandle,
    window: WebviewWindow,
    source: String,
) -> Result<(), String> {
    if !plain(&source) {
        return Err("invalid window".into());
    }
    if app.get_webview_window(PLAYBACK).is_some() {
        show(&app, PLAYBACK);
        return Ok(());
    }
    let (width, height) = (960.0, 640.0);
    let mut builder = WebviewWindowBuilder::new(
        &app,
        PLAYBACK,
        WebviewUrl::App(format!("index.html?playback={source}").into()),
    )
    .title("Calqo")
    .inner_size(width, height)
    .min_inner_size(320.0, 240.0)
    .background_color(tauri::window::Color(0, 0, 0, 255))
    .visible(false);
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true);
    }
    let here = window.current_monitor().ok().flatten();
    let other = window
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .find(|monitor| {
            here.as_ref()
                .is_some_and(|here| here.position() != monitor.position())
        });
    if let Some(monitor) = other {
        let scale = monitor.scale_factor();
        let position = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        builder = builder.position(
            position.x + (size.width - width) / 2.0,
            position.y + (size.height - height) / 2.0,
        );
    }
    builder.build().map_err(|error| error.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn count_windows(app: AppHandle) -> usize {
    documents(&app).len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels_and_addresses_are_plain() {
        assert!(plain("proj_V1StGXR8_Z5j"));
        assert!(plain("doc-3f2a"));
        for bad in ["", "a b", "a&window=main", "../x", "é"] {
            assert!(!plain(bad));
        }
        assert!(is_document("main") && is_document("doc-1"));
        assert!(!is_document(PLAYBACK));
    }
}
