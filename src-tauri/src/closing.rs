// A window's close button applies to all its tabs. Quit reviews every window
// with unsaved changes in turn; the first Cancel keeps the app open.
use crate::windows;
use std::{collections::BTreeSet, sync::Mutex};
use tauri::{AppHandle, Emitter, RunEvent, WindowEvent};

#[derive(Default)]
struct Review {
    edited: BTreeSet<String>,
    /// Windows that already agreed to quit.
    agreed: BTreeSet<String>,
}

impl Review {
    fn next(&self, preferred: &str) -> Option<String> {
        let mut left = self.edited.difference(&self.agreed);
        if self.edited.contains(preferred) && !self.agreed.contains(preferred) {
            return Some(preferred.into());
        }
        left.next().cloned()
    }
}

static REVIEW: Mutex<Review> = Mutex::new(Review {
    edited: BTreeSet::new(),
    agreed: BTreeSet::new(),
});

#[tauri::command]
pub fn set_document_edited(window: tauri::WebviewWindow, edited: bool) -> tauri::Result<()> {
    {
        let mut review = REVIEW.lock().unwrap();
        if edited {
            review.edited.insert(window.label().into());
        } else {
            review.edited.remove(window.label());
        }
    }
    #[cfg(target_os = "macos")]
    window.clone().run_on_main_thread(move || {
        if let Ok(pointer) = window.ns_window() {
            // SAFETY: Tauri owns this live NSWindow; borrow it only on AppKit's main thread.
            if let Some(native) = unsafe { pointer.cast::<objc2_app_kit::NSWindow>().as_ref() } {
                native.setDocumentEdited(edited);
            }
        }
    })?;
    Ok(())
}

#[tauri::command]
pub fn finish_quit(app: AppHandle, window: tauri::WebviewWindow) {
    agree(&app, window.label());
}

pub fn agree(app: &AppHandle, window: &str) {
    REVIEW.lock().unwrap().agreed.insert(window.into());
    if !review_next(app) {
        *REVIEW.lock().unwrap() = Review::default();
        app.exit(0);
    }
}

/// This window agreed to close, so it does without asking again.
#[tauri::command]
pub fn finish_close(window: tauri::WebviewWindow) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    {
        // Its place on screen goes with it. The main window keeps its own.
        let label = window.label().to_owned();
        if label != "main" {
            window.run_on_main_thread(move || {
                if let Some(mtm) = objc2::MainThreadMarker::new() {
                    objc2_app_kit::NSWindow::removeFrameUsingName(
                        &objc2_foundation::NSString::from_str(&format!("calqo-{label}")),
                        mtm,
                    );
                }
            })?;
        }
    }
    window.destroy()
}

fn ask(app: &AppHandle, label: &str, quitting: bool) {
    // A failed notification is not consent to discard an open document.
    if let Err(error) = app.emit_to(label, "calqo-review-close", quitting) {
        eprintln!("Could not request close review: {error}");
    }
}

fn review_next(app: &AppHandle) -> bool {
    let Some(label) = REVIEW.lock().unwrap().next(&windows::front(app)) else {
        return false;
    };
    windows::show(app, &label);
    ask(app, &label, true);
    true
}

/// A new request to quit asks every window again.
fn request_review(app: &AppHandle) -> bool {
    REVIEW.lock().unwrap().agreed.clear();
    review_next(app)
}

pub fn handle_event(app: &AppHandle, event: &RunEvent) {
    match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if windows::is_document(label) => {
            // The last window closes as before 1.4. Any other one first forgets
            // its tabs, which only the page can do.
            let edited = REVIEW.lock().unwrap().edited.contains(label);
            if edited || windows::documents(app).len() > 1 {
                api.prevent_close();
                ask(app, label, false);
            }
        }
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } => {
            let mut review = REVIEW.lock().unwrap();
            review.edited.remove(label);
            review.agreed.remove(label);
        }
        RunEvent::ExitRequested {
            api, code: None, ..
        } if request_review(app) => api.prevent_exit(),
        _ => {}
    }
}

// AppKit sends Quit (including the Dock menu) to the application delegate
// before Tao sees applicationWillTerminate, which is too late to cancel.
#[cfg(target_os = "macos")]
pub fn install(app: &AppHandle) {
    use objc2::{
        ffi,
        runtime::{AnyObject, Imp, Sel},
        sel, MainThreadMarker,
    };
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
    use std::sync::OnceLock;
    static APP: OnceLock<AppHandle> = OnceLock::new();

    extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &NSApplication) -> Reply {
        if APP.get().is_some_and(request_review) {
            Reply::TerminateCancel
        } else {
            Reply::TerminateNow
        }
    }

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let application = NSApplication::sharedApplication(mtm);
    let Some(delegate) = application.delegate() else {
        return;
    };
    let object: &AnyObject = (*delegate).as_ref();
    let class = object.class();
    let selector = sel!(applicationShouldTerminate:);
    if class.instance_method(selector).is_some() {
        return;
    }
    let _ = APP.set(app.clone());
    type Handler = extern "C-unwind" fn(&AnyObject, Sel, &NSApplication) -> Reply;
    // SAFETY: add only the absent optional method, never replace Tao's handlers.
    // On 64-bit macOS the reply is NSUInteger (Q), followed by self, _cmd and sender.
    let installed = unsafe {
        ffi::class_addMethod(
            std::ptr::from_ref(class).cast_mut(),
            selector,
            std::mem::transmute::<Handler, Imp>(should_terminate),
            c"Q@:@".as_ptr(),
        )
    };
    if installed.as_bool() {
        // Refresh AppKit's cached list of optional delegate callbacks.
        application.setDelegate(Some(&delegate));
    }
}

#[tauri::command]
pub async fn confirm_document_close(
    window: tauri::WebviewWindow,
    title: String,
    detail: String,
    buttons: [String; 3],
) -> Result<&'static str, String> {
    let [save, discard, cancel] = buttons;
    #[cfg(target_os = "macos")]
    {
        use block2::RcBlock;
        use objc2::MainThreadMarker;
        use objc2_app_kit::{
            NSAlert, NSAlertFirstButtonReturn, NSAlertSecondButtonReturn, NSEventModifierFlags,
            NSWindow,
        };
        use objc2_foundation::NSString;
        use std::cell::Cell;

        let (send, receive) = tokio::sync::oneshot::channel();
        window
            .clone()
            .run_on_main_thread(move || {
                let Some(mtm) = MainThreadMarker::new() else {
                    return;
                };
                let Ok(pointer) = window.ns_window() else {
                    return;
                };
                // SAFETY: the live window belongs to Tauri and stays on the main thread.
                let Some(parent) = (unsafe { pointer.cast::<NSWindow>().as_ref() }) else {
                    return;
                };
                let alert = NSAlert::new(mtm);
                alert.setMessageText(&NSString::from_str(&title));
                alert.setInformativeText(&NSString::from_str(&detail));
                let _ = alert.addButtonWithTitle(&NSString::from_str(&save));
                // AppKit can't infer shortcuts from labels in a different language
                // from the system. Always bind Escape to the non-destructive choice.
                let no = alert.addButtonWithTitle(&NSString::from_str(&discard));
                no.setHasDestructiveAction(true);
                no.setKeyEquivalent(&NSString::from_str("d"));
                no.setKeyEquivalentModifierMask(NSEventModifierFlags::Command);
                let back = alert.addButtonWithTitle(&NSString::from_str(&cancel));
                back.setKeyEquivalent(&NSString::from_str("\u{1b}"));
                back.setKeyEquivalentModifierMask(NSEventModifierFlags::empty());

                let sender = Cell::new(Some(send));
                let completion = RcBlock::new(move |response: isize| {
                    let choice = if response == NSAlertFirstButtonReturn {
                        "save"
                    } else if response == NSAlertSecondButtonReturn {
                        "discard"
                    } else {
                        "cancel"
                    };
                    if let Some(tx) = sender.take() {
                        let _ = tx.send(choice);
                    }
                });
                alert.beginSheetModalForWindow_completionHandler(parent, Some(&completion));
            })
            .map_err(|error| error.to_string())?;
        Ok(receive.await.unwrap_or("cancel"))
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};
        let answer = window
            .dialog()
            .message(detail)
            .title(title)
            .buttons(MessageDialogButtons::YesNoCancelCustom(
                save.clone(),
                discard.clone(),
                cancel,
            ))
            .blocking_show_with_result();
        Ok(match answer {
            MessageDialogResult::Custom(text) if text == save => "save",
            MessageDialogResult::Custom(text) if text == discard => "discard",
            _ => "cancel",
        })
    }
}

#[cfg(test)]
#[test]
fn every_edited_window_is_reviewed_once() {
    let mut review = Review::default();
    assert_eq!(review.next("main"), None);
    review.edited.extend(["doc-1".to_owned(), "main".to_owned()]);
    assert_eq!(review.next("main").as_deref(), Some("main"));
    review.agreed.insert("main".into());
    assert_eq!(review.next("main").as_deref(), Some("doc-1"));
    review.agreed.insert("doc-1".into());
    assert_eq!(review.next("doc-1"), None);
}
