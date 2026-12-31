//! Lokale, verschlüsselte Mail-Datenbank (SQLite + SQLCipher, AES-256).
//!
//! Der Schlüssel wird beim ersten Start zufällig erzeugt und im Schlüsselbund des Systems
//! abgelegt – die Datei selbst ist ohne die App nicht lesbar.
//! Gespeichert werden Kopfzeilen, Flags, Text, HTML (ohne eingebettete Bilder) und die
//! Namen der Anhänge. Bilder und Anhänge selbst werden nie gespeichert.
use crate::mail::{err, KEYRING_SERVICE};
use rusqlite::{params, params_from_iter, types::Value, Connection, OptionalExtension};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const KEY_ENTRY: &str = "__slaxxmail_db_key__";
const SCHEMA_VERSION: i64 = 2;

/// Zustand für Tauri: die geöffnete Datenbank (oder der Fehler beim Öffnen).
pub struct DbState {
    pub conn: Mutex<Result<Connection, String>>,
    pub path: PathBuf,
}

impl DbState {
    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.conn.lock().map_err(|_| "Datenbank gesperrt".to_string())?;
        match guard.as_mut() {
            Ok(c) => f(c),
            Err(e) => Err(format!("Lokale Datenbank nicht verfügbar: {e}")),
        }
    }
}

// ---------- Schlüssel & Öffnen ----------

/// Holt den Datenbankschlüssel aus dem Schlüsselbund – oder erzeugt beim allerersten Start einen neuen.
fn db_key() -> Result<String, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEY_ENTRY).map_err(err)?;
    match entry.get_password() {
        Ok(k) if k.len() == 64 && k.chars().all(|c| c.is_ascii_hexdigit()) => Ok(k),
        Ok(_) | Err(keyring::Error::NoEntry) => {
            let mut buf = [0u8; 32];
            getrandom::fill(&mut buf).map_err(err)?;
            let key: String = buf.iter().map(|b| format!("{b:02x}")).collect();
            entry.set_password(&key).map_err(|e| format!("Schlüssel konnte nicht gespeichert werden: {e}"))?;
            Ok(key)
        }
        Err(e) => Err(format!("Schlüsselbund nicht erreichbar: {e}")),
    }
}

pub fn open_default(dir: &Path) -> DbState {
    let path = dir.join("mail.slaxxdb");
    let conn = std::fs::create_dir_all(dir).map_err(err).and_then(|_| db_key()).and_then(|k| open(&path, &k));
    DbState { conn: Mutex::new(conn), path }
}

/// Öffnet (oder erzeugt) die verschlüsselte Datenbank. Passt der Schlüssel nicht (z. B. weil der
/// Schlüsselbund zurückgesetzt wurde), wird die alte Datei beiseitegelegt – die Mails werden neu abgeglichen.
pub fn open(path: &Path, key: &str) -> Result<Connection, String> {
    match try_open(path, key) {
        Ok(c) => Ok(c),
        Err(first) if path.exists() => {
            let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            let aside = path.with_extension(format!("unlesbar-{stamp}"));
            std::fs::rename(path, &aside).map_err(|e| format!("{first} / {e}"))?;
            for ext in ["slaxxdb-wal", "slaxxdb-shm"] {
                let _ = std::fs::remove_file(path.with_extension(ext));
            }
            try_open(path, key)
        }
        Err(e) => Err(e),
    }
}

fn try_open(path: &Path, key: &str) -> Result<Connection, String> {
    let c = Connection::open(path).map_err(err)?;
    c.execute_batch(&format!("PRAGMA key = \"x'{key}'\";")).map_err(err)?;
    // Schlägt bei falschem Schlüssel fehl („file is not a database“).
    c.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)).map_err(err)?;
    c.execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY;").map_err(err)?;
    migrate(&c)?;
    Ok(c)
}

/// Unverschlüsselte Datenbank – nur für Tests.
#[cfg(test)]
pub fn open_plain_memory() -> Connection {
    let c = Connection::open_in_memory().unwrap();
    migrate(&c).unwrap();
    c
}

fn migrate(c: &Connection) -> Result<(), String> {
    let v: i64 = c.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(err)?;
    if v >= SCHEMA_VERSION {
        return Ok(());
    }
    if v == 1 {
        // Version 2: Trennzeichen für Unterordner
        c.execute_batch("ALTER TABLE folders ADD COLUMN delim TEXT NOT NULL DEFAULT '/';").map_err(err)?;
        c.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};")).map_err(err)?;
        return Ok(());
    }
    c.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS folders(
            account_id  TEXT NOT NULL,
            name        TEXT NOT NULL,
            uidvalidity INTEGER NOT NULL DEFAULT 0,
            special     TEXT NOT NULL DEFAULT '',
            delim       TEXT NOT NULL DEFAULT '/',
            PRIMARY KEY(account_id, name)
        );
        CREATE TABLE IF NOT EXISTS messages(
            id              INTEGER PRIMARY KEY,
            account_id      TEXT NOT NULL,
            folder          TEXT NOT NULL,
            uid             INTEGER NOT NULL,
            message_id      TEXT NOT NULL DEFAULT '',
            subject         TEXT NOT NULL DEFAULT '',
            from_name       TEXT NOT NULL DEFAULT '',
            from_addr       TEXT NOT NULL DEFAULT '',
            to_list         TEXT NOT NULL DEFAULT '',
            cc_list         TEXT NOT NULL DEFAULT '',
            date            INTEGER NOT NULL DEFAULT 0,
            seen            INTEGER NOT NULL DEFAULT 0,
            size            INTEGER NOT NULL DEFAULT 0,
            has_attachments INTEGER NOT NULL DEFAULT 0,
            attachments     TEXT NOT NULL DEFAULT '[]',
            -- 0 = Text fehlt noch, 1 = gespeichert, 2 = zu groß (wird beim Öffnen geladen), 3 = nicht abrufbar
            body_state      INTEGER NOT NULL DEFAULT 0,
            body_text       TEXT,
            body_html       TEXT,
            UNIQUE(account_id, folder, uid)
        );
        CREATE INDEX IF NOT EXISTS idx_msg_folder_date ON messages(account_id, folder, date DESC);
        CREATE INDEX IF NOT EXISTS idx_msg_date ON messages(date DESC);
        CREATE INDEX IF NOT EXISTS idx_msg_pending ON messages(account_id, body_state, date DESC);
        CREATE INDEX IF NOT EXISTS idx_msg_mid ON messages(account_id, message_id);

        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            subject, sender, recipients, body,
            tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE TRIGGER IF NOT EXISTS msg_ai AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, subject, sender, recipients, body)
            VALUES (new.id, new.subject, new.from_name || ' ' || new.from_addr,
                    new.to_list || ' ' || new.cc_list, COALESCE(new.body_text, ''));
        END;
        CREATE TRIGGER IF NOT EXISTS msg_ad AFTER DELETE ON messages BEGIN
            DELETE FROM messages_fts WHERE rowid = old.id;
        END;
        CREATE TRIGGER IF NOT EXISTS msg_au AFTER UPDATE OF subject, from_name, from_addr, to_list, cc_list, body_text ON messages BEGIN
            DELETE FROM messages_fts WHERE rowid = old.id;
            INSERT INTO messages_fts(rowid, subject, sender, recipients, body)
            VALUES (new.id, new.subject, new.from_name || ' ' || new.from_addr,
                    new.to_list || ' ' || new.cc_list, COALESCE(new.body_text, ''));
        END;
        "#,
    )
    .map_err(err)?;
    c.execute_batch(&format!("PRAGMA user_version = {SCHEMA_VERSION};")).map_err(err)?;
    Ok(())
}

// ---------- Datentypen ----------

/// Eine Zeile der Nachrichtenliste.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MessageRow {
    pub account_id: String,
    pub folder: String,
    pub uid: u32,
    pub subject: String,
    pub from: String,
    pub from_address: String,
    pub to: String,
    pub date: i64,
    pub seen: bool,
    pub has_attachments: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePage {
    pub messages: Vec<MessageRow>,
    /// Gesamtzahl (nur bei Ordnerlisten, bei Suchen None)
    pub total: Option<i64>,
    pub has_more: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    pub name: String,
    pub special: String,
    /// Trennzeichen für Unterordner (z. B. "/" oder ".")
    pub delim: String,
    pub total: i64,
    pub unread: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbStats {
    pub messages: i64,
    pub with_text: i64,
    pub pending: i64,
    pub bytes: u64,
    pub path: String,
}

/// Kopfdaten einer Nachricht, wie sie beim Abgleich gespeichert werden.
#[derive(Debug, Clone, Default)]
pub struct HeaderData {
    pub uid: u32,
    pub message_id: String,
    pub subject: String,
    pub from_name: String,
    pub from_addr: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub date: i64,
    pub seen: bool,
    pub size: u32,
    pub has_attachments: bool,
}

/// Inhalt einer Nachricht (ohne Bilder/Anhänge).
#[derive(Debug, Clone, Default)]
pub struct BodyData {
    pub text: String,
    pub html: Option<String>,
    pub attachments: Vec<String>,
}

/// Eine vollständig gespeicherte Nachricht.
#[derive(Debug, Clone)]
pub struct StoredMessage {
    pub header: HeaderData,
    pub body_state: i64,
    pub body: BodyData,
}

const ROW_COLS: &str = "m.account_id, m.folder, m.uid, m.subject, m.from_name, m.from_addr, m.to_list, m.date, m.seen, m.has_attachments";

fn row_from(r: &rusqlite::Row) -> rusqlite::Result<MessageRow> {
    let from_name: String = r.get(4)?;
    let from_addr: String = r.get(5)?;
    let to_json: String = r.get(6)?;
    let to: Vec<String> = serde_json::from_str(&to_json).unwrap_or_default();
    Ok(MessageRow {
        account_id: r.get(0)?,
        folder: r.get(1)?,
        uid: r.get::<_, i64>(2)? as u32,
        subject: r.get(3)?,
        from: if from_name.is_empty() { from_addr.clone() } else { from_name },
        from_address: from_addr,
        to: to.first().cloned().unwrap_or_default(),
        date: r.get(7)?,
        seen: r.get::<_, i64>(8)? != 0,
        has_attachments: r.get::<_, i64>(9)? != 0,
    })
}

/// Bedingung „Ordner = x“; INBOX ist laut IMAP unabhängig von Groß-/Kleinschreibung.
fn folder_cond(col: &str, idx: usize) -> String {
    format!("({col} = ?{idx} OR (upper(?{idx}) = 'INBOX' AND upper({col}) = 'INBOX'))")
}

// ---------- Lesen ----------

pub fn list_messages(c: &Connection, account_id: Option<&str>, folder: &str, offset: i64, limit: i64) -> Result<MessagePage, String> {
    let fc = folder_cond("m.folder", 2);
    let wher = format!("(?1 IS NULL OR m.account_id = ?1) AND {fc}");
    let total: i64 = c
        .query_row(&format!("SELECT count(*) FROM messages m WHERE {wher}"), params![account_id, folder], |r| r.get(0))
        .map_err(err)?;
    let mut st = c
        .prepare(&format!("SELECT {ROW_COLS} FROM messages m WHERE {wher} ORDER BY m.date DESC, m.uid DESC LIMIT ?3 OFFSET ?4"))
        .map_err(err)?;
    let messages = st
        .query_map(params![account_id, folder, limit, offset], row_from)
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(MessagePage { has_more: offset + (messages.len() as i64) < total, messages, total: Some(total) })
}

pub fn folders(c: &Connection, account_id: &str) -> Result<Vec<FolderInfo>, String> {
    let mut st = c
        .prepare(
            "SELECT f.name, f.special, f.delim,
                    (SELECT count(*) FROM messages m WHERE m.account_id = f.account_id AND m.folder = f.name),
                    (SELECT count(*) FROM messages m WHERE m.account_id = f.account_id AND m.folder = f.name AND m.seen = 0)
             FROM folders f WHERE f.account_id = ?1",
        )
        .map_err(err)?;
    let mut out = st
        .query_map([account_id], |r| Ok(FolderInfo { name: r.get(0)?, special: r.get(1)?, delim: r.get(2)?, total: r.get(3)?, unread: r.get(4)? }))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    out.sort_by_key(|f| (f.name.to_uppercase() != "INBOX", f.name.to_lowercase()));
    Ok(out)
}

pub fn unread_inbox(c: &Connection, account_id: Option<&str>) -> Result<i64, String> {
    c.query_row(
        "SELECT count(*) FROM messages WHERE (?1 IS NULL OR account_id = ?1) AND upper(folder) = 'INBOX' AND seen = 0",
        params![account_id],
        |r| r.get(0),
    )
    .map_err(err)
}

pub fn get_message(c: &Connection, account_id: &str, folder: &str, uid: u32) -> Result<Option<StoredMessage>, String> {
    c.query_row(
        "SELECT uid, message_id, subject, from_name, from_addr, to_list, cc_list, date, seen, size, has_attachments,
                body_state, body_text, body_html, attachments
         FROM messages WHERE account_id = ?1 AND folder = ?2 AND uid = ?3",
        params![account_id, folder, uid],
        |r| {
            let to: String = r.get(5)?;
            let cc: String = r.get(6)?;
            let att: String = r.get(14)?;
            Ok(StoredMessage {
                header: HeaderData {
                    uid: r.get::<_, i64>(0)? as u32,
                    message_id: r.get(1)?,
                    subject: r.get(2)?,
                    from_name: r.get(3)?,
                    from_addr: r.get(4)?,
                    to: serde_json::from_str(&to).unwrap_or_default(),
                    cc: serde_json::from_str(&cc).unwrap_or_default(),
                    date: r.get(7)?,
                    seen: r.get::<_, i64>(8)? != 0,
                    size: r.get::<_, i64>(9)? as u32,
                    has_attachments: r.get::<_, i64>(10)? != 0,
                },
                body_state: r.get(11)?,
                body: BodyData {
                    text: r.get::<_, Option<String>>(12)?.unwrap_or_default(),
                    html: r.get(13)?,
                    attachments: serde_json::from_str(&att).unwrap_or_default(),
                },
            })
        },
    )
    .optional()
    .map_err(err)
}

pub fn stats(c: &Connection, path: &Path) -> Result<DbStats, String> {
    let (messages, with_text, pending): (i64, i64, i64) = c
        .query_row(
            "SELECT count(*), coalesce(sum(body_state = 1), 0), coalesce(sum(body_state = 0), 0) FROM messages",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(err)?;
    let bytes = ["slaxxdb", "slaxxdb-wal"]
        .iter()
        .filter_map(|e| std::fs::metadata(path.with_extension(e)).ok())
        .map(|m| m.len())
        .sum();
    Ok(DbStats { messages, with_text, pending, bytes, path: path.display().to_string() })
}

// ---------- Suche ----------

/// Zerlegte Suchanfrage.
#[derive(Debug, Default, PartialEq)]
pub struct ParsedQuery {
    /// FTS5-Ausdruck (leer = keine Textbedingung)
    pub fts: String,
    pub has_attachment: bool,
    pub unread: bool,
    pub after: Option<i64>,
    pub before: Option<i64>,
}

/// Tage seit 1970-01-01 für ein Datum (proleptischer gregorianischer Kalender).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

/// Datum „2024-05-31“, „31.05.2024“ oder nur „2024“ → Unix-Zeit (Tagesbeginn, UTC).
/// `end` = true liefert den Beginn des Folgetags bzw. Folgejahrs (für „bis“).
fn parse_date(s: &str, end: bool) -> Option<i64> {
    let (y, m, d, year_only) = if let Some((a, rest)) = s.split_once('-') {
        let (b, c) = rest.split_once('-')?;
        (a.parse().ok()?, b.parse().ok()?, c.parse().ok()?, false)
    } else if let Some((a, rest)) = s.split_once('.') {
        let (b, c) = rest.split_once('.')?;
        (c.parse().ok()?, b.parse().ok()?, a.parse().ok()?, false)
    } else if s.len() == 4 {
        (s.parse().ok()?, 1, 1, true)
    } else {
        return None;
    };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(1900..=2200).contains(&y) {
        return None;
    }
    let mut days = days_from_civil(y, m, d);
    if end {
        days = if year_only { days_from_civil(y + 1, 1, 1) } else { days + 1 };
    }
    Some(days * 86400)
}

fn fts_term(column: Option<&str>, term: &str) -> Option<String> {
    if !term.chars().any(|c| c.is_alphanumeric()) {
        return None;
    }
    let quoted = format!("\"{}\"*", term.replace('"', "\"\""));
    Some(match column {
        Some(col) => format!("{col} : {quoted}"),
        None => quoted,
    })
}

/// Zerlegt die Eingabe des Suchfelds. Unterstützt freie Wörter, "Phrasen" und
/// von:/from:, an:/to:, betreff:/subject:, text:/body:, hat:anhang, ist:ungelesen, nach:/seit:, vor:/bis:.
pub fn parse_query(input: &str) -> ParsedQuery {
    // In Tokens zerlegen; Anführungszeichen halten Leerzeichen zusammen (auch nach „von:“).
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut in_q = false;
    for ch in input.chars() {
        match ch {
            '"' => in_q = !in_q,
            c if c.is_whitespace() && !in_q => {
                if !cur.is_empty() {
                    tokens.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }

    let mut q = ParsedQuery::default();
    let mut parts: Vec<String> = Vec::new();
    for t in tokens {
        let (key, val) = match t.split_once(':') {
            Some((k, v)) if !v.is_empty() => (k.to_lowercase(), v.to_string()),
            _ => (String::new(), t.clone()),
        };
        let col = match key.as_str() {
            "von" | "from" | "absender" => Some(Some("sender")),
            "an" | "to" | "empfänger" | "empfaenger" => Some(Some("recipients")),
            "betreff" | "subject" => Some(Some("subject")),
            "text" | "body" | "inhalt" => Some(Some("body")),
            _ => None,
        };
        if let Some(col) = col {
            parts.extend(fts_term(col, &val));
            continue;
        }
        let v = val.to_lowercase();
        match key.as_str() {
            "hat" | "has" if matches!(v.as_str(), "anhang" | "anhänge" | "attachment" | "attachments") => q.has_attachment = true,
            "ist" | "is" if matches!(v.as_str(), "ungelesen" | "unread" | "neu") => q.unread = true,
            "nach" | "seit" | "after" | "since" | "ab" => q.after = parse_date(&v, false).or(q.after),
            "vor" | "bis" | "before" | "until" => q.before = parse_date(&v, key == "bis" || key == "until").or(q.before),
            _ => parts.extend(fts_term(None, &t)),
        }
    }
    q.fts = parts.join(" ");
    q
}

/// Volltextsuche. `account_id` = None → alle Postfächer, `folder` = None → alle Ordner.
/// Gleiche Nachrichten in mehreren Ordnern (z. B. Gmail „Alle Nachrichten“) erscheinen nur einmal.
pub fn search(c: &Connection, query: &str, account_id: Option<&str>, folder: Option<&str>, offset: i64, limit: i64) -> Result<MessagePage, String> {
    let q = parse_query(query);
    if q.fts.is_empty() && !q.has_attachment && !q.unread && q.after.is_none() && q.before.is_none() {
        return Ok(MessagePage { messages: vec![], total: Some(0), has_more: false });
    }
    let mut conds: Vec<String> = Vec::new();
    let mut args: Vec<Value> = Vec::new();
    let mut from = "messages m".to_string();
    if !q.fts.is_empty() {
        from = "messages_fts f JOIN messages m ON m.id = f.rowid".into();
        args.push(Value::Text(q.fts.clone()));
        conds.push(format!("messages_fts MATCH ?{}", args.len()));
    }
    if let Some(a) = account_id {
        args.push(Value::Text(a.into()));
        conds.push(format!("m.account_id = ?{}", args.len()));
    }
    if let Some(f) = folder {
        args.push(Value::Text(f.into()));
        conds.push(folder_cond("m.folder", args.len()));
    }
    if q.has_attachment {
        conds.push("m.has_attachments = 1".into());
    }
    if q.unread {
        conds.push("m.seen = 0".into());
    }
    if let Some(t) = q.after {
        args.push(Value::Integer(t));
        conds.push(format!("m.date >= ?{}", args.len()));
    }
    if let Some(t) = q.before {
        args.push(Value::Integer(t));
        conds.push(format!("m.date < ?{}", args.len()));
    }
    args.push(Value::Integer(limit + 1));
    let lim = args.len();
    args.push(Value::Integer(offset));
    let off = args.len();
    let sql = format!(
        "SELECT {ROW_COLS}, MIN(CASE WHEN fo.special = '\\All' THEN 1 ELSE 0 END) AS pref
         FROM {from} LEFT JOIN folders fo ON fo.account_id = m.account_id AND fo.name = m.folder
         WHERE {}
         GROUP BY m.account_id, CASE WHEN m.message_id = '' THEN 'id:' || m.id ELSE m.message_id END
         ORDER BY m.date DESC, m.uid DESC LIMIT ?{lim} OFFSET ?{off}",
        conds.join(" AND ")
    );
    let mut st = c.prepare(&sql).map_err(err)?;
    let mut messages = st
        .query_map(params_from_iter(args.iter()), row_from)
        .map_err(|e| format!("Suche fehlgeschlagen: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Suche fehlgeschlagen: {e}"))?;
    let has_more = messages.len() as i64 > limit;
    messages.truncate(limit as usize);
    Ok(MessagePage { messages, total: None, has_more })
}

// ---------- Schreiben (Abgleich) ----------

/// Speichert die Ordnerliste eines Kontos; entfernt verschwundene Ordner samt Nachrichten.
pub fn set_folders(c: &mut Connection, account_id: &str, list: &[crate::mail::FolderEntry]) -> Result<(), String> {
    let tx = c.transaction().map_err(err)?;
    {
        let existing: Vec<String> = tx
            .prepare("SELECT name FROM folders WHERE account_id = ?1")
            .map_err(err)?
            .query_map([account_id], |r| r.get(0))
            .map_err(err)?
            .collect::<Result<_, _>>()
            .map_err(err)?;
        for name in existing.iter().filter(|n| !list.iter().any(|f| f.name == **n)) {
            tx.execute("DELETE FROM messages WHERE account_id = ?1 AND folder = ?2", params![account_id, name]).map_err(err)?;
            tx.execute("DELETE FROM folders WHERE account_id = ?1 AND name = ?2", params![account_id, name]).map_err(err)?;
        }
        for f in list {
            tx.execute(
                "INSERT INTO folders(account_id, name, special, delim) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(account_id, name) DO UPDATE SET special = excluded.special, delim = excluded.delim",
                params![account_id, f.name, f.special, f.delim],
            )
            .map_err(err)?;
        }
    }
    tx.commit().map_err(err)
}

pub fn folder_uidvalidity(c: &Connection, account_id: &str, folder: &str) -> Result<i64, String> {
    c.query_row("SELECT uidvalidity FROM folders WHERE account_id = ?1 AND name = ?2", params![account_id, folder], |r| r.get(0))
        .optional()
        .map(|v| v.unwrap_or(0))
        .map_err(err)
}

/// Setzt UIDVALIDITY; hat sie sich geändert, sind alle alten UIDs ungültig → Ordner leeren.
pub fn set_uidvalidity(c: &mut Connection, account_id: &str, folder: &str, v: i64) -> Result<(), String> {
    let old = folder_uidvalidity(c, account_id, folder)?;
    let tx = c.transaction().map_err(err)?;
    if old != v {
        tx.execute("DELETE FROM messages WHERE account_id = ?1 AND folder = ?2", params![account_id, folder]).map_err(err)?;
    }
    tx.execute(
        "INSERT INTO folders(account_id, name, uidvalidity) VALUES (?1, ?2, ?3)
         ON CONFLICT(account_id, name) DO UPDATE SET uidvalidity = excluded.uidvalidity",
        params![account_id, folder, v],
    )
    .map_err(err)?;
    tx.commit().map_err(err)
}

/// Lokal bekannte UIDs eines Ordners mit Gelesen-Status.
pub fn local_uids(c: &Connection, account_id: &str, folder: &str) -> Result<HashMap<u32, bool>, String> {
    let mut st = c.prepare("SELECT uid, seen FROM messages WHERE account_id = ?1 AND folder = ?2").map_err(err)?;
    let map = st
        .query_map(params![account_id, folder], |r| Ok((r.get::<_, i64>(0)? as u32, r.get::<_, i64>(1)? != 0)))
        .map_err(err)?
        .collect::<Result<HashMap<_, _>, _>>()
        .map_err(err)?;
    Ok(map)
}

pub fn delete_uids(c: &mut Connection, account_id: &str, folder: &str, uids: &[u32]) -> Result<(), String> {
    if uids.is_empty() {
        return Ok(());
    }
    let tx = c.transaction().map_err(err)?;
    {
        let mut st = tx.prepare("DELETE FROM messages WHERE account_id = ?1 AND folder = ?2 AND uid = ?3").map_err(err)?;
        for u in uids {
            st.execute(params![account_id, folder, u]).map_err(err)?;
        }
    }
    tx.commit().map_err(err)
}

pub fn set_seen_many(c: &mut Connection, account_id: &str, folder: &str, changes: &[(u32, bool)]) -> Result<(), String> {
    if changes.is_empty() {
        return Ok(());
    }
    let tx = c.transaction().map_err(err)?;
    {
        let mut st = tx.prepare("UPDATE messages SET seen = ?4 WHERE account_id = ?1 AND folder = ?2 AND uid = ?3").map_err(err)?;
        for (u, s) in changes {
            st.execute(params![account_id, folder, u, *s as i64]).map_err(err)?;
        }
    }
    tx.commit().map_err(err)
}

pub fn insert_headers(c: &mut Connection, account_id: &str, folder: &str, list: &[HeaderData]) -> Result<(), String> {
    let tx = c.transaction().map_err(err)?;
    {
        let mut st = tx
            .prepare(
                "INSERT INTO messages(account_id, folder, uid, message_id, subject, from_name, from_addr, to_list, cc_list,
                                      date, seen, size, has_attachments)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 ON CONFLICT(account_id, folder, uid) DO NOTHING",
            )
            .map_err(err)?;
        for h in list {
            st.execute(params![
                account_id,
                folder,
                h.uid,
                h.message_id,
                h.subject,
                h.from_name,
                h.from_addr,
                serde_json::to_string(&h.to).unwrap_or_else(|_| "[]".into()),
                serde_json::to_string(&h.cc).unwrap_or_else(|_| "[]".into()),
                h.date,
                h.seen as i64,
                h.size,
                h.has_attachments as i64
            ])
            .map_err(err)?;
        }
    }
    tx.commit().map_err(err)
}

/// Speichert den Inhalt einer Nachricht (body_state = 1).
pub fn store_body(c: &Connection, account_id: &str, folder: &str, uid: u32, b: &BodyData) -> Result<(), String> {
    c.execute(
        "UPDATE messages SET body_state = 1, body_text = ?4, body_html = ?5, attachments = ?6, has_attachments = ?7
         WHERE account_id = ?1 AND folder = ?2 AND uid = ?3",
        params![
            account_id,
            folder,
            uid,
            b.text,
            b.html,
            serde_json::to_string(&b.attachments).unwrap_or_else(|_| "[]".into()),
            (!b.attachments.is_empty()) as i64
        ],
    )
    .map_err(err)?;
    Ok(())
}

/// Übernimmt den Inhalt, falls dieselbe Nachricht (Message-ID) im Konto schon geladen ist.
pub fn copy_body_from_duplicate(c: &Connection, account_id: &str, folder: &str, uid: u32) -> Result<bool, String> {
    let n = c
        .execute(
            "UPDATE messages AS t SET body_state = 1, body_text = s.body_text, body_html = s.body_html,
                    attachments = s.attachments, has_attachments = s.has_attachments
             FROM (SELECT body_text, body_html, attachments, has_attachments FROM messages
                   WHERE account_id = ?1 AND body_state = 1
                     AND message_id = (SELECT message_id FROM messages WHERE account_id = ?1 AND folder = ?2 AND uid = ?3)
                     AND message_id <> '' LIMIT 1) AS s
             WHERE t.account_id = ?1 AND t.folder = ?2 AND t.uid = ?3",
            params![account_id, folder, uid],
        )
        .map_err(err)?;
    Ok(n > 0)
}

pub fn set_body_state(c: &Connection, account_id: &str, folder: &str, uid: u32, state: i64) -> Result<(), String> {
    c.execute("UPDATE messages SET body_state = ?4 WHERE account_id = ?1 AND folder = ?2 AND uid = ?3", params![account_id, folder, uid, state])
        .map_err(err)?;
    Ok(())
}

/// Nächste Nachrichten ohne gespeicherten Text: Posteingang zuerst, dann neueste zuerst.
pub fn pending_bodies(c: &Connection, account_id: &str, limit: i64) -> Result<Vec<(String, u32, u32)>, String> {
    let mut st = c
        .prepare(
            "SELECT folder, uid, size FROM messages WHERE account_id = ?1 AND body_state = 0
             ORDER BY (upper(folder) = 'INBOX') DESC, date DESC LIMIT ?2",
        )
        .map_err(err)?;
    let v = st
        .query_map(params![account_id, limit], |r| Ok((r.get(0)?, r.get::<_, i64>(1)? as u32, r.get::<_, i64>(2)? as u32)))
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(v)
}

pub fn count_pending(c: &Connection, account_id: &str) -> Result<i64, String> {
    c.query_row("SELECT count(*) FROM messages WHERE account_id = ?1 AND body_state = 0", [account_id], |r| r.get(0)).map_err(err)
}

pub fn set_seen(c: &Connection, account_id: &str, folder: &str, uid: u32, seen: bool) -> Result<(), String> {
    c.execute("UPDATE messages SET seen = ?4 WHERE account_id = ?1 AND folder = ?2 AND uid = ?3", params![account_id, folder, uid, seen as i64])
        .map_err(err)?;
    Ok(())
}

pub fn delete_message(c: &Connection, account_id: &str, folder: &str, uid: u32) -> Result<(), String> {
    c.execute("DELETE FROM messages WHERE account_id = ?1 AND folder = ?2 AND uid = ?3", params![account_id, folder, uid]).map_err(err)?;
    Ok(())
}

pub fn purge_account(c: &mut Connection, account_id: &str) -> Result<(), String> {
    let tx = c.transaction().map_err(err)?;
    tx.execute("DELETE FROM messages WHERE account_id = ?1", [account_id]).map_err(err)?;
    tx.execute("DELETE FROM folders WHERE account_id = ?1", [account_id]).map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(())
}

/// Entfernt Daten von Konten, die es nicht mehr gibt.
pub fn purge_except(c: &mut Connection, keep: &[String]) -> Result<(), String> {
    let ids: Vec<String> = c
        .prepare("SELECT DISTINCT account_id FROM folders UNION SELECT DISTINCT account_id FROM messages")
        .map_err(err)?
        .query_map([], |r| r.get(0))
        .map_err(err)?
        .collect::<Result<_, _>>()
        .map_err(err)?;
    for id in ids.iter().filter(|i| !keep.contains(i)) {
        purge_account(c, id)?;
    }
    Ok(())
}

pub fn clear_all(c: &mut Connection) -> Result<(), String> {
    c.execute_batch("DELETE FROM messages; DELETE FROM folders; DELETE FROM messages_fts; VACUUM;").map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mail::FolderEntry;

    fn fe(name: &str, special: &str) -> FolderEntry {
        FolderEntry { name: name.into(), special: special.into(), delim: "/".into() }
    }

    fn h(uid: u32, subject: &str, from: &str, addr: &str, date: i64) -> HeaderData {
        HeaderData {
            uid,
            message_id: format!("<{uid}@x>"),
            subject: subject.into(),
            from_name: from.into(),
            from_addr: addr.into(),
            to: vec!["Ich <ich@example.org>".into()],
            date,
            ..Default::default()
        }
    }

    #[test]
    fn query_parsing() {
        let q = parse_query("von:müller \"Rechnung März\" hat:anhang nach:2024-01-01 bis:31.12.2024");
        assert_eq!(q.fts, "sender : \"müller\"* \"Rechnung März\"*");
        assert!(q.has_attachment);
        assert_eq!(q.after, Some(1704067200));
        assert_eq!(q.before, Some(1735689600));
        assert_eq!(parse_query("vor:2024").before, Some(1704067200));
        assert_eq!(parse_query("bis:2024").before, Some(1735689600));
        assert_eq!(parse_query("--- \"").fts, "");
        assert_eq!(parse_query("a\"b").fts, "\"ab\"*");
        assert_eq!(parse_query("x:").fts, "\"x:\"*");
    }

    #[test]
    fn list_search_and_sync_helpers() {
        let mut c = open_plain_memory();
        set_folders(&mut c, "A", &[fe("INBOX", ""), fe("Archiv", "")]).unwrap();
        set_uidvalidity(&mut c, "A", "INBOX", 7).unwrap();
        insert_headers(
            &mut c,
            "A",
            "INBOX",
            &[h(1, "Rechnung März", "Peter Müller", "peter@mueller.de", 100), h(2, "Hallo", "Anna", "anna@web.de", 200)],
        )
        .unwrap();
        insert_headers(&mut c, "B", "INBOX", &[h(5, "Treffen", "Peter Müller", "peter@mueller.de", 150)]).unwrap();

        let p = list_messages(&c, None, "inbox", 0, 10).unwrap();
        assert_eq!(p.total, Some(3));
        assert_eq!(p.messages[0].uid, 2);
        let p = list_messages(&c, Some("A"), "INBOX", 0, 1).unwrap();
        assert!(p.has_more);

        // Suche: Umlaute ohne Akzent, Präfix, Absenderadresse, Bereich
        assert_eq!(search(&c, "muller", None, None, 0, 10).unwrap().messages.len(), 2);
        assert_eq!(search(&c, "von:peter@mueller.de", Some("A"), None, 0, 10).unwrap().messages.len(), 1);
        assert_eq!(search(&c, "rech", None, Some("INBOX"), 0, 10).unwrap().messages.len(), 1);
        assert_eq!(search(&c, "betreff:hallo", None, None, 0, 10).unwrap().messages[0].uid, 2);
        assert_eq!(search(&c, "an:ich@example.org", None, None, 0, 1).unwrap().has_more, true);

        // Text nachtragen und darin suchen
        store_body(&c, "A", "INBOX", 2, &BodyData { text: "Wir sehen uns im Biergarten".into(), html: None, attachments: vec!["plan.pdf".into()] }).unwrap();
        let r = search(&c, "biergarten hat:anhang", None, None, 0, 10).unwrap();
        assert_eq!(r.messages.len(), 1);
        assert!(r.messages[0].has_attachments);
        assert_eq!(pending_bodies(&c, "A", 10).unwrap().len(), 1);

        // Duplikate (gleiche Message-ID in „Alle Nachrichten“) erscheinen einmal
        set_folders(&mut c, "A", &[fe("INBOX", ""), fe("[Gmail]/All", "\\All")]).unwrap();
        insert_headers(&mut c, "A", "[Gmail]/All", &[h(1, "Rechnung März", "Peter Müller", "peter@mueller.de", 100)]).unwrap();
        let r = search(&c, "rechnung", Some("A"), None, 0, 10).unwrap();
        assert_eq!(r.messages.len(), 1);
        assert_eq!(r.messages[0].folder, "INBOX");

        // Ordner „Archiv“ ist weggefallen, UIDVALIDITY-Wechsel leert den Ordner
        assert_eq!(folders(&c, "A").unwrap().len(), 2);
        set_uidvalidity(&mut c, "A", "INBOX", 8).unwrap();
        assert_eq!(list_messages(&c, Some("A"), "INBOX", 0, 10).unwrap().total, Some(0));
        assert_eq!(search(&c, "biergarten", None, None, 0, 10).unwrap().messages.len(), 0);

        purge_except(&mut c, &["A".into()]).unwrap();
        assert_eq!(list_messages(&c, None, "INBOX", 0, 10).unwrap().total, Some(0));
    }

    #[test]
    fn migrates_schema_v1() {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch("CREATE TABLE folders(account_id TEXT NOT NULL, name TEXT NOT NULL, uidvalidity INTEGER NOT NULL DEFAULT 0, special TEXT NOT NULL DEFAULT '', PRIMARY KEY(account_id, name)); CREATE TABLE messages(account_id TEXT, folder TEXT, seen INTEGER); INSERT INTO folders VALUES('A','INBOX',1,''); PRAGMA user_version = 1;").unwrap();
        migrate(&c).unwrap();
        assert_eq!(folders(&c, "A").unwrap()[0].delim, "/");
    }

    #[test]
    fn encrypted_file_is_unreadable_without_key() {
        let dir = std::env::temp_dir().join(format!("slaxxdb-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.slaxxdb");
        let key = "ab".repeat(32);
        {
            let mut c = open(&path, &key).unwrap();
            insert_headers(&mut c, "A", "INBOX", &[h(1, "Geheimer Betreff", "X", "x@y.z", 1)]).unwrap();
            c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").unwrap();
        }
        let raw = std::fs::read(&path).unwrap();
        assert!(!raw.windows(7).any(|w| w == b"Geheime"), "Klartext in der Datei gefunden");
        assert!(!raw.starts_with(b"SQLite format 3"));
        // Mit richtigem Schlüssel lesbar
        let c = open(&path, &key).unwrap();
        assert_eq!(list_messages(&c, None, "INBOX", 0, 10).unwrap().total, Some(1));
        drop(c);
        // Mit falschem Schlüssel: alte Datei wird beiseitegelegt, neue leere DB
        let c = open(&path, &"cd".repeat(32)).unwrap();
        assert_eq!(list_messages(&c, None, "INBOX", 0, 10).unwrap().total, Some(0));
        drop(c);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
