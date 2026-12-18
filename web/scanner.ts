import jsQR from 'jsqr'
import { detectPrisma, PRISMA_SCAN_SIDE } from '../src/core/prisma'
import type { Frame } from '../src/core/protocol'
import { detectTurbo, type TurboCorners } from '../src/core/turbo'

export type ScanMode = 'qr' | 'turbo' | 'prisma'

/** Die längere Bildseite wird auf höchstens so viele Pixel verkleinert. */
const MAX_SCAN_SIDE = 1024

/** Bildgröße für die Erkennung: scharf genug für große Codes, klein genug für flüssiges Lesen. */
export function scanDimensions(
  videoWidth: number,
  videoHeight: number,
  maxSide = MAX_SCAN_SIDE,
): { width: number; height: number } {
  const longest = Math.max(videoWidth, videoHeight)
  const scale = Math.min(1, maxSide / longest)
  return {
    width: Math.max(1, Math.round(videoWidth * scale)),
    height: Math.max(1, Math.round(videoHeight * scale)),
  }
}

export interface TurboGuideUpdate {
  corners: TurboCorners | null
  frameOk: boolean
  imageWidth: number
  imageHeight: number
  videoWidth: number
  videoHeight: number
}

export interface CameraScannerOptions {
  video: HTMLVideoElement
  canvas: HTMLCanvasElement
  mode: ScanMode
  onQrText?: (text: string) => void
  onFrame?: (frame: Frame) => void
  onTurboGuide?: (update: TurboGuideUpdate) => void
  fps?: number
}

export class CameraScanner {
  private readonly video: HTMLVideoElement
  private readonly canvas: HTMLCanvasElement
  private readonly mode: ScanMode
  private readonly onQrText?: (text: string) => void
  private readonly onFrame?: (frame: Frame) => void
  private readonly onTurboGuide?: (update: TurboGuideUpdate) => void
  private readonly fps: number
  private stream: MediaStream | null = null
  private raf = 0
  private running = false
  private lastDecode = 0
  private torchOn = false
  private torchSupported = false
  private ctx: CanvasRenderingContext2D | null = null

  constructor(options: CameraScannerOptions) {
    this.video = options.video
    this.canvas = options.canvas
    this.mode = options.mode
    this.onQrText = options.onQrText
    this.onFrame = options.onFrame
    this.onTurboGuide = options.onTurboGuide
    this.fps = options.fps ?? 12
  }

  get hasTorch(): boolean {
    return this.torchSupported
  }

  get torch(): boolean {
    return this.torchOn
  }

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Dieser Browser erlaubt keinen Kamerazugriff. Öffne die Seite über HTTPS.')
    }
    let stream: MediaStream
    // Prisma braucht für das dichte Raster mehr Pixel als QR und Turbo.
    const highResolution = this.mode === 'prisma'
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: highResolution ? 1920 : 1280 },
          height: { ideal: highResolution ? 1080 : 720 },
          frameRate: { ideal: 30 },
        },
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === 'OverconstrainedError') {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true })
      } else {
        throw error
      }
    }
    this.stream = stream
    this.video.srcObject = stream
    this.video.muted = true
    this.video.playsInline = true
    this.video.setAttribute('playsinline', '')
    await this.video.play()
    const track = stream.getVideoTracks()[0]
    try {
      const capabilities = track.getCapabilities?.() as { torch?: boolean; focusMode?: string[] } | undefined
      this.torchSupported = Boolean(capabilities?.torch)
      // Dauerfokus hält den Code scharf, wenn sich der Abstand ändert.
      if (!capabilities?.focusMode || capabilities.focusMode.includes('continuous')) {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] } as unknown as MediaTrackConstraints)
      }
    } catch {
      // Ohne Dauerfokus geht es auch; der Browser stellt dann selbst scharf.
    }
    this.running = true
    this.lastDecode = 0
    this.loop()
  }

  stop(): void {
    this.running = false
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop()
      this.stream = null
    }
    this.video.srcObject = null
    this.torchOn = false
  }

  async toggleTorch(): Promise<boolean> {
    if (!this.torchSupported || !this.stream) return false
    const track = this.stream.getVideoTracks()[0]
    const next = !this.torchOn
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] } as unknown as MediaTrackConstraints)
      this.torchOn = next
    } catch {
      this.torchOn = false
    }
    return this.torchOn
  }

  private loop = (): void => {
    if (!this.running) return
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    if (now - this.lastDecode < 1000 / this.fps) return
    this.lastDecode = now
    const video = this.video
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
    const scanSide = this.mode === 'prisma' ? PRISMA_SCAN_SIDE : MAX_SCAN_SIDE
    const { width, height } = scanDimensions(video.videoWidth, video.videoHeight, scanSide)
    if (this.canvas.width !== width) this.canvas.width = width
    if (this.canvas.height !== height) this.canvas.height = height
    const ctx = this.ctx ?? (this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }))
    if (!ctx) return
    ctx.drawImage(video, 0, 0, width, height)
    let image: ImageData
    try {
      image = ctx.getImageData(0, 0, width, height)
    } catch {
      return
    }
    if (this.mode === 'qr') {
      try {
        // Der Sender zeigt immer dunkle Module auf hellem Grund. Das spart den zweiten Versuch.
        const result = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
        if (result?.data) this.onQrText?.(result.data)
      } catch {
        // Ein kaputtes Kamerabild ist kein Grund zum Abbruch.
      }
    } else {
      try {
        const detection = this.mode === 'prisma' ? detectPrisma(image) : detectTurbo(image)
        this.onTurboGuide?.({
          corners: detection.corners,
          frameOk: detection.frame !== null,
          imageWidth: width,
          imageHeight: height,
          videoWidth: video.videoWidth,
          videoHeight: video.videoHeight,
        })
        if (detection.frame) this.onFrame?.(detection.frame)
      } catch {
        // Nächsten Rahmen versuchen.
      }
    }
  }
}

export function cameraErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Kamera-Zugriff wurde abgelehnt. Erlaube die Kamera in den Browser-Einstellungen und lade die Seite neu.'
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return 'Keine Kamera gefunden. Dieses Gerät hat keine nutzbare Kamera.'
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      return 'Die Kamera wird gerade von einer anderen App benutzt. Schließe die andere App und versuche es erneut.'
    }
    if (error.name === 'OverconstrainedError') {
      return 'Die Kamera passt nicht zu den Anforderungen. Versuche es mit der anderen Kamera.'
    }
  }
  return error instanceof Error ? error.message : 'Die Kamera konnte nicht gestartet werden.'
}
