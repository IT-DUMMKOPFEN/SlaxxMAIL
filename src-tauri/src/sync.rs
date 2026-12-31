//! Abgleich eines Kontos mit dem Server: alle Ordner, alle Kopfzeilen, danach die Texte.
//!
//! 1. Ordnerliste übernehmen (verschwundene Ordner werden lokal entfernt).
//! 2. Pro Ordner: UIDVALIDITY prüfen, auf dem Server gelöschte Mails entfernen,
//!    Gelesen-Status abgleichen, neue Kopfzeilen in Paketen holen (neueste zuerst).
//! 3. Texte aller Mails im Hintergrund nachladen (Posteingang zuerst). Bilder und Anhänge
//!    werden dabei nicht gespeichert. Zwischendurch wird der Posteingang auf Neues geprüft.
//!
//! Der Abgleich ist jederzeit unterbrechbar und setzt beim nächsten Mal dort fort, wo er war.
use crate::db::{self, DbState, HeaderData};
use crate::mail::{self, err, Account, Session};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[cfg(test)]
mod tests;

const HEADER_BATCH: usize = 200;
const BODY_BATCH: i64 = 40;
const BODY_BATCH_BYTES: u64 = 8 * 1024 * 1024;
/// Größere Nachrichten werden nicht im Hintergrund geladen, sondern erst beim Öffnen.
pub const MAX_BODY_BYTES: u32 = 25 * 1024 * 1024;
const INBOX_RECHECK: Duration = Duration::from_secs(180);

#[derive(Default)]
pub struct SyncState {
    running: Mutex<HashSet<String>>,
    cancel: Mutex<HashSet<String>>,
}

impl SyncState {
    pub fn cancel(&self, account_id: &str) {
        if let Ok(mut c) = self.cancel.lock() {
            c.insert(account_id.to_string());
        }
    }
    pub fn cancel_all(&self) {
        let running: Vec<String> = self.running.lock().map(|r| r.iter().cloned().collect()).unwrap_or_default();
        for id in running {
            self.cancel(&id);
        }
    }
    pub fn running(&self) -> Vec<String> {
        self.running.lock().map(|r| r.iter().cloned().collect()).unwrap_or_default()
    }
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Progress {
    account_id: String,
    /// "folders" | "headers" | "bodies" | "done" | "error"
    phase: &'static str,
    folder: String,
    done: i64,
    total: i64,
    message: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Changed {
    account_id: String,
    folder: Option<String>,
}

/// Meldet Ereignisse an die Oberfläche (in Tests an eine Liste).
pub type Emit<'a> = &'a (dyn Fn(&str, serde_json::Value) + Sync);

struct Ctx<'a> {
    db: &'a DbState,
    state: &'a SyncState,
    acc: &'a Account,
    /// Passwort direkt übergeben (Tests); None = aus dem Schlüsselbund
    password: Option<String>,
    emit: Emit<'a>,
}

impl Ctx<'_> {
    fn progress(&self, phase: &'static str, folder: &str, done: i64, total: i64, message: Option<String>) {
        let p = Progress { account_id: self.acc.id.clone(), phase, folder: folder.into(), done, total, message };
        (self.emit)("sync-progress", serde_json::to_value(p).unwrap_or_default());
    }
    fn changed(&self, folder: Option<&str>) {
        let c = Changed { account_id: self.acc.id.clone(), folder: folder.map(String::from) };
        (self.emit)("sync-changed", serde_json::to_value(c).unwrap_or_default());
    }
    fn session(&self) -> Result<Session, String> {
        mail::session(self.acc, self.password.clone())
    }
    fn cancelled(&self) -> bool {
        self.state.cancel.lock().map(|c| c.contains(&self.acc.id)).unwrap_or(false)
    }
    fn id(&self) -> &str {
        &self.acc.id
    }
}

/// Startet den Abgleich. Ok(false) = für dieses Konto läuft bereits einer.
pub fn run(app: &AppHandle, acc: &Account) -> Result<bool, String> {
    let emit = |name: &str, payload: serde_json::Value| {
        let _ = app.emit(name, payload);
    };
    run_with(&app.state::<DbState>(), &app.state::<SyncState>(), acc, None, &emit)
}

pub fn run_with(dbs: &DbState, state: &SyncState, acc: &Account, password: Option<String>, emit: Emit) -> Result<bool, String> {
    {
        let mut r = state.running.lock().map_err(err)?;
        if !r.insert(acc.id.clone()) {
            return Ok(false);
        }
        state.cancel.lock().map_err(err)?.remove(&acc.id);
    }
    let ctx = Ctx { db: dbs, state, acc, password, emit };
    let res = sync_account(&ctx);
    if let Ok(mut r) = state.running.lock() {
        r.remove(&acc.id);
    }
    match &res {
        Ok(()) => ctx.progress("done", "", 0, 0, None),
        Err(e) => ctx.progress("error", "", 0, 0, Some(e.clone())),
    }
    ctx.changed(None);
    res.map(|_| true)
}

fn sync_account(ctx: &Ctx) -> Result<(), String> {
    ctx.progress("folders", "", 0, 0, None);
    let mut s = ctx.session()?;
    let res = (|| {
        let list = mail::folders_with_special(&mut s)?;
        ctx.db.with(|c| db::set_folders(c, ctx.id(), &list))?;
        ctx.changed(None);
        let mut errors: Vec<String> = Vec::new();
        for name in list.iter().map(|f| &f.name) {
            if ctx.cancelled() {
                return Ok(());
            }
            if let Err(e) = sync_folder_headers(ctx, &mut s, name) {
                errors.push(format!("{name}: {e}"));
                ensure_alive(ctx, &mut s)?;
            }
        }
        let inbox = list.iter().find(|f| f.name.eq_ignore_ascii_case("INBOX")).map(|f| f.name.clone());
        sync_bodies(ctx, &mut s, inbox.as_deref())?;
        if errors.is_empty() { Ok(()) } else { Err(format!("Einige Ordner konnten nicht abgeglichen werden – {}", errors.join("; "))) }
    })();
    let _ = s.logout();
    res
}

/// Nach einem Fehler prüfen, ob die Verbindung noch steht – sonst neu verbinden.
fn ensure_alive(ctx: &Ctx, s: &mut Session) -> Result<(), String> {
    if s.noop().is_err() {
        *s = ctx.session()?;
    }
    Ok(())
}

fn uid_set(uids: &[u32]) -> String {
    uids.iter().map(|u| u.to_string()).collect::<Vec<_>>().join(",")
}

fn sync_folder_headers(ctx: &Ctx, s: &mut Session, folder: &str) -> Result<(), String> {
    let id = ctx.id();
    let mb = s.examine(folder).map_err(err)?;
    let uv = mb.uid_validity.unwrap_or(0) as i64;
    ctx.db.with(|c| db::set_uidvalidity(c, id, folder, uv))?;
    let local = ctx.db.with(|c| db::local_uids(c, id, folder))?;

    if mb.exists == 0 {
        if !local.is_empty() {
            let all: Vec<u32> = local.keys().copied().collect();
            ctx.db.with(|c| db::delete_uids(c, id, folder, &all))?;
            ctx.changed(Some(folder));
        }
        return Ok(());
    }

    let server: HashSet<u32> = s.uid_search("ALL").map_err(err)?;
    let mut touched = false;

    // Auf dem Server gelöschte bzw. verschobene Nachrichten lokal entfernen
    let gone: Vec<u32> = local.keys().filter(|u| !server.contains(u)).copied().collect();
    if !gone.is_empty() {
        ctx.db.with(|c| db::delete_uids(c, id, folder, &gone))?;
        touched = true;
    }

    // Gelesen-Status der bekannten Nachrichten abgleichen
    if !local.is_empty() {
        let fetches = s.uid_fetch("1:*", "(UID FLAGS)").map_err(err)?;
        let changes: Vec<(u32, bool)> = fetches
            .iter()
            .filter_map(|f| {
                let uid = f.uid?;
                let seen = f.flags().iter().any(|fl| matches!(fl, imap::types::Flag::Seen));
                match local.get(&uid) {
                    Some(&old) if old != seen => Some((uid, seen)),
                    _ => None,
                }
            })
            .collect();
        if !changes.is_empty() {
            ctx.db.with(|c| db::set_seen_many(c, id, folder, &changes))?;
            touched = true;
        }
    }
    if touched {
        ctx.changed(Some(folder));
    }

    // Neue Nachrichten: Kopfzeilen in Paketen, neueste zuerst
    let mut new: Vec<u32> = server.iter().filter(|u| !local.contains_key(u)).copied().collect();
    new.sort_unstable_by(|a, b| b.cmp(a));
    let total = new.len() as i64;
    let mut done = 0i64;
    for chunk in new.chunks(HEADER_BATCH) {
        if ctx.cancelled() {
            return Ok(());
        }
        ctx.progress("headers", folder, done, total, None);
        let fetches = s.uid_fetch(uid_set(chunk), "(UID FLAGS RFC822.SIZE BODY.PEEK[HEADER])").map_err(err)?;
        let headers: Vec<HeaderData> = fetches.iter().filter_map(mail::header_from_fetch).collect();
        ctx.db.with(|c| db::insert_headers(c, id, folder, &headers))?;
        done += chunk.len() as i64;
        ctx.changed(Some(folder));
    }
    if total > 0 {
        ctx.progress("headers", folder, total, total, None);
    }
    Ok(())
}

fn sync_bodies(ctx: &Ctx, s: &mut Session, inbox: Option<&str>) -> Result<(), String> {
    let id = ctx.id();
    let mut total = ctx.db.with(|c| db::count_pending(c, id))?;
    if total == 0 {
        return Ok(());
    }
    let mut done = 0i64;
    let mut selected: Option<String> = None;
    let mut last_inbox_check = Instant::now();
    let mut batches = 0u32;
    ctx.progress("bodies", "", 0, total, None);

    loop {
        if ctx.cancelled() {
            return Ok(());
        }
        // Bei langem Erstabgleich zwischendurch auf neue Mails im Posteingang schauen
        if let Some(inbox) = inbox {
            if last_inbox_check.elapsed() >= INBOX_RECHECK {
                last_inbox_check = Instant::now();
                selected = None;
                if sync_folder_headers(ctx, s, inbox).is_err() {
                    ensure_alive(ctx, s)?;
                }
                total = done + ctx.db.with(|c| db::count_pending(c, id))?;
            }
        }

        let pending = ctx.db.with(|c| db::pending_bodies(c, id, BODY_BATCH))?;
        if pending.is_empty() {
            break;
        }

        // Gleiche Nachricht schon in einem anderen Ordner geladen (z. B. Gmail „Alle Nachrichten“)? Dann kopieren.
        let mut to_fetch: Vec<(String, u32, u32)> = Vec::new();
        for (folder, uid, size) in pending {
            if ctx.db.with(|c| db::copy_body_from_duplicate(c, id, &folder, uid))? {
                done += 1;
            } else if size > MAX_BODY_BYTES {
                ctx.db.with(|c| db::set_body_state(c, id, &folder, uid, 2))?;
                done += 1;
            } else {
                to_fetch.push((folder, uid, size));
            }
        }
        if to_fetch.is_empty() {
            ctx.progress("bodies", "", done, total, None);
            continue;
        }

        // Ein Paket aus einem Ordner, begrenzt auf ca. 8 MB
        let folder = to_fetch[0].0.clone();
        let mut uids: Vec<u32> = Vec::new();
        let mut bytes = 0u64;
        for (f, uid, size) in &to_fetch {
            if *f != folder {
                continue;
            }
            if !uids.is_empty() && bytes + *size as u64 > BODY_BATCH_BYTES {
                break;
            }
            bytes += *size as u64;
            uids.push(*uid);
        }

        if selected.as_deref() != Some(folder.as_str()) {
            if let Err(e) = s.examine(&folder) {
                // Ordner nicht (mehr) erreichbar: diese Nachrichten überspringen
                ensure_alive(ctx, s)?;
                ctx.db.with(|c| {
                    for u in &uids {
                        db::set_body_state(c, id, &folder, *u, 3)?;
                    }
                    Ok(())
                })?;
                done += uids.len() as i64;
                let _ = e;
                selected = None;
                continue;
            }
            selected = Some(folder.clone());
        }

        let fetches = s.uid_fetch(uid_set(&uids), "(UID BODY.PEEK[])").map_err(err)?;
        let mut got: HashSet<u32> = HashSet::new();
        for f in fetches.iter() {
            let (Some(uid), Some(raw)) = (f.uid, f.body()) else { continue };
            got.insert(uid);
            match mail::parse_raw(raw, uid) {
                Some((_, body)) => ctx.db.with(|c| db::store_body(c, id, &folder, uid, &body))?,
                None => ctx.db.with(|c| db::set_body_state(c, id, &folder, uid, 3))?,
            }
        }
        // Nicht geliefert (inzwischen gelöscht o. Ä.) → nicht endlos erneut versuchen
        ctx.db.with(|c| {
            for u in uids.iter().filter(|u| !got.contains(u)) {
                db::set_body_state(c, id, &folder, *u, 3)?;
            }
            Ok(())
        })?;
        done += uids.len() as i64;
        ctx.progress("bodies", &folder, done.min(total), total, None);
        batches += 1;
        if batches % 10 == 0 {
            ctx.changed(None);
        }
    }
    Ok(())
}
