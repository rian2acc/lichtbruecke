import { expect, test } from 'bun:test'
import {
  createTransferFrames,
  decodeFrame,
  encodeFrame,
  type Frame,
} from '../src/core/protocol'
import {
  decodePrismaFromImageData,
  detectPrisma,
  encodePrismaTiles,
  PRISMA_CHUNK_SIZE,
  PRISMA_CODE_OFFSET,
  PRISMA_DATA_COL0,
  PRISMA_DATA_ROW0,
  PRISMA_GRID,
  PRISMA_MAX_BYTES,
  prismaTilesToRgba,
  type PrismaDetection,
} from '../src/core/prisma'
import { solveHomography, type RgbaImage } from '../src/core/turbo'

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
  const data = bytes(2000, 19)
  const transfer = createTransferFrames(data, {
    name: 'prisma-test.bin',
    mime: 'application/octet-stream',
    chunkSize: 2000,
    transferId: 7777,
  })
  return decodeFrame(transfer.dataFrames[0])!
}

function renderAxisAligned(tiles: Uint8Array, scale: number): RgbaImage {
  const small = prismaTilesToRgba(tiles)
  const width = PRISMA_GRID * scale
  const data = new Uint8ClampedArray(width * width * 4)
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const sx = Math.floor(x / scale)
      const sy = Math.floor(y / scale)
      const si = (sy * PRISMA_GRID + sx) * 4
      const di = (y * width + x) * 4
      data[di] = small.data[si]
      data[di + 1] = small.data[si + 1]
      data[di + 2] = small.data[si + 2]
      data[di + 3] = 255
    }
  }
  return { width, height: width, data }
}

function renderScaledPerspective(tiles: Uint8Array, width: number, height: number, fraction: number): RgbaImage {
  const small = prismaTilesToRgba(tiles)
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
    { x: PRISMA_GRID, y: 0 },
    { x: 0, y: PRISMA_GRID },
    { x: PRISMA_GRID, y: PRISMA_GRID },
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
      if (u < 0 || v < 0 || u >= PRISMA_GRID || v >= PRISMA_GRID) continue
      const si = (Math.floor(v) * PRISMA_GRID + Math.floor(u)) * 4
      const di = (y * width + x) * 4
      data[di] = small.data[si]
      data[di + 1] = small.data[si + 1]
      data[di + 2] = small.data[si + 2]
    }
  }
  return { width, height, data }
}

function gaussianBlur(image: RgbaImage): RgbaImage {
  const { width, height, data } = image
  const kernel = [1, 2, 1]
  const temp = new Float32Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0
        for (let d = -1; d <= 1; d++) {
          const xx = Math.min(width - 1, Math.max(0, x + d))
          sum += data[(y * width + xx) * 4 + ch] * kernel[d + 1]
        }
        temp[(y * width + x) * 3 + ch] = sum / 4
      }
    }
  }
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0
        for (let d = -1; d <= 1; d++) {
          const yy = Math.min(height - 1, Math.max(0, y + d))
          sum += temp[(yy * width + x) * 3 + ch] * kernel[d + 1]
        }
        out[(y * width + x) * 4 + ch] = sum / 4
      }
      out[(y * width + x) * 4 + 3] = 255
    }
  }
  return { width, height, data: out }
}

function addNoise(image: RgbaImage, amplitude: number, seed = 7): RgbaImage {
  let value = seed
  const random = () => {
    value = (value * 1103515245 + 12345) & 0x7fffffff
    return (value / 0x7fffffff) * 2 - 1
  }
  const data = new Uint8ClampedArray(image.data.length)
  for (let i = 0; i < image.data.length; i += 4) {
    data[i] = image.data[i] + random() * amplitude
    data[i + 1] = image.data[i + 1] + random() * amplitude
    data[i + 2] = image.data[i + 2] + random() * amplitude
    data[i + 3] = 255
  }
  return { width: image.width, height: image.height, data }
}

function transformPixels(image: RgbaImage, fn: (x: number, y: number, rgb: [number, number, number]) => [number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(image.data.length)
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4
      const rgb = fn(x, y, [image.data[i], image.data[i + 1], image.data[i + 2]])
      data[i] = rgb[0]
      data[i + 1] = rgb[1]
      data[i + 2] = rgb[2]
      data[i + 3] = 255
    }
  }
  return { width: image.width, height: image.height, data }
}

function expectFrame(detection: PrismaDetection, frame: Frame): void {
  expect(detection.frame).not.toBeNull()
  expect(detection.frame!.transferId).toBe(frame.transferId)
  expect(detection.frame!.seq).toBe(frame.seq)
  expect([...detection.frame!.payload]).toEqual([...frame.payload])
}

test('Prisma liest alle acht Farben aus einem geraden Bild', () => {
  const frame = sampleFrame()
  const tiles = encodePrismaTiles(encodeFrame(frame))
  const detection = detectPrisma(renderAxisAligned(tiles, 8))
  expectFrame(detection, frame)
  expect(detection.corners).not.toBeNull()
  expect(detection.markerCount).toBe(4)
  expect(Math.abs(detection.corners!.tl.x - 2.5 * 8)).toBeLessThan(4)
  expect(Math.abs(detection.corners!.br.x - (PRISMA_GRID - 2.5) * 8)).toBeLessThan(4)
})

test('Ein voller Prisma-Rahmen mit 4761 Bytes wird schräg gelesen', () => {
  expect(PRISMA_CHUNK_SIZE).toBe(4761)
  expect(PRISMA_MAX_BYTES).toBe(4779)
  const data = bytes(PRISMA_CHUNK_SIZE * 2 + 100, 41)
  const transfer = createTransferFrames(data, {
    name: 'voll.bin',
    mime: 'application/octet-stream',
    chunkSize: PRISMA_CHUNK_SIZE,
    transferId: 4321,
  })
  const frame = decodeFrame(transfer.dataFrames[0])!
  expect(frame.payload.length).toBe(PRISMA_CHUNK_SIZE)
  const raw = encodeFrame(frame)
  expect(raw.length).toBe(PRISMA_MAX_BYTES)
  const tiles = encodePrismaTiles(raw)
  expectFrame(detectPrisma(renderScaledPerspective(tiles, 720, 1280, 0.55)), frame)
})

test('Prisma bleibt bei Helligkeitsverlauf und Farbstich lesbar', () => {
  const frame = sampleFrame()
  const tiles = encodePrismaTiles(encodeFrame(frame))
  const image = renderScaledPerspective(tiles, 720, 1280, 0.55)
  // Oben hell, unten dunkel, dazu ein warmes Gelb und weniger Blau.
  const shaded = transformPixels(image, (_x, y, [r, g, b]) => {
    const light = 1 - 0.42 * (y / image.height)
    return [r * light * 0.96, g * light * 0.9, b * light * 0.74]
  })
  const detection = detectPrisma(shaded)
  expect(detection.corners).not.toBeNull()
  expectFrame(detection, frame)
})

test('Prisma bleibt bei Unschärfe und Rauschen lesbar', () => {
  const frame = sampleFrame()
  const tiles = encodePrismaTiles(encodeFrame(frame))
  // 80 % der kurzen Bildseite: Der Code füllt das Kamerabild fast aus.
  const image = addNoise(gaussianBlur(renderScaledPerspective(tiles, 720, 1280, 0.8)), 10)
  expectFrame(detectPrisma(image), frame)
})

test('Ein dunkles Prisma-Bild wird noch erkannt', () => {
  const frame = sampleFrame()
  const tiles = encodePrismaTiles(encodeFrame(frame))
  const dark = transformPixels(renderAxisAligned(tiles, 8), (_x, _y, [r, g, b]) => [r * 0.42, g * 0.42, b * 0.42])
  const detection = detectPrisma(dark)
  expect(detection.corners).not.toBeNull()
  expectFrame(detection, frame)
})

test('Prisma liefert die Ecken auch ohne lesbaren Rahmen', () => {
  const frame = sampleFrame()
  const tiles = encodePrismaTiles(encodeFrame(frame))
  const index = (PRISMA_CODE_OFFSET + PRISMA_DATA_ROW0) * PRISMA_GRID + PRISMA_CODE_OFFSET + PRISMA_DATA_COL0
  tiles[index] ^= 7
  const detection = detectPrisma(renderAxisAligned(tiles, 8))
  expect(detection.frame).toBeNull()
  expect(detection.corners).not.toBeNull()
  expect(detection.markerCount).toBe(4)
})

test('Ein leeres Bild ergibt keinen Prisma-Rahmen', () => {
  const image: RgbaImage = {
    width: 64,
    height: 64,
    data: new Uint8ClampedArray(64 * 64 * 4).fill(255),
  }
  const detection = detectPrisma(image)
  expect(detection.frame).toBeNull()
  expect(detection.corners).toBeNull()
  expect(decodePrismaFromImageData(image)).toBeNull()
})
