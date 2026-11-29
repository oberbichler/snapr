//! Sprachwahl und Texte der nativen Menüeinträge.
//! Die Texte der Oberfläche stehen in `ui/i18n.ts`.

/// Unterstützte Sprachen; die erste passende Systemsprache gewinnt, sonst Englisch.
pub const LANGS: [&str; 8] = ["en", "de", "fr", "es", "it", "pl", "nl", "pt"];

/// Wählt aus den bevorzugten Systemsprachen (z. B. `"de-DE"`, `"pt_PT"`) die erste unterstützte.
pub fn pick_lang<S: AsRef<str>>(preferred: &[S]) -> &'static str {
    preferred
        .iter()
        .filter_map(|code| code.as_ref().split(['-', '_']).next())
        .find_map(|short| LANGS.iter().copied().find(|l| l.eq_ignore_ascii_case(short)))
        .unwrap_or("en")
}

/// Texte des Menüs „Aufnahme“.
pub struct MenuTexts {
    pub menu: &'static str,
    pub capture: &'static str,
    pub save: &'static str,
    pub save_as: &'static str,
    pub settings: &'static str,
}

pub fn menu_texts(lang: &str) -> MenuTexts {
    let (menu, capture, save, save_as, settings) = match lang {
        "de" => ("Aufnahme", "Screenshot aufnehmen", "Sichern", "Sichern unter …", "Einstellungen …"),
        "fr" => ("Capture", "Faire une capture", "Enregistrer", "Enregistrer sous…", "Réglages…"),
        "es" => ("Captura", "Hacer captura", "Guardar", "Guardar como…", "Ajustes…"),
        "it" => ("Cattura", "Cattura schermata", "Salva", "Salva con nome…", "Impostazioni…"),
        "pl" => ("Zrzut", "Zrób zrzut ekranu", "Zapisz", "Zapisz jako…", "Ustawienia…"),
        "nl" => ("Vastleggen", "Schermafbeelding maken", "Bewaar", "Bewaar als…", "Instellingen…"),
        "pt" => ("Captura", "Capturar ecrã", "Guardar", "Guardar como…", "Definições…"),
        _ => ("Capture", "Take Screenshot", "Save", "Save As…", "Settings…"),
    };
    MenuTexts { menu, capture, save, save_as, settings }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_first_supported_language() {
        assert_eq!(pick_lang(&["de-DE", "en-US"]), "de");
        assert_eq!(pick_lang(&["ja-JP", "pt_PT", "en"]), "pt");
        assert_eq!(pick_lang(&["FR-ca"]), "fr");
    }

    #[test]
    fn falls_back_to_english() {
        assert_eq!(pick_lang::<&str>(&[]), "en");
        assert_eq!(pick_lang(&["ja-JP", "zh-Hans"]), "en");
    }

    #[test]
    fn every_language_has_menu_texts() {
        for lang in LANGS {
            let t = menu_texts(lang);
            for text in [t.menu, t.capture, t.save, t.save_as, t.settings] {
                assert!(!text.is_empty(), "{lang}");
            }
        }
        assert_eq!(menu_texts("de").menu, "Aufnahme");
        assert_eq!(menu_texts("xx").menu, "Capture");
    }
}
