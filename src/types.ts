export type Security = "ssl" | "starttls";

export interface Account {
  id: string;
  name: string;
  email: string;
  username: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: Security;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: Security;
  color: string;
}

export interface MessageSummary {
  accountId: string;
  folder: string;
  uid: number;
  subject: string;
  from: string;
  fromAddress: string;
  to: string;
  date: number;
  seen: boolean;
  hasAttachments: boolean;
}

export interface MessagePage {
  messages: MessageSummary[];
  /** Gesamtzahl bei Ordnerlisten, null bei Suchen */
  total: number | null;
  hasMore: boolean;
}

export interface FolderInfo {
  name: string;
  /** SPECIAL-USE-Attribut, z. B. \Trash, \Sent, \All */
  special: string;
  /** Trennzeichen für Unterordner, z. B. "/" oder "." */
  delim: string;
  total: number;
  unread: number;
}

export interface FullMessage {
  accountId: string;
  folder: string;
  uid: number;
  subject: string;
  from: string;
  fromAddress: string;
  to: string[];
  cc: string[];
  date: number;
  messageId: string;
  text: string;
  html: string | null;
  attachments: string[];
  /** Enthält das HTML Bilder? (werden standardmäßig blockiert) */
  hasImages: boolean;
}

export interface SyncProgress {
  accountId: string;
  phase: "folders" | "headers" | "bodies" | "done" | "error";
  folder: string;
  done: number;
  total: number;
  message: string | null;
}

export interface DbStats {
  messages: number;
  withText: number;
  pending: number;
  bytes: number;
  path: string;
}

export interface ExtraDictionary {
  code: string;
  label: string;
  aff: string;
  dic: string;
}

export interface Settings {
  theme: "dark" | "light";
  viewMode: "unified" | "separate";
  spellLanguages: string[];
  signature: string;
  /** Bilder in Mails automatisch anzeigen (Standard: aus) */
  showImages: boolean;
}

export interface ComposeDraft {
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
  inReplyTo?: string;
}
