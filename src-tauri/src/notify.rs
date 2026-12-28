//! Tell the person that a long export ended while they were in another app.

#[cfg(target_os = "macos")]
mod mac {
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSBundle, NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
        UNUserNotificationCenter,
    };
    use std::sync::Mutex;
    use tokio::sync::oneshot;

    /// The notification center raises an exception outside an app bundle, as in
    /// `tauri dev`.
    fn center() -> Option<objc2::rc::Retained<UNUserNotificationCenter>> {
        NSBundle::mainBundle().bundleIdentifier()?;
        Some(UNUserNotificationCenter::currentNotificationCenter())
    }

    /// Asks once; macOS remembers the answer.
    pub fn allow(done: oneshot::Sender<bool>) {
        let Some(center) = center() else {
            let _ = done.send(false);
            return;
        };
        let done = Mutex::new(Some(done));
        let answer = RcBlock::new(move |granted: Bool, _: *mut NSError| {
            if let Some(done) = done.lock().unwrap().take() {
                let _ = done.send(granted.as_bool());
            }
        });
        center.requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &answer,
        );
    }

    pub fn show(title: &str, body: &str, done: oneshot::Sender<bool>) {
        let Some(center) = center() else {
            let _ = done.send(false);
            return;
        };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        // One name, so a new notification takes the place of the last.
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str("calqo-export"),
            &content,
            None,
        );
        let done = Mutex::new(Some(done));
        let added = RcBlock::new(move |error: *mut NSError| {
            if let Some(done) = done.lock().unwrap().take() {
                let _ = done.send(error.is_null());
            }
        });
        center.addNotificationRequest_withCompletionHandler(&request, Some(&added));
    }
}

/// Whether notifications are allowed. Shows the question of macOS the first time.
#[tauri::command]
pub async fn allow_notifications() -> bool {
    #[cfg(target_os = "macos")]
    {
        let (done, answer) = tokio::sync::oneshot::channel();
        mac::allow(done);
        answer.await.unwrap_or(false)
    }
    #[cfg(not(target_os = "macos"))]
    false
}

/// Shows a notification. When macOS does not take it, the Dock icon bounces.
#[tauri::command]
pub async fn notify(window: tauri::WebviewWindow, title: String, body: String) {
    #[cfg(target_os = "macos")]
    let shown = {
        let (allowed, may) = tokio::sync::oneshot::channel();
        mac::allow(allowed);
        if may.await.unwrap_or(false) {
            let (done, added) = tokio::sync::oneshot::channel();
            mac::show(&title, &body, done);
            added.await.unwrap_or(false)
        } else {
            false
        }
    };
    #[cfg(not(target_os = "macos"))]
    let shown = {
        let _ = (title, body);
        false
    };
    if !shown {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}
