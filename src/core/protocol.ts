import { base45Decode, base45Encode } from './base45'
import { crc32 } from './crc32'

export const MAGIC_0 = 0x4c // L
export const MAGIC_1 = 0x42 // B
export const PROTOCOL_VERSION = 1
export const TYPE_META = 1
export const TYPE_DATA = 2
export const HEADER_SIZE = 14
export const CRC_SIZE = 4
export const FRAME_OVERHEAD = HEADER_SIZE + CRC_SIZE
export const TEXT_PREFIX = 'LB1:'
export const MAX_FRAMES = 65535
export const MAX_PAYLOAD = 65000

export type FrameType = typeof TYPE_META | typeof TYPE_DATA

export interface Frame {
  type: FrameType
  transferId: number
  seq: number
  total: number
  payload: Uint8Array
}

export interface TransferMeta {
  v: 1
  kind: 'file' | 'signal'
  name: string
  mime: string
  size: number
  crc32: number
  chunkSize: number
  total: number
  signalType?: 'offer' | 'answer'
}

export interface CreateTransferOptions {
  name: string
  mime: string
  kind?: 'file' | 'signal'
  signalType?: 'offer' | 'answer'
  chunkSize?: number
  transferId?: number
}

export interface TransferFrames {
  transferId: number
  meta: TransferMeta
  metaFrame: Uint8Array
  dataFrames: Uint8Array[]
  frames: Uint8Array[]
  crc32: number
  total: number
}

export function randomTransferId(): number {
  const cryptoObj = globalThis.crypto
  if (cryptoObj?.getRandomValues) {
    const value = new Uint32Array(1)
    cryptoObj.getRandomValues(value)
    return value[0] >>> 0
  }
  return (Math.floor(Math.random() * 0xffffffff) + 1) >>> 0
}

export function encodeFrame(frame: Frame): Uint8Array {
  const payload = frame.payload
  if (payload.length > MAX_PAYLOAD) throw new Error('Rahmen ist zu groß')
  const out = new Uint8Array(HEADER_SIZE + payload.length + CRC_SIZE)
  const view = new DataView(out.buffer)
  out[0] = MAGIC_0
  out[1] = MAGIC_1
  out[2] = PROTOCOL_VERSION
  out[3] = frame.type
  view.setUint32(4, frame.transferId >>> 0, false)
  view.setUint16(8, frame.seq & 0xffff, false)
  view.setUint16(10, frame.total & 0xffff, false)
  view.setUint16(12, payload.length, false)
  out.set(payload, HEADER_SIZE)
  const checksum = crc32(out.subarray(0, HEADER_SIZE + payload.length))
  view.setUint32(HEADER_SIZE + payload.length, checksum, false)
  return out
}

export function decodeFrame(bytes: Uint8Array): Frame | null {
  if (bytes.length < FRAME_OVERHEAD) return null
  if (bytes[0] !== MAGIC_0 || bytes[1] !== MAGIC_1) return null
  if (bytes[2] !== PROTOCOL_VERSION) return null
  const type = bytes[3]
  if (type !== TYPE_META && type !== TYPE_DATA) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const transferId = view.getUint32(4, false)
  const seq = view.getUint16(8, false)
  const total = view.getUint16(10, false)
  const payloadLength = view.getUint16(12, false)
  const end = HEADER_SIZE + payloadLength
  if (bytes.length < end + CRC_SIZE) return null
  const expected = view.getUint32(end, false)
  if (crc32(bytes.subarray(0, end)) !== expected) return null
  return {
    type,
    transferId,
    seq,
    total,
    payload: bytes.slice(HEADER_SIZE, end),
  }
}

export function encodeFrameText(frame: Uint8Array): string {
  return TEXT_PREFIX + base45Encode(frame)
}

export function decodeFrameText(text: string): Frame | null {
  if (!text.startsWith(TEXT_PREFIX)) return null
  try {
    const bytes = base45Decode(text.slice(TEXT_PREFIX.length))
    return decodeFrame(bytes)
  } catch {
    return null
  }
}

/** Kompakte Binärform der Metadaten. Sie passt auch in kleine Terminal-QR-Codes. */
export function encodeMetaBinary(meta: TransferMeta): Uint8Array {
  const name = new TextEncoder().encode(meta.name)
  const mime = new TextEncoder().encode(meta.mime)
  if (name.length > 255 || mime.length > 255) throw new Error('Name oder Typ ist zu lang')
  const out = new Uint8Array(17 + name.length + mime.length)
  const view = new DataView(out.buffer)
  out[0] = 1
  out[1] = meta.kind === 'signal' ? 1 : 0
  out[2] = meta.signalType === 'offer' ? 1 : meta.signalType === 'answer' ? 2 : 0
  view.setUint32(3, meta.size >>> 0, false)
  view.setUint32(7, meta.crc32 >>> 0, false)
  view.setUint16(11, meta.chunkSize, false)
  view.setUint16(13, meta.total, false)
  out[15] = name.length
  out[16] = mime.length
  out.set(name, 17)
  out.set(mime, 17 + name.length)
  return out
}

export function parseMeta(payload: Uint8Array): TransferMeta {
  if (payload.length >= 17 && payload[0] === 1) {
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
    const kind = payload[1] === 1 ? 'signal' : 'file'
    const signalType = payload[2] === 1 ? 'offer' : payload[2] === 2 ? 'answer' : undefined
    const size = view.getUint32(3, false)
    const checksum = view.getUint32(7, false)
    const chunkSize = view.getUint16(11, false)
    const total = view.getUint16(13, false)
    const nameLength = payload[15]
    const mimeLength = payload[16]
    if (17 + nameLength + mimeLength > payload.length) throw new Error('Metadaten sind unvollständig')
    const name = new TextDecoder().decode(payload.subarray(17, 17 + nameLength))
    const mime = new TextDecoder().decode(payload.subarray(17 + nameLength, 17 + nameLength + mimeLength))
    if (!name || chunkSize < 1 || total > MAX_FRAMES) throw new Error('Metadaten sind ungültig')
    return { v: 1, kind, name, mime, size, crc32: checksum, chunkSize, total, ...(signalType ? { signalType } : {}) }
  }
  const raw = JSON.parse(new TextDecoder().decode(payload)) as Partial<TransferMeta>
  if (!raw || raw.v !== 1) throw new Error('Unbekannte Version')
  if (raw.kind !== 'file' && raw.kind !== 'signal') throw new Error('Unbekannte Art')
  if (typeof raw.name !== 'string' || !raw.name) throw new Error('Name fehlt')
  if (typeof raw.mime !== 'string') throw new Error('Typ fehlt')
  if (typeof raw.size !== 'number' || raw.size < 0) throw new Error('Größe fehlt')
  if (typeof raw.crc32 !== 'number') throw new Error('Prüfsumme fehlt')
  if (typeof raw.chunkSize !== 'number' || raw.chunkSize < 1) throw new Error('Blockgröße fehlt')
  if (typeof raw.total !== 'number' || raw.total < 0 || raw.total > MAX_FRAMES) throw new Error('Anzahl fehlt')
  if (raw.signalType !== undefined && raw.signalType !== 'offer' && raw.signalType !== 'answer') {
    throw new Error('Signaltyp fehlt')
  }
  return raw as TransferMeta
}

export function createTransferFrames(data: Uint8Array, options: CreateTransferOptions): TransferFrames {
  const chunkSize = Math.max(1, Math.min(Math.floor(options.chunkSize ?? 400), MAX_PAYLOAD - FRAME_OVERHEAD))
  const total = Math.ceil(data.length / chunkSize)
  if (total > MAX_FRAMES) throw new Error('Die Datei ist zu groß für den Licht-Modus.')
  const transferId = options.transferId ?? randomTransferId()
  const fileCrc = crc32(data)
  const meta: TransferMeta = {
    v: 1,
    kind: options.kind ?? 'file',
    name: options.name,
    mime: options.mime,
    size: data.length,
    crc32: fileCrc,
    chunkSize,
    total,
    ...(options.signalType ? { signalType: options.signalType } : {}),
  }
  const metaPayload = encodeMetaBinary(meta)
  if (metaPayload.length > MAX_PAYLOAD) throw new Error('Metadaten sind zu groß')
  const metaFrame = encodeFrame({ type: TYPE_META, transferId, seq: 0, total: 0, payload: metaPayload })
  const dataFrames: Uint8Array[] = []
  for (let seq = 0; seq < total; seq++) {
    const start = seq * chunkSize
    const payload = data.subarray(start, Math.min(data.length, start + chunkSize))
    dataFrames.push(encodeFrame({ type: TYPE_DATA, transferId, seq, total, payload }))
  }
  return {
    transferId,
    meta,
    metaFrame,
    dataFrames,
    frames: [metaFrame, ...dataFrames],
    crc32: fileCrc,
    total,
  }
}

export type AddFrameStatus = 'ignored' | 'meta' | 'data' | 'duplicate' | 'complete' | 'corrupt'

/** So viele Datenrahmen liegen höchstens zwischen zwei Startrahmen. */
export const META_REPEAT_EVERY = 24

/** Nach dieser Pause ohne eigene Rahmen darf ein neuer Startrahmen den Empfang übernehmen. */
export const STALE_TRANSFER_MS = 2500

export interface ScheduledFrame {
  frame: Uint8Array
  /** Nummer des Datenrahmens oder null für den Startrahmen. */
  dataIndex: number | null
}

/**
 * Reiht die Rahmen für die Anzeige aneinander und schiebt den Startrahmen
 * regelmäßig ein. So findet ein Empfänger, der später dazukommt, den Start
 * in wenigen Sekunden – auch bei großen Dateien mit tausenden Rahmen.
 */
export function buildFrameSchedule(
  transfer: Pick<TransferFrames, 'metaFrame' | 'dataFrames'>,
  metaEvery = META_REPEAT_EVERY,
): ScheduledFrame[] {
  const every = Math.max(1, Math.floor(metaEvery))
  const schedule: ScheduledFrame[] = [{ frame: transfer.metaFrame, dataIndex: null }]
  const data = transfer.dataFrames
  for (let i = 0; i < data.length; i++) {
    schedule.push({ frame: data[i], dataIndex: i })
    if ((i + 1) % every === 0 && i + 1 < data.length) {
      schedule.push({ frame: transfer.metaFrame, dataIndex: null })
    }
  }
  return schedule
}

export interface AddFrameResult {
  status: AddFrameStatus
  received: number
  total: number
  meta?: TransferMeta
  data?: Uint8Array
}

function concatParts(parts: Uint8Array[]): Uint8Array {
  let length = 0
  for (const part of parts) length += part.length
  const out = new Uint8Array(length)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Sammelt Rahmen in beliebiger Reihenfolge und setzt die Datei am Ende zusammen. */
export class FrameCollector {
  private transferId: number | null = null
  private meta: TransferMeta | null = null
  private chunks = new Map<number, Uint8Array>()
  private expectedTotal = 0
  private lastFrameAt = 0

  get progress(): { received: number; total: number; meta: TransferMeta | null } {
    return {
      received: this.chunks.size,
      total: this.meta?.total ?? this.expectedTotal,
      meta: this.meta,
    }
  }

  reset(): void {
    this.transferId = null
    this.meta = null
    this.chunks.clear()
    this.expectedTotal = 0
    this.lastFrameAt = 0
  }

  addFrame(frame: Frame, now = Date.now()): AddFrameResult {
    if (this.transferId !== null && frame.transferId !== this.transferId) {
      // Hängt der laufende Empfang fest und kommt ein gültiger Startrahmen von
      // einer neuen Übertragung, übernimmt der Sammler sie von selbst.
      const stale = now - this.lastFrameAt > STALE_TRANSFER_MS
      const empty = !this.meta && this.chunks.size === 0
      if (frame.type !== TYPE_META || (!stale && !empty)) {
        return { status: 'ignored', received: this.chunks.size, total: this.meta?.total ?? this.expectedTotal }
      }
      try {
        parseMeta(frame.payload)
      } catch {
        return { status: 'ignored', received: this.chunks.size, total: this.meta?.total ?? this.expectedTotal }
      }
      this.reset()
    }
    if (this.transferId === null) this.transferId = frame.transferId
    this.lastFrameAt = now

    if (frame.type === TYPE_META) {
      let meta: TransferMeta
      try {
        meta = parseMeta(frame.payload)
      } catch {
        return { status: 'ignored', received: this.chunks.size, total: this.meta?.total ?? this.expectedTotal }
      }
      if (this.meta && (this.meta.total !== meta.total || this.meta.crc32 !== meta.crc32 || this.meta.size !== meta.size)) {
        return { status: 'ignored', received: this.chunks.size, total: this.meta.total, meta: this.meta }
      }
      if (this.chunks.size > 0 && this.expectedTotal && meta.total !== this.expectedTotal) {
        return { status: 'ignored', received: this.chunks.size, total: this.expectedTotal, meta: meta }
      }
      this.meta = meta
      this.expectedTotal = meta.total
      const complete = this.tryComplete()
      if (complete) return complete
      return { status: 'meta', received: this.chunks.size, total: this.expectedTotal, meta }
    }

    if (frame.seq >= frame.total) {
      return { status: 'ignored', received: this.chunks.size, total: this.meta?.total ?? this.expectedTotal }
    }
    if (this.expectedTotal && frame.total !== this.expectedTotal) {
      return { status: 'ignored', received: this.chunks.size, total: this.expectedTotal, meta: this.meta ?? undefined }
    }
    this.expectedTotal = frame.total
    if (this.chunks.has(frame.seq)) {
      return { status: 'duplicate', received: this.chunks.size, total: this.expectedTotal, meta: this.meta ?? undefined }
    }
    this.chunks.set(frame.seq, frame.payload.slice())
    const complete = this.tryComplete()
    if (complete) return complete
    return { status: 'data', received: this.chunks.size, total: this.expectedTotal, meta: this.meta ?? undefined }
  }

  private tryComplete(): AddFrameResult | null {
    if (!this.meta) return null
    if (this.chunks.size !== this.meta.total) return null
    const parts: Uint8Array[] = []
    for (let seq = 0; seq < this.meta.total; seq++) {
      const part = this.chunks.get(seq)
      if (!part) return null
      parts.push(part)
    }
    const data = concatParts(parts)
    if (data.length !== this.meta.size || crc32(data) !== this.meta.crc32) {
      this.chunks.clear()
      return { status: 'corrupt', received: 0, total: this.meta.total, meta: this.meta }
    }
    return {
      status: 'complete',
      received: this.meta.total,
      total: this.meta.total,
      meta: this.meta,
      data,
    }
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const formatted = value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)
  return `${formatted.replace('.', ',')} ${units[unit]}`
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '–'
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  if (minutes < 60) return `${minutes} min ${rest} s`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${minutes % 60} min`
}
