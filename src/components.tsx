import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { PROVIDERS, guessProvider } from "./providers";
import { WORD_RE, addUserWord, findMisspelled, suggest } from "./spell";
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
  const [status, setStatus] = useState<{ kind: "ok" | "err" | "busy"; text: string } | null>(null);
  const set = <K extends keyof ComposeDraft>(k: K, v: ComposeDraft[K]) => setD((x) => ({ ...x, [k]: v }));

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
        <label>Betreff<input value={d.subject} onChange={(e) => set("subject", e.target.value)} spellCheck lang={props.spellLanguages[0] ?? "de"} /></label>
        <SpellTextarea value={d.body} onChange={(v) => set("body", v)} langs={props.spellLanguages} placeholder="Deine Nachricht …" />
        <p className="muted small spell-hint">
          {props.spellLanguages.length
            ? <>Rechtschreibung ({props.spellLanguages.join(", ").toUpperCase()}): Unbekannte Wörter werden rot unterkringelt – Rechtsklick darauf zeigt Vorschläge.</>
            : <>Rechtschreibprüfung ist aus (Einstellungen → Rechtschreibprüfung).</>}
        </p>
        {status && <p className={"status " + status.kind}>{status.text}</p>}
        <div className="actions">
          <button className="btn ghost" onClick={props.onClose}>Verwerfen</button>
          <button className="btn primary" onClick={send}>Senden ➤</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- Textfeld mit Rechtschreibprüfung ----------------
/**
 * Textfeld, in dem unbekannte Wörter direkt rot unterkringelt werden. Die Prüfung läuft im
 * Hintergrund-Thread und nur für neue Wörter – das Tippen hakt dadurch nie. Vorschläge werden
 * erst gesucht, wenn man ein markiertes Wort mit der rechten Maustaste anklickt.
 */
export function SpellTextarea(props: { value: string; onChange: (v: string) => void; langs: string[]; placeholder?: string }) {
  const { value, onChange, langs } = props;
  const ta = useRef<HTMLTextAreaElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const [bad, setBad] = useState<Set<string>>(new Set());
  const [caret, setCaret] = useState(-1);
  const [recheck, setRecheck] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; word: string; start: number; end: number; sugg: string[] | null } | null>(null);
  const langKey = langs.join(",");

  // Kurz nach dem Tippen prüfen (nur neue Wörter gehen an den Hintergrund-Thread)
  useEffect(() => {
    if (!langKey) { setBad(new Set()); return; }
    let alive = true;
    const t = setTimeout(() => {
      findMisspelled(value, langKey.split(","), store.dicts()).then((b) => { if (alive) setBad(b); }).catch(() => undefined);
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [value, langKey, recheck]);

  // Hintergrund mit den Markierungen – das Wort, das gerade getippt wird, bleibt unmarkiert
  const marked = useMemo(() => {
    const out: React.ReactNode[] = [];
    let last = 0;
    if (bad.size) {
      for (const m of value.matchAll(WORD_RE)) {
        const w = m[0];
        const start = m.index ?? 0;
        const end = start + w.length;
        if (!bad.has(w) || end === caret) continue;
        out.push(value.slice(last, start));
        out.push(<mark key={start} data-start={start}>{w}</mark>);
        last = end;
      }
    }
    out.push(value.slice(last) + "\n");
    return out;
  }, [value, bad, caret]);

  const syncScroll = () => { if (back.current && ta.current) back.current.scrollTop = ta.current.scrollTop; };
  useEffect(syncScroll, [marked]);

  function onContextMenu(e: React.MouseEvent<HTMLTextAreaElement>) {
    // Markiertes Wort unter dem Mauszeiger finden (liegt im Hintergrund unter dem Textfeld)
    let start = -1;
    const hit = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.tagName === "MARK" && back.current?.contains(el));
    if (hit) start = Number((hit as HTMLElement).dataset.start);
    else {
      const pos = e.currentTarget.selectionStart;
      for (const m of value.matchAll(WORD_RE)) {
        const s = m.index ?? 0;
        if (pos >= s && pos <= s + m[0].length && bad.has(m[0])) { start = s; break; }
      }
    }
    if (start < 0) return; // normales Kontextmenü (Kopieren, Einfügen …)
    const word = (value.slice(start).match(WORD_RE) ?? [""])[0];
    if (!word || !bad.has(word)) return;
    e.preventDefault();
    const end = start + word.length;
    setMenu({ x: e.clientX, y: e.clientY, word, start, end, sugg: null });
    suggest(word, langs, store.dicts())
      .then((sugg) => setMenu((m) => (m && m.start === start && m.word === word ? { ...m, sugg } : m)))
      .catch(() => setMenu((m) => (m ? { ...m, sugg: [] } : m)));
  }

  function replaceWord(by: string) {
    if (!menu) return;
    if (value.slice(menu.start, menu.end) === menu.word) {
      onChange(value.slice(0, menu.start) + by + value.slice(menu.end));
      const pos = menu.start + by.length;
      requestAnimationFrame(() => { ta.current?.focus(); ta.current?.setSelectionRange(pos, pos); });
    }
    setMenu(null);
  }

  function learn() {
    if (!menu) return;
    const w = menu.word;
    addUserWord(w);
    setBad((b) => { const n = new Set(b); n.delete(w); return n; });
    setRecheck((x) => x + 1);
    setMenu(null);
    ta.current?.focus();
  }

  // Menü schließen bei Klick daneben, Esc oder Fenstergröße
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const updateCaret = (el: HTMLTextAreaElement) => setCaret(el.selectionStart === el.selectionEnd ? el.selectionEnd : -1);

  return (
    <div className="spell-wrap">
      <div className="spell-back" ref={back} aria-hidden>{marked}</div>
      <textarea
        ref={ta}
        value={value}
        placeholder={props.placeholder}
        spellCheck={false}
        onChange={(e) => { onChange(e.target.value); updateCaret(e.target); }}
        onSelect={(e) => updateCaret(e.currentTarget)}
        onBlur={() => setCaret(-1)}
        onScroll={syncScroll}
        onContextMenu={onContextMenu}
      />
      {menu && (
        <div className="spell-menu" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 260) }}
          onMouseDown={(e) => e.stopPropagation()}>
          {menu.sugg === null ? <div className="muted small">Vorschläge werden gesucht …</div>
            : menu.sugg.length === 0 ? <div className="muted small">Keine Vorschläge</div>
            : menu.sugg.map((s) => <button key={s} onClick={() => replaceWord(s)}><b>{s}</b></button>)}
          <hr />
          <button onClick={learn}>„{menu.word}“ ins Wörterbuch</button>
        </div>
      )}
    </div>
  );
}
