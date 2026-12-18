import { decodeFrame, type Frame } from './protocol'

/**
 * Datenübertragung über Ton (Lautsprecher → Mikrofon).
 *
 * Der Sender spielt kurze Blöcke aus 16 Tönen zwischen 750 Hz und 3560 Hz.
 * Vier Gruppen mit je vier Tönen tragen zusammen 8 Bit pro Takt (26,7 ms).
 * Der Empfänger misst nur die Energie der Töne; er braucht keine Phase und
 * kommt deshalb mit Lautsprecher-Resonanzen, Nachhall und Raumecho zurecht.
 *
 * Jedes Paket beginnt mit einem Ton-Leader (A-B-A-B), acht festen
 * Prüftakten, einem doppelten Kopf (Länge, Tempo, CRC16) und den mit einem
 * Faltungsfehlercode geschützten Nutzdaten. So kann der Empfänger jederzeit
 * einsteigen.
 */

export const SOUND_RATE = 48000
export const SOUND_CHUNK_SIZE = 1024
export const SOUND_MAX_FRAME_BYTES = 4096

export type SoundSpeed = 'fast' | 'safe'
export type FecRate = '1/2' | '2/3' | '3/4'

// ---------- Prüfsumme und Faltungsfehlercode ----------

export function crc16ccitt(data: Uint8Array): number {
  let crc = 0xffff
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i] << 8
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) : crc << 1
      crc &= 0xffff
    }
  }
  return crc
}

function parity7(x: number): number {
  x ^= x >> 4
  x ^= x >> 2
  x ^= x >> 1
  return x & 1
}

function bytesToBits(bytes: Uint8Array): Uint8Array {
  const bits = new Uint8Array(bytes.length * 8)
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    for (let k = 0; k < 8; k++) bits[i * 8 + k] = (b >> (7 - k)) & 1
  }
  return bits
}

function bitsToBytes(bits: Uint8Array, byteLength: number): Uint8Array {
  const bytes = new Uint8Array(byteLength)
  for (let i = 0; i < byteLength; i++) {
    let b = 0
    for (let k = 0; k < 8; k++) b = (b << 1) | (bits[i * 8 + k] & 1)
    bytes[i] = b
  }
  return bytes
}

const GEN1 = 0o171 & 0x7f
const GEN2 = 0o133 & 0x7f
const OUT1 = new Uint8Array(128)
const OUT2 = new Uint8Array(128)
for (let reg = 0; reg < 128; reg++) {
  OUT1[reg] = parity7(reg & GEN1)
  OUT2[reg] = parity7(reg & GEN2)
}

function keptOutputs(rate: FecRate, step: number): [boolean, boolean] {
  if (rate === '1/2') return [true, true]
  if (rate === '2/3') return step % 2 === 0 ? [true, true] : [true, false]
  const m = step % 3
  if (m === 0) return [true, true]
  if (m === 1) return [true, false]
  return [false, true]
}

/** Anzahl der codierten Bits für infoBits Nutzbits (ohne die 6 Füllbits am Ende). */
export function codedBitCount(infoBits: number, rate: FecRate): number {
  const steps = infoBits + 6
  if (rate === '1/2') return steps * 2
  if (rate === '2/3') return Math.ceil(steps / 2) * 2 + Math.floor(steps / 2)
  const full = Math.floor(steps / 3)
  const rem = steps % 3
  let count = full * 4
  if (rem >= 1) count += 2
  if (rem >= 2) count += 1
  return count
}

export function convEncode(info: Uint8Array, rate: FecRate): Uint8Array {
  const steps = info.length + 6
  const out = new Uint8Array(codedBitCount(info.length, rate))
  let pos = 0
  let state = 0
  for (let t = 0; t < steps; t++) {
    const u = t < info.length ? info[t] : 0
    const reg = (u << 6) | state
    const keep = keptOutputs(rate, t)
    if (keep[0]) out[pos++] = OUT1[reg]
    if (keep[1]) out[pos++] = OUT2[reg]
    state = reg >> 1
  }
  return out
}

/**
 * Weicher Viterbi-Decoder. llr > 0 bedeutet: Bit 0 ist wahrscheinlicher.
 * Fehlende (gepuncturte) Bits werden als 0 übergeben.
 */
export function viterbiDecode(llrs: ArrayLike<number>, infoBitCount: number, rate: FecRate): Uint8Array {
  const steps = infoBitCount + 6
  const NEG = -1e30
  let metric = new Float64Array(64).fill(NEG)
  metric[0] = 0
  let next = new Float64Array(64)
  const decisions = new Uint8Array(steps * 64)
  let pos = 0
  for (let t = 0; t < steps; t++) {
    const keep = keptOutputs(rate, t)
    const l1 = keep[0] ? (llrs[pos++] ?? 0) : 0
    const l2 = keep[1] ? (llrs[pos++] ?? 0) : 0
    const row = t * 64
    for (let ns = 0; ns < 64; ns++) {
      const u = ns >> 5
      const s0 = (ns & 31) << 1
      const reg0 = (u << 6) | s0
      const reg1 = reg0 | 1
      const bm0 = (OUT1[reg0] ? -l1 : l1) + (OUT2[reg0] ? -l2 : l2)
      const bm1 = (OUT1[reg1] ? -l1 : l1) + (OUT2[reg1] ? -l2 : l2)
      const m0 = metric[s0] + bm0
      const m1 = metric[s0 | 1] + bm1
      if (m0 >= m1) {
        next[ns] = m0
        decisions[row + ns] = 0
      } else {
        next[ns] = m1
        decisions[row + ns] = 1
      }
    }
    const swap = metric
    metric = next
    next = swap
  }
  const bits = new Uint8Array(steps)
  let state = 0
  for (let t = steps - 1; t >= 0; t--) {
    bits[t] = state >> 5
    const d = decisions[t * 64 + state]
    state = ((state & 31) << 1) | d
  }
  return bits.subarray(0, infoBitCount)
}

// ---------- FSK: 4 Gruppen mit je 4 Tönen = 16 Töne, 8 Bit pro Takt ----------

export const FSK_FFT = 1024
export const FSK_GUARD = 256
export const FSK_SYMBOL = FSK_FFT + FSK_GUARD
const TONE_SPACING = 4
const BASE_BIN = 16
const TONE_COUNT = 16
const GROUP_COUNT = 4
const TONE_BINS: number[] = Array.from({ length: TONE_COUNT }, (_, i) => BASE_BIN + i * TONE_SPACING)
/** Grau-Code: Zwei Bit wählen einen von vier Tönen. */
const GRAY = [0, 1, 3, 2]
const TONE_AMP = 0.22
const EDGE_FADE = 48

const LEADER_SEG = 960
const LEADER_SEGS = 4
const LEADER_LEN = LEADER_SEG * LEADER_SEGS
const LEADER_BINS = [25, 50]
const GAP_LEN = 480
const PILOT_SYMBOLS = 8
const HEADER_MAGIC = 0x54
const HEADER_BYTES = 6
const HEADER_INFO_BITS = HEADER_BYTES * 8
const HEADER_CODED_BITS = codedBitCount(HEADER_INFO_BITS, '1/2')
const HEADER_SYMBOLS = Math.ceil(HEADER_CODED_BITS / 8)
const HEADER_COPIES = 2

const TONE_WAVES: Float32Array[] = TONE_BINS.map((bin) => {
  const w = (2 * Math.PI * bin) / FSK_FFT
  const wave = new Float32Array(FSK_FFT)
  for (let i = 0; i < FSK_FFT; i++) wave[i] = Math.cos(w * i)
  return wave
})

const LEADER_WAVES: Float32Array[] = LEADER_BINS.map((bin) => {
  const w = (2 * Math.PI * bin) / FSK_FFT
  const wave = new Float32Array(LEADER_SEG)
  for (let i = 0; i < LEADER_SEG; i++) wave[i] = 0.38 * Math.cos(w * i)
  for (let i = 0; i < 32; i++) {
    const k = (i + 1) / 32
    wave[i] *= k
    wave[LEADER_SEG - 1 - i] *= k
  }
  return wave
})

function pilotValues(s: number, g: number): number {
  return (s + 2 * g + (s >> 1)) & 3
}

function symbolFromValues(values: number[]): Float32Array {
  const out = new Float32Array(FSK_SYMBOL)
  for (let g = 0; g < GROUP_COUNT; g++) {
    const wave = TONE_WAVES[g * 4 + GRAY[values[g]]]
    for (let i = 0; i < FSK_FFT; i++) out[i] += TONE_AMP * wave[i]
  }
  for (let i = 0; i < EDGE_FADE; i++) {
    const k = (i + 1) / EDGE_FADE
    out[i] *= k
    out[FSK_FFT - 1 - i] *= k
  }
  return out
}

function symbolFromBits(bits: ArrayLike<number>, offset: number): Float32Array {
  const values: number[] = []
  for (let g = 0; g < GROUP_COUNT; g++) values.push(((bits[offset + 2 * g] & 1) << 1) | (bits[offset + 2 * g + 1] & 1))
  return symbolFromValues(values)
}

function interleaveBits(coded: ArrayLike<number>, symbols: number): Uint8Array {
  const out = new Uint8Array(symbols * 8)
  for (let i = 0; i < coded.length; i++) {
    const row = i % symbols
    const col = Math.floor(i / symbols)
    if (col < 8) out[row * 8 + col] = coded[i] & 1
  }
  return out
}

function deinterleave(rx: Float32Array, codedLen: number, symbols: number): Float32Array {
  const out = new Float32Array(codedLen)
  for (let i = 0; i < codedLen; i++) {
    const row = i % symbols
    const col = Math.floor(i / symbols)
    out[i] = rx[row * 8 + col] ?? 0
  }
  return out
}

function encodeHeader(payloadLen: number, speed: SoundSpeed): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES)
  out[0] = HEADER_MAGIC
  out[1] = speed === 'fast' ? 0 : 1
  out[2] = (payloadLen >> 8) & 0xff
  out[3] = payloadLen & 0xff
  const crc = crc16ccitt(out.subarray(0, 4))
  out[4] = (crc >> 8) & 0xff
  out[5] = crc & 0xff
  return out
}

function payloadRate(speed: SoundSpeed): FecRate {
  return speed === 'fast' ? '3/4' : '1/2'
}

function payloadSymbolCount(payloadLen: number, speed: SoundSpeed): number {
  return Math.ceil(codedBitCount(payloadLen * 8, payloadRate(speed)) / 8)
}

function packetHeaderStart(): number {
  return LEADER_LEN + GAP_LEN + PILOT_SYMBOLS * FSK_SYMBOL
}

function packetPayloadStart(): number {
  return packetHeaderStart() + HEADER_COPIES * HEADER_SYMBOLS * FSK_SYMBOL
}

/** Baut das komplette Tonsignal für einen Protokollrahmen (48 kHz, mono). */
export function renderSoundPacket(frameBytes: Uint8Array, speed: SoundSpeed = 'fast'): Float32Array {
  if (frameBytes.length < 1 || frameBytes.length > SOUND_MAX_FRAME_BYTES) {
    throw new Error('Der Rahmen passt nicht in den Ton-Modus.')
  }
  const rate = payloadRate(speed)
  const coded = convEncode(bytesToBits(frameBytes), rate)
  const symbols = Math.ceil(coded.length / 8)
  const total = packetPayloadStart() + symbols * FSK_SYMBOL + GAP_LEN
  const out = new Float32Array(total)

  let off = 0
  for (let k = 0; k < LEADER_SEGS; k++) {
    out.set(LEADER_WAVES[k % 2], off)
    off += LEADER_SEG
  }
  off += GAP_LEN
  for (let s = 0; s < PILOT_SYMBOLS; s++) {
    const values: number[] = []
    for (let g = 0; g < GROUP_COUNT; g++) values.push(pilotValues(s, g))
    out.set(symbolFromValues(values), off)
    off += FSK_SYMBOL
  }
  const headerBits = bytesToBits(encodeHeader(frameBytes.length, speed))
  const headerCoded = convEncode(headerBits, '1/2')
  const headerTx = interleaveBits(headerCoded, HEADER_SYMBOLS)
  for (let copy = 0; copy < HEADER_COPIES; copy++) {
    for (let s = 0; s < HEADER_SYMBOLS; s++) {
      out.set(symbolFromBits(headerTx, s * 8), off)
      off += FSK_SYMBOL
    }
  }
  const txBits = interleaveBits(coded, symbols)
  for (let s = 0; s < symbols; s++) {
    out.set(symbolFromBits(txBits, s * 8), off)
    off += FSK_SYMBOL
  }
  return out
}

export function soundPacketSamples(frameLen: number, speed: SoundSpeed): number {
  return packetPayloadStart() + payloadSymbolCount(frameLen, speed) * FSK_SYMBOL + GAP_LEN
}

export function soundPacketDuration(frameLen: number, speed: SoundSpeed): number {
  return soundPacketSamples(frameLen, speed) / SOUND_RATE
}

/** Ungefähre Nutzdatenrate in Bytes pro Sekunde für Datenrahmen (mit Paketkopf). */
export function soundRate(speed: SoundSpeed): number {
  const frameLen = 14 + SOUND_CHUNK_SIZE + 4
  return SOUND_CHUNK_SIZE / soundPacketDuration(frameLen, speed)
}

// ---------- Abtastraten-Umrechnung ----------

export function resampleComplete(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input
  const outLen = Math.max(1, Math.round((input.length * toRate) / fromRate))
  const out = new Float32Array(outLen)
  const step = fromRate / toRate
  const last = input.length - 1
  for (let i = 0; i < outLen; i++) {
    const pos = i * step
    const idx = Math.min(last, Math.floor(pos))
    const frac = Math.min(1, pos - idx)
    const a = input[idx]
    const b = idx < last ? input[idx + 1] : a
    out[i] = a + (b - a) * frac
  }
  return out
}

/** Umrechnung für laufende Blöcke: behält Phase und Randwerte zwischen den Blöcken. */
export class StreamResampler {
  private readonly ratio: number
  private readonly identity: boolean
  private buf = new Float32Array(0)
  private baseAbs = 0
  private nextOut = 0

  constructor(fromRate: number, toRate: number) {
    this.ratio = fromRate / toRate
    this.identity = fromRate === toRate
  }

  push(input: Float32Array): Float32Array {
    if (this.identity) return input
    if (!input.length) return new Float32Array(0)
    const merged = new Float32Array(this.buf.length + input.length)
    merged.set(this.buf)
    merged.set(input, this.buf.length)
    const out: number[] = []
    for (;;) {
      const rel = this.nextOut - this.baseAbs
      const i = Math.floor(rel)
      const f = rel - i
      if (i + 1 >= merged.length) break
      out.push(merged[i] * (1 - f) + merged[i + 1] * f)
      this.nextOut += this.ratio
    }
    const keepFrom = Math.max(0, Math.min(merged.length - 1, Math.floor(this.nextOut - this.baseAbs)))
    this.buf = merged.slice(keepFrom)
    this.baseAbs += keepFrom
    return Float32Array.from(out)
  }
}

// ---------- Empfänger ----------

const FFT_N = FSK_FFT
function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      let t = re[i]
      re[i] = re[j]
      re[j] = t
      t = im[i]
      im[i] = im[j]
      im[j] = t
    }
  }
  const twoPi = Math.PI * 2
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? twoPi : -twoPi) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < half; k++) {
        const a = i + k
        const b = a + half
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const ncr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = ncr
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n
      im[i] /= n
    }
  }
}

const HANN = Float64Array.from({ length: FSK_FFT }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FSK_FFT - 1)))
const LEADER_TABLES: Array<{ cos: Float64Array; sin: Float64Array }> = LEADER_BINS.map((bin) => {
  const w = (2 * Math.PI * bin) / FSK_FFT
  const cos = new Float64Array(LEADER_SEG)
  const sin = new Float64Array(LEADER_SEG)
  for (let i = 0; i < LEADER_SEG; i++) {
    cos[i] = Math.cos(w * i)
    sin[i] = Math.sin(w * i)
  }
  return { cos, sin }
})

const LEADER_HOP = 120
const PILOT_GROUP_MATCH_MIN = 24
const LLR_CLAMP = 8

interface PendingPacket {
  payloadStart: number
  speed: SoundSpeed
  payloadLen: number
  symbols: number
  rx: Float32Array
  decoded: number
}

export interface SoundDemodulatorOptions {
  onFrame: (frame: Frame) => void
  /** Wird gerufen, wenn ein Paket sicher erkannt und entpackt wurde. */
  onPacket?: (info: { ok: boolean }) => void
}

export class SoundDemodulator {
  private buf = new Float32Array(65536)
  private len = 0
  private scanPos = 0
  private pending: PendingPacket | null = null
  private readonly onFrame: (frame: Frame) => void
  private readonly onPacket?: (info: { ok: boolean }) => void

  constructor(options: SoundDemodulatorOptions) {
    this.onFrame = options.onFrame
    this.onPacket = options.onPacket
  }

  reset(): void {
    this.len = 0
    this.scanPos = 0
    this.pending = null
  }

  push(samples: Float32Array): void {
    if (!samples.length) return
    if (this.len + samples.length > this.buf.length) {
      let size = this.buf.length * 2
      while (size < this.len + samples.length) size *= 2
      const next = new Float32Array(size)
      next.set(this.buf.subarray(0, this.len))
      this.buf = next
    }
    this.buf.set(samples, this.len)
    this.len += samples.length
    this.process()
    if (!this.pending && this.scanPos > 48000 * 2) {
      const keep = this.len - this.scanPos
      this.buf.copyWithin(0, this.scanPos, this.len)
      this.len = Math.max(0, keep)
      this.scanPos = 0
    }
  }

  private leaderPower(start: number, tone: 0 | 1): number {
    const { cos, sin } = LEADER_TABLES[tone]
    const b = this.buf
    let re = 0
    let im = 0
    for (let i = 0; i < LEADER_SEG; i++) {
      const v = b[start + i]
      re += v * cos[i]
      im += v * sin[i]
    }
    return re * re + im * im
  }

  private leaderAt(pos: number): boolean {
    if (pos + LEADER_LEN > this.len) return false
    for (let k = 0; k < LEADER_SEGS; k++) {
      const expected: 0 | 1 = k % 2 === 0 ? 0 : 1
      const eA = this.leaderPower(pos + k * LEADER_SEG, 0)
      const eB = this.leaderPower(pos + k * LEADER_SEG, 1)
      const good = expected === 0 ? eA : eB
      const other = expected === 0 ? eB : eA
      if (!(good > 2.5 * other + 1e-12) || good < 1e-4) return false
    }
    return true
  }

  private toneEnergies(start: number): Float64Array {
    const re = new Float64Array(FFT_N)
    const im = new Float64Array(FFT_N)
    const b = this.buf
    for (let i = 0; i < FFT_N; i++) re[i] = b[start + i] * HANN[i]
    fft(re, im, false)
    const energies = new Float64Array(TONE_COUNT)
    for (let t = 0; t < TONE_COUNT; t++) {
      const k = TONE_BINS[t]
      energies[t] = re[k] * re[k] + im[k] * im[k]
    }
    return energies
  }

  private pilotScore(start: number, symbols: number): number {
    let score = 0
    for (let s = 0; s < symbols; s++) {
      const e = this.toneEnergies(start + s * FSK_SYMBOL)
      for (let g = 0; g < GROUP_COUNT; g++) {
        const base = g * 4
        const want = base + GRAY[pilotValues(s, g)]
        const total = e[base] + e[base + 1] + e[base + 2] + e[base + 3]
        score += e[want] - (total - e[want]) / 3
      }
    }
    return score
  }

  private pilotMatches(start: number): number {
    let matches = 0
    for (let s = 0; s < PILOT_SYMBOLS; s++) {
      const e = this.toneEnergies(start + s * FSK_SYMBOL)
      for (let g = 0; g < GROUP_COUNT; g++) {
        const base = g * 4
        let best = 0
        for (let j = 1; j < 4; j++) if (e[base + j] > e[base + best]) best = j
        if (base + best === base + GRAY[pilotValues(s, g)]) matches++
      }
    }
    return matches
  }

  private symbolLlrs(e: Float64Array, out: Float32Array, offset: number): void {
    for (let g = 0; g < GROUP_COUNT; g++) {
      const base = g * 4
      const e0 = e[base]
      const e1 = e[base + 1]
      const e2 = e[base + 2]
      const e3 = e[base + 3]
      const floor = 0.02 * (e0 + e1 + e2 + e3) + 1e-12
      const l0 = Math.log((e0 + e1 + floor) / (e2 + e3 + floor))
      const l1 = Math.log((e0 + e3 + floor) / (e1 + e2 + floor))
      out[offset + 2 * g] = Math.max(-LLR_CLAMP, Math.min(LLR_CLAMP, l0))
      out[offset + 2 * g + 1] = Math.max(-LLR_CLAMP, Math.min(LLR_CLAMP, l1))
    }
  }

  private trySyncHeaders(base: number): { pilotStart: number; speed: SoundSpeed; payloadLen: number } | null {
    const coarse = base + LEADER_LEN + GAP_LEN
    let best = coarse
    let bestScore = -Infinity
    for (let d = -LEADER_SEG; d <= LEADER_SEG; d += 16) {
      const p = coarse + d
      if (p < 0 || p + 3 * FSK_SYMBOL > this.len) continue
      const score = this.pilotScore(p, 3)
      if (score > bestScore) {
        bestScore = score
        best = p
      }
    }
    if (bestScore <= 0) return null
    let refined = best
    let refinedScore = -Infinity
    for (let d = -16; d <= 16; d += 4) {
      const p = best + d
      if (p < 0 || p + PILOT_SYMBOLS * FSK_SYMBOL > this.len) continue
      const score = this.pilotScore(p, PILOT_SYMBOLS)
      if (score > refinedScore) {
        refinedScore = score
        refined = p
      }
    }
    if (refinedScore <= 0) return null
    if (this.pilotMatches(refined) < PILOT_GROUP_MATCH_MIN) return null

    const headerStart = refined + PILOT_SYMBOLS * FSK_SYMBOL
    const codedLen = HEADER_CODED_BITS
    for (let copy = 0; copy < HEADER_COPIES; copy++) {
      const copyStart = headerStart + copy * HEADER_SYMBOLS * FSK_SYMBOL
      if (copyStart + HEADER_SYMBOLS * FSK_SYMBOL > this.len) continue
      const rx = new Float32Array(HEADER_SYMBOLS * 8)
      for (let s = 0; s < HEADER_SYMBOLS; s++) {
        const e = this.toneEnergies(copyStart + s * FSK_SYMBOL)
        this.symbolLlrs(e, rx, s * 8)
      }
      const llrs = deinterleave(rx, codedLen, HEADER_SYMBOLS)
      const bits = viterbiDecode(llrs, HEADER_INFO_BITS, '1/2')
      const header = bitsToBytes(bits, HEADER_BYTES)
      if (header[0] !== HEADER_MAGIC) continue
      const flag = header[1]
      if (flag !== 0 && flag !== 1) continue
      const payloadLen = (header[2] << 8) | header[3]
      if (payloadLen < 1 || payloadLen > SOUND_MAX_FRAME_BYTES) continue
      const crc = crc16ccitt(header.subarray(0, 4))
      if (((header[4] << 8) | header[5]) !== crc) continue
      return { pilotStart: refined, speed: flag === 0 ? 'fast' : 'safe', payloadLen }
    }
    return null
  }

  private decodePayload(pend: PendingPacket): Frame | null {
    const rate = payloadRate(pend.speed)
    const infoBits = pend.payloadLen * 8
    const codedLen = codedBitCount(infoBits, rate)
    const llrs = deinterleave(pend.rx, codedLen, pend.symbols)
    const bits = viterbiDecode(llrs, infoBits, rate)
    const bytes = bitsToBytes(bits, pend.payloadLen)
    return decodeFrame(bytes)
  }

  private process(): void {
    for (;;) {
      if (this.pending) {
        const pend = this.pending
        // Symbole Stück für Stück auswerten, damit ein großer Rahmen den
        // Audio-Thread nicht auf einmal blockiert.
        while (pend.decoded < pend.symbols) {
          const start = pend.payloadStart + pend.decoded * FSK_SYMBOL
          if (start + FFT_N > this.len) return
          const e = this.toneEnergies(start)
          this.symbolLlrs(e, pend.rx, pend.decoded * 8)
          pend.decoded++
        }
        this.pending = null
        const frame = this.decodePayload(pend)
        if (frame) this.onFrame(frame)
        this.onPacket?.({ ok: Boolean(frame) })
        // Der Zeitsucher arbeitet mit etwas Vorlauf, damit sich ein kleiner
        // Versatz im Fenster nicht über viele Pakete aufsummiert.
        this.scanPos = Math.max(0, pend.payloadStart + pend.symbols * FSK_SYMBOL - 2 * LEADER_SEG)
        continue
      }
      for (;;) {
        if (this.scanPos + LEADER_LEN > this.len) return
        if (!this.leaderAt(this.scanPos)) {
          this.scanPos += LEADER_HOP
          continue
        }
        const base = this.scanPos
        const headersEnd = base + packetPayloadStart() + FSK_FFT
        if (this.len < headersEnd) return
        const sync = this.trySyncHeaders(base)
        if (!sync) {
          this.scanPos = base + LEADER_HOP
          continue
        }
        const symbols = payloadSymbolCount(sync.payloadLen, sync.speed)
        const payloadStart = sync.pilotStart + PILOT_SYMBOLS * FSK_SYMBOL + HEADER_COPIES * HEADER_SYMBOLS * FSK_SYMBOL
        this.pending = {
          payloadStart,
          speed: sync.speed,
          payloadLen: sync.payloadLen,
          symbols,
          rx: new Float32Array(symbols * 8),
          decoded: 0,
        }
        this.scanPos = base + LEADER_HOP
        break
      }
    }
  }
}
