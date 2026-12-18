import { banner, header } from './chrome'

function iconMonitor(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="5" width="26" height="17" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 27h8M16 22v5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

export function pcHtml(): string {
  return `${header()}
  <main class="flow pc-flow">
    <button class="back" type="button" data-action="home">← Zurück</button>
    <p class="eyebrow">PC-Programm · Windows 10 &amp; 11 · 64 Bit</p>
    <h1 class="flow-title">Auf dem PC nutzen.</h1>
    <p class="lead">Ein Programm für Licht und Funkbrücke. Lade eine Datei herunter und mache einen Doppelklick. Alles ist in der Datei enthalten. Keine Installation, kein Internet.</p>
    ${banner()}
    <section class="pc-download" aria-label="PC-Programm herunterladen">
      <div class="file-card">
        <span class="file-icon">${iconMonitor()}</span>
        <span class="file-copy"><strong>lichtbruecke.exe</strong><small>Windows 10 &amp; 11 · 64 Bit · ca. 94 MB · Version 1.0</small></span>
      </div>
      <a class="btn primary big" href="./download/lichtbruecke.exe" download="lichtbruecke.exe">
        <span>lichtbruecke.exe herunterladen</span>
        <span class="btn-arrow">↓</span>
      </a>
      <p class="hint">Einmal herunterladen. Danach läuft das Programm auch ohne Internet.</p>
    </section>

    <section class="pc-steps" aria-label="Anleitung">
      <h2 class="pc-h2">So geht es</h2>
      <div class="term-mock" aria-hidden="true">
        <div class="term-bar"><i></i><i></i><i></i><span>lichtbruecke.exe</span></div>
        <pre>Lichtbrücke 1.0 · Offline-Datentransfer
────────────────────────────────────────

  <b>1</b>  Datei als QR-Codes zeigen (Licht)
  <b>2</b>  Nachricht als QR-Code zeigen (Licht)
  <b>3</b>  Funkbrücke starten (große Datei über WLAN)
  <b>4</b>  Hilfe
  <b>0</b>  Beenden

Nummer eingeben und Enter drücken: <b>1</b>
Dateipfad (oder Datei hierher ziehen): <b>foto.jpg</b></pre>
      </div>
      <ol class="steps">
        <li><span>Klicke auf <strong>„lichtbruecke.exe herunterladen“</strong>. Die Datei landet im Ordner „Downloads“.</span></li>
        <li><span>Öffne den Ordner und mache einen <strong>Doppelklick</strong> auf <code>lichtbruecke.exe</code>. Ein Fenster mit einem Menü öffnet sich.</span></li>
        <li><span>Gib eine Nummer ein und drücke Enter: <strong>1</strong> für eine Datei als QR-Codes, <strong>2</strong> für eine Nachricht, <strong>3</strong> für die Funkbrücke.</span></li>
        <li><span>Bei <strong>1</strong> oder <strong>2</strong>: Ziehe die Datei in das Fenster oder tippe den Pfad. Die QR-Codes laufen. Auf dem Handy: <strong>Lichtbrücke → Empfangen → Licht</strong>. Richte die Kamera auf den PC-Bildschirm.</span></li>
        <li><span>Bei <strong>3</strong>: Ziehe die Datei in das Fenster. Der PC zeigt einen QR-Code und eine Adresse. Auf dem Handy: <strong>Lichtbrücke → Funkbrücke → Empfangen</strong> und den Code scannen. Danach lädst du die Datei auf der PC-Seite herunter oder sendest eine Datei an den PC.</span></li>
      </ol>
      <p class="hint">Tipp: <strong>Alt + Enter</strong> macht das Fenster groß. Dann passen mehr Zeilen in den QR-Code und die Übertragung wird schneller. Mit <strong>Strg + C</strong> beendest du eine Übertragung.</p>
    </section>

    <section class="pc-notes" aria-label="Gut zu wissen">
      <h2 class="pc-h2">Gut zu wissen</h2>
      <div class="pc-note">
        <span class="pc-note-icon">!</span>
        <p><strong>Windows warnt beim ersten Start?</strong> Das Programm ist nicht signiert. Windows zeigt deshalb vielleicht „Windows hat den PC geschützt“. Klicke auf <strong>„Weitere Informationen“</strong> und dann auf <strong>„Trotzdem ausführen“</strong>.</p>
      </div>
      <div class="pc-note">
        <span class="pc-note-icon">i</span>
        <p><strong>Was ist enthalten?</strong> Licht (QR-Codes) und Funkbrücke (große Dateien per WLAN). Turbo, Prisma, Ton und Morse gibt es in der Browser-App.</p>
      </div>
      <div class="pc-note">
        <span class="pc-note-icon">→</span>
        <p><strong>Funkbrücke:</strong> Handy und PC müssen im gleichen WLAN oder Hotspot sein. Dateien vom Handy landen auf dem PC im Ordner <code>received</code> neben dem Programm. Licht im Terminal ist für Dateien bis 4 MB gedacht.</p>
      </div>
    </section>
  </main>`
}
