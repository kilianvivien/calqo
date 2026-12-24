//! Rich clipboard content the clipboard plugin does not expose: SVG and HTML.

use serde::Serialize;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MAX_TEXT: usize = 8 * 1024 * 1024;

#[derive(Serialize, Default)]
pub struct RichText {
    svg: Option<String>,
    html: Option<String>,
    text: Option<String>,
}

/// AppKit's pasteboard is read on the main thread, where Tauri runs
/// synchronous commands.
#[tauri::command]
pub fn read_pasteboard() -> RichText {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSPasteboard;
        use objc2_foundation::NSString;
        let board = NSPasteboard::generalPasteboard();
        let read = |kind: &str| {
            board
                .stringForType(&NSString::from_str(kind))
                .map(|value| value.to_string())
                .filter(|value| !value.is_empty() && value.len() <= MAX_TEXT)
        };
        return RichText {
            svg: read("public.svg-image").or_else(|| read("image/svg+xml")),
            html: read("public.html"),
            text: read("public.utf8-plain-text"),
        };
    }
    #[cfg(not(target_os = "macos"))]
    RichText::default()
}
