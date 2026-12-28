//! Keep macOS from napping Calqo, or putting an idle Mac to sleep, while a long
//! export runs behind other windows. The display can still turn off.

use std::{collections::BTreeSet, sync::Mutex};

#[cfg(target_os = "macos")]
mod mac {
    use objc2::{
        rc::Retained,
        runtime::{NSObjectProtocol, ProtocolObject},
    };
    use objc2_foundation::{NSActivityOptions, NSProcessInfo, NSString};
    use std::cell::RefCell;

    type Activity = Retained<ProtocolObject<dyn NSObjectProtocol>>;

    thread_local! {
        /// Only touched on the main thread, where synchronous commands run.
        static CURRENT: RefCell<Option<Activity>> = const { RefCell::new(None) };
    }

    pub fn set(busy: bool) {
        CURRENT.with_borrow_mut(|current| {
            if busy == current.is_some() {
                return;
            }
            let process = NSProcessInfo::processInfo();
            match current.take() {
                // SAFETY: the token comes from `beginActivityWithOptions` below
                // and is ended once.
                Some(activity) => unsafe { process.endActivity(&activity) },
                None => {
                    *current = Some(process.beginActivityWithOptions_reason(
                        NSActivityOptions::UserInitiated,
                        &NSString::from_str("Exporting"),
                    ));
                }
            }
        });
    }
}

/// Windows with long work.
static BUSY: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

fn set(window: &str, busy: bool) {
    let mut windows = BUSY.lock().unwrap();
    if busy {
        windows.insert(window.into());
    } else {
        windows.remove(window);
    }
    #[cfg(target_os = "macos")]
    mac::set(!windows.is_empty());
}

pub fn release(window: &str) {
    set(window, false);
}

#[tauri::command]
pub fn set_busy(window: tauri::WebviewWindow, busy: bool) {
    set(window.label(), busy);
}
