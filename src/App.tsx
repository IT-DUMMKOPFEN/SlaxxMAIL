import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, inTauri, onSyncChanged, onSyncProgress } from "./api";
import { AccountDialog, Composer } from "./components";
import { anyModalOpen, useDialogs } from "./dialogs";
import { LinkDialog, Linkified, analyzeLink, parseMailto, type LinkInfo } from "./links";
import { store, trashCache } from "./store";
import type { Account, ComposeDraft, FolderInfo, FullMessage, MessageSummary, Settings, SyncProgress } from "./types";
import SettingsPage from "./pages/Settings";
import HelpPage from "./pages/Help";
import InfoPage from "./pages/Info";
import HistoryPage from "./pages/History";

type Page = "mail" | "settings" | "help" | "info" | "history";
/** Ausgewählter Ordner: accountId === "*" bedeutet gemeinsamer Posteingang */
interface Sel { accountId: string; folder: string }

const fmtDate = (ts: number) => {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("de-DE");
};

const FOLDER_DE: Record<string, string> = {
  inbox: "Posteingang", sent: "Gesendet", "sent items": "Gesendet", "sent messages": "Gesendet", drafts: "Entwürfe",
  trash: "Papierkorb", "deleted items": "Papierkorb", junk: "Spam", spam: "Spam", archive: "Archiv",
};
const SPECIAL_DE: Record<string, string> = {
  "\\sent": "Gesendet", "\\trash": "Papierkorb", "\\junk": "Spam", "\\drafts": "Entwürfe",
  "\\all": "Alle Nachrichten", "\\archive": "Archiv", "\\flagged": "Markiert",
};
const folderLabel = (f: string, special = "") => {
  if (f.toUpperCase() === "INBOX") return "Posteingang";
  const last = f.split(/[/.]/).pop() ?? f;
  return SPECIAL_DE[special.toLowerCase()] ?? FOLDER_DE[last.toLowerCase()] ?? last;
};

/** Seitengröße der Nachrichtenliste – beim Scrollen wird nachgeladen. */
const PAGE = 100;
/** Automatischer Abgleich aller Konten */
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

/** HTML-Mails: Content-Security-Policy blockiert Bilder (und alles Nachladen) – außer auf Wunsch. */
const CSP_BLOCK = "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; media-src 'none'; font-src 'none'";
const CSP_ALLOW = "default-src 'none'; style-src 'unsafe-inline'; img-src data: https: http:; media-src 'none'; font-src data:";
/** Automatische Weiterleitungen (<meta http-equiv="refresh">) entfernen – Mails dürfen nirgendwohin navigieren. */
const stripRefresh = (html: string) => html.replace(/<meta[^>]+http-equiv\s*=\s*["']?refresh[^>]*>/gi, "");
/** Skripte und on…-Attribute aus Mails entfernen (zusätzlich zur CSP, die sie ohnehin blockiert). */
const stripScripts = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<script\b[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");

/**
 * Winziges Skript im Mail-Rahmen: meldet Link-Klicks und die Tasten ↑/↓/Entf an die App (postMessage).
 * WebKit (macOS, Linux) führt in abgeschotteten Rahmen keine Ereignis-Überwachung der App aus – daher
 * läuft dieses eine Skript im Rahmen selbst. Die CSP erlaubt nur Skripte mit dem Einmal-Schlüssel (Nonce):
 * Skripte aus der Mail bleiben gesperrt, und ohne allow-same-origin hat der Rahmen keinen Zugriff auf die App.
 */
const FRAME_SCRIPT = `(function () {
  function send(m) { parent.postMessage(Object.assign({ slaxx: true }, m), "*"); }
  function link(e) {
    var t = e.target; while (t && t.nodeType !== 1) t = t.parentNode;
    var a = t && t.closest ? t.closest("a[href], area[href]") : null;
    if (!a) return;
    var h = a.getAttribute("href") || "";
    if (h.charAt(0) === "#") return;
    e.preventDefault(); e.stopPropagation();
    if (e.type === "click" || e.button === 1) send({ type: "link", href: h, text: a.textContent || "" });
  }
  document.addEventListener("click", link, true);
  document.addEventListener("auxclick", link, true);
  document.addEventListener("submit", function (e) { e.preventDefault(); }, true);
  document.addEventListener("keydown", function (e) {
    var k = e.key;
    if (k !== "ArrowUp" && k !== "ArrowDown" && k !== "Delete" && k !== "Backspace") return;
    if (!(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)) e.preventDefault();
    send({ type: "key", key: k, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, repeat: e.repeat });
  }, true);
})();`;

const newNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const mailDoc = (html: string, images: boolean) => {
  const nonce = newNonce();
  const csp = (images ? CSP_ALLOW : CSP_BLOCK) + `; script-src 'nonce-${nonce}'; frame-src 'none'; form-action 'none'`;
  return `<meta http-equiv="Content-Security-Policy" content="${csp}"><meta charset="utf-8">` +
    `<script nonce="${nonce}">${FRAME_SCRIPT}</script><style>a{cursor:pointer}</style>${stripScripts(stripRefresh(html))}`;
};
/** Wie lange eine Mail offen sein muss, bis sie als gelesen gilt (Überspringen mit ↑/↓ lässt sie ungelesen). */
const MARK_READ_MS = 700;

type Scope = "folder" | "account" | "all";
const msgKey = (m: { accountId: string; folder: string; uid: number }) => `${m.accountId}\u0000${m.folder}\u0000${m.uid}`;

interface TreeFolder extends FolderInfo { depth: number; label: string }

/** Ordnerliste als Baum: Unterordner direkt unter ihrem Elternordner, eingerückt. */
function folderTree(list: FolderInfo[] | undefined): TreeFolder[] {
  const all = list?.length ? list : [{ name: "INBOX", special: "", delim: "/", total: 0, unread: 0 }];
  const names = new Set(all.map((f) => f.name));
  const segs = (f: FolderInfo) => (f.delim ? f.name.split(f.delim) : [f.name]);
  const key = (f: FolderInfo) => segs(f).map((p, i) => (i === 0 && p.toUpperCase() === "INBOX" ? "\u0000" : p.toLowerCase())).join("\u0001");
  return [...all]
    .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
    .map((f) => {
      const p = segs(f);
      // Tiefe = Anzahl vorhandener Elternordner (nicht auswählbare wie „[Gmail]“ zählen nicht)
      let depth = 0;
      for (let i = 1; i < p.length; i++) if (names.has(p.slice(0, i).join(f.delim))) depth++;
      const label = f.special || p.length === 1 ? folderLabel(f.name, f.special) : p[p.length - 1];
      return { ...f, depth, label };
    });
}

function syncText(p: SyncProgress, name: string): string | null {
  const n = (x: number) => x.toLocaleString("de-DE");
  switch (p.phase) {
    case "folders": return `${name}: Ordner werden gelesen …`;
    case "headers": return `${name}: ${folderLabel(p.folder)} – ${n(p.done)} / ${n(p.total)} Nachrichten`;
    case "bodies": return `${name}: Texte werden gespeichert – ${n(p.done)} / ${n(p.total)}`;
    default: return null;
  }
}

const quote = (m: FullMessage) =>
  `\n\n\nAm ${new Date(m.date * 1000).toLocaleString("de-DE")} schrieb ${m.from}:\n` +
  m.text.split("\n").map((l) => "> " + l).join("\n");

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(store.settings());
  const [accounts, setAccountsState] = useState<Account[]>(store.accounts());
  const [page, setPage] = useState<Page>("mail");
  const [folders, setFolders] = useState<Record<string, FolderInfo[]>>({});
  const [sel, setSel] = useState<Sel>({ accountId: "*", folder: "INBOX" });
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  /** imagesHtml: undefined = Bilder werden geladen, null = keine nachladbaren Bilder (gespeichertes HTML genügt) */
  const [current, setCurrent] = useState<{ sum: MessageSummary; full?: FullMessage; images?: boolean; imagesHtml?: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("folder");
  const [sync, setSync] = useState<Record<string, SyncProgress>>({});
  const [link, setLink] = useState<LinkInfo | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem("slaxx.expanded") ?? "[]")); } catch { return new Set(); }
  });
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragRef = useRef<MessageSummary | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [accountDlg, setAccountDlg] = useState<{ initial?: Account } | null>(null);
  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dialogs = useDialogs();

  const setSettings = (s: Settings) => { setSettingsState(s); store.saveSettings(s); };
  const setAccounts = (a: Account[]) => { setAccountsState(a); store.saveAccounts(a); };
  const accById = useCallback((id: string) => accounts.find((a) => a.id === id), [accounts]);

  useEffect(() => { document.documentElement.dataset.theme = settings.theme; }, [settings.theme]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); } }, [toast]);

  // ---------- Ordner aus der lokalen Datenbank ----------
  const loadFolders = useCallback((accountId: string) => {
    if (!inTauri()) return;
    api.dbFolders(accountId).then((f) => setFolders((x) => ({ ...x, [accountId]: f }))).catch(() => undefined);
  }, []);
  useEffect(() => { accounts.forEach((a) => loadFolders(a.id)); }, [accounts, loadFolders]);

  // Wechsel der Ansicht: passende Auswahl setzen
  useEffect(() => {
    if (settings.viewMode === "unified") setSel({ accountId: "*", folder: "INBOX" });
    else if (accounts[0]) setSel({ accountId: accounts[0].id, folder: "INBOX" });
  }, [settings.viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Abgleich mit den Servern ----------
  const syncAll = useCallback(() => {
    if (!inTauri()) return;
    store.accounts().forEach((a) => api.syncAccount(a).catch(() => undefined));
  }, []);

  useEffect(() => {
    if (!inTauri()) return;
    // Reste entfernter Konten aufräumen, dann alle Konten abgleichen
    api.purgeUnknownAccounts(store.accounts().map((a) => a.id)).catch(() => undefined).finally(syncAll);
    const t = setInterval(syncAll, SYNC_INTERVAL_MS);
    return () => clearInterval(t);
  }, [syncAll]);

  useEffect(() => {
    const un = onSyncProgress((p) => setSync((x) => ({ ...x, [p.accountId]: p })));
    return () => { un.then((f) => f()); };
  }, []);

  // ---------- Nachrichtenliste (Ordner oder Suche), seitenweise ----------
  const searchScope = useMemo(() => {
    const acc = sel.accountId === "*" ? null : sel.accountId;
    if (scope === "all") return { accountId: null, folder: null };
    if (scope === "account") return { accountId: acc, folder: null };
    return { accountId: acc, folder: sel.folder };
  }, [scope, sel]);

  const listReq = useRef(0);
  const messagesRef = useRef<MessageSummary[]>([]);
  messagesRef.current = messages;
  const loadingMore = useRef(false);

  const loadList = useCallback(async (mode: "reset" | "more" | "refresh") => {
    if (!inTauri() || !accounts.length) { setMessages([]); setTotal(null); setHasMore(false); return; }
    if (mode === "more") { if (loadingMore.current) return; loadingMore.current = true; }
    const req = ++listReq.current;
    const offset = mode === "more" ? messagesRef.current.length : 0;
    const limit = mode === "refresh" ? Math.max(PAGE, messagesRef.current.length) : PAGE;
    if (mode !== "refresh") setLoading(true);
    try {
      const q = query.trim();
      const page = q
        ? await api.searchMessages(q, searchScope.accountId, searchScope.folder, offset, limit)
        : await api.listMessages(sel.accountId === "*" ? null : sel.accountId, sel.folder, offset, limit);
      if (req !== listReq.current) return;
      setMessages((old) => (mode === "more" ? [...old, ...page.messages] : page.messages));
      setTotal(page.total);
      setHasMore(page.hasMore);
    } catch (e) {
      setError(String(e));
    } finally {
      if (mode === "more") loadingMore.current = false;
      if (req === listReq.current) setLoading(false);
    }
  }, [accounts.length, query, searchScope, sel]);

  // Suche leicht verzögert starten
  useEffect(() => { const t = setTimeout(() => setQuery(search), 250); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setCurrent(null); }, [sel]);
  useEffect(() => { loadList("reset"); }, [loadList]);

  // Neue Daten aus dem Abgleich: Liste und Ordnerzähler aktualisieren (gebündelt)
  const loadListRef = useRef(loadList);
  loadListRef.current = loadList;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pending = new Set<string>();
    const un = onSyncChanged((c) => {
      pending.add(c.accountId);
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        pending.forEach((id) => loadFolders(id));
        pending.clear();
        loadListRef.current("refresh");
      }, 700);
    });
    return () => { un.then((f) => f()); if (timer) clearTimeout(timer); };
  }, [loadFolders]);

  function onListScroll(e: React.UIEvent<HTMLElement>) {
    const el = e.currentTarget;
    if (hasMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 400) loadList("more");
  }

  // ---------- Nachricht öffnen ----------
  const openKey = useRef("");
  async function open(m: MessageSummary) {
    const key = msgKey(m);
    openKey.current = key;
    setCurrent({ sum: m });
    const acc = accById(m.accountId);
    if (!acc) return;
    try {
      const full = await api.getMessage(acc, m.folder, m.uid);
      if (openKey.current !== key) return;
      setCurrent({ sum: m, full, images: false });
      if (settings.showImages && full.hasImages) showImages(m, full);
      if (!m.seen) {
        // Erst als gelesen markieren, wenn die Mail kurz offen bleibt – beim schnellen Durchblättern nicht
        setTimeout(() => {
          if (openKey.current !== key) return;
          setMessages((list) => list.map((x) => (msgKey(x) === key ? { ...x, seen: true } : x)));
          api.markSeen(acc, m.folder, m.uid, true).then(() => loadFolders(acc.id)).catch(() => undefined);
        }, MARK_READ_MS);
      }
    } catch (e) {
      if (openKey.current === key) setError(String(e));
    }
  }

  /** Bilder nur für diese Nachricht nachladen (werden nicht gespeichert). */
  async function showImages(m = current?.sum, full = current?.full) {
    if (!m || !full) return;
    const key = msgKey(m);
    const acc = accById(m.accountId);
    if (!acc) return;
    setCurrent({ sum: m, full, images: true, imagesHtml: undefined });
    try {
      const html = await api.loadImages(acc, m.folder, m.uid);
      if (openKey.current === key) setCurrent({ sum: m, full, images: true, imagesHtml: html });
    } catch (e) {
      if (openKey.current === key) {
        setCurrent({ sum: m, full, images: true, imagesHtml: null });
        setError(`Eingebettete Bilder konnten nicht geladen werden: ${e}`);
      }
    }
  }

  // ---------- Links in Mails ----------
  function onLink(href: string, text: string) {
    const info = analyzeLink(href, text);
    if (info.kind === "anchor") return;
    if (info.kind === "mail") {
      const mt = parseMailto(href);
      const accountId = current?.sum.accountId ?? (sel.accountId !== "*" ? sel.accountId : accounts[0]?.id);
      if (!accountId) return;
      setDraft({ accountId, to: mt.to, cc: mt.cc, bcc: "", subject: mt.subject, body: (mt.body ? mt.body + "\n" : "") + sig() });
      return;
    }
    if (info.kind === "blocked") {
      setToast("Dieser Link kann aus Sicherheitsgründen nicht geöffnet werden.");
      return;
    }
    setLink(info);
  }
  async function openLink() {
    if (!link) return;
    const url = link.url;
    setLink(null);
    try { await api.openUrl(url); } catch (e) { setError(String(e)); }
  }
  async function copyLink() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link.url); setToast("Adresse kopiert."); } catch { setError("Kopieren nicht möglich."); }
    setLink(null);
  }

  const onLinkRef = useRef(onLink);
  onLinkRef.current = onLink;
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined);

  // Meldungen aus dem Mail-Rahmen (Link-Klicks, Tasten) – nur vom aktuell angezeigten Rahmen annehmen
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
      const d = e.data as { slaxx?: boolean; type?: string; href?: string; text?: string; key?: string } & Record<string, unknown>;
      if (!d || d.slaxx !== true) return;
      if (d.type === "link" && typeof d.href === "string") onLinkRef.current(d.href, String(d.text ?? ""));
      if (d.type === "key" && typeof d.key === "string") {
        keyRef.current({
          key: d.key, metaKey: !!d.metaKey, ctrlKey: !!d.ctrlKey, altKey: !!d.altKey, shiftKey: !!d.shiftKey, repeat: !!d.repeat,
          defaultPrevented: false, target: null, preventDefault: () => undefined,
        } as unknown as KeyboardEvent);
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  async function markUnread() {
    if (!current) return;
    const m = current.sum;
    const acc = accById(m.accountId);
    if (!acc) return;
    try {
      await api.markSeen(acc, m.folder, m.uid, false);
      setMessages((list) => list.map((x) => (msgKey(x) === msgKey(m) ? { ...x, seen: false } : x)));
      loadFolders(acc.id);
      setToast("Als ungelesen markiert.");
    } catch (e) {
      setError(String(e));
    }
  }

  const sig = () => (settings.signature ? `\n\n-- \n${settings.signature}` : "");

  function compose(kind: "new" | "reply" | "replyAll" | "forward") {
    if (!accounts.length) { setAccountDlg({}); return; }
    const m = current?.full;
    const accountId = current?.sum.accountId ?? (sel.accountId !== "*" ? sel.accountId : accounts[0].id);
    const base: ComposeDraft = { accountId, to: "", cc: "", bcc: "", subject: "", body: sig() };
    if (kind === "new" || !m) return setDraft(base);
    const me = accById(accountId)?.email.toLowerCase();
    const re = /^(re|aw):/i.test(m.subject) ? m.subject : `AW: ${m.subject}`;
    if (kind === "reply") return setDraft({ ...base, to: m.fromAddress, subject: re, body: sig() + quote(m), inReplyTo: m.messageId });
    if (kind === "replyAll") {
      const others = [...m.to, ...m.cc].filter((x) => !x.toLowerCase().includes(me ?? "\u0000"));
      return setDraft({ ...base, to: m.fromAddress, cc: others.join(", "), subject: re, body: sig() + quote(m), inReplyTo: m.messageId });
    }
    const fw = /^(fwd|wg):/i.test(m.subject) ? m.subject : `WG: ${m.subject}`;
    setDraft({
      ...base, subject: fw,
      body: `${sig()}\n\n---------- Weitergeleitete Nachricht ----------\nVon: ${m.from} <${m.fromAddress}>\nDatum: ${new Date(m.date * 1000).toLocaleString("de-DE")}\nBetreff: ${m.subject}\nAn: ${m.to.join(", ")}\n\n${m.text}`,
    });
  }

  // Löschen: in den Papierkorb verschieben; im Papierkorb oder ohne Papierkorb endgültig (mit Rückfrage)
  /** Sofort aus der Liste entfernen; war es die geöffnete Nachricht, die nächste anzeigen. */
  function removeFromList(m: MessageSummary) {
    const idx = messages.findIndex((x) => msgKey(x) === msgKey(m));
    const next = messages[idx + 1] ?? messages[idx - 1];
    setMessages((list) => list.filter((x) => msgKey(x) !== msgKey(m)));
    setTotal((t) => (t === null ? t : Math.max(0, t - 1)));
    if (current && msgKey(current.sum) === msgKey(m)) { if (next) open(next); else setCurrent(null); }
  }

  // Verschieben in einen anderen Ordner desselben Kontos (Drag & Drop oder Auswahlliste)
  const resyncTimer = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  async function moveMail(m: MessageSummary, target: string) {
    const acc = accById(m.accountId);
    if (!acc || target === m.folder) return;
    const label = folderTree(folders[acc.id]).find((f) => f.name === target)?.label ?? target;
    removeFromList(m);
    try {
      await api.moveMessage(acc, m.folder, m.uid, target);
      setToast(`Verschoben nach „${label}“.`);
      loadFolders(acc.id);
      // Zielordner bald abgleichen, damit die Mail dort erscheint (gebündelt bei mehreren Verschiebungen)
      clearTimeout(resyncTimer.current[acc.id]);
      resyncTimer.current[acc.id] = setTimeout(() => api.syncAccount(acc).catch(() => undefined), 2500);
    } catch (e) {
      setError(`Verschieben fehlgeschlagen: ${e}`);
      loadList("refresh");
    }
  }

  /** Eigenschaften für einen Ordner-Eintrag als Ziel für Drag & Drop. */
  function dropProps(accountId: string, folder: string) {
    const key = accountId + "\u0000" + folder;
    const ok = () => { const d = dragRef.current; return !!d && d.accountId === accountId && d.folder !== folder; };
    return {
      onDragOver: (e: React.DragEvent) => { if (!ok()) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (dropTarget !== key) setDropTarget(key); },
      onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        const d = dragRef.current;
        dragRef.current = null;
        setDropTarget(null);
        if (d && d.accountId === accountId) moveMail(d, folder);
      },
      "data-drop": dropTarget === key ? "1" : undefined,
    };
  }

  function toggleExpanded(id: string) {
    setExpanded((x) => {
      const n = new Set(x);
      if (n.has(id)) n.delete(id); else n.add(id);
      localStorage.setItem("slaxx.expanded", JSON.stringify([...n]));
      return n;
    });
  }

  const folderButtons = (a: Account, extraIndent = 0) =>
    folderTree(folders[a.id]).map((f) => (
      <button key={f.name} title={f.name} {...dropProps(a.id, f.name)}
        className={"folder sub" + (sel.accountId === a.id && sel.folder === f.name && page === "mail" ? " active" : "")}
        style={{ paddingLeft: 14 + (f.depth + extraIndent) * 14 }}
        onClick={() => { setPage("mail"); setSel({ accountId: a.id, folder: f.name }); }}>
        {f.depth > 0 && <span className="sub-mark">↳</span>}<span className="grow">{f.label}</span>{badge(f.unread)}
      </button>
    ));

  async function deleteCurrent() {
    if (!current) return;
    const m = current.sum;
    const acc = accById(m.accountId);
    if (!acc) return;
    try {
      let trash = trashCache.get(acc.id);
      if (trash === undefined) {
        trash = await api.trashFolder(acc);
        trashCache.set(acc.id, trash);
      }
      const permanent = !trash || trash === m.folder;
      if (permanent) {
        const why = trash ? "Die Nachricht liegt bereits im Papierkorb." : `Das Konto „${acc.name}“ hat keinen Papierkorb.`;
        const ok = await dialogs.confirm({
          title: "Endgültig löschen?",
          message: <><p>{why}</p><p>„<b>{m.subject}</b>“ endgültig löschen? Das kann nicht rückgängig gemacht werden.</p></>,
          confirmLabel: "Endgültig löschen",
          danger: true,
        });
        if (!ok) return;
      }
      removeFromList(m);
      const r = await api.deleteMessage(acc, m.folder, m.uid, permanent);
      setToast(r.action === "moved" ? "In den Papierkorb verschoben." : "Nachricht endgültig gelöscht.");
      loadFolders(acc.id);
    } catch (e) {
      setError(`Löschen fehlgeschlagen: ${e}`);
      trashCache.delete(acc.id);
      loadList("refresh");
    }
  }

  /** Vorherige/nächste Mail der Liste öffnen (↑/↓); am Ende der Liste wird nachgeladen. */
  function moveSelection(delta: number) {
    if (!messages.length) return;
    const idx = current ? messages.findIndex((x) => msgKey(x) === msgKey(current.sum)) : -1;
    const next = idx < 0 ? (delta > 0 ? 0 : messages.length - 1) : Math.min(messages.length - 1, Math.max(0, idx + delta));
    if (next === idx) { if (delta > 0 && hasMore) loadList("more"); return; }
    open(messages[next]);
    requestAnimationFrame(() => document.querySelector(`.list .item[data-idx="${next}"]`)?.scrollIntoView({ block: "nearest" }));
    if (delta > 0 && hasMore && next >= messages.length - 5) loadList("more");
  }

  // Tastenkürzel: ↑/↓ blättern, Entf / Backspace löscht (Mac: ⌫ bzw. Fn+⌫) – nicht in Eingabefeldern oder Dialogen
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
      if (!arrow && e.key !== "Delete" && e.key !== "Backspace") return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.repeat && !arrow)) return;
      if (page !== "mail" || draft || accountDlg || link || anyModalOpen()) return;
      if (!arrow && !current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.closest("input, textarea, select, [contenteditable], .modal, .modal-backdrop"))) return;
      const a = document.activeElement as HTMLElement | null;
      if (a && (a.isContentEditable || a.matches("input, textarea, select"))) return;
      e.preventDefault();
      if (arrow) moveSelection(e.key === "ArrowDown" ? 1 : -1);
      else deleteCurrent();
    }
    keyRef.current = onKey;
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  async function removeAccount(a: Account) {
    const ok = await dialogs.confirm({
      title: "Konto entfernen?",
      message: <><p>Konto „<b>{a.name}</b>“ ({a.email}) wirklich aus SlaxxMAIL entfernen?</p><p className="muted">Das gespeicherte Passwort wird gelöscht. Die E-Mails auf dem Server bleiben erhalten.</p></>,
      confirmLabel: "Entfernen",
      danger: true,
    });
    if (!ok) return;
    await api.deletePassword(a.id).catch(() => undefined);
    await api.purgeAccount(a.id).catch(() => undefined);
    setAccounts(accounts.filter((x) => x.id !== a.id));
    if (sel.accountId === a.id) setSel({ accountId: "*", folder: "INBOX" });
  }

  const unread = (accountId: string) => folders[accountId]?.find((f) => f.name.toUpperCase() === "INBOX")?.unread ?? 0;
  const badge = (n: number) => (n > 0 ? <span className="badge">{n.toLocaleString("de-DE")}</span> : null);
  const searching = query.trim() !== "";
  const syncLines = accounts.map((a) => sync[a.id] && syncText(sync[a.id], a.name)).filter(Boolean) as string[];
  const syncErrors = accounts.filter((a) => sync[a.id]?.phase === "error").map((a) => `${a.name}: ${sync[a.id].message}`);
  const syncing = syncLines.length > 0;

  const nav = (p: Page, label: string, icon: string) => (
    <button className={"nav" + (page === p ? " active" : "")} onClick={() => setPage(p)}>{icon} {label}</button>
  );

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand"><img src="/icon.png" alt="" /><span>Slaxx<b>MAIL</b></span></div>
        <button className="btn primary wide" onClick={() => { setPage("mail"); compose("new"); }}>✏️ Verfassen</button>

        <div className="segmented" title="Ansicht umschalten">
          <button className={settings.viewMode === "unified" ? "on" : ""} onClick={() => setSettings({ ...settings, viewMode: "unified" })}>Gemeinsam</button>
          <button className={settings.viewMode === "separate" ? "on" : ""} onClick={() => setSettings({ ...settings, viewMode: "separate" })}>Pro Konto</button>
        </div>

        <div className="tree">
          {settings.viewMode === "unified" ? (
            <>
              <button className={"folder" + (sel.accountId === "*" && page === "mail" ? " active" : "")} onClick={() => { setPage("mail"); setSel({ accountId: "*", folder: "INBOX" }); }}>
                📥 <span className="grow">Alle Posteingänge</span>{badge(accounts.reduce((n, a) => n + unread(a.id), 0))}
              </button>
              <div className="section">Konten</div>
              {accounts.map((a) => (
                <div key={a.id} className="acct-row">
                  <div className="acct-line">
                    <button className="twisty" title={expanded.has(a.id) ? "Ordner ausblenden" : "Ordner anzeigen"} onClick={() => toggleExpanded(a.id)}>
                      {expanded.has(a.id) ? "▾" : "▸"}
                    </button>
                    <button {...dropProps(a.id, "INBOX")} className={"folder" + (sel.accountId === a.id && sel.folder.toUpperCase() === "INBOX" && page === "mail" ? " active" : "")}
                      onClick={() => { setPage("mail"); setSel({ accountId: a.id, folder: "INBOX" }); }}>
                      <i className="dot" style={{ background: a.color }} /> <span className="grow">{a.name}</span>{badge(unread(a.id))}
                    </button>
                  </div>
                  {expanded.has(a.id) && folderButtons(a, 1)}
                </div>
              ))}
            </>
          ) : (
            accounts.map((a) => (
              <div key={a.id} className="acct">
                <div className="acct-head"><i className="dot" style={{ background: a.color }} /> {a.name}</div>
                {folderButtons(a)}
              </div>
            ))
          )}
          <button className="folder add" onClick={() => setAccountDlg({})}>＋ Konto hinzufügen</button>
        </div>

        <div className="nav-group">
          {nav("settings", "Einstellungen", "⚙️")}
          {nav("help", "Hilfe", "❓")}
          {nav("history", "Geschichte der E-Mail", "📜")}
          {nav("info", "Info", "ℹ️")}
          <button className="nav" onClick={() => setSettings({ ...settings, theme: settings.theme === "dark" ? "light" : "dark" })}>
            {settings.theme === "dark" ? "☀️ Tagmodus" : "🌙 Nachtmodus"}
          </button>
        </div>
      </aside>

      {page === "mail" ? (
        <>
          <section className="list" onScroll={onListScroll}>
            <div className="list-head">
              <div className="search-row">
                <input className="search" placeholder="🔍 Suchen: Wörter, von:, an:, betreff:, hat:anhang …" value={search}
                  onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setSearch(""); }} />
                {search && <button className="icon-btn" onClick={() => setSearch("")} title="Suche leeren">✕</button>}
                <button className="icon-btn" onClick={syncAll} title="Jetzt abgleichen">{syncing ? "⏳" : "⟳"}</button>
              </div>
              {search.trim() && (
                <div className="scope" title="Wo soll gesucht werden?">
                  <button className={scope === "folder" ? "on" : ""} onClick={() => setScope("folder")}>
                    {sel.accountId === "*" ? "Alle Posteingänge" : "Dieser Ordner"}
                  </button>
                  {sel.accountId !== "*" && (
                    <button className={scope === "account" ? "on" : ""} onClick={() => setScope("account")}>Dieses Postfach</button>
                  )}
                  <button className={scope === "all" ? "on" : ""} onClick={() => setScope("all")}>Alle Postfächer</button>
                </div>
              )}
              {syncLines.map((l) => <div key={l} className="sync-line">🔄 {l}</div>)}
            </div>
            {!inTauri() && <div className="notice">Browser-Vorschau: Mailfunktionen sind nur in der Desktop-App aktiv.</div>}
            {error && <div className="notice err" onClick={() => setError(null)} title="Ausblenden">{error}</div>}
            {syncErrors.length > 0 && <div className="notice err">{syncErrors.join(" · ")}</div>}
            {!accounts.length ? (
              <div className="empty">
                <img src="/icon.png" alt="" />
                <h3>Willkommen bei SlaxxMAIL</h3>
                <p>Füge dein erstes E-Mail-Konto hinzu, um loszulegen.</p>
                <button className="btn primary" onClick={() => setAccountDlg({})}>Konto hinzufügen</button>
              </div>
            ) : messages.length === 0 && !loading ? (
              <div className="empty"><p>{searching ? "Keine Treffer." : syncing ? "Nachrichten werden abgeglichen …" : "Keine Nachrichten."}</p></div>
            ) : (
              <>
                {messages.map((m, idx) => {
                  const a = accById(m.accountId);
                  const active = current !== null && msgKey(current.sum) === msgKey(m);
                  const showAcct = sel.accountId === "*" || (searching && scope === "all");
                  return (
                    <button key={msgKey(m)} data-idx={idx} draggable
                      onDragStart={(e) => { dragRef.current = m; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", m.subject || "Nachricht"); }}
                      onDragEnd={() => { dragRef.current = null; setDropTarget(null); }}
                      className={"item" + (active ? " active" : "") + (m.seen ? "" : " unread")} onClick={() => open(m)}>
                      <i className="bar" style={{ background: a?.color }} />
                      <div className="row1"><span className="from">{m.from || "(unbekannt)"}</span><span className="date">{m.hasAttachments ? "📎 " : ""}{fmtDate(m.date)}</span></div>
                      <div className="subject">{m.subject}</div>
                      {(showAcct || searching) && (
                        <div className="acct-tag">{[showAcct ? a?.name : null, searching ? folderLabel(m.folder) : null].filter(Boolean).join(" · ")}</div>
                      )}
                    </button>
                  );
                })}
                <div className="list-foot">
                  {hasMore ? (
                    <button className="btn ghost" onClick={() => loadList("more")}>{loading ? "Lädt …" : "Weitere laden"}</button>
                  ) : (
                    <span className="muted small">
                      {searching
                        ? `${messages.length.toLocaleString("de-DE")} Treffer`
                        : `${(total ?? messages.length).toLocaleString("de-DE")} Nachrichten`}
                    </span>
                  )}
                </div>
              </>
            )}
          </section>

          <section className="reader">
            {!current ? (
              <div className="empty"><p>Wähle eine Nachricht aus.</p></div>
            ) : (
              <>
                <div className="toolbar">
                  <button className="btn" onClick={() => compose("reply")} disabled={!current.full}>↩️ Antworten</button>
                  <button className="btn" onClick={() => compose("replyAll")} disabled={!current.full}>↩️↩️ Allen antworten</button>
                  <button className="btn" onClick={() => compose("forward")} disabled={!current.full}>➡️ Weiterleiten</button>
                  <button className="btn" onClick={markUnread} disabled={!current.full}>✉️ Ungelesen</button>
                  <select className="btn move-select" value="" title="In einen Ordner verschieben"
                    onChange={(e) => { const t = e.target.value; e.currentTarget.blur(); if (t && current) moveMail(current.sum, t); }}>
                    <option value="">📁 Verschieben …</option>
                    {folderTree(folders[current.sum.accountId]).filter((f) => f.name !== current.sum.folder).map((f) => (
                      <option key={f.name} value={f.name}>{"\u00a0\u00a0\u00a0".repeat(f.depth)}{f.depth ? "↳ " : ""}{f.label}</option>
                    ))}
                  </select>
                  <button className="btn danger" onClick={deleteCurrent} title="Löschen (Entf / ⌫)">🗑️ Löschen</button>
                </div>
                <h1 className="msg-subject">{current.sum.subject}</h1>
                {!current.full ? <p className="muted">Nachricht wird geladen …</p> : (
                  <>
                    <div className="msg-meta">
                      <div><b>{current.full.from}</b> &lt;{current.full.fromAddress}&gt;</div>
                      <div className="muted">An: {current.full.to.join(", ")}{current.full.cc.length ? ` · CC: ${current.full.cc.join(", ")}` : ""}</div>
                      <div className="muted">{new Date(current.full.date * 1000).toLocaleString("de-DE")}</div>
                      {current.full.attachments.length > 0 && <div className="muted">📎 {current.full.attachments.join(", ")}</div>}
                    </div>
                    {current.full.html && current.full.hasImages && !current.images && (
                      <div className="img-bar">
                        <span>🖼️ Bilder in dieser Nachricht wurden blockiert.</span>
                        <button className="btn" onClick={() => showImages()}>Bilder anzeigen</button>
                      </div>
                    )}
                    {current.images && current.imagesHtml === undefined && <div className="img-bar"><span>🖼️ Bilder werden geladen …</span></div>}
                    {current.full.html ? (
                      <iframe ref={frameRef} className="msg-html" sandbox="allow-scripts" title="Nachricht"
                        srcDoc={mailDoc(current.images && current.imagesHtml ? current.imagesHtml : current.full.html, !!current.images)} />
                    ) : (
                      <pre className="msg-text"><Linkified text={current.full.text} onLink={onLink} /></pre>
                    )}
                  </>
                )}
              </>
            )}
          </section>
        </>
      ) : (
        <main className="page">
          {page === "settings" && (
            <SettingsPage settings={settings} setSettings={setSettings} accounts={accounts}
              onEditAccount={(a) => setAccountDlg({ initial: a })} onRemoveAccount={removeAccount}
              onRestored={() => {
                setAccountsState(store.accounts()); setSettingsState(store.settings()); setToast("Sicherung wiederhergestellt.");
                api.purgeUnknownAccounts(store.accounts().map((a) => a.id)).catch(() => undefined).finally(syncAll);
              }}
              onCacheCleared={() => { setFolders({}); setMessages([]); setCurrent(null); syncAll(); }}
              toast={setToast} />
          )}
          {page === "help" && <HelpPage />}
          {page === "info" && <InfoPage />}
          {page === "history" && <HistoryPage />}
        </main>
      )}

      {accountDlg && (
        <AccountDialog initial={accountDlg.initial} onClose={() => setAccountDlg(null)}
          onSave={(a) => {
            const exists = accounts.some((x) => x.id === a.id);
            setAccounts(exists ? accounts.map((x) => (x.id === a.id ? a : x)) : [...accounts, a]);
            setAccountDlg(null);
            api.syncAccount(a).catch(() => undefined);
            setToast(exists ? "Konto gespeichert." : "Konto hinzugefügt.");
          }} />
      )}
      {draft && (
        <Composer draft={draft} accounts={accounts} spellLanguages={settings.spellLanguages}
          onClose={() => setDraft(null)} onSent={() => { setDraft(null); setToast("Nachricht gesendet."); }} />
      )}
      {link && <LinkDialog info={link} onOpen={openLink} onCopy={copyLink} onClose={() => setLink(null)} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
