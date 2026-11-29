//! Plattformspezifisches (macOS über AppKit/CoreGraphics).
//!
//! Auf anderen Plattformen gibt es Rückfall-Implementierungen, damit der Code kompiliert;
//! Snapr ist derzeit nur für macOS ausgelegt und getestet.

use std::path::PathBuf;

/// Ort des Mauszeigers in globalen Bildschirmpunkten (Ursprung oben links, wie `CGDisplayBounds`).
pub fn cursor_location() -> Option<(f64, f64)> {
    imp::cursor_location()
}

/// Prüft die Berechtigung „Bildschirmaufnahme“ und fragt sie beim ersten Mal an.
/// Ohne Berechtigung liefert macOS nur Hintergrundbild und Menüleiste statt der Fenster.
pub fn ensure_screen_capture_access() -> bool {
    imp::ensure_screen_capture_access()
}

/// ICC-Profil eines Displays (macOS: `CGDirectDisplayID`).
pub fn display_icc(display_id: u32) -> Option<Vec<u8>> {
    imp::display_icc(display_id)
}

/// Bevorzugte Sprachen des Systems, z. B. `["de-DE", "en-US"]`.
pub fn preferred_languages() -> Vec<String> {
    imp::preferred_languages()
}

/// Legt ein PNG in die Zwischenablage – als PNG und als TIFF, jeweils mit Farbprofil.
pub fn write_clipboard_png(png: &[u8]) -> Result<(), String> {
    imp::write_clipboard_png(png)
}

/// Nativer Sichern-Dialog. Muss auf dem Main-Thread laufen.
pub fn save_panel(suggested_name: &str) -> Option<PathBuf> {
    imp::save_panel(suggested_name)
}

/// Nativer Ordner-Dialog. Muss auf dem Main-Thread laufen.
pub fn choose_folder() -> Option<PathBuf> {
    imp::choose_folder()
}

/// Setzt das Dock-Icon (nötig, wenn die App ohne .app-Paket direkt aus dem Build läuft).
pub fn set_dock_icon(png: &[u8]) {
    imp::set_dock_icon(png);
}

/// Hebt ein Fenster über Menüleiste und Dock (für das Auswahl-Overlay).
pub fn raise_above_menubar(window: &tauri::WebviewWindow) {
    imp::raise_above_menubar(window);
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_void;
    use std::path::PathBuf;

    use objc2::{AllocAnyThread, MainThreadMarker, msg_send, runtime::AnyObject};
    use objc2_app_kit::{
        NSApplication, NSImage, NSModalResponseOK, NSOpenPanel, NSPasteboard, NSPasteboardTypePNG,
        NSPasteboardTypeTIFF, NSSavePanel,
    };
    use objc2_foundation::{NSData, NSLocale, NSString};

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventCreate(source: *const c_void) -> *const c_void;
        fn CGEventGetLocation(event: *const c_void) -> CGPoint;
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
        fn CGDisplayCopyColorSpace(display: u32) -> *const c_void;
        fn CGColorSpaceCopyICCData(space: *const c_void) -> *const c_void;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFDataGetLength(data: *const c_void) -> isize;
        fn CFDataGetBytePtr(data: *const c_void) -> *const u8;
        fn CFRelease(obj: *const c_void);
    }

    /// NSScreenSaverWindowLevel – liegt über Menüleiste und Dock.
    const OVERLAY_WINDOW_LEVEL: isize = 1000;

    pub fn cursor_location() -> Option<(f64, f64)> {
        // SAFETY: CGEventCreate(NULL) liefert ein neues Ereignis mit der aktuellen Mausposition
        // (oder NULL); wir geben es mit CFRelease wieder frei.
        unsafe {
            let event = CGEventCreate(std::ptr::null());
            if event.is_null() {
                return None;
            }
            let p = CGEventGetLocation(event);
            CFRelease(event);
            Some((p.x, p.y))
        }
    }

    pub fn ensure_screen_capture_access() -> bool {
        // SAFETY: reine Abfragen ohne Zeiger.
        unsafe { CGPreflightScreenCaptureAccess() || CGRequestScreenCaptureAccess() }
    }

    pub fn display_icc(display_id: u32) -> Option<Vec<u8>> {
        // SAFETY: Beide Copy-Funktionen liefern +1-Referenzen (oder NULL), die wir freigeben;
        // die Bytes kopieren wir, bevor das CFData freigegeben wird.
        unsafe {
            let space = CGDisplayCopyColorSpace(display_id);
            if space.is_null() {
                return None;
            }
            let data = CGColorSpaceCopyICCData(space);
            CFRelease(space);
            if data.is_null() {
                return None;
            }
            let len = usize::try_from(CFDataGetLength(data)).unwrap_or(0);
            let icc = std::slice::from_raw_parts(CFDataGetBytePtr(data), len).to_vec();
            CFRelease(data);
            Some(icc)
        }
    }

    pub fn preferred_languages() -> Vec<String> {
        NSLocale::preferredLanguages().iter().map(|l| l.to_string()).collect()
    }

    pub fn write_clipboard_png(png: &[u8]) -> Result<(), String> {
        let data = NSData::with_bytes(png);
        // TIFF zusätzlich: manche Apps lesen nur TIFF. Über NSImage bleibt das Farbprofil erhalten.
        let tiff = NSImage::initWithData(NSImage::alloc(), &data).and_then(|img| img.TIFFRepresentation());
        let pb = NSPasteboard::generalPasteboard();
        pb.clearContents();
        // SAFETY: Die Typ-Konstanten sind von AppKit bereitgestellte, unveränderliche Strings.
        let ok = unsafe {
            let png_ok = pb.setData_forType(Some(&data), NSPasteboardTypePNG);
            if let Some(tiff) = &tiff {
                pb.setData_forType(Some(tiff), NSPasteboardTypeTIFF);
            }
            png_ok
        };
        if ok { Ok(()) } else { Err("Zwischenablage hat das Bild abgelehnt".into()) }
    }

    pub fn save_panel(suggested_name: &str) -> Option<PathBuf> {
        let mtm = MainThreadMarker::new()?;
        let panel = NSSavePanel::savePanel(mtm);
        panel.setNameFieldStringValue(&NSString::from_str(suggested_name));
        if panel.runModal() != NSModalResponseOK {
            return None;
        }
        panel.URL()?.path().map(|p| PathBuf::from(p.to_string()))
    }

    pub fn choose_folder() -> Option<PathBuf> {
        let mtm = MainThreadMarker::new()?;
        let panel = NSOpenPanel::openPanel(mtm);
        panel.setCanChooseDirectories(true);
        panel.setCanChooseFiles(false);
        panel.setAllowsMultipleSelection(false);
        panel.setCanCreateDirectories(true);
        if panel.runModal() != NSModalResponseOK {
            return None;
        }
        panel.URL()?.path().map(|p| PathBuf::from(p.to_string()))
    }

    pub fn set_dock_icon(png: &[u8]) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let data = NSData::with_bytes(png);
        if let Some(img) = NSImage::initWithData(NSImage::alloc(), &data) {
            // SAFETY: Aufruf auf dem Main-Thread (MainThreadMarker), gültiges NSImage.
            unsafe { NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&img)) };
        }
    }

    pub fn raise_above_menubar(window: &tauri::WebviewWindow) {
        if let Ok(ptr) = window.ns_window() {
            // SAFETY: `ns_window` liefert das NSWindow dieses Fensters; setLevel: erwartet NSInteger.
            unsafe {
                let w = ptr.cast::<AnyObject>();
                let _: () = msg_send![w, setLevel: OVERLAY_WINDOW_LEVEL];
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use std::path::PathBuf;

    pub fn cursor_location() -> Option<(f64, f64)> {
        None
    }
    pub fn ensure_screen_capture_access() -> bool {
        true
    }
    pub fn display_icc(_display_id: u32) -> Option<Vec<u8>> {
        None
    }
    pub fn preferred_languages() -> Vec<String> {
        Vec::new()
    }
    pub fn write_clipboard_png(png: &[u8]) -> Result<(), String> {
        let img = image::load_from_memory(png).map_err(|e| e.to_string())?.to_rgba8();
        let data = arboard::ImageData {
            width: img.width() as usize,
            height: img.height() as usize,
            bytes: img.into_raw().into(),
        };
        arboard::Clipboard::new().and_then(|mut c| c.set_image(data)).map_err(|e| e.to_string())
    }
    pub fn save_panel(_suggested_name: &str) -> Option<PathBuf> {
        None
    }
    pub fn choose_folder() -> Option<PathBuf> {
        None
    }
    pub fn set_dock_icon(_png: &[u8]) {}
    pub fn raise_above_menubar(_window: &tauri::WebviewWindow) {}
}
