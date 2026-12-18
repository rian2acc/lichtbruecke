import {
  buildFrameSchedule,
  createTransferFrames,
  decodeFrameText,
  encodeFrameText,
  formatBytes,
  FrameCollector,
  type Frame,
  type ScheduledFrame,
  type TransferMeta,
} from '../src/core/protocol'
import { detectPrisma, encodePrismaTiles, PRISMA_CHUNK_SIZE, PRISMA_SCAN_SIDE } from '../src/core/prisma'
import { makeQrMatrix } from '../src/core/qr'
import { SOUND_CHUNK_SIZE } from '../src/core/sound'
import { detectTurbo, encodeTurboTiles, TURBO_CHUNK_SIZE } from '../src/core/turbo'
import { TurboGuide } from './guide'
import {
  bindMorseControls,
  copyReceivedText,
  cycleMorseSize,
  prepareMorseForFile,
  resetMorse,
  resetMorseReceive,
  startMorseCameraStage,
  startMorsePlaybackStage,
  startMorseReceive,
  startMorseSend,
  startMorseTextSend,
  stopMorse,
  toggleMorsePause,
  toggleMorseTorch,
} from './morse-actions'
import { renderPrismaTilesToCanvas, renderQrMatrixToCanvas, renderTurboTilesToCanvas } from './render'
import { CameraScanner, cameraErrorMessage, scanDimensions } from './scanner'
import {
  $,
  app,
  emptyFunk,
  LIGHT_CHUNK,
  modeLabel,
  modeLimit,
  SIGNAL_FPS,
  state,
  type Mode,
  type Role,
} from './state'
import { closeToneContext, createToneContext, startToneCapture, startTonePlayback, type ToneHandle } from './tone'
import { viewHtml } from './views'
import {
  acceptAnswer,
  chooseDataChunkSize,
  closePeer,
  compressSignal,
  createAnswerSession,
  createOfferSession,
  createSignalFrames,
  decompressSignal,
  receiveFileOverDataChannel,
  sendFileOverDataChannel,
  waitForDataChannelOpen,
} from './webrtc'

// ---------- Aufräumen ----------

export function stopStageLoop(): void {
  state.stopStage?.()
  state.stopStage = null
  releaseWakeLock()
}

function stopSignalLoop(): void {
  state.stopSignal?.()
  state.stopSignal = null
  releaseWakeLock()
}

export function stopCamera(): void {
  state.scanner?.stop()
  state.scanner = null
  state.guide?.stop()
  state.guide = null
  state.stopVideo?.()
  state.stopVideo = null
}

function ensureOpticalGuide(): void {
  if ((state.mode !== 'turbo' && state.mode !== 'prisma') || state.view !== 'receive-scan') return
  const canvas = $('guide-canvas') as HTMLCanvasElement | null
  const video = $('camera-video') as HTMLVideoElement | null
  if (!canvas || !video) return
  if (state.guide?.isFor(canvas)) return
  state.guide?.stop()
  state.guide = new TurboGuide(canvas, $('guide-pill'))
}

export function resetFunk(): void {
  stopSignalLoop()
  closePeer(state.funk.pc)
  state.funk = emptyFunk()
}

// ---------- Ton ----------

let toneHandle: ToneHandle | null = null
let toneContext: AudioContext | null = null

export function stopTone(): void {
  toneHandle?.stop()
  toneHandle = null
  if (toneContext) {
    closeToneContext(toneContext)
    toneContext = null
  }
}

function takeToneContext(): AudioContext | null {
  const ctx = toneContext
  toneContext = null
  return ctx
}

export function cleanupAll(): void {
  stopStageLoop()
  stopSignalLoop()
  stopCamera()
  stopTone()
  stopMorse()
  resetFunk()
  state.receivedText = null
}

export async function requestWakeLock(): Promise<void> {
  if (state.wakeLock) return
  try {
    const wakeLock = navigator.wakeLock
    if (wakeLock?.request) state.wakeLock = await wakeLock.request('screen')
  } catch {
    // Kein Wachhalten möglich; die Übertragung läuft trotzdem.
  }
}

export function releaseWakeLock(): void {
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
  state.paused = false
  state.receivedText = null
  resetMorse()
  funkProgressAt = 0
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

function openPc(): void {
  cleanupAll()
  state.error = null
  state.notice = null
  state.view = 'pc'
  render()
}

function handleFileSelected(file: File | undefined | null): void {
  if (!file) return
  stopStageLoop()
  stopCamera()
  stopTone()
  prepareMorseForFile()
  resetFunk()
  state.receivedText = null
  state.paused = false
  state.file = file
  state.error = null
  state.notice = null
  state.view = 'send-ready'
  render()
}

// ---------- Senden: Licht, Turbo und Prisma ----------

async function startOpticalSend(): Promise<void> {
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
    const chunkSize = state.mode === 'prisma' ? PRISMA_CHUNK_SIZE : state.mode === 'turbo' ? TURBO_CHUNK_SIZE : LIGHT_CHUNK
    const transfer = createTransferFrames(data, {
      name: file.name,
      mime: file.type || 'application/octet-stream',
      chunkSize,
    })
    state.frames = buildFrameSchedule(transfer)
    state.frameTotal = transfer.total
    state.fps = state.mode === 'prisma' ? 15 : state.mode === 'turbo' ? 12 : 8
    state.paused = false
    state.view = 'send-stage'
    render()
  } catch (error) {
    state.error = error instanceof Error ? error.message : 'Die Datei konnte nicht vorbereitet werden.'
    render()
  }
}

// ---------- Senden und Empfangen: Ton ----------

async function startToneSend(): Promise<void> {
  const file = state.file
  if (!file) return
  if (file.size > modeLimit('ton')) {
    state.error = 'Diese Datei ist zu groß für Ton. Nimm die Funkbrücke.'
    render()
    return
  }
  stopStageLoop()
  stopCamera()
  stopTone()
  resetFunk()
  state.error = null
  state.notice = null
  // Direkt im Klick anlegen: Browser erlauben Ton erst nach einer Eingabe.
  toneContext = createToneContext()
  try {
    const data = new Uint8Array(await file.arrayBuffer())
    const transfer = createTransferFrames(data, {
      name: file.name,
      mime: file.type || 'application/octet-stream',
      chunkSize: SOUND_CHUNK_SIZE,
    })
    state.frames = buildFrameSchedule(transfer)
    state.frameTotal = transfer.total
    state.paused = false
    state.view = 'ton-send'
    render()
  } catch (error) {
    stopTone()
    state.error = error instanceof Error ? error.message : 'Die Datei konnte nicht vorbereitet werden.'
    state.view = 'send-ready'
    render()
  }
}

function updateToneSendProgress(info: { dataIndex: number | null; cycle: number }): void {
  if (state.view !== 'ton-send') return
  const frameEl = $('tone-frame')
  const bar = $('tone-bar')
  const status = $('tone-status')
  if (info.dataIndex === null) {
    if (frameEl) frameEl.textContent = 'Startrahmen'
  } else {
    const total = state.frameTotal
    if (frameEl) frameEl.textContent = `Rahmen ${info.dataIndex + 1} / ${total}`
    if (bar) bar.style.width = `${((info.dataIndex + 1) / total) * 100}%`
  }
  if (status) {
    status.textContent =
      info.cycle <= 1
        ? 'Der Ton läuft. Lass ihn laufen, bis Handy B fertig ist.'
        : `Runde ${info.cycle}: Alle Rahmen laufen noch einmal. Beende den Ton, sobald Handy B fertig ist.`
  }
}

async function startTonePlaybackStage(): Promise<void> {
  const frames = state.frames
  if (!frames || !frames.length) return
  try {
    const handle = await startTonePlayback({
      frames,
      speed: state.toneSpeed,
      context: takeToneContext(),
      onProgress: updateToneSendProgress,
    })
    if (state.view !== 'ton-send') {
      handle.stop()
      return
    }
    toneHandle?.stop()
    toneHandle = handle
    requestWakeLock()
    if (state.paused) handle.pause()
  } catch (error) {
    stopTone()
    state.error = error instanceof Error ? error.message : 'Der Ton konnte nicht starten.'
    state.view = 'send-ready'
    render()
  }
}

function startToneReceive(): void {
  cleanupAll()
  state.collector = new FrameCollector()
  state.receivedFrames = 0
  state.totalFrames = 0
  state.received = null
  state.receivedText = null
  state.error = null
  state.notice = null
  // Direkt im Klick anlegen, damit der Browser den Ton freigibt.
  toneContext = createToneContext()
  state.view = 'ton-receive'
  render()
}

function showToneReceiveError(message: string): void {
  setCameraBadge('Mikrofon nicht verfügbar', true)
  setScanNote(message)
  const flow = app.querySelector('.flow')
  const listen = app.querySelector('.tone-listen')
  if (!flow || !listen || flow.querySelector('.banner.error')) return
  const box = document.createElement('div')
  box.className = 'banner error'
  box.setAttribute('role', 'alert')
  box.textContent = message
  flow.insertBefore(box, listen)
}

async function startToneListening(): Promise<void> {
  try {
    const handle = await startToneCapture({
      context: takeToneContext(),
      onFrame: (frame) => handleIncomingFrame(frame),
      onReady: () => setCameraBadge('Mikrofon aktiv'),
    })
    if (state.view !== 'ton-receive') {
      handle.stop()
      return
    }
    toneHandle = handle
    requestWakeLock()
  } catch (error) {
    if (state.view !== 'ton-receive') return
    showToneReceiveError(error instanceof Error ? error.message : 'Das Mikrofon konnte nicht geöffnet werden.')
  }
}

function updateStageProgress(entry: ScheduledFrame): void {
  const frameEl = $('stage-frame')
  const bar = $('stage-bar')
  if (entry.dataIndex === null) {
    if (frameEl) frameEl.textContent = 'Startrahmen'
    return
  }
  const total = state.frameTotal
  if (frameEl) frameEl.textContent = `Rahmen ${entry.dataIndex + 1} / ${total}`
  if (bar) bar.style.width = `${((entry.dataIndex + 1) / total) * 100}%`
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
  let nextAt = performance.now()
  const draw = () => {
    if (stopped) return
    if (!state.paused) {
      const entry = frames[index % frames.length]
      try {
        if (state.mode === 'light') {
          const matrix = makeQrMatrix(encodeFrameText(entry.frame), 'M')
          renderQrMatrixToCanvas(canvas, matrix, { quiet: 4, target: 900 })
        } else if (state.mode === 'turbo') {
          renderTurboTilesToCanvas(canvas, encodeTurboTiles(entry.frame), 920)
        } else {
          renderPrismaTilesToCanvas(canvas, encodePrismaTiles(entry.frame), 1088)
        }
      } catch {
        // Einen kaputten Rahmen überspringen.
      }
      updateStageProgress(entry)
      index++
    }
    // Feste Taktung: kleine Zeichenzeiten werden ausgeglichen, ohne zu hetzen.
    const now = performance.now()
    nextAt = Math.max(nextAt + 1000 / state.fps, now)
    timer = window.setTimeout(draw, Math.max(0, nextAt - now))
  }
  draw()
  state.stopStage = () => {
    stopped = true
    clearTimeout(timer)
  }
}

function togglePause(): void {
  if (toggleMorsePause()) return
  const button = $('pause-btn')
  state.paused = !state.paused
  if (button) button.textContent = state.paused ? 'Weiter' : 'Pause'
  if (state.mode === 'ton' && toneHandle) {
    if (state.paused) toneHandle.pause()
    else toneHandle.resume()
  }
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

// ---------- Empfangen: Licht, Turbo und Prisma ----------

function startReceiveScan(): void {
  if (state.mode === 'ton') {
    startToneReceive()
    return
  }
  if (state.mode === 'morse') {
    startMorseReceive()
    return
  }
  cleanupAll()
  state.collector = new FrameCollector()
  state.receivedFrames = 0
  state.totalFrames = 0
  state.received = null
  state.receivedText = null
  state.error = null
  state.notice = null
  state.view = 'receive-scan'
  render()
}

export function setCameraBadge(text: string, isError = false): void {
  const badge = $('camera-badge')
  if (!badge) return
  badge.textContent = text
  badge.classList.toggle('error', isError)
}

export function setScanNote(text: string): void {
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
  if (state.mode !== 'light') ensureOpticalGuide()
  const scannerMode: 'qr' | 'turbo' | 'prisma' = state.mode === 'light' ? 'qr' : state.mode === 'turbo' ? 'turbo' : 'prisma'
  const scanner = new CameraScanner({
    video,
    canvas,
    mode: scannerMode,
    onQrText: (text) => handleLightQr(text),
    onFrame: (frame) => handleIncomingFrame(frame),
    onTurboGuide: (update) => state.guide?.update(update),
    // Turbo und Prisma sind schnell genug für viele Bilder pro Sekunde. Bei QR bremst jsQR selbst.
    fps: state.mode === 'light' ? 14 : state.mode === 'turbo' ? 24 : 20,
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
  if (state.view !== 'receive-scan' && state.view !== 'ton-receive') return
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
    state.receivedText = null
    if (state.view === 'ton-receive') {
      stopTone()
      releaseWakeLock()
    } else {
      stopCamera()
    }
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

async function startVideoOpticalDecode(file: File): Promise<void> {
  if (state.view !== 'receive-scan' || (state.mode !== 'turbo' && state.mode !== 'prisma')) return
  stopCamera()
  const video = $('camera-video') as HTMLVideoElement | null
  const canvas = $('scan-canvas') as HTMLCanvasElement | null
  if (!video || !canvas) return
  ensureOpticalGuide()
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
      if (now - last < 24) return
      last = now
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
      const scanSide = state.mode === 'prisma' ? PRISMA_SCAN_SIDE : undefined
      const { width, height } = scanDimensions(video.videoWidth, video.videoHeight, scanSide)
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(video, 0, 0, width, height)
      try {
        const image = ctx.getImageData(0, 0, width, height)
        const detection = state.mode === 'prisma' ? detectPrisma(image) : detectTurbo(image)
        state.guide?.update({
          corners: detection.corners,
          frameOk: detection.frame !== null,
          imageWidth: width,
          imageHeight: height,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
        })
        if (detection.frame) handleIncomingFrame(detection.frame)
      } catch {
        // Nächsten Videoframe versuchen.
      }
    }
    video.addEventListener(
      'ended',
      () => {
        if (stopped) return
        setCameraBadge('Video zu Ende')
        state.guide?.update({ corners: null, frameOk: false, imageWidth: 0, imageHeight: 0, videoWidth: 0, videoHeight: 0 })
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
  requestWakeLock()
  let index = 0
  let stopped = false
  let timer = 0
  let nextAt = performance.now()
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
    const now = performance.now()
    nextAt = Math.max(nextAt + 1000 / SIGNAL_FPS, now)
    timer = window.setTimeout(draw, Math.max(0, nextAt - now))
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

function showFunkOfferAgain(): void {
  stopCamera()
  state.funk.collector = null
  state.error = null
  state.view = 'funk-send-offer'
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
    fps: 14,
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

let funkProgressAt = 0

function updateFunkProgress(received: number, total: number, label: string): void {
  const now = performance.now()
  // Bei großen Dateien kommen viele kleine Fortschritte an. Das DOM braucht nur etwa 15 pro Sekunde.
  if (received < total && now - funkProgressAt < 66) return
  funkProgressAt = now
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
    const chunkSize = chooseDataChunkSize(state.funk.pc)
    await sendFileOverDataChannel(
      dc,
      file,
      (sent, total) => {
        state.transferProgress = sent
        state.transferTotal = total
        updateFunkProgress(sent, total, 'Sende Datei …')
      },
      { chunkSize },
    )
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
    fps: 14,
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
          else if (state.mode === 'ton') void startToneSend()
          else if (state.mode === 'morse') void startMorseSend()
          else void startOpticalSend()
          break
        case 'start-morse-text':
          startMorseTextSend()
          break
        case 'pick-other': {
          if (state.mode === 'morse' && state.morseKind === 'text') {
            goHome()
            break
          }
          const input = $('pick-other-input') as HTMLInputElement | null
          input?.click()
          break
        }
        case 'cycle-morse-size':
          cycleMorseSize()
          break
        case 'copy-text':
          void copyReceivedText()
          break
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
          if (state.mode === 'ton' && state.view === 'ton-receive') startToneReceive()
          else if (state.mode === 'morse' && state.view === 'morse-receive') resetMorseReceive()
          else resetScan()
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
        case 'show-offer':
          showFunkOfferAgain()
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
        case 'open-pc':
          openPc()
          break
      }
    })
  })

  app.querySelectorAll<HTMLElement>('[data-role]').forEach((element) => {
    element.addEventListener('click', () => {
      const role = element.dataset.role
      if (role === 'send' || role === 'receive') setRole(role as Role)
    })
  })
  app.querySelectorAll<HTMLElement>('[data-mode]').forEach((element) => {
    element.addEventListener('click', () => setMode(element.dataset.mode as Mode))
  })
  app.querySelectorAll<HTMLElement>('[data-fps]').forEach((element) => {
    element.addEventListener('click', () => setStageFps(Number(element.dataset.fps)))
  })
  app.querySelectorAll<HTMLElement>('[data-tone-speed]').forEach((element) => {
    element.addEventListener('click', () => {
      const speed = element.dataset.toneSpeed
      if (speed !== 'fast' && speed !== 'safe') return
      state.toneSpeed = speed
      state.error = null
      state.notice = null
      render()
    })
  })
  bindMorseControls()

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
    if (file) void startVideoOpticalDecode(file)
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
    const morseOn = await toggleMorseTorch()
    let on: boolean | null = null
    if (morseOn !== null) on = morseOn
    else if (state.scanner) on = await state.scanner.toggleTorch()
    if (on === null) return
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
    case 'ton-send':
      void startTonePlaybackStage()
      break
    case 'ton-receive':
      void startToneListening()
      break
    case 'morse-send':
      startMorsePlaybackStage()
      break
    case 'morse-receive':
      void startMorseCameraStage()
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

export function render(): void {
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
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {
      // Ohne Service Worker läuft die Seite weiter, nur nicht offline.
    })
  })
}

render()
