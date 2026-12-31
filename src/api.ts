import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Account, DbStats, FolderInfo, FullMessage, MessagePage, SyncProgress } from "./types";

/** Läuft die Oberfläche innerhalb von Tauri (oder nur im Browser zur Vorschau)? */
export const inTauri = () => "__TAURI_INTERNALS__" in window;

function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri()) return Promise.reject("Diese Funktion ist nur in der Desktop-App verfügbar.");
  return invoke<T>(cmd, args);
}

export const api = {
  testAccount: (account: Account, password: string) => call<void>("test_account", { account, password }),
  setPassword: (id: string, password: string) => call<void>("set_password", { id, password }),
  getPassword: (id: string) => call<string>("get_password", { id }),
  deletePassword: (id: string) => call<void>("delete_password", { id }),
  listFolders: (account: Account) => call<string[]>("list_folders", { account }),

  // Abgleich mit dem Server (Fortschritt über onSyncProgress / onSyncChanged)
  syncAccount: (account: Account) => call<boolean>("sync_account", { account }),
  syncingAccounts: () => call<string[]>("syncing_accounts"),

  // Lokale, verschlüsselte Datenbank
  dbFolders: (accountId: string) => call<FolderInfo[]>("db_folders", { accountId }),
  unreadInbox: (accountId: string | null) => call<number>("unread_inbox", { accountId }),
  listMessages: (accountId: string | null, folder: string, offset: number, limit: number) =>
    call<MessagePage>("list_messages", { accountId, folder, offset, limit }),
  searchMessages: (query: string, accountId: string | null, folder: string | null, offset: number, limit: number) =>
    call<MessagePage>("search_messages", { query, accountId, folder, offset, limit }),
  dbStats: () => call<DbStats>("db_stats"),
  dbClear: () => call<void>("db_clear"),
  purgeAccount: (accountId: string) => call<void>("purge_account", { accountId }),
  purgeUnknownAccounts: (keep: string[]) => call<void>("purge_unknown_accounts", { keep }),

  getMessage: (account: Account, folder: string, uid: number) => call<FullMessage>("get_message", { account, folder, uid }),
  markSeen: (account: Account, folder: string, uid: number, seen: boolean) => call<void>("mark_seen", { account, folder, uid, seen }),
  loadImages: (account: Account, folder: string, uid: number) => call<string | null>("load_images", { account, folder, uid }),
  trashFolder: (account: Account) => call<string | null>("trash_folder", { account }),
  deleteMessage: (account: Account, folder: string, uid: number, permanent: boolean) =>
    call<{ action: "moved" | "deleted"; trash: string | null }>("delete_message", { account, folder, uid, permanent }),
  /** In einen anderen Ordner desselben Kontos verschieben */
  moveMessage: (account: Account, folder: string, uid: number, target: string) =>
    call<void>("move_message", { account, folder, uid, target }),
  sendMail: (
    account: Account,
    mail: { to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; inReplyTo?: string },
  ) => call<void>("send_mail", { account, mail }),
  /** Link aus einer Mail im Standardbrowser öffnen (nur http/https) */
  openUrl: (url: string) => call<void>("open_url", { url }),
  writeTextFile: (path: string, content: string) => call<void>("write_text_file", { path, content }),
  readTextFile: (path: string) => call<string>("read_text_file", { path }),
};

export function onSyncProgress(cb: (p: SyncProgress) => void): Promise<UnlistenFn> {
  if (!inTauri()) return Promise.resolve(() => undefined);
  return listen<SyncProgress>("sync-progress", (e) => cb(e.payload));
}

export function onSyncChanged(cb: (c: { accountId: string; folder: string | null }) => void): Promise<UnlistenFn> {
  if (!inTauri()) return Promise.resolve(() => undefined);
  return listen<{ accountId: string; folder: string | null }>("sync-changed", (e) => cb(e.payload));
}
