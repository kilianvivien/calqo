//! The system color picker, which reads a pixel from anywhere on screen. macOS
//! draws the loupe itself, so Calqo needs no screen recording permission.

use tauri::AppHandle;

#[cfg(target_os = "macos")]
fn show(send: tokio::sync::oneshot::Sender<Option<String>>) {
    use block2::RcBlock;
    use objc2_app_kit::{NSColor, NSColorSampler};
    use std::cell::Cell;

    let send = Cell::new(Some(send));
    let picked = RcBlock::new(move |color: *mut NSColor| {
        // SAFETY: AppKit passes a live color, or null when the user cancels.
        let color = unsafe { color.as_ref() }.and_then(crate::appearance::srgb_hex);
        if let Some(send) = send.take() {
            let _ = send.send(color);
        }
    });
    // SAFETY: runs on the main thread. AppKit copies the block and keeps the
    // sampler alive until the handler has run.
    unsafe { NSColorSampler::new().showSamplerWithSelectionHandler(&picked) };
}

/// `#rrggbb`, or none when the user pressed Escape.
#[tauri::command]
pub async fn pick_screen_color(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || show(send))
            .map_err(|error| error.to_string())?;
        // A dropped sender means that the sampler closed without an answer.
        return Ok(receive.await.unwrap_or(None));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("Unsupported".into())
    }
}
