//! What Calqo adds to its application delegate: the Dock icon's menu, and
//! photos taken with an iPhone or iPad from the Insert menu.

use std::{collections::BTreeMap, sync::Mutex};
use tauri::AppHandle;

/// The Dock menu: its labels, and the exports of each window.
#[derive(Default)]
pub struct Menu {
    french: bool,
    recent_label: String,
    recent: Vec<String>,
    exports: BTreeMap<String, Vec<String>>,
}

static MENU: Mutex<Option<Menu>> = Mutex::new(None);
static PHOTOS: Mutex<Vec<Vec<u8>>> = Mutex::new(Vec::new());

fn edit(change: impl FnOnce(&mut Menu)) {
    change(MENU.lock().unwrap().get_or_insert_with(Menu::default));
}

pub fn localize(lang: &str, recent_label: &str, recent: &[String]) {
    edit(|menu| {
        menu.french = lang.starts_with("fr");
        menu.recent_label = recent_label.into();
        menu.recent = recent.iter().take(10).cloned().collect();
    });
}

pub fn release(window: &str) {
    edit(|menu| {
        menu.exports.remove(window);
    });
}

/// One line for each export of this window that is not finished.
#[tauri::command]
pub fn set_dock_exports(window: tauri::WebviewWindow, lines: Vec<String>) {
    edit(|menu| {
        if lines.is_empty() {
            menu.exports.remove(window.label());
        } else {
            menu.exports.insert(
                window.label().into(),
                lines.into_iter().take(6).collect(),
            );
        }
    });
}

/// The next photo from an iPhone or iPad, as JPEG or PNG. Empty when there is
/// none left.
#[tauri::command]
pub fn take_device_photo() -> tauri::ipc::Response {
    let mut photos = PHOTOS.lock().unwrap();
    tauri::ipc::Response::new(if photos.is_empty() {
        Vec::new()
    } else {
        photos.remove(0)
    })
}

/// A line of the Dock menu: what it says and what it does.
#[derive(Debug, PartialEq)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
enum Line {
    Item(String, String),
    /// Open Recent, with its files.
    Recent(String, Vec<(String, String)>),
    Separator,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn lines(menu: &Menu) -> Vec<Line> {
    let tr = |en: &str, fr: &str| String::from(if menu.french { fr } else { en });
    let mut out = Vec::new();
    for (window, exports) in &menu.exports {
        for title in exports {
            out.push(Line::Item(title.clone(), format!("{window}/file.exports")));
        }
    }
    if !out.is_empty() {
        out.push(Line::Separator);
    }
    out.push(Line::Item(tr("New", "Nouveau"), "file.new".into()));
    out.push(Line::Item(
        tr("New Window", "Nouvelle fenêtre"),
        "file.newWindow".into(),
    ));
    if !menu.recent.is_empty() {
        let files = menu
            .recent
            .iter()
            .enumerate()
            .map(|(index, name)| (name.clone(), format!("recent.{index}")))
            .collect();
        out.push(Line::Recent(menu.recent_label.clone(), files));
    }
    out
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use crate::windows;
    use objc2::{
        ffi,
        rc::Retained,
        runtime::{AnyClass, AnyObject, Bool, Imp, Sel},
        sel, MainThreadMarker,
    };
    use objc2_app_kit::{
        NSApplication, NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSMenu, NSMenuItem,
        NSMenuItemImportFromDeviceIdentifier, NSPasteboard, NSUserInterfaceItemIdentification,
    };
    use objc2_foundation::{NSDictionary, NSString};
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock,
    };

    static APP: OnceLock<AppHandle> = OnceLock::new();
    static CAN_INSERT: AtomicBool = AtomicBool::new(false);
    /// A photo is up to 48 megapixels; this is far more than one needs.
    const MAX_PHOTO: usize = 64 * 1024 * 1024;

    pub fn allow_photos(allowed: bool) {
        CAN_INSERT.store(allowed, Ordering::Release);
    }

    fn command_item(
        mtm: MainThreadMarker,
        target: &AnyObject,
        title: &str,
        command: &str,
    ) -> Retained<NSMenuItem> {
        let item = NSMenuItem::new(mtm);
        item.setTitle(&NSString::from_str(title));
        // SAFETY: `install` adds this method to the delegate, which lives as
        // long as the app. The command is a string, as `dock_item` expects.
        unsafe {
            item.setTarget(Some(target));
            item.setAction(Some(sel!(calqoDockItem:)));
            item.setRepresentedObject(Some(&NSString::from_str(command)));
        }
        item
    }

    extern "C-unwind" fn dock_menu(this: &AnyObject, _: Sel, _: &AnyObject) -> *mut NSMenu {
        let Some(mtm) = MainThreadMarker::new() else {
            return std::ptr::null_mut();
        };
        let menu = NSMenu::new(mtm);
        let mut listed = Vec::new();
        edit(|state| listed = lines(state));
        for line in listed {
            match line {
                Line::Item(title, command) => {
                    menu.addItem(&command_item(mtm, this, &title, &command))
                }
                Line::Recent(title, files) => {
                    let recent = NSMenu::new(mtm);
                    for (name, command) in files {
                        recent.addItem(&command_item(mtm, this, &name, &command));
                    }
                    let parent = NSMenuItem::new(mtm);
                    parent.setTitle(&NSString::from_str(&title));
                    parent.setSubmenu(Some(&recent));
                    menu.addItem(&parent);
                }
                Line::Separator => menu.addItem(&NSMenuItem::separatorItem(mtm)),
            }
        }
        Retained::autorelease_return(menu)
    }

    extern "C-unwind" fn dock_item(_: &AnyObject, _: Sel, item: &NSMenuItem) {
        let command = item
            .representedObject()
            .and_then(|object| object.downcast::<NSString>().ok())
            .map(|text| text.to_string());
        let (Some(app), Some(command)) = (APP.get(), command) else {
            return;
        };
        let (window, command) = match command.split_once('/') {
            Some((window, command)) => (window.to_owned(), command.to_owned()),
            None => (windows::front(app), command),
        };
        windows::show(app, &window);
        let _ = tauri::Emitter::emit_to(app, window, "calqo-menu", command);
    }

    /// AppKit asks who can take a photo before it offers the devices nearby.
    extern "C-unwind" fn valid_requestor(
        this: &AnyObject,
        _: Sel,
        send: Option<&NSString>,
        returned: Option<&NSString>,
    ) -> *const AnyObject {
        let image = send.is_none()
            && returned.is_some_and(|kind| {
                NSImage::imageTypes().iter().any(|known| &*known == kind)
            });
        if image && CAN_INSERT.load(Ordering::Acquire) {
            this
        } else {
            std::ptr::null()
        }
    }

    /// JPEG and PNG as they are, anything else (HEIC, TIFF, a scan) redrawn.
    fn photo(board: &NSPasteboard) -> Option<Vec<u8>> {
        for kind in ["public.jpeg", "public.png"] {
            if let Some(data) = board.dataForType(&NSString::from_str(kind)) {
                return Some(data.to_vec());
            }
        }
        let image = NSImage::initWithPasteboard(<NSImage as objc2::AnyThread>::alloc(), board)?;
        let tiff = image.TIFFRepresentation()?;
        let bitmap = NSBitmapImageRep::imageRepWithData(&tiff)?;
        // SAFETY: no properties are passed, so none can have a wrong type.
        let png = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        Some(png.to_vec())
    }

    extern "C-unwind" fn read_selection(_: &AnyObject, _: Sel, board: &NSPasteboard) -> Bool {
        let Some(bytes) = photo(board).filter(|bytes| bytes.len() <= MAX_PHOTO) else {
            return Bool::NO;
        };
        PHOTOS.lock().unwrap().push(bytes);
        if let Some(app) = APP.get() {
            windows::emit_front(app, "calqo-device-photo", ());
        }
        Bool::YES
    }

    /// Add the system's own item to the Insert menu. AppKit fills it with the
    /// devices nearby and what each can do. Runs after every rebuild.
    pub fn add_photo_item(insert: &str, after: &str, title: &str) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let Some(menu) = NSApplication::sharedApplication(mtm)
            .mainMenu()
            .and_then(|bar| bar.itemWithTitle(&NSString::from_str(insert)))
            .and_then(|item| item.submenu())
        else {
            return;
        };
        let item = NSMenuItem::new(mtm);
        item.setTitle(&NSString::from_str(title));
        // SAFETY: an AppKit constant, there since macOS 10.14.
        item.setIdentifier(Some(unsafe { NSMenuItemImportFromDeviceIdentifier }));
        let at = menu.indexOfItemWithTitle(&NSString::from_str(after));
        if at < 0 {
            menu.addItem(&item);
        } else {
            menu.insertItem_atIndex(&item, at + 1);
        }
    }

    pub fn install(app: &AppHandle) {
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        let application = NSApplication::sharedApplication(mtm);
        let Some(delegate) = application.delegate() else {
            return;
        };
        if APP.set(app.clone()).is_err() {
            return;
        }
        let object: &AnyObject = (*delegate).as_ref();
        let class = std::ptr::from_ref::<AnyClass>(object.class()).cast_mut();
        type Menu = extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> *mut NSMenu;
        type Item = extern "C-unwind" fn(&AnyObject, Sel, &NSMenuItem);
        type Requestor = extern "C-unwind" fn(
            &AnyObject,
            Sel,
            Option<&NSString>,
            Option<&NSString>,
        ) -> *const AnyObject;
        type Read = extern "C-unwind" fn(&AnyObject, Sel, &NSPasteboard) -> Bool;
        // `B` for a BOOL on Apple silicon, `c` on Intel.
        let read_types = if cfg!(target_arch = "aarch64") {
            c"B@:@"
        } else {
            c"c@:@"
        };
        // SAFETY: `class_addMethod` never replaces a method of the class. Each
        // function has the signature that its type string says.
        unsafe {
            ffi::class_addMethod(
                class,
                sel!(applicationDockMenu:),
                std::mem::transmute::<Menu, Imp>(dock_menu),
                c"@@:@".as_ptr(),
            );
            ffi::class_addMethod(
                class,
                sel!(calqoDockItem:),
                std::mem::transmute::<Item, Imp>(dock_item),
                c"v@:@".as_ptr(),
            );
            ffi::class_addMethod(
                class,
                sel!(validRequestorForSendType:returnType:),
                std::mem::transmute::<Requestor, Imp>(valid_requestor),
                c"@@:@@".as_ptr(),
            );
            ffi::class_addMethod(
                class,
                sel!(readSelectionFromPasteboard:),
                std::mem::transmute::<Read, Imp>(read_selection),
                read_types.as_ptr(),
            );
        }
        // Refresh AppKit's cached list of optional delegate callbacks.
        application.setDelegate(Some(&delegate));
    }
}

#[cfg(target_os = "macos")]
pub use mac::{add_photo_item, allow_photos, install};

#[cfg(not(target_os = "macos"))]
pub fn install(_app: &AppHandle) {}
#[cfg(not(target_os = "macos"))]
pub fn allow_photos(_allowed: bool) {}
#[cfg(not(target_os = "macos"))]
pub fn add_photo_item(_insert: &str, _after: &str, _title: &str) {}

#[cfg(test)]
#[test]
fn exports_come_first_and_open_their_own_window() {
    let mut menu = Menu {
        french: true,
        recent_label: "Ouvrir un élément récent".into(),
        recent: vec!["Affiche.calqo".into()],
        ..Default::default()
    };
    menu.exports
        .insert("doc-1".into(), vec!["Story · MP4".into()]);
    let listed = lines(&menu);
    assert_eq!(
        listed[0],
        Line::Item("Story · MP4".into(), "doc-1/file.exports".into())
    );
    assert_eq!(listed[1], Line::Separator);
    assert_eq!(listed[2], Line::Item("Nouveau".into(), "file.new".into()));
    assert_eq!(
        listed[4],
        Line::Recent(
            "Ouvrir un élément récent".into(),
            vec![("Affiche.calqo".into(), "recent.0".into())]
        )
    );
    assert_eq!(lines(&Menu::default()).len(), 2);
}
