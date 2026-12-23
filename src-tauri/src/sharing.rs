//! Hand finished artwork to other Mac apps: drag it out of the window or open
//! the system share sheet. Files are written to a private temporary folder.

use std::path::{Path, PathBuf};
use tauri::{ipc::InvokeBody, WebviewWindow};

const MAX_FILE: usize = 256 * 1024 * 1024;

fn folder() -> PathBuf {
    std::env::temp_dir().join("calqo-share")
}

/// Keep the user's name readable while refusing separators and hidden names.
fn safe_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '/' | '\\' | ':') {
                '-'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    let name = name.trim().trim_start_matches('.');
    if name.is_empty() {
        "Calqo.png".into()
    } else {
        name.into()
    }
}

fn write_in(root: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    if bytes.is_empty() || bytes.len() > MAX_FILE {
        return Err("Unsupported file size".into());
    }
    // One folder per file keeps the exact name without overwriting an earlier
    // drag that another app may still be reading.
    let dir = root.join(format!("{:016x}", rand::random::<u64>()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe_name(name));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Remove files left by earlier sessions.
pub fn clean() {
    let _ = std::fs::remove_dir_all(folder());
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| bytes.get(i + 1..i + 3))
            .flatten()
            .and_then(|pair| std::str::from_utf8(pair).ok())
            .and_then(|pair| u8::from_str_radix(pair, 16).ok());
        if let Some(byte) = hex {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Stage one file. The bytes travel as a raw body, so a large PNG is not
/// copied through JSON. The name is percent-encoded in a header.
#[tauri::command]
pub fn stage_shared_file(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected file bytes".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .map(percent_decode)
        .unwrap_or_default();
    let path = write_in(&folder(), &name, bytes)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Only files staged above can leave the window.
fn staged(path: &str, root: &Path) -> Result<PathBuf, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let path = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
    if path.starts_with(&root) && path.is_file() {
        Ok(path)
    } else {
        Err("Unknown file".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::{
        define_class, msg_send, rc::Retained, runtime::ProtocolObject, AnyThread, MainThreadMarker,
        MainThreadOnly,
    };
    use objc2_app_kit::{
        NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession,
        NSDraggingSource, NSImage, NSPasteboardWriting, NSSharingServicePicker, NSView, NSWindow,
    };
    use objc2_foundation::{
        NSArray, NSObject, NSObjectProtocol, NSPoint, NSRect, NSRectEdge, NSSize, NSString, NSURL,
    };
    use std::path::Path;

    define_class!(
        // SAFETY: NSObject has no subclassing requirements and there is no Drop.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "CalqoDragSource"]
        struct DragSource;

        unsafe impl NSObjectProtocol for DragSource {}

        unsafe impl NSDraggingSource for DragSource {
            #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
            fn operations(
                &self,
                _session: &NSDraggingSession,
                _context: NSDraggingContext,
            ) -> NSDragOperation {
                NSDragOperation::Copy
            }
        }
    );

    fn url(path: &Path) -> Retained<NSURL> {
        NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()))
    }

    fn content(window: &NSWindow) -> Option<Retained<NSView>> {
        window.contentView()
    }

    /// Web coordinates start at the top left; an unflipped view at the bottom.
    fn to_view(view: &NSView, x: f64, y: f64, height: f64) -> NSPoint {
        let y = if view.isFlipped() {
            y
        } else {
            view.bounds().size.height - y - height
        };
        NSPoint::new(x, y)
    }

    pub fn drag(window: &NSWindow, path: &Path, x: f64, y: f64) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("Wrong thread")?;
        let view = content(window).ok_or("No content view")?;
        // The drag must start from the mouse event AppKit is handling.
        let event = NSApplication::sharedApplication(mtm)
            .currentEvent()
            .ok_or("No pointer event")?;
        let url = url(path);
        let writer: &ProtocolObject<dyn NSPasteboardWriting> = ProtocolObject::from_ref(&*url);
        let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), writer);
        let image =
            NSImage::initWithContentsOfURL(NSImage::alloc(), &url).ok_or("Unreadable image")?;
        let size = image.size();
        let scale = (160.0 / size.width.max(size.height).max(1.0)).min(1.0);
        let size = NSSize::new(size.width * scale, size.height * scale);
        let origin = to_view(
            &view,
            x - size.width / 2.0,
            y - size.height / 2.0,
            size.height,
        );
        // SAFETY: an NSImage is a valid dragging frame content.
        unsafe { item.setDraggingFrame_contents(NSRect::new(origin, size), Some(&image)) };
        let source: Retained<DragSource> =
            unsafe { msg_send![DragSource::alloc(mtm), init] };
        view.beginDraggingSessionWithItems_event_source(
            &NSArray::from_retained_slice(&[item]),
            &event,
            ProtocolObject::from_ref(&*source),
        );
        // AppKit keeps the source for the session only by weak reference.
        std::mem::forget(source);
        Ok(())
    }

    pub fn share(window: &NSWindow, path: &Path, x: f64, y: f64) -> Result<(), String> {
        let view = content(window).ok_or("No content view")?;
        let url = url(path);
        let items = NSArray::from_slice(&[AsRef::<objc2::runtime::AnyObject>::as_ref(&*url)]);
        // SAFETY: a file URL is a shareable item.
        let picker = unsafe {
            NSSharingServicePicker::initWithItems(NSSharingServicePicker::alloc(), &items)
        };
        let anchor = NSRect::new(to_view(&view, x, y, 1.0), NSSize::new(1.0, 1.0));
        picker.showRelativeToRect_ofView_preferredEdge(anchor, &view, NSRectEdge::MinY);
        Ok(())
    }
}

#[cfg(target_os = "macos")]
fn with_window(
    window: WebviewWindow,
    run: impl FnOnce(&objc2_app_kit::NSWindow) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    let (send, receive) = std::sync::mpsc::channel();
    window
        .clone()
        .run_on_main_thread(move || {
            let result = window
                .ns_window()
                .map_err(|e| e.to_string())
                .and_then(|pointer| {
                    // SAFETY: Tauri owns this live window; it is borrowed on the main thread.
                    unsafe { pointer.cast::<objc2_app_kit::NSWindow>().as_ref() }
                        .ok_or_else(|| "No window".to_string())
                })
                .and_then(run);
            let _ = send.send(result);
        })
        .map_err(|e| e.to_string())?;
    receive.recv().map_err(|e| e.to_string())?
}

/// Start a system drag of a staged file from a point in the page.
#[tauri::command(async)]
pub fn drag_shared_file(window: WebviewWindow, path: String, x: f64, y: f64) -> Result<(), String> {
    let path = staged(&path, &folder())?;
    #[cfg(target_os = "macos")]
    return with_window(window, move |native| mac::drag(native, &path, x, y));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, path, x, y);
        Err("Unsupported".into())
    }
}

/// Open the system share sheet for a staged file next to a point in the page.
#[tauri::command(async)]
pub fn share_file(window: WebviewWindow, path: String, x: f64, y: f64) -> Result<(), String> {
    let path = staged(&path, &folder())?;
    #[cfg(target_os = "macos")]
    return with_window(window, move |native| mac::share(native, &path, x, y));
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, path, x, y);
        Err("Unsupported".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_inside_the_folder() {
        assert_eq!(safe_name("../../Été: 1.png"), "-..-Été- 1.png");
        assert_eq!(safe_name(" .. "), "Calqo.png");
        assert_eq!(percent_decode("%C3%89t%C3%A9%201.png"), "Été 1.png");
        assert_eq!(percent_decode("50%"), "50%");
    }

    #[test]
    fn only_staged_files_leave_the_window() {
        let root = std::env::temp_dir().join(format!("calqo-test-{:x}", rand::random::<u64>()));
        let path = write_in(&root, "a.png", b"png").unwrap();
        assert!(staged(path.to_str().unwrap(), &root).is_ok());
        assert!(staged("/etc/hosts", &root).is_err());
        assert!(staged(path.join("../../..").to_str().unwrap(), &root).is_err());
        assert!(write_in(&root, "empty.png", b"").is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
