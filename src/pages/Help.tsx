export default function HelpPage() {
  return (
    <div className="article">
      <h1>Hilfe</h1>

      <h2>Erste Schritte</h2>
      <ol>
        <li>Klicke links auf <b>＋ Konto hinzufügen</b>.</li>
        <li>Gib deine E-Mail-Adresse ein – SlaxxMAIL erkennt bekannte Anbieter automatisch und trägt die Server ein.</li>
        <li>Gib ein <b>App-Passwort</b> ein (siehe unten) und klicke auf <b>Prüfen &amp; speichern</b>.</li>
        <li>Dein Passwort wird sicher im Schlüsselbund deines Systems gespeichert (macOS-Schlüsselbund, Windows-Anmeldeinformationsverwaltung, Linux Secret Service).</li>
      </ol>

      <h2>Was ist ein App-Passwort?</h2>
      <p>Viele Anbieter (Gmail, Yahoo, iCloud, Outlook, Fastmail) erlauben Mailprogrammen keinen Zugriff mit dem normalen Passwort.
        Stattdessen erzeugst du in den Sicherheitseinstellungen deines Kontos ein separates App-Passwort. Meist muss dafür die
        Zwei-Faktor-Anmeldung aktiv sein. Bei GMX, WEB.DE und T-Online musst du den IMAP-Zugriff im Webmailer zuerst freischalten.</p>
      <p>Die Anmeldung über OAuth2 („Mit Google/Microsoft anmelden“) ist für eine spätere Version geplant.</p>

      <h2>Ansichten</h2>
      <ul>
        <li><b>Gemeinsam</b>: Alle Posteingänge in einer Liste, nach Datum sortiert. Ein farbiger Balken zeigt das Konto.</li>
        <li><b>Pro Konto</b>: Jedes Konto mit seinem eigenen Ordnerbaum (Posteingang, Gesendet, Entwürfe, …).</li>
      </ul>

      <h2>Schreiben, Antworten, Weiterleiten</h2>
      <p>Mit <b>Verfassen</b> schreibst du eine neue Nachricht. Bei einer geöffneten Nachricht stehen <b>Antworten</b>,
        <b> Allen antworten</b> und <b>Weiterleiten</b> zur Verfügung. Mehrere Empfänger trennst du mit Komma oder Semikolon.</p>

      <h2>Nachrichten löschen</h2>
      <p>Markiere eine Nachricht und klicke auf <b>🗑️ Löschen</b> oder drücke die Taste <b>Entf</b> – auf dem Mac <b>⌫</b> (Backspace)
        bzw. <b>Fn + ⌫</b>. Das Tastenkürzel wirkt nicht, solange du in einem Eingabefeld oder im Verfassen-Fenster schreibst.</p>
      <ul>
        <li>Die Nachricht wird in den <b>Papierkorb</b> ihres Kontos verschoben – auch im gemeinsamen Posteingang.</li>
        <li>Liegt sie bereits im Papierkorb oder hat das Konto keinen Papierkorb, wird sie nach einer Sicherheitsabfrage <b>endgültig gelöscht</b>.</li>
        <li>Danach wird automatisch die nächste Nachricht angezeigt.</li>
      </ul>

      <h2>Rechtschreibprüfung</h2>
      <p>Deutsch und Englisch sind mitgeliefert. Unter dem Textfeld werden unbekannte Wörter mit Vorschlägen angezeigt – ein Klick auf
        einen Vorschlag ersetzt das Wort. Weitere Sprachen lädst du unter <b>Einstellungen → Rechtschreibprüfung</b> per URL oder Datei nach.</p>

      <h2>Sicherung &amp; Wiederherstellung</h2>
      <p>Unter <b>Einstellungen → Sicherung</b> exportierst du Konten, Einstellungen und Wörterbücher in eine Datei. Passwörter werden nur auf Wunsch
        und dann mit deiner Passphrase verschlüsselt (AES-256-GCM, PBKDF2) gesichert. Ohne Passphrase lassen sie sich nicht wiederherstellen.</p>

      <h2>Probleme lösen</h2>
      <ul>
        <li><b>„Anmeldung fehlgeschlagen“</b>: App-Passwort prüfen, IMAP-Zugriff beim Anbieter aktivieren, Benutzername = volle Adresse versuchen.</li>
        <li><b>Zeitüberschreitung</b>: Server/Port/Sicherheit prüfen (meist IMAP 993 SSL/TLS, SMTP 465 SSL/TLS oder 587 STARTTLS). Firewall/VPN prüfen.</li>
        <li><b>Proton Mail</b>: Proton Mail Bridge muss laufen; Zugangsdaten aus der Bridge verwenden.</li>
        <li><b>Linux: Passwort kann nicht gespeichert werden</b>: Ein Secret-Service-Dienst (GNOME Keyring oder KWallet) muss laufen.</li>
      </ul>

      <h2>Tastatur &amp; Darstellung</h2>
      <p><b>Entf</b> bzw. <b>⌫</b> (Mac) löscht die geöffnete Nachricht. Tag-/Nachtmodus schaltest du unten links um. HTML-Mails werden aus Sicherheitsgründen in einem abgeschotteten Bereich ohne Skripte angezeigt.</p>
    </div>
  );
}
