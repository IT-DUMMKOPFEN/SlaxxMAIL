<p align="center"><img src="assets/icon.png" width="128" alt="SlaxxMAIL"></p>

# SlaxxMAIL

Schlanker, quelloffener E-Mail-Client der **Slaxx-Familie** für **macOS (Apple Silicon und Intel)**, **Windows 11** und **Linux** –
gebaut mit **Tauri 2** (Rust) und **React + TypeScript**. Lizenz: **GPL-3.0**.

> Status: **1.1.0.** Abgleich, Datenbank, Suche und Rechtschreibprüfung sind mit automatischen Tests geprüft, der Abgleich gegen einen echten IMAP-Server (Dovecot).

## Funktionen
- **Mehrere Konten** mit Anbieter-Voreinstellungen: Gmail, Outlook/Microsoft 365, Yahoo, iCloud, GMX, WEB.DE, T-Online, Fastmail, Proton Mail (Bridge), eigener Server
- Anbieter-Erkennung anhand der E-Mail-Adresse, Verbindungstest vor dem Speichern
- **Ansicht umschaltbar:** gemeinsamer Posteingang aller Konten oder getrennte Ordnerbäume pro Konto
- **Alle Mails aller Ordner** werden abgeglichen und lokal gespeichert, in einer **verschlüsselten Datenbank** (SQLCipher, AES-256; Schlüssel im System-Schlüsselbund). Bilder und Anhänge werden nicht gespeichert.
- Endlos scrollen bis zur ersten Mail, automatischer Abgleich alle 5 Minuten (neu, gelöscht, gelesen)
- **Volltextsuche** in Absender, Empfängern, Betreff und Text, pro Ordner, pro Postfach oder über alle Postfächer, mit Filtern wie `von:`, `an:`, `betreff:`, `hat:anhang`, `ist:ungelesen`, `seit:`, `bis:`
- **Unterordner** werden als Baum angezeigt (auch in der gemeinsamen Ansicht aufklappbar)
- **Mails verschieben** per Drag & Drop auf einen Ordner oder über „📁 Verschieben …“ bei jeder Mail
- **Tastatur**: mit ↑/↓ durch die Mails blättern, mit Entf löschen; übersprungene Mails bleiben ungelesen
- **Sichere Links**: Klick zeigt das echte Ziel und fragt vor dem Öffnen im Browser, mit Phishing-Warnung bei abweichendem Linktext; mailto: öffnet ein neues Mail-Fenster
- **Bilder blockiert** (auch Zählpixel und eingebettete Bilder), freigeben pro Mail oder generell in den Einstellungen
- Mails lesen (Text und HTML in einem abgeschotteten Bereich), **Antworten, Allen antworten, Weiterleiten, Neu verfassen**, CC/BCC, Signatur, als ungelesen markieren
- **Tag-/Nachtmodus** in Slaxx-Blau
- **Rechtschreibprüfung** im Composer: Deutsch und Englisch mitgeliefert (vollständiges Hunspell über `spellbook` im Rust-Backend), Fehler werden direkt im Text unterkringelt, Vorschläge per Rechtsklick, eigenes Wörterbuch; weitere Sprachen per URL oder Datei nachladbar
- **Sicherung & Wiederherstellung** (`.slaxxbackup`): Konten, Einstellungen, Wörterbücher; Passwörter optional mit Passphrase verschlüsselt (AES-256-GCM, PBKDF2)
- Passwörter im Schlüsselbund des Systems (macOS-Schlüsselbund, Windows-Anmeldeinformationsverwaltung, Linux Secret Service)
- Seiten: **Hilfe**, **Info** (Version, Lizenz, Credits) und ein ausführlicher Artikel zur **Geschichte der E-Mail**

## Download
Fertige Installer und ausführbare Apps stehen unter **[Releases](https://github.com/IT-DUMMKOPFEN/SlaxxMAIL/releases)**:

| System | Datei |
|---|---|
| macOS (Apple Silicon und Intel) | `.dmg` (enthält `SlaxxMAIL.app`) |
| Windows 11 | `.msi` oder `…-setup.exe` |
| Linux | `.AppImage` (ohne Installation) oder `.deb` |

> Die Builds sind (noch) nicht signiert: macOS → Rechtsklick auf die App → „Öffnen“; Windows SmartScreen → „Weitere Informationen“ → „Trotzdem ausführen“.

Ein neues Release entsteht automatisch, sobald ein Tag `v*` gepusht wird (z. B. `git tag v1.0.0 && git push origin v1.0.0`).
GitHub Actions baut dann alle Plattformen und legt einen **Release-Entwurf** an, den du nur noch veröffentlichen musst.
Jeder Push auf `main` erzeugt zusätzlich Test-Builds als *Artifacts* im jeweiligen Actions-Lauf.

## Selbst bauen
Voraussetzungen: [Node.js 22](https://nodejs.org), [Rust](https://rustup.rs) und die [Tauri-Voraussetzungen](https://v2.tauri.app/start/prerequisites/) deines Systems
(Linux: `libwebkit2gtk-4.1-dev libssl-dev librsvg2-dev libdbus-1-dev`).

```bash
git clone https://github.com/IT-DUMMKOPFEN/SlaxxMAIL.git
cd SlaxxMAIL
npm install          # lädt auch die Wörterbücher nach src-tauri/dicts (werden ins Programm eingebaut)
npm run tauri dev    # Entwicklungsmodus
npm run tauri build  # Installer für das aktuelle System → src-tauri/target/release/bundle/
```

Icons neu erzeugen: `npx tauri icon assets/icon.png`

Die Datenbank-Verschlüsselung baut OpenSSL mit. Dafür werden **Perl** und unter Windows zusätzlich **NASM** benötigt
(unter Windows Strawberry Perl, siehe Workflow).

Tests (Datenbank, Suche, Verschlüsselung): `cd src-tauri && cargo test --lib`
Mit echtem IMAP-Server (Postfach wird geleert!): `SLAXX_TEST_IMAP=host:ssl-port:starttls-port:benutzer:passwort cargo test --lib`

## Aufbau
```
src/                 React-Oberfläche (App.tsx, components.tsx, pages/, spell.ts, backup.ts, providers.ts)
src-tauri/src/       Rust-Backend: mail.rs (IMAP via imap, SMTP via lettre, Parsing via mail-parser, keyring),
                     db.rs (verschlüsselte SQLite-Datenbank via rusqlite/SQLCipher, FTS5-Volltextindex, Suche),
                     sync.rs (Abgleich aller Ordner: UIDVALIDITY, neue/gelöschte Mails, Flags, Texte im Hintergrund)
.github/workflows/   CI: Build & Release für alle Plattformen
```

## Geplant
- Anmeldung per **OAuth2** (Google, Microsoft) statt App-Passwort
- IMAP IDLE (Push), Verschieben in Ordner, Markieren mit Stern
- Anhänge speichern/versenden, HTML-Composer, Entwürfe, Verschieben/Löschen
- OpenPGP/S-MIME, Code-Signierung der Installer

## Lizenz & Danksagung
GPL-3.0-or-later – siehe [LICENSE](LICENSE). Bedienkonzept inspiriert von [Mailspring](https://github.com/Foundry376/Mailspring) (GPL-3.0), siehe [NOTICE](NOTICE).
