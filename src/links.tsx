import { useEffect, useRef } from "react";
import { Modal } from "./components";

/** Ergebnis der Prüfung eines Links aus einer Mail. */
export interface LinkInfo {
  /** "web" = http(s), "mail" = mailto:, "anchor" = Sprung innerhalb der Mail, "blocked" = alles andere */
  kind: "web" | "mail" | "anchor" | "blocked";
  url: string;
  host: string;
  secure: boolean;
  /** sichtbarer Linktext, falls er wie eine andere Adresse aussieht (Phishing-Verdacht) */
  mismatch: string | null;
  /** Domain enthält internationale Zeichen (xn--) – kann bekannte Namen nachahmen */
  punycode: boolean;
}

/** Hostname aus einem Text, der wie eine Adresse aussieht („www.bank.de“, „https://bank.de/x“), sonst null. */
function hostLike(text: string): string | null {
  const t = text.trim().replace(/^<|>$/g, "");
  if (/\s/.test(t) || t.length > 200) return null;
  const m = t.match(/^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[:/?#]|$)/i);
  return m ? m[1].toLowerCase() : null;
}

/** Registrierbare Domain grob bestimmen (letzte zwei Teile, bei co.uk & Co. drei). */
function baseDomain(host: string): string {
  const p = host.replace(/^www\./, "").split(".");
  const two = p.slice(-2).join(".");
  return /^(co|com|org|net|gov|ac)\.[a-z]{2}$/.test(two) && p.length >= 3 ? p.slice(-3).join(".") : two;
}

export function analyzeLink(href: string, text = ""): LinkInfo {
  const raw = href.trim();
  const base: LinkInfo = { kind: "blocked", url: raw, host: "", secure: false, mismatch: null, punycode: false };
  if (raw.startsWith("#")) return { ...base, kind: "anchor" };
  if (/^mailto:/i.test(raw)) return { ...base, kind: "mail" };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return base;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return base;
  const host = u.hostname.toLowerCase();
  const shown = hostLike(text);
  const mismatch = shown && baseDomain(shown) !== baseDomain(host) ? text.trim() : null;
  return { kind: "web", url: u.href, host, secure: u.protocol === "https:", mismatch, punycode: host.split(".").some((l) => l.startsWith("xn--")) };
}

/** mailto:anna@x.de?subject=Hallo&body=… → Felder für eine neue Mail */
export function parseMailto(href: string): { to: string; cc: string; subject: string; body: string } {
  const rest = href.replace(/^mailto:/i, "");
  const [addr, query = ""] = rest.split("?");
  const p = new URLSearchParams(query);
  const dec = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
  const get = (k: string) => [...p.entries()].find(([key]) => key.toLowerCase() === k)?.[1] ?? "";
  return { to: dec(addr), cc: get("cc"), subject: get("subject"), body: get("body") };
}

/** Rückfrage vor dem Öffnen eines Links im Browser. */
export function LinkDialog(props: { info: LinkInfo; onOpen: () => void; onCopy: () => void; onClose: () => void }) {
  const { info } = props;
  const warn = !!info.mismatch || info.punycode;
  const openBtn = useRef<HTMLButtonElement>(null);
  const cancelBtn = useRef<HTMLButtonElement>(null);
  // Bei Verdacht steht der Fokus auf „Abbrechen“, sonst auf „Öffnen“ (Enter)
  useEffect(() => { (warn ? cancelBtn : openBtn).current?.focus(); }, [warn]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); props.onClose(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });
  return (
    <Modal title="Link öffnen?" onClose={props.onClose}>
      <div className="link-dlg">
        <p className="muted">Dieser Link führt zu:</p>
        <div className="link-host">{info.secure ? "🔒" : "⚠️"} {info.host}</div>
        <div className="link-url">{info.url}</div>
        {info.mismatch && (
          <p className="link-warn">⚠️ <b>Vorsicht:</b> Der angezeigte Text „{info.mismatch}“ passt nicht zur tatsächlichen Adresse.
            So arbeiten Betrugsmails (Phishing). Öffne den Link nur, wenn du dem Absender vertraust.</p>
        )}
        {info.punycode && (
          <p className="link-warn">⚠️ Die Adresse enthält internationale Sonderzeichen und kann bekannte Namen täuschend echt nachahmen.</p>
        )}
        {!info.secure && <p className="link-warn soft">Die Verbindung ist unverschlüsselt (http).</p>}
      </div>
      <div className="actions">
        <button className="btn" ref={cancelBtn} onClick={props.onClose}>Abbrechen</button>
        <button className="btn" onClick={props.onCopy}>Adresse kopieren</button>
        <button className={"btn " + (warn ? "danger" : "primary")} ref={openBtn} onClick={props.onOpen}>Im Browser öffnen</button>
      </div>
    </Modal>
  );
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

/** Macht Adressen in Textmails anklickbar (Klick → onLink). */
export function Linkified(props: { text: string; onLink: (href: string, text: string) => void }) {
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of props.text.matchAll(URL_RE)) {
    let url = m[0];
    // Satzzeichen am Ende gehören nicht zur Adresse (auch schließende Klammer ohne öffnende)
    while (/[.,;:!?)\]}>»“"']$/.test(url) && !(url.endsWith(")") && url.includes("("))) url = url.slice(0, -1);
    const start = m.index ?? 0;
    out.push(props.text.slice(last, start));
    const href = url.toLowerCase().startsWith("www.") ? `https://${url}` : url;
    out.push(
      <a key={start} href={href} onClick={(e) => { e.preventDefault(); props.onLink(href, url); }}>{url}</a>,
    );
    last = start + url.length;
  }
  out.push(props.text.slice(last));
  return <>{out}</>;
}
