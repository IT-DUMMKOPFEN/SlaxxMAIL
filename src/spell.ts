import { invoke } from "@tauri-apps/api/core";
import { inTauri } from "./api";
import type { ExtraDictionary } from "./types";

// Die Prüfung läuft im Rust-Backend (spellbook, vollständiges Hunspell) – nie im Oberflächen-Thread.
// Deutsch und Englisch sind dort fest eingebaut; Zusatz-Wörterbücher werden einmalig übergeben.
export const BUILTIN_LANGS: Record<string, string> = { de: "Deutsch", en: "Englisch" };

/** Ergebnis je Wort (true = korrekt), getrennt nach Sprachauswahl */
const known = new Map<string, Map<string, boolean>>();
const loaded = new Set<string>();

const USER_KEY = "slaxx.userwords";
let userWords: Set<string> | null = null;
function words(): Set<string> {
  if (!userWords) {
    try {
      userWords = new Set(JSON.parse(localStorage.getItem(USER_KEY) ?? "[]"));
    } catch {
      userWords = new Set();
    }
  }
  return userWords;
}

/** Wort ins eigene Wörterbuch aufnehmen (wird nie mehr markiert). */
export function addUserWord(w: string) {
  words().add(w);
  localStorage.setItem(USER_KEY, JSON.stringify([...words()]));
}

/** Nach Änderung eines Zusatz-Wörterbuchs neu laden. */
export function forgetSpeller(code: string) {
  loaded.delete(code);
  known.clear();
  if (inTauri()) invoke("spell_forget", { code }).catch(() => undefined);
}

async function ensureLoaded(langs: string[], extras: ExtraDictionary[]) {
  for (const code of langs) {
    if (BUILTIN_LANGS[code] || loaded.has(code)) continue;
    const d = extras.find((x) => x.code === code);
    if (!d) continue;
    if (!(await invoke<boolean>("spell_loaded", { code }))) await invoke("spell_load", { code, aff: d.aff, dic: d.dic });
    loaded.add(code);
  }
}

/** Wörter eines Textes (mind. 2 Buchstaben, Bindestrich/Apostroph im Wort erlaubt). */
export const WORD_RE = /[\p{L}][\p{L}'’-]*[\p{L}]/gu;

/**
 * Liefert die Menge der falsch geschriebenen Wörter. Jedes Wort wird nur einmal geprüft,
 * danach kommt das Ergebnis aus dem Zwischenspeicher. Vorschläge werden hier NICHT gesucht.
 */
export async function findMisspelled(text: string, langs: string[], extras: ExtraDictionary[]): Promise<Set<string>> {
  const bad = new Set<string>();
  if (!langs.length || !inTauri()) return bad;
  const key = langs.join(",");
  let cache = known.get(key);
  if (!cache) known.set(key, (cache = new Map()));
  const all = new Set(text.match(WORD_RE) ?? []);
  const fresh = [...all].filter((w) => !cache!.has(w));
  if (fresh.length) {
    await ensureLoaded(langs, extras);
    const badFresh = new Set(await invoke<string[]>("spell_check", { langs, words: fresh }));
    for (const w of fresh) cache.set(w, !badFresh.has(w));
  }
  const user = words();
  for (const w of all) if (cache.get(w) === false && !user.has(w) && !user.has(w.toLowerCase())) bad.add(w);
  return bad;
}

/** Vorschläge für ein einzelnes Wort – nur auf Anfrage (Rechtsklick). */
export async function suggest(word: string, langs: string[], extras: ExtraDictionary[]): Promise<string[]> {
  if (!langs.length || !inTauri()) return [];
  await ensureLoaded(langs, extras);
  return invoke<string[]>("spell_suggest", { langs, word });
}
