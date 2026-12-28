mod activity;
mod agents;
mod appearance;
mod apple_fm;
mod secrets;
// The desktop shell is intentionally thin: the .calqo document is the source of
// truth and all rendering/export happens in the web frontend. The Rust side wires
// up the native macOS menu bar (so it has the standard App/Edit/Window submenus,
// predefined items, and a native About) and system-font discovery. Menu
// selections are emitted into the webview so React still owns command behavior.
mod closing;
mod color_sampler;
mod dock;
mod documents;
mod finder;
mod gestures;
mod mcp;
mod models;
mod notify;
mod pasteboard;
mod power;
mod relocate;
mod sharing;
mod video;
mod vision;
mod windows;

use std::collections::HashMap;
use tauri::{
    menu::{
        AboutMetadata, CheckMenuItem, Menu, MenuBuilder, MenuItem, MenuItemKind,
        PredefinedMenuItem, SubmenuBuilder,
    },
    AppHandle, Runtime, WebviewWindow,
};

/// Custom menu item ids that map 1:1 to the web `AppCommandId`s in
/// `src/app/commands/appCommands.ts`. Selecting one emits `calqo-menu` to the
/// webview, where the command router runs it. Predefined items (About, Services,
/// Hide, Quit, Minimize, Zoom, Full Screen) are handled natively and never appear
/// here. Keep this list in sync with the submenus built in `build_menu`.
const APP_COMMAND_IDS: &[&str] = &[
    "app.settings",
    "app.checkUpdates",
    "file.new",
    "file.newWindow",
    "file.versions",
    "file.open",
    "file.save",
    "file.saveAs",
    "file.saveAsStarter",
    "file.export",
    "file.openDesign",
    "file.placeDesign",
    "file.exportEditable",
    "file.share",
    "file.campaign",
    "file.media",
    "file.close",
    "edit.undo",
    "edit.redo",
    "edit.cut",
    "edit.copy",
    "edit.paste",
    "edit.copyStyle",
    "edit.pasteStyle",
    "edit.pasteStyleParts",
    "edit.selectAll",
    "edit.duplicate",
    "edit.delete",
    "insert.brush",
    "insert.pen",
    "insert.rect",
    "insert.ellipse",
    "insert.line",
    "insert.arrow",
    "insert.triangle",
    "insert.diamond",
    "insert.badge",
    "insert.star",
    "insert.emoji",
    "insert.text",
    "insert.list",
    "insert.image",
    "insert.generateImage",
    "insert.imageFromClipboard",
    "insert.svg",
    "insert.qr",
    "insert.chart",
    "insert.counter",
    "insert.brushes",
    "object.group",
    "object.ungroup",
    "object.lock",
    "object.unlock",
    "object.hide",
    "object.show",
    "object.alignLeft",
    "object.alignCenterH",
    "object.alignRight",
    "object.alignTop",
    "object.alignMiddle",
    "object.alignBottom",
    "object.distributeH",
    "object.distributeV",
    "object.designTheme",
    "object.motionTheme",
    "object.forward",
    "object.backward",
    "object.front",
    "object.back",
    "window.moveTab",
    "window.playback",
    "view.zoomIn",
    "view.zoomOut",
    "view.palette",
    "view.review",
    "view.overview",
    "view.fit",
    "view.toggleSnap",
    "view.animate",
    "view.play",
    "view.theme",
    "ai.design",
    "ai.translate",
    "ai.toggleAgentDrawing",
    "window.shortcuts",
    "help.welcome",
    "help.github",
    "help.diagnostics",
];

/// Pick the English or French label for the current menu language. The web i18n
/// store is the source of truth for the app language; it pushes the resolved
/// locale to Rust via `set_menu_locale`, which rebuilds the menu. Predefined items
/// default to the macOS/app-bundle language, so we pass explicit text variants to
/// keep the whole bar following the in-app locale.
fn tr(lang: &str, en: &'static str, fr: &'static str) -> &'static str {
    if lang == "fr" {
        fr
    } else {
        en
    }
}

fn about_metadata(lang: &str) -> AboutMetadata<'static> {
    AboutMetadata {
        name: Some("Calqo".into()),
        version: Some(env!("CARGO_PKG_VERSION").into()),
        short_version: Some(format!(
            "{}.{}",
            env!("CARGO_PKG_VERSION_MAJOR"),
            env!("CARGO_PKG_VERSION_MINOR")
        )),
        authors: Some(vec!["Calqo contributors".into()]),
        comments: Some(
            tr(
                lang,
                "A simple, glass-native social visual maker",
                "Un créateur de visuels sociaux, simple et tout en verre",
            )
            .into(),
        ),
        license: Some("MIT".into()),
        copyright: Some("MIT licence Kilian Vivien".into()),
        ..Default::default()
    }
}

fn item<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    label: &str,
    accelerator: Option<&str>,
) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, id, label, true, accelerator)
}

fn check_item<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    label: &str,
    checked: bool,
) -> tauri::Result<CheckMenuItem<R>> {
    CheckMenuItem::with_id(app, id, label, true, checked, None::<&str>)
}

fn build_menu<R: Runtime>(
    app: &AppHandle<R>,
    lang: &str,
    recent: &[String],
    recent_labels: [&str; 2],
) -> tauri::Result<Menu<R>> {
    let app_menu = SubmenuBuilder::new(app, "Calqo")
        .item(&PredefinedMenuItem::about(
            app,
            Some(tr(lang, "About Calqo", "À propos de Calqo")),
            Some(about_metadata(lang)),
        )?)
        .separator()
        .item(&item(
            app,
            "app.checkUpdates",
            tr(lang, "Check for Updates…", "Rechercher les mises à jour…"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "app.settings",
            tr(lang, "Settings…", "Réglages…"),
            Some("CmdOrCtrl+,"),
        )?)
        .separator()
        .services_with_text(tr(lang, "Services", "Services"))
        .separator()
        .hide_with_text(tr(lang, "Hide Calqo", "Masquer Calqo"))
        .hide_others_with_text(tr(lang, "Hide Others", "Masquer les autres"))
        .show_all_with_text(tr(lang, "Show All", "Tout afficher"))
        .separator()
        .quit_with_text(tr(lang, "Quit Calqo", "Quitter Calqo"))
        .build()?;

    let mut history = SubmenuBuilder::new(app, recent_labels[0]).enabled(!recent.is_empty());
    for (index, label) in recent.iter().take(10).enumerate() {
        history = history.item(&item(app, &format!("recent.{index}"), label, None)?);
    }
    let history = history
        .separator()
        .item(&item(app, "recent.clear", recent_labels[1], None)?)
        .build()?;
    let file_menu = SubmenuBuilder::new(app, tr(lang, "File", "Fichier"))
        .item(&item(
            app,
            "file.new",
            tr(lang, "New", "Nouveau"),
            Some("CmdOrCtrl+N"),
        )?)
        .item(&item(
            app,
            "file.newWindow",
            tr(lang, "New Window", "Nouvelle fenêtre"),
            Some("CmdOrCtrl+Shift+N"),
        )?)
        .item(&item(
            app,
            "file.open",
            tr(lang, "Open…", "Ouvrir…"),
            Some("CmdOrCtrl+O"),
        )?)
        .item(&history)
        .separator()
        .item(&item(
            app,
            "file.save",
            tr(lang, "Save", "Enregistrer"),
            Some("CmdOrCtrl+S"),
        )?)
        .item(&item(
            app,
            "file.saveAs",
            tr(lang, "Save As…", "Enregistrer sous…"),
            Some("CmdOrCtrl+Shift+S"),
        )?)
        .item(&item(
            app,
            "file.saveAsStarter",
            tr(lang, "Save as Template", "Enregistrer comme modèle"),
            None,
        )?)
        .item(&item(
            app,
            "file.versions",
            tr(lang, "Versions…", "Versions…"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "file.openDesign",
            tr(lang, "Open Design File…", "Ouvrir un fichier de design…"),
            Some("CmdOrCtrl+Alt+O"),
        )?)
        .item(&item(
            app,
            "file.placeDesign",
            tr(
                lang,
                "Add Design File to Artboard…",
                "Ajouter un fichier au plan de travail…",
            ),
            None,
        )?)
        .item(&item(
            app,
            "file.exportEditable",
            tr(lang, "Export for Editing…", "Exporter pour modification…"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "file.export",
            tr(lang, "Export…", "Exporter…"),
            Some("CmdOrCtrl+E"),
        )?)
        .item(&item(
            app,
            "file.share",
            tr(lang, "Share", "Partager"),
            Some("CmdOrCtrl+Shift+E"),
        )?)
        .separator()
        .item(&item(
            app,
            "file.campaign",
            tr(lang, "Campaign…", "Campagne…"),
            None,
        )?)
        .item(&item(
            app,
            "file.media",
            tr(lang, "Media and Fonts…", "Médias et polices…"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "file.close",
            tr(lang, "Close", "Fermer"),
            Some("CmdOrCtrl+W"),
        )?)
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, tr(lang, "Edit", "Édition"))
        .item(&item(
            app,
            "edit.undo",
            tr(lang, "Undo", "Annuler"),
            Some("CmdOrCtrl+Z"),
        )?)
        .item(&item(
            app,
            "edit.redo",
            tr(lang, "Redo", "Rétablir"),
            Some("CmdOrCtrl+Shift+Z"),
        )?)
        .separator()
        // Calqo's copy/paste/select-all act on canvas layers, not OS text, so they
        // are custom items routed to the web command router (not predefined).
        .item(&item(
            app,
            "edit.cut",
            tr(lang, "Cut", "Couper"),
            Some("CmdOrCtrl+X"),
        )?)
        .item(&item(
            app,
            "edit.copy",
            tr(lang, "Copy", "Copier"),
            Some("CmdOrCtrl+C"),
        )?)
        .item(&item(
            app,
            "edit.paste",
            tr(lang, "Paste", "Coller"),
            Some("CmdOrCtrl+V"),
        )?)
        .item(&item(
            app,
            "edit.copyStyle",
            tr(lang, "Copy Style", "Copier le style"),
            Some("CmdOrCtrl+Alt+C"),
        )?)
        .item(&item(
            app,
            "edit.pasteStyle",
            tr(lang, "Paste Style", "Coller le style"),
            Some("CmdOrCtrl+Alt+V"),
        )?)
        .item(&item(
            app,
            "edit.pasteStyleParts",
            tr(lang, "Paste Part of Style…", "Coller une partie du style…"),
            None,
        )?)
        .item(&item(
            app,
            "edit.selectAll",
            tr(lang, "Select All", "Tout sélectionner"),
            Some("CmdOrCtrl+A"),
        )?)
        .separator()
        .item(&item(
            app,
            "edit.duplicate",
            tr(lang, "Duplicate", "Dupliquer"),
            Some("CmdOrCtrl+D"),
        )?)
        .item(&item(
            app,
            "edit.delete",
            tr(lang, "Delete", "Supprimer"),
            Some("Delete"),
        )?)
        .build()?;

    let insert_menu = SubmenuBuilder::new(app, tr(lang, INSERT.0, INSERT.1))
        .item(&item(
            app,
            "insert.brush",
            tr(lang, "Brush", "Pinceau"),
            None,
        )?)
        .item(&item(app, "insert.pen", tr(lang, "Pen", "Plume"), None)?)
        .separator()
        .item(&item(
            app,
            "insert.rect",
            tr(lang, "Rectangle", "Rectangle"),
            None,
        )?)
        .item(&item(
            app,
            "insert.ellipse",
            tr(lang, "Ellipse", "Ellipse"),
            None,
        )?)
        .item(&item(app, "insert.line", tr(lang, "Line", "Ligne"), None)?)
        .item(&item(
            app,
            "insert.arrow",
            tr(lang, "Arrow", "Flèche"),
            None,
        )?)
        .item(&item(
            app,
            "insert.triangle",
            tr(lang, "Triangle", "Triangle"),
            None,
        )?)
        .item(&item(
            app,
            "insert.diamond",
            tr(lang, "Diamond", "Losange"),
            None,
        )?)
        .item(&item(
            app,
            "insert.badge",
            tr(lang, "Badge", "Badge"),
            None,
        )?)
        .item(&item(app, "insert.star", tr(lang, "Star", "Étoile"), None)?)
        .item(&item(
            app,
            "insert.emoji",
            tr(lang, "Emoji", "Emoji"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "insert.text",
            tr(lang, "Text", "Texte"),
            Some("T"),
        )?)
        .item(&item(
            app,
            "insert.list",
            tr(lang, "List", "Liste"),
            Some("Shift+L"),
        )?)
        .item(&item(
            app,
            "insert.image",
            tr(lang, "Image", "Image"),
            Some("I"),
        )?)
        .item(&item(
            app,
            "insert.generateImage",
            tr(lang, "Generate an Image…", "Générer une image…"),
            None,
        )?)
        .item(&item(
            app,
            "insert.imageFromClipboard",
            tr(lang, IMAGE_FROM_CLIPBOARD.0, IMAGE_FROM_CLIPBOARD.1),
            None,
        )?)
        .item(&item(app, "insert.svg", tr(lang, "SVG", "SVG"), None)?)
        .item(&item(
            app,
            "insert.qr",
            tr(lang, "QR Code…", "QR code…"),
            None,
        )?)
        .item(&item(app, "insert.chart", tr(lang, "Chart", "Graphique"), None)?)
        .item(&item(
            app,
            "insert.counter",
            tr(lang, "Counter", "Compteur"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "insert.brushes",
            tr(lang, "My Brushes…", "Mes pinceaux…"),
            None,
        )?)
        .build()?;

    let align_menu = SubmenuBuilder::new(app, tr(lang, "Align", "Aligner"))
        .item(&item(
            app,
            "object.alignLeft",
            tr(lang, "Align Left", "Aligner à gauche"),
            None,
        )?)
        .item(&item(
            app,
            "object.alignCenterH",
            tr(lang, "Center Horizontally", "Centrer horizontalement"),
            None,
        )?)
        .item(&item(
            app,
            "object.alignRight",
            tr(lang, "Align Right", "Aligner à droite"),
            None,
        )?)
        .item(&item(
            app,
            "object.alignTop",
            tr(lang, "Align Top", "Aligner en haut"),
            None,
        )?)
        .item(&item(
            app,
            "object.alignMiddle",
            tr(lang, "Center Vertically", "Centrer verticalement"),
            None,
        )?)
        .item(&item(
            app,
            "object.alignBottom",
            tr(lang, "Align Bottom", "Aligner en bas"),
            None,
        )?)
        .separator()
        .item(&item(
            app,
            "object.distributeH",
            tr(lang, "Distribute Horizontally", "Répartir horizontalement"),
            None,
        )?)
        .item(&item(
            app,
            "object.distributeV",
            tr(lang, "Distribute Vertically", "Répartir verticalement"),
            None,
        )?)
        .build()?;
    let arrange_menu = SubmenuBuilder::new(app, tr(lang, "Arrange", "Disposition"))
        .item(&item(
            app,
            "object.forward",
            tr(lang, "Bring Forward", "Avancer"),
            Some("]"),
        )?)
        .item(&item(
            app,
            "object.backward",
            tr(lang, "Send Backward", "Reculer"),
            Some("["),
        )?)
        .item(&item(
            app,
            "object.front",
            tr(lang, "Bring to Front", "Premier plan"),
            Some("CmdOrCtrl+]"),
        )?)
        .item(&item(
            app,
            "object.back",
            tr(lang, "Send to Back", "Arrière-plan"),
            Some("CmdOrCtrl+["),
        )?)
        .build()?;

    let object_menu = SubmenuBuilder::new(app, tr(lang, "Object", "Objet"))
        .item(&item(
            app,
            "object.group",
            tr(lang, "Group", "Grouper"),
            Some("CmdOrCtrl+G"),
        )?)
        .item(&item(
            app,
            "object.ungroup",
            tr(lang, "Ungroup", "Dégrouper"),
            Some("CmdOrCtrl+Shift+G"),
        )?)
        .separator()
        .item(&item(
            app,
            "object.lock",
            tr(lang, "Lock", "Verrouiller"),
            None,
        )?)
        .item(&item(
            app,
            "object.unlock",
            tr(lang, "Unlock", "Déverrouiller"),
            None,
        )?)
        .item(&item(
            app,
            "object.hide",
            tr(lang, "Hide", "Masquer"),
            None,
        )?)
        .item(&item(
            app,
            "object.show",
            tr(lang, "Show", "Afficher"),
            None,
        )?)
        .separator()
        .item(&align_menu)
        .item(&arrange_menu)
        .separator()
        .item(&item(
            app,
            "object.designTheme",
            tr(lang, "Design Theme…", "Thème de design…"),
            None,
        )?)
        .item(&item(
            app,
            "object.motionTheme",
            tr(lang, "Animation Theme…", "Thème d’animation…"),
            None,
        )?)
        .build()?;

    let view_menu = SubmenuBuilder::new(app, tr(lang, "View", "Affichage"))
        .item(&item(
            app,
            "view.zoomIn",
            tr(lang, "Zoom In", "Zoom avant"),
            Some("CmdOrCtrl+="),
        )?)
        .item(&item(
            app,
            "view.zoomOut",
            tr(lang, "Zoom Out", "Zoom arrière"),
            Some("CmdOrCtrl+-"),
        )?)
        .item(&item(
            app,
            "view.palette",
            tr(lang, "Find Anything…", "Tout rechercher…"),
            Some("CmdOrCtrl+K"),
        )?)
        .separator()
        .item(&item(
            app,
            "view.review",
            tr(lang, "Review", "Vérifier"),
            None,
        )?)
        .item(&item(
            app,
            "view.overview",
            tr(lang, "All Artboards", "Tous les plans de travail"),
            None,
        )?)
        .item(&item(
            app,
            "view.fit",
            tr(lang, "Fit to Screen", "Ajuster à l’écran"),
            Some("CmdOrCtrl+0"),
        )?)
        .separator()
        .item(&check_item(
            app,
            "view.toggleSnap",
            tr(lang, "Snap to Guides", "Aligner sur les repères"),
            true,
        )?)
        .separator()
        .item(&check_item(
            app,
            "view.animate",
            tr(lang, "Animate", "Animer"),
            false,
        )?)
        .item(&item(
            app,
            "view.play",
            tr(
                lang,
                "Play or Pause Animation",
                "Lire ou suspendre l’animation",
            ),
            None,
        )?)
        .separator()
        .item(&check_item(
            app,
            "view.theme",
            tr(lang, "Dark Appearance", "Apparence sombre"),
            false,
        )?)
        .separator()
        .fullscreen_with_text(tr(
            lang,
            "Toggle Full Screen",
            "Activer/Désactiver le plein écran",
        ))
        .build()?;

    let ai_menu = SubmenuBuilder::new(app, tr(lang, "AI", "IA"))
        .item(&item(
            app,
            "ai.design",
            tr(
                lang,
                "Create or Edit with AI…",
                "Créer ou modifier avec l’IA…",
            ),
            None,
        )?)
        .item(&item(
            app,
            "ai.translate",
            tr(lang, "Translate…", "Traduire…"),
            None,
        )?)
        .separator()
        .item(&check_item(
            app,
            "ai.toggleAgentDrawing",
            tr(lang, "Enable Agent Drawing", "Activer le dessin par agent"),
            false,
        )?)
        .build()?;

    let window_menu = SubmenuBuilder::new(app, tr(lang, WINDOW.0, WINDOW.1))
        .minimize_with_text(tr(lang, "Minimize", "Réduire"))
        .maximize_with_text(tr(lang, "Zoom", "Agrandir/Réduire"))
        .separator()
        .item(&item(
            app,
            "window.moveTab",
            tr(
                lang,
                "Move Tab to New Window",
                "Déplacer l’onglet vers une nouvelle fenêtre",
            ),
            None,
        )?)
        .item(&item(
            app,
            "window.playback",
            tr(lang, "Playback Window", "Fenêtre de lecture"),
            None,
        )?)
        .separator()
        .bring_all_to_front_with_text(tr(
            lang,
            "Bring All to Front",
            "Tout ramener au premier plan",
        ))
        .build()?;

    let help_menu = SubmenuBuilder::new(app, tr(lang, "Help", "Aide"))
        .item(&item(
            app,
            "help.welcome",
            tr(lang, "Welcome Tour", "Visite guidée"),
            None,
        )?)
        .item(&item(
            app,
            "help.github",
            tr(lang, "Calqo on GitHub", "Calqo sur GitHub"),
            None,
        )?)
        .item(&item(
            app,
            "window.shortcuts",
            tr(lang, "Keyboard Shortcuts", "Raccourcis clavier"),
            Some("?"),
        )?)
        .separator()
        .item(&item(
            app,
            "help.diagnostics",
            tr(lang, "Diagnostics", "Diagnostic"),
            None,
        )?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_menu)
        .item(&file_menu)
        .item(&edit_menu)
        .item(&insert_menu)
        .item(&object_menu)
        .item(&view_menu)
        .item(&ai_menu)
        .item(&window_menu)
        .item(&help_menu)
        .build()
}

const INSERT: (&str, &str) = ("Insert", "Insérer");
const IMAGE_FROM_CLIPBOARD: (&str, &str) =
    ("Image from Clipboard", "Image depuis le presse-papiers");

/// Show the menu, with what only AppKit can add: the photo item, and the list of
/// open windows. On the main thread.
fn use_menu(app: &AppHandle, menu: Menu<tauri::Wry>, lang: &str) -> tauri::Result<()> {
    app.set_menu(menu)?;
    dock::add_photo_item(
        tr(lang, INSERT.0, INSERT.1),
        tr(lang, IMAGE_FROM_CLIPBOARD.0, IMAGE_FROM_CLIPBOARD.1),
        tr(
            lang,
            "Import from iPhone or iPad",
            "Importer depuis un iPhone ou un iPad",
        ),
    );
    #[cfg(target_os = "macos")]
    if let Some(menu) = app.menu() {
        for kind in menu.items()? {
            if let MenuItemKind::Submenu(submenu) = kind {
                if submenu.text()? == tr(lang, WINDOW.0, WINDOW.1) {
                    submenu.set_as_windows_menu_for_nsapp()?;
                }
            }
        }
    }
    Ok(())
}
const WINDOW: (&str, &str) = ("Window", "Fenêtre");

/// Rebuild the native menu in the given language. Called by the web i18n store
/// (the source of truth for the app language) whenever the resolved locale
/// changes. Rebuilding resets every item to enabled, so the web re-applies state
/// via `set_menu_enabled` afterwards. Only the front window does: the others
/// send their state when they come to the front (`calqo-front`).
#[tauri::command]
fn set_menu_locale(
    app: AppHandle,
    window: WebviewWindow,
    locale: String,
    recent: Vec<String>,
    recent_labels: [String; 2],
) -> tauri::Result<()> {
    if window.label() != windows::front(&app) {
        return Ok(());
    }
    dock::localize(&locale, &recent_labels[0], &recent);
    let menu = build_menu(
        &app,
        &locale,
        &recent,
        recent_labels.each_ref().map(String::as_str),
    )?;
    use_menu(&app, menu, &locale)
}

/// Grey out / re-enable menu items by id. The web shell computes each command's
/// enabled state (project open, selection, history) and pushes the map here so the
/// native bar matches.
#[tauri::command]
fn set_menu_enabled(
    app: AppHandle,
    window: WebviewWindow,
    states: HashMap<String, bool>,
) -> tauri::Result<()> {
    if window.label() != windows::front(&app) {
        return Ok(());
    }
    if let Some(&enabled) = states.get("insert.image") {
        dock::allow_photos(enabled);
    }
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    enable_items(menu.items()?, &states)
}

/// Items can sit in a submenu of a menu, such as Object ▸ Align.
fn enable_items<R: tauri::Runtime>(
    items: Vec<MenuItemKind<R>>,
    states: &HashMap<String, bool>,
) -> tauri::Result<()> {
    for item in items {
        if let MenuItemKind::Submenu(submenu) = &item {
            enable_items(submenu.items()?, states)?;
            continue;
        }
        let Some(&enabled) = states.get(item.id().as_ref()) else {
            continue;
        };
        match item {
            MenuItemKind::MenuItem(menu_item) => menu_item.set_enabled(enabled)?,
            MenuItemKind::Check(check_item) => check_item.set_enabled(enabled)?,
            _ => {}
        }
    }
    Ok(())
}

/// Synchronize native checkmarks with web-owned persisted preferences. Menu
/// rebuilds (for localization) create unchecked items, then the web immediately
/// reapplies this state alongside enabled/disabled command state.
#[tauri::command]
fn set_menu_checked(
    app: AppHandle,
    window: WebviewWindow,
    states: HashMap<String, bool>,
) -> tauri::Result<()> {
    if window.label() != windows::front(&app) {
        return Ok(());
    }
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    for kind in menu.items()? {
        if let MenuItemKind::Submenu(submenu) = kind {
            for child in submenu.items()? {
                if let MenuItemKind::Check(check_item) = child {
                    if let Some(&checked) = states.get(check_item.id().as_ref()) {
                        check_item.set_checked(checked)?;
                    }
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
fn list_system_fonts() -> Result<Vec<String>, String> {
    font_kit::source::SystemSource::new()
        .all_families()
        .map_err(|err| format!("font enumeration failed: {err}"))
}

/// One installed face for a given family. Weight is the OS-resolved CSS weight
/// (100…900) and italic is `true` for any slanted face (italic or oblique).
/// Used by the inspector to show only the weight toggles the current font
/// actually has installed.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FontVariant {
    weight: u16,
    italic: bool,
}

/// Enumerate the available faces of an installed font family. The OS reports
/// each `(weight, italic)` pair exactly once, so the UI can decide which
/// named-weight toggles to expose. Returns an empty list (not an error) when
/// the family isn't installed or the platform can't introspect it, so the
/// caller can fall back to the schema's defaults.
#[tauri::command]
fn list_font_variants(family: String) -> Result<Vec<FontVariant>, String> {
    use std::collections::BTreeSet;
    let source = font_kit::source::SystemSource::new();
    let Ok(handle) = source.select_family_by_name(&family) else {
        return Ok(Vec::new());
    };
    let mut seen: BTreeSet<(u16, bool)> = BTreeSet::new();
    for font_handle in handle.fonts() {
        let Ok(font) = font_handle.load() else {
            continue;
        };
        let props = font.properties();
        // CoreText reports weights on a piecewise scale (e.g. Thin ≈ 268,
        // Light = 300, Regular = 400, …). Snap to the nearest CSS bucket.
        let weight = (((props.weight.0 + 50.0) / 100.0).floor() * 100.0) as u16;
        let weight = weight.clamp(100, 900);
        let italic = !matches!(props.style, font_kit::properties::Style::Normal);
        seen.insert((weight, italic));
    }
    Ok(seen
        .into_iter()
        .map(|(weight, italic)| FontVariant { weight, italic })
        .collect())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(
            tauri_plugin_stronghold::Builder::new(|password| {
                let mut key = vec![0_u8; 32];
                for (index, byte) in password.as_bytes().iter().enumerate() {
                    let first = index % key.len();
                    let second = (index * 7) % key.len();
                    key[first] ^= byte;
                    key[second] = key[second].wrapping_add(*byte);
                }
                key
            })
            .build(),
        )
        .manage(windows::Front::default())
        .manage(documents::Documents::default())
        .manage(finder::PendingFiles::default())
        .manage(video::VideoState::default())
        .manage(apple_fm::AppleFmState::default())
        .invoke_handler(tauri::generate_handler![
            pasteboard::read_pasteboard,
            appearance::system_appearance,
            appearance::set_window_material,
            activity::set_busy,
            notify::allow_notifications,
            notify::notify,
            power::saving_power,
            color_sampler::pick_screen_color,
            gestures::haptic_tick,
            sharing::stage_shared_file,
            sharing::share_file,
            relocate::needs_relocation,
            relocate::move_to_applications,
            vision::vision_available,
            vision::vision_subjects,
            vision::vision_subject_mask,
            vision::vision_focal_point,
            closing::confirm_document_close,
            closing::set_document_edited,
            closing::finish_quit,
            closing::finish_close,
            windows::open_document_window,
            windows::open_playback_window,
            windows::count_windows,
            dock::set_dock_exports,
            dock::take_device_photo,
            documents::remember_documents,
            documents::restore_document,
            finder::take_open_files,
            secrets::read_secret,
            secrets::write_secret,
            secrets::remove_secret,
            apple_fm::apple_fm_preflight,
            apple_fm::apple_fm_start,
            apple_fm::apple_fm_stop,
            apple_fm::apple_fm_status,
            apple_fm::apple_fm_count_tokens,
            apple_fm::apple_fm_chat,
            apple_fm::apple_fm_cancel_chat,
            list_system_fonts,
            list_font_variants,
            set_menu_locale,
            set_menu_enabled,
            set_menu_checked,
            agents::agent_list,
            agents::agent_start,
            agents::agent_send,
            agents::agent_stop,
            mcp::mcp_start_server,
            mcp::mcp_stop_server,
            mcp::mcp_bridge_respond,
            mcp::setup::mcp_setup_client,
            video::vt_probe,
            video::vt_begin,
            video::vt_add_frame,
            video::vt_finalize,
            video::vt_cancel,
            models::model_pack_read,
            models::model_pack_status,
            models::model_pack_install,
            models::model_pack_cancel,
            models::model_pack_remove,
            models::model_pack_free_bytes
        ])
        .setup(|app| {
            // Default to English; the web shell pushes the resolved locale via
            // `set_menu_locale` as soon as it mounts.
            let menu = build_menu(app.handle(), "en", &[], ["Open Recent", "Clear Menu"])?;
            use_menu(app.handle(), menu, "en")?;
            if let Some(window) = tauri::Manager::get_webview_window(app, "main") {
                windows::keep_frame(&window);
            }
            appearance::observe(app.handle());
            power::observe(app.handle());
            sharing::clean();
            agents::init(app.handle());
            mcp::init(app.handle());
            #[cfg(target_os = "macos")]
            closing::install(app.handle());
            dock::install(app.handle());
            gestures::forward_smart_zoom(app.handle());
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if id.starts_with("recent.") || APP_COMMAND_IDS.contains(&id) {
                // The front document must not change while someone types a
                // shortcut in the playback window.
                if windows::playback_has_keyboard(app) {
                    if id == "file.close" {
                        if let Some(window) =
                            tauri::Manager::get_webview_window(app, windows::PLAYBACK)
                        {
                            let _ = window.close();
                        }
                        return;
                    }
                    if ["edit.", "insert.", "object."]
                        .iter()
                        .any(|group| id.starts_with(group))
                    {
                        return;
                    }
                }
                windows::emit_front(app, "calqo-menu", id);
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Calqo")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                finder::enqueue(app, urls);
            }
            closing::handle_event(app, &event);
            windows::handle_event(app, &event);
            if matches!(event, tauri::RunEvent::Exit) {
                agents::shutdown(app);
                apple_fm::shutdown(app);
            }
        });
}
