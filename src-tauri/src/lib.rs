mod mail;
use mail::{err, Account, DeleteResult, FullMessage, MessageSummary, Outgoing};

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(err)?
}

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
#[tauri::command]
async fn fetch_messages(account: Account, folder: String, limit: u32) -> Result<Vec<MessageSummary>, String> {
    blocking(move || mail::fetch_messages(&account, &folder, limit)).await
}
#[tauri::command]
async fn fetch_message(account: Account, folder: String, uid: u32) -> Result<FullMessage, String> {
    blocking(move || mail::fetch_message(&account, &folder, uid)).await
}
#[tauri::command]
async fn trash_folder(account: Account) -> Result<Option<String>, String> {
    blocking(move || mail::trash_folder(&account)).await
}
#[tauri::command]
async fn delete_message(account: Account, folder: String, uid: u32, permanent: bool) -> Result<DeleteResult, String> {
    blocking(move || mail::delete_message(&account, &folder, uid, permanent)).await
}
#[tauri::command]
async fn send_mail(account: Account, mail: Outgoing) -> Result<(), String> {
    blocking(move || mail::send_mail(&account, &mail)).await
}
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
        .invoke_handler(tauri::generate_handler![
            test_account,
            set_password,
            get_password,
            delete_password,
            list_folders,
            fetch_messages,
            fetch_message,
            trash_folder,
            delete_message,
            send_mail,
            write_text_file,
            read_text_file
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von SlaxxMAIL");
}
