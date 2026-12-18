import {
  encodeMorseMessage,
  encodeMorseText,
  MORSE_MAX_FILE,
  MORSE_MAX_TEXT,
  MORSE_SPEED_LABELS,
  type MorseDecodedMessage,
  type MorseDecoderEvent,
  type MorseEncoded,
} from '../src/core/morse'
import {
  cleanupAll,
  releaseWakeLock,
  render,
  requestWakeLock,
  resetFunk,
  setCameraBadge,
  setScanNote,
  stopCamera,
  stopStageLoop,
  stopTone,
} from './app'
import {
  MORSE_BOX_LABELS,
  MORSE_BOX_SIZES,
  startMorseCamera,
  startMorsePlayback,
  type MorseCameraHandle,
  type MorseCameraLevel,
  type MorseHandle,
  type MorsePlaybackProgress,
} from './morse'
import { $, app, state } from './state'

let morseEncoded: MorseEncoded | null = null
let morsePlayback: MorseHandle | null = null
let morseCamera: MorseCameraHandle | null = null
let morseFinished = false
let morseProgressAt = 0

function stopMorsePlayback(): void {
  morsePlayback?.stop()
  morsePlayback = null
  morseFinished = false
}

function stopMorseCamera(): void {
  morseCamera?.stop()
  morseCamera = null
}

/** Beendet laufende Wiedergabe und Kamera des Morse-Modus. */
export function stopMorse(): void {
  stopMorsePlayback()
  stopMorseCamera()
}

/** Setzt den Morse-Zustand zurück, etwa beim Wechsel zur Startseite. */
export function resetMorse(): void {
  stopMorse()
  morseEncoded = null
  morseFinished = false
}

/** Bereitet Morse auf eine neu gewählte Datei vor. */
export function prepareMorseForFile(): void {
  stopMorsePlayback()
  stopMorseCamera()
  morseEncoded = null
  state.morseKind = 'file'
}

/** Pausiert die Morse-Wiedergabe oder startet sie neu. */
export function toggleMorsePause(): boolean {
  if (state.mode !== 'morse' || state.view !== 'morse-send' || !morsePlayback) return false
  const button = $('pause-btn')
  if (morseFinished) {
    morseFinished = false
    morsePlayback.restart()
    if (button) button.textContent = 'Pause'
    return true
  }
  state.paused = !state.paused
  if (state.paused) morsePlayback.pause()
  else morsePlayback.resume()
  if (button) button.textContent = state.paused ? 'Weiter' : 'Pause'
  return true
}

/** Schaltet die Taschenlampe der Morse-Kamera um, falls vorhanden. */
export async function toggleMorseTorch(): Promise<boolean | null> {
  if (!morseCamera) return null
  return morseCamera.toggleTorch()
}

export function startMorseTextSend(): void {
  const text = state.morseText.trim()
  if (!text) {
    state.error = null
    state.notice = 'Gib zuerst einen Text ein.'
    render()
    return
  }
  if (text.length > MORSE_MAX_TEXT) {
    state.error = `Der Text ist zu lang für Morse (höchstens ${MORSE_MAX_TEXT} Zeichen).`
    state.notice = null
    render()
    return
  }
  stopStageLoop()
  stopCamera()
  stopTone()
  stopMorsePlayback()
  stopMorseCamera()
  resetFunk()
  morseEncoded = null
  state.file = new File([text], 'Nachricht.txt', { type: 'text/plain;charset=utf-8' })
  state.morseKind = 'text'
  state.morseText = text
  state.paused = false
  state.receivedText = null
  state.error = null
  state.notice = null
  state.view = 'send-ready'
  render()
}

export async function startMorseSend(): Promise<void> {
  const file = state.file
  if (!file) return
  if (state.morseKind === 'file' && file.size > MORSE_MAX_FILE) {
    state.error = 'Diese Datei ist zu groß für Morse (höchstens 1 KB). Nimm Licht, Ton oder die Funkbrücke.'
    render()
    return
  }
  if (state.morseKind === 'text' && state.morseText.trim().length > MORSE_MAX_TEXT) {
    state.error = `Der Text ist zu lang für Morse (höchstens ${MORSE_MAX_TEXT} Zeichen).`
    render()
    return
  }
  stopStageLoop()
  stopCamera()
  stopTone()
  stopMorsePlayback()
  stopMorseCamera()
  resetFunk()
  state.error = null
  state.notice = null
  try {
    if (state.morseKind === 'text') {
      morseEncoded = encodeMorseText(state.morseText)
    } else {
      const data = new Uint8Array(await file.arrayBuffer())
      const mime = file.type || 'application/octet-stream'
      morseEncoded = encodeMorseMessage({ kind: 'file', name: file.name, mime, data })
    }
    state.paused = false
    morseFinished = false
    state.view = 'morse-send'
    render()
  } catch (error) {
    morseEncoded = null
    state.error = error instanceof Error ? error.message : 'Die Nachricht konnte nicht vorbereitet werden.'
    render()
  }
}

function updateMorseSendProgress(info: MorsePlaybackProgress): void {
  if (state.view !== 'morse-send') return
  const now = performance.now()
  if (!info.finished && now - morseProgressAt < 90) return
  morseProgressAt = now
  const bar = $('morse-bar')
  if (bar) bar.style.width = `${Math.round(info.fraction * 100)}%`
  const round = $('morse-round')
  const status = $('morse-status')
  const button = $('pause-btn')
  if (info.finished) {
    morseFinished = true
    if (bar) bar.style.width = '100%'
    if (status) status.textContent = 'Fertig. Die Nachricht wurde einmal gesendet.'
    if (button) button.textContent = 'Nochmal senden'
    return
  }
  if (round) round.textContent = state.morseRepeat ? `Runde ${info.cycle}` : 'Einmal'
  if (status) {
    if (!state.morseRepeat) {
      status.textContent = 'Das Kästchen blinkt die Nachricht einmal. Halte die Kamera ruhig.'
    } else {
      status.textContent =
        info.cycle <= 1
          ? 'Das Kästchen blinkt. Lass es laufen, bis Handy B fertig ist.'
          : `Runde ${info.cycle}: Die Nachricht läuft noch einmal. Beende Morse, sobald Handy B fertig ist.`
    }
  }
}

export function startMorsePlaybackStage(): void {
  stopMorsePlayback()
  const box = $('morse-box')
  if (!morseEncoded || !box) return
  morseFinished = false
  morseProgressAt = 0
  const label = $('morse-label')
  if (label) label.textContent = `Morse läuft · ${MORSE_SPEED_LABELS[state.morseSpeed]}`
  const handle = startMorsePlayback({
    encoded: morseEncoded,
    speed: state.morseSpeed,
    repeat: state.morseRepeat,
    box,
    onProgress: updateMorseSendProgress,
  })
  morsePlayback = handle
  requestWakeLock()
  if (state.paused) handle.pause()
}

export function cycleMorseSize(): void {
  const next = state.morseSize === 'large' ? 'medium' : state.morseSize === 'medium' ? 'small' : 'large'
  state.morseSize = next
  const stage = $('stage')
  if (stage) stage.style.setProperty('--morse-box', MORSE_BOX_SIZES[next])
  const button = $('size-btn')
  if (button) button.textContent = `Kästchen: ${MORSE_BOX_LABELS[next]}`
}

export function startMorseReceive(): void {
  cleanupAll()
  state.received = null
  state.receivedText = null
  state.error = null
  state.notice = null
  state.view = 'morse-receive'
  render()
}

function showMorseReceiveError(message: string): void {
  setCameraBadge('Kamera nicht verfügbar', true)
  setScanNote(message)
  const flow = app.querySelector('.flow')
  const frame = app.querySelector('.camera-frame')
  if (!flow || !frame || flow.querySelector('.banner.error')) return
  const box = document.createElement('div')
  box.className = 'banner error'
  box.setAttribute('role', 'alert')
  box.textContent = message
  flow.insertBefore(box, frame)
}

function updateMorseLevel(info: MorseCameraLevel): void {
  if (state.view !== 'morse-receive') return
  const target = $('morse-target')
  target?.classList.toggle('on', info.lit)
  const contrastBar = $('morse-contrast-bar')
  if (contrastBar) contrastBar.style.width = `${Math.min(100, Math.round((info.contrast / 160) * 100))}%`
  const contrastText = $('morse-contrast-text')
  if (contrastText) {
    const contrast = info.contrast
    contrastText.textContent = contrast < 28 ? 'zu wenig' : contrast < 60 ? 'schwach' : contrast < 100 ? 'ok' : 'gut'
  }
  const progress = info.progress
  if (progress.state === 'receiving') {
    const total = progress.totalChars
    const chars = progress.chars
    const bar = $('scan-bar')
    const percent = $('scan-percent')
    const label = $('scan-progress')
    if (total > 0) {
      const fraction = Math.min(1, Math.max(0, chars / total))
      if (bar) bar.style.width = `${Math.round(fraction * 100)}%`
      if (percent) percent.textContent = `${Math.round(fraction * 100)} %`
      if (label) label.textContent = `Zeichen ${Math.min(chars, total)} / ${total}`
    } else if (label) {
      label.textContent = chars > 0 ? `Zeichen ${chars} …` : 'Startmuster erkannt …'
    }
  }
}

function finishMorseReceive(message: MorseDecodedMessage): void {
  stopMorseCamera()
  releaseWakeLock()
  const name = message.kind === 'text' ? 'Nachricht.txt' : message.name
  const mime = message.kind === 'text' ? 'text/plain;charset=utf-8' : message.mime || 'application/octet-stream'
  const file = new File([message.data as unknown as BlobPart], name, { type: mime })
  state.received = { file, name, size: message.size, mime }
  state.receivedText = message.kind === 'text' ? (message.text ?? '') : null
  state.error = null
  state.notice = null
  state.view = 'receive-done'
  render()
}

function handleMorseEvent(event: MorseDecoderEvent): void {
  if (state.view !== 'morse-receive') return
  if (event.type === 'sync') {
    const bar = $('scan-bar')
    if (bar) bar.style.width = '0%'
    const percent = $('scan-percent')
    if (percent) percent.textContent = '0 %'
    const label = $('scan-progress')
    if (label) label.textContent = 'Rahmen beginnt …'
    setScanNote(`Startmuster erkannt. Takt: ${Math.round(event.unitMs)} ms. Der Rahmen wird gelesen …`)
    return
  }
  if (event.type === 'fail') {
    const bar = $('scan-bar')
    if (bar) bar.style.width = '0%'
    const percent = $('scan-percent')
    if (percent) percent.textContent = '0 %'
    const label = $('scan-progress')
    if (label) label.textContent = 'Suche nach dem Startmuster …'
    setScanNote(`${event.reason} Ich warte auf den nächsten Durchlauf.`)
    return
  }
  finishMorseReceive(event.message)
}

export function resetMorseReceive(): void {
  morseCamera?.reset()
  if (morseCamera) setCameraBadge('Kamera aktiv')
  const bar = $('scan-bar')
  if (bar) bar.style.width = '0%'
  const percent = $('scan-percent')
  if (percent) percent.textContent = '0 %'
  const label = $('scan-progress')
  if (label) label.textContent = 'Suche nach dem Startmuster …'
  setScanNote('Richte das Kästchen auf den Punkt in der Mitte. Der Empfänger findet es selbst.')
  $('morse-target')?.classList.remove('on')
}

export async function copyReceivedText(): Promise<void> {
  if (state.receivedText === null) return
  const note = $('copy-note')
  try {
    await navigator.clipboard.writeText(state.receivedText)
    if (note) note.textContent = 'Text kopiert.'
  } catch {
    if (note) note.textContent = 'Kopieren nicht möglich. Markiere den Text von Hand.'
  }
}

export async function startMorseCameraStage(): Promise<void> {
  stopMorseCamera()
  const video = $('camera-video') as HTMLVideoElement | null
  if (!video) return
  try {
    const handle = await startMorseCamera({
      video,
      onEvent: handleMorseEvent,
      onLevel: updateMorseLevel,
      onReady: () => setCameraBadge('Kamera aktiv'),
    })
    if (state.view !== 'morse-receive') {
      handle.stop()
      return
    }
    morseCamera = handle
    if (handle.hasTorch) {
      const torch = $('torch-btn')
      if (torch) torch.hidden = false
    }
    requestWakeLock()
  } catch (error) {
    if (state.view !== 'morse-receive') return
    showMorseReceiveError(error instanceof Error ? error.message : 'Die Kamera konnte nicht geöffnet werden.')
  }
}

/** Verdrahtet Tempo, Größe, Wiederholung und Textfeld der Morse-Ansichten. */
export function bindMorseControls(): void {
  app.querySelectorAll<HTMLElement>('[data-morse-speed]').forEach((element) => {
    element.addEventListener('click', () => {
      const speed = element.dataset.morseSpeed
      if (speed !== 'slow' && speed !== 'normal' && speed !== 'fast') return
      state.morseSpeed = speed
      state.paused = false
      state.error = null
      state.notice = null
      if (state.view === 'send-ready' || state.view === 'morse-send') render()
    })
  })
  app.querySelectorAll<HTMLElement>('[data-morse-size]').forEach((element) => {
    element.addEventListener('click', () => {
      const size = element.dataset.morseSize
      if (size !== 'small' && size !== 'medium' && size !== 'large') return
      state.morseSize = size
      state.error = null
      state.notice = null
      render()
    })
  })
  app.querySelectorAll<HTMLElement>('[data-morse-repeat]').forEach((element) => {
    element.addEventListener('click', () => {
      state.morseRepeat = element.dataset.morseRepeat === 'on'
      state.error = null
      state.notice = null
      render()
    })
  })

  const morseText = $('morse-text') as HTMLTextAreaElement | null
  morseText?.addEventListener('input', () => {
    state.morseText = morseText.value
    const count = $('morse-count')
    if (count) count.textContent = `${morseText.value.length} / ${MORSE_MAX_TEXT} Zeichen`
    const button = app.querySelector<HTMLButtonElement>('[data-action="start-morse-text"]')
    if (button) button.disabled = !morseText.value.trim()
  })
}
