import {
  buildMorseSegments,
  MORSE_SPEEDS,
  MorseDecoder,
  type MorseDecoderEvent,
  type MorseDecoderProgress,
  type MorseEncoded,
  type MorseSpeed,
} from '../src/core/morse'
import { MorseRoi } from '../src/core/morse-roi'
import { cameraErrorMessage } from './scanner'

export type MorseBoxSize = 'small' | 'medium' | 'large'

/** Kantenlänge des Kästchens auf dem Bildschirm. */
export const MORSE_BOX_SIZES: Record<MorseBoxSize, string> = {
  small: '44vmin',
  medium: '58vmin',
  large: '72vmin',
}

export const MORSE_BOX_LABELS: Record<MorseBoxSize, string> = {
  small: 'Klein',
  medium: 'Mittel',
  large: 'Groß',
}

export interface MorseHandle {
  pause(): void
  resume(): void
  restart(): void
  stop(): void
}

// ---------- Sender: Kästchen blinkt ----------

export interface MorsePlaybackProgress {
  cycle: number
  /** Fortschritt in der laufenden Runde, 0 bis 1. */
  fraction: number
  finished: boolean
}

export interface MorsePlaybackOptions {
  encoded: Pick<MorseEncoded, 'words'>
  speed: MorseSpeed
  repeat: boolean
  box: HTMLElement | null
  onProgress: (info: MorsePlaybackProgress) => void
}

/**
 * Spielt die Helligkeitsfolge auf dem Kästchen ab: Es leuchtet weiß für Punkt
 * und Strich und bleibt dazwischen schwarz. Die Zeitsteuerung arbeitet mit
 * performance.now(), damit die Abstände auch über längere Läufe genau bleiben.
 */
export function startMorsePlayback(options: MorsePlaybackOptions): MorseHandle {
  const unitMs = MORSE_SPEEDS[options.speed]
  const segments = buildMorseSegments(options.encoded, unitMs)
  let totalMs = 0
  for (const segment of segments) totalMs += segment.ms
  const box = options.box
  const setOn = (on: boolean) => box?.classList.toggle('on', on)

  let stopped = false
  let paused = false
  let finished = false
  let index = 0
  let cycle = 1
  let nextAt = 0
  let cycleStartAt = 0
  let tickTimer = 0
  let progressTimer = 0

  const reportProgress = () => {
    if (stopped || paused) return
    if (finished) {
      options.onProgress({ cycle, fraction: 1, finished: true })
      return
    }
    const now = performance.now()
    const elapsed = Math.max(0, now - cycleStartAt)
    const fraction = Math.min(1, Math.max(0, elapsed / totalMs))
    options.onProgress({ cycle, fraction, finished: false })
  }

  const ensureProgressTimer = () => {
    if (progressTimer) return
    progressTimer = window.setInterval(reportProgress, 110)
  }

  const scheduleNext = () => {
    if (stopped || paused) return
    let now = performance.now()
    // War der Tab im Hintergrund, nicht mehrere Segmente auf einmal nachholen.
    if (nextAt < now - 150) nextAt = now + 5
    if (index >= segments.length) {
      if (!options.repeat) {
        finished = true
        setOn(false)
        clearTimeout(tickTimer)
        tickTimer = 0
        if (progressTimer) {
          clearInterval(progressTimer)
          progressTimer = 0
        }
        options.onProgress({ cycle, fraction: 1, finished: true })
        return
      }
      index = 0
      cycle++
      cycleStartAt = nextAt
    }
    if (index === 0) cycleStartAt = nextAt
    const segment = segments[index]
    setOn(segment.on)
    nextAt += segment.ms
    index++
    now = performance.now()
    tickTimer = window.setTimeout(scheduleNext, Math.max(0, nextAt - now))
  }

  const begin = (delayMs: number) => {
    clearTimeout(tickTimer)
    setOn(false)
    cycleStartAt = performance.now() + delayMs
    tickTimer = window.setTimeout(() => {
      if (stopped || paused) return
      nextAt = performance.now()
      cycleStartAt = nextAt
      scheduleNext()
    }, delayMs)
  }

  ensureProgressTimer()
  begin(200)

  return {
    pause() {
      if (stopped || paused || finished) return
      paused = true
      clearTimeout(tickTimer)
      tickTimer = 0
      setOn(false)
    },
    resume() {
      if (stopped || !paused) return
      paused = false
      finished = false
      // Nach einer Pause von vorn beginnen, damit der Empfänger das Startmuster bekommt.
      index = 0
      if (!progressTimer) ensureProgressTimer()
      begin(150)
    },
    restart() {
      if (stopped) return
      paused = false
      finished = false
      index = 0
      cycle = 1
      if (!progressTimer) ensureProgressTimer()
      begin(150)
    },
    stop() {
      stopped = true
      paused = true
      clearTimeout(tickTimer)
      tickTimer = 0
      if (progressTimer) clearInterval(progressTimer)
      progressTimer = 0
      setOn(false)
    },
  }
}

// ---------- Empfänger: Kamera liest die Bildmitte ----------

export interface MorseCameraLevel {
  lit: boolean
  contrast: number
  luma: number
  progress: MorseDecoderProgress
}

export interface MorseCameraOptions {
  video: HTMLVideoElement
  onEvent: (event: MorseDecoderEvent) => void
  onLevel?: (info: MorseCameraLevel) => void
  onReady?: () => void
}

export interface MorseCameraHandle {
  readonly hasTorch: boolean
  readonly torch: boolean
  toggleTorch(): Promise<boolean>
  reset(): void
  stop(): void
}

/** Kleines Bild für die Helligkeitsmessung. */
const SAMPLE_WIDTH = 48
const SAMPLE_HEIGHT = 36
/** Raster, in dem das blinkende Kästchen gesucht wird. */
const ROI_COLS = 8
const ROI_ROWS = 6
const CELL_WIDTH = SAMPLE_WIDTH / ROI_COLS
const CELL_HEIGHT = SAMPLE_HEIGHT / ROI_ROWS

export async function startMorseCamera(options: MorseCameraOptions): Promise<MorseCameraHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Dieser Browser erlaubt keinen Kamerazugriff. Öffne die Seite über HTTPS.')
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 30 },
      },
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'OverconstrainedError') {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true })
      } catch (fallbackError) {
        throw new Error(cameraErrorMessage(fallbackError))
      }
    } else {
      throw new Error(cameraErrorMessage(error))
    }
  }

  const video = options.video
  const stopStream = () => {
    for (const track of stream.getTracks()) track.stop()
  }
  try {
    video.srcObject = stream
    video.muted = true
    video.playsInline = true
    video.setAttribute('playsinline', '')
    await video.play()
  } catch (error) {
    stopStream()
    video.srcObject = null
    throw new Error(error instanceof Error ? error.message : 'Die Kamera konnte nicht gestartet werden.')
  }

  let torchSupported = false
  let torchOn = false
  const track = stream.getVideoTracks()[0]
  try {
    const capabilities = track.getCapabilities?.() as { torch?: boolean; focusMode?: string[] } | undefined
    torchSupported = Boolean(capabilities?.torch)
    if (!capabilities?.focusMode || capabilities.focusMode.includes('continuous')) {
      await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as unknown as MediaTrackConstraints)
    }
  } catch {
    // Ohne Dauerfokus und Blitz geht es auch.
  }

  const canvas = document.createElement('canvas')
  canvas.width = SAMPLE_WIDTH
  canvas.height = SAMPLE_HEIGHT
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const decoder = new MorseDecoder()
  const roi = new MorseRoi(ROI_COLS, ROI_ROWS)
  const cellMeans = new Float32Array(ROI_COLS * ROI_ROWS)
  let raf = 0
  let running = true
  let firstFrame = true
  let lastLevelAt = 0
  let roiLocked = false

  const sample = () => {
    if (!running) return
    raf = requestAnimationFrame(sample)
    if (!ctx) return
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
    try {
      ctx.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
    } catch {
      return
    }
    let image: ImageData
    try {
      image = ctx.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
    } catch {
      return
    }
    // Helligkeit pro Rasterzelle. Der Empfänger sucht selbst die Zellen, die blinken.
    const data = image.data
    cellMeans.fill(0)
    for (let y = 0; y < SAMPLE_HEIGHT; y++) {
      const row = Math.floor(y / CELL_HEIGHT)
      for (let x = 0; x < SAMPLE_WIDTH; x++) {
        const offset = (y * SAMPLE_WIDTH + x) * 4
        const value = data[offset] * 0.299 + data[offset + 1] * 0.587 + data[offset + 2] * 0.114
        cellMeans[row * ROI_COLS + Math.floor(x / CELL_WIDTH)] += value
      }
    }
    const cellPixels = CELL_WIDTH * CELL_HEIGHT
    for (let i = 0; i < cellMeans.length; i++) cellMeans[i] /= cellPixels
    const now = performance.now()
    const luma = roi.update(now, cellMeans).luma
    const event = decoder.pushSample(now, luma)
    const receiving = decoder.progress.state === 'receiving'
    if (receiving && !roiLocked) {
      roi.lock()
      roiLocked = true
    } else if (!receiving && roiLocked) {
      roi.unlock()
      roiLocked = false
    }
    if (firstFrame) {
      firstFrame = false
      options.onReady?.()
    }
    if (event) options.onEvent(event)
    if (!running) return
    if (options.onLevel && now - lastLevelAt >= 60) {
      lastLevelAt = now
      const progress = decoder.progress
      options.onLevel({ lit: progress.lit, contrast: progress.contrast, luma, progress })
    }
  }
  raf = requestAnimationFrame(sample)

  return {
    get hasTorch() {
      return torchSupported
    },
    get torch() {
      return torchOn
    },
    async toggleTorch() {
      if (!torchSupported) return false
      const next = !torchOn
      try {
        await track.applyConstraints({ advanced: [{ torch: next }] } as unknown as MediaTrackConstraints)
        torchOn = next
      } catch {
        torchOn = false
      }
      return torchOn
    },
    reset() {
      decoder.reset()
      roi.reset()
      roiLocked = false
      firstFrame = true
    },
    stop() {
      if (!running) return
      running = false
      if (raf) cancelAnimationFrame(raf)
      raf = 0
      stopStream()
      video.srcObject = null
      torchOn = false
    },
  }
}
