import { expect, test } from 'bun:test'
import { createTransferFrames, decodeFrame, encodeFrame, type Frame } from '../src/core/protocol'
import {
  decodeTurboFromImageData,
  detectTurbo,
  encodeTurboTiles,
  solveHomography,
  TURBO_CODE_OFFSET,
  TURBO_DATA_COL0,
  TURBO_DATA_ROW0,
  TURBO_GRID,
  turboTilesToRgba,
  type RgbaImage,
} from '../src/core/turbo'

function bytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length)
  let value = seed
  for (let i = 0; i < length; i++) {
    value = (value * 1103515245 + 12345) & 0x7fffffff
    out[i] = value & 0xff
  }
  return out
}

function sampleFrame(): Frame {
  const data = bytes(1200, 9)
  const transfer = createTransferFrames(data, {
    name: 'turbo-test.bin',
    mime: 'application/octet-stream',
    chunkSize: 1200,
    transferId: 1234,
  })
  return decodeFrame(transfer.dataFrames[0])!
}

function renderAxisAligned(tiles: Uint8Array, scale: number): RgbaImage {
  const small = turboTilesToRgba(tiles)
  const width = TURBO_GRID * scale
  const data = new Uint8ClampedArray(width * width * 4)
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.floor(x / scale)
      const sy = Math.floor(y / scale)
      const si = (sy * TURBO_GRID + sx) * 4
      const di = (y * width + x) * 4
      data[di] = small.data[si]
      data[di + 1] = small.data[si + 1]
      data[di + 2] = small.data[si + 2]
      data[di + 3] = 255
    }
  }
  return { width, height: width, data }
}

function renderPerspective(tiles: Uint8Array, width: number, height: number): RgbaImage {
  const small = turboTilesToRgba(tiles)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 245
    data[i * 4 + 1] = 247
    data[i * 4 + 2] = 248
    data[i * 4 + 3] = 255
  }
  const quad = [
    { x: 128, y: 62 },
    { x: 520, y: 88 },
    { x: 92, y: 414 },
    { x: 508, y: 438 },
  ]
  const grid = [
    { x: 0, y: 0 },
    { x: TURBO_GRID, y: 0 },
    { x: 0, y: TURBO_GRID },
    { x: TURBO_GRID, y: TURBO_GRID },
  ]
  const inverse = solveHomography(quad, grid)
  expect(inverse).not.toBeNull()
  const h = inverse!
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const denom = h[6] * px + h[7] * py + 1
      if (Math.abs(denom) < 1e-9) continue
      const u = (h[0] * px + h[1] * py + h[2]) / denom
      const v = (h[3] * px + h[4] * py + h[5]) / denom
      if (u < 0 || v < 0 || u >= TURBO_GRID || v >= TURBO_GRID) continue
      const sx = Math.floor(u)
      const sy = Math.floor(v)
      const si = (sy * TURBO_GRID + sx) * 4
      const di = (y * width + x) * 4
      data[di] = small.data[si]
      data[di + 1] = small.data[si + 1]
      data[di + 2] = small.data[si + 2]
      data[di + 3] = 255
    }
  }
  return { width, height, data }
}

test('Farbkacheln werden aus einem geraden Kamerabild gelesen', () => {
  const frame = sampleFrame()
  const tiles = encodeTurboTiles(encodeFrame(frame))
  const image = renderAxisAligned(tiles, 8)
  const decoded = decodeTurboFromImageData(image)
  expect(decoded).not.toBeNull()
  expect(decoded!.transferId).toBe(frame.transferId)
  expect(decoded!.seq).toBe(frame.seq)
  expect([...decoded!.payload]).toEqual([...frame.payload])
})

test('Farbkacheln werden auch schräg und verzerrt gelesen', () => {
  const frame = sampleFrame()
  const tiles = encodeTurboTiles(encodeFrame(frame))
  const image = renderPerspective(tiles, 640, 480)
  const decoded = decodeTurboFromImageData(image)
  expect(decoded).not.toBeNull()
  expect([...decoded!.payload]).toEqual([...frame.payload])
})

test('Ein leeres Bild ergibt keinen Rahmen', () => {
  const image: RgbaImage = {
    width: 64,
    height: 64,
    data: new Uint8ClampedArray(64 * 64 * 4).fill(255),
  }
  expect(decodeTurboFromImageData(image)).toBeNull()
})

function dimImage(image: RgbaImage, factor: number): RgbaImage {
  const data = new Uint8ClampedArray(image.data.length)
  for (let i = 0; i < image.data.length; i += 4) {
    data[i] = Math.round(image.data[i] * factor)
    data[i + 1] = Math.round(image.data[i + 1] * factor)
    data[i + 2] = Math.round(image.data[i + 2] * factor)
    data[i + 3] = 255
  }
  return { width: image.width, height: image.height, data }
}

test('Turbo-Erkennung liefert die vier Ecken für den Guide', () => {
  const frame = sampleFrame()
  const tiles = encodeTurboTiles(encodeFrame(frame))
  const image = renderAxisAligned(tiles, 8)
  const detection = detectTurbo(image)
  expect(detection.frame).not.toBeNull()
  expect(detection.corners).not.toBeNull()
  expect(detection.markerCount).toBe(4)
  const { tl, tr, bl, br } = detection.corners!
  expect(Math.abs(tl.x - 16)).toBeLessThan(3)
  expect(Math.abs(tl.y - 16)).toBeLessThan(3)
  expect(Math.abs(tr.x - 720)).toBeLessThan(3)
  expect(Math.abs(tr.y - 16)).toBeLessThan(3)
  expect(Math.abs(bl.x - 16)).toBeLessThan(3)
  expect(Math.abs(bl.y - 720)).toBeLessThan(3)
  expect(Math.abs(br.x - 720)).toBeLessThan(3)
  expect(Math.abs(br.y - 720)).toBeLessThan(3)
})

test('Guide-Ecken bleiben erhalten, wenn die Daten noch nicht lesbar sind', () => {
  const frame = sampleFrame()
  const tiles = encodeTurboTiles(encodeFrame(frame))
  const idx = (TURBO_CODE_OFFSET + TURBO_DATA_ROW0) * TURBO_GRID + TURBO_CODE_OFFSET + TURBO_DATA_COL0
  tiles[idx] = (tiles[idx] + 1) % 4
  const image = renderAxisAligned(tiles, 8)
  const detection = detectTurbo(image)
  expect(detection.frame).toBeNull()
  expect(detection.corners).not.toBeNull()
  expect(detection.markerCount).toBe(4)
  expect(decodeTurboFromImageData(image)).toBeNull()
})

test('Auch ein dunkleres Kamerabild wird erkannt', () => {
  const frame = sampleFrame()
  const tiles = encodeTurboTiles(encodeFrame(frame))
  const image = dimImage(renderAxisAligned(tiles, 8), 0.42)
  const detection = detectTurbo(image)
  expect(detection.corners).not.toBeNull()
  expect(detection.frame).not.toBeNull()
  expect([...detection.frame!.payload]).toEqual([...frame.payload])
})

function renderScaledPerspective(tiles: Uint8Array, width: number, height: number, fraction: number): RgbaImage {
  const small = turboTilesToRgba(tiles)
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = 245
    data[i * 4 + 1] = 247
    data[i * 4 + 2] = 248
    data[i * 4 + 3] = 255
  }
  const cx = width / 2
  const cy = height / 2
  const s = (Math.min(width, height) * fraction) / 2
  const quad = [
    { x: cx - s * 0.82, y: cy - s * 0.9 },
    { x: cx + s * 0.86, y: cy - s * 0.78 },
    { x: cx - s * 0.9, y: cy + s * 0.8 },
    { x: cx + s * 0.8, y: cy + s * 0.92 },
  ]
  const grid = [
    { x: 0, y: 0 },
    { x: TURBO_GRID, y: 0 },
    { x: 0, y: TURBO_GRID },
    { x: TURBO_GRID, y: TURBO_GRID },
  ]
  const h = solveHomography(quad, grid)
  expect(h).not.toBeNull()
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5
      const py = y + 0.5
      const denom = h![6] * px + h![7] * py + 1
      if (Math.abs(denom) < 1e-9) continue
      const u = (h![0] * px + h![1] * py + h![2]) / denom
      const v = (h![3] * px + h![4] * py + h![5]) / denom
      if (u < 0 || v < 0 || u >= TURBO_GRID || v >= TURBO_GRID) continue
      const si = (Math.floor(v) * TURBO_GRID + Math.floor(u)) * 4
      const di = (y * width + x) * 4
      data[di] = small.data[si]
      data[di + 1] = small.data[si + 1]
      data[di + 2] = small.data[si + 2]
    }
  }
  return { width, height, data }
}

test('Ein voller Turbo-Rahmen mit 1278 Bytes wird gelesen', () => {
  const data = bytes(1278 * 3, 33)
  const transfer = createTransferFrames(data, {
    name: 'voll.bin',
    mime: 'application/octet-stream',
    chunkSize: 1278,
    transferId: 4321,
  })
  expect(transfer.total).toBe(3)
  const frame = decodeFrame(transfer.dataFrames[1])!
  expect(frame.payload.length).toBe(1278)
  const raw = encodeFrame(frame)
  expect(raw.length).toBe(1296)
  const tiles = encodeTurboTiles(raw)
  const decoded = decodeTurboFromImageData(renderPerspective(tiles, 640, 480))
  expect(decoded).not.toBeNull()
  expect([...decoded!.payload]).toEqual([...frame.payload])
})

test('Auch ein kleiner Turbo-Rahmen im Hochformat wird gelesen', () => {
  const frame = sampleFrame()
  const tiles = encodeTurboTiles(encodeFrame(frame))
  // 576×1024 mit 55 % Rahmengröße: nur etwa 3,3 Pixel pro Kachel.
  const image = renderScaledPerspective(tiles, 576, 1024, 0.55)
  const detection = detectTurbo(image)
  expect(detection.corners).not.toBeNull()
  expect(detection.frame).not.toBeNull()
  expect([...detection.frame!.payload]).toEqual([...frame.payload])
})

test('Homographie bildet die Ecken richtig ab', () => {
  const h = solveHomography(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 1, y: 1 },
    ],
    [
      { x: 10, y: 20 },
      { x: 110, y: 20 },
      { x: 10, y: 220 },
      { x: 110, y: 220 },
    ],
  )
  expect(h).not.toBeNull()
  const map = (x: number, y: number) => ({
    x: (h![0] * x + h![1] * y + h![2]) / (h![6] * x + h![7] * y + 1),
    y: (h![3] * x + h![4] * y + h![5]) / (h![6] * x + h![7] * y + 1),
  })
  expect(map(0, 0)).toEqual({ x: 10, y: 20 })
  expect(map(1, 1)).toEqual({ x: 110, y: 220 })
})
