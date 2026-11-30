//! Snapr – Screenshots aufnehmen und annotieren.
//!
//! Ablauf: Kürzel/Befehl → Aufnahme des Monitors unter dem Mauszeiger → Auswahl-Overlay
//! (`index.html`) → Ausschnitt → Editor-Fenster (`editor.html`) → Zwischenablage oder PNG-Datei.
//!
//! Rust hält die Pixel und spricht mit dem System; Zeichnen und Bedienung liegen im Frontend (`ui/`).

mod capture;
mod i18n;
mod platform;
mod settings;

use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use image::RgbaImage;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::menu::{Menu, MenuItem, Submenu};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, RunEvent, State, WebviewWindow, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Systemweites Tastenkürzel für einen Screenshot.
const HOTKEY: &str = "super+shift+2";
/// Wartezeit, bis das versteckte Editor-Fenster wirklich vom Bildschirm verschwunden ist.
const HIDE_DELAY_MS: u64 = 250;

/// Ausgaben nur in Debug-Builds.
macro_rules! debug_log {
    ($($arg:tt)*) => { if cfg!(debug_assertions) { eprintln!($($arg)*) } };
}

/// Ausschnitt, der gerade im Editor liegt.
struct Crop {
    image: RgbaImage,
    icc: Option<Vec<u8>>,
}

#[derive(Default)]
struct Captures {
    /// Ganzer Monitor, solange das Auswahl-Overlay offen ist.
    full: Option<capture::Shot>,
    /// Ausschnitt für den Editor.
    crop: Option<Crop>,
}

#[derive(Default)]
struct AppState(Mutex<Captures>);

impl AppState {
    /// Sperrt den Zustand. Ein Panic in einem anderen Befehl soll die App nicht dauerhaft lahmlegen,
    /// daher wird ein „vergifteter“ Mutex einfach weiterverwendet (die Daten sind reine Bilder).
    fn lock(&self) -> MutexGuard<'_, Captures> {
        self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Einstellungen samt Speicherort der JSON-Datei.
struct SettingsState {
    file: PathBuf,
    current: Mutex<settings::Settings>,
}

impl SettingsState {
    fn get(&self) -> settings::Settings {
        self.current.lock().unwrap_or_else(std::sync::PoisonError::into_inner).clone()
    }
    fn update(&self, f: impl FnOnce(&mut settings::Settings)) -> Result<settings::Settings, String> {
        let mut cur = self.current.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        f(&mut cur);
        cur.store(&self.file)?;
        Ok(cur.clone())
    }
}

fn win(app: &AppHandle, label: &str) -> WebviewWindow {
    app.get_webview_window(label).unwrap_or_else(|| panic!("Fenster `{label}` fehlt in tauri.conf.json"))
}

// ---------------------------------------------------------------- Aufnahme

/// Nimmt auf und bereitet das Overlay vor. Läuft in einem eigenen Thread.
fn take_screenshot(app: &AppHandle) {
    if !platform::ensure_screen_capture_access() {
        // macOS zeigt beim ersten Mal selbst den Berechtigungsdialog; danach hilft nur ein Hinweis.
        show_editor(app.clone());
        let _ = app.emit_to("editor", "permission-missing", ());
        return;
    }
    let started = std::time::Instant::now();
    let shot = match capture::capture_under_cursor() {
        Ok(shot) => shot,
        Err(e) => {
            eprintln!("Aufnahme fehlgeschlagen: {e}");
            show_editor(app.clone());
            return;
        }
    };
    debug_log!("Aufnahme {}x{} in {:?}", shot.image.width(), shot.image.height(), started.elapsed());

    let payload = (shot.image.width(), shot.image.height(), shot.scale);
    place_overlay(&win(app, "overlay"), &shot);
    app.state::<AppState>().lock().full = Some(shot);
    // Das Overlay lädt das Bild, zeichnet und ruft dann `show_overlay` – so flackert nichts.
    let _ = app.emit_to("overlay", "captured", payload);
}

/// Overlay deckungsgleich über den aufgenommenen Monitor legen (logische Punkte = globale Koordinaten).
fn place_overlay(overlay: &WebviewWindow, shot: &capture::Shot) {
    let _ = overlay.set_position(LogicalPosition::new(shot.origin.0, shot.origin.1));
    let _ = overlay.set_size(LogicalSize::new(shot.size.0, shot.size.1));
}

/// Befehl „Screenshot“: Editor kurz verstecken, dann aufnehmen.
#[tauri::command]
fn start_capture(app: AppHandle) {
    if win(&app, "overlay").is_visible().unwrap_or(false) {
        return;
    }
    let editor = win(&app, "editor");
    let was_visible = editor.is_visible().unwrap_or(false);
    let _ = editor.hide();
    std::thread::spawn(move || {
        if was_visible {
            std::thread::sleep(std::time::Duration::from_millis(HIDE_DELAY_MS));
        }
        take_screenshot(&app);
    });
}

/// Ganzer Monitor als PNG (für das Overlay).
#[tauri::command]
fn get_full(state: State<AppState>) -> Result<Response, String> {
    let caps = state.lock();
    let shot = caps.full.as_ref().ok_or("keine Aufnahme")?;
    let started = std::time::Instant::now();
    let png = capture::encode_png(&shot.image, shot.icc.as_deref())?;
    debug_log!("PNG {}x{} in {:?}", shot.image.width(), shot.image.height(), started.elapsed());
    Ok(Response::new(png))
}

/// Ausschnitt als PNG (für den Editor).
#[tauri::command]
fn get_crop(state: State<AppState>) -> Result<Response, String> {
    let caps = state.lock();
    let crop = caps.crop.as_ref().ok_or("kein Ausschnitt")?;
    Ok(Response::new(capture::encode_png(&crop.image, crop.icc.as_deref())?))
}

#[tauri::command]
fn show_overlay(app: AppHandle) {
    let overlay = win(&app, "overlay");
    let geometry = app.state::<AppState>().lock().full.as_ref().map(|s| (s.origin, s.size));
    let w = overlay.clone();
    let _ = overlay.run_on_main_thread(move || {
        // Erst die Ebene anheben, dann positionieren – sonst schiebt macOS das Fenster unter die Menüleiste.
        platform::raise_above_menubar(&w);
        if let Some(((x, y), (width, height))) = geometry {
            let _ = w.set_position(LogicalPosition::new(x, y));
            let _ = w.set_size(LogicalSize::new(width, height));
        }
        let _ = w.show();
        let _ = w.set_focus();
    });
}

/// Auswahl abgebrochen: Overlay schließen, zurück zum Editor.
#[tauri::command]
fn hide_overlay(app: AppHandle, state: State<AppState>) {
    let _ = win(&app, "overlay").hide();
    state.lock().full = None;
    show_editor(app);
}

/// Auswahl (logische Punkte relativ zum Monitor) ausschneiden und im Editor öffnen.
#[tauri::command]
fn open_editor(app: AppHandle, state: State<AppState>, x: f64, y: f64, w: f64, h: f64) {
    let _ = win(&app, "overlay").hide();
    let payload = {
        let mut caps = state.lock();
        let Some(shot) = caps.full.take() else { return };
        let Some((px, py, pw, ph)) =
            capture::crop_rect(shot.image.width(), shot.image.height(), shot.scale, x, y, w, h)
        else {
            return;
        };
        let image = image::imageops::crop_imm(&shot.image, px, py, pw, ph).to_image();
        caps.crop = Some(Crop { image, icc: shot.icc });
        (pw, ph, shot.scale)
    };
    let _ = app.emit_to("editor", "edit", payload);
}

// ---------------------------------------------------------------- Editor-Fenster

#[tauri::command]
fn show_editor(app: AppHandle) {
    let editor = win(&app, "editor");
    let _ = editor.show();
    let _ = editor.unminimize();
    let _ = editor.set_focus();
}

/// Editor so weit vergrößern, dass `w × h` logische Punkte (ohne Titelleiste) hineinpassen –
/// höchstens bis zum nutzbaren Bildschirmbereich; das Fenster rückt bei Bedarf zur Seite.
#[tauri::command]
fn grow_window(app: AppHandle, w: f64, h: f64) {
    let editor = win(&app, "editor");
    let (Ok(sf), Ok(inner), Ok(outer), Ok(pos), Ok(Some(m))) = (
        editor.scale_factor(),
        editor.inner_size(),
        editor.outer_size(),
        editor.outer_position(),
        editor.current_monitor(),
    ) else {
        return;
    };
    let inner = inner.to_logical::<f64>(sf);
    let outer = outer.to_logical::<f64>(sf);
    let pos = pos.to_logical::<f64>(sf);
    let chrome = outer.height - inner.height;
    let wa = m.work_area();
    let (wx, wy) = (f64::from(wa.position.x) / sf, f64::from(wa.position.y) / sf);
    let (ww, wh) = (f64::from(wa.size.width) / sf, f64::from(wa.size.height) / sf);

    let nw = w.max(inner.width).min(ww - 16.0);
    let nh = h.max(inner.height).min(wh - chrome - 16.0);
    if nw <= inner.width + 0.5 && nh <= inner.height + 0.5 {
        return; // passt schon oder geht nicht größer
    }
    let x = pos.x.min(wx + ww - nw - 8.0).max(wx + 8.0);
    let y = pos.y.min(wy + wh - nh - chrome - 8.0).max(wy + 8.0);
    let _ = editor.set_size(LogicalSize::new(nw, nh));
    let _ = editor.set_position(LogicalPosition::new(x, y));
}

// ---------------------------------------------------------------- Export

fn raw_body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("erwarte rohe Bytes".into()),
    }
}

/// Fertiges PNG (rohe Bytes) in die Zwischenablage. Synchron = Main-Thread (für AppKit nötig).
#[tauri::command]
fn copy_png(request: Request<'_>) -> Result<(), String> {
    platform::write_clipboard_png(raw_body(&request)?)
}

fn header<'a>(request: &'a Request<'_>, key: &str) -> Option<&'a str> {
    request.headers().get(key).and_then(|v| v.to_str().ok())
}

/// Fertiges Bild sichern. Rust wählt den Pfad (Dialog oder Zielordner) und schreibt selbst,
/// damit das Frontend keine beliebigen Pfade beschreiben kann.
///
/// Header: `name` = Dateiname ohne Endung (URL-kodiert), `ext` = `png` | `jpg`,
/// `mode` = `quick` (in den Zielordner, falls gesetzt) | `ask` (immer Dialog).
/// Ergebnis: Dateiname oder `None` bei Abbruch.
#[tauri::command]
fn save_image(request: Request<'_>, settings: State<SettingsState>) -> Result<Option<String>, String> {
    let bytes = raw_body(&request)?;
    let stem = settings::sanitize_file_name(&header(&request, "name").map(percent_decode).unwrap_or_default());
    let ext = if header(&request, "ext") == Some("jpg") { "jpg" } else { "png" };
    let folder = settings.get().folder.filter(|dir| dir.is_dir());
    let path = match (header(&request, "mode"), folder) {
        (Some("quick"), Some(dir)) => settings::unique_path(&dir, &stem, ext),
        _ => match platform::save_panel(&format!("{stem}.{ext}")) {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    std::fs::write(&path, bytes).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(path.file_name().map(|n| n.to_string_lossy().into_owned()))
}

#[tauri::command]
fn get_settings(settings: State<SettingsState>) -> settings::Settings {
    settings.get()
}

/// Übernimmt Format, Verkleinerung und Vorlage. Den Ordner setzt nur `choose_folder` (nativer Dialog).
#[tauri::command]
fn set_settings(new: settings::Settings, settings: State<SettingsState>) -> Result<settings::Settings, String> {
    settings.update(|s| {
        s.format = new.format;
        s.downscale = new.downscale;
        s.template = if new.template.trim().is_empty() { settings::DEFAULT_TEMPLATE.into() } else { new.template };
    })
}

/// Zielordner per Dialog wählen (`clear = true`: zurücksetzen auf „jedes Mal fragen“).
#[tauri::command]
fn choose_folder(clear: bool, settings: State<SettingsState>) -> Result<settings::Settings, String> {
    if clear {
        return settings.update(|s| s.folder = None);
    }
    match platform::choose_folder() {
        Some(dir) => settings.update(|s| s.folder = Some(dir)),
        None => Ok(settings.get()),
    }
}

/// Dekodiert `%XX`-Folgen (aus `encodeURIComponent`); ungültige Folgen bleiben stehen.
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            if let Some(v) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------------------------------------------------------------- Sonstiges

/// Sprache der Oberfläche (zweistelliger Code).
#[tauri::command]
fn lang() -> &'static str {
    // `SNAPR_LANG=en` erzwingt eine Sprache (z. B. für Screenshots)
    if let Ok(forced) = std::env::var("SNAPR_LANG") {
        return i18n::pick_lang(&[forced]);
    }
    i18n::pick_lang(&platform::preferred_languages())
}

/// Protokoll aus dem Frontend (Fehler, Selbsttest).
#[tauri::command]
fn log(msg: String) {
    eprintln!("[ui] {msg}");
}

/// Selbsttest (nur mit `SNAPR_SELFTEST=<ordner>`): lädt ein Testbild in den Editor; das Frontend
/// legt alle Markierungsarten an (auch per simulierter Maus), exportiert und protokolliert.
fn start_selftest(app: AppHandle, dir: String) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let (w, h) = (1600u32, 1000u32);
        let image = RgbaImage::from_fn(w, h, |x, y| {
            let grid = x % 80 < 2 || y % 80 < 2;
            let block = (x / 160 + y / 160) % 2 == 0;
            let [r, g, b] = if grid {
                [40, 40, 60]
            } else if block {
                [235, 238, 245]
            } else {
                [200 + (x % 50) as u8, 215, 240 - (y % 60) as u8]
            };
            image::Rgba([r, g, b, 255])
        });
        app.state::<AppState>().lock().crop = Some(Crop { image, icc: None });
        let _ = app.emit_to("editor", "edit", (w, h, 2.0f64));
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let _ = app.emit_to("editor", "selftest", dir);
    });
}

/// Selbsttest: Export an festen Pfad schreiben (Header `path`). Ohne `SNAPR_SELFTEST` wirkungslos.
#[tauri::command]
fn selftest_write(request: Request<'_>) -> Result<(), String> {
    if std::env::var_os("SNAPR_SELFTEST").is_none() {
        return Err("nur im Selbsttest".into());
    }
    let path = request.headers().get("path").and_then(|v| v.to_str().ok()).map(percent_decode).ok_or("kein Pfad")?;
    std::fs::write(&path, raw_body(&request)?).map_err(|e| e.to_string())
}

/// Demo für den README-Screenshot (nur mit `SNAPR_DEMO`): leere Fläche in den Editor laden,
/// das Frontend malt eine Beispiel-Oberfläche und Markierungen hinein.
fn start_demo(app: AppHandle) {
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1200));
        let image = RgbaImage::from_pixel(1600, 1000, image::Rgba([245, 246, 248, 255]));
        app.state::<AppState>().lock().crop = Some(Crop { image, icc: None });
        let _ = app.emit_to("editor", "edit", (1600u32, 1000u32, 2.0f64));
        std::thread::sleep(std::time::Duration::from_millis(1200));
        let _ = app.emit_to("editor", "demo", ());
    });
}

/// Selbsttest: Editor auf Mindestgröße bringen (prüft, ob die Werkzeugleiste passt).
#[tauri::command]
fn selftest_min_size(app: AppHandle) {
    if std::env::var_os("SNAPR_SELFTEST").is_some() {
        let _ = win(&app, "editor").set_size(LogicalSize::new(640.0, 480.0));
    }
}

fn build_menu(app: &tauri::App) -> tauri::Result<()> {
    let t = i18n::menu_texts(lang());
    let shot = MenuItem::with_id(app, "shot", t.capture, true, Some("CmdOrCtrl+N"))?;
    let save = MenuItem::with_id(app, "save", t.save, true, Some("CmdOrCtrl+S"))?;
    let save_as = MenuItem::with_id(app, "save-as", t.save_as, true, Some("CmdOrCtrl+Shift+S"))?;
    let capture = Submenu::with_items(app, t.menu, true, &[&shot, &save, &save_as])?;
    let menu = Menu::default(app.handle())?;
    menu.insert(&capture, 1)?;
    // „Einstellungen …“ gehört auf macOS ins App-Menü (erster Eintrag der Menüleiste)
    let prefs = MenuItem::with_id(app, "settings", t.settings, true, Some("CmdOrCtrl+,"))?;
    if let Some(app_menu) = menu.items()?.first().and_then(|item| item.as_submenu().cloned()) {
        app_menu.insert(&prefs, 1)?;
    }
    app.set_menu(menu)?;
    app.on_menu_event(|app, event| {
        let id = event.id().as_ref();
        match id {
            "shot" => start_capture(app.clone()),
            "save" | "save-as" | "settings" => {
                show_editor(app.clone());
                let _ = app.emit_to("editor", id, ());
            }
            _ => {}
        }
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(AppState::default())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        start_capture(app.clone());
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            start_capture,
            get_full,
            get_crop,
            show_overlay,
            hide_overlay,
            open_editor,
            show_editor,
            grow_window,
            copy_png,
            save_image,
            get_settings,
            set_settings,
            choose_folder,
            lang,
            log,
            selftest_min_size,
            selftest_write,
        ])
        .on_window_event(|window, event| {
            // Roter Knopf am Editor: nur verstecken – die App läuft weiter, das Kürzel bleibt aktiv.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "editor" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let selftest = std::env::var("SNAPR_SELFTEST").ok();
            // Selbsttest: eigene Einstellungen im Testordner, echte Einstellungen bleiben unberührt
            let file = match &selftest {
                Some(dir) => {
                    let file = PathBuf::from(dir).join("selftest-settings.json");
                    settings::Settings {
                        folder: Some(dir.into()),
                        format: settings::Format::Png,
                        downscale: true,
                        template: "Selbsttest %Y-%m-%d".into(),
                    }
                    .store(&file)?;
                    file
                }
                None => app.path().app_config_dir()?.join("settings.json"),
            };
            app.manage(SettingsState { current: Mutex::new(settings::Settings::load(&file)), file });
            platform::set_dock_icon(include_bytes!("../icons/icon.png"));
            build_menu(app)?;
            platform::raise_above_menubar(&win(app.handle(), "overlay"));
            // Ist das Kürzel schon belegt (andere App), läuft Snapr trotzdem – nur ohne Kürzel.
            match app.global_shortcut().register(HOTKEY) {
                Ok(()) => debug_log!("Snapr läuft – {HOTKEY} für Screenshot"),
                Err(e) => eprintln!("Tastenkürzel {HOTKEY} nicht verfügbar: {e}"),
            }
            if let Some(dir) = selftest {
                start_selftest(app.handle().clone(), dir);
            } else if std::env::var_os("SNAPR_DEMO").is_some() {
                start_demo(app.handle().clone());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Snapr konnte nicht gestartet werden")
        .run(|app, event| {
            // Klick aufs Dock-Icon holt das Fenster zurück.
            if let RunEvent::Reopen { .. } = event {
                show_editor(app.clone());
            }
        });
}

#[cfg(test)]
mod tests {
    use super::percent_decode;

    #[test]
    fn decodes_uri_components() {
        assert_eq!(percent_decode("Snapr%202026-11-29%2022.31.05.png"), "Snapr 2026-11-29 22.31.05.png");
        assert_eq!(percent_decode("%C3%BCber.png"), "über.png");
    }

    #[test]
    fn keeps_invalid_sequences() {
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a%zzb"), "a%zzb");
        assert_eq!(percent_decode("%4"), "%4");
    }
}
