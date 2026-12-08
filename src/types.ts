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
  to: string;
  date: number;
  seen: boolean;
}

export interface FullMessage {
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
  messageLimit: number;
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
