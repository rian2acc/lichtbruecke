import { expect, test } from 'bun:test'
import { createTransferFrames, decodeFrame, encodeFrame, type Frame } from '../src/core/protocol'
import {
  decodeTurboFromImageData,
  encodeTurboTiles,
  solveHomography,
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

