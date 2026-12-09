import type { Account, ExtraDictionary, Settings } from "./types";

const K = { accounts: "slaxx.accounts", settings: "slaxx.settings", dicts: "slaxx.dicts" };

export const DEFAULT_SETTINGS: Settings = {
  theme: "dark",
  viewMode: "unified",
  spellLanguages: ["de", "en"],
  signature: "",
  showImages: false,
};

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export const store = {
  accounts: () => load<Account[]>(K.accounts, []),
  saveAccounts: (a: Account[]) => localStorage.setItem(K.accounts, JSON.stringify(a)),
  settings: () => ({ ...DEFAULT_SETTINGS, ...load<Partial<Settings>>(K.settings, {}) }),
  saveSettings: (s: Settings) => localStorage.setItem(K.settings, JSON.stringify(s)),
  dicts: () => load<ExtraDictionary[]>(K.dicts, []),
  saveDicts: (d: ExtraDictionary[]) => localStorage.setItem(K.dicts, JSON.stringify(d)),
};

export const uid = () => crypto.randomUUID();

/** Zwischenspeicher (nur im Speicher) für den Papierkorb-Ordner je Konto; null = kein Papierkorb. */
export const trashCache = new Map<string, string | null>();
