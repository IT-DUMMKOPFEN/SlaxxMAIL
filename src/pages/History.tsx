const TIMELINE: [string, string][] = [
  ["1965", "MAILBOX am MIT (CTSS) – Nachrichten zwischen Nutzern desselben Großrechners"],
  ["1971", "Ray Tomlinson verschickt die erste Netzwerk-E-Mail im ARPANET und führt das @ ein"],
  ["1978", "Erste Massen-Werbemail (Spam) von Gary Thuerk (DEC)"],
  ["1982", "SMTP (RFC 821) und Nachrichtenformat RFC 822"],
  ["1984", "POP (RFC 918) · 3. August: erste E-Mail nach Deutschland (Universität Karlsruhe)"],
  ["1986", "Mark Crispin entwickelt IMAP · MX-Einträge im DNS (RFC 974)"],
  ["1991", "Phil Zimmermann veröffentlicht PGP"],
  ["1992", "MIME (RFC 1341): Umlaute, Anhänge, Bilder"],
  ["1996", "Hotmail startet – Webmail für alle"],
  ["1998", "S/MIME wird als RFC standardisiert"],
  ["2004", "Gmail startet mit 1 GB Speicher"],
  ["2007", "iPhone; DKIM wird RFC 4871"],
  ["2013", "Snowden-Enthüllungen · „E-Mail made in Germany“"],
  ["2015", "DMARC (RFC 7489)"],
  ["2021", "IMAP4rev2 (RFC 9051)"],
  ["2024", "Google und Yahoo verlangen SPF, DKIM und DMARC von Massenversendern"],
];

export default function HistoryPage() {
  return (
    <div className="article history">
      <h1>Die Geschichte der E-Mail</h1>
      <p className="lead">Von einer Notiz auf einem Großrechner zum weltweiten Kommunikationsnetz mit hunderten Milliarden Nachrichten am Tag –
        die E-Mail ist älter als das World Wide Web, älter als der PC und überraschend robust. Eine Reise durch sechs Jahrzehnte.</p>

      <div className="timeline">
        {TIMELINE.map(([y, t]) => (
          <div key={y} className="tl-item"><span className="tl-year">{y}</span><span>{t}</span></div>
        ))}
      </div>

      <h2>1965: Briefkästen auf dem Großrechner</h2>
      <p>Die Idee, sich elektronische Nachrichten zu schicken, ist so alt wie die gemeinsame Nutzung von Computern. Am Massachusetts Institute of
        Technology lief Anfang der 1960er-Jahre das <b>Compatible Time-Sharing System (CTSS)</b>, auf dem viele Menschen gleichzeitig an einem
        Rechner arbeiteten. 1965 schrieben Tom Van Vleck und Noel Morris dafür das Programm <b>MAILBOX</b>: Wer einem Kollegen etwas mitteilen
        wollte, hängte eine Nachricht an eine Datei in dessen Verzeichnis an. Ähnliche Systeme entstanden an anderen Universitäten. Diese frühe
        „Post“ hatte jedoch eine Grenze: Sie funktionierte nur zwischen Nutzern <i>desselben</i> Computers.</p>

      <h2>1971: Ray Tomlinson, das ARPANET und das @</h2>
      <p>Das änderte sich mit dem <b>ARPANET</b>, dem vom US-Verteidigungsministerium finanzierten Vorläufer des Internets, das ab 1969
        Rechner an Universitäten und Forschungseinrichtungen verband. Der Ingenieur <b>Ray Tomlinson</b> arbeitete bei der Firma Bolt Beranek
        and Newman (BBN) an dem Betriebssystem TENEX. Ende 1971 kombinierte er das lokale Nachrichtenprogramm <b>SNDMSG</b> mit
        <b> CPYNET</b>, einem Programm zur Dateiübertragung zwischen Rechnern. Das Ergebnis: Eine Nachricht konnte erstmals von einem Computer
        über das Netz in den Briefkasten eines Nutzers auf einem <i>anderen</i> Computer gelangen. Die beiden Rechner standen nebeneinander im selben Raum.</p>
      <p>Um Nutzer und Rechner in der Adresse zu trennen, brauchte Tomlinson ein Zeichen, das in Namen nicht vorkam. Er wählte das
        <b> @</b> auf seiner Tastatur – es bedeutete passenderweise „at“, also „bei“: <code>nutzer@rechner</code>. Den Inhalt der ersten Nachricht
        hat Tomlinson nach eigener Aussage vergessen; vermutlich war es eine Testzeichenfolge wie „QWERTYUIOP“. Er selbst hielt seine Erfindung
        für keine große Sache – doch binnen weniger Jahre machte E-Mail den Großteil des Datenverkehrs im ARPANET aus.</p>
      <p>Es folgten schnell Verbesserungen: Programme zum Lesen, Sortieren und Beantworten von Nachrichten (etwa Larry Roberts' RD, 1972),
        erste Normen für Kopfzeilen wie <code>From:</code>, <code>To:</code> und <code>Subject:</code> (RFC 561 von 1973, später RFC 733 von 1977).
        1976 verschickte sogar Königin Elisabeth II. über das ARPANET eine E-Mail – vom Forschungsinstitut in Malvern aus.</p>

      <h2>1978: Die erste Werbemail</h2>
      <p>Am 3. Mai 1978 schickte Gary Thuerk, Marketingmanager bei Digital Equipment Corporation (DEC), eine Einladung zu einer
        Produktpräsentation an rund 400 ARPANET-Nutzer gleichzeitig. Die Empörung war groß – und dennoch soll die Aktion Verkäufe gebracht haben.
        Der Begriff „Spam“ (nach einem Sketch von Monty Python) setzte sich erst in den 1990ern durch, doch das Grundproblem war geboren.</p>

      <h2>1982–1986: SMTP, POP und IMAP – die Protokolle von heute</h2>
      <p>Mit dem Umstieg des ARPANET auf TCP/IP brauchte auch die E-Mail ein eigenes, sauberes Übertragungsprotokoll. 1982 beschrieb
        Jon Postel im RFC 821 das <b>Simple Mail Transfer Protocol (SMTP)</b>; gleichzeitig legte RFC 822 (David Crocker) das Format einer Nachricht
        mit Kopfzeilen und Textkörper fest. Beide Dokumente wurden mehrfach überarbeitet (heute RFC 5321 und 5322), doch das Prinzip ist bis heute
        unverändert: Mailserver reichen Nachrichten per SMTP von Station zu Station weiter. Mit dem Domain Name System und den <b>MX-Einträgen</b>
        (RFC 974, 1986) konnte jede Domain festlegen, welcher Server ihre Post annimmt.</p>
      <p>Zum <i>Abholen</i> der Post entstand 1984 das <b>Post Office Protocol (POP)</b>: Das Mailprogramm lädt die Nachrichten vom Server herunter
        und löscht sie dort meist. 1986 entwickelte Mark Crispin an der Stanford University das <b>Internet Message Access Protocol (IMAP)</b>,
        bei dem die Nachrichten mit ihren Ordnern auf dem Server bleiben und mehrere Geräte denselben Stand sehen. Was damals wie ein Luxus wirkte,
        ist im Zeitalter von Laptop, Tablet und Smartphone der Standard – auch SlaxxMAIL nutzt IMAP zum Lesen und SMTP zum Senden.</p>
      <p>Am <b>3. August 1984</b> kam die erste Internet-E-Mail in Deutschland an: Michael Rotert von der Universität Karlsruhe empfing eine
        Willkommensnachricht von Laura Breeden aus dem amerikanischen Forschungsnetz CSNET.</p>

      <h2>1992: MIME – Umlaute, Bilder und Anhänge</h2>
      <p>Die ursprüngliche E-Mail kannte nur einfachen 7-Bit-ASCII-Text. Umlaute wie „ä“ oder „ß“, Bilder oder gar Programme ließen sich nicht
        sauber verschicken. 1992 lösten Nathaniel Borenstein und Ned Freed das Problem mit den <b>Multipurpose Internet Mail Extensions (MIME)</b>.
        MIME erlaubt Zeichensätze wie UTF-8, mehrteilige Nachrichten mit Text- und HTML-Version sowie beliebige Anhänge – kodiert so, dass die alten
        Server sie weiterhin transportieren können. Die erste Nachricht mit MIME-Anhang soll ein Foto von Borensteins Barbershop-Quartett gewesen sein.</p>

      <h2>Die 1990er: Mailprogramme, Webmail und der Massenmarkt</h2>
      <p>Mit dem Heimcomputer und dem kommerziellen Internet wurde E-Mail zum Massenmedium. Mailprogramme wie <b>Eudora</b> (1988), Lotus Notes,
        Netscape Messenger und später <b>Microsoft Outlook</b> brachten E-Mail auf die Schreibtische in Büros und Haushalten. Onlinedienste wie AOL,
        CompuServe und in Deutschland T-Online machten das „Sie haben Post!“ populär.</p>
      <p>1996 startete <b>Hotmail</b> als einer der ersten kostenlosen <b>Webmail</b>-Dienste: Post lesen im Browser, von jedem Computer der Welt aus.
        Microsoft kaufte den Dienst 1997. Es folgten Yahoo Mail, in Deutschland GMX (1997) und WEB.DE FreeMail (1998). Die E-Mail-Adresse wurde zur
        digitalen Identität – und zur Voraussetzung, um sich überhaupt bei anderen Diensten anzumelden.</p>

      <h2>Spam: Das Wettrüsten</h2>
      <p>Mit dem Erfolg kam die Plage. 1994 überfluteten die Anwälte Canter und Siegel das Usenet mit Werbung für eine „Green Card Lottery“; danach
        wuchs unerwünschte Massenpost explosionsartig. Zeitweise waren nach Schätzungen weit über die Hälfte aller verschickten E-Mails Spam.
        Gegenmittel entstanden auf allen Ebenen: schwarze Listen (DNSBL), lernende Filter nach Paul Grahams „A Plan for Spam“ (2002), Gesetze wie der
        amerikanische CAN-SPAM Act (2003) und in Europa strenge Einwilligungsregeln. Dazu kamen Phishing und Schadsoftware in Anhängen – bis heute einer
        der häufigsten Wege für Cyberangriffe.</p>

      <h2>2004: Gmail und die Cloud</h2>
      <p>Am 1. April 2004 kündigte Google <b>Gmail</b> an – mit einem Gigabyte Speicher, damals das Hundertfache üblicher Postfächer. Viele hielten es für
        einen Aprilscherz. Gmail setzte neue Maßstäbe: schnelle Suche statt Ordnern, Konversationsansicht, Labels und eine moderne Weboberfläche.
        E-Mail wanderte endgültig „in die Cloud“.</p>

      <h2>Smartphones: Post in der Hosentasche</h2>
      <p>Schon um 2000 machte der <b>BlackBerry</b> von Research In Motion mobile E-Mail für Geschäftsleute alltäglich. Mit dem iPhone (2007) und
        Android-Geräten kam die Post für alle aufs Telefon. Push-Benachrichtigungen, Synchronisation über IMAP oder Exchange ActiveSync und die Erwartung,
        jederzeit erreichbar zu sein, veränderten Arbeitswelt und Alltag gleichermaßen.</p>

      <h2>Verschlüsselung: PGP, S/MIME und TLS</h2>
      <p>Eine klassische E-Mail ist wie eine Postkarte: Jede Station auf dem Weg kann sie lesen. 1991 veröffentlichte <b>Phil Zimmermann</b> das
        Programm <b>Pretty Good Privacy (PGP)</b>, das Ende-zu-Ende-Verschlüsselung und digitale Signaturen für jedermann verfügbar machte – die
        US-Regierung ermittelte deshalb jahrelang wegen „Waffenexports“ gegen ihn. Daraus entstand der offene Standard OpenPGP (heute u. a. GnuPG).
        Parallel entwickelte sich <b>S/MIME</b> (ab 1995, als RFC 1998), das mit Zertifikaten von Zertifizierungsstellen arbeitet und vor allem in Unternehmen
        und Behörden verbreitet ist.</p>
      <p>Für die Verbindung zwischen Mailprogramm und Server sowie zwischen Servern setzte sich <b>TLS</b> durch – per <b>STARTTLS</b> (RFC 3207, 2002)
        oder direkt verschlüsselt auf Port 993 (IMAP) bzw. 465 (SMTP). Nach den Enthüllungen von Edward Snowden 2013 verschlüsselten große Anbieter ihre
        Verbindungen flächendeckend; in Deutschland starteten Telekom, GMX und WEB.DE die Initiative „E-Mail made in Germany“. Dienste wie Proton Mail (2014)
        setzen auf Ende-zu-Ende-Verschlüsselung als Grundeinstellung. Die 2018 entdeckten „Efail“-Schwachstellen zeigten aber, wie schwer sichere E-Mail im Detail ist.</p>

      <h2>SPF, DKIM und DMARC: Wer hat das wirklich geschickt?</h2>
      <p>SMTP prüft ursprünglich nicht, ob ein Absender echt ist – jeder kann „chef@firma.de“ in das Absenderfeld schreiben. Drei Standards schließen diese Lücke:</p>
      <ul>
        <li><b>SPF</b> (Sender Policy Framework, RFC 4408/7208): Eine Domain veröffentlicht im DNS, welche Server für sie Mails versenden dürfen.</li>
        <li><b>DKIM</b> (DomainKeys Identified Mail, RFC 4871/6376, hervorgegangen aus Ideen von Yahoo und Cisco): Der Absenderserver signiert jede Nachricht
          kryptografisch; der Empfänger prüft die Signatur mit einem öffentlichen Schlüssel aus dem DNS.</li>
        <li><b>DMARC</b> (2012 vorgestellt, RFC 7489 von 2015): Legt fest, was mit Mails geschehen soll, die SPF/DKIM nicht bestehen – zustellen, in den Spam
          verschieben oder ablehnen – und liefert Berichte an den Domaininhaber.</li>
      </ul>
      <p>Seit Februar 2024 verlangen Google und Yahoo von Massenversendern SPF, DKIM und DMARC. Ergänzend sorgen MTA-STS (RFC 8461) und DANE für erzwungene
        Verschlüsselung zwischen Servern, BIMI zeigt verifizierte Markenlogos im Posteingang an.</p>

      <h2>Heute: Totgesagte leben länger</h2>
      <p>Chat-Apps, soziale Netzwerke und Kollaborationswerkzeuge sollten die E-Mail längst ersetzt haben – doch sie ist lebendiger denn je. Marktforscher
        schätzen das weltweite Aufkommen auf weit über 300 Milliarden Nachrichten pro Tag. Die Technik entwickelt sich weiter: IMAP4rev2 (RFC 9051, 2021),
        das moderne JSON-Protokoll JMAP (RFC 8620, 2019), Anmeldung per OAuth2 statt Passwort (Microsoft hat die einfache Anmeldung für Exchange Online
        weitgehend abgeschaltet) und KI-gestützte Filter und Assistenten.</p>
      <p>Das Erfolgsgeheimnis der E-Mail ist ihre Offenheit: Kein einzelnes Unternehmen besitzt sie. Jeder kann einen Mailserver betreiben, jeder kann ein
        Mailprogramm schreiben – und eine Nachricht von einem Gmail-Konto erreicht problemlos einen Server im Keller eines Vereins. Genau in dieser Tradition
        steht auch SlaxxMAIL: ein freies, quelloffenes Programm, das auf den offenen Standards von 1982 und 1986 aufbaut, die Ray Tomlinsons @ in die Welt getragen haben.</p>

      <p className="muted small">Quellen u. a.: RFC 561, 733, 821, 822, 918, 974, 1341, 3207, 3501, 4871, 5321, 5322, 6376, 7208, 7489, 8461, 8620, 9051;
        Erinnerungen von Ray Tomlinson und Tom Van Vleck; Universität Karlsruhe (KIT) zur ersten deutschen E-Mail. Angaben zum heutigen Mailaufkommen sind Schätzungen.</p>
    </div>
  );
}
