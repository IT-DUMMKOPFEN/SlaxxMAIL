import { useState } from "react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import { createBackup, parseBackup, restoreBackup } from "../backup";
import { BUILTIN_LANGS, forgetSpeller } from "../spell";
import { store } from "../store";
import type { Account, ExtraDictionary, Settings } from "../types";

interface Props {
  settings: Settings;
  setSettings: (s: Settings) => void;
  accounts: Account[];
  onEditAccount: (a: Account) => void;
  onRemoveAccount: (a: Account) => void;
  onRestored: () => void;
  toast: (t: string) => void;
}

export default function SettingsPage(p: Props) {
  const s = p.settings;
  const [dicts, setDicts] = useState<ExtraDictionary[]>(store.dicts());
  const [nd, setNd] = useState({ code: "", label: "", affUrl: "", dicUrl: "" });
  const [withPw, setWithPw] = useState(false);
  const [pass, setPass] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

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
    if (withPw && pass.length < 8) return setMsg("Die Passphrase muss mindestens 8 Zeichen lang sein.");
    try {
      const path = await save({ title: "Sicherung speichern", defaultPath: `SlaxxMAIL-Sicherung-${new Date().toISOString().slice(0, 10)}.slaxxbackup`,
        filters: [{ name: "SlaxxMAIL-Sicherung", extensions: ["slaxxbackup"] }] });
      if (!path) return;
      const b = await createBackup(withPw ? pass : undefined);
      await api.writeTextFile(path, JSON.stringify(b, null, 2));
      setMsg(null); p.toast("Sicherung gespeichert.");
    } catch (e) {
      setMsg("Sicherung fehlgeschlagen: " + e);
    }
  }

  async function doRestore() {
    try {
      const path = await open({ title: "Sicherung wiederherstellen", filters: [{ name: "SlaxxMAIL-Sicherung", extensions: ["slaxxbackup", "json"] }] });
      if (typeof path !== "string") return;
      const b = parseBackup(await api.readTextFile(path));
      let pw: string | undefined;
      if (b.secrets) pw = prompt("Diese Sicherung enthält verschlüsselte Passwörter. Passphrase eingeben:") ?? undefined;
      const r = await restoreBackup(b, pw);
      setDicts(store.dicts());
      setMsg(`${r.accounts} Konto/Konten und ${r.passwords} Passwort/Passwörter wiederhergestellt.`);
      p.onRestored();
    } catch (e) {
      setMsg("Wiederherstellung fehlgeschlagen: " + e);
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
        <label>Anzahl geladener Nachrichten pro Ordner
          <input type="number" min={10} max={500} value={s.messageLimit} onChange={(e) => p.setSettings({ ...s, messageLimit: Math.max(10, +e.target.value) })} />
        </label>
        <label>Signatur
          <textarea rows={3} value={s.signature} onChange={(e) => p.setSettings({ ...s, signature: e.target.value })} />
        </label>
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
          E-Mails selbst bleiben auf dem Server und werden nicht gesichert.</p>
        <label className="check"><input type="checkbox" checked={withPw} onChange={(e) => setWithPw(e.target.checked)} /> Passwörter mitsichern (AES-256-verschlüsselt)</label>
        {withPw && <label>Passphrase (mind. 8 Zeichen)<input type="password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>}
        <div className="actions">
          <button className="btn" onClick={doRestore}>Wiederherstellen …</button>
          <button className="btn primary" onClick={doBackup}>Sicherung erstellen …</button>
        </div>
      </div>
    </div>
  );
}
