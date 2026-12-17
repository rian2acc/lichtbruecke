import { decodeFrame, type Frame } from './protocol'

// Licht-Turbo: ein 92x92 Raster aus Farbkacheln.
// Vier Magenta-Markierungen in den Ecken zeigen der Kamera das Raster.
// Die Farben Schwarz, Weiß, Rot und Cyan tragen je 2 Bit.
export const TURBO_GRID = 92
export const TURBO_CODE_OFFSET = 4
export const TURBO_CODE_SIZE = 84
export const TURBO_DATA_ROWS = 72
export const TURBO_DATA_COLS = 72
export const TURBO_DATA_ROW0 = 7
export const TURBO_DATA_COL0 = 6
export const TURBO_PALETTE_ROW = 4
export const TURBO_PALETTE_COL = 6
export const TURBO_MAX_BYTES = 1296
export const TURBO_CHUNK_SIZE = 1200

export const TURBO_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [8, 10, 14], // 0 Schwarz
  [250, 250, 246], // 1 Weiß
  [236, 44, 44], // 2 Rot
  [20, 208, 224], // 3 Cyan
]
export const TURBO_MARKER: readonly [number, number, number] = [255, 0, 220]

export interface RgbaImage {
  width: number
  height: number
  data: Uint8ClampedArray<ArrayBuffer>
}

function setTile(grid: Uint8Array, row: number, col: number, color: number): void {
  if (row < 0 || col < 0 || row >= TURBO_GRID || col >= TURBO_GRID) return
  grid[row * TURBO_GRID + col] = color
}

/** Wandelt einen fertigen Rahmen in ein 92x92-Farbkachelraster um. */
export function encodeTurboTiles(frameBytes: Uint8Array): Uint8Array {
  if (frameBytes.length > TURBO_MAX_BYTES) throw new Error('Rahmen ist zu groß für Licht-Turbo')
  const grid = new Uint8Array(TURBO_GRID * TURBO_GRID).fill(1)

  // Magenta-Markierungen in den vier Ecken.
  for (const [r0, c0] of [
    [0, 0],
    [0, TURBO_GRID - 4],
    [TURBO_GRID - 4, 0],
    [TURBO_GRID - 4, TURBO_GRID - 4],
  ]) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) setTile(grid, r0 + r, c0 + c, 4)
  }

  // Schwarzer Außenrahmen des Codes.
  for (let r = 0; r < TURBO_CODE_SIZE; r++) {
    for (let c = 0; c < TURBO_CODE_SIZE; c++) {
      const gr = r + TURBO_CODE_OFFSET
      const gc = c + TURBO_CODE_OFFSET
      if (r < 2 || r >= TURBO_CODE_SIZE - 2 || c < 2 || c >= TURBO_CODE_SIZE - 2) {
        setTile(grid, gr, gc, 0)
      }
    }
  }

  // Vier Farbfelder als Referenz: Schwarz, Weiß, Rot, Cyan.
  for (let k = 0; k < 4; k++) {
    for (let dr = 0; dr < 2; dr++) {
      for (let dc = 0; dc < 2; dc++) {
        setTile(
          grid,
          TURBO_CODE_OFFSET + TURBO_PALETTE_ROW + dr,
          TURBO_CODE_OFFSET + TURBO_PALETTE_COL + 2 * k + dc,
          k,
        )
      }
    }
  }

  // Datenkacheln: 2 Bit pro Kachel, von links nach rechts und oben nach unten.
  const totalTiles = TURBO_DATA_ROWS * TURBO_DATA_COLS
  for (let i = 0; i < totalTiles; i++) {
    const byteIndex = i >> 2
    const shift = 6 - 2 * (i & 3)
    const color = byteIndex < frameBytes.length ? (frameBytes[byteIndex] >> shift) & 3 : 1
    const row = Math.floor(i / TURBO_DATA_COLS)
    const col = i % TURBO_DATA_COLS
    setTile(grid, TURBO_CODE_OFFSET + TURBO_DATA_ROW0 + row, TURBO_CODE_OFFSET + TURBO_DATA_COL0 + col, color)
  }

  return grid
}

/** Erzeugt ein kleines RGBA-Bild (92x92) für Tests und Vorschauen. */
export function turboTilesToRgba(tiles: Uint8Array): RgbaImage {
  const data = new Uint8ClampedArray(TURBO_GRID * TURBO_GRID * 4)
  for (let i = 0; i < tiles.length; i++) {
    const color = tiles[i] === 4 ? TURBO_MARKER : TURBO_COLORS[tiles[i] & 3]
    data[i * 4] = color[0]
    data[i * 4 + 1] = color[1]
    data[i * 4 + 2] = color[2]
    data[i * 4 + 3] = 255
  }
  return { width: TURBO_GRID, height: TURBO_GRID, data }
}

export interface Point {
  x: number
  y: number
}

export interface TurboCorners {
  tl: Point
  tr: Point
  bl: Point
  br: Point
}

export interface TurboDetection {
  /** Fertig geprüfter Rahmen oder null, wenn die Daten (noch) nicht lesbar sind. */
  frame: Frame | null
  /** Die vier erkannten Eckmarkierungen im Bild, auch wenn der Rahmen noch nicht lesbar ist. */
  corners: TurboCorners | null
  /** Anzahl der gefundenen Markierungen (0 bis 4). */
  markerCount: number
}

function solveLinearSystem(matrix: number[][]): number[] | null {
  const n = matrix.length
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row
    }
    if (Math.abs(matrix[pivot][col]) < 1e-12) return null
    if (pivot !== col) {
      const tmp = matrix[col]
      matrix[col] = matrix[pivot]
      matrix[pivot] = tmp
    }
    const div = matrix[col][col]
    for (let j = col; j <= n; j++) matrix[col][j] /= div
    for (let row = 0; row < n; row++) {
      if (row === col) continue
      const factor = matrix[row][col]
      if (factor === 0) continue
      for (let j = col; j <= n; j++) matrix[row][j] -= factor * matrix[col][j]
    }
  }
  return matrix.map((row) => row[n])
}

/** Homographie von vier Quellpunkten auf vier Bildpunkte. */
export function solveHomography(src: Point[], dst: Point[]): number[] | null {
  if (src.length !== 4 || dst.length !== 4) return null
  const a: number[][] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]
    const { x: u, y: v } = dst[i]
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  const h = solveLinearSystem(a)
  if (!h) return null
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1]
}

function mapPoint(h: number[], x: number, y: number): Point | null {
  const denom = h[6] * x + h[7] * y + 1
  if (Math.abs(denom) < 1e-9) return null
  return {
    x: (h[0] * x + h[1] * y + h[2]) / denom,
    y: (h[3] * x + h[4] * y + h[5]) / denom,
  }
}

function isMarkerPixel(r: number, g: number, b: number, relaxed = false): boolean {
  if (relaxed) {
    return r > 70 && b > 70 && g < 0.92 * Math.min(r, b) && r + b - 2 * g > 32
  }
  return r > 105 && b > 105 && g < 0.8 * Math.min(r, b) && r + b - 2 * g > 62
}

interface Component {
  area: number
  sumX: number
  sumY: number
}

function findMarkerComponents(image: RgbaImage, relaxed = false): Component[] {
  const { width, height, data } = image
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      if (isMarkerPixel(data[i], data[i + 1], data[i + 2], relaxed)) mask[y * width + x] = 1
    }
  }
  const components: Component[] = []
  const stack: number[] = []
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] !== 1) continue
    mask[start] = 0
    stack.length = 0
    stack.push(start)
    let area = 0
    let sumX = 0
    let sumY = 0
    let minX = width
    let maxX = -1
    let minY = height
    let maxY = -1
    while (stack.length) {
      const idx = stack.pop()!
      const x = idx % width
      const y = (idx - x) / width
      area++
      sumX += x
      sumY += y
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      if (x > 0 && mask[idx - 1] === 1) {
        mask[idx - 1] = 0
        stack.push(idx - 1)
      }
      if (x + 1 < width && mask[idx + 1] === 1) {
        mask[idx + 1] = 0
        stack.push(idx + 1)
      }
      if (y > 0 && mask[idx - width] === 1) {
        mask[idx - width] = 0
        stack.push(idx - width)
      }
      if (y + 1 < height && mask[idx + width] === 1) {
        mask[idx + width] = 0
        stack.push(idx + width)
      }
    }
    if (area < 6) continue
    const boxWidth = maxX - minX + 1
    const boxHeight = maxY - minY + 1
    const aspect = boxWidth / boxHeight
    const fill = area / (boxWidth * boxHeight)
    // Echte Markierungen sind kompakte, fast quadratische Flächen. Das filtert Linien und Muster.
    if (aspect < 0.3 || aspect > 3.3 || fill < 0.22) continue
    components.push({ area, sumX, sumY })
  }
  components.sort((a, b) => b.area - a.area)
  return components
}

function sampleRgb(image: RgbaImage, h: number[], x: number, y: number, radius: number): [number, number, number] | null {
  const p = mapPoint(h, x, y)
  if (!p) return null
  const cx = Math.round(p.x)
  const cy = Math.round(p.y)
  let r = 0
  let g = 0
  let b = 0
  let count = 0
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const ix = cx + dx
      const iy = cy + dy
      if (ix < 0 || iy < 0 || ix >= image.width || iy >= image.height) continue
      const i = (iy * image.width + ix) * 4
      r += image.data[i]
      g += image.data[i + 1]
      b += image.data[i + 2]
      count++
    }
  }
  if (!count) return null
  return [r / count, g / count, b / count]
}

function quadArea(corners: TurboCorners): number {
  const points = [corners.tl, corners.tr, corners.br, corners.bl]
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

function plausibleFrame(corners: TurboCorners, imageWidth: number, imageHeight: number): boolean {
  const points = [corners.tl, corners.tr, corners.br, corners.bl]
  const sides: number[] = []
  for (let i = 0; i < 4; i++) {
    const a = points[i]
    const b = points[(i + 1) % 4]
    sides.push(Math.hypot(b.x - a.x, b.y - a.y))
  }
  const minSide = Math.min(...sides)
  const maxSide = Math.max(...sides)
  if (minSide < 5 || maxSide / minSide > 9) return false
  return quadArea(corners) > imageWidth * imageHeight * 0.0012
}

/**
 * Sucht den Turbo-Rahmen im Kamerabild.
 * Liefert auch dann die vier Ecken, wenn die Markierungen gefunden wurden,
 * die Daten aber noch nicht lesbar sind. So kann der Guide den Rahmen zeigen.
 */
export function detectTurbo(image: RgbaImage): TurboDetection {
  let components = findMarkerComponents(image, false)
  if (components.length < 4) {
    const relaxed = findMarkerComponents(image, true)
    if (relaxed.length > components.length) components = relaxed
  }
  if (components.length < 4) return { frame: null, corners: null, markerCount: components.length }

  const top = components.slice(0, 4)
  if (top[0].area > top[3].area * 10) return { frame: null, corners: null, markerCount: 4 }
  const points = top.map((c) => ({ x: c.sumX / c.area, y: c.sumY / c.area }))

  const tl = points.reduce((a, b) => (a.x + a.y <= b.x + b.y ? a : b))
  const br = points.reduce((a, b) => (a.x + a.y >= b.x + b.y ? a : b))
  const tr = points.reduce((a, b) => (a.x - a.y >= b.x - b.y ? a : b))
  const bl = points.reduce((a, b) => (a.x - a.y <= b.x - b.y ? a : b))
  if (new Set([tl, tr, bl, br]).size !== 4) return { frame: null, corners: null, markerCount: 4 }

  const corners: TurboCorners = { tl, tr, bl, br }
  if (!plausibleFrame(corners, image.width, image.height)) {
    return { frame: null, corners: null, markerCount: 4 }
  }

  const h = solveHomography(
    [
      { x: 2, y: 2 },
      { x: 90, y: 2 },
      { x: 2, y: 90 },
      { x: 90, y: 90 },
    ],
    [tl, tr, bl, br],
  )
  if (!h) return { frame: null, corners: null, markerCount: 4 }

  // Farbfelder aus demselben Bild lesen. So gleicht der Decoder Licht und Kamera aus.
  const palette: Array<[number, number, number]> = []
  for (let k = 0; k < 4; k++) {
    const sample = sampleRgb(
      image,
      h,
      TURBO_CODE_OFFSET + TURBO_PALETTE_COL + 2 * k + 1,
      TURBO_CODE_OFFSET + TURBO_PALETTE_ROW + 1,
      2,
    )
    if (!sample) return { frame: null, corners: null, markerCount: 4 }
    palette.push(sample)
  }
  const paletteDistance = (a: [number, number, number], b: [number, number, number]) =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  // Erst wenn Schwarz und Weiß im Raster klar getrennt sind, ist es ein Turbo-Rahmen.
  if (paletteDistance(palette[0], palette[1]) < 2500) {
    return { frame: null, corners: null, markerCount: 4 }
  }

  const bytes = new Uint8Array(TURBO_MAX_BYTES)
  for (let i = 0; i < TURBO_DATA_ROWS * TURBO_DATA_COLS; i++) {
    const row = Math.floor(i / TURBO_DATA_COLS)
    const col = i % TURBO_DATA_COLS
    const sample = sampleRgb(
      image,
      h,
      TURBO_CODE_OFFSET + TURBO_DATA_COL0 + col + 0.5,
      TURBO_CODE_OFFSET + TURBO_DATA_ROW0 + row + 0.5,
      1,
    )
    if (!sample) return { frame: null, corners, markerCount: 4 }
    let best = 0
    let bestDistance = Infinity
    for (let k = 0; k < 4; k++) {
      const d = paletteDistance(sample, palette[k])
      if (d < bestDistance) {
        bestDistance = d
        best = k
      }
    }
    const byteIndex = i >> 2
    const shift = 6 - 2 * (i & 3)
    bytes[byteIndex] |= best << shift
  }

  return { frame: decodeFrame(bytes), corners, markerCount: 4 }
}

/** Liest einen Licht-Turbo-Rahmen aus einem Kamerabild. */
export function decodeTurboFromImageData(image: RgbaImage): Frame | null {
  return detectTurbo(image).frame
}
