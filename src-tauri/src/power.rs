//! Whether the Mac asks apps to do less: Low Power Mode, or a Mac that runs hot.

use tauri::AppHandle;

#[cfg(target_os = "macos")]
fn read() -> bool {
    use objc2_foundation::{NSProcessInfo, NSProcessInfoThermalState};
    let process = NSProcessInfo::processInfo();
    process.isLowPowerModeEnabled()
        || process.thermalState().0 >= NSProcessInfoThermalState::Serious.0
}

#[tauri::command]
pub fn saving_power() -> bool {
    #[cfg(target_os = "macos")]
    return read();
    #[cfg(not(target_os = "macos"))]
    false
}

/// Tell the page whenever this changes while Calqo runs.
#[cfg(target_os = "macos")]
pub fn observe(app: &AppHandle) {
    use block2::RcBlock;
    use objc2_foundation::{
        NSNotification, NSNotificationCenter, NSOperationQueue,
        NSProcessInfoPowerStateDidChangeNotification,
        NSProcessInfoThermalStateDidChangeNotification,
    };
    use std::ptr::NonNull;
    use tauri::Emitter;

    // macOS only reports heat after it was read once.
    read();
    let app = app.clone();
    let changed = RcBlock::new(move |_: NonNull<NSNotification>| {
        let _ = app.emit_to("main", "calqo-power", read());
    });
    // SAFETY: the names are Foundation constants and the block runs on the main
    // queue. Both observers live as long as the app.
    unsafe {
        for name in [
            NSProcessInfoPowerStateDidChangeNotification,
            NSProcessInfoThermalStateDidChangeNotification,
        ] {
            let observer = NSNotificationCenter::defaultCenter()
                .addObserverForName_object_queue_usingBlock(
                    Some(name),
                    None,
                    Some(&NSOperationQueue::mainQueue()),
                    &changed,
                );
            std::mem::forget(observer);
        }
    }
}

#[cfg(not(target_os = "macos"))]
pub fn observe(_app: &AppHandle) {}
