//! IMAP (Lesen) und SMTP (Senden) für SlaxxMAIL.
use lettre::message::{header::ContentType, Mailbox, Message};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{SmtpTransport, Transport};
use mail_parser::{Address, MessageParser, MimeHeaders};
use serde::{Deserialize, Serialize};
use std::net::TcpStream;

const KEYRING_SERVICE: &str = "SlaxxMAIL";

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
pub struct MessageSummary {
    pub account_id: String,
    pub folder: String,
    pub uid: u32,
    pub subject: String,
    pub from: String,
    pub to: String,
    pub date: i64,
    pub seen: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FullMessage {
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

type Session = imap::Session<native_tls::TlsStream<TcpStream>>;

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
fn connect(acc: &Account, password: &str) -> Result<Session, String> {
    let tls = native_tls::TlsConnector::builder().build().map_err(err)?;
    let addr = (acc.imap_host.as_str(), acc.imap_port);
    let client = if acc.imap_security == "starttls" {
        imap::connect_starttls(addr, &acc.imap_host, &tls).map_err(err)?
    } else {
        imap::connect(addr, &acc.imap_host, &tls).map_err(err)?
    };
    client
        .login(&acc.username, password)
        .map_err(|(e, _)| format!("Anmeldung fehlgeschlagen: {e}"))
}

fn session(acc: &Account, password: Option<String>) -> Result<Session, String> {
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

pub fn list_folders(acc: &Account) -> Result<Vec<String>, String> {
    let mut s = session(acc, None)?;
    let names = s.list(None, Some("*")).map_err(err)?;
    let mut out: Vec<String> = names
        .iter()
        .filter(|n| !n.attributes().iter().any(|a| matches!(a, imap::types::NameAttribute::NoSelect)))
        .map(|n| n.name().to_string())
        .collect();
    out.sort_by_key(|n| (n.to_uppercase() != "INBOX", n.to_lowercase()));
    let _ = s.logout();
    Ok(out)
}

fn addr_to_string(a: Option<&Address>) -> String {
    a.and_then(|a| a.first())
        .map(|x| match (x.name(), x.address()) {
            (Some(n), _) => n.to_string(),
            (None, Some(m)) => m.to_string(),
            _ => String::new(),
        })
        .unwrap_or_default()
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

pub fn fetch_messages(acc: &Account, folder: &str, limit: u32) -> Result<Vec<MessageSummary>, String> {
    let mut s = session(acc, None)?;
    let mb = s.select(folder).map_err(err)?;
    let total = mb.exists;
    let mut out = Vec::new();
    if total > 0 {
        let start = total.saturating_sub(limit.max(1) - 1).max(1);
        let fetches = s
            .fetch(format!("{start}:{total}"), "(UID FLAGS BODY.PEEK[HEADER])")
            .map_err(err)?;
        let parser = MessageParser::default();
        for f in fetches.iter() {
            let Some(uid) = f.uid else { continue };
            let seen = f.flags().iter().any(|fl| matches!(fl, imap::types::Flag::Seen));
            let header = f.header().unwrap_or_default();
            let parsed = parser.parse_headers(header);
            let (subject, from, to, date) = match &parsed {
                Some(m) => (
                    m.subject().unwrap_or("(kein Betreff)").to_string(),
                    addr_to_string(m.from()),
                    addr_to_string(m.to()),
                    m.date().map(|d| d.to_timestamp()).unwrap_or(0),
                ),
                None => ("(unlesbar)".into(), String::new(), String::new(), 0),
            };
            out.push(MessageSummary { account_id: acc.id.clone(), folder: folder.to_string(), uid, subject, from, to, date, seen });
        }
    }
    let _ = s.logout();
    out.sort_by(|a, b| b.date.cmp(&a.date));
    Ok(out)
}

pub fn fetch_message(acc: &Account, folder: &str, uid: u32) -> Result<FullMessage, String> {
    let mut s = session(acc, None)?;
    s.select(folder).map_err(err)?;
    let fetches = s.uid_fetch(uid.to_string(), "(UID BODY[])").map_err(err)?;
    let raw = fetches.iter().next().and_then(|f| f.body()).ok_or("Nachricht nicht gefunden")?.to_vec();
    let _ = s.logout();
    let m = MessageParser::default().parse(&raw).ok_or("Nachricht konnte nicht gelesen werden")?;
    let from_address = m
        .from()
        .and_then(|a| a.first())
        .and_then(|x| x.address())
        .unwrap_or_default()
        .to_string();
    Ok(FullMessage {
        uid,
        subject: m.subject().unwrap_or("(kein Betreff)").to_string(),
        from: addr_to_string(m.from()),
        from_address,
        to: addr_list(m.to()),
        cc: addr_list(m.cc()),
        date: m.date().map(|d| d.to_timestamp()).unwrap_or(0),
        message_id: m.message_id().unwrap_or_default().to_string(),
        text: m.body_text(0).map(|t| t.to_string()).unwrap_or_default(),
        html: m.body_html(0).map(|h| h.to_string()),
        attachments: m.attachments().map(|a| a.attachment_name().unwrap_or("Anhang").to_string()).collect(),
    })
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
