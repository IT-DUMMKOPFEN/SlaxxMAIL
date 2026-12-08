import { useEffect, useState } from "react";
import { api } from "./api";
import { PROVIDERS, guessProvider } from "./providers";
import { checkText, type SpellIssue } from "./spell";
import { store, uid } from "./store";
import type { Account, ComposeDraft, Security } from "./types";

const COLORS = ["#2ec5ff", "#4f7dff", "#9b6bff", "#20d39a", "#ffb547", "#ff6b8b"];

export function Modal(props: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="modal-backdrop" onMouseDown={props.onClose}>
      <div className={"modal" + (props.wide ? " wide" : "")} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{props.title}</h2>
          <button className="icon-btn" onClick={props.onClose} title="Schließen">✕</button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

// ---------------- Konto hinzufügen / bearbeiten ----------------
export function AccountDialog(props: { initial?: Account; onSave: (a: Account) => void; onClose: () => void }) {
  const init = props.initial;
  const [provider, setProvider] = useState(init ? "custom" : "gmail");
  const [acc, setAcc] = useState<Account>(
    init ?? {
      id: uid(), name: "", email: "", username: "",
      imapHost: "imap.gmail.com", imapPort: 993, imapSecurity: "ssl",
      smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecurity: "ssl",
      color: COLORS[store.accounts().length % COLORS.length],
    },
  );
  const [password, setPassword] = useState("");
  const [status, setStatus] = useState<{ kind: "ok" | "err" | "busy"; text: string } | null>(null);
  const p = PROVIDERS.find((x) => x.id === provider)!;

  const set = <K extends keyof Account>(k: K, v: Account[K]) => setAcc((a) => ({ ...a, [k]: v }));

  function applyProvider(id: string) {
    setProvider(id);
    const pr = PROVIDERS.find((x) => x.id === id)!;
    if (id !== "custom")
      setAcc((a) => ({ ...a, imapHost: pr.imapHost, imapPort: pr.imapPort, imapSecurity: pr.imapSecurity,
        smtpHost: pr.smtpHost, smtpPort: pr.smtpPort, smtpSecurity: pr.smtpSecurity }));
  }

  function onEmail(v: string) {
    setAcc((a) => ({ ...a, email: v, username: !a.username || a.username === a.email ? v : a.username }));
    if (!init && v.includes("@")) applyProvider(guessProvider(v));
  }

  async function save(test: boolean) {
    if (!acc.email || !acc.imapHost || !acc.smtpHost) return setStatus({ kind: "err", text: "Bitte E-Mail-Adresse und Server angeben." });
    if (!init && !password) return setStatus({ kind: "err", text: "Bitte (App-)Passwort angeben." });
    try {
      if (test) {
        setStatus({ kind: "busy", text: "Verbindung wird geprüft …" });
        await api.testAccount(acc, password || (await api.getPassword(acc.id)));
      }
      if (password) await api.setPassword(acc.id, password);
      props.onSave({ ...acc, name: acc.name || acc.email });
    } catch (e) {
      setStatus({ kind: "err", text: String(e) });
    }
  }

  const sec = (v: Security, on: (s: Security) => void) => (
    <select value={v} onChange={(e) => on(e.target.value as Security)}>
      <option value="ssl">SSL/TLS</option>
      <option value="starttls">STARTTLS</option>
    </select>
  );

  return (
    <Modal title={init ? "Konto bearbeiten" : "Konto hinzufügen"} onClose={props.onClose}>
      <div className="form">
        <label>Anbieter
          <select value={provider} onChange={(e) => applyProvider(e.target.value)}>
            {PROVIDERS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <p className="hint">ℹ️ {p.hint}</p>
        <label>Anzeigename<input value={acc.name} onChange={(e) => set("name", e.target.value)} placeholder="Max Mustermann" /></label>
        <label>E-Mail-Adresse<input value={acc.email} onChange={(e) => onEmail(e.target.value)} placeholder="name@beispiel.de" /></label>
        <label>Benutzername<input value={acc.username} onChange={(e) => set("username", e.target.value)} /></label>
        <label>{init ? "Neues Passwort (leer = unverändert)" : "App-Passwort"}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <details open={provider === "custom"}>
          <summary>Servereinstellungen</summary>
          <div className="grid3">
            <label>IMAP-Server<input value={acc.imapHost} onChange={(e) => set("imapHost", e.target.value)} /></label>
            <label>Port<input type="number" value={acc.imapPort} onChange={(e) => set("imapPort", +e.target.value)} /></label>
            <label>Sicherheit{sec(acc.imapSecurity, (s) => set("imapSecurity", s))}</label>
            <label>SMTP-Server<input value={acc.smtpHost} onChange={(e) => set("smtpHost", e.target.value)} /></label>
            <label>Port<input type="number" value={acc.smtpPort} onChange={(e) => set("smtpPort", +e.target.value)} /></label>
            <label>Sicherheit{sec(acc.smtpSecurity, (s) => set("smtpSecurity", s))}</label>
          </div>
        </details>
        <label>Farbe
          <div className="colors">
            {COLORS.map((c) => (
              <button key={c} className={"swatch" + (acc.color === c ? " on" : "")} style={{ background: c }} onClick={() => set("color", c)} />
            ))}
          </div>
        </label>
        {status && <p className={"status " + status.kind}>{status.text}</p>}
        <div className="actions">
          <button className="btn ghost" onClick={() => save(false)}>Ohne Test speichern</button>
          <button className="btn primary" onClick={() => save(true)}>Prüfen &amp; speichern</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- Verfassen / Antworten / Weiterleiten ----------------
export function Composer(props: {
  draft: ComposeDraft;
  accounts: Account[];
  spellLanguages: string[];
  onClose: () => void;
  onSent: () => void;
}) {
  const [d, setD] = useState(props.draft);
  const [issues, setIssues] = useState<SpellIssue[] | null>(null);
  const [status, setStatus] = useState<{ kind: "ok" | "err" | "busy"; text: string } | null>(null);
  const set = <K extends keyof ComposeDraft>(k: K, v: ComposeDraft[K]) => setD((x) => ({ ...x, [k]: v }));

  // Rechtschreibprüfung automatisch (verzögert) beim Tippen
  useEffect(() => {
    const t = setTimeout(() => {
      checkText(d.subject + "\n" + d.body, props.spellLanguages, store.dicts()).then(setIssues).catch(() => setIssues(null));
    }, 700);
    return () => clearTimeout(t);
  }, [d.body, d.subject, props.spellLanguages]);

  function replace(word: string, by: string) {
    const re = new RegExp(`(?<![\\p{L}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "gu");
    setD((x) => ({ ...x, body: x.body.replace(re, by), subject: x.subject.replace(re, by) }));
  }

  const split = (s: string) => s.split(/[,;]/).map((x) => x.trim()).filter(Boolean);

  async function send() {
    const acc = props.accounts.find((a) => a.id === d.accountId);
    if (!acc) return setStatus({ kind: "err", text: "Bitte ein Absenderkonto wählen." });
    if (!split(d.to).length) return setStatus({ kind: "err", text: "Bitte mindestens einen Empfänger angeben." });
    setStatus({ kind: "busy", text: "Wird gesendet …" });
    try {
      await api.sendMail(acc, { to: split(d.to), cc: split(d.cc), bcc: split(d.bcc), subject: d.subject, body: d.body, inReplyTo: d.inReplyTo });
      props.onSent();
    } catch (e) {
      setStatus({ kind: "err", text: String(e) });
    }
  }

  return (
    <Modal title="Neue Nachricht" onClose={props.onClose} wide>
      <div className="composer">
        <label>Von
          <select value={d.accountId} onChange={(e) => set("accountId", e.target.value)}>
            {props.accounts.map((a) => <option key={a.id} value={a.id}>{a.name} &lt;{a.email}&gt;</option>)}
          </select>
        </label>
        <label>An<input value={d.to} onChange={(e) => set("to", e.target.value)} placeholder="empfaenger@beispiel.de, …" /></label>
        <div className="grid2">
          <label>Kopie (CC)<input value={d.cc} onChange={(e) => set("cc", e.target.value)} /></label>
          <label>Blindkopie (BCC)<input value={d.bcc} onChange={(e) => set("bcc", e.target.value)} /></label>
        </div>
        <label>Betreff<input value={d.subject} onChange={(e) => set("subject", e.target.value)} spellCheck /></label>
        <textarea value={d.body} onChange={(e) => set("body", e.target.value)} spellCheck lang="de" placeholder="Deine Nachricht …" />
        <div className="spell">
          <strong>Rechtschreibung ({props.spellLanguages.join(", ").toUpperCase() || "aus"}):</strong>{" "}
          {issues === null ? "wird geladen …" : issues.length === 0 ? "✓ keine Fehler gefunden" : (
            <span className="issues">
              {issues.map((i) => (
                <span key={i.word} className="issue">
                  <u>{i.word}</u>
                  {i.suggestions.length ? " → " : " (keine Vorschläge)"}
                  {i.suggestions.map((s) => <button key={s} className="chip" onClick={() => replace(i.word, s)}>{s}</button>)}
                </span>
              ))}
            </span>
          )}
        </div>
        {status && <p className={"status " + status.kind}>{status.text}</p>}
        <div className="actions">
          <button className="btn ghost" onClick={props.onClose}>Verwerfen</button>
          <button className="btn primary" onClick={send}>Senden ➤</button>
        </div>
      </div>
    </Modal>
  );
}
