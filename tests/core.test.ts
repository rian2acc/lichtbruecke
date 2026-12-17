import { expect, test } from 'bun:test'
import { base45Decode, base45Encode } from '../src/core/base45'
import { Crc32, crc32 } from '../src/core/crc32'
import {
  createTransferFrames,
  decodeFrame,
  decodeFrameText,
  encodeFrame,
  encodeFrameText,
  encodeMetaBinary,
  formatBytes,
  FrameCollector,
  parseMeta,
  TYPE_DATA,
  TYPE_META,
  type TransferMeta,
} from '../src/core/protocol'
import { decodeQrTextToFrame, encodeFrameToQrText, makeQrMatrix } from '../src/core/qr'

function bytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length)
  let value = seed
  for (let i = 0; i < length; i++) {
    value = (value * 1103515245 + 12345) & 0x7fffffff
    out[i] = value & 0xff
  }
  return out
}

test('Base45 kodiert und dekodiert beliebige Längen', () => {
  for (let length = 0; length <= 80; length++) {
    const input = bytes(length, length + 3)
    const text = base45Encode(input)
    expect(text).toMatch(/^[0-9A-Z $%*+\-./:]*$/)
    expect([...base45Decode(text)]).toEqual([...input])
  }
  expect(() => base45Decode('A')).toThrow()
  expect(() => base45Decode('!!!')).toThrow()
})

test('CRC32 stimmt mit dem bekannten Prüfwert überein', () => {
  const data = new TextEncoder().encode('123456789')
  expect(crc32(data)).toBe(0xcbf43926)
  const incremental = new Crc32()
  incremental.update(data.subarray(0, 4)).update(data.subarray(4))
  expect(incremental.digest()).toBe(0xcbf43926)
})

test('Rahmen überstehen Kodierung und Prüfung', () => {
  const payload = bytes(300, 7)
  const frame = encodeFrame({ type: TYPE_DATA, transferId: 0x12345678, seq: 5, total: 9, payload })
  const decoded = decodeFrame(frame)
  expect(decoded).not.toBeNull()
  expect(decoded!.type).toBe(TYPE_DATA)
  expect(decoded!.transferId).toBe(0x12345678)
  expect(decoded!.seq).toBe(5)
  expect(decoded!.total).toBe(9)
  expect([...decoded!.payload]).toEqual([...payload])

  const broken = frame.slice()
  broken[20] ^= 0xff
  expect(decodeFrame(broken)).toBeNull()
  expect(decodeFrame(frame.subarray(0, 10))).toBeNull()
})

test('QR-Text und Binärformat tragen denselben Rahmen', () => {
  const frame = encodeFrame({
    type: TYPE_META,
    transferId: 42,
    seq: 0,
    total: 0,
    payload: new TextEncoder().encode('hallo'),
  })
  const text = encodeFrameText(frame)
  expect(text.startsWith('LB1:')).toBe(true)
  const decoded = decodeFrameText(text)
  expect(decoded).not.toBeNull()
  expect(new TextDecoder().decode(decoded!.payload)).toBe('hallo')

  const qrText = encodeFrameToQrText(frame)
  expect(qrText).toBe(text)
  expect(decodeQrTextToFrame(qrText)?.transferId).toBe(42)
  expect(decodeQrTextToFrame('LB1:!!!')).toBeNull()
  expect(decodeQrTextToFrame('https://example.com')).toBeNull()
})

test('QR-Matrix wächst mit der Textlänge', () => {
  const small = makeQrMatrix('LB1:ABC', 'M')
  const large = makeQrMatrix('LB1:' + 'A'.repeat(600), 'M')
  expect(small.size).toBeGreaterThanOrEqual(21)
  expect(large.size).toBeGreaterThan(small.size)
  expect(small.isDark(0, 0)).toBe(true)
})

test('Metadaten bleiben kompakt und lesbar', () => {
  const meta: TransferMeta = {
    v: 1,
    kind: 'file',
    name: 'Urlaub am Meer 2026.jpg',
    mime: 'image/jpeg',
    size: 123456,
    crc32: 0xdeadbeef,
    chunkSize: 500,
    total: 247,
  }
  const encoded = encodeMetaBinary(meta)
  expect(encoded.length).toBeLessThan(80)
  expect(parseMeta(encoded)).toEqual(meta)

  const signal: TransferMeta = {
    v: 1,
    kind: 'signal',
    signalType: 'offer',
    name: 'signal-offer.bin',
    mime: 'application/octet-stream',
    size: 10,
    crc32: 1,
    chunkSize: 500,
    total: 1,
  }
  expect(parseMeta(encodeMetaBinary(signal))).toEqual(signal)
})

test('Sammler setzt Rahmen in beliebiger Reihenfolge zusammen', () => {
  const data = bytes(4321, 11)
  const transfer = createTransferFrames(data, {
    name: 'test.bin',
    mime: 'application/octet-stream',
    chunkSize: 500,
    transferId: 77,
  })
  expect(transfer.total).toBe(9)
  expect(transfer.frames.length).toBe(10)

  const collector = new FrameCollector()
  const dataFrames = transfer.frames.slice(1)
  // Daten zuerst, in umgekehrter Reihenfolge, mit Dubletten.
  for (const raw of [...dataFrames].reverse()) {
    const frame = decodeFrame(raw)!
    const result = collector.addFrame(frame)
    expect(result.status === 'data' || result.status === 'duplicate').toBe(true)
    collector.addFrame(frame)
  }
  const metaFrame = decodeFrame(transfer.metaFrame)!
  const final = collector.addFrame(metaFrame)
  expect(final.status).toBe('complete')
  expect(final.meta?.name).toBe('test.bin')
  expect([...final.data!]).toEqual([...data])
})

test('Sammler ignoriert fremde Rahmen und leere Dateien funktionieren', () => {
  const collector = new FrameCollector()
  const a = createTransferFrames(bytes(100, 1), { name: 'a.bin', mime: 'application/octet-stream', chunkSize: 50, transferId: 1 })
  const b = createTransferFrames(bytes(100, 2), { name: 'b.bin', mime: 'application/octet-stream', chunkSize: 50, transferId: 2 })
  expect(collector.addFrame(decodeFrame(a.frames[0])!).status).toBe('meta')
  expect(collector.addFrame(decodeFrame(b.frames[0])!).status).toBe('ignored')

  const empty = createTransferFrames(new Uint8Array(0), { name: 'leer.txt', mime: 'text/plain', chunkSize: 50, transferId: 3 })
  const emptyCollector = new FrameCollector()
  const result = emptyCollector.addFrame(decodeFrame(empty.frames[0])!)
  expect(result.status).toBe('complete')
  expect(result.data?.length).toBe(0)
})

test('Größen werden lesbar formatiert', () => {
  expect(formatBytes(0)).toBe('0 B')
  expect(formatBytes(1024)).toBe('1,00 KB')
  expect(formatBytes(1536)).toBe('1,50 KB')
  expect(formatBytes(5 * 1024 * 1024)).toBe('5,00 MB')
})
