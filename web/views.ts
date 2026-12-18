import { MORSE_MAX_FILE, MORSE_SPEEDS } from '../src/core/morse'
import { pcHtml } from './pc-view'
import { formatBytes, formatDuration } from '../src/core/protocol'
import { banner, header, howSectionHtml, iconFile } from './chrome'
import {
  iconMorse,
  morseComposeHtml,
  morseEstimateMs,
  morseReceiveHtml,
  morseSendHtml,
  morseSettingsHtml,
} from './morse-views'
import { esc, LIGHT_FPS, modeLabel, modeLimit, modeRate, PRISMA_FPS, state, TURBO_FPS } from './state'

function iconQr(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="19" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="3" y="19" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="7" y="7" width="2.5" height="2.5" fill="currentColor"/><rect x="23" y="7" width="2.5" height="2.5" fill="currentColor"/><rect x="7" y="23" width="2.5" height="2.5" fill="currentColor"/><path d="M19 19h4v4h-4zM25 19h4v4h-4zM19 25h4v4h-4zM25 25h4v4h-4z" fill="currentColor"/></svg>`
}

function iconTurbo(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="12" height="12" rx="2" fill="#081018"/><rect x="17" y="3" width="12" height="12" rx="2" fill="#EC2C2C"/><rect x="3" y="17" width="12" height="12" rx="2" fill="#14D0E0"/><rect x="17" y="17" width="12" height="12" rx="2" fill="#F8FAFB" stroke="currentColor" stroke-width="1.5"/></svg>`
}

function iconPrisma(): string {
  const cells: Array<[number, number, string]> = [
    [3, 3, '#0b1b2b'],
    [12, 3, '#f2453d'],
    [21, 3, '#f5cf2e'],
    [3, 12, '#22b8d6'],
    [12, 12, '#f8fafb'],
    [21, 12, '#ec3cbc'],
    [3, 21, '#2f6bff'],
    [12, 21, '#f5cf2e'],
    [21, 21, '#25c56a'],
  ]
  return `<svg viewBox="0 0 32 32" aria-hidden="true">${cells
    .map(
      ([x, y, fill], index) =>
        `<rect x="${x}" y="${y}" width="8" height="8" rx="1.6" fill="${fill}"${
          index === 4 ? ' stroke="currentColor" stroke-width="1.3"' : ''
        }/>`,
    )
    .join('')}</svg>`
}

function iconTone(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 12h4l5-4v16l-5-4H4z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M17 11.5c1.5 1.3 2.3 2.8 2.3 4.5s-.8 3.2-2.3 4.5M21.5 7.5c2.9 2.3 4.4 5.1 4.4 8.5s-1.5 6.2-4.4 8.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

function iconWifi(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 12.5a17 17 0 0 1 24 0M8 17a11 11 0 0 1 16 0M12 21.5a5 5 0 0 1 8 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="16" cy="26" r="2" fill="currentColor"/></svg>`
}

function iconCheck(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 17l7 7L27 8" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}

function beam(): string {
  return `<div class="beam" aria-hidden="true">
    <span class="beam-node"></span>
    <span class="beam-line l1"></span>
    <span class="beam-line l2"></span>
    <span class="beam-line l3"></span>
    <span class="beam-node"></span>
  </div>`
}

function homeHtml(): string {
  const isSend = state.role === 'send'
  const isReceive = !isSend
  const limit = modeLimit(state.mode)
  const limitText =
    state.mode === 'light'
      ? 'bis ca. 6 MB'
      : state.mode === 'turbo'
        ? 'bis ca. 16 MB'
        : state.mode === 'prisma'
          ? 'bis ca. 24 MB'
          : state.mode === 'ton'
            ? 'bis 32 KB'
            : state.mode === 'morse'
              ? 'Texte &amp; bis 1 KB'
              : 'für große Dateien'
  return `${header()}
  <main class="home">
    <section class="hero">
      <p class="eyebrow">Offline-Datentransfer · PC &amp; Handy</p>
      <h1>Daten durch <em>Licht.</em></h1>
      <p class="hero-copy">Schick Dateien zwischen zwei Handys oder zwischen PC und Handy. Ohne Konto. Ohne Cloud. Ohne Internet.</p>
      ${beam()}
    </section>

    <section class="control-panel" aria-label="Übertragung starten">
      ${banner()}
      <div class="role-switch" role="tablist" aria-label="Rolle wählen">
        <button class="role-btn ${isSend ? 'active' : ''}" type="button" role="tab" aria-selected="${isSend}" data-role="send">
          <span class="role-kicker">Ich möchte</span>
          <strong>Senden</strong>
          <small>Datei auswählen</small>
        </button>
        <button class="role-btn ${isReceive ? 'active' : ''}" type="button" role="tab" aria-selected="${isReceive}" data-role="receive">
          <span class="role-kicker">Ich möchte</span>
          <strong>Empfangen</strong>
          <small>${state.mode === 'ton' ? 'Ton aufnehmen' : state.mode === 'morse' ? 'Kästchen scannen' : 'Code scannen'}</small>
        </button>
        <button class="role-btn pc" type="button" role="tab" aria-selected="false" data-action="open-pc">
          <span class="role-kicker">Auf dem</span>
          <strong>PC</strong>
          <small>Programm für Windows laden</small>
          <span class="role-arrow" aria-hidden="true">↓</span>
        </button>
      </div>

      <div class="mode-head">
        <span class="eyebrow">Modus</span>
        <span class="mode-limit">${limitText}</span>
      </div>
      <div class="mode-grid" role="radiogroup" aria-label="Modus wählen">
        <button class="mode-card ${state.mode === 'light' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'light'}" data-mode="light">
          <span class="mode-icon">${iconQr()}</span>
          <span class="mode-copy"><strong>Licht</strong><small>QR-Folge · ganz ohne Netz</small></span>
          <span class="mode-tag">robust</span>
        </button>
        <button class="mode-card ${state.mode === 'turbo' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'turbo'}" data-mode="turbo">
          <span class="mode-icon">${iconTurbo()}</span>
          <span class="mode-copy"><strong>Turbo</strong><small>Farbkacheln · schneller als QR</small></span>
          <span class="mode-tag">schneller</span>
        </button>
        <button class="mode-card ${state.mode === 'prisma' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'prisma'}" data-mode="prisma">
          <span class="mode-icon">${iconPrisma()}</span>
          <span class="mode-copy"><strong>Prisma</strong><small>8 Farben · 3 Bit pro Kachel</small></span>
          <span class="mode-tag">8 Farben</span>
        </button>
        <button class="mode-card ${state.mode === 'ton' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'ton'}" data-mode="ton">
          <span class="mode-icon">${iconTone()}</span>
          <span class="mode-copy"><strong>Ton</strong><small>Lautsprecher &amp; Mikrofon · robust</small></span>
          <span class="mode-tag">robust</span>
        </button>
        <button class="mode-card ${state.mode === 'morse' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'morse'}" data-mode="morse">
          <span class="mode-icon">${iconMorse()}</span>
          <span class="mode-copy"><strong>Morse</strong><small>Blinkkästchen · für Texte &amp; kleine Dateien</small></span>
          <span class="mode-tag">neu</span>
        </button>
        <button class="mode-card ${state.mode === 'funk' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'funk'}" data-mode="funk">
          <span class="mode-icon">${iconWifi()}</span>
          <span class="mode-copy"><strong>Funkbrücke</strong><small>Lokales WLAN · große Dateien</small></span>
          <span class="mode-tag">schnellste</span>
        </button>
      </div>

      <div class="action-area">
        ${
          isSend
            ? state.mode === 'morse'
              ? morseComposeHtml()
              : `<label class="dropzone" id="dropzone">
                <input id="file-input" type="file" hidden>
                <span class="drop-plus">+</span>
                <span class="drop-copy"><strong>Datei hier ablegen</strong><small>oder tippen zum Auswählen</small></span>
              </label>
              <p class="hint">${
                state.mode === 'funk'
                  ? 'Beide Geräte brauchen dasselbe lokale WLAN oder einen Hotspot. Kein Internet nötig.'
                  : state.mode === 'ton'
                    ? 'Handy B öffnet Ton → Empfangen. Haltet die Geräte nah zusammen (ca. 10–20 cm) und dreht die Lautstärke auf.'
                  : state.mode === 'prisma'
                    ? 'Handy B öffnet Prisma → Empfangen. Halte den Code groß, scharf und ruhig im Bild.'
                    : state.mode === 'turbo'
                      ? 'Handy B öffnet Turbo → Empfangen. Die Farbkacheln brauchen eine ruhige, helle Kamera.'
                      : 'Handy B öffnet Licht → Empfangen. Der QR-Code wiederholt sich automatisch.'
              }</p>`
            : `<button class="btn primary big" type="button" data-action="open-scanner">
                <span>${state.mode === 'ton' ? 'Mikrofon öffnen' : state.mode === 'morse' ? 'Kamera öffnen' : 'Scanner öffnen'}</span>
                <span class="btn-arrow">→</span>
              </button>
              <p class="hint">${
                state.mode === 'funk'
                  ? 'Scanne den Verbindungscode von Handy A oder den QR-Code im PC-Terminal.'
                  : state.mode === 'ton'
                    ? 'Halte das Mikrofon nah an den Lautsprecher von Handy A (ca. 10–20 cm). Der Ton wiederholt sich automatisch.'
                  : state.mode === 'morse'
                    ? 'Richte die Kamera auf das blinkende Kästchen von Handy A. Halte etwa 10–20 cm Abstand und beide Geräte ruhig.'
                  : state.mode === 'prisma'
                    ? 'Richte die Kamera auf das Farbraster von Handy A. Je größer der Code im Bild, desto sicherer liest Prisma.'
                    : state.mode === 'turbo'
                      ? 'Richte die Kamera auf die Farbkacheln von Handy A.'
                      : 'Richte die Kamera auf den QR-Code von Handy A oder auf das ASCII-Raster im PC-Terminal.'
              }</p>`
        }
      </div>
    </section>

    ${howSectionHtml()}

    <footer class="site-footer">
      <p><strong>PC-Programm:</strong> Eine Datei für Windows, einfach doppelklicken. <button class="link-btn" type="button" data-action="open-pc">Anleitung und Download</button></p>
      <p class="footer-small">Lichtbrücke 1.0 · läuft offline, sobald die Seite einmal geladen wurde.</p>
    </footer>
  </main>`
}

function sendReadyHtml(): string {
  const file = state.file
  if (!file) return homeHtml()
  const limit = modeLimit(state.mode)
  const tooBig = state.mode === 'morse' ? state.morseKind === 'file' && file.size > MORSE_MAX_FILE : state.mode !== 'funk' && file.size > limit
  const morseDuration = state.mode === 'morse' ? morseEstimateMs(MORSE_SPEEDS[state.morseSpeed]) : 0
  const estimate =
    state.mode === 'funk'
      ? null
      : state.mode === 'morse'
        ? formatDuration(morseDuration / 1000)
        : formatDuration(file.size / modeRate(state.mode, state.toneSpeed))
  const estimateText = estimate ? (state.mode === 'morse' ? `ca. ${estimate} pro Runde` : `grob ${estimate}`) : ''
  const title =
    state.mode === 'funk'
      ? 'Bereit für die Funkbrücke.'
      : state.mode === 'prisma'
        ? 'Bereit für Prisma.'
        : state.mode === 'ton'
          ? 'Bereit für Ton.'
          : state.mode === 'morse'
            ? 'Bereit für Morse.'
            : state.mode === 'turbo'
              ? 'Bereit für Turbo.'
              : 'Bereit für Licht.'
  const startLabel =
    state.mode === 'funk'
      ? 'Verbindungscode zeigen'
      : state.mode === 'ton'
        ? 'Ton starten'
        : state.mode === 'morse'
          ? 'Morse starten'
          : 'Code starten'
  const steps =
    state.mode === 'funk'
      ? [
          'Beide Handys sind im gleichen WLAN oder Hotspot. Kein Internet nötig.',
          'Tippe auf „Verbindungscode zeigen“. Handy B öffnet Funkbrücke → Empfangen und scannt ihn.',
          'Handy B zeigt einen Antwortcode. Scanne ihn mit diesem Handy.',
        ]
      : state.mode === 'ton'
        ? [
            'Handy B öffnet Lichtbrücke → Empfangen → Ton → Mikrofon öffnen.',
            'Haltet die Geräte nah zusammen, etwa 10–20 cm. Dreht die Lautstärke von Handy A auf.',
            'Tippe auf „Ton starten“. Der Ton wiederholt sich automatisch, bis Handy B fertig ist.',
          ]
        : state.mode === 'morse'
          ? [
              'Handy B öffnet Lichtbrücke → Empfangen → Morse → Kamera öffnen.',
              'Halte die Kamera von Handy B auf das Kästchen. Etwa 10–20 cm Abstand, beide Geräte ruhig halten.',
              state.morseRepeat
                ? 'Tippe auf „Morse starten“. Das Kästchen blinkt die Nachricht als Morsezeichen. Jede Runde beginnt neu.'
                : 'Tippe auf „Morse starten“. Das Kästchen blinkt die Nachricht einmal als Morsezeichen.',
            ]
          : [
              `Handy B öffnet Lichtbrücke → Empfangen → ${modeLabel()}.`,
              'Tippe auf „Code starten“ und halte den Bildschirm hell.',
              'Richte die Kamera von Handy B auf den Code. Der Code wiederholt sich automatisch.',
            ]
  const toneSpeedBox =
    state.mode === 'ton'
      ? `<div class="tone-speed-box">
          <span class="tone-speed-label">Tempo</span>
          <div class="tone-speed-group" role="group" aria-label="Tempo wählen">
            <button class="tone-speed-btn ${state.toneSpeed === 'fast' ? 'active' : ''}" type="button" data-tone-speed="fast"><strong>Schnell</strong><small>ca. 27 B/s</small></button>
            <button class="tone-speed-btn ${state.toneSpeed === 'safe' ? 'active' : ''}" type="button" data-tone-speed="safe"><strong>Sicher</strong><small>ca. 18 B/s</small></button>
          </div>
          <p class="hint">Ton ist langsamer als Licht, kommt aber ohne Kamera und Licht aus. Für kurze Texte und kleine Dateien bis 32 KB. Wenn nichts ankommt, nimm Sicher und halte die Geräte näher zusammen.</p>
        </div>`
      : ''
  const morseSettings = state.mode === 'morse' ? morseSettingsHtml(estimate) : ''
  return `${header()}
  <main class="flow">
    <button class="back" type="button" data-action="home">← Zurück</button>
    <p class="eyebrow">Senden · ${modeLabel()}</p>
    <h1 class="flow-title">${title}</h1>
    ${banner()}
    <div class="file-card">
      <span class="file-icon">${iconFile()}</span>
      <span class="file-copy"><strong>${esc(file.name)}</strong><small>${formatBytes(file.size)} · ${esc(file.type || 'Datei')}${estimateText ? ` · ${estimateText}` : ''}</small></span>
      <input id="pick-other-input" type="file" hidden>
      <button class="text-btn" type="button" data-action="pick-other">${state.mode === 'morse' && state.morseKind === 'text' ? 'Andere Nachricht' : 'Andere Datei'}</button>
    </div>
    ${
      tooBig
        ? `<div class="banner error" role="alert">${
            state.mode === 'morse'
              ? `Diese Datei ist mit ${formatBytes(file.size)} zu groß für Morse (höchstens 1 KB). Nimm Licht, Ton oder die Funkbrücke.`
              : `Diese Datei ist mit ${formatBytes(file.size)} zu groß für ${modeLabel()}. Nimm die Funkbrücke. Sie ist für große Dateien gemacht.`
          }</div>
           <button class="btn primary big" type="button" data-mode="${state.mode === 'morse' ? 'ton' : 'funk'}">${state.mode === 'morse' ? 'Ton verwenden' : 'Funkbrücke verwenden'}</button>`
        : `${toneSpeedBox}${morseSettings}
           <ol class="steps">${steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
           <button class="btn primary big" type="button" data-action="start-send">${startLabel} <span class="btn-arrow">→</span></button>
           <p class="hint">${
             state.mode === 'funk'
               ? 'Der Startcode braucht nur die Kamera. Die Datei selbst läuft danach direkt über das lokale WLAN.'
               : state.mode === 'ton'
                 ? 'Der Ton läuft nur, solange diese Seite offen ist. Bei iPhone den Klingelton-Schalter einschalten. Es wird nichts gesendet und nichts gespeichert.'
               : state.mode === 'morse'
                 ? 'Morse ist langsam und für kurze Nachrichten gedacht. Das Kästchen läuft nur, solange diese Seite offen ist. Es wird nichts gesendet und nichts gespeichert.'
               : state.mode === 'prisma'
                 ? 'Prisma ist etwa fünfmal so schnell wie Turbo. Braucht eine ruhige, helle Kamera und einen großen Code im Bild.'
                 : state.mode === 'turbo'
                   ? 'Turbo ist etwa viermal so schnell wie Licht. Prisma ist noch schneller, braucht aber eine ruhige Kamera.'
                   : 'Licht ist der robusteste Modus. Für große Dateien nimm Turbo, Prisma oder die Funkbrücke.'
           }</p>`
    }
  </main>`
}

function sendStageHtml(): string {
  const file = state.file
  if (!file) return homeHtml()
  const fpsOptions = state.mode === 'prisma' ? PRISMA_FPS : state.mode === 'turbo' ? TURBO_FPS : LIGHT_FPS
  return `${header()}
  <main class="stage-view">
    <div class="stage-top">
      <button class="back" type="button" data-action="stop-send">← Beenden</button>
      <span class="mode-chip">${modeLabel()}</span>
      <span class="stage-file">${esc(file.name)}</span>
    </div>
    <div class="stage" id="stage">
      <canvas id="sender-canvas" aria-label="Übertragungscode"></canvas>
    </div>
    <div class="stage-info">
      <div class="progress-row"><span id="stage-frame">Rahmen 1 / ${state.frameTotal}</span><span id="stage-bytes">${formatBytes(file.size)}</span></div>
      <div class="bar"><i id="stage-bar"></i></div>
      <div class="stage-controls">
        <button class="chip-btn" id="pause-btn" type="button" data-action="toggle-pause">Pause</button>
        <div class="speed-group" role="group" aria-label="Geschwindigkeit">
          ${fpsOptions
            .map(
              (fps) =>
                `<button class="speed-btn ${state.fps === fps ? 'active' : ''}" type="button" data-fps="${fps}">${fps} fps</button>`,
            )
            .join('')}
        </div>
        <button class="chip-btn" type="button" data-action="fullscreen">Vollbild</button>
      </div>
      <p class="stage-hint">Handy B: <strong>Empfangen → ${modeLabel()}</strong> → Kamera öffnen. Bildschirm hell halten. Der Code wiederholt sich automatisch.</p>
    </div>
  </main>`
}

function toneBars(): string {
  return `<div class="tone-bars" aria-hidden="true">${'<i></i>'.repeat(11)}</div>`
}

function toneSendHtml(): string {
  const file = state.file
  if (!file) return homeHtml()
  const speedText = state.toneSpeed === 'fast' ? 'Schnell · ca. 27 B/s' : 'Sicher · ca. 18 B/s'
  return `${header()}
  <main class="stage-view">
    <div class="stage-top">
      <button class="back" type="button" data-action="stop-send">← Beenden</button>
      <span class="mode-chip">Ton</span>
      <span class="stage-file">${esc(file.name)}</span>
    </div>
    <div class="tone-stage">
      ${toneBars()}
      <p class="tone-stage-label">Ton läuft · ${state.toneSpeed === 'fast' ? 'Schnell' : 'Sicher'}</p>
    </div>
    <div class="stage-info">
      <div class="progress-row"><span id="tone-frame">Startrahmen</span><span>${formatBytes(file.size)}</span></div>
      <div class="bar"><i id="tone-bar"></i></div>
      <div class="stage-controls">
        <button class="chip-btn" id="pause-btn" type="button" data-action="toggle-pause">Pause</button>
        <span class="tone-speed-note">${speedText}</span>
      </div>
      <p class="stage-hint" id="tone-status">Ton startet …</p>
      <p class="hint">Handy B: <strong>Empfangen → Ton → Mikrofon öffnen</strong>. Geräte nah zusammenhalten. Der Ton wiederholt sich automatisch.</p>
    </div>
  </main>`
}

function toneReceiveHtml(): string {
  return `${header()}
  <main class="flow scan-flow">
    <div class="scan-top">
      <button class="back" type="button" data-action="home">← Zurück</button>
      <span class="mode-chip">Ton</span>
    </div>
    <h1 class="flow-title">Mikrofon lauscht.</h1>
    <p class="lead">Halte die Geräte nah zusammen, etwa 10–20 cm. Handy A spielt den Ton ab. Der Ton wiederholt sich automatisch.</p>
    ${banner()}
    <div class="tone-listen">
      <div class="tone-bars" aria-hidden="true">${'<i></i>'.repeat(11)}</div>
      <div class="camera-badge" id="camera-badge">Mikrofon startet …</div>
    </div>
    <div class="scan-panel">
      <div class="progress-row"><span id="scan-progress">Noch kein Rahmen</span><span id="scan-percent">0 %</span></div>
      <div class="bar"><i id="scan-bar"></i></div>
      <p id="scan-meta" class="hint">Suche nach dem Startrahmen …</p>
      <button class="btn ghost" type="button" data-action="reset-scan">Neu starten</button>
    </div>
    <p class="hint">Tipp: Lautsprecher laut stellen und die Umgebung leise machen. Bei iPhone den Klingelton-Schalter einschalten. Wenn lange nichts passiert: Auf Handy A das Tempo „Sicher“ wählen und die Geräte auf etwa 10 cm zusammenhalten.</p>
  </main>`
}

function cameraBlock(guideMode: 'qr' | 'turbo'): string {
  const guide =
    guideMode === 'qr'
      ? `<div class="guide qr" aria-hidden="true"><i></i><i></i><i></i><i></i></div>`
      : `<canvas id="guide-canvas" class="guide-overlay" aria-hidden="true"></canvas>
         <div class="guide-pill searching" id="guide-pill"><i></i><span>Rahmen suchen</span></div>`
  return `<div class="camera-frame" id="camera-frame">
    <video id="camera-video" playsinline muted></video>
    <canvas id="scan-canvas" hidden></canvas>
    ${guide}
    <div class="camera-badge" id="camera-badge">Kamera startet …</div>
    <button class="torch-btn" id="torch-btn" type="button" hidden>Licht</button>
  </div>`
}

function receiveScanHtml(): string {
  const optical = state.mode !== 'light'
  const title = state.mode === 'light' ? 'Kamera auf den QR-Code.' : state.mode === 'turbo' ? 'Kamera auf die Farbkacheln.' : 'Kamera auf das Farbraster.'
  return `${header()}
  <main class="flow scan-flow">
    <div class="scan-top">
      <button class="back" type="button" data-action="home">← Zurück</button>
      <span class="mode-chip">${modeLabel()}</span>
    </div>
    <h1 class="flow-title">${title}</h1>
    <p class="lead">Handy A zeigt den Code im Vollbild. Halte beide Bildschirme ruhig und hell.${
      optical ? ' Der animierte Rahmen folgt dem erkannten Code. Du kannst auch ein Zeitlupen-Video laden.' : ''
    }${state.mode === 'prisma' ? ' Je größer und schärfer der Code im Bild, desto sicherer liest Prisma.' : ''}</p>
    ${banner()}
    ${cameraBlock(optical ? 'turbo' : 'qr')}
    <div class="scan-panel">
      <div class="progress-row"><span id="scan-progress">Noch kein Rahmen</span><span id="scan-percent">0 %</span></div>
      <div class="bar"><i id="scan-bar"></i></div>
      <p id="scan-meta" class="hint">Suche nach dem Startrahmen …</p>
      <button class="btn ghost" type="button" data-action="reset-scan">Neu scannen</button>
    </div>
    ${
      optical
        ? `<label class="btn ghost video-btn">
            <input id="video-input" type="file" accept="video/*" hidden>
            Zeitlupen-Video laden
          </label>
          <p class="hint">Nimm den Code mit der Zeitlupen-Kamera deines Handys auf und lade das Video hier. Die App liest es offline Frame für Frame aus.</p>`
        : ''
    }
  </main>`
}

function receiveDoneHtml(): string {
  const received = state.received
  if (!received) return homeHtml()
  const canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
  if (state.receivedText !== null) {
    return `${header()}
  <main class="flow done-flow">
    <p class="eyebrow">Empfangen · ${modeLabel()}</p>
    <div class="done-mark">${iconCheck()}</div>
    <h1 class="flow-title">Nachricht ist da.</h1>
    <p class="lead">${formatBytes(received.size)} · Prüfsumme stimmt.</p>
    ${banner()}
    <div class="message-card"><p class="message-text">${esc(state.receivedText)}</p></div>
    <button class="btn primary big" type="button" data-action="copy-text">Text kopieren</button>
    <p id="copy-note" class="hint">Der Text liegt auch als Datei „${esc(received.name)}“ bereit.</p>
    <button class="btn ghost" type="button" data-action="save-file">Als Datei speichern</button>
    ${canShare ? `<button class="btn ghost" type="button" data-action="share-file">Teilen</button>` : ''}
    <button class="btn ghost" type="button" data-action="home">Fertig</button>
  </main>`
  }
  return `${header()}
  <main class="flow done-flow">
    <p class="eyebrow">Empfangen · ${modeLabel()}</p>
    <div class="done-mark">${iconCheck()}</div>
    <h1 class="flow-title">Datei ist da.</h1>
    <p class="lead">${esc(received.name)} · ${formatBytes(received.size)} · Prüfsumme stimmt.</p>
    ${banner()}
    <div class="file-card">
      <span class="file-icon">${iconFile()}</span>
      <span class="file-copy"><strong>${esc(received.name)}</strong><small>${formatBytes(received.size)} · ${esc(received.mime || 'Datei')}</small></span>
    </div>
    <button class="btn primary big" type="button" data-action="save-file">Datei speichern</button>
    ${canShare ? `<button class="btn ghost" type="button" data-action="share-file">Teilen</button>` : ''}
    <button class="btn ghost" type="button" data-action="home">Fertig</button>
    <p class="hint">Auf dem iPhone öffnet „Datei speichern“ oft direkt das Teilen-Menü. Wähle dort „In Dateien sichern“.</p>
  </main>`
}

function funkSendOfferHtml(): string {
  const file = state.file
  if (!file) return homeHtml()
  if (state.funk.preparing) {
    return `${header()}
    <main class="flow signal-flow">
      <button class="back" type="button" data-action="home">← Abbrechen</button>
      <p class="eyebrow">Funkbrücke · Senden</p>
      <h1 class="flow-title">Verbindung wird vorbereitet.</h1>
      <div class="loading-card"><span class="spinner"></span><p>Das Handy sammelt lokale Netzwerkadressen. Das dauert nur einen Moment.</p></div>
    </main>`
  }
  return `${header()}
  <main class="flow signal-flow">
    <button class="back" type="button" data-action="home">← Abbrechen</button>
    <p class="eyebrow">Funkbrücke · Senden</p>
    <h1 class="flow-title">Verbindungscode zeigen.</h1>
    <p class="lead">Handy B öffnet <strong>Funkbrücke → Empfangen</strong> und scannt diesen Code. Beide Handys müssen im gleichen WLAN oder Hotspot sein.</p>
    ${banner()}
    <div class="signal-stage"><canvas id="signal-canvas" aria-label="Verbindungscode"></canvas></div>
    <p class="hint" id="signal-progress">Verbindungscode wird angezeigt …</p>
    <button class="btn primary big" type="button" data-action="scan-answer">Antwortcode scannen <span class="btn-arrow">→</span></button>
    <p class="hint">Sobald Handy B den Code gescannt hat, zeigt es einen Antwortcode. Tippe dann auf „Antwortcode scannen“.</p>
  </main>`
}

function funkSendScanHtml(): string {
  return `${header()}
  <main class="flow scan-flow">
    <div class="scan-top">
      <button class="back" type="button" data-action="home">← Abbrechen</button>
      <span class="mode-chip">Funkbrücke · Antwort</span>
    </div>
    <h1 class="flow-title">Antwortcode scannen.</h1>
    <p class="lead">Richte die Kamera auf den Code, den Handy B jetzt zeigt.</p>
    ${banner()}
    ${cameraBlock('qr')}
    <div class="scan-panel">
      <div class="progress-row"><span id="funk-scan-progress">Suche nach dem Antwortcode …</span><span id="funk-scan-percent">0 %</span></div>
      <div class="bar"><i id="funk-scan-bar"></i></div>
      <p id="funk-scan-note" class="hint">Der Antwortcode ist meist nur ein oder zwei Rahmen lang.</p>
    </div>
    <button class="btn ghost" type="button" data-action="show-offer">Code nochmal zeigen</button>
  </main>`
}

function funkTransferHtml(kind: 'send' | 'receive'): string {
  const file = state.file
  const title = kind === 'send' ? 'Datei läuft.' : 'Datei kommt an.'
  const eyebrow = `Funkbrücke · ${kind === 'send' ? 'Senden' : 'Empfangen'}`
  return `${header()}
  <main class="flow">
    <p class="eyebrow">${eyebrow}</p>
    <h1 class="flow-title">${title}</h1>
    <p class="lead">${
      kind === 'send'
        ? 'Die Verbindung steht. Die Datei läuft direkt über euer lokales WLAN.'
        : 'Die Verbindung steht. Die Datei läuft direkt über euer lokales WLAN.'
    }</p>
    <div class="transfer-card">
      ${file ? `<div class="file-card"><span class="file-icon">${iconFile()}</span><span class="file-copy"><strong>${esc(file.name)}</strong><small>${formatBytes(file.size)}</small></span></div>` : ''}
      <div class="progress-row"><span id="funk-progress">${esc(state.transferStatus || 'Verbinde …')}</span><span id="funk-percent">0 %</span></div>
      <div class="bar"><i id="funk-bar"></i></div>
      <p id="funk-status" class="hint">${
        kind === 'send' ? 'Lass beide Bildschirme an, bis die Datei bestätigt ist.' : 'Lass beide Bildschirme an, bis die Datei geprüft ist.'
      }</p>
    </div>
    <button class="btn ghost" type="button" data-action="home">Abbrechen</button>
  </main>`
}

function funkSendDoneHtml(): string {
  const file = state.file
  if (state.funk.error) {
    return `${header()}
    <main class="flow done-flow">
      <p class="eyebrow">Funkbrücke · Senden</p>
      <div class="done-mark error">!</div>
      <h1 class="flow-title">Das hat nicht geklappt.</h1>
      <p class="lead">${esc(state.funk.error)}</p>
      ${banner()}
      <button class="btn primary big" type="button" data-action="retry-funk-send">Nochmal versuchen</button>
      <button class="btn ghost" type="button" data-action="home">Zur Startseite</button>
      <p class="hint">Tipp: Beide Handys müssen im gleichen WLAN oder Hotspot sein. Alternativ geht Licht ohne Netzwerk.</p>
    </main>`
  }
  return `${header()}
  <main class="flow done-flow">
    <p class="eyebrow">Funkbrücke · Senden</p>
    <div class="done-mark">${iconCheck()}</div>
    <h1 class="flow-title">Datei ist angekommen.</h1>
    <p class="lead">${file ? `${esc(file.name)} · ${formatBytes(file.size)} · ` : ''}Handy B hat die Prüfsumme bestätigt.</p>
    <button class="btn primary big" type="button" data-action="home">Fertig</button>
    <p class="hint">Du kannst die Seite jetzt schließen. Die Daten sind direkt zwischen den Geräten gelaufen.</p>
  </main>`
}

function funkReceiveScanHtml(): string {
  return `${header()}
  <main class="flow scan-flow">
    <div class="scan-top">
      <button class="back" type="button" data-action="home">← Zurück</button>
      <span class="mode-chip">Funkbrücke · Empfangen</span>
    </div>
    <h1 class="flow-title">Verbindungscode scannen.</h1>
    <p class="lead">Scanne den Code von Handy A. Oder scanne den QR-Code im PC-Terminal, um die lokale Seite zu öffnen.</p>
    ${banner()}
    ${cameraBlock('qr')}
    <div class="scan-panel">
      <div class="progress-row"><span id="funk-scan-progress">Suche nach dem Verbindungscode …</span><span id="funk-scan-percent">0 %</span></div>
      <div class="bar"><i id="funk-scan-bar"></i></div>
      <p id="funk-scan-note" class="hint">Beide Geräte müssen im gleichen WLAN oder Hotspot sein. Kein Internet nötig.</p>
    </div>
  </main>`
}

function funkReceiveAnswerHtml(): string {
  if (state.funk.preparing) {
    return `${header()}
    <main class="flow signal-flow">
      <button class="back" type="button" data-action="home">← Abbrechen</button>
      <p class="eyebrow">Funkbrücke · Empfangen</p>
      <h1 class="flow-title">Antwort wird vorbereitet.</h1>
      <div class="loading-card"><span class="spinner"></span><p>Das Handy sammelt lokale Netzwerkadressen. Das dauert nur einen Moment.</p></div>
    </main>`
  }
  return `${header()}
  <main class="flow signal-flow">
    <button class="back" type="button" data-action="home">← Abbrechen</button>
    <p class="eyebrow">Funkbrücke · Empfangen</p>
    <h1 class="flow-title">Antwortcode zeigen.</h1>
    <p class="lead">Lass Handy A diesen Code scannen. Danach startet die direkte Verbindung.</p>
    ${banner()}
    <div class="signal-stage"><canvas id="signal-canvas" aria-label="Antwortcode"></canvas></div>
    <p class="hint" id="signal-progress">Antwortcode wird angezeigt …</p>
    <div class="waiting-card"><span class="spinner small"></span><span>Warte auf Handy A …</span></div>
    <p class="hint">Sobald Handy A den Antwortcode gescannt hat, wechselt diese Seite automatisch zum Empfang.</p>
  </main>`
}

function funkReceiveDoneHtml(): string {
  if (state.funk.error) {
    return `${header()}
    <main class="flow done-flow">
      <p class="eyebrow">Funkbrücke · Empfangen</p>
      <div class="done-mark error">!</div>
      <h1 class="flow-title">Das hat nicht geklappt.</h1>
      <p class="lead">${esc(state.funk.error)}</p>
      ${banner()}
      <button class="btn primary big" type="button" data-action="retry-funk-receive">Nochmal versuchen</button>
      <button class="btn ghost" type="button" data-action="home">Zur Startseite</button>
      <p class="hint">Tipp: Beide Handys müssen im gleichen WLAN oder Hotspot sein. Alternativ geht Licht ohne Netzwerk.</p>
    </main>`
  }
  const received = state.received
  if (!received) return homeHtml()
  const canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
  return `${header()}
  <main class="flow done-flow">
    <p class="eyebrow">Funkbrücke · Empfangen</p>
    <div class="done-mark">${iconCheck()}</div>
    <h1 class="flow-title">Datei ist da.</h1>
    <p class="lead">${esc(received.name)} · ${formatBytes(received.size)} · Prüfsumme stimmt.</p>
    ${banner()}
    <div class="file-card">
      <span class="file-icon">${iconFile()}</span>
      <span class="file-copy"><strong>${esc(received.name)}</strong><small>${formatBytes(received.size)} · ${esc(received.mime || 'Datei')}</small></span>
    </div>
    <button class="btn primary big" type="button" data-action="save-file">Datei speichern</button>
    ${canShare ? `<button class="btn ghost" type="button" data-action="share-file">Teilen</button>` : ''}
    <button class="btn ghost" type="button" data-action="home">Fertig</button>
    <p class="hint">Auf dem iPhone öffnet „Datei speichern“ oft direkt das Teilen-Menü. Wähle dort „In Dateien sichern“.</p>
  </main>`
}

function funkPcLinkHtml(): string {
  const url = state.pcUrl ?? ''
  return `${header()}
  <main class="flow">
    <button class="back" type="button" data-action="home">← Zurück</button>
    <p class="eyebrow">Funkbrücke · PC gefunden</p>
    <h1 class="flow-title">Lokale Seite gefunden.</h1>
    <p class="lead">Öffne die Seite auf deinem PC. Dort kannst du die Datei herunterladen oder eine Datei an den PC senden.</p>
    <div class="url-card"><code>${esc(url)}</code></div>
    <a class="btn primary big" href="${esc(url)}" target="_blank" rel="noopener">Lokale Seite öffnen <span class="btn-arrow">↗</span></a>
    <button class="btn ghost" type="button" data-action="copy-url">Adresse kopieren</button>
    <p id="copy-note" class="hint">Die Seite kommt direkt von deinem PC. Sie braucht kein Internet.</p>
  </main>`
}

export function viewHtml(): string {
  switch (state.view) {
    case 'home':
      return homeHtml()
    case 'send-ready':
      return sendReadyHtml()
    case 'send-stage':
      return sendStageHtml()
    case 'ton-send':
      return toneSendHtml()
    case 'ton-receive':
      return toneReceiveHtml()
    case 'morse-send':
      return state.file ? morseSendHtml() : homeHtml()
    case 'morse-receive':
      return morseReceiveHtml()
    case 'receive-scan':
      return receiveScanHtml()
    case 'receive-done':
      return receiveDoneHtml()
    case 'funk-send-offer':
      return funkSendOfferHtml()
    case 'funk-send-scan':
      return funkSendScanHtml()
    case 'funk-send-transfer':
      return funkTransferHtml('send')
    case 'funk-send-done':
      return funkSendDoneHtml()
    case 'funk-receive-scan':
      return funkReceiveScanHtml()
    case 'funk-receive-answer':
      return funkReceiveAnswerHtml()
    case 'funk-receive-transfer':
      return funkTransferHtml('receive')
    case 'funk-receive-done':
      return funkReceiveDoneHtml()
    case 'funk-pc-link':
      return funkPcLinkHtml()
    case 'pc':
      return pcHtml()
  }
}
