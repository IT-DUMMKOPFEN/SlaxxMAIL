import { useCallback, useEffect, useMemo, useState } from "react";
import { api, inTauri } from "./api";
import { AccountDialog, Composer } from "./components";
import { anyModalOpen, useDialogs } from "./dialogs";
import { store, trashCache } from "./store";
import type { Account, ComposeDraft, FullMessage, MessageSummary, Settings } from "./types";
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
const folderLabel = (f: string) => {
  const last = f.split(/[/.]/).pop() ?? f;
  return FOLDER_DE[last.toLowerCase()] ?? last;
};

const quote = (m: FullMessage) =>
  `\n\n\nAm ${new Date(m.date * 1000).toLocaleString("de-DE")} schrieb ${m.from}:\n` +
  m.text.split("\n").map((l) => "> " + l).join("\n");

export default function App() {
  const [settings, setSettingsState] = useState<Settings>(store.settings());
  const [accounts, setAccountsState] = useState<Account[]>(store.accounts());
  const [page, setPage] = useState<Page>("mail");
  const [folders, setFolders] = useState<Record<string, string[]>>({});
  const [sel, setSel] = useState<Sel>({ accountId: "*", folder: "INBOX" });
  const [messages, setMessages] = useState<MessageSummary[]>([]);
  const [current, setCurrent] = useState<{ sum: MessageSummary; full?: FullMessage } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [accountDlg, setAccountDlg] = useState<{ initial?: Account } | null>(null);
  const [draft, setDraft] = useState<ComposeDraft | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dialogs = useDialogs();

  const setSettings = (s: Settings) => { setSettingsState(s); store.saveSettings(s); };
  const setAccounts = (a: Account[]) => { setAccountsState(a); store.saveAccounts(a); };
  const accById = useCallback((id: string) => accounts.find((a) => a.id === id), [accounts]);

  useEffect(() => { document.documentElement.dataset.theme = settings.theme; }, [settings.theme]);
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(null), 3500); return () => clearTimeout(t); } }, [toast]);

  // Ordner laden (für getrennte Ansicht)
  useEffect(() => {
    if (!inTauri()) return;
    accounts.forEach((a) => {
      if (folders[a.id]) return;
      api.listFolders(a).then((f) => setFolders((x) => ({ ...x, [a.id]: f }))).catch(() => setFolders((x) => ({ ...x, [a.id]: ["INBOX"] })));
    });
  }, [accounts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Wechsel der Ansicht: passende Auswahl setzen
  useEffect(() => {
    if (settings.viewMode === "unified") setSel({ accountId: "*", folder: "INBOX" });
    else if (accounts[0]) setSel({ accountId: accounts[0].id, folder: "INBOX" });
  }, [settings.viewMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = useCallback(async () => {
    if (!accounts.length || !inTauri()) { setMessages([]); return; }
    setLoading(true); setError(null);
    const targets = sel.accountId === "*" ? accounts : accounts.filter((a) => a.id === sel.accountId);
    const results = await Promise.allSettled(targets.map((a) => api.fetchMessages(a, sel.folder, settings.messageLimit)));
    const all: MessageSummary[] = [];
    const errs: string[] = [];
    results.forEach((r, i) => r.status === "fulfilled" ? all.push(...r.value) : errs.push(`${targets[i].name}: ${r.reason}`));
    all.sort((a, b) => b.date - a.date);
    setMessages(all);
    setError(errs.length ? errs.join(" · ") : null);
    setLoading(false);
  }, [accounts, sel, settings.messageLimit]);

  useEffect(() => { setCurrent(null); refresh(); }, [refresh]);

  async function open(m: MessageSummary) {
    setCurrent({ sum: m });
    const acc = accById(m.accountId);
    if (!acc) return;
    try {
      const full = await api.fetchMessage(acc, m.folder, m.uid);
      setCurrent({ sum: m, full });
      setMessages((list) => list.map((x) => (x === m ? { ...x, seen: true } : x)));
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
      // Sofort aus der Liste entfernen und die nächste Nachricht auswählen
      const idx = visible.findIndex((x) => x.uid === m.uid && x.accountId === m.accountId && x.folder === m.folder);
      const next = visible[idx + 1] ?? visible[idx - 1];
      setMessages((list) => list.filter((x) => !(x.uid === m.uid && x.accountId === m.accountId && x.folder === m.folder)));
      if (next) open(next); else setCurrent(null);
      const r = await api.deleteMessage(acc, m.folder, m.uid, permanent);
      setToast(r.action === "moved" ? "In den Papierkorb verschoben." : "Nachricht endgültig gelöscht.");
    } catch (e) {
      setError(`Löschen fehlgeschlagen: ${e}`);
      trashCache.delete(acc.id);
      refresh();
    }
  }

  // Tastenkürzel Entf / Backspace (Mac: ⌫ bzw. Fn+⌫) – nicht in Eingabefeldern oder offenen Dialogen
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Delete" && e.key !== "Backspace") return;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (page !== "mail" || draft || accountDlg || !current || anyModalOpen()) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || t.closest("input, textarea, select, [contenteditable], .modal, .modal-backdrop"))) return;
      const a = document.activeElement as HTMLElement | null;
      if (a && (a.isContentEditable || a.matches("input, textarea, select"))) return;
      e.preventDefault();
      deleteCurrent();
    }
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
    setAccounts(accounts.filter((x) => x.id !== a.id));
    if (sel.accountId === a.id) setSel({ accountId: "*", folder: "INBOX" });
  }

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? messages.filter((m) => (m.subject + " " + m.from).toLowerCase().includes(q)) : messages;
  }, [messages, search]);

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
                📥 Alle Posteingänge
              </button>
              <div className="section">Konten</div>
              {accounts.map((a) => (
                <div key={a.id} className="acct-row">
                  <button className={"folder" + (sel.accountId === a.id && page === "mail" ? " active" : "")} onClick={() => { setPage("mail"); setSel({ accountId: a.id, folder: "INBOX" }); }}>
                    <i className="dot" style={{ background: a.color }} /> {a.name}
                  </button>
                </div>
              ))}
            </>
          ) : (
            accounts.map((a) => (
              <div key={a.id} className="acct">
                <div className="acct-head"><i className="dot" style={{ background: a.color }} /> {a.name}</div>
                {(folders[a.id] ?? ["INBOX"]).map((f) => (
                  <button key={f} className={"folder sub" + (sel.accountId === a.id && sel.folder === f && page === "mail" ? " active" : "")}
                    onClick={() => { setPage("mail"); setSel({ accountId: a.id, folder: f }); }}>
                    {folderLabel(f)}
                  </button>
                ))}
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
          <section className="list">
            <div className="list-head">
              <input className="search" placeholder="🔍 Suchen …" value={search} onChange={(e) => setSearch(e.target.value)} />
              <button className="icon-btn" onClick={refresh} title="Aktualisieren">{loading ? "⏳" : "⟳"}</button>
            </div>
            {!inTauri() && <div className="notice">Browser-Vorschau: Mailfunktionen sind nur in der Desktop-App aktiv.</div>}
            {error && <div className="notice err">{error}</div>}
            {!accounts.length ? (
              <div className="empty">
                <img src="/icon.png" alt="" />
                <h3>Willkommen bei SlaxxMAIL</h3>
                <p>Füge dein erstes E-Mail-Konto hinzu, um loszulegen.</p>
                <button className="btn primary" onClick={() => setAccountDlg({})}>Konto hinzufügen</button>
              </div>
            ) : visible.length === 0 && !loading ? (
              <div className="empty"><p>Keine Nachrichten.</p></div>
            ) : (
              visible.map((m) => {
                const a = accById(m.accountId);
                const active = current?.sum.uid === m.uid && current.sum.accountId === m.accountId;
                return (
                  <button key={m.accountId + m.folder + m.uid} className={"item" + (active ? " active" : "") + (m.seen ? "" : " unread")} onClick={() => open(m)}>
                    <i className="bar" style={{ background: a?.color }} />
                    <div className="row1"><span className="from">{m.from || "(unbekannt)"}</span><span className="date">{fmtDate(m.date)}</span></div>
                    <div className="subject">{m.subject}</div>
                    {sel.accountId === "*" && <div className="acct-tag">{a?.name}</div>}
                  </button>
                );
              })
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
                    {current.full.html ? (
                      <iframe className="msg-html" sandbox="" title="Nachricht" srcDoc={current.full.html} />
                    ) : (
                      <pre className="msg-text">{current.full.text}</pre>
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
              onRestored={() => { setAccountsState(store.accounts()); setSettingsState(store.settings()); setFolders({}); setToast("Sicherung wiederhergestellt."); }}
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
            setFolders((f) => { const n = { ...f }; delete n[a.id]; return n; });
            setAccountDlg(null);
            setToast(exists ? "Konto gespeichert." : "Konto hinzugefügt.");
          }} />
      )}
      {draft && (
        <Composer draft={draft} accounts={accounts} spellLanguages={settings.spellLanguages}
          onClose={() => setDraft(null)} onSent={() => { setDraft(null); setToast("Nachricht gesendet."); }} />
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
