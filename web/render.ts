import { PRISMA_GRID, prismaTilesToRgba } from '../src/core/prisma'
import { makeQrMatrix, type QrMatrix } from '../src/core/qr'
import { TURBO_GRID, turboTilesToRgba } from '../src/core/turbo'

export interface QrRenderOptions {
  quiet?: number
  target?: number
  dark?: string
  light?: string
}

export function renderQrMatrixToCanvas(canvas: HTMLCanvasElement, matrix: QrMatrix, options: QrRenderOptions = {}): void {
  const quiet = options.quiet ?? 4
  const target = options.target ?? 900
  const total = matrix.size + quiet * 2
  const moduleSize = Math.max(2, Math.floor(target / total))
  const size = total * moduleSize
  if (canvas.width !== size) canvas.width = size
  if (canvas.height !== size) canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = options.light ?? '#ffffff'
  ctx.fillRect(0, 0, size, size)
  ctx.fillStyle = options.dark ?? '#081018'
  for (let row = 0; row < matrix.size; row++) {
    for (let col = 0; col < matrix.size; col++) {
      if (matrix.isDark(row, col)) {
        ctx.fillRect((col + quiet) * moduleSize, (row + quiet) * moduleSize, moduleSize, moduleSize)
      }
    }
  }
}

export function renderQrTextToCanvas(canvas: HTMLCanvasElement, text: string, options: QrRenderOptions & { ecc?: 'L' | 'M' | 'Q' | 'H' } = {}): void {
  const matrix = makeQrMatrix(text, options.ecc ?? 'M')
  renderQrMatrixToCanvas(canvas, matrix, options)
}

let turboScratch: HTMLCanvasElement | null = null

export function renderTurboTilesToCanvas(canvas: HTMLCanvasElement, tiles: Uint8Array, target = 920): void {
  if (!turboScratch) {
    turboScratch = document.createElement('canvas')
    turboScratch.width = TURBO_GRID
    turboScratch.height = TURBO_GRID
  }
  const scratchCtx = turboScratch.getContext('2d')
  if (!scratchCtx) return
  const rgba = turboTilesToRgba(tiles)
  scratchCtx.putImageData(new ImageData(rgba.data, TURBO_GRID, TURBO_GRID), 0, 0)
  if (canvas.width !== target) canvas.width = target
  if (canvas.height !== target) canvas.height = target
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, target, target)
  ctx.drawImage(turboScratch, 0, 0, target, target)
}

let prismaScratch: HTMLCanvasElement | null = null

export function renderPrismaTilesToCanvas(canvas: HTMLCanvasElement, tiles: Uint8Array, target = 1088): void {
  if (!prismaScratch) {
    prismaScratch = document.createElement('canvas')
    prismaScratch.width = PRISMA_GRID
    prismaScratch.height = PRISMA_GRID
  }
  const scratchCtx = prismaScratch.getContext('2d')
  if (!scratchCtx) return
  const rgba = prismaTilesToRgba(tiles)
  scratchCtx.putImageData(new ImageData(rgba.data, PRISMA_GRID, PRISMA_GRID), 0, 0)
  if (canvas.width !== target) canvas.width = target
  if (canvas.height !== target) canvas.height = target
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, target, target)
  ctx.drawImage(prismaScratch, 0, 0, target, target)
}
