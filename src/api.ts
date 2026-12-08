import { invoke } from "@tauri-apps/api/core";
import type { Account, FullMessage, MessageSummary } from "./types";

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
  fetchMessages: (account: Account, folder: string, limit: number) =>
    call<MessageSummary[]>("fetch_messages", { account, folder, limit }),
  fetchMessage: (account: Account, folder: string, uid: number) =>
    call<FullMessage>("fetch_message", { account, folder, uid }),
  trashFolder: (account: Account) => call<string | null>("trash_folder", { account }),
  deleteMessage: (account: Account, folder: string, uid: number, permanent: boolean) =>
    call<{ action: "moved" | "deleted"; trash: string | null }>("delete_message", { account, folder, uid, permanent }),
  sendMail: (
    account: Account,
    mail: { to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; inReplyTo?: string },
  ) => call<void>("send_mail", { account, mail }),
  writeTextFile: (path: string, content: string) => call<void>("write_text_file", { path, content }),
  readTextFile: (path: string) => call<string>("read_text_file", { path }),
};
