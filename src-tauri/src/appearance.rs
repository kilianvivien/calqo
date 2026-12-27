//! System appearance the web view cannot read reliably: the accent colour,
//! Reduce Transparency, Increase Contrast and Reduce Motion, plus the window
//! material drawn behind the title bar and side panels.

use serde::Serialize;
use tauri::{AppHandle, WebviewWindow};

#[derive(Serialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SystemAppearance {
    /// `#rrggbb`, or none when the platform has no accent colour.
    accent: Option<String>,
    reduce_transparency: bool,
    increase_contrast: bool,
    reduce_motion: bool,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn hex(red: f64, green: f64, blue: f64) -> String {
    let byte = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", byte(red), byte(green), byte(blue))
}

/// A system colour as `#rrggbb` in sRGB, the colour space of a project.
#[cfg(target_os = "macos")]
pub fn srgb_hex(color: &objc2_app_kit::NSColor) -> Option<String> {
    color
        .colorUsingColorSpace(&objc2_app_kit::NSColorSpace::sRGBColorSpace())
        .map(|color| {
            hex(
                color.redComponent(),
                color.greenComponent(),
                color.blueComponent(),
            )
        })
}

#[cfg(target_os = "macos")]
fn read() -> SystemAppearance {
    use objc2_app_kit::{NSColor, NSWorkspace};
    let accent = srgb_hex(&NSColor::controlAccentColor());
    let workspace = NSWorkspace::sharedWorkspace();
    SystemAppearance {
        accent,
        reduce_transparency: workspace.accessibilityDisplayShouldReduceTransparency(),
        increase_contrast: workspace.accessibilityDisplayShouldIncreaseContrast(),
        reduce_motion: workspace.accessibilityDisplayShouldReduceMotion(),
    }
}

/// AppKit colours must be read on the main thread. Tauri runs synchronous
/// commands there.
#[tauri::command]
pub fn system_appearance() -> SystemAppearance {
    #[cfg(target_os = "macos")]
    return read();
    #[cfg(not(target_os = "macos"))]
    SystemAppearance::default()
}

/// Draw the system sidebar material behind the web view. Returns whether the
/// window now has one, so the page only turns see-through when it does.
#[tauri::command]
pub fn set_window_material(window: WebviewWindow, enabled: bool) -> bool {
    #[cfg(target_os = "macos")]
    {
        use tauri::window::{Effect, EffectState, EffectsBuilder};
        let effects = enabled.then(|| {
            EffectsBuilder::new()
                .effect(Effect::Sidebar)
                .state(EffectState::FollowsWindowActiveState)
                .build()
        });
        let ready = window.set_effects(effects).is_ok() && enabled;
        if ready {
            // Only the web view turns see-through; the page paints its own
            // background whenever the material is off.
            let webview: &tauri::Webview = window.as_ref();
            if webview
                .set_background_color(Some(tauri::window::Color(0, 0, 0, 0)))
                .is_err()
            {
                return false;
            }
        }
        return ready;
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, enabled);
        false
    }
}

/// Tell the page whenever one of these settings changes while Calqo runs.
#[cfg(target_os = "macos")]
pub fn observe(app: &AppHandle) {
    use block2::RcBlock;
    use objc2_app_kit::{
        NSSystemColorsDidChangeNotification, NSWorkspace,
        NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification,
    };
    use objc2_foundation::{NSNotification, NSNotificationCenter, NSOperationQueue};
    use std::ptr::NonNull;
    use tauri::Emitter;

    let app = app.clone();
    let changed = RcBlock::new(move |_: NonNull<NSNotification>| {
        let _ = app.emit_to("main", "calqo-appearance", read());
    });
    let main = NSOperationQueue::mainQueue();
    // SAFETY: the names are AppKit constants and the block runs on the main
    // queue. Both observers live as long as the app.
    unsafe {
        let accessibility = NSWorkspace::sharedWorkspace()
            .notificationCenter()
            .addObserverForName_object_queue_usingBlock(
                Some(NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification),
                None,
                Some(&main),
                &changed,
            );
        let colors = NSNotificationCenter::defaultCenter()
            .addObserverForName_object_queue_usingBlock(
                Some(NSSystemColorsDidChangeNotification),
                None,
                Some(&main),
                &changed,
            );
        std::mem::forget((accessibility, colors));
    }
}

#[cfg(not(target_os = "macos"))]
pub fn observe(_app: &AppHandle) {}

#[cfg(test)]
#[test]
fn formats_accent_colors() {
    assert_eq!(hex(0.0, 0.478, 1.0), "#007aff");
    assert_eq!(hex(-0.2, 1.4, 0.5), "#00ff80");
}
