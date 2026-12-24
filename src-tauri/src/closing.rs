// Calqo has a single document window. Its close button applies to all tabs.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, RunEvent, WindowEvent};

static EDITED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn set_document_edited(window: tauri::WebviewWindow, edited: bool) -> tauri::Result<()> {
    EDITED.store(edited, Ordering::Release);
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
pub fn finish_quit(app: AppHandle) {
    EDITED.store(false, Ordering::Release);
    app.exit(0);
}

fn request_review(app: &AppHandle) -> bool {
    if !EDITED.load(Ordering::Acquire) {
        return false;
    }
    // A failed notification is not consent to discard an open document.
    if let Err(error) = app.emit_to("main", "calqo-review-close", ()) {
        eprintln!("Could not request close review: {error}");
    }
    true
}

pub fn handle_event(app: &AppHandle, event: &RunEvent) {
    match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if label == "main" && request_review(app) => api.prevent_close(),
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
