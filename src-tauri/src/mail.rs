//! IMAP (Lesen) und SMTP (Senden) für SlaxxMAIL.
use lettre::message::{header::ContentType, Mailbox, Message};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{SmtpTransport, Transport};
use crate::db::{BodyData, HeaderData};
use mail_parser::{Address, MessageParser, MimeHeaders, PartType};
use serde::{Deserialize, Serialize};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

pub const KEYRING_SERVICE: &str = "SlaxxMAIL";

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    pub name: String,
    pub email: String,
    pub username: String,
    pub imap_host: String,
    pub imap_port: u16,
    /// "ssl" oder "starttls"
    pub imap_security: String,
    pub smtp_host: String,
    pub smtp_port: u16,
    pub smtp_security: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullMessage {
    pub account_id: String,
    pub folder: String,
    pub uid: u32,
    pub subject: String,
    pub from: String,
    pub from_address: String,
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub date: i64,
    pub message_id: String,
    pub text: String,
    pub html: Option<String>,
    pub attachments: Vec<String>,
    /// Enthält das HTML Bilder (die standardmäßig blockiert werden)?
    pub has_images: bool,
}

impl FullMessage {
    pub fn from_parts(account_id: &str, folder: &str, h: &HeaderData, b: &BodyData) -> Self {
        use std::sync::OnceLock;
        static IMG: OnceLock<regex::Regex> = OnceLock::new();
        let re = IMG.get_or_init(|| regex::Regex::new(r"(?i)<img\b|<image\b|background\s*=|url\s*\(|<svg\b").unwrap());
        FullMessage {
            account_id: account_id.into(),
            folder: folder.into(),
            uid: h.uid,
            subject: h.subject.clone(),
            from: if h.from_name.is_empty() { h.from_addr.clone() } else { h.from_name.clone() },
            from_address: h.from_addr.clone(),
            to: h.to.clone(),
            cc: h.cc.clone(),
            date: h.date,
            message_id: h.message_id.clone(),
            text: b.text.clone(),
            has_images: b.html.as_deref().is_some_and(|x| re.is_match(x)),
            html: b.html.clone(),
            attachments: b.attachments.clone(),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outgoing {
    pub to: Vec<String>,
    pub cc: Vec<String>,
    pub bcc: Vec<String>,
    pub subject: String,
    pub body: String,
    pub in_reply_to: Option<String>,
}

pub type Session = imap::Session<native_tls::TlsStream<TcpStream>>;

pub fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

// ---------- Passwörter (Schlüsselbund des Systems) ----------
pub fn set_password(id: &str, password: &str) -> Result<(), String> {
    keyring::Entry::new(KEYRING_SERVICE, id).map_err(err)?.set_password(password).map_err(err)
}
pub fn get_password(id: &str) -> Result<String, String> {
    keyring::Entry::new(KEYRING_SERVICE, id)
        .map_err(err)?
        .get_password()
        .map_err(|e| format!("Kein Passwort gespeichert: {e}"))
}
pub fn delete_password(id: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, id).map_err(err)?;
    match entry.delete_credential() {
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(err(e)),
    }
}

// ---------- IMAP ----------
/// Baut die Verbindung mit Zeitlimits auf, damit ein hängender Server die App nicht blockiert.
fn connect(acc: &Account, password: &str) -> Result<Session, String> {
    let tls = native_tls::TlsConnector::builder().build().map_err(err)?;
    let addrs = (acc.imap_host.as_str(), acc.imap_port)
        .to_socket_addrs()
        .map_err(|e| format!("Server „{}“ nicht gefunden: {e}", acc.imap_host))?;
    let mut last_err = String::from("keine Adresse");
    let mut tcp = None;
    for a in addrs {
        match TcpStream::connect_timeout(&a, Duration::from_secs(20)) {
            Ok(t) => {
                tcp = Some(t);
                break;
            }
            Err(e) => last_err = e.to_string(),
        }
    }
    let tcp = tcp.ok_or_else(|| format!("Verbindung zu {}:{} fehlgeschlagen: {last_err}", acc.imap_host, acc.imap_port))?;
    tcp.set_read_timeout(Some(Duration::from_secs(120))).map_err(err)?;
    tcp.set_write_timeout(Some(Duration::from_secs(60))).map_err(err)?;
    let client = if acc.imap_security == "starttls" {
        let mut c = imap::Client::new(tcp);
        c.read_greeting().map_err(err)?;
        c.secure(acc.imap_host.as_str(), &tls).map_err(err)?
    } else {
        let stream = tls.connect(&acc.imap_host, tcp).map_err(err)?;
        let mut c = imap::Client::new(stream);
        c.read_greeting().map_err(err)?;
        c
    };
    client
        .login(&acc.username, password)
        .map_err(|(e, _)| format!("Anmeldung fehlgeschlagen: {e}"))
}

pub fn session(acc: &Account, password: Option<String>) -> Result<Session, String> {
    let pw = match password {
        Some(p) => p,
        None => get_password(&acc.id)?,
    };
    connect(acc, &pw)
}

pub fn test_account(acc: &Account, password: &str) -> Result<(), String> {
    let mut s = connect(acc, password)?;
    let _ = s.logout();
    smtp_transport(acc, password)?.test_connection().map_err(|e| format!("SMTP: {e}"))?;
    Ok(())
}

/// Ein Ordner auf dem Server: Name, SPECIAL-USE-Attribut (\Trash, \Sent, \All …) und Trennzeichen für Unterordner.
#[derive(Debug, Clone)]
pub struct FolderEntry {
    pub name: String,
    pub special: String,
    pub delim: String,
}

/// Alle auswählbaren Ordner, Posteingang zuerst.
pub fn folders_with_special(s: &mut Session) -> Result<Vec<FolderEntry>, String> {
    let names = s.list(None, Some("*")).map_err(err)?;
    let mut out: Vec<FolderEntry> = names
        .iter()
        .filter(|n| {
            !n.attributes().iter().any(|a| match a {
                imap::types::NameAttribute::NoSelect => true,
                imap::types::NameAttribute::Custom(c) => c.eq_ignore_ascii_case("\\NonExistent"),
                _ => false,
            })
        })
        .map(|n| {
            let special = n
                .attributes()
                .iter()
                .find_map(|a| match a {
                    imap::types::NameAttribute::Custom(c)
                        if ["\\All", "\\Archive", "\\Drafts", "\\Flagged", "\\Junk", "\\Sent", "\\Trash"]
                            .iter()
                            .any(|x| c.eq_ignore_ascii_case(x)) =>
                    {
                        Some(c.to_string())
                    }
                    _ => None,
                })
                .unwrap_or_default();
            FolderEntry { name: n.name().to_string(), special, delim: n.delimiter().unwrap_or("/").to_string() }
        })
        .collect();
    out.sort_by_key(|f| (f.name.to_uppercase() != "INBOX", f.name.to_lowercase()));
    Ok(out)
}

pub fn list_folders(acc: &Account) -> Result<Vec<String>, String> {
    let mut s = session(acc, None)?;
    let r = folders_with_special(&mut s);
    let _ = s.logout();
    Ok(r?.into_iter().map(|f| f.name).collect())
}

fn addr_list(a: Option<&Address>) -> Vec<String> {
    a.map(|a| {
        a.iter()
            .filter_map(|x| {
                x.address().map(|m| match x.name() {
                    Some(n) => format!("{n} <{m}>"),
                    None => m.to_string(),
                })
            })
            .collect()
    })
    .unwrap_or_default()
}

fn first_address(a: Option<&Address>) -> String {
    a.and_then(|a| a.first()).and_then(|x| x.address()).unwrap_or_default().to_string()
}

fn first_name(a: Option<&Address>) -> String {
    a.and_then(|a| a.first()).and_then(|x| x.name()).unwrap_or_default().to_string()
}

/// Wertet eine Antwort auf `(UID FLAGS RFC822.SIZE BODY.PEEK[HEADER])` aus.
pub fn header_from_fetch(f: &imap::types::Fetch) -> Option<HeaderData> {
    let uid = f.uid?;
    let seen = f.flags().iter().any(|fl| matches!(fl, imap::types::Flag::Seen));
    let header = f.header().unwrap_or_default();
    let mut h = HeaderData { uid, seen, size: f.size.unwrap_or(0), ..Default::default() };
    match MessageParser::default().parse_headers(header) {
        Some(m) => {
            h.subject = m.subject().unwrap_or("(kein Betreff)").to_string();
            h.from_name = first_name(m.from());
            h.from_addr = first_address(m.from());
            h.to = addr_list(m.to());
            h.cc = addr_list(m.cc());
            h.date = m.date().map(|d| d.to_timestamp()).unwrap_or(0);
            h.message_id = m.message_id().unwrap_or_default().to_string();
            h.has_attachments = m
                .content_type()
                .is_some_and(|ct| ct.ctype().eq_ignore_ascii_case("multipart") && ct.subtype().is_some_and(|s| s.eq_ignore_ascii_case("mixed")));
        }
        None => h.subject = "(unlesbar)".into(),
    }
    Some(h)
}

/// Entfernt eingebettete Bilder (data:-URIs) aus dem HTML, bevor es gespeichert wird.
pub fn strip_embedded_images(html: &str) -> String {
    use std::sync::OnceLock;
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    let re = RE.get_or_init(|| regex::Regex::new(r"(?i)data:image/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]*").unwrap());
    re.replace_all(html, "").into_owned()
}

/// Hat die Nachricht einen echten HTML-Teil? (mail-parser erzeugt sonst HTML aus dem Text.)
fn real_html(m: &mail_parser::Message) -> Option<String> {
    let has = m.html_body.iter().any(|id| m.part(*id).is_some_and(|p| matches!(p.body, PartType::Html(_))));
    if has { m.body_html(0).map(|h| h.into_owned()) } else { None }
}

/// Wandelt HTML in lesbaren, durchsuchbaren Text (Blöcke werden zu Zeilen, Entities aufgelöst).
pub fn html_to_text(html: &str) -> String {
    use std::sync::OnceLock;
    static HIDDEN: OnceLock<regex::Regex> = OnceLock::new();
    static BLOCK: OnceLock<regex::Regex> = OnceLock::new();
    static TAG: OnceLock<regex::Regex> = OnceLock::new();
    static ENT: OnceLock<regex::Regex> = OnceLock::new();
    let hidden = HIDDEN.get_or_init(|| regex::Regex::new(r"(?is)<(style|script|head|title)\b.*?</\s*(style|script|head|title)\s*>|<!--.*?-->").unwrap());
    let block = BLOCK.get_or_init(|| {
        regex::Regex::new(r"(?i)<\s*(br|/?p|/?div|/?h[1-6]|/?li|/?ul|/?ol|/?tr|/?table|/?blockquote|/?section|/?article|/?header|/?footer|hr)\b[^>]*>").unwrap()
    });
    let tag = TAG.get_or_init(|| regex::Regex::new(r"(?s)<[^>]*>").unwrap());
    let ent = ENT.get_or_init(|| regex::Regex::new(r"&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);").unwrap());
    let s = hidden.replace_all(html, " ");
    let s = block.replace_all(&s, "\n");
    let s = tag.replace_all(&s, " ");
    let s = ent.replace_all(&s, |c: &regex::Captures| {
        let e = &c[1];
        let ch = if let Some(h) = e.strip_prefix("#x").or_else(|| e.strip_prefix("#X")) {
            u32::from_str_radix(h, 16).ok().and_then(char::from_u32)
        } else if let Some(d) = e.strip_prefix('#') {
            d.parse().ok().and_then(char::from_u32)
        } else {
            match e.to_ascii_lowercase().as_str() {
                "nbsp" => Some(' '), "amp" => Some('&'), "lt" => Some('<'), "gt" => Some('>'), "quot" => Some('"'),
                "apos" => Some('\''), "auml" => Some(if e.starts_with('A') { 'Ä' } else { 'ä' }),
                "ouml" => Some(if e.starts_with('O') { 'Ö' } else { 'ö' }), "uuml" => Some(if e.starts_with('U') { 'Ü' } else { 'ü' }),
                "szlig" => Some('ß'), "euro" => Some('€'), "copy" => Some('©'), "reg" => Some('®'), "hellip" => Some('…'),
                "ndash" => Some('–'), "mdash" => Some('—'), "laquo" => Some('«'), "raquo" => Some('»'), "bdquo" => Some('„'),
                "ldquo" => Some('“'), "rdquo" => Some('”'), "zwnj" | "zwj" | "shy" => Some('\u{200B}'),
                _ => None,
            }
        };
        ch.map(|c| c.to_string()).unwrap_or_else(|| c[0].to_string())
    });
    // Leerraum zusammenfassen: pro Zeile einfache Leerzeichen, höchstens eine Leerzeile
    let mut out = String::new();
    let mut blank = 0;
    for line in s.replace('\u{200B}', "").lines() {
        let l = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if l.is_empty() {
            blank += 1;
            if blank == 1 && !out.is_empty() {
                out.push('\n');
            }
        } else {
            blank = 0;
            out.push_str(&l);
            out.push('\n');
        }
    }
    out.trim().to_string()
}

/// Namen der echten Anhänge (eingebettete Bilder mit Content-ID zählen nicht dazu).
fn attachment_names(m: &mail_parser::Message) -> Vec<String> {
    m.attachments()
        .filter(|a| {
            let explicit = a.content_disposition().is_some_and(|d| d.is_attachment());
            explicit || a.content_id().is_none()
        })
        .map(|a| a.attachment_name().unwrap_or("Anhang").to_string())
        .collect()
}

/// Zerlegt eine Rohnachricht in Kopfdaten und Inhalt (HTML ohne eingebettete Bilder).
pub fn parse_raw(raw: &[u8], uid: u32) -> Option<(HeaderData, BodyData)> {
    let m = MessageParser::default().parse(raw)?;
    let attachments = attachment_names(&m);
    let header = HeaderData {
        uid,
        message_id: m.message_id().unwrap_or_default().to_string(),
        subject: m.subject().unwrap_or("(kein Betreff)").to_string(),
        from_name: first_name(m.from()),
        from_addr: first_address(m.from()),
        to: addr_list(m.to()),
        cc: addr_list(m.cc()),
        date: m.date().map(|d| d.to_timestamp()).unwrap_or(0),
        seen: false,
        size: raw.len() as u32,
        has_attachments: !attachments.is_empty(),
    };
    let html = real_html(&m);
    let has_text_part = m.text_body.iter().any(|id| m.part(*id).is_some_and(|p| matches!(p.body, PartType::Text(_))));
    let text = match (&html, has_text_part) {
        (Some(h), false) => html_to_text(h),
        _ => m.body_text(0).map(|t| t.into_owned()).unwrap_or_default(),
    };
    let body = BodyData { text, html: html.map(|h| strip_embedded_images(&h)), attachments };
    Some((header, body))
}

/// Holt eine Nachricht vom Server, ohne sie als gelesen zu markieren.
pub fn fetch_raw(acc: &Account, folder: &str, uid: u32) -> Result<Vec<u8>, String> {
    let mut s = session(acc, None)?;
    let r = (|| {
        s.examine(folder).map_err(err)?;
        let fetches = s.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").map_err(err)?;
        let raw = fetches.iter().next().and_then(|f| f.body()).ok_or("Nachricht nicht gefunden (evtl. auf dem Server gelöscht)")?.to_vec();
        Ok(raw)
    })();
    let _ = s.logout();
    r
}

/// Setzt oder entfernt das Gelesen-Flag auf dem Server.
pub fn set_seen(acc: &Account, folder: &str, uid: u32, seen: bool) -> Result<(), String> {
    let mut s = session(acc, None)?;
    let r = (|| {
        s.select(folder).map_err(err)?;
        let cmd = if seen { "+FLAGS.SILENT (\\Seen)" } else { "-FLAGS.SILENT (\\Seen)" };
        s.uid_store(uid.to_string(), cmd).map_err(err)?;
        Ok(())
    })();
    let _ = s.logout();
    r
}

/// Lädt das HTML einer Nachricht mit Bildern: eingebettete Bilder (cid:) werden als data:-URIs eingesetzt.
/// Das Ergebnis wird nur angezeigt, nie gespeichert.
pub fn html_with_images(acc: &Account, folder: &str, uid: u32) -> Result<Option<String>, String> {
    let raw = fetch_raw(acc, folder, uid)?;
    inline_cid_images(&raw)
}

/// Setzt eingebettete Bilder (cid:) als data:-URIs ins HTML ein.
pub fn inline_cid_images(raw: &[u8]) -> Result<Option<String>, String> {
    use base64::Engine;
    let m = MessageParser::default().parse(raw).ok_or("Nachricht konnte nicht gelesen werden")?;
    let Some(mut html) = real_html(&m) else { return Ok(None) };
    for p in m.parts.iter() {
        let Some(cid) = p.content_id() else { continue };
        let cid = cid.trim_matches(|c| c == '<' || c == '>');
        if cid.is_empty() {
            continue;
        }
        let mime = p
            .content_type()
            .map(|ct| format!("{}/{}", ct.ctype(), ct.subtype().unwrap_or("octet-stream")))
            .unwrap_or_else(|| "application/octet-stream".into());
        let data = base64::engine::general_purpose::STANDARD.encode(p.contents());
        let uri = format!("data:{mime};base64,{data}");
        for pat in [format!("cid:{cid}"), format!("CID:{cid}"), format!("Cid:{cid}")] {
            html = html.replace(&pat, &uri);
        }
    }
    Ok(Some(html))
}

/// Ergebnis eines Löschvorgangs: "moved" (in den Papierkorb) oder "deleted" (endgültig).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteResult {
    pub action: String,
    pub trash: Option<String>,
}

const TRASH_NAMES: &[&str] = &[
    "Trash", "Papierkorb", "Gelöschte Elemente", "Deleted Items", "Deleted Messages",
    "[Gmail]/Papierkorb", "[Gmail]/Trash", "[Google Mail]/Papierkorb", "[Google Mail]/Trash", "INBOX.Trash",
];

/// Sucht den Papierkorb: zuerst per SPECIAL-USE-Attribut \Trash, sonst über gängige Namen.
fn find_trash(s: &mut Session) -> Result<Option<String>, String> {
    let names = s.list(None, Some("*")).map_err(err)?;
    let by_attr = names.iter().find(|n| {
        n.attributes().iter().any(|a| matches!(a, imap::types::NameAttribute::Custom(c) if c.eq_ignore_ascii_case("\\Trash")))
    });
    if let Some(n) = by_attr {
        return Ok(Some(n.name().to_string()));
    }
    for cand in TRASH_NAMES {
        if let Some(n) = names.iter().find(|n| n.name().eq_ignore_ascii_case(cand)) {
            return Ok(Some(n.name().to_string()));
        }
    }
    Ok(None)
}

/// Gibt den Papierkorb des Kontos zurück (None = keiner vorhanden).
pub fn trash_folder(acc: &Account) -> Result<Option<String>, String> {
    let mut s = session(acc, None)?;
    let t = find_trash(&mut s);
    let _ = s.logout();
    t
}

/// Löscht eine Nachricht: Verschieben in den Papierkorb oder – wenn sie schon dort liegt,
/// es keinen Papierkorb gibt oder `permanent` gesetzt ist – endgültig löschen.
pub fn delete_message(acc: &Account, folder: &str, uid: u32, permanent: bool) -> Result<DeleteResult, String> {
    let mut s = session(acc, None)?;
    let result = (|| {
        let trash = find_trash(&mut s)?;
        let caps = s.capabilities().map_err(err)?;
        let has_move = caps.has_str("MOVE");
        let has_uidplus = caps.has_str("UIDPLUS");
        drop(caps);
        s.select(folder).map_err(err)?;
        let uid_s = uid.to_string();
        let in_trash = trash.as_deref().is_some_and(|t| t == folder);
        match trash {
            Some(t) if !permanent && !in_trash => {
                if has_move {
                    s.uid_mv(&uid_s, &t).map_err(|e| format!("Verschieben in den Papierkorb fehlgeschlagen: {e}"))?;
                } else {
                    s.uid_copy(&uid_s, &t).map_err(|e| format!("Kopieren in den Papierkorb fehlgeschlagen: {e}"))?;
                    s.uid_store(&uid_s, "+FLAGS.SILENT (\\Deleted)").map_err(err)?;
                    expunge(&mut s, &uid_s, has_uidplus)?;
                }
                Ok(DeleteResult { action: "moved".into(), trash: Some(t) })
            }
            t => {
                s.uid_store(&uid_s, "+FLAGS.SILENT (\\Deleted)").map_err(|e| format!("Löschen fehlgeschlagen: {e}"))?;
                expunge(&mut s, &uid_s, has_uidplus)?;
                Ok(DeleteResult { action: "deleted".into(), trash: t })
            }
        }
    })();
    let _ = s.logout();
    result
}

/// Verschiebt eine Nachricht in einen anderen Ordner desselben Kontos (IMAP MOVE, sonst COPY + Löschen).
pub fn move_message(acc: &Account, folder: &str, uid: u32, target: &str) -> Result<(), String> {
    if folder == target {
        return Ok(());
    }
    let mut s = session(acc, None)?;
    let result = move_in_session(&mut s, folder, uid, target);
    let _ = s.logout();
    result
}

pub fn move_in_session(s: &mut Session, folder: &str, uid: u32, target: &str) -> Result<(), String> {
    let caps = s.capabilities().map_err(err)?;
    let has_move = caps.has_str("MOVE");
    let has_uidplus = caps.has_str("UIDPLUS");
    drop(caps);
    s.select(folder).map_err(err)?;
    let uid_s = uid.to_string();
    if has_move {
        s.uid_mv(&uid_s, target).map_err(|e| format!("Verschieben fehlgeschlagen: {e}"))?;
    } else {
        s.uid_copy(&uid_s, target).map_err(|e| format!("Kopieren in „{target}“ fehlgeschlagen: {e}"))?;
        s.uid_store(&uid_s, "+FLAGS.SILENT (\\Deleted)").map_err(err)?;
        expunge(s, &uid_s, has_uidplus)?;
    }
    Ok(())
}

/// Mit UIDPLUS nur die eine Nachricht entfernen, sonst klassisches EXPUNGE.
fn expunge(s: &mut Session, uid_s: &str, has_uidplus: bool) -> Result<(), String> {
    if has_uidplus {
        s.uid_expunge(uid_s).map_err(err)?;
    } else {
        s.expunge().map_err(err)?;
    }
    Ok(())
}

// ---------- SMTP ----------
fn smtp_transport(acc: &Account, password: &str) -> Result<SmtpTransport, String> {
    let creds = Credentials::new(acc.username.clone(), password.to_string());
    let builder = if acc.smtp_security == "starttls" {
        SmtpTransport::starttls_relay(&acc.smtp_host).map_err(err)?
    } else {
        SmtpTransport::relay(&acc.smtp_host).map_err(err)?
    };
    Ok(builder.port(acc.smtp_port).credentials(creds).build())
}

pub fn send_mail(acc: &Account, mail: &Outgoing) -> Result<(), String> {
    let from: Mailbox = format!("{} <{}>", acc.name, acc.email).parse().map_err(err)?;
    let mut b = Message::builder().from(from).subject(mail.subject.clone());
    for t in mail.to.iter().filter(|s| !s.trim().is_empty()) {
        b = b.to(t.trim().parse().map_err(|e| format!("Ungültige Adresse '{t}': {e}"))?);
    }
    for t in mail.cc.iter().filter(|s| !s.trim().is_empty()) {
        b = b.cc(t.trim().parse().map_err(|e| format!("Ungültige Adresse '{t}': {e}"))?);
    }
    for t in mail.bcc.iter().filter(|s| !s.trim().is_empty()) {
        b = b.bcc(t.trim().parse().map_err(|e| format!("Ungültige Adresse '{t}': {e}"))?);
    }
    if let Some(r) = mail.in_reply_to.as_ref().filter(|r| !r.is_empty()) {
        let id = format!("<{}>", r.trim_matches(|c| c == '<' || c == '>'));
        b = b.in_reply_to(id.clone()).references(id);
    }
    let msg = b.header(ContentType::TEXT_PLAIN).body(mail.body.clone()).map_err(err)?;
    let pw = get_password(&acc.id)?;
    smtp_transport(acc, &pw)?.send(&msg).map_err(|e| format!("Senden fehlgeschlagen: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_text_conversion() {
        let t = html_to_text("<html><head><style>p{color:red}</style><title>X</title></head><body><h1>Wintersale</h1><p>Zipfel&uuml;tze &amp; Co&nbsp;&#8364;5</p><!-- x --><ul><li>a</li><li>b</li></ul>Ende<br>neu</body></html>");
        assert_eq!(t, "Wintersale\n\nZipfelütze & Co €5\n\na\n\nb\n\nEnde\nneu");
    }

    #[test]
    fn strips_embedded_image_data() {
        let h = strip_embedded_images("<img src=\"data:image/png;base64,iVBORw0K GgoA==\"><img src='x.png'>");
        assert_eq!(h, "<img src=\"\"><img src='x.png'>");
    }
}
