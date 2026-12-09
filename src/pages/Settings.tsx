import { useEffect, useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api, inTauri } from "../api";
import { createBackup, decryptSecrets, parseBackup, restoreBackup } from "../backup";
import { useDialogs } from "../dialogs";
import { BUILTIN_LANGS, forgetSpeller } from "../spell";
import { store } from "../store";
import type { Account, DbStats, ExtraDictionary, Settings } from "../types";

interface Props {
  settings: Settings;
  setSettings: (s: Settings) => void;
  accounts: Account[];
  onEditAccount: (a: Account) => void;
  onRemoveAccount: (a: Account) => void;
  onRestored: () => void;
  onCacheCleared: () => void;
  toast: (t: string) => void;
}

export default function SettingsPage(p: Props) {
  const s = p.settings;
  const [dicts, setDicts] = useState<ExtraDictionary[]>(store.dicts());
  const [nd, setNd] = useState({ code: "", label: "", affUrl: "", dicUrl: "" });
  const [withPw, setWithPw] = useState(false);
  const dialogs = useDialogs();
  const [msg, setMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<DbStats | null>(null);
  const loadStats = () => { if (inTauri()) api.dbStats().then(setStats).catch(() => setStats(null)); };
  useEffect(loadStats, []);

  async function clearCache() {
    const ok = await dialogs.confirm({
      title: "Lokalen Speicher leeren?",
      message: <><p>Alle lokal gespeicherten Nachrichten werden gelöscht und danach neu vom Server abgeglichen.</p>
        <p className="muted">Die E-Mails auf den Servern bleiben unverändert. Der erneute Abgleich kann je nach Postfachgröße dauern.</p></>,
      confirmLabel: "Leeren & neu abgleichen",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.dbClear();
      loadStats();
      p.onCacheCleared();
      p.toast("Lokaler Speicher geleert – Abgleich läuft.");
    } catch (e) {
      setMsg("Leeren fehlgeschlagen: " + e);
    }
  }

  const allLangs: [string, string][] = [...Object.entries(BUILTIN_LANGS), ...dicts.map((d) => [d.code, d.label] as [string, string])];
  const toggleLang = (code: string) =>
    p.setSettings({ ...s, spellLanguages: s.spellLanguages.includes(code) ? s.spellLanguages.filter((c) => c !== code) : [...s.spellLanguages, code] });

  function addDict(d: ExtraDictionary) {
    forgetSpeller(d.code);
    const next = [...dicts.filter((x) => x.code !== d.code), d];
    setDicts(next); store.saveDicts(next);
    if (!s.spellLanguages.includes(d.code)) p.setSettings({ ...s, spellLanguages: [...s.spellLanguages, d.code] });
    setNd({ code: "", label: "", affUrl: "", dicUrl: "" });
    p.toast(`Wörterbuch „${d.label}“ hinzugefügt.`);
  }

  async function downloadDict() {
    if (!nd.code || !nd.affUrl || !nd.dicUrl) return setMsg("Bitte Sprachcode sowie .aff- und .dic-URL angeben.");
    try {
      setMsg("Wird heruntergeladen …");
      const [aff, dic] = await Promise.all([nd.affUrl, nd.dicUrl].map((u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: HTTP ${r.status}`); return r.text(); })));
      addDict({ code: nd.code, label: nd.label || nd.code, aff, dic });
      setMsg(null);
    } catch (e) {
      setMsg("Download fehlgeschlagen: " + e);
    }
  }

  async function importDict() {
    if (!nd.code) return setMsg("Bitte zuerst einen Sprachcode angeben (z. B. fr).");
    try {
      const aff = await open({ title: ".aff-Datei wählen", filters: [{ name: "Hunspell-Affix", extensions: ["aff"] }] });
      const dic = await open({ title: ".dic-Datei wählen", filters: [{ name: "Hunspell-Wörterbuch", extensions: ["dic"] }] });
      if (typeof aff !== "string" || typeof dic !== "string") return;
      addDict({ code: nd.code, label: nd.label || nd.code, aff: await api.readTextFile(aff), dic: await api.readTextFile(dic) });
      setMsg(null);
    } catch (e) {
      setMsg("Import fehlgeschlagen: " + e);
    }
  }

  function removeDict(code: string) {
    const next = dicts.filter((d) => d.code !== code);
    setDicts(next); store.saveDicts(next); forgetSpeller(code);
    p.setSettings({ ...s, spellLanguages: s.spellLanguages.filter((c) => c !== code) });
  }

  async function doBackup() {
    try {
      let passphrase: string | undefined;
      if (withPw) {
        const pw = await dialogs.password({
          title: "Sicherung verschlüsseln",
          message: "Die Passwörter deiner Konten werden mit dieser Passphrase verschlüsselt (AES-256). Ohne sie lassen sie sich nicht wiederherstellen – bitte gut merken.",
          requireRepeat: true,
          minLength: 8,
          confirmLabel: "Weiter",
        });
        if (pw === null) return;
        passphrase = pw;
      }
      const path = await save({ title: "Sicherung speichern", defaultPath: `SlaxxMAIL-Sicherung-${new Date().toISOString().slice(0, 10)}.slaxxbackup`,
        filters: [{ name: "SlaxxMAIL-Sicherung", extensions: ["slaxxbackup"] }] });
      if (!path) return;
      const b = await createBackup(passphrase);
      await api.writeTextFile(path, JSON.stringify(b, null, 2));
      setMsg(null);
      p.toast(passphrase ? "Sicherung (mit verschlüsselten Passwörtern) gespeichert." : "Sicherung gespeichert.");
    } catch (e) {
      setMsg("Sicherung fehlgeschlagen: " + e);
    }
  }

  async function doRestore() {
    try {
      const path = await open({ title: "Sicherung wiederherstellen", multiple: false, directory: false,
        filters: [{ name: "SlaxxMAIL-Sicherung", extensions: ["slaxxbackup", "json"] }] });
      if (typeof path !== "string") return;
      const b = parseBackup(await api.readTextFile(path));

      const existingIds = new Set(p.accounts.map((a) => a.id));
      const overwritten = b.accounts.filter((a) => existingIds.has(a.id)).length;
      const ok = await dialogs.confirm({
        title: "Sicherung wiederherstellen?",
        message: (
          <>
            <p>Sicherung vom <b>{b.createdAt ? new Date(b.createdAt).toLocaleString("de-DE") : "unbekannten Datum"}</b> mit {b.accounts.length} Konto/Konten
              {b.secrets ? " und verschlüsselten Passwörtern" : ""}.</p>
            <p>Folgendes wird <b>überschrieben</b>:</p>
            <ul>
              <li>deine App-Einstellungen (Design, Ansicht, Signatur, Sprachen)</li>
              {overwritten > 0 && <li>{overwritten} vorhandene(s) Konto/Konten mit gleicher Kennung</li>}
              {b.dictionaries.length > 0 && <li>nachgeladene Wörterbücher mit gleichem Sprachcode</li>}
            </ul>
            <p className="muted">Andere vorhandene Konten bleiben erhalten. E-Mails auf den Servern sind nicht betroffen.</p>
          </>
        ),
        confirmLabel: "Wiederherstellen",
        danger: true,
      });
      if (!ok) return;

      let passwords: Record<string, string> = {};
      if (b.secrets) {
        const pw = await dialogs.password({
          title: "Passphrase eingeben",
          message: "Diese Sicherung enthält verschlüsselte Passwörter. Gib die Passphrase ein, die du beim Erstellen der Sicherung gewählt hast.",
          confirmLabel: "Entschlüsseln",
          skipLabel: "Ohne Passwörter wiederherstellen",
          validate: async (candidate) => {
            try {
              passwords = await decryptSecrets(b, candidate);
              return null;
            } catch (err) {
              return err instanceof Error ? err.message : String(err);
            }
          },
        });
        if (pw === null) return;
        if (pw === "") passwords = {};
      }

      const r = await restoreBackup(b, passwords);
      setDicts(store.dicts());
      setMsg(`${r.accounts} Konto/Konten und ${r.passwords} Passwort/Passwörter wiederhergestellt.` +
        (b.secrets && r.passwords === 0 ? " Passwörter bitte unter „Konten → Bearbeiten“ neu eingeben." : ""));
      p.onRestored();
    } catch (e) {
      setMsg("Wiederherstellung fehlgeschlagen: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  return (
    <div className="article">
      <h1>Einstellungen</h1>
      {msg && <p className="status busy">{msg}</p>}

      <h2>Konten</h2>
      {p.accounts.length === 0 && <p className="muted">Noch keine Konten.</p>}
      {p.accounts.map((a) => (
        <div key={a.id} className="card row">
          <i className="dot" style={{ background: a.color }} />
          <div className="grow"><b>{a.name}</b><div className="muted">{a.email} · {a.imapHost}</div></div>
          <button className="btn" onClick={() => p.onEditAccount(a)}>Bearbeiten</button>
          <button className="btn danger" onClick={() => p.onRemoveAccount(a)}>Entfernen</button>
        </div>
      ))}

      <h2>Darstellung</h2>
      <div className="card form">
        <label>Farbschema
          <select value={s.theme} onChange={(e) => p.setSettings({ ...s, theme: e.target.value as Settings["theme"] })}>
            <option value="dark">Nachtmodus (Slaxx-Marineblau)</option>
            <option value="light">Tagmodus (Slaxx-Hellblau)</option>
          </select>
        </label>
        <label>Posteingang
          <select value={s.viewMode} onChange={(e) => p.setSettings({ ...s, viewMode: e.target.value as Settings["viewMode"] })}>
            <option value="unified">Gemeinsamer Posteingang aller Konten</option>
            <option value="separate">Getrennte Ordnerbäume pro Konto</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={s.showImages} onChange={(e) => p.setSettings({ ...s, showImages: e.target.checked })} />
          Bilder in E-Mails automatisch anzeigen
        </label>
        <p className="muted small">Standardmäßig aus: Bilder werden blockiert – auch unsichtbare Zählpixel, mit denen Absender sehen, ob und wann du eine Mail
          geöffnet hast. Einzelne Mails kannst du jederzeit mit „Bilder anzeigen“ freigeben. Bilder werden nie gespeichert.</p>
        <label>Signatur
          <textarea rows={3} value={s.signature} onChange={(e) => p.setSettings({ ...s, signature: e.target.value })} />
        </label>
      </div>

      <h2>Lokaler Speicher</h2>
      <div className="card">
        <p>Alle Mails deiner Konten werden in einer <b>verschlüsselten Datenbank</b> (SQLCipher, AES-256) auf diesem Computer gespeichert.
          Den Schlüssel kennt nur SlaxxMAIL – er liegt im Schlüsselbund deines Systems. Gespeichert werden Kopfzeilen, Text und HTML,
          aber keine Bilder und keine Anhänge.</p>
        {stats ? (
          <ul className="muted">
            <li>{stats.messages.toLocaleString("de-DE")} Nachrichten, davon {stats.withText.toLocaleString("de-DE")} mit gespeichertem Text
              {stats.pending > 0 ? ` (${stats.pending.toLocaleString("de-DE")} werden noch geladen)` : ""}</li>
            <li>Größe: {(stats.bytes / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB</li>
            <li className="small">Datei: <code>{stats.path}</code></li>
          </ul>
        ) : <p className="muted">{inTauri() ? "Keine Angaben verfügbar." : "Nur in der Desktop-App verfügbar."}</p>}
        <div className="actions">
          <button className="btn" onClick={loadStats}>Aktualisieren</button>
          <button className="btn danger" onClick={clearCache}>Leeren &amp; neu abgleichen …</button>
        </div>
      </div>

      <h2>Rechtschreibprüfung</h2>
      <div className="card">
        <p>Aktive Sprachen:</p>
        <div className="langs">
          {allLangs.map(([code, label]) => (
            <label key={code} className="check">
              <input type="checkbox" checked={s.spellLanguages.includes(code)} onChange={() => toggleLang(code)} /> {label} ({code})
              {!BUILTIN_LANGS[code] && <button className="chip" onClick={() => removeDict(code)}>entfernen</button>}
            </label>
          ))}
        </div>
        <h3>Weitere Sprache nachladen</h3>
        <p className="muted">Hunspell-Wörterbücher (.aff + .dic), z. B. aus github.com/wooorm/dictionaries – etwa
          <code> https://raw.githubusercontent.com/wooorm/dictionaries/main/dictionaries/fr/index.aff</code>.</p>
        <div className="grid2">
          <label>Sprachcode<input value={nd.code} onChange={(e) => setNd({ ...nd, code: e.target.value.trim() })} placeholder="fr" /></label>
          <label>Bezeichnung<input value={nd.label} onChange={(e) => setNd({ ...nd, label: e.target.value })} placeholder="Französisch" /></label>
          <label>URL der .aff-Datei<input value={nd.affUrl} onChange={(e) => setNd({ ...nd, affUrl: e.target.value })} /></label>
          <label>URL der .dic-Datei<input value={nd.dicUrl} onChange={(e) => setNd({ ...nd, dicUrl: e.target.value })} /></label>
        </div>
        <div className="actions">
          <button className="btn" onClick={importDict}>Aus Datei importieren …</button>
          <button className="btn primary" onClick={downloadDict}>Herunterladen</button>
        </div>
      </div>

      <h2>Sicherung &amp; Wiederherstellung</h2>
      <div className="card">
        <p>Sichert Konten-Einstellungen, App-Einstellungen und nachgeladene Wörterbücher in eine <code>.slaxxbackup</code>-Datei.
          E-Mails selbst bleiben auf dem Server und werden nicht gesichert – nach einer Wiederherstellung werden sie automatisch neu abgeglichen.</p>
        <label className="check"><input type="checkbox" checked={withPw} onChange={(e) => setWithPw(e.target.checked)} /> Passwörter mitsichern (AES-256-verschlüsselt)</label>
        {withPw && <p className="muted small">Die Passphrase (mind. 8 Zeichen) wird beim Erstellen abgefragt.</p>}
        <div className="actions">
          <button className="btn" onClick={doRestore}>Wiederherstellen …</button>
          <button className="btn primary" onClick={doBackup}>Sicherung erstellen …</button>
        </div>
      </div>
    </div>
  );
}
