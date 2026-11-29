//! Bildschirmaufnahme, Ausschnitt und PNG-Kodierung.

use std::io::Cursor;

use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{ImageEncoder, RgbaImage};

use crate::platform;

/// Eine Aufnahme samt Lage des Monitors in globalen Bildschirmpunkten.
pub struct Shot {
    pub image: RgbaImage,
    /// Physische Pixel pro Punkt (Retina: 2).
    pub scale: f64,
    /// Linke obere Ecke des Monitors in Punkten.
    pub origin: (f64, f64),
    /// Größe des Monitors in Punkten.
    pub size: (f64, f64),
    /// Farbprofil des Monitors; die Pixel liegen in diesem Farbraum.
    pub icc: Option<Vec<u8>>,
}

/// Nimmt den Monitor auf, auf dem der Mauszeiger steht (Rückfall: Hauptmonitor).
pub fn capture_under_cursor() -> Result<Shot, String> {
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    let under_cursor = platform::cursor_location().and_then(|(cx, cy)| {
        monitors.iter().find(|m| {
            let (Ok(x), Ok(y), Ok(w), Ok(h)) = (m.x(), m.y(), m.width(), m.height()) else { return false };
            contains((f64::from(x), f64::from(y), f64::from(w), f64::from(h)), cx, cy)
        })
    });
    let monitor = under_cursor
        .or_else(|| monitors.iter().find(|m| m.is_primary().unwrap_or(false)))
        .or_else(|| monitors.first())
        .ok_or("kein Monitor gefunden")?;

    let image = monitor.capture_image().map_err(|e| e.to_string())?;
    let origin = (f64::from(monitor.x().unwrap_or(0)), f64::from(monitor.y().unwrap_or(0)));
    let size =
        (f64::from(monitor.width().unwrap_or(image.width())), f64::from(monitor.height().unwrap_or(image.height())));
    let scale = if size.0 > 0.0 { f64::from(image.width()) / size.0 } else { 1.0 };
    let icc = monitor.id().ok().and_then(platform::display_icc);
    Ok(Shot { image, scale, origin, size, icc })
}

fn contains((x, y, w, h): (f64, f64, f64, f64), px: f64, py: f64) -> bool {
    px >= x && px < x + w && py >= y && py < y + h
}

/// Rechnet eine Auswahl (logische Punkte) in einen gültigen Pixel-Ausschnitt um.
/// Ergebnis: `(x, y, breite, höhe)` innerhalb des Bildes, mindestens 1×1; `None` bei leerem Bild.
pub fn crop_rect(img_w: u32, img_h: u32, scale: f64, x: f64, y: f64, w: f64, h: f64) -> Option<(u32, u32, u32, u32)> {
    if img_w == 0 || img_h == 0 {
        return None;
    }
    let to_px = |v: f64, max: u32| -> u32 {
        if v.is_finite() { (v * scale).round().clamp(0.0, f64::from(max)) as u32 } else { 0 }
    };
    let px = to_px(x, img_w - 1);
    let py = to_px(y, img_h - 1);
    let pw = to_px(w, img_w).clamp(1, img_w - px);
    let ph = to_px(h, img_h).clamp(1, img_h - py);
    Some((px, py, pw, ph))
}

/// Unkomprimiertes PNG mit Farbprofil: kaum Kodierzeit (≈ 7 ms für 6 MP),
/// und der Browser stellt die Farben korrekt dar.
pub fn encode_png(img: &RgbaImage, icc: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::with_capacity(img.as_raw().len() + 4096));
    let mut enc = PngEncoder::new_with_quality(&mut out, CompressionType::Uncompressed, FilterType::NoFilter);
    if let Some(icc) = icc {
        // Ohne Profil würde der Browser die Pixel als sRGB deuten (blasse Farben auf P3-Displays).
        let _ = enc.set_icc_profile(icc.to_vec());
    }
    enc.write_image(img.as_raw(), img.width(), img.height(), image::ExtendedColorType::Rgba8)
        .map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crop_inside_image() {
        assert_eq!(crop_rect(3024, 1964, 2.0, 10.0, 20.0, 100.0, 50.0), Some((20, 40, 200, 100)));
    }

    #[test]
    fn crop_is_clamped_to_image() {
        // ragt rechts/unten hinaus → wird abgeschnitten
        assert_eq!(crop_rect(100, 100, 2.0, 40.0, 40.0, 100.0, 100.0), Some((80, 80, 20, 20)));
        // negative Startpunkte → 0
        assert_eq!(crop_rect(100, 100, 1.0, -10.0, -5.0, 20.0, 20.0), Some((0, 0, 20, 20)));
    }

    #[test]
    fn crop_has_minimum_size() {
        assert_eq!(crop_rect(100, 100, 2.0, 10.0, 10.0, 0.0, 0.0), Some((20, 20, 1, 1)));
        assert_eq!(crop_rect(100, 100, 2.0, 500.0, 500.0, 10.0, 10.0), Some((99, 99, 1, 1)));
    }

    #[test]
    fn crop_rejects_garbage() {
        assert_eq!(crop_rect(0, 100, 2.0, 0.0, 0.0, 10.0, 10.0), None);
        assert_eq!(crop_rect(100, 100, 2.0, f64::NAN, f64::INFINITY, f64::NAN, 5.0), Some((0, 0, 1, 10)));
    }

    #[test]
    fn png_roundtrip_keeps_pixels() {
        let img = RgbaImage::from_fn(7, 5, |x, y| image::Rgba([x as u8 * 30, y as u8 * 40, 200, 255]));
        let png = encode_png(&img, None).unwrap();
        let back = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(back, img);
    }

    #[test]
    fn contains_is_half_open() {
        assert!(contains((0.0, 0.0, 10.0, 10.0), 0.0, 9.99));
        assert!(!contains((0.0, 0.0, 10.0, 10.0), 10.0, 5.0));
        assert!(contains((-1512.0, 0.0, 1512.0, 982.0), -1.0, 1.0)); // Monitor links vom Hauptmonitor
    }
}
