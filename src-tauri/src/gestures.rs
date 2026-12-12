//! Trackpad gestures that WebKit does not hand to web content.

use tauri::{AppHandle, Runtime};

/// Forward the two-finger double tap (macOS "smart zoom") to the webview as
/// `calqo-smart-zoom`. Scroll and pinch already reach the canvas as wheel and
/// gesture events. Must run on the main thread.
#[cfg(target_os = "macos")]
pub fn forward_smart_zoom<R: Runtime>(app: &AppHandle<R>) {
    use block2::RcBlock;
    use objc2_app_kit::{NSEvent, NSEventMask};
    use std::ptr::NonNull;
    use tauri::Emitter;

    let app = app.clone();
    let handler = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        let _ = app.emit_to("main", "calqo-smart-zoom", ());
        event.as_ptr()
    });
    // SAFETY: the handler returns the live event it was given.
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::SmartMagnify, &handler)
    };
    // The monitor lives as long as the app.
    std::mem::forget(monitor);
}

#[cfg(not(target_os = "macos"))]
pub fn forward_smart_zoom<R: Runtime>(_app: &AppHandle<R>) {}
