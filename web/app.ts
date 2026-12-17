import {
  createTransferFrames,
  decodeFrameText,
  encodeFrameText,
  formatBytes,
  formatDuration,
  FrameCollector,
  type Frame,
  type TransferMeta,
} from '../src/core/protocol'
import { makeQrMatrix } from '../src/core/qr'
import { decodeTurboFromImageData, encodeTurboTiles, TURBO_CHUNK_SIZE } from '../src/core/turbo'
import { renderQrMatrixToCanvas, renderTurboTilesToCanvas } from './render'
import { CameraScanner, cameraErrorMessage } from './scanner'
import {
  acceptAnswer,
  closePeer,
  compressSignal,
  createAnswerSession,
  createOfferSession,
  createSignalFrames,
  decompressSignal,
  receiveFileOverDataChannel,
  sendFileOverDataChannel,
  waitForDataChannelOpen,
  type ReceivedFile,
} from './webrtc'

type Role = 'send' | 'receive'
type Mode = 'light' | 'turbo' | 'funk'
type View =
  | 'home'
  | 'send-ready'
  | 'send-stage'
  | 'receive-scan'
  | 'receive-done'
  | 'funk-send-offer'
  | 'funk-send-scan'
  | 'funk-send-transfer'
  | 'funk-send-done'
  | 'funk-receive-scan'
  | 'funk-receive-answer'
  | 'funk-receive-transfer'
  | 'funk-receive-done'
  | 'funk-pc-link'

interface FunkState {
  pc: RTCPeerConnection | null
  dc: RTCDataChannel | null
  collector: FrameCollector | null
  offerFrames: Uint8Array[] | null
  answerFrames: Uint8Array[] | null
  preparing: boolean
  transferStarted: boolean
  error: string | null
  receivePromise: Promise<ReceivedFile> | null
}

interface AppState {
  role: Role
  mode: Mode
  view: View
  file: File | null
  received: ReceivedFile | null
  error: string | null
  notice: string | null
  frames: Uint8Array[] | null
  frameTotal: number
  fps: number
  paused: boolean
  collector: FrameCollector | null
  receivedFrames: number
  totalFrames: number
  funk: FunkState
  pcUrl: string | null
  transferProgress: number
  transferTotal: number
  transferStatus: string
  stopStage: (() => void) | null
  stopSignal: (() => void) | null
  stopVideo: (() => void) | null
  scanner: CameraScanner | null
  wakeLock: WakeLockSentinel | null
}

const LIGHT_CHUNK = 400
const LIGHT_MAX = 6 * 1024 * 1024
const TURBO_MAX = 16 * 1024 * 1024
const LIGHT_FPS = [4, 8, 12]
const TURBO_FPS = [6, 10, 14]
const SIGNAL_FPS = 6

function emptyFunk(): FunkState {
  return {
    pc: null,
    dc: null,
    collector: null,
    offerFrames: null,
    answerFrames: null,
    preparing: false,
    transferStarted: false,
    error: null,
    receivePromise: null,
  }
}

const state: AppState = {
  role: 'send',
  mode: 'light',
  view: 'home',
  file: null,
  received: null,
  error: null,
  notice: null,
  frames: null,
  frameTotal: 0,
  fps: 8,
  paused: false,
  collector: null,
  receivedFrames: 0,
  totalFrames: 0,
  funk: emptyFunk(),
  pcUrl: null,
  transferProgress: 0,
  transferTotal: 0,
  transferStatus: '',
  stopStage: null,
  stopSignal: null,
  stopVideo: null,
  scanner: null,
  wakeLock: null,
}

const app = document.getElementById('app') as HTMLDivElement

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function $(id: string): HTMLElement | null {
  return document.getElementById(id)
}

function modeLabel(mode: Mode = state.mode): string {
  if (mode === 'light') return 'Licht'
  if (mode === 'turbo') return 'Turbo'
  return 'Funkbrücke'
}

function modeLimit(mode: Mode): number {
  return mode === 'turbo' ? TURBO_MAX : LIGHT_MAX
}

function modeRate(mode: Mode): number {
  return mode === 'turbo' ? 1200 * 10 : LIGHT_CHUNK * 8
}

function brandMark(): string {
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="6" cy="16" r="3.2" fill="currentColor"/><circle cx="26" cy="16" r="3.2" fill="currentColor"/><path d="M10 11h12M10 16h12M10 21h12" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

function iconQr(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="19" y="3" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="3" y="19" width="10" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="2.4"/><rect x="7" y="7" width="2.5" height="2.5" fill="currentColor"/><rect x="23" y="7" width="2.5" height="2.5" fill="currentColor"/><rect x="7" y="23" width="2.5" height="2.5" fill="currentColor"/><path d="M19 19h4v4h-4zM25 19h4v4h-4zM19 25h4v4h-4zM25 25h4v4h-4z" fill="currentColor"/></svg>`
}

function iconTurbo(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="3" width="12" height="12" rx="2" fill="#081018"/><rect x="17" y="3" width="12" height="12" rx="2" fill="#EC2C2C"/><rect x="3" y="17" width="12" height="12" rx="2" fill="#14D0E0"/><rect x="17" y="17" width="12" height="12" rx="2" fill="#F8FAFB" stroke="currentColor" stroke-width="1.5"/></svg>`
}

function iconWifi(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M4 12.5a17 17 0 0 1 24 0M8 17a11 11 0 0 1 16 0M12 21.5a5 5 0 0 1 8 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="16" cy="26" r="2" fill="currentColor"/></svg>`
}

function iconFile(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M8 3h11l6 6v20H8z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M19 3v6h6M12 16h9M12 21h9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`
}

function iconCheck(): string {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 17l7 7L27 8" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`
}

function header(): string {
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

function banner(): string {
  if (state.error) return `<div class="banner error" role="alert">${esc(state.error)}</div>`
  if (state.notice) return `<div class="banner notice">${esc(state.notice)}</div>`
  return ''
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
  const limit = modeLimit(state.mode)
  const limitText = state.mode === 'light' ? 'bis ca. 6 MB' : state.mode === 'turbo' ? 'bis ca. 16 MB' : 'für große Dateien'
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
        <button class="role-btn ${!isSend ? 'active' : ''}" type="button" role="tab" aria-selected="${!isSend}" data-role="receive">
          <span class="role-kicker">Ich möchte</span>
          <strong>Empfangen</strong>
          <small>Code scannen</small>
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
        <button class="mode-card ${state.mode === 'funk' ? 'active' : ''}" type="button" role="radio" aria-checked="${state.mode === 'funk'}" data-mode="funk">
          <span class="mode-icon">${iconWifi()}</span>
          <span class="mode-copy"><strong>Funkbrücke</strong><small>Lokales WLAN · große Dateien</small></span>
          <span class="mode-tag">schnellste</span>
        </button>
      </div>

      <div class="action-area">
        ${
          isSend
            ? `<label class="dropzone" id="dropzone">
                <input id="file-input" type="file" hidden>
                <span class="drop-plus">+</span>
                <span class="drop-copy"><strong>Datei hier ablegen</strong><small>oder tippen zum Auswählen</small></span>
              </label>
              <p class="hint">${
                state.mode === 'funk'
                  ? 'Beide Geräte brauchen dasselbe lokale WLAN oder einen Hotspot. Kein Internet nötig.'
                  : state.mode === 'turbo'
                    ? 'Handy B öffnet Turbo → Empfangen. Die Farbkacheln brauchen eine ruhige, helle Kamera.'
                    : 'Handy B öffnet Licht → Empfangen. Der QR-Code wiederholt sich automatisch.'
              }</p>`
            : `<button class="btn primary big" type="button" data-action="open-scanner">
                <span>Scanner öffnen</span>
                <span class="btn-arrow">→</span>
              </button>
              <p class="hint">${
                state.mode === 'funk'
                  ? 'Scanne den Verbindungscode von Handy A oder den QR-Code im PC-Terminal.'
                  : state.mode === 'turbo'
                    ? 'Richte die Kamera auf die Farbkacheln von Handy A.'
                    : 'Richte die Kamera auf den QR-Code von Handy A oder auf das ASCII-Raster im PC-Terminal.'
              }</p>`
        }
      </div>
    </section>

    <section class="how">
      <div class="how-head">
        <h2>Drei Wege. Ein Prinzip.</h2>
        <p>Die Daten bleiben bei dir. Kein Upload, kein Konto, keine Cloud.</p>
      </div>
      <div class="how-grid">
        <article class="how-card">
          <span class="how-num">01</span>
          <h3>Licht</h3>
          <p>Der Bildschirm zeigt eine Folge von QR-Codes. Die Kamera liest sie. Funktioniert sogar im Flugmodus.</p>
          <span class="how-meta">ca. 3 KB/s · bis 6 MB</span>
        </article>
        <article class="how-card">
          <span class="how-num">02</span>
          <h3>Turbo</h3>
          <p>Ein eigenes Raster aus 5.184 Farbkacheln. Jede Kachel trägt zwei Bit. Die Kamera liest es live oder aus einem Zeitlupen-Video.</p>
          <span class="how-meta">ca. 12 KB/s · bis 16 MB</span>
        </article>
        <article class="how-card">
          <span class="how-num">03</span>
          <h3>Funkbrücke</h3>
          <p>Ein optischer Startcode verbindet beide Geräte. Danach laufen die Daten direkt über euer lokales WLAN.</p>
          <span class="how-meta">viele MB/s · große Dateien</span>
        </article>
      </div>
    </section>

    <footer class="site-footer">
      <p><strong>PC-Terminal:</strong> <code>lichtbruecke send datei</code> zeigt ASCII-QR-Codes. <code>lichtbruecke funk datei</code> startet die lokale Funkbrücke.</p>
      <p class="footer-small">Lichtbrücke 1.0 · läuft offline, sobald die Seite einmal geladen wurde.</p>
    </footer>
  </main>`
}

function sendReadyHtml(): string {
  const file = state.file
  if (!file) return homeHtml()
  const limit = modeLimit(state.mode)
  const tooBig = state.mode !== 'funk' && file.size > limit
  const estimate = state.mode === 'funk' ? null : formatDuration(file.size / modeRate(state.mode))
  const title = state.mode === 'funk' ? 'Bereit für die Funkbrücke.' : state.mode === 'turbo' ? 'Bereit für Turbo.' : 'Bereit für Licht.'
  const startLabel = state.mode === 'funk' ? 'Verbindungscode zeigen' : 'Code starten'
  const steps =
    state.mode === 'funk'
      ? [
          'Beide Handys sind im gleichen WLAN oder Hotspot. Kein Internet nötig.',
          'Tippe auf „Verbindungscode zeigen“. Handy B öffnet Funkbrücke → Empfangen und scannt ihn.',
          'Handy B zeigt einen Antwortcode. Scanne ihn mit diesem Handy.',
        ]
      : [
          `Handy B öffnet Lichtbrücke → Empfangen → ${modeLabel()}.`,
          'Tippe auf „Code starten“ und halte den Bildschirm hell.',
          'Richte die Kamera von Handy B auf den Code. Der Code wiederholt sich automatisch.',
        ]
  return `${header()}
  <main class="flow">
    <button class="back" type="button" data-action="home">← Zurück</button>
    <p class="eyebrow">Senden · ${modeLabel()}</p>
    <h1 class="flow-title">${title}</h1>
    ${banner()}
    <div class="file-card">
      <span class="file-icon">${iconFile()}</span>
      <span class="file-copy"><strong>${esc(file.name)}</strong><small>${formatBytes(file.size)} · ${esc(file.type || 'Datei')}${estimate ? ` · grob ${estimate}` : ''}</small></span>
      <input id="pick-other-input" type="file" hidden>
      <button class="text-btn" type="button" data-action="pick-other">Andere Datei</button>
    </div>
    ${
      tooBig
        ? `<div class="banner error" role="alert">Diese Datei ist mit ${formatBytes(file.size)} zu groß für ${modeLabel()}. Nimm die Funkbrücke. Sie ist für große Dateien gemacht.</div>
           <button class="btn primary big" type="button" data-mode="funk">Funkbrücke verwenden</button>`
        : `<ol class="steps">${steps.map((step) => `<li>${esc(step)}</li>`).join('')}</ol>
           <button class="btn primary big" type="button" data-action="start-send">${startLabel} <span class="btn-arrow">→</span></button>
           <p class="hint">${
             state.mode === 'funk'
               ? 'Der Startcode braucht nur die Kamera. Die Datei selbst läuft danach direkt über das lokale WLAN.'
               : state.mode === 'turbo'
                 ? 'Turbo ist etwa dreimal so schnell wie Licht. Für noch größere Dateien nimm die Funkbrücke.'
                 : 'Licht ist der robusteste Modus. Für große Dateien nimm Turbo oder die Funkbrücke.'
           }</p>`
    }
  </main>`
}

function sendStageHtml(): string {
  const file = state.file
  if (!file) return homeHtml()
  const fpsOptions = state.mode === 'turbo' ? TURBO_FPS : LIGHT_FPS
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

function cameraBlock(guideMode: 'qr' | 'turbo'): string {
  return `<div class="camera-frame" id="camera-frame">
    <video id="camera-video" playsinline muted></video>
    <canvas id="scan-canvas" hidden></canvas>
    <div class="guide ${guideMode}" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
    <div class="camera-badge" id="camera-badge">Kamera startet …</div>
    <button class="torch-btn" id="torch-btn" type="button" hidden>Licht</button>
  </div>`
}

function receiveScanHtml(): string {
  return `${header()}
  <main class="flow scan-flow">
    <div class="scan-top">
      <button class="back" type="button" data-action="home">← Zurück</button>
      <span class="mode-chip">${modeLabel()}</span>
    </div>
    <h1 class="flow-title">${state.mode === 'turbo' ? 'Kamera auf die Farbkacheln.' : 'Kamera auf den QR-Code.'}</h1>
    <p class="lead">Handy A zeigt den Code im Vollbild. Halte beide Bildschirme ruhig und hell.${
      state.mode === 'turbo' ? ' Du kannst auch ein Zeitlupen-Video vom Bildschirm laden.' : ''
    }</p>
    ${banner()}
    ${cameraBlock(state.mode === 'turbo' ? 'turbo' : 'qr')}
    <div class="scan-panel">
      <div class="progress-row"><span id="scan-progress">Noch kein Rahmen</span><span id="scan-percent">0 %</span></div>
      <div class="bar"><i id="scan-bar"></i></div>
      <p id="scan-meta" class="hint">Suche nach dem Startrahmen …</p>
      <button class="btn ghost" type="button" data-action="reset-scan">Neu scannen</button>
    </div>
    ${
      state.mode === 'turbo'
        ? `<label class="btn ghost video-btn">
            <input id="video-input" type="file" accept="video/*" hidden>
            Zeitlupen-Video laden
          </label>
          <p class="hint">Nimm den Turbo-Code mit der Zeitlupen-Kamera deines Handys auf und lade das Video hier. Die App liest es offline Frame für Frame aus.</p>`
        : ''
    }
  </main>`
}

function receiveDoneHtml(): string {
  const received = state.received
  if (!received) return homeHtml()
  const canShare = typeof navigator.share === 'function' && typeof navigator.canShare === 'function'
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

function viewHtml(): string {
  switch (state.view) {
    case 'home':
      return homeHtml()
    case 'send-ready':
      return sendReadyHtml()
    case 'send-stage':
      return sendStageHtml()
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
  }
}

// ---------- Aufräumen ----------

function stopStageLoop(): void {
  state.stopStage?.()
  state.stopStage = null
  releaseWakeLock()
}

function stopSignalLoop(): void {
  state.stopSignal?.()
  state.stopSignal = null
}

function stopCamera(): void {
  state.scanner?.stop()
  state.scanner = null
  state.stopVideo?.()
  state.stopVideo = null
}

function resetFunk(): void {
  stopSignalLoop()
  closePeer(state.funk.pc)
  state.funk = emptyFunk()
}

function cleanupAll(): void {
  stopStageLoop()
  stopSignalLoop()
  stopCamera()
  resetFunk()
}

async function requestWakeLock(): Promise<void> {
  if (state.wakeLock) return
  try {
    const wakeLock = navigator.wakeLock
    if (wakeLock?.request) state.wakeLock = await wakeLock.request('screen')
  } catch {
    // Kein Wachhalten möglich; die Übertragung läuft trotzdem.
  }
}

function releaseWakeLock(): void {
  if (!state.wakeLock) return
  state.wakeLock.release().catch(() => {})
  state.wakeLock = null
}

// ---------- Navigation ----------

function goHome(): void {
  cleanupAll()
  state.view = 'home'
  state.file = null
  state.received = null
  state.error = null
  state.notice = null
  state.frames = null
  state.frameTotal = 0
  state.collector = null
  state.receivedFrames = 0
  state.totalFrames = 0
  state.pcUrl = null
  state.transferProgress = 0
  state.transferTotal = 0
  state.transferStatus = ''
  render()
}

function setRole(role: Role): void {
  state.role = role
  state.error = null
  state.notice = null
  render()
}

function setMode(mode: Mode): void {
  state.mode = mode
  state.error = null
  state.notice = null
  render()
}

function handleFileSelected(file: File | undefined | null): void {
  if (!file) return
  stopStageLoop()
  stopCamera()
  resetFunk()
  state.file = file
  state.error = null
  state.notice = null
  state.view = 'send-ready'
  render()
}

// ---------- Senden: Licht und Turbo ----------

async function startLightOrTurboSend(): Promise<void> {
  const file = state.file
  if (!file) return
  const limit = modeLimit(state.mode)
  if (file.size > limit) {
    state.error = `Diese Datei ist zu groß für ${modeLabel()}. Nimm die Funkbrücke.`
    render()
    return
  }
  stopStageLoop()
  stopCamera()
  resetFunk()
  state.error = null
  state.notice = null
  try {
    const data = new Uint8Array(await file.arrayBuffer())
    const chunkSize = state.mode === 'turbo' ? TURBO_CHUNK_SIZE : LIGHT_CHUNK
    const transfer = createTransferFrames(data, {
      name: file.name,
      mime: file.type || 'application/octet-stream',
      chunkSize,
    })
    state.frames = transfer.frames
    state.frameTotal = transfer.frames.length
    state.fps = state.mode === 'turbo' ? 10 : 8
    state.paused = false
    state.view = 'send-stage'
    render()
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Die Datei konnte nicht vorbereitet werden.'
    render()
  }
}

function updateStageProgress(index: number, total: number): void {
  const frameEl = $('stage-frame')
  const bar = $('stage-bar')
  if (frameEl) frameEl.textContent = `Rahmen ${(index % total) + 1} / ${total}`
  if (bar) bar.style.width = `${(((index % total) + 1) / total) * 100}%`
}

function startStageLoop(): void {
  stopStageLoop()
  const frames = state.frames
  if (!frames || !frames.length) return
  const canvas = $('sender-canvas') as HTMLCanvasElement | null
  if (!canvas) return
  requestWakeLock()
  let index = 0
  let stopped = false
  let timer = 0
  const draw = () => {
    if (stopped) return
    if (!state.paused) {
      const frame = frames[index % frames.length]
      try {
        if (state.mode === 'light') {
          const matrix = makeQrMatrix(encodeFrameText(frame), 'M')
          renderQrMatrixToCanvas(canvas, matrix, { quiet: 4, target: 900 })
        } else {
          renderTurboTilesToCanvas(canvas, encodeTurboTiles(frame), 920)
        }
      } catch {
        // Einen kaputten Rahmen überspringen.
      }
      updateStageProgress(index, frames.length)
      index++
    }
    timer = window.setTimeout(draw, Math.round(1000 / state.fps))
  }
  draw()
  state.stopStage = () => {
    stopped = true
    clearTimeout(timer)
  }
}

function togglePause(): void {
  state.paused = !state.paused
  const button = $('pause-btn')
  if (button) button.textContent = state.paused ? 'Weiter' : 'Pause'
}

function setStageFps(fps: number): void {
  state.fps = fps
  document.querySelectorAll<HTMLElement>('[data-fps]').forEach((button) => {
    button.classList.toggle('active', Number(button.dataset.fps) === fps)
  })
  startStageLoop()
}

function requestFullscreen(): void {
  const stage = $('stage')
  if (stage?.requestFullscreen) stage.requestFullscreen().catch(() => {})
}

// ---------- Empfangen: Licht und Turbo ----------

function startReceiveScan(): void {
  cleanupAll()
  state.collector = new FrameCollector()
  state.receivedFrames = 0
  state.totalFrames = 0
  state.received = null
  state.error = null
  state.notice = null
  state.view = 'receive-scan'
  render()
}

function setCameraBadge(text: string, isError = false): void {
  const badge = $('camera-badge')
  if (!badge) return
  badge.textContent = text
  badge.classList.toggle('error', isError)
}

function setScanNote(text: string): void {
  const note = $('scan-meta')
  if (note) note.textContent = text
}

function updateScanProgress(meta?: TransferMeta): void {
  const progress = $('scan-progress')
  const percent = $('scan-percent')
  const bar = $('scan-bar')
  const note = $('scan-meta')
  if (!meta || !state.totalFrames) {
    if (progress) progress.textContent = 'Noch kein Rahmen'
    if (percent) percent.textContent = '0 %'
    if (bar) bar.style.width = '0%'
    if (note) note.textContent = 'Suche nach dem Startrahmen …'
    return
  }
  const pct = Math.round((state.receivedFrames / state.totalFrames) * 100)
  const missing = Math.max(0, state.totalFrames - state.receivedFrames)
  if (progress) progress.textContent = `Rahmen ${state.receivedFrames} / ${state.totalFrames}`
  if (percent) percent.textContent = `${pct} %`
  if (bar) bar.style.width = `${pct}%`
  if (note) {
    note.textContent =
      missing === 0
        ? `${meta.name} · ${formatBytes(meta.size)} · Datei wird geprüft …`
        : `${meta.name} · ${formatBytes(meta.size)} · ${missing} ${missing === 1 ? 'Rahmen fehlt' : 'Rahmen fehlen'}`
  }
}

function startReceiveScanner(): void {
  stopCamera()
  const video = $('camera-video') as HTMLVideoElement | null
  const canvas = $('scan-canvas') as HTMLCanvasElement | null
  if (!video || !canvas) return
  const scanner = new CameraScanner({
    video,
    canvas,
    mode: state.mode === 'turbo' ? 'turbo' : 'qr',
    onQrText: (text) => handleLightQr(text),
    onFrame: (frame) => handleIncomingFrame(frame),
    fps: 12,
  })
  state.scanner = scanner
  scanner
    .start()
    .then(() => {
      setCameraBadge('Kamera aktiv')
      if (scanner.hasTorch) {
        const torch = $('torch-btn')
        if (torch) torch.hidden = false
      }
    })
    .catch((error) => {
      const message = cameraErrorMessage(error)
      setCameraBadge(message, true)
      setScanNote(message)
    })
}

function handleLightQr(text: string): void {
  if (state.view !== 'receive-scan') return
  const frame = decodeFrameText(text)
  if (!frame) return
  handleIncomingFrame(frame)
}

function handleIncomingFrame(frame: Frame): void {
  if (state.view !== 'receive-scan') return
  if (!state.collector) state.collector = new FrameCollector()
  const result = state.collector.addFrame(frame)
  if (result.status === 'ignored' || result.status === 'duplicate') return
  if (result.status === 'corrupt') {
    state.collector.reset()
    state.receivedFrames = 0
    state.totalFrames = 0
    updateScanProgress()
    setScanNote('Prüfsumme falsch. Der Empfang beginnt neu.')
    return
  }
  state.receivedFrames = result.received
  state.totalFrames = result.total
  updateScanProgress(result.meta ?? state.collector.progress.meta ?? undefined)
  if (result.status === 'complete' && result.meta && result.data) {
    if (result.meta.kind === 'signal') {
      setScanNote('Das ist ein Funkbrücke-Code. Wähle oben den Modus Funkbrücke.')
      state.collector.reset()
      state.receivedFrames = 0
      state.totalFrames = 0
      updateScanProgress()
      return
    }
    const file = new File([result.data as unknown as BlobPart], result.meta.name, { type: result.meta.mime })
    state.received = { file, name: result.meta.name, size: result.meta.size, mime: result.meta.mime }
    stopCamera()
    state.view = 'receive-done'
    render()
  }
}

function resetScan(): void {
  state.collector?.reset()
  state.receivedFrames = 0
  state.totalFrames = 0
  updateScanProgress()
  setScanNote('Suche nach dem Startrahmen …')
}

async function startVideoTurboDecode(file: File): Promise<void> {
  if (state.view !== 'receive-scan' || state.mode !== 'turbo') return
  stopCamera()
  const video = $('camera-video') as HTMLVideoElement | null
  const canvas = $('scan-canvas') as HTMLCanvasElement | null
  if (!video || !canvas) return
  const url = URL.createObjectURL(file)
  let stopped = false
  let raf = 0
  let last = 0
  const cleanup = () => {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(raf)
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
  state.stopVideo = cleanup
  try {
    video.srcObject = null
    video.src = url
    video.muted = true
    video.playsInline = true
    video.loop = false
    setCameraBadge('Video wird gelesen …')
    setScanNote('Video wird Frame für Frame gelesen. Das kann etwas dauern.')
    await video.play()
    const step = () => {
      if (stopped) return
      raf = requestAnimationFrame(step)
      const now = performance.now()
      if (now - last < 30) return
      last = now
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
      const maxWidth = 800
      const scale = Math.min(1, maxWidth / video.videoWidth)
      const width = Math.max(1, Math.round(video.videoWidth * scale))
      const height = Math.max(1, Math.round(video.videoHeight * scale))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(video, 0, 0, width, height)
      try {
        const image = ctx.getImageData(0, 0, width, height)
        const frame = decodeTurboFromImageData(image)
        if (frame) handleIncomingFrame(frame)
      } catch {
        // Nächsten Videoframe versuchen.
      }
    }
    video.addEventListener(
      'ended',
      () => {
        if (stopped) return
        setCameraBadge('Video zu Ende')
        if (state.view === 'receive-scan' && state.totalFrames > 0 && state.receivedFrames < state.totalFrames) {
          setScanNote('Video zu Ende. Es fehlen noch Rahmen. Nimm ein längeres Video auf oder versuche es mit der Kamera.')
        }
      },
      { once: true },
    )
    step()
  } catch (error) {
    cleanup()
    state.stopVideo = null
    setCameraBadge('Video konnte nicht gelesen werden', true)
    setScanNote(error instanceof Error ? error.message : 'Das Video konnte nicht geöffnet werden.')
  }
}

// ---------- Datei speichern und teilen ----------

function downloadFile(file: File): void {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = file.name || 'datei'
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 15000)
}

function saveReceived(): void {
  if (!state.received) return
  downloadFile(state.received.file)
}

async function shareReceived(): Promise<void> {
  if (!state.received) return
  const file = state.received.file
  try {
    if (typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: file.name })
      return
    }
    state.notice = 'Teilen wird von diesem Browser nicht unterstützt. Nutze „Datei speichern“.'
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    state.notice = 'Teilen wurde abgebrochen.'
  }
  render()
}

// ---------- Funkbrücke: Senden ----------

async function startFunkSend(): Promise<void> {
  if (!state.file) return
  stopStageLoop()
  stopCamera()
  resetFunk()
  state.error = null
  state.notice = null
  state.funk.preparing = true
  state.view = 'funk-send-offer'
  render()
  try {
    const session = await createOfferSession()
    if (state.view !== 'funk-send-offer') {
      closePeer(session.pc)
      return
    }
    state.funk.pc = session.pc
    state.funk.dc = session.dc
    const payload = { type: 'offer' as const, sdp: session.sdp }
    const compressed = await compressSignal(payload)
    const signal = createSignalFrames(payload, compressed)
    state.funk.offerFrames = signal.frames
    state.funk.preparing = false
    render()
  } catch (error) {
    state.funk.preparing = false
    state.error = error instanceof Error ? error.message : 'Die Funkbrücke konnte nicht gestartet werden.'
    state.view = 'send-ready'
    resetFunk()
    render()
  }
}

function startSignalLoop(kind: 'offer' | 'answer'): void {
  stopSignalLoop()
  const frames = kind === 'offer' ? state.funk.offerFrames : state.funk.answerFrames
  if (!frames || !frames.length) return
  const canvas = $('signal-canvas') as HTMLCanvasElement | null
  if (!canvas) return
  let index = 0
  let stopped = false
  let timer = 0
  const draw = () => {
    if (stopped) return
    const frame = frames[index % frames.length]
    try {
      const matrix = makeQrMatrix(encodeFrameText(frame), 'M')
      renderQrMatrixToCanvas(canvas, matrix, { quiet: 4, target: 820 })
    } catch {
      // Nächsten Rahmen versuchen.
    }
    const progress = $('signal-progress')
    if (progress) {
      progress.textContent = `${kind === 'offer' ? 'Verbindungscode' : 'Antwortcode'} · Rahmen ${(index % frames.length) + 1} / ${frames.length}`
    }
    index++
    timer = window.setTimeout(draw, Math.round(1000 / SIGNAL_FPS))
  }
  draw()
  state.stopSignal = () => {
    stopped = true
    clearTimeout(timer)
  }
}

function scanFunkAnswer(): void {
  stopSignalLoop()
  state.funk.collector = new FrameCollector()
  state.error = null
  state.view = 'funk-send-scan'
  render()
}

function setFunkScanNote(text: string): void {
  const note = $('funk-scan-note')
  if (note) note.textContent = text
}

function updateFunkScanProgress(received: number, total: number, meta?: TransferMeta): void {
  const progress = $('funk-scan-progress')
  const percent = $('funk-scan-percent')
  const bar = $('funk-scan-bar')
  const note = $('funk-scan-note')
  if (!total) {
    if (progress) progress.textContent = 'Suche nach dem Code …'
    if (percent) percent.textContent = '0 %'
    if (bar) bar.style.width = '0%'
    return
  }
  const pct = Math.round((received / total) * 100)
  if (progress) progress.textContent = `Rahmen ${received} / ${total}`
  if (percent) percent.textContent = `${pct} %`
  if (bar) bar.style.width = `${pct}%`
  if (note && meta) {
    const missing = Math.max(0, total - received)
    note.textContent = missing === 0 ? 'Code vollständig. Verbindung wird aufgebaut …' : `${missing} ${missing === 1 ? 'Rahmen fehlt' : 'Rahmen fehlen'} · Kamera ruhig halten`
  }
}

function startFunkAnswerScanner(): void {
  stopCamera()
  const video = $('camera-video') as HTMLVideoElement | null
  const canvas = $('scan-canvas') as HTMLCanvasElement | null
  if (!video || !canvas) return
  const scanner = new CameraScanner({
    video,
    canvas,
    mode: 'qr',
    onQrText: (text) => handleFunkAnswerQr(text),
    fps: 12,
  })
  state.scanner = scanner
  scanner
    .start()
    .then(() => {
      setCameraBadge('Kamera aktiv')
      if (scanner.hasTorch) {
        const torch = $('torch-btn')
        if (torch) torch.hidden = false
      }
    })
    .catch((error) => {
      const message = cameraErrorMessage(error)
      setCameraBadge(message, true)
      setFunkScanNote(message)
    })
}

async function handleFunkAnswerQr(text: string): Promise<void> {
  if (state.view !== 'funk-send-scan') return
  if (/^https?:\/\//i.test(text)) return
  const frame = decodeFrameText(text)
  if (!frame) return
  if (!state.funk.collector) state.funk.collector = new FrameCollector()
  const result = state.funk.collector.addFrame(frame)
  if (result.status === 'ignored' || result.status === 'duplicate') return
  if (result.status === 'corrupt') {
    state.funk.collector.reset()
    updateFunkScanProgress(0, 0)
    setFunkScanNote('Prüfsumme falsch. Der Empfang beginnt neu.')
    return
  }
  updateFunkScanProgress(result.received, result.total, result.meta)
  if (result.status === 'complete' && result.meta && result.data) {
    if (result.meta.kind !== 'signal' || result.meta.signalType !== 'answer') {
      setFunkScanNote('Das ist kein Antwortcode. Scanne den Code von Handy B.')
      state.funk.collector.reset()
      updateFunkScanProgress(0, 0)
      return
    }
    try {
      const payload = await decompressSignal(result.data)
      if (payload.type !== 'answer') throw new Error('Kein Antwortcode.')
      stopCamera()
      await acceptAnswer(state.funk.pc!, payload.sdp)
      if (state.view !== 'funk-send-scan') return
      state.view = 'funk-send-transfer'
      state.funk.transferStarted = false
      state.transferProgress = 0
      state.transferTotal = state.file?.size ?? 0
      state.transferStatus = 'Verbinde mit Handy B …'
      render()
    } catch (error) {
      state.funk.collector.reset()
      updateFunkScanProgress(0, 0)
      setFunkScanNote(error instanceof Error ? error.message : 'Der Antwortcode war ungültig.')
    }
  }
}

function updateFunkProgress(received: number, total: number, label: string): void {
  const progress = $('funk-progress')
  const percent = $('funk-percent')
  const bar = $('funk-bar')
  const status = $('funk-status')
  const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
  if (progress) progress.textContent = `${label} · ${formatBytes(received)} / ${formatBytes(total)}`
  if (percent) percent.textContent = `${pct} %`
  if (bar) bar.style.width = `${pct}%`
  if (status) status.textContent = total > 0 && received >= total ? 'Warte auf Bestätigung …' : 'Lass beide Bildschirme an.'
}

async function startFunkSendTransfer(): Promise<void> {
  if (state.funk.transferStarted) return
  state.funk.transferStarted = true
  const dc = state.funk.dc
  const file = state.file
  if (!dc || !file) {
    state.funk.error = 'Die Verbindung ist nicht verfügbar.'
    state.view = 'funk-send-done'
    render()
    return
  }
  try {
    await waitForDataChannelOpen(dc)
    if (state.view !== 'funk-send-transfer') return
    state.transferStatus = 'Sende Datei …'
    updateFunkProgress(0, file.size, 'Sende Datei …')
    await sendFileOverDataChannel(dc, file, (sent, total) => {
      state.transferProgress = sent
      state.transferTotal = total
      updateFunkProgress(sent, total, 'Sende Datei …')
    })
    if (state.view !== 'funk-send-transfer') return
    state.view = 'funk-send-done'
    state.funk.error = null
    render()
  } catch (error) {
    if (state.view !== 'funk-send-transfer') return
    state.funk.error = error instanceof Error ? error.message : 'Die Datei konnte nicht gesendet werden.'
    state.view = 'funk-send-done'
    render()
  }
}

function retryFunkSend(): void {
  if (state.file) void startFunkSend()
  else goHome()
}

// ---------- Funkbrücke: Empfangen ----------

function startFunkReceiveScan(): void {
  cleanupAll()
  state.funk.collector = new FrameCollector()
  state.error = null
  state.notice = null
  state.pcUrl = null
  state.view = 'funk-receive-scan'
  render()
}

function startFunkOfferScanner(): void {
  stopCamera()
  const video = $('camera-video') as HTMLVideoElement | null
  const canvas = $('scan-canvas') as HTMLCanvasElement | null
  if (!video || !canvas) return
  const scanner = new CameraScanner({
    video,
    canvas,
    mode: 'qr',
    onQrText: (text) => void handleFunkReceiveQr(text),
    fps: 12,
  })
  state.scanner = scanner
  scanner
    .start()
    .then(() => {
      setCameraBadge('Kamera aktiv')
      if (scanner.hasTorch) {
        const torch = $('torch-btn')
        if (torch) torch.hidden = false
      }
    })
    .catch((error) => {
      const message = cameraErrorMessage(error)
      setCameraBadge(message, true)
      setFunkScanNote(message)
    })
}

function onFunkDataChannel(channel: RTCDataChannel): void {
  state.funk.dc = channel
  channel.binaryType = 'arraybuffer'
  const promise = receiveFileOverDataChannel(channel, (received, total) => {
    state.transferProgress = received
    state.transferTotal = total
    if (state.view === 'funk-receive-answer') {
      state.view = 'funk-receive-transfer'
      render()
    }
    updateFunkProgress(received, total, 'Empfange Datei …')
  })
  state.funk.receivePromise = promise
  channel.addEventListener('open', () => {
    if (state.view === 'funk-receive-answer') {
      state.view = 'funk-receive-transfer'
      state.transferStatus = 'Verbunden. Warte auf Datei …'
      render()
    }
  })
  promise
    .then((result) => {
      if (state.view !== 'funk-receive-transfer' && state.view !== 'funk-receive-answer') return
      state.received = result
      state.funk.error = null
      state.view = 'funk-receive-done'
      render()
    })
    .catch((error) => {
      if (state.view !== 'funk-receive-transfer' && state.view !== 'funk-receive-answer') return
      state.funk.error = error instanceof Error ? error.message : 'Die Datei konnte nicht empfangen werden.'
      state.view = 'funk-receive-done'
      render()
    })
}

async function handleFunkReceiveQr(text: string): Promise<void> {
  if (state.view !== 'funk-receive-scan') return
  if (/^https?:\/\//i.test(text)) {
    stopCamera()
    state.pcUrl = text
    state.view = 'funk-pc-link'
    render()
    return
  }
  const frame = decodeFrameText(text)
  if (!frame) return
  if (!state.funk.collector) state.funk.collector = new FrameCollector()
  const result = state.funk.collector.addFrame(frame)
  if (result.status === 'ignored' || result.status === 'duplicate') return
  if (result.status === 'corrupt') {
    state.funk.collector.reset()
    updateFunkScanProgress(0, 0)
    setFunkScanNote('Prüfsumme falsch. Der Empfang beginnt neu.')
    return
  }
  updateFunkScanProgress(result.received, result.total, result.meta)
  if (result.status === 'complete' && result.meta && result.data) {
    if (result.meta.kind !== 'signal' || result.meta.signalType !== 'offer') {
      setFunkScanNote('Das ist kein Verbindungscode. Scanne den Code von Handy A.')
      state.funk.collector.reset()
      updateFunkScanProgress(0, 0)
      return
    }
    try {
      const payload = await decompressSignal(result.data)
      if (payload.type !== 'offer') throw new Error('Kein Verbindungscode.')
      stopCamera()
      state.funk.preparing = true
      state.view = 'funk-receive-answer'
      render()
      const session = await createAnswerSession(payload.sdp, (channel) => onFunkDataChannel(channel))
      if (state.view !== 'funk-receive-answer') {
        closePeer(session.pc)
        return
      }
      state.funk.pc = session.pc
      const answerPayload = { type: 'answer' as const, sdp: session.sdp }
      const compressed = await compressSignal(answerPayload)
      const signal = createSignalFrames(answerPayload, compressed)
      state.funk.answerFrames = signal.frames
      state.funk.preparing = false
      render()
    } catch (error) {
      state.funk.preparing = false
      state.funk.error = error instanceof Error ? error.message : 'Die Antwort konnte nicht erstellt werden.'
      state.view = 'funk-receive-done'
      render()
    }
  }
}

function retryFunkReceive(): void {
  startFunkReceiveScan()
}

async function copyPcUrl(): Promise<void> {
  if (!state.pcUrl) return
  const note = $('copy-note')
  try {
    await navigator.clipboard.writeText(state.pcUrl)
    if (note) note.textContent = 'Adresse kopiert.'
  } catch {
    if (note) note.textContent = 'Kopieren nicht möglich. Markiere die Adresse von Hand.'
  }
}

// ---------- Ereignisse ----------

function bindView(): void {
  app.querySelectorAll<HTMLElement>('[data-action]').forEach((element) => {
    element.addEventListener('click', () => {
      const action = element.dataset.action
      switch (action) {
        case 'home':
          goHome()
          break
        case 'open-scanner':
          startReceiveScan()
          break
        case 'start-send':
          if (state.mode === 'funk') void startFunkSend()
          else void startLightOrTurboSend()
          break
        case 'pick-other': {
          const input = $('pick-other-input') as HTMLInputElement | null
          input?.click()
          break
        }
        case 'stop-send':
          goHome()
          break
        case 'toggle-pause':
          togglePause()
          break
        case 'fullscreen':
          requestFullscreen()
          break
        case 'reset-scan':
          resetScan()
          break
        case 'save-file':
          saveReceived()
          break
        case 'share-file':
          void shareReceived()
          break
        case 'scan-answer':
          scanFunkAnswer()
          break
        case 'retry-funk-send':
          retryFunkSend()
          break
        case 'retry-funk-receive':
          retryFunkReceive()
          break
        case 'copy-url':
          void copyPcUrl()
          break
      }
    })
  })

  app.querySelectorAll<HTMLElement>('[data-role]').forEach((element) => {
    element.addEventListener('click', () => setRole(element.dataset.role as Role))
  })
  app.querySelectorAll<HTMLElement>('[data-mode]').forEach((element) => {
    element.addEventListener('click', () => setMode(element.dataset.mode as Mode))
  })
  app.querySelectorAll<HTMLElement>('[data-fps]').forEach((element) => {
    element.addEventListener('click', () => setStageFps(Number(element.dataset.fps)))
  })

  const fileInput = $('file-input') as HTMLInputElement | null
  fileInput?.addEventListener('change', () => {
    handleFileSelected(fileInput.files?.[0])
    fileInput.value = ''
  })
  const pickOther = $('pick-other-input') as HTMLInputElement | null
  pickOther?.addEventListener('change', () => {
    handleFileSelected(pickOther.files?.[0])
    pickOther.value = ''
  })
  const videoInput = $('video-input') as HTMLInputElement | null
  videoInput?.addEventListener('change', () => {
    const file = videoInput.files?.[0]
    videoInput.value = ''
    if (file) void startVideoTurboDecode(file)
  })

  const dropzone = $('dropzone')
  if (dropzone) {
    const stop = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }
    dropzone.addEventListener('dragover', (event) => {
      stop(event)
      dropzone.classList.add('dragging')
    })
    dropzone.addEventListener('dragleave', (event) => {
      stop(event)
      dropzone.classList.remove('dragging')
    })
    dropzone.addEventListener('drop', (event) => {
      stop(event)
      dropzone.classList.remove('dragging')
      const file = (event as DragEvent).dataTransfer?.files?.[0]
      handleFileSelected(file)
    })
  }

  const torch = $('torch-btn')
  torch?.addEventListener('click', async () => {
    if (!state.scanner) return
    const on = await state.scanner.toggleTorch()
    torch.textContent = on ? 'Licht aus' : 'Licht'
  })

  const install = $('install-btn')
  install?.addEventListener('click', () => void installApp())
}

function afterRender(): void {
  switch (state.view) {
    case 'send-stage':
      startStageLoop()
      break
    case 'receive-scan':
      startReceiveScanner()
      break
    case 'funk-send-offer':
      if (!state.funk.preparing && state.funk.offerFrames) startSignalLoop('offer')
      break
    case 'funk-send-scan':
      startFunkAnswerScanner()
      break
    case 'funk-send-transfer':
      void startFunkSendTransfer()
      break
    case 'funk-receive-scan':
      startFunkOfferScanner()
      break
    case 'funk-receive-answer':
      if (!state.funk.preparing && state.funk.answerFrames) startSignalLoop('answer')
      break
  }
}

function render(): void {
  app.innerHTML = viewHtml()
  bindView()
  if (deferredPrompt) {
    const button = $('install-btn')
    if (button) button.hidden = false
  }
  afterRender()
}

// ---------- PWA ----------

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  deferredPrompt = event as BeforeInstallPromptEvent
  const button = $('install-btn')
  if (button) button.hidden = false
})

async function installApp(): Promise<void> {
  if (!deferredPrompt) return
  await deferredPrompt.prompt()
  await deferredPrompt.userChoice.catch(() => undefined)
  deferredPrompt = null
  const button = $('install-btn')
  if (button) button.hidden = true
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Ohne Service Worker läuft die Seite weiter, nur nicht offline.
    })
  })
}

render()
