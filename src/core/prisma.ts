import { decodeFrame, FRAME_OVERHEAD, type Frame } from './protocol'
import { solveHomography, type RgbaImage, type TurboCorners } from './turbo'

// Prisma: ein 136x136 Raster aus acht Farben.
// Jede Kachel steht für drei Bit: Rot, Grün und Blau sind jeweils an oder aus.
// Vier Farbtafeln in den Ecken des Codes gleichen Helligkeit, Schatten und
// Farbstich aus. So bleibt das dichte Raster auch bei schräger Kamera lesbar.
export const PRISMA_GRID = 136
export const PRISMA_MARKER_SIZE = 5
export const PRISMA_CODE_OFFSET = 5
export const PRISMA_CODE_SIZE = 126
export const PRISMA_PALETTE_COL0 = 2
export const PRISMA_PALETTE_COL1 = 112
export const PRISMA_PALETTE_ROW0 = 2
export const PRISMA_PALETTE_ROW1 = 118
export const PRISMA_PALETTE_PATCH = 3
export const PRISMA_PALETTE_COLS = 4
export const PRISMA_DATA_ROW0 = 9
export const PRISMA_DATA_COL0 = 4
export const PRISMA_DATA_ROWS = 108
export const PRISMA_DATA_COLS = 118
/** 108×118 Kacheln mit je 3 Bit. Nur volle Bytes passen in das Raster. */
export const PRISMA_MAX_BYTES = Math.floor((PRISMA_DATA_ROWS * PRISMA_DATA_COLS * 3) / 8)
/** Rahmenkopf und Prüfsumme kosten 18 Bytes. */
export const PRISMA_CHUNK_SIZE = PRISMA_MAX_BYTES - FRAME_OVERHEAD
/** Längere Bildseite für die Kameraerkennung. Das dichte Raster braucht mehr Pixel als Turbo. */
export const PRISMA_SCAN_SIDE = 1440

export const PRISMA_COLORS: ReadonlyArray<readonly [number, number, number]> = [
  [6, 8, 12], // 0 Schwarz  000
  [20, 44, 245], // 1 Blau     001
  [24, 200, 70], // 2 Grün     010
  [16, 220, 230], // 3 Cyan     011
  [238, 40, 40], // 4 Rot      100
  [236, 44, 208], // 5 Magenta  101
  [250, 216, 40], // 6 Gelb     110
  [250, 250, 246], // 7 Weiß     111
]
export const PRISMA_MARKER: readonly [number, number, number] = [255, 0, 220]
const MARKER_TILE = 8

/** Mittelpunkte der vier Farbtafeln im Raster. */
const PALETTE_LEFT_X = PRISMA_CODE_OFFSET + PRISMA_PALETTE_COL0 + 6
const PALETTE_RIGHT_X = PRISMA_CODE_OFFSET + PRISMA_PALETTE_COL1 + 6
const PALETTE_TOP_Y = PRISMA_CODE_OFFSET + PRISMA_PALETTE_ROW0 + 3
const PALETTE_BOTTOM_Y = PRISMA_CODE_OFFSET + PRISMA_PALETTE_ROW1 + 3

function setTile(grid: Uint8Array, row: number, col: number, color: number): void {
  if (row < 0 || col < 0 || row >= PRISMA_GRID || col >= PRISMA_GRID) return
  grid[row * PRISMA_GRID + col] = color
}

/** Wandelt einen fertigen Rahmen in ein 136x136-Raster aus acht Farben um. */
export function encodePrismaTiles(frameBytes: Uint8Array): Uint8Array {
  if (frameBytes.length > PRISMA_MAX_BYTES) throw new Error('Rahmen ist zu groß für Prisma')
  const grid = new Uint8Array(PRISMA_GRID * PRISMA_GRID).fill(7)

  // Magenta-Markierungen in den vier Ecken.
  const far = PRISMA_GRID - PRISMA_MARKER_SIZE
  for (const [r0, c0] of [
    [0, 0],
    [0, far],
    [far, 0],
    [far, far],
  ]) {
    for (let r = 0; r < PRISMA_MARKER_SIZE; r++) {
      for (let c = 0; c < PRISMA_MARKER_SIZE; c++) setTile(grid, r0 + r, c0 + c, MARKER_TILE)
    }
  }

  // Schwarzer Außenrahmen des Codes.
  for (let r = 0; r < PRISMA_CODE_SIZE; r++) {
    for (let c = 0; c < PRISMA_CODE_SIZE; c++) {
      if (r < 2 || r >= PRISMA_CODE_SIZE - 2 || c < 2 || c >= PRISMA_CODE_SIZE - 2) {
        setTile(grid, PRISMA_CODE_OFFSET + r, PRISMA_CODE_OFFSET + c, 0)
      }
    }
  }

  // Vier Farbtafeln in den Ecken: je acht Farben, 4 Spalten und 2 Reihen.
  for (const [col0, row0] of [
    [PRISMA_PALETTE_COL0, PRISMA_PALETTE_ROW0],
    [PRISMA_PALETTE_COL1, PRISMA_PALETTE_ROW0],
    [PRISMA_PALETTE_COL0, PRISMA_PALETTE_ROW1],
    [PRISMA_PALETTE_COL1, PRISMA_PALETTE_ROW1],
  ]) {
    for (let k = 0; k < 8; k++) {
      const localCol = k % PRISMA_PALETTE_COLS
      const localRow = Math.floor(k / PRISMA_PALETTE_COLS)
      for (let dr = 0; dr < PRISMA_PALETTE_PATCH; dr++) {
        for (let dc = 0; dc < PRISMA_PALETTE_PATCH; dc++) {
          setTile(
            grid,
            PRISMA_CODE_OFFSET + row0 + localRow * PRISMA_PALETTE_PATCH + dr,
            PRISMA_CODE_OFFSET + col0 + localCol * PRISMA_PALETTE_PATCH + dc,
            k,
          )
        }
      }
    }
  }

  // Datenkacheln: 3 Bit pro Kachel, Rot ist das höchste Bit.
  const totalTiles = PRISMA_DATA_ROWS * PRISMA_DATA_COLS
  let bitBuffer = 0
  let bitCount = 0
  let byteIndex = 0
  for (let i = 0; i < totalTiles; i++) {
    while (bitCount < 3 && byteIndex < frameBytes.length) {
      bitBuffer = (bitBuffer << 8) | frameBytes[byteIndex++]
      bitCount += 8
    }
    let color = 7
    if (bitCount >= 3) {
      color = (bitBuffer >> (bitCount - 3)) & 7
      bitCount -= 3
      bitBuffer &= (1 << bitCount) - 1
    } else if (bitCount > 0) {
      // Die letzten ein oder zwei Bit des Rahmens bekommen Füllbit ans Ende.
      color = (bitBuffer << (3 - bitCount)) | ((1 << (3 - bitCount)) - 1)
      bitCount = 0
      bitBuffer = 0
    }
    const row = Math.floor(i / PRISMA_DATA_COLS)
    const col = i % PRISMA_DATA_COLS
    setTile(grid, PRISMA_CODE_OFFSET + PRISMA_DATA_ROW0 + row, PRISMA_CODE_OFFSET + PRISMA_DATA_COL0 + col, color)
  }

  return grid
}

/** Erzeugt ein kleines RGBA-Bild (136x136) für Tests und Vorschauen. */
export function prismaTilesToRgba(tiles: Uint8Array): RgbaImage {
  const data = new Uint8ClampedArray(PRISMA_GRID * PRISMA_GRID * 4)
  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i]
    const color = tile === MARKER_TILE ? PRISMA_MARKER : PRISMA_COLORS[tile & 7]
    data[i * 4] = color[0]
    data[i * 4 + 1] = color[1]
    data[i * 4 + 2] = color[2]
    data[i * 4 + 3] = 255
  }
  return { width: PRISMA_GRID, height: PRISMA_GRID, data }
}

export interface PrismaDetection {
  /** Fertig geprüfter Rahmen oder null, wenn die Daten (noch) nicht lesbar sind. */
  frame: Frame | null
  /** Die vier erkannten Eckmarkierungen im Bild, auch wenn der Rahmen noch nicht lesbar ist. */
  corners: TurboCorners | null
  /** Anzahl der gefundenen Markierungen (0 bis 4). */
  markerCount: number
}

interface Component {
  area: number
  sumX: number
  sumY: number
}

function findMarkerComponents(image: RgbaImage, relaxed = false): Component[] {
  const { width, height, data } = image
  const mask = new Uint8Array(width * height)
  if (relaxed) {
    for (let p = 0, m = 0; p < data.length; p += 4, m++) {
      const r = data[p]
      const g = data[p + 1]
      const b = data[p + 2]
      if (r > 70 && b > 70 && g * 100 < 92 * (r < b ? r : b) && r + b - 2 * g > 32) mask[m] = 1
    }
  } else {
    for (let p = 0, m = 0; p < data.length; p += 4, m++) {
      const r = data[p]
      const g = data[p + 1]
      const b = data[p + 2]
      if (r > 105 && b > 105 && g * 100 < 80 * (r < b ? r : b) && r + b - 2 * g > 62) mask[m] = 1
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
    if (aspect < 0.3 || aspect > 3.3 || fill < 0.22) continue
    components.push({ area, sumX, sumY })
  }
  components.sort((a, b) => b.area - a.area)
  return components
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

function isConvexQuad(corners: TurboCorners): boolean {
  const points = [corners.tl, corners.tr, corners.br, corners.bl]
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = points[i]
    const b = points[(i + 1) % 4]
    const c = points[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-6) return false
    const current = cross > 0 ? 1 : -1
    if (sign === 0) sign = current
    else if (sign !== current) return false
  }
  return true
}

function plausibleFrame(corners: TurboCorners, imageWidth: number, imageHeight: number): boolean {
  if (!isConvexQuad(corners)) return false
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

function cornersFromComponents(picked: Component[]): TurboCorners | null {
  const points = picked.map((c) => ({ x: c.sumX / c.area, y: c.sumY / c.area }))
  const tl = points.reduce((a, b) => (a.x + a.y <= b.x + b.y ? a : b))
  const br = points.reduce((a, b) => (a.x + a.y >= b.x + b.y ? a : b))
  const tr = points.reduce((a, b) => (a.x - a.y >= b.x - b.y ? a : b))
  const bl = points.reduce((a, b) => (a.x - a.y <= b.x - b.y ? a : b))
  if (new Set([tl, tr, bl, br]).size !== 4) return null
  return { tl, tr, bl, br }
}

/**
 * Sucht die vier Eckmarkierungen. Sind mehr als vier Magenta-Flächen im Bild,
 * werden auch die nächstgrößeren Flächen geprüft. So stören einzelne
 * Magenta-Kacheln im Datenraster die Erkennung nicht.
 */
function findFrameCorners(components: Component[], imageWidth: number, imageHeight: number): TurboCorners | null {
  if (components.length < 4) return null
  const candidates = components.slice(0, 8)
  const n = candidates.length
  for (let a = 0; a < n - 3; a++) {
    for (let b = a + 1; b < n - 2; b++) {
      for (let c = b + 1; c < n - 1; c++) {
        for (let d = c + 1; d < n; d++) {
          const picked = [candidates[a], candidates[b], candidates[c], candidates[d]]
          const smallest = Math.min(picked[0].area, picked[1].area, picked[2].area, picked[3].area)
          const largest = Math.max(picked[0].area, picked[1].area, picked[2].area, picked[3].area)
          if (largest > smallest * 8) continue
          const corners = cornersFromComponents(picked)
          if (corners && plausibleFrame(corners, imageWidth, imageHeight)) return corners
        }
      }
    }
  }
  return null
}

/** Addiert einen bilinear interpolierten Farbwert aus dem Bild zur Summe in acc. */
function accumulateBilinear(image: RgbaImage, h: number[], gx: number, gy: number, acc: Float64Array): boolean {
  const denom = h[6] * gx + h[7] * gy + 1
  if (Math.abs(denom) < 1e-9) return false
  const fx = (h[0] * gx + h[1] * gy + h[2]) / denom
  const fy = (h[3] * gx + h[4] * gy + h[5]) / denom
  if (!Number.isFinite(fx) || !Number.isFinite(fy)) return false
  const width = image.width
  const height = image.height
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const x1 = x0 + 1
  const y1 = y0 + 1
  if (x1 < 0 || y1 < 0 || x0 >= width || y0 >= height) return false
  const tx = fx - x0
  const ty = fy - y0
  const ix0 = x0 < 0 ? 0 : x0
  const ix1 = x1 >= width ? width - 1 : x1
  const iy0 = y0 < 0 ? 0 : y0
  const iy1 = y1 >= height ? height - 1 : y1
  const data = image.data
  const i00 = (iy0 * width + ix0) * 4
  const i10 = (iy0 * width + ix1) * 4
  const i01 = (iy1 * width + ix0) * 4
  const i11 = (iy1 * width + ix1) * 4
  const w00 = (1 - tx) * (1 - ty)
  const w10 = tx * (1 - ty)
  const w01 = (1 - tx) * ty
  const w11 = tx * ty
  acc[0] += data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11
  acc[1] += data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11
  acc[2] += data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11
  return true
}

/** Summe aus fünf Bildpunkten: Mitte plus vier Punkte im angegebenen Abstand in Kacheln. */
function sampleTileCluster(
  image: RgbaImage,
  h: number[],
  gx: number,
  gy: number,
  spreadX: number,
  spreadY: number,
  acc: Float64Array,
): boolean {
  acc[0] = 0
  acc[1] = 0
  acc[2] = 0
  if (!accumulateBilinear(image, h, gx, gy, acc)) return false
  if (!accumulateBilinear(image, h, gx - spreadX, gy, acc)) return false
  if (!accumulateBilinear(image, h, gx + spreadX, gy, acc)) return false
  if (!accumulateBilinear(image, h, gx, gy - spreadY, acc)) return false
  if (!accumulateBilinear(image, h, gx, gy + spreadY, acc)) return false
  return true
}

/**
 * Sucht einen Prisma-Rahmen im Kamerabild.
 * Liefert die vier Ecken auch dann, wenn die Markierungen gefunden wurden,
 * die Daten aber noch nicht lesbar sind.
 */
export function detectPrisma(image: RgbaImage): PrismaDetection {
  let components = findMarkerComponents(image, false)
  let corners = findFrameCorners(components, image.width, image.height)
  if (!corners) {
    const relaxed = findMarkerComponents(image, true)
    if (relaxed.length > components.length) components = relaxed
    corners = findFrameCorners(components, image.width, image.height)
  }
  if (!corners) {
    return { frame: null, corners: null, markerCount: Math.min(4, components.length) }
  }

  const markerCenters = [
    { x: 2.5, y: 2.5 },
    { x: PRISMA_GRID - 2.5, y: 2.5 },
    { x: 2.5, y: PRISMA_GRID - 2.5 },
    { x: PRISMA_GRID - 2.5, y: PRISMA_GRID - 2.5 },
  ]
  const h = solveHomography(markerCenters, [corners.tl, corners.tr, corners.bl, corners.br])
  if (!h) return { frame: null, corners, markerCount: 4 }

  // Vier Farbtafeln lesen: Schwarz und Weiß je Ecke.
  const white = new Float64Array(12)
  const black = new Float64Array(12)
  const valid = [false, false, false, false]
  const accent = new Float64Array(3)
  const blockCols = [PRISMA_PALETTE_COL0, PRISMA_PALETTE_COL1, PRISMA_PALETTE_COL0, PRISMA_PALETTE_COL1]
  const blockRows = [PRISMA_PALETTE_ROW0, PRISMA_PALETTE_ROW0, PRISMA_PALETTE_ROW1, PRISMA_PALETTE_ROW1]
  for (let corner = 0; corner < 4; corner++) {
    let sampled = true
    for (const k of [0, 7]) {
      const localCol = k % PRISMA_PALETTE_COLS
      const localRow = Math.floor(k / PRISMA_PALETTE_COLS)
      const gx = PRISMA_CODE_OFFSET + blockCols[corner] + localCol * PRISMA_PALETTE_PATCH + PRISMA_PALETTE_PATCH / 2
      const gy = PRISMA_CODE_OFFSET + blockRows[corner] + localRow * PRISMA_PALETTE_PATCH + PRISMA_PALETTE_PATCH / 2
      if (!sampleTileCluster(image, h, gx, gy, 0.7, 0.7, accent)) {
        sampled = false
        break
      }
      const target = k === 0 ? black : white
      target[corner * 3] = accent[0] / 5
      target[corner * 3 + 1] = accent[1] / 5
      target[corner * 3 + 2] = accent[2] / 5
    }
    if (!sampled) continue
    const dr = white[corner * 3] - black[corner * 3]
    const dg = white[corner * 3 + 1] - black[corner * 3 + 1]
    const db = white[corner * 3 + 2] - black[corner * 3 + 2]
    valid[corner] = dr * dr + dg * dg + db * db >= 2500
  }
  const validCorners = valid.map((ok, index) => (ok ? index : -1)).filter((index) => index >= 0)
  if (!validCorners.length) return { frame: null, corners, markerCount: 4 }

  // Fehlende oder dunkle Ecken mit dem Mittel der brauchbaren Tafeln füllen.
  for (let corner = 0; corner < 4; corner++) {
    if (valid[corner]) continue
    for (let ch = 0; ch < 3; ch++) {
      let w = 0
      let b = 0
      for (const good of validCorners) {
        w += white[good * 3 + ch]
        b += black[good * 3 + ch]
      }
      white[corner * 3 + ch] = w / validCorners.length
      black[corner * 3 + ch] = b / validCorners.length
    }
  }

  const bytes = new Uint8Array(PRISMA_MAX_BYTES)
  const cluster = new Float64Array(3)
  const colStart = PRISMA_CODE_OFFSET + PRISMA_DATA_COL0 + 0.5
  const rowStart = PRISMA_CODE_OFFSET + PRISMA_DATA_ROW0 + 0.5
  const spanX = PALETTE_RIGHT_X - PALETTE_LEFT_X
  const spanY = PALETTE_BOTTOM_Y - PALETTE_TOP_Y
  let outIndex = 0
  let bitAcc = 0
  let bitCount = 0

  for (let row = 0; row < PRISMA_DATA_ROWS; row++) {
    const gy = rowStart + row
    let wy = (gy - PALETTE_TOP_Y) / spanY
    if (wy < 0) wy = 0
    else if (wy > 1) wy = 1
    const topW = 1 - wy
    for (let col = 0; col < PRISMA_DATA_COLS; col++) {
      if (!sampleTileCluster(image, h, colStart + col, gy, 0.15, 0.15, cluster)) {
        return { frame: null, corners, markerCount: 4 }
      }
      const gx = colStart + col
      let wx = (gx - PALETTE_LEFT_X) / spanX
      if (wx < 0) wx = 0
      else if (wx > 1) wx = 1
      const leftW = 1 - wx
      const w0 = leftW * topW
      const w1 = wx * topW
      const w2 = leftW * wy
      const w3 = wx * wy
      const wr = white[0] * w0 + white[3] * w1 + white[6] * w2 + white[9] * w3
      const wg = white[1] * w0 + white[4] * w1 + white[7] * w2 + white[10] * w3
      const wb = white[2] * w0 + white[5] * w1 + white[8] * w2 + white[11] * w3
      const br = black[0] * w0 + black[3] * w1 + black[6] * w2 + black[9] * w3
      const bg = black[1] * w0 + black[4] * w1 + black[7] * w2 + black[10] * w3
      const bb = black[2] * w0 + black[5] * w1 + black[8] * w2 + black[11] * w3
      const bits =
        (cluster[0] > 2.5 * (wr + br) ? 4 : 0) |
        (cluster[1] > 2.5 * (wg + bg) ? 2 : 0) |
        (cluster[2] > 2.5 * (wb + bb) ? 1 : 0)
      bitAcc = (bitAcc << 3) | bits
      bitCount += 3
      if (bitCount >= 8) {
        bitCount -= 8
        bytes[outIndex++] = (bitAcc >> bitCount) & 0xff
        bitAcc &= (1 << bitCount) - 1
      }
    }
  }

  return { frame: decodeFrame(bytes), corners, markerCount: 4 }
}

/** Liest einen Prisma-Rahmen aus einem Kamerabild. */
export function decodePrismaFromImageData(image: RgbaImage): Frame | null {
  return detectPrisma(image).frame
}
