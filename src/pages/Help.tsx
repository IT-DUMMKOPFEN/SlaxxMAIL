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

      <h2>Alle Mails, lokal gespeichert</h2>
      <p>SlaxxMAIL gleicht <b>alle Ordner</b> deiner Konten mit dem Server ab und speichert die Mails in einer
        <b> verschlüsselten Datenbank</b> auf deinem Computer. Die Liste erscheint dadurch sofort, auch ohne Internet, und beim
        Scrollen werden automatisch weitere Mails angezeigt, bis zur allerersten.</p>
      <ul>
        <li><b>Erster Abgleich</b>: Zuerst werden die Kopfzeilen aller Mails geholt (neueste zuerst), danach im Hintergrund die Texte,
          die für die Volltextsuche nötig sind. Bei großen Postfächern kann das eine Weile dauern. Oben in der Liste siehst du den Fortschritt.
          Du kannst die App dabei normal benutzen oder schließen; beim nächsten Start geht es dort weiter.</li>
        <li><b>Danach</b> holt SlaxxMAIL alle 5 Minuten nur noch Neues. Mit <b>⟳</b> gleichst du sofort ab. Auf dem Server gelöschte oder
          verschobene Mails verschwinden auch lokal, der Gelesen-Status wird übernommen.</li>
        <li><b>Verschlüsselung</b>: Die Datenbank ist mit SQLCipher (AES-256) verschlüsselt. Den Schlüssel erzeugt SlaxxMAIL beim ersten
          Start zufällig und legt ihn im Schlüsselbund deines Systems ab. Ohne die App ist die Datei nicht lesbar.</li>
        <li><b>Nicht gespeichert</b> werden Bilder und Anhänge. Von Anhängen merkt sich SlaxxMAIL nur den Namen.
          Sehr große Mails (über 25 MB) werden erst beim Öffnen geladen.</li>
        <li>Unter <b>Einstellungen → Lokaler Speicher</b> siehst du Größe und Stand und kannst den Speicher leeren und neu abgleichen.</li>
      </ul>

      <h2>Suchen</h2>
      <p>Tippe in das Suchfeld über der Liste. Gesucht wird in Absender (Name und Adresse), Empfängern, Betreff und Text,
        ohne Rücksicht auf Groß-/Kleinschreibung und Akzente („muller“ findet „Müller“). Wortanfänge genügen: „rech“ findet „Rechnung“.
        Mehrere Wörter müssen alle vorkommen, „Anführungszeichen“ suchen eine genaue Wortfolge.</p>
      <p>Unter dem Suchfeld wählst du, <b>wo</b> gesucht wird: <b>Dieser Ordner</b> (bzw. alle Posteingänge), <b>Dieses Postfach</b>
        (alle Ordner eines Kontos) oder <b>Alle Postfächer</b>.</p>
      <table className="help-table">
        <tbody>
          <tr><td><code>von:anna</code></td><td>Absender (Name oder Adresse), auch <code>from:</code></td></tr>
          <tr><td><code>an:chef@firma.de</code></td><td>Empfänger (An und CC), auch <code>to:</code></td></tr>
          <tr><td><code>betreff:rechnung</code></td><td>nur im Betreff, auch <code>subject:</code></td></tr>
          <tr><td><code>text:urlaub</code></td><td>nur im Text der Mail</td></tr>
          <tr><td><code>hat:anhang</code></td><td>nur Mails mit Anhang</td></tr>
          <tr><td><code>ist:ungelesen</code></td><td>nur ungelesene Mails</td></tr>
          <tr><td><code>nach:2024-01-01</code> / <code>seit:01.01.2024</code></td><td>ab diesem Tag</td></tr>
          <tr><td><code>vor:2025</code> / <code>bis:31.12.2024</code></td><td>vor bzw. bis einschließlich diesem Tag oder Jahr</td></tr>
        </tbody>
      </table>
      <p className="muted">Beispiel: <code>von:amazon hat:anhang seit:2024-01-01 rechnung</code>. Esc leert das Suchfeld.</p>

      <h2>Bilder in Mails</h2>
      <p>Bilder werden standardmäßig <b>nicht angezeigt</b>, weder aus dem Internet noch in der Mail eingebettete. Das schützt vor
        unsichtbaren Zählpixeln, mit denen Absender sonst sehen, ob und wann du eine Mail geöffnet hast.</p>
      <ul>
        <li><b>Nur für eine Mail</b>: Klicke über der Mail auf <b>„Bilder anzeigen“</b>.</li>
        <li><b>Immer</b>: Unter <b>Einstellungen → Darstellung</b> „Bilder in E-Mails automatisch anzeigen“ einschalten.</li>
        <li>Angezeigte Bilder werden nie in der Datenbank gespeichert. Eingebettete Bilder werden dafür kurz vom Server geladen.</li>
      </ul>

      <h2>Schreiben, Antworten, Weiterleiten</h2>
      <p>Mit <b>Verfassen</b> schreibst du eine neue Nachricht. Bei einer geöffneten Nachricht stehen <b>Antworten</b>,
        <b> Allen antworten</b> und <b>Weiterleiten</b> zur Verfügung. Mehrere Empfänger trennst du mit Komma oder Semikolon.</p>

      <h2>Nachrichten löschen</h2>
      <p>Markiere eine Nachricht und klicke auf <b>🗑️ Löschen</b> oder drücke die Taste <b>Entf</b> – auf dem Mac <b>⌫</b> (Backspace)
        bzw. <b>Fn + ⌫</b>. Das Tastenkürzel wirkt nicht, solange du in einem Eingabefeld schreibst oder ein Fenster bzw. eine Abfrage geöffnet ist.</p>
      <ul>
        <li>Die Nachricht wird in den <b>Papierkorb</b> ihres Kontos verschoben – auch im gemeinsamen Posteingang.</li>
        <li>Liegt sie bereits im Papierkorb oder hat das Konto keinen Papierkorb, wird sie nach einer Sicherheitsabfrage <b>endgültig gelöscht</b> (Enter bestätigt, Esc bricht ab).</li>
        <li>Danach wird automatisch die nächste Nachricht angezeigt.</li>
        <li>Mit <b>✉️ Ungelesen</b> markierst du eine geöffnete Nachricht wieder als ungelesen, auch auf dem Server.</li>
      </ul>

      <h2>Rechtschreibprüfung</h2>
      <p>Deutsch und Englisch sind mitgeliefert. Unbekannte Wörter werden beim Schreiben direkt im Text <b>rot unterkringelt</b>.
        Das Wort, das du gerade tippst, wird erst markiert, wenn du damit fertig bist. Die Prüfung läuft im Hintergrund,
        das Tippen bleibt dadurch immer flüssig.</p>
      <ul>
        <li><b>Rechtsklick</b> auf ein markiertes Wort zeigt Vorschläge, ein Klick ersetzt das Wort.</li>
        <li><b>„… ins Wörterbuch“</b> nimmt ein Wort (z. B. einen Namen) in dein eigenes Wörterbuch auf. Es wird dann nie mehr markiert.</li>
        <li>Zusammengesetzte Wörter wie „Rechnungsadresse“ werden erkannt.</li>
        <li>Weitere Sprachen lädst du unter <b>Einstellungen → Rechtschreibprüfung</b> per URL oder Datei nach.</li>
      </ul>

      <h2>Sicherung &amp; Wiederherstellung</h2>
      <p>Unter <b>Einstellungen → Sicherung &amp; Wiederherstellung</b> exportierst du Konten, Einstellungen und Wörterbücher in eine
        <code>.slaxxbackup</code>-Datei. Der Speicherort wird über den normalen Datei-Dialog deines Systems gewählt.</p>
      <ul>
        <li><b>Passwörter mitsichern</b>: Nach dem Klick auf „Sicherung erstellen …“ öffnet sich ein Fenster für die Passphrase
          (mindestens 8 Zeichen, zur Kontrolle zweimal eingeben). Mit 👁️ kannst du die Eingabe anzeigen oder verbergen.
          Die Passwörter werden mit AES-256-GCM (Schlüssel per PBKDF2) verschlüsselt.</li>
        <li><b>Wiederherstellen</b>: Datei auswählen, die Sicherheitsabfrage bestätigen – sie zeigt, was überschrieben wird
          (App-Einstellungen, Konten mit gleicher Kennung, Wörterbücher mit gleichem Sprachcode). Andere Konten bleiben erhalten.</li>
        <li>Enthält die Sicherung Passwörter, wirst du nach der Passphrase gefragt. Bei einer falschen Eingabe erscheint ein Hinweis
          und du kannst es sofort erneut versuchen. Hast du die Passphrase vergessen, wähle <b>„Ohne Passwörter wiederherstellen“</b>
          und gib die Passwörter danach unter „Konten → Bearbeiten“ neu ein.</li>
        <li>In allen Abfragen bestätigt <b>Enter</b>, <b>Esc</b> bricht ab.</li>
      </ul>

      <h2>Probleme lösen</h2>
      <ul>
        <li><b>„Anmeldung fehlgeschlagen“</b>: App-Passwort prüfen, IMAP-Zugriff beim Anbieter aktivieren, Benutzername = volle Adresse versuchen.</li>
        <li><b>Zeitüberschreitung</b>: Server/Port/Sicherheit prüfen (meist IMAP 993 SSL/TLS, SMTP 465 SSL/TLS oder 587 STARTTLS). Firewall/VPN prüfen.</li>
        <li><b>Proton Mail</b>: Proton Mail Bridge muss laufen; Zugangsdaten aus der Bridge verwenden.</li>
        <li><b>Linux: Passwort kann nicht gespeichert werden</b>: Ein Secret-Service-Dienst (GNOME Keyring oder KWallet) muss laufen.
          Ohne ihn kann auch die lokale Datenbank nicht geöffnet werden.</li>
        <li><b>Abgleich hängt bei Gmail</b>: Google begrenzt die Datenmenge pro Tag. Bei sehr großen Postfächern setzt SlaxxMAIL den
          Abgleich einfach später fort.</li>
        <li><b>Schlüsselbund zurückgesetzt</b>: Lässt sich die Datenbank nicht mehr entschlüsseln, legt SlaxxMAIL die alte Datei beiseite
          und gleicht alle Mails neu ab. Auf dem Server geht nichts verloren.</li>
      </ul>

      <h2>Tastatur &amp; Darstellung</h2>
      <ul>
        <li><b>↑ / ↓</b> (Pfeiltasten) öffnet die vorherige bzw. nächste Nachricht der Liste. Am Ende werden automatisch weitere geladen.</li>
        <li><b>Entf</b> bzw. <b>⌫</b> (Mac) löscht die geöffnete Nachricht, danach wird die nächste angezeigt. Zusammen mit den Pfeiltasten
          räumst du so schnell auf: Mails, die du behalten willst, überspringst du einfach mit ↓.</li>
        <li>Als gelesen gilt eine Nachricht erst, wenn sie einen Moment offen bleibt. Beim schnellen Durchblättern bleiben Mails ungelesen.</li>
        <li>Die Tasten funktionieren auch, wenn du vorher in den Mailtext geklickt hast, aber nicht in Eingabefeldern.</li>
        <li><b>Esc</b> leert das Suchfeld. Tag-/Nachtmodus schaltest du unten links um.</li>
      </ul>
      <p>HTML-Mails werden aus Sicherheitsgründen in einem abgeschotteten Bereich ohne Skripte und ohne Nachladen aus dem Internet angezeigt.</p>

      <h2>Ordner und Unterordner</h2>
      <p>Alle Ordner deiner Postfächer, auch Unterordner, werden angezeigt und abgeglichen. Unterordner stehen eingerückt (↳) unter ihrem
        Elternordner.</p>
      <ul>
        <li><b>Ansicht „Pro Konto“</b>: Alle Ordner stehen direkt in der Seitenleiste.</li>
        <li><b>Ansicht „Gemeinsam“</b>: Mit dem kleinen Pfeil <b>▸</b> vor einem Konto klappst du seine Ordner auf und zu.</li>
      </ul>

      <h2>Mails verschieben</h2>
      <ul>
        <li><b>Drag &amp; Drop</b>: Ziehe eine Mail aus der Liste auf einen Ordner in der Seitenleiste. Mögliche Ziele werden beim Darüberziehen
          markiert. Auf den Kontonamen gezogen, landet sie im Posteingang.</li>
        <li><b>Auswahlliste</b>: Über jeder geöffneten Mail gibt es <b>📁 Verschieben …</b>. Dort wählst du den Zielordner, danach wird
          die nächste Mail angezeigt.</li>
        <li>Verschoben wird auf dem Server (IMAP). Andere Mailprogramme sehen die Änderung also auch.</li>
        <li>Verschieben geht nur innerhalb desselben Kontos.</li>
      </ul>

      <h2>Links in Mails</h2>
      <p>Ein Klick auf einen Link öffnet ihn nicht sofort. SlaxxMAIL zeigt zuerst, <b>wohin er wirklich führt</b>, und fragt, ob er im
        Browser geöffnet werden soll. Du kannst die Adresse auch nur kopieren.</p>
      <ul>
        <li><b>⚠️ Warnung</b>, wenn der sichtbare Linktext eine andere Adresse zeigt als das echte Ziel. Das ist ein typisches Zeichen
          für Betrugsmails (Phishing), etwa „paypal.de“ als Text, aber ein ganz anderes Ziel. Dann steht der Fokus auf „Abbrechen“.</li>
        <li>Hinweise auch bei unverschlüsselten Adressen (http) und bei Adressen mit internationalen Sonderzeichen, die bekannte Namen nachahmen können.</li>
        <li><b>E-Mail-Adressen</b> (mailto:) öffnen direkt ein neues Mail-Fenster.</li>
        <li>In reinen Textmails werden Internet-Adressen automatisch anklickbar.</li>
        <li>Andere Link-Arten (z. B. Dateien oder Skripte) werden aus Sicherheitsgründen nie geöffnet.</li>
      </ul>
    </div>
  );
}
