import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { crc32 } from '../src/core/crc32'

const OUT = join(import.meta.dir, '..', 'web', 'icons')
mkdirSync(OUT, { recursive: true })

type Rgb = [number, number, number]

const INK: Rgb = [11, 27, 43]
const PAPER: Rgb = [248, 250, 251]
const COBALT: Rgb = [31, 75, 255]
const ORANGE: Rgb = [255, 90, 42]
const MINT: Rgb = [140, 224, 195]

function render(size: number): Uint8Array {
  const ss = 2
  const big = size * ss
  const pixels = new Uint8Array(big * big * 4)
  const scale = big / 512

  const setPixel = (x: number, y: number, color: Rgb) => {
    if (x < 0 || y < 0 || x >= big || y >= big) return
    const i = (y * big + x) * 4
    pixels[i] = color[0]
    pixels[i + 1] = color[1]
    pixels[i + 2] = color[2]
    pixels[i + 3] = 255
  }

  for (let y = 0; y < big; y++) {
    for (let x = 0; x < big; x++) setPixel(x, y, INK)
  }

  const circle = (cx: number, cy: number, radius: number, color: Rgb) => {
    const r = radius * scale
    const x0 = Math.floor(cx * scale - r)
    const x1 = Math.ceil(cx * scale + r)
    const y0 = Math.floor(cy * scale - r)
    const y1 = Math.ceil(cy * scale + r)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx * scale
        const dy = y + 0.5 - cy * scale
        if (dx * dx + dy * dy <= r * r) setPixel(x, y, color)
      }
    }
  }

  const capsule = (x0: number, x1: number, cy: number, thickness: number, color: Rgb) => {
    const r = (thickness / 2) * scale
    const left = x0 * scale
    const right = x1 * scale
    const centerY = cy * scale
    for (let y = Math.floor(centerY - r); y <= Math.ceil(centerY + r); y++) {
      for (let x = Math.floor(left - r); x <= Math.ceil(right + r); x++) {
        const px = x + 0.5
        const py = y + 0.5
        const clampedX = Math.max(left, Math.min(right, px))
        const dx = px - clampedX
        const dy = py - centerY
        if (dx * dx + dy * dy <= r * r) setPixel(x, y, color)
      }
    }
  }

  circle(128, 256, 42, PAPER)
  circle(384, 256, 42, PAPER)
  capsule(176, 336, 215, 22, COBALT)
  capsule(176, 336, 256, 22, ORANGE)
  capsule(176, 336, 297, 22, MINT)

  // 2x2 herunterrechnen für weiche Kanten.
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let dy = 0; dy < ss; dy++) {
        for (let dx = 0; dx < ss; dx++) {
          const i = ((y * ss + dy) * big + (x * ss + dx)) * 4
          r += pixels[i]
          g += pixels[i + 1]
          b += pixels[i + 2]
        }
      }
      const o = (y * size + x) * 4
      out[o] = Math.round(r / (ss * ss))
      out[o + 1] = Math.round(g / (ss * ss))
      out[o + 2] = Math.round(b / (ss * ss))
      out[o + 3] = 255
    }
  }
  return out
}

function chunk(type: string, data: Uint8Array): Buffer {
  const typeBytes = Buffer.from(type, 'ascii')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const crcInput = Buffer.concat([typeBytes, Buffer.from(data)])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(new Uint8Array(crcInput)), 0)
  return Buffer.concat([length, typeBytes, Buffer.from(data), checksum])
}

function encodePng(size: number, rgba: Uint8Array): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1)
    raw[rowStart] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(raw, rowStart + 1)
  }
  const idat = deflateSync(raw, { level: 9 })
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array())])
}

for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
] as const) {
  writeFileSync(join(OUT, name), encodePng(size, render(size)))
  console.log(`geschrieben: web/icons/${name}`)
}
