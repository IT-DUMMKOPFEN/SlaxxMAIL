/**
 * Eigene Dialoge statt window.prompt/confirm/alert.
 * Hintergrund: In der Tauri-WebView (v. a. WKWebView auf macOS) werden die nativen
 * Browser-Dialoge nicht angezeigt bzw. liefern sofort null/false zurück.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export interface ConfirmOptions {
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface PasswordOptions {
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  /** Zweites Feld zur Bestätigung anzeigen (z. B. beim Erstellen einer Sicherung). */
  requireRepeat?: boolean;
  minLength?: number;
  /** Prüft das Passwort; gibt eine Fehlermeldung zurück, solange es falsch ist (Dialog bleibt offen). */
  validate?: (password: string) => Promise<string | null> | string | null;
  /** Optionaler dritter Knopf, z. B. „Ohne Passwörter fortfahren“ – liefert dann "" zurück. */
  skipLabel?: string;
}

interface Api {
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  /** Liefert das Passwort, "" bei skipLabel oder null bei Abbruch. */
  password: (o: PasswordOptions) => Promise<string | null>;
}

type Pending =
  | { id: number; kind: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { id: number; kind: "password"; opts: PasswordOptions; resolve: (v: string | null) => void };

let nextId = 1;

const Ctx = createContext<Api | null>(null);

export function useDialogs(): Api {
  const c = useContext(Ctx);
  if (!c) throw new Error("useDialogs außerhalb von <DialogProvider>");
  return c;
}

/** Ist gerade irgendein Dialog offen? (für globale Tastenkürzel) */
export const anyModalOpen = () => document.querySelector(".modal-backdrop") !== null;

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [queue, setQueue] = useState<Pending[]>([]);
  const current = queue[0];
  const finish = useCallback(() => setQueue((q) => q.slice(1)), []);

  const api: Api = {
    confirm: (opts) => new Promise((resolve) => setQueue((q) => [...q, { id: nextId++, kind: "confirm", opts, resolve }])),
    password: (opts) => new Promise((resolve) => setQueue((q) => [...q, { id: nextId++, kind: "password", opts, resolve }])),
  };
  const apiRef = useRef(api);

  return (
    <Ctx.Provider value={apiRef.current}>
      {children}
      {current?.kind === "confirm" && (
        <ConfirmDialog key={current.id} opts={current.opts} onDone={(v) => { current.resolve(v); finish(); }} />
      )}
      {current?.kind === "password" && (
        <PasswordDialog key={current.id} opts={current.opts} onDone={(v) => { current.resolve(v); finish(); }} />
      )}
    </Ctx.Provider>
  );
}

/** Esc schließt den obersten Dialog – im Capture-Modus, damit andere Tasten-Handler nichts abbekommen. */
function useEscape(onEscape: () => void) {
  const ref = useRef(onEscape);
  ref.current = onEscape;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ref.current(); }
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, []);
}

function Shell(props: { title: string; onCancel: () => void; children: React.ReactNode }) {
  useEscape(props.onCancel);
  return (
    <div className="modal-backdrop dialog-layer" onMouseDown={props.onCancel}>
      <div className="modal dialog" role="dialog" aria-modal="true" aria-label={props.title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{props.title}</h2>
          <button type="button" className="icon-btn" onClick={props.onCancel} title="Abbrechen (Esc)">✕</button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

function ConfirmDialog({ opts, onDone }: { opts: ConfirmOptions; onDone: (v: boolean) => void }) {
  return (
    <Shell title={opts.title} onCancel={() => onDone(false)}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); onDone(true); }}>
        <div className="dialog-msg">{opts.message}</div>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={() => onDone(false)}>{opts.cancelLabel ?? "Abbrechen"}</button>
          <button type="submit" className={"btn " + (opts.danger ? "danger-solid" : "primary")} autoFocus>
            {opts.confirmLabel ?? "OK"}
          </button>
        </div>
      </form>
    </Shell>
  );
}

function PasswordField(props: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <label>{props.label}
      <div className="pw-field">
        <input type={show ? "text" : "password"} value={props.value} autoFocus={props.autoFocus}
          autoComplete="off" spellCheck={false} onChange={(e) => props.onChange(e.target.value)} />
        <button type="button" className="icon-btn" onClick={() => setShow((s) => !s)}
          title={show ? "Passwort verbergen" : "Passwort anzeigen"} aria-label={show ? "Passwort verbergen" : "Passwort anzeigen"}>
          {show ? "🙈" : "👁️"}
        </button>
      </div>
    </label>
  );
}

function PasswordDialog({ opts, onDone }: { opts: PasswordOptions; onDone: (v: string | null) => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const min = opts.minLength ?? 1;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (pw.length < min) return setError(min > 1 ? `Die Passphrase muss mindestens ${min} Zeichen lang sein.` : "Bitte die Passphrase eingeben.");
    if (opts.requireRepeat && pw !== pw2) return setError("Die beiden Eingaben stimmen nicht überein.");
    if (opts.validate) {
      setBusy(true); setError(null);
      try {
        const msg = await opts.validate(pw);
        if (msg) { setError(msg); setBusy(false); return; }
      } catch (err) {
        setError(String(err)); setBusy(false); return;
      }
    }
    onDone(pw);
  }

  return (
    <Shell title={opts.title} onCancel={() => !busy && onDone(null)}>
      <form className="form" onSubmit={submit}>
        {opts.message && <div className="dialog-msg">{opts.message}</div>}
        <PasswordField label="Passphrase" value={pw} onChange={(v) => { setPw(v); setError(null); }} autoFocus />
        {opts.requireRepeat && <PasswordField label="Passphrase wiederholen" value={pw2} onChange={(v) => { setPw2(v); setError(null); }} />}
        {error && <p className="status err" role="alert">{error}</p>}
        {busy && <p className="status busy">Wird geprüft …</p>}
        <div className="actions">
          {opts.skipLabel && <button type="button" className="btn ghost" disabled={busy} onClick={() => onDone("")}>{opts.skipLabel}</button>}
          <button type="button" className="btn ghost" disabled={busy} onClick={() => onDone(null)}>Abbrechen</button>
          <button type="submit" className="btn primary" disabled={busy}>{opts.confirmLabel ?? "OK"}</button>
        </div>
      </form>
    </Shell>
  );
}
