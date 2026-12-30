//! Offer to move Calqo to Applications when it runs from the disk image or
//! from the read-only copy macOS makes of a downloaded app. Updates cannot be
//! installed from either place.

use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::process::Command;

/// The `.app` that contains an executable.
fn bundle(executable: &Path) -> Option<PathBuf> {
    executable
        .ancestors()
        .find(|path| path.extension().is_some_and(|ext| ext == "app"))
        .map(Path::to_path_buf)
}

fn is_temporary(bundle: &Path) -> bool {
    bundle.starts_with("/Volumes")
        || bundle
            .components()
            .any(|part| part.as_os_str() == "AppTranslocation")
}

/// Copy next to the destination first, so a failed copy never leaves half an
/// app and an existing copy is only replaced by a complete one.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn install(
    source: &Path,
    target: &Path,
    replace: bool,
    copy: impl Fn(&Path, &Path) -> Result<(), String>,
) -> Result<(), String> {
    if target.exists() && !replace {
        return Err("exists".into());
    }
    let staged = target.with_extension("app.new");
    let backup = target.with_extension("app.old");
    let _ = std::fs::remove_dir_all(&staged);
    if let Err(error) = copy(source, &staged) {
        let _ = std::fs::remove_dir_all(&staged);
        return Err(error);
    }
    let replaced = target.exists();
    if replaced {
        let _ = std::fs::remove_dir_all(&backup);
        std::fs::rename(target, &backup).map_err(|e| e.to_string())?;
    }
    if let Err(error) = std::fs::rename(&staged, target) {
        if replaced {
            let _ = std::fs::rename(&backup, target);
        }
        let _ = std::fs::remove_dir_all(&staged);
        return Err(error.to_string());
    }
    let _ = std::fs::remove_dir_all(&backup);
    Ok(())
}

#[tauri::command]
pub fn needs_relocation() -> bool {
    cfg!(all(target_os = "macos", not(debug_assertions)))
        && std::env::current_exe()
            .ok()
            .and_then(|path| bundle(&path))
            .is_some_and(|path| is_temporary(&path))
}

/// Copy the app to Applications and open the copy. The page saves open work
/// before calling this. `exists` asks it to confirm a replacement.
#[tauri::command(async)]
pub fn move_to_applications(app: tauri::AppHandle, replace: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let source = std::env::current_exe()
            .ok()
            .and_then(|path| bundle(&path))
            .filter(|path| is_temporary(path))
            .ok_or("Calqo is already installed")?;
        let target = Path::new("/Applications").join("Calqo.app");
        install(&source, &target, replace, |from, to| {
            let status = Command::new("/usr/bin/ditto")
                .args([from, to])
                .status()
                .map_err(|e| e.to_string())?;
            status
                .success()
                .then_some(())
                .ok_or_else(|| "Could not copy Calqo".to_string())
        })?;
        // `-n` opens the new copy although this one is still running.
        Command::new("/usr/bin/open")
            .arg("-n")
            .arg(&target)
            .spawn()
            .map_err(|e| e.to_string())?;
        crate::closing::agree(&app, &crate::windows::front(&app));
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, replace);
        Err("Unsupported".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_temporary_locations() {
        let exe = |path: &str| bundle(Path::new(path)).unwrap();
        assert!(is_temporary(&exe(
            "/Volumes/Calqo/Calqo.app/Contents/MacOS/calqo"
        )));
        assert!(is_temporary(&exe(
            "/private/var/folders/x/T/AppTranslocation/1/d/Calqo.app/Contents/MacOS/calqo"
        )));
        assert!(!is_temporary(&exe(
            "/Applications/Calqo.app/Contents/MacOS/calqo"
        )));
        assert!(bundle(Path::new("/usr/bin/calqo")).is_none());
    }

    #[test]
    fn keeps_the_installed_copy_when_a_copy_fails() {
        let root = std::env::temp_dir().join(format!("calqo-move-{:x}", rand::random::<u64>()));
        let target = root.join("Calqo.app");
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("version"), "old").unwrap();
        let copy = |_: &Path, to: &Path| {
            std::fs::create_dir_all(to).unwrap();
            std::fs::write(to.join("version"), "new").map_err(|e| e.to_string())
        };
        let read = || std::fs::read_to_string(target.join("version")).unwrap();
        assert_eq!(
            install(&root, &target, false, copy),
            Err("exists".to_string())
        );
        assert!(install(&root, &target, true, |_, _| Err("disk full".into())).is_err());
        assert_eq!(read(), "old");
        install(&root, &target, true, copy).unwrap();
        assert_eq!(read(), "new");
        assert_eq!(std::fs::read_dir(&root).unwrap().count(), 1);
        std::fs::remove_dir_all(root).unwrap();
    }
}
