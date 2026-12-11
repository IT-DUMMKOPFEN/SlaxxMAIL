import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { inTauri } from "../api";

export default function InfoPage() {
  const [version, setVersion] = useState("0.1.0");
  useEffect(() => { if (inTauri()) getVersion().then(setVersion).catch(() => undefined); }, []);
  return (
    <div className="article info">
      <img src="/icon.png" alt="SlaxxMAIL" className="info-logo" />
      <h1>SlaxxMAIL</h1>
      <p className="muted">Version {version}</p>
      <p>Ein schlanker, quelloffener E-Mail-Client für macOS, Windows und Linux – Teil der Slaxx-Familie
        (Slaxx3D, SlaxxCOPY, SlaxxCUT, SlaxxFM, SlaxxOFFICE, SlaxxPAINT, SlaxxTV).</p>

      <h2>Autor</h2>
      <p>IT-DUMMKOPFEN · <a href="https://github.com/IT-DUMMKOPFEN/SlaxxMAIL" target="_blank" rel="noreferrer">github.com/IT-DUMMKOPFEN/SlaxxMAIL</a></p>

      <h2>Lizenz</h2>
      <p>SlaxxMAIL ist freie Software: Du kannst sie unter den Bedingungen der <b>GNU General Public License Version 3</b> (oder später)
        weitergeben und/oder verändern. Das Programm wird ohne jede Gewährleistung bereitgestellt. Den vollständigen Lizenztext findest du in der Datei LICENSE.</p>

      <h2>Danksagungen</h2>
      <ul>
        <li><b>Mailspring</b> (Foundry 376, LLC, GPL-3.0) – Vorbild für Bedienkonzept und Aufbau (3-Spalten-Layout, Composer, mehrere Konten).</li>
        <li><b>Tauri</b>, <b>React</b>, <b>Vite</b> – Anwendungsgerüst und Oberfläche.</li>
        <li>Rust-Bibliotheken <b>imap</b>, <b>lettre</b>, <b>mail-parser</b>, <b>keyring</b>, <b>native-tls</b>.</li>
        <li><b>spellbook</b> (Hunspell in Rust, MPL-2.0) und die Hunspell-Wörterbücher <b>dictionary-de</b> / <b>dictionary-en</b> (wooorm/dictionaries) für die Rechtschreibprüfung.</li>
      </ul>
    </div>
  );
}
