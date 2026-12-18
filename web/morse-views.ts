import {
  encodeMorseMessage,
  MORSE_MAX_TEXT,
  MORSE_SPEEDS,
  MORSE_SPEED_LABELS,
  morseCycleMs,
} from '../src/core/morse'
import { formatDuration } from '../src/core/protocol'
import { banner, header, iconFile } from './chrome'
import { MORSE_BOX_LABELS, MORSE_BOX_SIZES } from './morse'
import { esc, state } from './state'

/** Ungefähre Dauer eines Morse-Durchlaufs (ohne die genauen Bytes, nur mit der Länge). */
export function morseEstimateMs(unitMs: number): number {
  const file = state.file
  if (!file) return 0
  const mime = file.type || (state.morseKind === 'text' ? 'text/plain;charset=utf-8' : 'application/octet-stream')
  const size = state.morseKind === 'text' ? new TextEncoder().encode(state.morseText.trim()).length : file.size
  const encoded = encodeMorseMessage({ kind: state.morseKind, name: file.name, mime, data: new Uint8Array(size) })
  return morseCycleMs(encoded, unitMs)
}

export function iconMorse(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="7" cy="16" r="3.2" fill="currentColor"/><rect x="13.5" y="13" width="15" height="6" rx="3" fill="currentColor"/></svg>`
}

export function morseComposeHtml(): string {
  return `<div class="morse-compose">
                  <label class="morse-compose-label" for="morse-text">Nachricht</label>
                  <textarea id="morse-text" class="morse-text" rows="3" maxlength="${MORSE_MAX_TEXT}" placeholder="Kurze Nachricht eingeben …" spellcheck="false">${esc(state.morseText)}</textarea>
                  <div class="morse-compose-row">
                    <span class="morse-count" id="morse-count">${state.morseText.length} / ${MORSE_MAX_TEXT} Zeichen</span>
                    <button class="btn primary morse-send-btn" type="button" data-action="start-morse-text" ${state.morseText.trim() ? '' : 'disabled'}>Text senden <span class="btn-arrow">→</span></button>
                  </div>
                  <label class="morse-file-pick">
                    <input id="file-input" type="file" hidden>
                    ${iconFile()}
                    <span>Oder kleine Datei wählen (bis 1 KB)</span>
                  </label>
                  <p class="hint">Handy B öffnet Morse → Empfangen. Halte das Kästchen ruhig und gut sichtbar im Kamerabild. Für Texte und kleine Dateien gedacht.</p>
                </div>`
}

export function morseSettingsHtml(estimate: string | null): string {
  return `<div class="tone-speed-box morse-settings">
          <span class="tone-speed-label">Tempo</span>
          <div class="tone-speed-group morse-speed-group" role="group" aria-label="Tempo wählen">
            ${(['slow', 'normal', 'fast'] as const)
              .map(
                (speed) =>
                  `<button class="tone-speed-btn ${state.morseSpeed === speed ? 'active' : ''}" type="button" data-morse-speed="${speed}"><strong>${MORSE_SPEED_LABELS[speed]}</strong><small>Punkt ${MORSE_SPEEDS[speed]} ms</small></button>`,
              )
              .join('')}
          </div>
          <div class="morse-option-row">
            <span class="tone-speed-label">Kästchen</span>
            <div class="morse-chip-group" role="group" aria-label="Kästchengröße">
              ${(['small', 'medium', 'large'] as const)
                .map(
                  (size) =>
                    `<button class="morse-chip ${state.morseSize === size ? 'active' : ''}" type="button" data-morse-size="${size}">${MORSE_BOX_LABELS[size]}</button>`,
                )
                .join('')}
            </div>
          </div>
          <div class="morse-option-row">
            <span class="tone-speed-label">Wiederholen</span>
            <div class="morse-chip-group" role="group" aria-label="Wiederholung">
              <button class="morse-chip ${state.morseRepeat ? 'active' : ''}" type="button" data-morse-repeat="on">Endlos</button>
              <button class="morse-chip ${state.morseRepeat ? '' : 'active'}" type="button" data-morse-repeat="off">Einmal</button>
            </div>
          </div>
          <p class="hint">Ein Durchlauf dauert ca. ${estimate ?? 'einen Moment'}. Der Empfänger erkennt das Tempo selbst und kann jederzeit einsteigen, braucht aber einen vollständigen Durchlauf. Tempo Schnell braucht eine helle, ruhige Kamera mit flüssigem Bild.</p>
        </div>`
}

export function morseSendHtml(): string {
  const file = state.file
  if (!file) return ''
  const unitMs = MORSE_SPEEDS[state.morseSpeed]
  const durationMs = morseEstimateMs(unitMs)
  const speedLabel = MORSE_SPEED_LABELS[state.morseSpeed]
  const sizeLabel = MORSE_BOX_LABELS[state.morseSize]
  return `${header()}
  <main class="stage-view">
    <div class="stage-top">
      <button class="back" type="button" data-action="stop-send">← Beenden</button>
      <span class="mode-chip">Morse</span>
      <span class="stage-file">${esc(file.name)}</span>
    </div>
    <div class="morse-stage" id="stage" data-size="${state.morseSize}" style="--morse-box:${MORSE_BOX_SIZES[state.morseSize]}">
      <div class="morse-box" id="morse-box" role="img" aria-label="Morse-Kästchen"></div>
      <p class="morse-stage-label" id="morse-label">Morse läuft · ${speedLabel}</p>
    </div>
    <div class="stage-info">
      <div class="progress-row"><span id="morse-round">${state.morseRepeat ? 'Runde 1' : 'Einmal'}</span><span id="morse-duration">ca. ${formatDuration(durationMs / 1000)} pro Runde</span></div>
      <div class="bar"><i id="morse-bar"></i></div>
      <div class="stage-controls">
        <button class="chip-btn" id="pause-btn" type="button" data-action="toggle-pause">Pause</button>
        <div class="speed-group" role="group" aria-label="Geschwindigkeit">
          ${(['slow', 'normal', 'fast'] as const)
            .map(
              (speed) =>
                `<button class="speed-btn ${state.morseSpeed === speed ? 'active' : ''}" type="button" data-morse-speed="${speed}">${MORSE_SPEED_LABELS[speed]}</button>`,
            )
            .join('')}
        </div>
        <button class="chip-btn" id="size-btn" type="button" data-action="cycle-morse-size">Kästchen: ${sizeLabel}</button>
        <button class="chip-btn" type="button" data-action="fullscreen">Vollbild</button>
      </div>
      <p class="stage-hint" id="morse-status">${state.morseRepeat ? 'Das Kästchen blinkt gleich los …' : 'Das Kästchen blinkt gleich einmal …'}</p>
      <p class="hint">Handy B: <strong>Empfangen → Morse → Kamera öffnen</strong>. Halte etwa 10–20 cm Abstand und richte das Kästchen auf den Punkt in der Mitte aus. Weiß heißt hell, Schwarz heißt dunkel.</p>
    </div>
  </main>`
}

export function morseReceiveHtml(): string {
  return `${header()}
  <main class="flow scan-flow">
    <div class="scan-top">
      <button class="back" type="button" data-action="home">← Zurück</button>
      <span class="mode-chip">Morse</span>
    </div>
    <h1 class="flow-title">Kamera auf das Kästchen.</h1>
    <p class="lead">Richte die Kamera von Handy B auf das schwarze oder weiße Kästchen von Handy A. Halte etwa 10–20 cm Abstand und beide Geräte ruhig. Der Empfänger findet das blinkende Kästchen selbst.</p>
    ${banner()}
    <div class="camera-frame morse-frame" id="camera-frame">
      <video id="camera-video" playsinline muted></video>
      <div class="morse-target" id="morse-target" aria-hidden="true"><i></i></div>
      <div class="camera-badge" id="camera-badge">Kamera startet …</div>
      <button class="torch-btn" id="torch-btn" type="button" hidden>Licht</button>
    </div>
    <div class="scan-panel">
      <div class="progress-row"><span id="scan-progress">Suche nach dem Startmuster …</span><span id="scan-percent">0 %</span></div>
      <div class="bar"><i id="scan-bar"></i></div>
      <div class="morse-meter" aria-label="Kontrast">
        <span>Kontrast</span>
        <span class="morse-meter-track"><i id="morse-contrast-bar"></i></span>
        <span id="morse-contrast-text" class="morse-meter-text">–</span>
      </div>
      <p id="scan-meta" class="hint">Richte das Kästchen auf den Punkt in der Mitte. Der Empfänger findet es selbst.</p>
      <button class="btn ghost" type="button" data-action="reset-scan">Neu starten</button>
    </div>
    <p class="hint">Tipp: Halte das Kästchen gut sichtbar im Kamerabild. Der Empfänger erkennt das Tempo selbst und sucht das blinkende Kästchen. Wenn lange nichts passiert: Auf Handy A das Tempo „Langsam“ wählen und die Kamera ruhig halten.</p>
  </main>`
}
