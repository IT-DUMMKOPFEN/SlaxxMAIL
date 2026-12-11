//! Rechtschreibprüfung mit spellbook (vollständige Hunspell-Umsetzung in Rust).
//!
//! Deutsch und Englisch sind fest eingebaut; weitere Hunspell-Wörterbücher lädt die Oberfläche
//! einmalig per `load`. Prüfen kostet Mikrosekunden pro Wort, Vorschläge werden nur auf Anfrage gesucht.
use crate::mail::err;
use spellbook::Dictionary;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const DE_AFF: &str = include_str!("../dicts/de.aff");
const DE_DIC: &str = include_str!("../dicts/de.dic");
const EN_AFF: &str = include_str!("../dicts/en.aff");
const EN_DIC: &str = include_str!("../dicts/en.dic");

#[derive(Default)]
pub struct SpellState {
    dicts: Mutex<HashMap<String, Arc<Dictionary>>>,
}

impl SpellState {
    /// Wörterbuch holen; eingebaute werden beim ersten Gebrauch geladen.
    fn get(&self, code: &str) -> Option<Arc<Dictionary>> {
        if let Some(d) = self.dicts.lock().ok()?.get(code) {
            return Some(d.clone());
        }
        let (aff, dic) = match code {
            "de" => (DE_AFF, DE_DIC),
            "en" => (EN_AFF, EN_DIC),
            _ => return None,
        };
        let d = Arc::new(Dictionary::new(aff, dic).ok()?);
        self.dicts.lock().ok()?.insert(code.to_string(), d.clone());
        Some(d)
    }

    fn active(&self, langs: &[String]) -> Vec<Arc<Dictionary>> {
        langs.iter().filter_map(|l| self.get(l)).collect()
    }

    /// Zusätzliches Wörterbuch (aus den Einstellungen) laden bzw. ersetzen.
    pub fn load(&self, code: &str, aff: &str, dic: &str) -> Result<(), String> {
        let d = Dictionary::new(aff, dic).map_err(|e| format!("Wörterbuch „{code}“ ist fehlerhaft: {e}"))?;
        self.dicts.lock().map_err(err)?.insert(code.to_string(), Arc::new(d));
        Ok(())
    }

    pub fn is_loaded(&self, code: &str) -> bool {
        self.dicts.lock().map(|d| d.contains_key(code)).unwrap_or(false)
    }

    pub fn forget(&self, code: &str) {
        if let Ok(mut d) = self.dicts.lock() {
            d.remove(code);
        }
    }

    /// Gibt die Wörter zurück, die keine der Sprachen kennt.
    pub fn misspelled(&self, langs: &[String], words: &[String]) -> Vec<String> {
        let dicts = self.active(langs);
        if dicts.is_empty() {
            return Vec::new();
        }
        words.iter().filter(|w| !dicts.iter().any(|d| d.check(w))).cloned().collect()
    }

    /// Vorschläge für ein Wort aus allen aktiven Sprachen.
    pub fn suggest(&self, langs: &[String], word: &str) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for d in self.active(langs) {
            let mut s = Vec::new();
            d.suggest(word, &mut s);
            for x in s {
                if !out.contains(&x) {
                    out.push(x);
                }
            }
        }
        out.truncate(8);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn german_and_english() {
        let s = SpellState::default();
        let langs = vec!["de".to_string(), "en".to_string()];
        let words: Vec<String> = [
            "bitte", "Bitte", "sehen", "schicken", "Wochenende", "Biergarten", "Rechnungsadresse", "Grüße", "receive", "E-Mail",
            "Rechnnug", "schiken", "recieve",
        ]
        .iter()
        .map(|w| w.to_string())
        .collect();
        assert_eq!(s.misspelled(&langs, &words), vec!["Rechnnug", "schiken", "recieve"]);
        assert!(s.suggest(&langs, "schiken").contains(&"schicken".to_string()));
        assert_eq!(s.suggest(&langs, "Rechnnug")[0], "Rechnung");
        // Nur Englisch: deutsche Wörter sind falsch
        assert_eq!(s.misspelled(&["en".into()], &["Wochenende".into()]), vec!["Wochenende"]);
        // Unbekannte Sprache → nichts markieren
        assert!(s.misspelled(&["xx".into()], &["Quatsch".into()]).is_empty());
    }
}
