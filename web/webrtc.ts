import { Crc32 } from '../src/core/crc32'
import { createTransferFrames, type TransferMeta } from '../src/core/protocol'

export interface SignalPayload {
  type: 'offer' | 'answer'
  sdp: string
}

export interface SignalFrames {
  frames: Uint8Array[]
  meta: TransferMeta
}

const SIGNAL_CHUNK = 400
const READ_BLOCK = 1024 * 1024
const DEFAULT_CHUNK = 64 * 1024
const MAX_CHUNK = 256 * 1024
const HIGH_WATER = 8 * 1024 * 1024
const LOW_WATER = 2 * 1024 * 1024

/**
 * Wählt die Sendegröße für den Datenkanal. Der Browser meldet nach dem Verbinden,
 * wie große Nachrichten sicher sind. Größere Stücke sparen viel Verwaltungsarbeit.
 */
export function chooseDataChunkSize(pc?: RTCPeerConnection | null): number {
  const max = pc?.sctp?.maxMessageSize
  if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0) return DEFAULT_CHUNK
  return Math.min(Math.floor(max), MAX_CHUNK)
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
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

export async function compressSignal(payload: SignalPayload): Promise<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify(payload))
  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([json as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
      const out = new Uint8Array(1 + compressed.length)
      out[0] = 1
      out.set(compressed, 1)
      return out
    } catch {
      // Ohne Kompression geht es auch, nur mit mehr Rahmen.
    }
  }
  const out = new Uint8Array(1 + json.length)
  out[0] = 0
  out.set(json, 1)
  return out
}

export async function decompressSignal(bytes: Uint8Array): Promise<SignalPayload> {
  if (bytes.length < 1) throw new Error('Leeres Signal')
  const flag = bytes[0]
  const body = bytes.subarray(1)
  let jsonBytes: Uint8Array
  if (flag === 1) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('Dieser Browser kann das komprimierte Signal nicht lesen.')
    }
    const stream = new Blob([body as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
    jsonBytes = new Uint8Array(await new Response(stream).arrayBuffer())
  } else {
    jsonBytes = body
  }
  const parsed = JSON.parse(new TextDecoder().decode(jsonBytes)) as Partial<SignalPayload>
  if ((parsed.type !== 'offer' && parsed.type !== 'answer') || typeof parsed.sdp !== 'string') {
    throw new Error('Ungültiges Verbindungssignal')
  }
  return { type: parsed.type, sdp: parsed.sdp }
}

export function createSignalFrames(payload: SignalPayload, compressed: Uint8Array): SignalFrames {
  const transfer = createTransferFrames(compressed, {
    name: `signal-${payload.type}.bin`,
    mime: 'application/octet-stream',
    kind: 'signal',
    signalType: payload.type,
    chunkSize: SIGNAL_CHUNK,
  })
  return { frames: transfer.frames, meta: transfer.meta }
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 3500): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
    const timer = setTimeout(finish, timeoutMs)
    pc.addEventListener('icegatheringstatechange', check)
  })
}

export interface OfferSession {
  pc: RTCPeerConnection
  dc: RTCDataChannel
  sdp: string
}

export async function createOfferSession(): Promise<OfferSession> {
  const pc = new RTCPeerConnection({ iceServers: [] })
  const dc = pc.createDataChannel('lichtbruecke', { ordered: true })
  dc.binaryType = 'arraybuffer'
  const offer = await pc.createOffer()
  await pc.setLocalDescription(offer)
  await waitForIceGathering(pc)
  const sdp = pc.localDescription?.sdp
  if (!sdp) throw new Error('Der Browser hat keine Verbindungsdaten erzeugt.')
  return { pc, dc, sdp }
}

export interface AnswerSession {
  pc: RTCPeerConnection
  sdp: string
}

export async function createAnswerSession(
  offerSdp: string,
  onDataChannel: (channel: RTCDataChannel) => void,
): Promise<AnswerSession> {
  const pc = new RTCPeerConnection({ iceServers: [] })
  pc.ondatachannel = (event) => {
    event.channel.binaryType = 'arraybuffer'
    onDataChannel(event.channel)
  }
  await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp })
  const answer = await pc.createAnswer()
  await pc.setLocalDescription(answer)
  await waitForIceGathering(pc)
  const sdp = pc.localDescription?.sdp
  if (!sdp) throw new Error('Der Browser hat keine Antwortdaten erzeugt.')
  return { pc, sdp }
}

export async function acceptAnswer(pc: RTCPeerConnection, answerSdp: string): Promise<void> {
  await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })
}

export function waitForDataChannelOpen(dc: RTCDataChannel, timeoutMs = 20000): Promise<void> {
  if (dc.readyState === 'open') return Promise.resolve()
  return new Promise((resolve, reject) => {
    let done = false
    const finish = (error?: Error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      dc.removeEventListener('open', onOpen)
      dc.removeEventListener('error', onError)
      dc.removeEventListener('close', onClose)
      if (error) reject(error)
      else resolve()
    }
    const onOpen = () => finish()
    const onError = () => finish(new Error('Die direkte Verbindung ist fehlgeschlagen.'))
    const onClose = () => finish(new Error('Die direkte Verbindung wurde geschlossen.'))
    const timer = setTimeout(
      () => finish(new Error('Die Verbindung dauert zu lange. Seid ihr im gleichen WLAN oder Hotspot?')),
      timeoutMs,
    )
    dc.addEventListener('open', onOpen)
    dc.addEventListener('error', onError)
    dc.addEventListener('close', onClose)
  })
}

function waitForBufferedLow(dc: RTCDataChannel, threshold: number, timeoutMs = 8000): Promise<void> {
  if (dc.bufferedAmount <= threshold || dc.readyState !== 'open') return Promise.resolve()
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      clearTimeout(timer)
      dc.removeEventListener('bufferedamountlow', finish)
      dc.removeEventListener('close', finish)
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs)
    dc.bufferedAmountLowThreshold = threshold
    dc.addEventListener('bufferedamountlow', finish)
    dc.addEventListener('close', finish)
  })
}

function waitForAck(dc: RTCDataChannel, timeoutMs = 30000): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve, reject) => {
    let done = false
    const finish = (value?: { ok: boolean; error?: string }, error?: Error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      dc.removeEventListener('message', onMessage)
      dc.removeEventListener('close', onClose)
      if (error) reject(error)
      else resolve(value ?? { ok: false, error: 'Keine Antwort vom Empfänger.' })
    }
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return
      try {
        const message = JSON.parse(event.data) as { type?: string; ok?: boolean; error?: string }
        if (message.type === 'ack') finish({ ok: Boolean(message.ok), error: message.error })
      } catch {
        // Andere Nachrichten ignorieren.
      }
    }
    const onClose = () => finish(undefined, new Error('Die Verbindung wurde vor dem Ende geschlossen.'))
    const timer = setTimeout(() => finish(undefined, new Error('Der Empfänger hat nicht bestätigt.')), timeoutMs)
    dc.addEventListener('message', onMessage)
    dc.addEventListener('close', onClose)
  })
}

export interface SendFileOptions {
  /** Größe der einzelnen DataChannel-Nachrichten in Bytes. */
  chunkSize?: number
}

export async function sendFileOverDataChannel(
  dc: RTCDataChannel,
  file: File,
  onProgress?: (sent: number, total: number) => void,
  options: SendFileOptions = {},
): Promise<void> {
  await waitForDataChannelOpen(dc)
  dc.send(
    JSON.stringify({
      type: 'meta',
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
    }),
  )
  const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? DEFAULT_CHUNK))
  const crc = new Crc32()
  let offset = 0
  while (offset < file.size) {
    // Eine größere Scheibe lesen und daraus mehrere Nachrichten schicken.
    // Das spart viele kleine Dateizugriffe und hält den Datenkanal gleichmäßig gefüllt.
    const blockEnd = Math.min(file.size, offset + READ_BLOCK)
    const block = new Uint8Array(await file.slice(offset, blockEnd).arrayBuffer())
    crc.update(block)
    for (let local = 0; local < block.length; local += chunkSize) {
      if (dc.bufferedAmount > HIGH_WATER) await waitForBufferedLow(dc, LOW_WATER)
      if (dc.readyState !== 'open') throw new Error('Die Verbindung wurde geschlossen.')
      const end = Math.min(block.length, local + chunkSize)
      const part = block.subarray(local, end)
      try {
        dc.send(part)
      } catch {
        await waitForBufferedLow(dc, LOW_WATER)
        if (dc.readyState !== 'open') throw new Error('Die Verbindung wurde geschlossen.')
        dc.send(block.slice(local, end))
      }
      offset += end - local
      onProgress?.(offset, file.size)
    }
  }
  const ackPromise = waitForAck(dc)
  dc.send(JSON.stringify({ type: 'end', crc32: crc.digest() }))
  const ack = await ackPromise
  if (!ack.ok) throw new Error(ack.error || 'Der Empfänger hat die Datei nicht bestätigt.')
}

interface Sink {
  write(chunk: Uint8Array): Promise<void>
  close(): Promise<File>
  abort(): Promise<void>
}

async function createSink(name: string, mime: string): Promise<Sink> {
  try {
    if (navigator.storage?.getDirectory) {
      const root = await navigator.storage.getDirectory()
      const dir = await root.getDirectoryHandle('lichtbruecke', { create: true })
      const safe = name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'datei'
      const handle = await dir.getFileHandle(`${Date.now()}-${safe}`, { create: true })
      const writable = await handle.createWritable()
      return {
        async write(chunk) {
          await writable.write(chunk as unknown as FileSystemWriteChunkType)
        },
        async close() {
          await writable.close()
          const file = await handle.getFile()
          return new File([file], name, { type: mime })
        },
        async abort() {
          try {
            await writable.abort()
          } catch {
            // Nichts mehr zu tun.
          }
        },
      }
    }
  } catch {
    // Ohne Dateisystem im Browser landet die Datei im Arbeitsspeicher.
  }
  const parts: Uint8Array[] = []
  return {
    async write(chunk) {
      parts.push(chunk.slice())
    },
    async close() {
      return new File(parts as unknown as BlobPart[], name, { type: mime })
    },
    async abort() {
      parts.length = 0
    },
  }
}

export interface ReceivedFile {
  file: File
  name: string
  size: number
  mime: string
}

export function receiveFileOverDataChannel(
  dc: RTCDataChannel,
  onProgress?: (received: number, total: number) => void,
): Promise<ReceivedFile> {
  return new Promise((resolve, reject) => {
    let done = false
    let meta: { name: string; size: number; mime: string } | null = null
    let sink: Sink | null = null
    let received = 0
    const crc = new Crc32()
    let chain: Promise<void> = Promise.resolve()

    const finish = (error?: Error, result?: ReceivedFile) => {
      if (done) return
      done = true
      dc.removeEventListener('close', onClose)
      dc.removeEventListener('error', onError)
      if (error) reject(error)
      else resolve(result!)
    }

    const onClose = () => finish(new Error('Die Verbindung wurde geschlossen.'))
    const onError = () => finish(new Error('Die direkte Verbindung hat einen Fehler gemeldet.'))

    const handleMessage = async (data: unknown): Promise<void> => {
      if (typeof data === 'string') {
        let message: { type?: string; name?: string; size?: number; mime?: string; crc32?: number }
        try {
          message = JSON.parse(data)
        } catch {
          return
        }
        if (message.type === 'meta') {
          if (meta) return
          const size = Number(message.size)
          if (!Number.isSafeInteger(size) || size < 0) throw new Error('Die Startdaten sind ungültig.')
          meta = {
            name: String(message.name || 'datei'),
            size,
            mime: String(message.mime || 'application/octet-stream'),
          }
          sink = await createSink(meta.name, meta.mime)
          return
        }
        if (message.type === 'end') {
          if (!meta || !sink) throw new Error('Die Datei kam ohne Startdaten an.')
          const file = await sink.close()
          if (received !== meta.size) throw new Error('Die Datei ist unvollständig angekommen.')
          if (crc.digest() !== (message.crc32 ?? 0)) throw new Error('Die Prüfsumme stimmt nicht. Bitte erneut senden.')
          if (dc.readyState === 'open') dc.send(JSON.stringify({ type: 'ack', ok: true }))
          finish(undefined, { file, name: meta.name, size: meta.size, mime: meta.mime })
        }
        return
      }
      if (!meta || !sink) throw new Error('Daten kamen vor den Startdaten an.')
      const chunk = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data as ArrayBuffer)
      if (received + chunk.length > meta.size) throw new Error('Der Empfänger hat zu viele Daten bekommen.')
      crc.update(chunk)
      await sink.write(chunk)
      received += chunk.length
      onProgress?.(received, meta.size)
    }

    const handleError = async (error: unknown) => {
      const message = error instanceof Error ? error.message : 'Die Datei konnte nicht empfangen werden.'
      if (sink) await sink.abort()
      if (dc.readyState === 'open') {
        try {
          dc.send(JSON.stringify({ type: 'ack', ok: false, error: message }))
        } catch {
          // Verbindung ist schon weg.
        }
      }
      finish(new Error(message))
    }

    dc.addEventListener('message', (event) => {
      chain = chain.then(() => handleMessage(event.data)).catch(handleError)
    })
    dc.addEventListener('close', onClose)
    dc.addEventListener('error', onError)
  })
}

export function closePeer(pc: RTCPeerConnection | null | undefined): void {
  if (!pc) return
  try {
    pc.close()
  } catch {
    // Schon geschlossen.
  }
}
