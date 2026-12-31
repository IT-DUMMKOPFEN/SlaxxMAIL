//! Integrationstest gegen einen echten IMAP-Server.
//!
//! Läuft nur, wenn SLAXX_TEST_IMAP gesetzt ist, z. B.
//! `SLAXX_TEST_IMAP=localhost:11993:11143:test@localhost:geheim cargo test --lib -- --nocapture`
//! (Host : SSL-Port : STARTTLS-Port : Benutzer : Passwort). Das Postfach wird dabei geleert und neu befüllt.
use super::*;
use crate::db;
use std::sync::Mutex as StdMutex;

fn cfg() -> Option<(String, u16, u16, String, String)> {
    let v = std::env::var("SLAXX_TEST_IMAP").ok()?;
    let p: Vec<&str> = v.splitn(5, ':').collect();
    Some((p[0].into(), p[1].parse().ok()?, p[2].parse().ok()?, p[3].into(), p[4].into()))
}

fn account(host: &str, port: u16, security: &str, user: &str) -> Account {
    Account {
        id: "acc-test".into(),
        name: "Test".into(),
        email: user.into(),
        username: user.into(),
        imap_host: host.into(),
        imap_port: port,
        imap_security: security.into(),
        smtp_host: host.into(),
        smtp_port: 25,
        smtp_security: "starttls".into(),
    }
}

fn plain(i: u32, subject: &str, body: &str) -> String {
    format!(
        "From: Absender {i} <sender{i}@example.org>\r\nTo: Test <test@localhost>\r\nSubject: {subject}\r\n\
         Date: Mon, 1 Jan 2024 10:{:02}:{:02} +0000\r\nMessage-ID: <m{i}@example.org>\r\n\
         Content-Type: text/plain; charset=utf-8\r\n\r\n{body}\r\n",
        (i / 60) % 60,
        i % 60
    )
}

const PNG_B64: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

fn html_with_cid() -> String {
    format!(
        "From: Newsletter <news@shop.example>\r\nTo: test@localhost\r\nSubject: Angebot mit Bildern\r\n\
         Date: Tue, 2 Jan 2024 09:00:00 +0000\r\nMessage-ID: <html1@shop.example>\r\nMIME-Version: 1.0\r\n\
         Content-Type: multipart/mixed; boundary=\"MIX\"\r\n\r\n\
         --MIX\r\nContent-Type: multipart/related; boundary=\"REL\"\r\n\r\n\
         --REL\r\nContent-Type: text/html; charset=utf-8\r\n\r\n\
         <html><body><h1>Wintersale</h1><img src=\"cid:logo123\"><img src=\"https://tracker.example/p.gif\">\
         <img src=\"data:image/png;base64,{PNG_B64}\"><p>Zipfelmütze reduziert</p></body></html>\r\n\
         --REL\r\nContent-Type: image/png\r\nContent-ID: <logo123>\r\nContent-Transfer-Encoding: base64\r\n\r\n{PNG_B64}\r\n--REL--\r\n\
         --MIX\r\nContent-Type: application/pdf; name=\"katalog.pdf\"\r\nContent-Disposition: attachment; filename=\"katalog.pdf\"\r\n\
         Content-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQK\r\n--MIX--\r\n"
    )
}

#[test]
fn sync_against_real_imap_server() {
    let Some((host, ssl_port, starttls_port, user, pw)) = cfg() else {
        eprintln!("SLAXX_TEST_IMAP nicht gesetzt – Test übersprungen");
        return;
    };
    let acc = account(&host, ssl_port, "ssl", &user);

    // --- Postfach vorbereiten ---
    let mut s = mail::session(&acc, Some(pw.clone())).expect("Anmeldung per SSL");
    s.create("INBOX/Rechnungen").ok();
    for f in ["INBOX", "Sent", "Alle Nachrichten", "Trash", "INBOX/Rechnungen"] {
        s.select(f).unwrap();
        s.store("1:*", "+FLAGS.SILENT (\\Deleted)").ok();
        s.expunge().unwrap();
    }
    for i in 1..=650u32 {
        let body = if i == 7 { "Wir treffen uns im Biergarten am Rhein".to_string() } else { format!("Inhalt Nummer {i}") };
        let flags: &[imap::types::Flag] = if i % 2 == 0 { &[imap::types::Flag::Seen] } else { &[] };
        s.append_with_flags("INBOX", plain(i, &format!("Testmail {i}"), &body), flags).unwrap();
    }
    s.append("INBOX", html_with_cid()).unwrap();
    s.append("Sent", plain(9001, "Gesendete Rechnung", "Rechnungstext")).unwrap();
    // Duplikat (gleiche Message-ID wie Mail 7) im Ordner \All
    s.append("Alle Nachrichten", plain(7, "Testmail 7", "Wir treffen uns im Biergarten am Rhein")).unwrap();
    s.logout().ok();

    // --- Verschlüsselte DB ---
    let dir = std::env::temp_dir().join(format!("slaxx-sync-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("mail.slaxxdb");
    let dbs = DbState { conn: StdMutex::new(db::open(&path, &"11".repeat(32))), path: path.clone() };
    let state = SyncState::default();
    let events: StdMutex<Vec<(String, serde_json::Value)>> = StdMutex::new(Vec::new());
    let emit = |n: &str, v: serde_json::Value| events.lock().unwrap().push((n.into(), v));

    let t = std::time::Instant::now();
    assert!(run_with(&dbs, &state, &acc, Some(pw.clone()), &emit).expect("erster Abgleich"));
    eprintln!("Erster Abgleich: {:?}, {} Ereignisse", t.elapsed(), events.lock().unwrap().len());

    let mut base = 0u32; // UID von „Testmail 1“ (UIDs laufen bei wiederholten Tests weiter)
    dbs.with(|c| {
        let inbox = db::list_messages(c, Some("acc-test"), "INBOX", 0, 100)?;
        assert_eq!(inbox.total, Some(651), "alle Mails im Posteingang");
        assert!(inbox.has_more);
        assert_eq!(inbox.messages[0].subject, "Angebot mit Bildern", "neueste zuerst");
        let page7 = db::list_messages(c, Some("acc-test"), "INBOX", 600, 100)?;
        assert_eq!(page7.messages.len(), 51);
        assert!(!page7.has_more);
        let oldest = page7.messages.last().unwrap();
        assert_eq!(oldest.subject, "Testmail 1");
        base = oldest.uid;

        let folders = db::folders(c, "acc-test")?;
        assert_eq!(folders.len(), 5);
        let sub = folders.iter().find(|f| f.name == "INBOX/Rechnungen").expect("Unterordner");
        assert_eq!(sub.delim, "/");
        assert_eq!(folders[0].name, "INBOX");
        assert_eq!(folders[0].unread, 326, "325 ungerade + HTML-Mail");
        assert!(folders.iter().any(|f| f.special == "\\All"));

        let st = db::stats(c, &path)?;
        assert_eq!(st.messages, 653);
        assert_eq!(st.pending, 0, "alle Texte geladen");

        // Volltextsuche im Text, über alle Postfächer, Duplikat nur einmal
        let r = db::search(c, "biergarten", None, None, 0, 10)?;
        assert_eq!(r.messages.len(), 1);
        assert_eq!(r.messages[0].folder, "INBOX");
        assert_eq!(db::search(c, "von:sender123@example.org", None, None, 0, 10)?.messages.len(), 1);
        assert_eq!(db::search(c, "rechnung", Some("acc-test"), Some("Sent"), 0, 10)?.messages.len(), 1);
        assert_eq!(db::search(c, "rechnung", Some("acc-test"), Some("INBOX"), 0, 10)?.messages.len(), 0);
        assert_eq!(db::search(c, "zipfelmutze hat:anhang", None, None, 0, 10)?.messages.len(), 1);

        // HTML-Mail: gespeichert ohne eingebettete Bilddaten, Anhang nur als Name
        let html_uid = inbox.messages[0].uid;
        let m = db::get_message(c, "acc-test", "INBOX", html_uid)?.unwrap();
        assert_eq!(m.body_state, 1);
        let html = m.body.html.clone().unwrap();
        assert!(html.contains("Wintersale"));
        assert!(!html.contains(PNG_B64), "Bilddaten dürfen nicht gespeichert werden");
        assert_eq!(m.body.attachments, vec!["katalog.pdf".to_string()]);
        let full = mail::FullMessage::from_parts("acc-test", "INBOX", &m.header, &m.body);
        assert!(full.has_images);
        let plain_msg = db::get_message(c, "acc-test", "INBOX", base)?.unwrap();
        assert!(plain_msg.body.html.is_none(), "Textmail bekommt kein künstliches HTML");
        Ok(())
    })
    .unwrap();

    // Kein Klartext in der Datenbankdatei
    dbs.with(|c| c.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);").map_err(err)).unwrap();
    let raw = std::fs::read(&path).unwrap();
    assert!(!raw.windows(9).any(|w| w == b"Biergarte"));

    // --- Änderungen auf dem Server: löschen, Flag ändern, neue Mails ---
    let mut s = mail::session(&acc, Some(pw.clone())).unwrap();
    s.select("INBOX").unwrap();
    s.uid_store(format!("{base}:{}", base + 4), "+FLAGS.SILENT (\\Deleted)").unwrap();
    s.expunge().unwrap();
    s.uid_store((base + 6).to_string(), "+FLAGS.SILENT (\\Seen)").unwrap();
    s.uid_store((base + 7).to_string(), "-FLAGS.SILENT (\\Seen)").unwrap();
    for i in 701..=703u32 {
        s.append("INBOX", plain(i, &format!("Neu {i}"), "frisch")).unwrap();
    }
    s.logout().ok();

    assert!(run_with(&dbs, &state, &acc, Some(pw.clone()), &emit).expect("zweiter Abgleich"));
    dbs.with(|c| {
        let inbox = db::list_messages(c, Some("acc-test"), "INBOX", 0, 10)?;
        assert_eq!(inbox.total, Some(651 - 5 + 3));
        assert_eq!(db::search(c, "betreff:neu frisch", Some("acc-test"), Some("INBOX"), 0, 10)?.messages.len(), 3, "neue Mails samt Text");
        assert!(db::get_message(c, "acc-test", "INBOX", base + 2)?.is_none(), "auf dem Server gelöscht");
        assert!(db::get_message(c, "acc-test", "INBOX", base + 6)?.unwrap().header.seen);
        assert!(!db::get_message(c, "acc-test", "INBOX", base + 7)?.unwrap().header.seen);
        assert_eq!(db::stats(c, &path)?.pending, 0);
        Ok(())
    })
    .unwrap();

    // Verschieben in einen Unterordner
    let mut s = mail::session(&acc, Some(pw.clone())).unwrap();
    mail::move_in_session(&mut s, "INBOX", base + 9, "INBOX/Rechnungen").expect("verschieben");
    s.logout().ok();
    assert!(run_with(&dbs, &state, &acc, Some(pw.clone()), &emit).expect("dritter Abgleich"));
    dbs.with(|c| {
        assert!(db::get_message(c, "acc-test", "INBOX", base + 9)?.is_none());
        let sub = db::list_messages(c, Some("acc-test"), "INBOX/Rechnungen", 0, 10)?;
        assert_eq!(sub.total, Some(1));
        assert_eq!(sub.messages[0].subject, "Testmail 10");
        Ok(())
    })
    .unwrap();

    // Eingebettete Bilder werden nur zur Anzeige eingesetzt
    let inline = mail::inline_cid_images(html_with_cid().as_bytes()).unwrap().unwrap();
    assert!(inline.contains("data:image/png;base64,"));
    assert!(!inline.contains("cid:logo123"));

    // STARTTLS-Verbindung
    let acc2 = account(&host, starttls_port, "starttls", &user);
    let mut s2 = mail::session(&acc2, Some(pw.clone())).expect("Anmeldung per STARTTLS");
    s2.logout().ok();

    // Falsches Passwort → verständlicher Fehler, Abgleich-Sperre wird wieder freigegeben
    let e = run_with(&dbs, &state, &acc, Some("falsch".into()), &emit).unwrap_err();
    assert!(e.contains("Anmeldung fehlgeschlagen"), "{e}");
    assert!(state.running().is_empty());

    let ev = events.lock().unwrap();
    assert!(ev.iter().any(|(n, v)| n == "sync-progress" && v["phase"] == "bodies"));
    assert!(ev.iter().any(|(n, v)| n == "sync-progress" && v["phase"] == "done"));
    assert!(ev.iter().any(|(n, v)| n == "sync-progress" && v["phase"] == "error"));
    let _ = std::fs::remove_dir_all(&dir);
}
