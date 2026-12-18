import { esc, state } from './state'

function brandMark(): string {
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="6" cy="16" r="3.2" fill="currentColor"/><circle cx="26" cy="16" r="3.2" fill="currentColor"/><path d="M10 11h12M10 16h12M10 21h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

export function iconFile(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 3h11l6 6v20H8z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M19 3v6h6M12 16h9M12 21h9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

export function header(): string {
  return `<header class="topbar">
    <button class="brand" type="button" data-action="home" aria-label="Zur Startseite">
      ${brandMark()}
      <span class="brand-word">Licht<span>brücke</span></span>
    </button>
    <div class="top-actions">
      <button id="install-btn" class="install-btn" type="button" hidden>Installieren</button>
      <span class="offline-badge"><i></i> offline-fähig</span>
    </div>
  </header>`
}

export function banner(): string {
  if (state.error) return `<div class="banner error" role="alert">${esc(state.error)}</div>`
  if (state.notice) return `<div class="banner notice">${esc(state.notice)}</div>`
  return ''
}

export function howSectionHtml(): string {
  return `<section class="how">
      <div class="how-head">
        <h2>Sechs Wege. Ein Prinzip.</h2>
        <p>Die Daten bleiben bei dir. Kein Upload, kein Konto, keine Cloud.</p>
      </div>
      <div class="how-grid">
        <article class="how-card">
          <span class="how-num">01</span>
          <h3>Licht</h3>
          <p>Der Bildschirm zeigt eine Folge von QR-Codes. Die Kamera liest sie. Funktioniert sogar im Flugmodus.</p>
          <span class="how-meta">ca. 4 KB/s · bis 6 MB</span>
        </article>
        <article class="how-card">
          <span class="how-num">02</span>
          <h3>Turbo</h3>
          <p>Ein eigenes Raster aus 5.184 Farbkacheln. Jede Kachel trägt zwei Bit. Die Kamera liest es live oder aus einem Zeitlupen-Video.</p>
          <span class="how-meta">ca. 15 KB/s · bis 16 MB</span>
        </article>
        <article class="how-card">
          <span class="how-num">03</span>
          <h3>Prisma</h3>
          <p>136×136 Kacheln in acht Farben. Jede Kachel trägt drei Bit. Vier Farbtafeln gleichen Licht und Farbstich aus.</p>
          <span class="how-meta">ca. 70 KB/s · bis 24 MB</span>
        </article>
        <article class="how-card">
          <span class="how-num">04</span>
          <h3>Ton</h3>
          <p>16 Töne zwischen 750 und 3560 Hz: Der Lautsprecher sendet, das Mikrofon liest mit. Langsamer als Licht, aber unabhängig von Kamera und Helligkeit.</p>
          <span class="how-meta">ca. 18–27 B/s · bis 32 KB</span>
        </article>
        <article class="how-card">
          <span class="how-num">05</span>
          <h3>Morse</h3>
          <p>Ein Kästchen wechselt zwischen Schwarz und Weiß. Kurz hell ist ein Punkt, lang hell ein Strich. Die Kamera liest den Morse-Code.</p>
          <span class="how-meta">Texte &amp; bis 1 KB · langsam</span>
        </article>
        <article class="how-card">
          <span class="how-num">06</span>
          <h3>Funkbrücke</h3>
          <p>Ein optischer Startcode verbindet beide Geräte. Danach laufen die Daten direkt über euer lokales WLAN.</p>
          <span class="how-meta">viele MB/s · große Dateien</span>
        </article>
      </div>
    </section>`
}
