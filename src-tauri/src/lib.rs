mod db;
mod mail;
mod spell;
mod sync;

use db::{DbState, DbStats, FolderInfo, MessagePage};
use mail::{err, Account, DeleteResult, FullMessage, Outgoing};
use rusqlite::Connection;
use spell::SpellState;
use sync::SyncState;
use tauri::{AppHandle, Manager};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

/// Datenbankzugriff außerhalb des Hauptthreads.
async fn with_db<T: Send + 'static>(
    app: AppHandle,
    f: impl FnOnce(&mut Connection) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    blocking(move || app.state::<DbState>().with(f)).await
}

// ---------- Konten & Passwörter ----------
#[tauri::command]
async fn test_account(account: Account, password: String) -> Result<(), String> {
    blocking(move || mail::test_account(&account, &password)).await
}
#[tauri::command]
fn set_password(id: String, password: String) -> Result<(), String> {
    mail::set_password(&id, &password)
}
#[tauri::command]
fn get_password(id: String) -> Result<String, String> {
    mail::get_password(&id)
}
#[tauri::command]
fn delete_password(id: String) -> Result<(), String> {
    mail::delete_password(&id)
}
#[tauri::command]
async fn list_folders(account: Account) -> Result<Vec<String>, String> {
    blocking(move || mail::list_folders(&account)).await
}

// ---------- Abgleich ----------
/// Gleicht ein Konto ab (läuft im Hintergrund, meldet Fortschritt über Ereignisse).
/// Rückgabe false = für dieses Konto lief bereits ein Abgleich.
#[tauri::command]
async fn sync_account(app: AppHandle, account: Account) -> Result<bool, String> {
    blocking(move || sync::run(&app, &account)).await
}
#[tauri::command]
fn syncing_accounts(app: AppHandle) -> Vec<String> {
    app.state::<SyncState>().running()
}

// ---------- Lokale Datenbank ----------
#[tauri::command]
async fn db_folders(app: AppHandle, account_id: String) -> Result<Vec<FolderInfo>, String> {
    with_db(app, move |c| db::folders(c, &account_id)).await
}
#[tauri::command]
async fn unread_inbox(app: AppHandle, account_id: Option<String>) -> Result<i64, String> {
    with_db(app, move |c| db::unread_inbox(c, account_id.as_deref())).await
}
#[tauri::command]
async fn list_messages(app: AppHandle, account_id: Option<String>, folder: String, offset: i64, limit: i64) -> Result<MessagePage, String> {
    with_db(app, move |c| db::list_messages(c, account_id.as_deref(), &folder, offset, limit)).await
}
#[tauri::command]
async fn search_messages(
    app: AppHandle,
    query: String,
    account_id: Option<String>,
    folder: Option<String>,
    offset: i64,
    limit: i64,
) -> Result<MessagePage, String> {
    with_db(app, move |c| db::search(c, &query, account_id.as_deref(), folder.as_deref(), offset, limit)).await
}
#[tauri::command]
async fn db_stats(app: AppHandle) -> Result<DbStats, String> {
    let path = app.state::<DbState>().path.clone();
    with_db(app, move |c| db::stats(c, &path)).await
}
/// Leert den lokalen Speicher (die Mails werden danach neu abgeglichen).
#[tauri::command]
async fn db_clear(app: AppHandle) -> Result<(), String> {
    app.state::<SyncState>().cancel_all();
    with_db(app, db::clear_all).await
}
/// Entfernt alle lokalen Daten eines Kontos (beim Entfernen des Kontos).
#[tauri::command]
async fn purge_account(app: AppHandle, account_id: String) -> Result<(), String> {
    app.state::<SyncState>().cancel(&account_id);
    with_db(app, move |c| db::purge_account(c, &account_id)).await
}
/// Entfernt Daten von Konten, die es nicht mehr gibt (z. B. nach einer Wiederherstellung).
#[tauri::command]
async fn purge_unknown_accounts(app: AppHandle, keep: Vec<String>) -> Result<(), String> {
    with_db(app, move |c| db::purge_except(c, &keep)).await
}

// ---------- Nachrichten ----------
/// Öffnet eine Nachricht: aus der Datenbank, sonst vom Server (und speichert sie dann).
#[tauri::command]
async fn get_message(app: AppHandle, account: Account, folder: String, uid: u32) -> Result<FullMessage, String> {
    blocking(move || {
        let dbs = app.state::<DbState>();
        let stored = dbs.with(|c| db::get_message(c, &account.id, &folder, uid))?;
        if let Some(m) = &stored {
            if m.body_state == 1 {
                return Ok(FullMessage::from_parts(&account.id, &folder, &m.header, &m.body));
            }
        }
        let raw = mail::fetch_raw(&account, &folder, uid)?;
        let (parsed_header, body) = mail::parse_raw(&raw, uid).ok_or("Nachricht konnte nicht gelesen werden")?;
        match stored {
            Some(m) => {
                if raw.len() as u32 <= sync::MAX_BODY_BYTES {
                    dbs.with(|c| db::store_body(c, &account.id, &folder, uid, &body))?;
                }
                Ok(FullMessage::from_parts(&account.id, &folder, &m.header, &body))
            }
            None => Ok(FullMessage::from_parts(&account.id, &folder, &parsed_header, &body)),
        }
    })
    .await
}
/// Markiert eine Nachricht als gelesen/ungelesen – auf dem Server und lokal.
#[tauri::command]
async fn mark_seen(app: AppHandle, account: Account, folder: String, uid: u32, seen: bool) -> Result<(), String> {
    blocking(move || {
        mail::set_seen(&account, &folder, uid, seen)?;
        app.state::<DbState>().with(|c| db::set_seen(c, &account.id, &folder, uid, seen))
    })
    .await
}
/// HTML mit Bildern (nur zur Anzeige, wird nicht gespeichert).
#[tauri::command]
async fn load_images(account: Account, folder: String, uid: u32) -> Result<Option<String>, String> {
    blocking(move || mail::html_with_images(&account, &folder, uid)).await
}
#[tauri::command]
async fn trash_folder(account: Account) -> Result<Option<String>, String> {
    blocking(move || mail::trash_folder(&account)).await
}
#[tauri::command]
async fn delete_message(app: AppHandle, account: Account, folder: String, uid: u32, permanent: bool) -> Result<DeleteResult, String> {
    blocking(move || {
        let r = mail::delete_message(&account, &folder, uid, permanent)?;
        // Lokal sofort entfernen; die Kopie im Papierkorb kommt mit dem nächsten Abgleich.
        let _ = app.state::<DbState>().with(|c| db::delete_message(c, &account.id, &folder, uid));
        Ok(r)
    })
    .await
}
/// Verschiebt eine Nachricht in einen anderen Ordner desselben Kontos.
#[tauri::command]
async fn move_message(app: AppHandle, account: Account, folder: String, uid: u32, target: String) -> Result<(), String> {
    blocking(move || {
        mail::move_message(&account, &folder, uid, &target)?;
        // Lokal sofort entfernen; im Zielordner erscheint sie mit dem nächsten Abgleich.
        let _ = app.state::<DbState>().with(|c| db::delete_message(c, &account.id, &folder, uid));
        Ok(())
    })
    .await
}
#[tauri::command]
async fn send_mail(account: Account, mail: Outgoing) -> Result<(), String> {
    blocking(move || mail::send_mail(&account, &mail)).await
}

// ---------- Rechtschreibprüfung ----------
/// Liefert die unbekannten Wörter (läuft im Hintergrund, blockiert die Oberfläche nicht).
#[tauri::command]
async fn spell_check(app: AppHandle, langs: Vec<String>, words: Vec<String>) -> Result<Vec<String>, String> {
    blocking(move || Ok(app.state::<SpellState>().misspelled(&langs, &words))).await
}
/// Vorschläge für ein einzelnes Wort – nur auf Anfrage.
#[tauri::command]
async fn spell_suggest(app: AppHandle, langs: Vec<String>, word: String) -> Result<Vec<String>, String> {
    blocking(move || Ok(app.state::<SpellState>().suggest(&langs, &word))).await
}
/// Zusätzliches Wörterbuch laden (DE/EN sind eingebaut).
#[tauri::command]
async fn spell_load(app: AppHandle, code: String, aff: String, dic: String) -> Result<(), String> {
    blocking(move || app.state::<SpellState>().load(&code, &aff, &dic)).await
}
#[tauri::command]
fn spell_loaded(app: AppHandle, code: String) -> bool {
    app.state::<SpellState>().is_loaded(&code)
}
#[tauri::command]
fn spell_forget(app: AppHandle, code: String) {
    app.state::<SpellState>().forget(&code)
}

// ---------- Links ----------
/// Öffnet einen Link aus einer Mail im Standardbrowser – nur http(s), nach Rückfrage in der Oberfläche.
#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let u = url.trim();
    let lower = u.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) || u.chars().any(|c| c.is_control()) {
        return Err("Nur Internet-Adressen (http/https) können im Browser geöffnet werden.".into());
    }
    app.opener().open_url(u, None::<&str>).map_err(err)
}

// ---------- Dateien ----------
/// Textdatei schreiben (Backup-Export) – Pfad kommt aus dem Speichern-Dialog.
#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    std::fs::write(path, content).map_err(err)
}
/// Textdatei lesen (Backup-Import, Wörterbuch-Import).
#[tauri::command]
fn read_text_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(err)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            app.manage(db::open_default(&dir));
            app.manage(SyncState::default());
            app.manage(SpellState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            test_account,
            set_password,
            get_password,
            delete_password,
            list_folders,
            sync_account,
            syncing_accounts,
            db_folders,
            unread_inbox,
            list_messages,
            search_messages,
            db_stats,
            db_clear,
            purge_account,
            purge_unknown_accounts,
            get_message,
            mark_seen,
            load_images,
            trash_folder,
            delete_message,
            move_message,
            send_mail,
            spell_check,
            spell_suggest,
            spell_load,
            spell_loaded,
            spell_forget,
            open_url,
            write_text_file,
            read_text_file
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von SlaxxMAIL");
}
