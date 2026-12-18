import type { TurboCorners } from '../src/core/turbo'
import type { TurboGuideUpdate } from './scanner'

type GuideState = 'searching' | 'found' | 'decoded'
type Rgb = [number, number, number]

interface Pt {
  x: number
  y: number
}

type Quad = [Pt, Pt, Pt, Pt] // tl, tr, br, bl

const COLORS: Record<GuideState, Rgb> = {
  searching: [255, 255, 255],
  found: [255, 138, 76],
  decoded: [140, 224, 195],
}

const FOUND_HOLD_MS = 600
const DECODED_HOLD_MS = 900
const SMOOTH_MS = 90

function rgba([r, g, b]: Rgb, alpha = 1): string {
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function unit(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return { x: 0, y: 0 }
  return { x: dx / len, y: dy / len }
}

/**
 * Animierter Guide für den Turbo- und Prisma-Empfänger.
 * Er folgt den erkannten Eckmarkierungen und zeigt den Zustand als Pille an.
 */
export class TurboGuide {
  private readonly canvas: HTMLCanvasElement
  private readonly pill: HTMLElement | null
  private readonly ctx: CanvasRenderingContext2D | null
  private readonly reducedMotion: boolean
  private readonly resizeObserver: ResizeObserver | null = null
  private readonly onResize = (): void => this.resize()
  private raf = 0
  private running = false
  private last = 0
  private width = 0
  private height = 0
  private dpr = 1
  private current: Quad | null = null
  private target: Quad | null = null
  private targetIsDetected = false
  private lastInput: TurboGuideUpdate | null = null
  private lastFoundAt = -Infinity
  private lastDecodedAt = -Infinity
  private state: GuideState = 'searching'

  constructor(canvas: HTMLCanvasElement, pill: HTMLElement | null) {
    this.canvas = canvas
    this.pill = pill
    this.ctx = canvas.getContext('2d')
    this.reducedMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.setState('searching')
    this.resize()
    window.addEventListener('resize', this.onResize)
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(this.onResize)
      this.resizeObserver.observe(canvas)
    }
    this.running = true
    this.last = performance.now()
    this.raf = requestAnimationFrame(this.loop)
  }

  isFor(canvas: HTMLCanvasElement): boolean {
    return this.canvas === canvas
  }

  stop(): void {
    if (!this.running) return
    this.running = false
    cancelAnimationFrame(this.raf)
    window.removeEventListener('resize', this.onResize)
    this.resizeObserver?.disconnect()
  }

  update(input: TurboGuideUpdate): void {
    this.lastInput = input
    const now = performance.now()
    if (
      input.corners &&
      input.imageWidth > 0 &&
      input.imageHeight > 0 &&
      input.videoWidth > 0 &&
      input.videoHeight > 0
    ) {
      const quad = this.mapCorners(input.corners, input)
      if (quad) {
        this.target = quad
        this.targetIsDetected = true
        this.lastFoundAt = now
      }
    }
    if (input.frameOk) this.lastDecodedAt = now
    const next = this.stateAt(now)
    if (next !== this.state) this.setState(next)
    if (this.targetIsDetected && now - this.lastFoundAt > FOUND_HOLD_MS) {
      this.target = this.centerQuad()
      this.targetIsDetected = false
    }
  }

  private stateAt(now: number): GuideState {
    if (now - this.lastFoundAt <= FOUND_HOLD_MS) {
      return now - this.lastDecodedAt <= DECODED_HOLD_MS ? 'decoded' : 'found'
    }
    return 'searching'
  }

  private setState(state: GuideState): void {
    this.state = state
    if (!this.pill) return
    this.pill.classList.remove('searching', 'found', 'decoded')
    this.pill.classList.add(state)
    const label = this.pill.querySelector('span')
    if (label) {
      label.textContent = state === 'decoded' ? 'Rahmen erkannt' : state === 'found' ? 'Rahmen gefunden' : 'Rahmen suchen'
    }
  }

  private centerQuad(): Quad {
    const side = Math.min(this.width * 0.68, this.height * 0.72)
    const cx = this.width / 2
    const cy = this.height / 2
    const half = side / 2
    return [
      { x: cx - half, y: cy - half },
      { x: cx + half, y: cy - half },
      { x: cx + half, y: cy + half },
      { x: cx - half, y: cy + half },
    ]
  }

  private mapCorners(corners: TurboCorners, input: TurboGuideUpdate): Quad | null {
    if (this.width < 2 || this.height < 2) return null
    const vw = input.videoWidth
    const vh = input.videoHeight
    // Dieselbe Deckung wie object-fit: cover im Videobild.
    const scale = Math.max(this.width / vw, this.height / vh)
    const offsetX = (this.width - vw * scale) / 2
    const offsetY = (this.height - vh * scale) / 2
    const map = (p: Pt): Pt => {
      const vx = (p.x / input.imageWidth) * vw
      const vy = (p.y / input.imageHeight) * vh
      return { x: offsetX + vx * scale, y: offsetY + vy * scale }
    }
    return [map(corners.tl), map(corners.tr), map(corners.br), map(corners.bl)]
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) return
    this.width = rect.width
    this.height = rect.height
    this.dpr = Math.min(2, window.devicePixelRatio || 1)
    const bufferWidth = Math.round(rect.width * this.dpr)
    const bufferHeight = Math.round(rect.height * this.dpr)
    if (this.canvas.width !== bufferWidth) this.canvas.width = bufferWidth
    if (this.canvas.height !== bufferHeight) this.canvas.height = bufferHeight
    this.current = null
    if (this.targetIsDetected && this.lastInput?.corners) {
      this.target = this.mapCorners(this.lastInput.corners, this.lastInput) ?? this.centerQuad()
    } else {
      this.target = this.centerQuad()
      this.targetIsDetected = false
    }
  }

  private advance(dt: number): void {
    if (!this.target) this.target = this.centerQuad()
    if (!this.current) {
      this.current = this.target.map((p) => ({ ...p })) as Quad
      return
    }
    const k = this.reducedMotion ? 1 : 1 - Math.exp(-dt / SMOOTH_MS)
    const target = this.target
    this.current = this.current.map((p, i) => ({
      x: p.x + (target[i].x - p.x) * k,
      y: p.y + (target[i].y - p.y) * k,
    })) as Quad
  }

  private draw(now: number): void {
    const ctx = this.ctx
    if (!ctx || !this.current || this.width < 2 || this.height < 2) return
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.clearRect(0, 0, this.width, this.height)

    const color = COLORS[this.state]
    const pulse = this.reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(now / 420)
    const points = this.current

    if (this.state !== 'searching') {
      ctx.beginPath()
      ctx.moveTo(points[0].x, points[0].y)
      for (let i = 1; i < 4; i++) ctx.lineTo(points[i].x, points[i].y)
      ctx.closePath()
      ctx.fillStyle = rgba(color, 0.08)
      ctx.fill()
      ctx.strokeStyle = rgba(color, 0.48)
      ctx.lineWidth = 1.6
      ctx.stroke()
    }

    const alpha = this.state === 'searching' ? 0.68 + 0.22 * pulse : 1
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (let i = 0; i < 4; i++) {
      const p = points[i]
      const next = points[(i + 1) % 4]
      const prev = points[(i + 3) % 4]
      const lenNext = Math.hypot(next.x - p.x, next.y - p.y)
      const lenPrev = Math.hypot(prev.x - p.x, prev.y - p.y)
      const arm = Math.max(15, Math.min(38, Math.min(lenNext, lenPrev) * 0.2))
      const dirNext = unit(p, next)
      const dirPrev = unit(p, prev)
      ctx.beginPath()
      ctx.moveTo(p.x + dirNext.x * arm, p.y + dirNext.y * arm)
      ctx.lineTo(p.x, p.y)
      ctx.lineTo(p.x + dirPrev.x * arm, p.y + dirPrev.y * arm)
      ctx.strokeStyle = `rgba(4, 10, 16, ${0.55 * alpha})`
      ctx.lineWidth = 6.5
      ctx.stroke()

      ctx.save()
      if (this.state === 'decoded') {
        ctx.shadowColor = rgba(color, 0.8)
        ctx.shadowBlur = 8 + 6 * pulse
      }
      ctx.strokeStyle = rgba(color, alpha)
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.restore()
    }
  }

  private readonly loop = (timestamp: number): void => {
    if (!this.running) return
    this.raf = requestAnimationFrame(this.loop)
    const now = Number.isFinite(timestamp) ? timestamp : performance.now()
    const dt = Math.min(64, Math.max(0, now - this.last))
    this.last = now
    const next = this.stateAt(now)
    if (next !== this.state) this.setState(next)
    if (this.targetIsDetected && now - this.lastFoundAt > FOUND_HOLD_MS) {
      this.target = this.centerQuad()
      this.targetIsDetected = false
    }
    this.advance(dt)
    this.draw(now)
  }
}
