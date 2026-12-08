import type { Security } from "./types";

export interface Provider {
  id: string;
  label: string;
  imapHost: string;
  imapPort: number;
  imapSecurity: Security;
  smtpHost: string;
  smtpPort: number;
  smtpSecurity: Security;
  hint: string;
}

/** Server-Voreinstellungen bekannter Anbieter (Anmeldung per App-Passwort). */
export const PROVIDERS: Provider[] = [
  { id: "gmail", label: "Gmail", imapHost: "imap.gmail.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.gmail.com", smtpPort: 465, smtpSecurity: "ssl",
    hint: "Zwei-Faktor-Anmeldung aktivieren und unter myaccount.google.com → Sicherheit → App-Passwörter ein Passwort erstellen." },
  { id: "outlook", label: "Outlook / Microsoft 365", imapHost: "outlook.office365.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.office365.com", smtpPort: 587, smtpSecurity: "starttls",
    hint: "Microsoft schränkt die Basis-Anmeldung zunehmend ein. Falls die Anmeldung scheitert: App-Passwort im Microsoft-Konto erstellen. OAuth2 ist in Planung." },
  { id: "yahoo", label: "Yahoo Mail", imapHost: "imap.mail.yahoo.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.mail.yahoo.com", smtpPort: 465, smtpSecurity: "ssl",
    hint: "In den Yahoo-Kontoeinstellungen ein App-Passwort erzeugen." },
  { id: "icloud", label: "iCloud Mail", imapHost: "imap.mail.me.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.mail.me.com", smtpPort: 587, smtpSecurity: "starttls",
    hint: "Auf account.apple.com unter Anmeldung & Sicherheit ein app-spezifisches Passwort erstellen. Benutzername ist der Teil vor @icloud.com oder die volle Adresse." },
  { id: "gmx", label: "GMX", imapHost: "imap.gmx.net", imapPort: 993, imapSecurity: "ssl", smtpHost: "mail.gmx.net", smtpPort: 587, smtpSecurity: "starttls",
    hint: "Im GMX-Webmailer unter Einstellungen → POP3/IMAP-Abruf den Zugriff erlauben." },
  { id: "webde", label: "WEB.DE", imapHost: "imap.web.de", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.web.de", smtpPort: 587, smtpSecurity: "starttls",
    hint: "Im WEB.DE-Webmailer unter Einstellungen → POP3/IMAP den Zugriff aktivieren." },
  { id: "tonline", label: "T-Online", imapHost: "secureimap.t-online.de", imapPort: 993, imapSecurity: "ssl", smtpHost: "securesmtp.t-online.de", smtpPort: 465, smtpSecurity: "ssl",
    hint: "Im E-Mail-Center ein eigenes E-Mail-Passwort für Mailprogramme festlegen." },
  { id: "fastmail", label: "Fastmail", imapHost: "imap.fastmail.com", imapPort: 993, imapSecurity: "ssl", smtpHost: "smtp.fastmail.com", smtpPort: 465, smtpSecurity: "ssl",
    hint: "Unter Einstellungen → Passwörter & Sicherheit ein App-Passwort mit IMAP/SMTP-Zugriff erstellen." },
  { id: "proton", label: "Proton Mail (Bridge)", imapHost: "127.0.0.1", imapPort: 1143, imapSecurity: "starttls", smtpHost: "127.0.0.1", smtpPort: 1025, smtpSecurity: "starttls",
    hint: "Proton Mail Bridge muss laufen. Benutzername und Passwort aus der Bridge übernehmen (nicht das Proton-Passwort)." },
  { id: "custom", label: "Eigener Server", imapHost: "", imapPort: 993, imapSecurity: "ssl", smtpHost: "", smtpPort: 587, smtpSecurity: "starttls",
    hint: "Serverdaten beim Anbieter oder Administrator erfragen." },
];

/** Errät den Anbieter anhand der Domain der E-Mail-Adresse. */
export function guessProvider(email: string): string {
  const d = email.split("@")[1]?.toLowerCase() ?? "";
  if (/gmail\.com|googlemail\.com/.test(d)) return "gmail";
  if (/outlook\.|hotmail\.|live\.|msn\./.test(d)) return "outlook";
  if (/yahoo\./.test(d)) return "yahoo";
  if (/icloud\.com|me\.com|mac\.com/.test(d)) return "icloud";
  if (/gmx\./.test(d)) return "gmx";
  if (d === "web.de") return "webde";
  if (d === "t-online.de") return "tonline";
  if (/fastmail\./.test(d)) return "fastmail";
  if (/proton\.me|protonmail\./.test(d)) return "proton";
  return "custom";
}
