import { api } from "./api";
import { store } from "./store";
import type { Account, ExtraDictionary, Settings } from "./types";

/** Aufbau einer SlaxxMAIL-Sicherungsdatei (*.slaxxbackup, JSON). */
export interface BackupFile {
  format: "slaxxmail-backup";
  version: 1;
  createdAt: string;
  accounts: Account[];
  settings: Settings;
  dictionaries: ExtraDictionary[];
  /** Nur vorhanden, wenn Passwörter mitgesichert wurden: AES-256-GCM, Schlüssel via PBKDF2 aus Passphrase. */
  secrets?: { salt: string; iv: string; data: string };
}

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(passphrase: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 250_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function createBackup(passphrase?: string): Promise<BackupFile> {
  const accounts = store.accounts();
  const backup: BackupFile = {
    format: "slaxxmail-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    accounts,
    settings: store.settings(),
    dictionaries: store.dicts(),
  };
  if (passphrase) {
    const pw: Record<string, string> = {};
    for (const a of accounts) {
      try {
        pw[a.id] = await api.getPassword(a.id);
      } catch {
        /* Konto ohne gespeichertes Passwort */
      }
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase, salt);
    const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(pw)));
    backup.secrets = { salt: b64(salt), iv: b64(iv), data: b64(data) };
  }
  return backup;
}

export function parseBackup(text: string): BackupFile {
  const b = JSON.parse(text) as BackupFile;
  if (b.format !== "slaxxmail-backup") throw new Error("Keine gültige SlaxxMAIL-Sicherung.");
  return b;
}

/** Stellt eine Sicherung wieder her. Bestehende Konten mit gleicher ID werden überschrieben. */
export async function restoreBackup(b: BackupFile, passphrase?: string): Promise<{ accounts: number; passwords: number }> {
  let passwords = 0;
  if (b.secrets) {
    if (!passphrase) throw new Error("Diese Sicherung enthält verschlüsselte Passwörter – bitte Passphrase angeben.");
    const key = await deriveKey(passphrase, unb64(b.secrets.salt));
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(b.secrets.iv) }, key, unb64(b.secrets.data));
    } catch {
      throw new Error("Passphrase falsch oder Datei beschädigt.");
    }
    const pw = JSON.parse(new TextDecoder().decode(plain)) as Record<string, string>;
    for (const [id, p] of Object.entries(pw)) {
      await api.setPassword(id, p);
      passwords++;
    }
  }
  const existing = store.accounts().filter((a) => !b.accounts.some((n) => n.id === a.id));
  store.saveAccounts([...existing, ...b.accounts]);
  store.saveSettings(b.settings);
  const dicts = store.dicts().filter((d) => !b.dictionaries.some((n) => n.code === d.code));
  store.saveDicts([...dicts, ...b.dictionaries]);
  return { accounts: b.accounts.length, passwords };
}
