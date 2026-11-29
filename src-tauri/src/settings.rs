//! Einstellungen zum Sichern, gespeichert als JSON im App-Konfigurationsordner.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Dateiformat beim Sichern (Standard: PNG).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    /// `auto` stammt aus einer früheren Version und wird als PNG gelesen.
    #[default]
    #[serde(alias = "auto")]
    Png,
    Jpeg,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    /// Zielordner für „Sichern“ ohne Dialog; `None` = jedes Mal fragen.
    pub folder: Option<PathBuf>,
    pub format: Format,
    /// Retina-Aufnahmen beim Sichern auf 1× verkleinern.
    pub downscale: bool,
    /// Dateinamen-Vorlage mit Platzhaltern (`%Y`, `%m`, …), ohne Endung. Wird im Frontend aufgelöst.
    pub template: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self { folder: None, format: Format::Png, downscale: false, template: DEFAULT_TEMPLATE.into() }
    }
}

pub const DEFAULT_TEMPLATE: &str = "Snapr %Y-%m-%d %H.%M.%S";

impl Settings {
    /// Lädt die Einstellungen; fehlende oder kaputte Datei → Standardwerte.
    pub fn load(file: &Path) -> Self {
        std::fs::read(file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    pub fn store(&self, file: &Path) -> Result<(), String> {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        // erst in eine Temp-Datei, dann umbenennen: kein halb geschriebenes JSON bei Absturz
        let tmp = file.with_extension("json.tmp");
        std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, file).map_err(|e| e.to_string())
    }
}

/// Macht aus einem Vorschlag einen sicheren Dateinamen: keine Pfadtrenner oder Steuerzeichen,
/// kein führender Punkt, höchstens 200 Zeichen, nie leer.
pub fn sanitize_file_name(name: &str) -> String {
    let cleaned: String =
        name.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '\0') || c.is_control() { '-' } else { c }).collect();
    let trimmed = cleaned.trim().trim_start_matches('.').trim();
    let short: String = trimmed.chars().take(200).collect();
    if short.is_empty() { "Snapr".into() } else { short }
}

/// Freier Pfad `ordner/name.ext`; existiert er, wird „-2“, „-3“ … angehängt (nie überschreiben).
pub fn unique_path(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{stem}-{n}.{ext}")))
        .find(|p| !p.exists())
        .expect("unendliche Folge findet immer einen freien Namen")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_dangerous_names() {
        assert_eq!(sanitize_file_name("../../etc/passwd"), "-..-etc-passwd");
        assert_eq!(sanitize_file_name("a/b\\c:d"), "a-b-c-d");
        assert_eq!(sanitize_file_name("  .hidden "), "hidden");
        assert_eq!(sanitize_file_name(""), "Snapr");
        assert_eq!(sanitize_file_name("Zeile\nUmbruch"), "Zeile-Umbruch");
        assert_eq!(sanitize_file_name(&"x".repeat(500)).chars().count(), 200);
        assert_eq!(sanitize_file_name("Snapr 2026-11-29 22.31.05"), "Snapr 2026-11-29 22.31.05");
    }

    #[test]
    fn never_overwrites() {
        let dir = std::env::temp_dir().join(format!("snapr-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let a = unique_path(&dir, "shot", "png");
        assert_eq!(a, dir.join("shot.png"));
        std::fs::write(&a, b"x").unwrap();
        let b = unique_path(&dir, "shot", "png");
        assert_eq!(b, dir.join("shot-2.png"));
        std::fs::write(&b, b"x").unwrap();
        assert_eq!(unique_path(&dir, "shot", "png"), dir.join("shot-3.png"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn settings_roundtrip_and_defaults() {
        let dir = std::env::temp_dir().join(format!("snapr-settings-{}", std::process::id()));
        let file = dir.join("settings.json");
        assert_eq!(Settings::load(&file), Settings::default());
        let s = Settings { folder: Some("/tmp".into()), format: Format::Jpeg, downscale: true, template: "%Y".into() };
        s.store(&file).unwrap();
        assert_eq!(Settings::load(&file), s);
        // unbekannte/fehlende Felder → Standardwerte, kaputte Datei → Standardwerte
        std::fs::write(&file, br#"{"format":"auto"}"#).unwrap(); // alte Einstellung → PNG
        assert_eq!(Settings::load(&file), Settings::default());
        std::fs::write(&file, br#"{"format":"jpeg"}"#).unwrap();
        assert_eq!(Settings::load(&file), Settings { format: Format::Jpeg, ..Settings::default() });
        std::fs::write(&file, b"kaputt").unwrap();
        assert_eq!(Settings::load(&file), Settings::default());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
