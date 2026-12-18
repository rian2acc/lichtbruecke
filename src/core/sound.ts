import { decodeFrame, type Frame } from './protocol'

/**
 * Datenübertragung über Ton (Lautsprecher → Mikrofon).
 *
 * Der Sender spielt OFDM-Symbole im hörbaren Band (ca. 0,84–9,75 kHz).
 * Jedes Paket ist in sich abgeschlossen: Präambel zur Erkennung, Trainingssymbol
 * für den Kanal, ein geschütztes Kopfsymbol mit Länge und Tempo, danach die
 * Nutzdaten mit Faltungsfehlercode. So kann der Empfänger jederzeit einsteigen.
 */

export const SOUND_RATE = 48000
export const SOUND_CHUNK_SIZE = 1024
export const SOUND_MAX_FRAME_BYTES = 4096

export const FFT_N = 512
export const CP_LEN = 128
export const SYM_LEN = FFT_N + CP_LEN
export const BIN_LO = 9
export const BIN_HI = 104
export const CARRIER_COUNT = BIN_HI - BIN_LO + 1
export const GAP_LEN = 480

/** Verstärkung der OFDM-Symbole. So bleiben die Spitzen unter der Vollaussteuerung. */
const SCALE = 2.0

export type SoundSpeed = 'fast' | 'safe'
export type FecRate = '1/2' | '2/3' | '3/4'
type Constellation = 'qpsk' | 'qam16'

interface SpeedSpec {
  rate: FecRate
  constellation: Constellation
  bitsPerCarrier: number
}

const SPEED_SPECS: Record<SoundSpeed, SpeedSpec> = {
  fast: { rate: '3/4', constellation: 'qam16', bitsPerCarrier: 4 },
  safe: { rate: '3/4', constellation: 'qpsk', bitsPerCarrier: 2 },
}

// ---------- Hilfsfunktionen ----------

function parity7(x: number): number {
  x ^= x >> 4
  x ^= x >> 2
  x ^= x >> 1
  return x & 1
}

function makePrng(seed: number): () => number {
  let s = (seed >>> 0) || 1
  return () => {
    s ^= s << 13
    s >>>= 0
    s ^= s >>> 17
    s ^= s << 5
    s >>>= 0
    return s
  }
}

function makeSigns(seed: number, count: number): Float64Array {
  const next = makePrng(seed)
  const out = new Float64Array(count)
  for (let i = 0; i < count; i++) out[i] = (next() & 1) === 0 ? 1 : -1
  return out
}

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

// ---------- Faltungsfehlercode ----------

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

// ---------- FFT und OFDM-Symbole ----------

export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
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

/** Baut aus den positiven Frequenzbins ein reales OFDM-Symbol mit Schutzintervall. */
function synthesizeSymbol(specRe: Float64Array, specIm: Float64Array): Float32Array {
  const re = new Float64Array(FFT_N)
  const im = new Float64Array(FFT_N)
  for (let k = BIN_LO; k <= BIN_HI; k++) {
    re[k] = specRe[k]
    im[k] = specIm[k]
    re[FFT_N - k] = specRe[k]
    im[FFT_N - k] = -specIm[k]
  }
  fft(re, im, true)
  const out = new Float32Array(SYM_LEN)
  for (let i = 0; i < CP_LEN; i++) out[i] = re[FFT_N - CP_LEN + i] * SCALE
  for (let i = 0; i < FFT_N; i++) out[CP_LEN + i] = re[i] * SCALE
  return out
}

// ---------- Feste Folgen (Sender und Empfänger kennen sie) ----------

export const PILOT_POSITIONS: readonly number[] = (() => {
  const list: number[] = []
  for (let c = 0; c < CARRIER_COUNT; c += 6) list.push(c)
  if (list[list.length - 1] !== CARRIER_COUNT - 1) list.push(CARRIER_COUNT - 1)
  return list
})()

export const DATA_POSITIONS: readonly number[] = (() => {
  const pilots = new Set(PILOT_POSITIONS)
  const list: number[] = []
  for (let c = 0; c < CARRIER_COUNT; c++) if (!pilots.has(c)) list.push(c)
  return list
})()

export const DATA_COUNT = DATA_POSITIONS.length

const TRAIN_SIGNS = makeSigns(0x51a7c0de, CARRIER_COUNT)
const PILOT_SIGNS = makeSigns(0x02f6e2b1, PILOT_POSITIONS.length)
const PREAMBLE_EVEN_BINS: number[] = []
for (let k = BIN_LO; k <= BIN_HI; k++) if (k % 2 === 0) PREAMBLE_EVEN_BINS.push(k)
const PREAMBLE_SIGNS = makeSigns(0x7a11c0de, PREAMBLE_EVEN_BINS.length)

const PREAMBLE_FULL = (() => {
  const re = new Float64Array(FFT_N)
  const im = new Float64Array(FFT_N)
  for (let i = 0; i < PREAMBLE_EVEN_BINS.length; i++) re[PREAMBLE_EVEN_BINS[i]] = PREAMBLE_SIGNS[i]
  return synthesizeSymbol(re, im)
})()

const TRAIN_FULL = (() => {
  const re = new Float64Array(FFT_N)
  const im = new Float64Array(FFT_N)
  for (let c = 0; c < CARRIER_COUNT; c++) re[BIN_LO + c] = TRAIN_SIGNS[c]
  return synthesizeSymbol(re, im)
})()

/** Reiner Trainingsblock (512 Samples) als Suchmuster für die Feinabstimmung. */
const TRAIN_BODY = new Float64Array(FFT_N)
for (let i = 0; i < FFT_N; i++) TRAIN_BODY[i] = TRAIN_FULL[CP_LEN + i]
const TRAIN_BODY_ENERGY = (() => {
  let sum = 0
  for (let i = 0; i < FFT_N; i++) sum += TRAIN_BODY[i] * TRAIN_BODY[i]
  return sum
})()

// ---------- Interleaver und QAM ----------

const permCache = new Map<number, Uint16Array>()

function slotPermutation(count: number): Uint16Array {
  const cached = permCache.get(count)
  if (cached) return cached
  const perm = new Uint16Array(count)
  for (let i = 0; i < count; i++) perm[i] = i
  const next = makePrng(0x9e3779b1 ^ (count * 2654435761))
  for (let i = count - 1; i > 0; i--) {
    const j = next() % (i + 1)
    const t = perm[i]
    perm[i] = perm[j]
    perm[j] = t
  }
  permCache.set(count, perm)
  return perm
}

function interleaveBits(coded: Uint8Array, nSyms: number, slots: number): Uint8Array {
  const padded = new Uint8Array(nSyms * slots)
  padded.set(coded)
  const perm = slotPermutation(slots)
  const tx = new Uint8Array(nSyms * slots)
  for (let i = 0; i < padded.length; i++) {
    const col = Math.floor(i / nSyms)
    const row = i - col * nSyms
    tx[row * slots + perm[col]] = padded[i]
  }
  return tx
}

function deinterleaveLlrs(rx: Float32Array, codedLen: number, nSyms: number, slots: number): Float32Array {
  const perm = slotPermutation(slots)
  const out = new Float32Array(codedLen)
  for (let i = 0; i < codedLen; i++) {
    const col = Math.floor(i / nSyms)
    const row = i - col * nSyms
    out[i] = rx[row * slots + perm[col]]
  }
  return out
}

const QAM16_LEVELS = [3, 1, -3, -1]

function qam16Level(b0: number, b1: number): number {
  return QAM16_LEVELS[(b0 << 1) | b1]
}

function buildSymbol(constellation: Constellation, bits: Uint8Array): Float32Array {
  const re = new Float64Array(FFT_N)
  const im = new Float64Array(FFT_N)
  for (let j = 0; j < PILOT_POSITIONS.length; j++) re[BIN_LO + PILOT_POSITIONS[j]] = PILOT_SIGNS[j]
  let pos = 0
  const nextBit = () => (pos < bits.length ? bits[pos++] : 0)
  for (let d = 0; d < DATA_COUNT; d++) {
    const bin = BIN_LO + DATA_POSITIONS[d]
    if (constellation === 'qpsk') {
      const b0 = nextBit()
      const b1 = nextBit()
      re[bin] = b0 ? -1 : 1
      im[bin] = b1 ? -1 : 1
    } else {
      const b0 = nextBit()
      const b1 = nextBit()
      const b2 = nextBit()
      const b3 = nextBit()
      re[bin] = qam16Level(b0, b1)
      im[bin] = qam16Level(b2, b3)
    }
  }
  return synthesizeSymbol(re, im)
}

function llrQam16Level(v: number): [number, number] {
  const d = (a: number) => a * a
  const b0zero = Math.min(d(v - 3), d(v - 1))
  const b0one = Math.min(d(v + 3), d(v + 1))
  const b1zero = Math.min(d(v - 3), d(v + 3))
  const b1one = Math.min(d(v - 1), d(v + 1))
  return [(b0one - b0zero) * 0.25, (b1one - b1zero) * 0.25]
}

// ---------- Kopfsymbol (Länge und Tempo) ----------

const HEADER_MAGIC = 0x54
const HEADER_BYTES = 6
const HEADER_INFO_BITS = HEADER_BYTES * 8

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

function buildHeaderSymbol(payloadLen: number, speed: SoundSpeed): Float32Array {
  const bits = bytesToBits(encodeHeader(payloadLen, speed))
  const coded = convEncode(bits, '1/2')
  return buildSymbol('qpsk', coded)
}

// ---------- Paket bauen ----------

interface PayloadLayout {
  rate: FecRate
  constellation: Constellation
  slots: number
}

function payloadLayout(speed: SoundSpeed): PayloadLayout {
  const spec = SPEED_SPECS[speed]
  return { rate: spec.rate, constellation: spec.constellation, slots: DATA_COUNT * spec.bitsPerCarrier }
}

function payloadSymbolCount(payloadLen: number, speed: SoundSpeed): number {
  const layout = payloadLayout(speed)
  return Math.ceil(codedBitCount(payloadLen * 8, layout.rate) / layout.slots)
}

function fadeOutEnd(out: Float32Array, start: number, count: number): void {
  for (let i = 0; i < count; i++) out[start + i] *= 1 - (i + 1) / count
}

function fadeInStart(out: Float32Array, count: number): void {
  for (let i = 0; i < count; i++) out[i] *= (i + 1) / count
}

/** Baut das komplette Tonsignal für einen Protokollrahmen (48 kHz, mono). */
export function renderSoundPacket(frameBytes: Uint8Array, speed: SoundSpeed = 'fast'): Float32Array {
  if (frameBytes.length < 1 || frameBytes.length > SOUND_MAX_FRAME_BYTES) {
    throw new Error('Der Rahmen passt nicht in den Ton-Modus.')
  }
  const layout = payloadLayout(speed)
  const coded = convEncode(bytesToBits(frameBytes), layout.rate)
  const nSyms = Math.ceil(coded.length / layout.slots)
  const txBits = interleaveBits(coded, nSyms, layout.slots)
  const total = SYM_LEN * (3 + nSyms) + GAP_LEN
  const out = new Float32Array(total)
  let off = 0
  out.set(PREAMBLE_FULL, off)
  off += SYM_LEN
  out.set(TRAIN_FULL, off)
  off += SYM_LEN
  out.set(buildHeaderSymbol(frameBytes.length, speed), off)
  off += SYM_LEN
  for (let s = 0; s < nSyms; s++) {
    out.set(buildSymbol(layout.constellation, txBits.subarray(s * layout.slots, (s + 1) * layout.slots)), off)
    off += SYM_LEN
  }
  // Weiche Kanten gegen Knacken am Anfang und Ende des letzten Datensymbols.
  fadeInStart(out, 48)
  fadeOutEnd(out, off, 48)
  return out
}

export function soundPacketSamples(frameLen: number, speed: SoundSpeed): number {
  return SYM_LEN * (3 + payloadSymbolCount(frameLen, speed)) + GAP_LEN
}

export function soundPacketDuration(frameLen: number, speed: SoundSpeed): number {
  return soundPacketSamples(frameLen, speed) / SOUND_RATE
}

/** Ungefähre Nutzdatenrate in Bytes pro Sekunde für Datenrahmen. */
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

const CORR_WINDOW = 256
const TRIGGER = 0.38
const MIN_ENERGY = 0.0004
const SEARCH_RADIUS = 384
const HEADER_LOOKAHEAD = 2450
const SMOOTH_ALPHA = 0.5

export interface SoundDemodulatorOptions {
  onFrame: (frame: Frame) => void
  /** Wird gerufen, wenn ein Paket sicher erkannt und entpackt wurde. */
  onPacket?: (info: { ok: boolean }) => void
}

interface PendingPacket {
  candidate: number
  dPeak: number
  speed: SoundSpeed
  payloadLen: number
  nSyms: number
  needEnd: number
}

interface ChannelEstimate {
  hre: Float64Array
  him: Float64Array
}

interface ResidualTracker {
  re: Float64Array
  im: Float64Array
  ready: boolean
}

interface HeaderResult {
  dPeak: number
  speed: SoundSpeed
  payloadLen: number
}

export class SoundDemodulator {
  private buf = new Float32Array(65536)
  private len = 0
  private scanPos = 0
  private p = 0
  private e1 = 0
  private e2 = 0
  private sumsValidAt = -1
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
    this.sumsValidAt = -1
    this.pending = null
  }

  push(samples: Float32Array): void {
    if (!samples.length) return
    this.ensure(this.len + samples.length)
    this.buf.set(samples, this.len)
    this.len += samples.length
    this.process()
    this.maybeCompact()
  }

  private ensure(capacity: number): void {
    if (capacity <= this.buf.length) return
    let size = this.buf.length * 2
    while (size < capacity) size *= 2
    const next = new Float32Array(size)
    next.set(this.buf.subarray(0, this.len))
    this.buf = next
  }

  private maybeCompact(): void {
    if (this.pending) return
    if (this.scanPos < 48000) return
    const start = Math.min(this.scanPos, this.len)
    const remaining = this.len - start
    this.buf.copyWithin(0, start, this.len)
    this.len = remaining
    this.scanPos = 0
    this.sumsValidAt = -1
  }

  private computeSums(pos: number): void {
    const b = this.buf
    let p = 0
    let e1 = 0
    let e2 = 0
    for (let i = 0; i < CORR_WINDOW; i++) {
      const a = b[pos + i]
      const c = b[pos + i + CORR_WINDOW]
      p += a * c
      e1 += a * a
      e2 += c * c
    }
    this.p = p
    this.e1 = e1
    this.e2 = e2
    this.sumsValidAt = pos
  }

  private advanceSums(pos: number): void {
    const b = this.buf
    const a0 = b[pos - 1]
    const a1 = b[pos + CORR_WINDOW - 1]
    const a2 = b[pos + 2 * CORR_WINDOW - 1]
    this.p += a1 * (a2 - a0)
    this.e1 += a1 * a1 - a0 * a0
    this.e2 += a2 * a2 - a1 * a1
    this.sumsValidAt = pos
  }

  private process(): void {
    for (;;) {
      if (this.pending) {
        if (this.len < this.pending.needEnd) return
        const pend = this.pending
        this.pending = null
        const frame = this.decodePayload(pend)
        if (frame) this.onFrame(frame)
        this.onPacket?.({ ok: Boolean(frame) })
        this.scanPos = pend.needEnd
        this.sumsValidAt = -1
        continue
      }
      for (;;) {
        if (this.scanPos + 2 * CORR_WINDOW > this.len) return
        if (this.sumsValidAt !== this.scanPos) {
          if (this.scanPos > 0 && this.sumsValidAt === this.scanPos - 1) this.advanceSums(this.scanPos)
          else this.computeSums(this.scanPos)
        }
        const denom = this.e1 * this.e2
        const m = denom > 1e-12 ? (this.p * this.p) / denom : 0
        if (m > TRIGGER && this.e1 > MIN_ENERGY && this.e2 > MIN_ENERGY) {
          if (this.len < this.scanPos + HEADER_LOOKAHEAD) return
          const header = this.tryDecodeHeader(this.scanPos)
          if (header === null) {
            this.scanPos += 24
            this.sumsValidAt = -1
            continue
          }
          const layout = payloadLayout(header.speed)
          const coded = codedBitCount(header.payloadLen * 8, layout.rate)
          const nSyms = Math.ceil(coded / layout.slots)
          const needEnd = header.dPeak + SYM_LEN * (nSyms + 2) - CP_LEN
          this.pending = {
            candidate: this.scanPos,
            dPeak: header.dPeak,
            speed: header.speed,
            payloadLen: header.payloadLen,
            nSyms,
            needEnd,
          }
          break
        }
        this.scanPos += 1
      }
    }
  }

  private extractFft(bodyStart: number): { re: Float64Array; im: Float64Array } {
    const re = new Float64Array(FFT_N)
    const im = new Float64Array(FFT_N)
    const b = this.buf
    for (let i = 0; i < FFT_N; i++) re[i] = b[bodyStart + i]
    fft(re, im, false)
    return { re, im }
  }

  private channelFromTraining(bodyStart: number): ChannelEstimate {
    const { re, im } = this.extractFft(bodyStart)
    const rawRe = new Float64Array(CARRIER_COUNT)
    const rawIm = new Float64Array(CARRIER_COUNT)
    for (let c = 0; c < CARRIER_COUNT; c++) {
      const k = BIN_LO + c
      const sign = TRAIN_SIGNS[c]
      rawRe[c] = re[k] * sign
      rawIm[c] = im[k] * sign
    }
    // Der akustische Kanal ist über die Frequenz glatt. Ein leichter 1-2-1-Filter
    // über die Nachbarträger senkt das Rauschen der Kanalschätzung deutlich.
    const hre = new Float64Array(FFT_N)
    const him = new Float64Array(FFT_N)
    for (let c = 0; c < CARRIER_COUNT; c++) {
      const a = Math.max(0, c - 1)
      const b = Math.min(CARRIER_COUNT - 1, c + 1)
      const k = BIN_LO + c
      hre[k] = 0.25 * rawRe[a] + 0.5 * rawRe[c] + 0.25 * rawRe[b]
      him[k] = 0.25 * rawIm[a] + 0.5 * rawIm[c] + 0.25 * rawIm[b]
    }
    return { hre, him }
  }

  /**
   * Gleicht ein Datensymbol aus. Die Piloten liefern pro Symbol die aktuelle
   * Phasen-/Amplitudenabweichung (Taktversatz, Restfrequenz), die zwischen den
   * Pilotträgern linear interpoliert wird. Der Kanal selbst kommt vom Training.
   * Über die Symbole hinweg wird die Abweichung leicht geglättet, damit das
   * Pilotrauschen für 16-QAM nicht zu groß wird.
   */
  private equalizeSymbol(
    bodyStart: number,
    channel: ChannelEstimate,
    tracker?: ResidualTracker,
  ): { zr: Float64Array; zi: Float64Array } {
    const { re, im } = this.extractFft(bodyStart)
    const pilotCount = PILOT_POSITIONS.length
    const rawR = new Float64Array(pilotCount)
    const rawI = new Float64Array(pilotCount)
    for (let j = 0; j < pilotCount; j++) {
      const k = BIN_LO + PILOT_POSITIONS[j]
      const hr = channel.hre[k]
      const hi = channel.him[k]
      const sign = PILOT_SIGNS[j]
      const hxr = hr * sign
      const hxi = hi * sign
      const denom = hxr * hxr + hxi * hxi + 1e-12
      const yr = re[k]
      const yi = im[k]
      rawR[j] = (yr * hxr + yi * hxi) / denom
      rawI[j] = (yi * hxr - yr * hxi) / denom
    }
    let rr = rawR
    let ri = rawI
    if (tracker) {
      if (!tracker.ready) {
        tracker.re.set(rawR)
        tracker.im.set(rawI)
        tracker.ready = true
      } else {
        for (let j = 0; j < pilotCount; j++) {
          tracker.re[j] += SMOOTH_ALPHA * (rawR[j] - tracker.re[j])
          tracker.im[j] += SMOOTH_ALPHA * (rawI[j] - tracker.im[j])
        }
      }
      rr = new Float64Array(pilotCount)
      ri = new Float64Array(pilotCount)
      rr.set(tracker.re)
      ri.set(tracker.im)
    }
    const zr = new Float64Array(DATA_COUNT)
    const zi = new Float64Array(DATA_COUNT)
    let seg = 0
    for (let d = 0; d < DATA_COUNT; d++) {
      const c = DATA_POSITIONS[d]
      while (seg < pilotCount - 2 && c > PILOT_POSITIONS[seg + 1]) seg++
      const p0 = PILOT_POSITIONS[seg]
      const p1 = PILOT_POSITIONS[seg + 1]
      const t = (c - p0) / (p1 - p0)
      const rre = rr[seg] + (rr[seg + 1] - rr[seg]) * t
      const rim = ri[seg] + (ri[seg + 1] - ri[seg]) * t
      const k = BIN_LO + c
      const hr = channel.hre[k]
      const hi = channel.him[k]
      const er = hr * rre - hi * rim
      const ei = hr * rim + hi * rre
      const denom = er * er + ei * ei + 1e-12
      const yr = re[k]
      const yi = im[k]
      zr[d] = (yr * er + yi * ei) / denom
      zi[d] = (yi * er - yr * ei) / denom
    }
    return { zr, zi }
  }

  private tryDecodeHeader(candidate: number): HeaderResult | null {
    const b = this.buf
    const center = candidate + SYM_LEN + CP_LEN
    const lo = Math.max(candidate + 32, center - SEARCH_RADIUS)
    const hi = Math.min(this.len - FFT_N, center + SEARCH_RADIUS)
    if (hi < lo) return null
    let bestD = -1
    let bestAbs = 0
    for (let d = lo; d <= hi; d++) {
      let sum = 0
      for (let i = 0; i < FFT_N; i++) sum += b[d + i] * TRAIN_BODY[i]
      const a = Math.abs(sum)
      if (a > bestAbs) {
        bestAbs = a
        bestD = d
      }
    }
    if (bestD < 0) return null
    let energy = 0
    for (let i = 0; i < FFT_N; i++) energy += b[bestD + i] * b[bestD + i]
    if (bestAbs * bestAbs < 0.05 * TRAIN_BODY_ENERGY * energy) return null

    const channel = this.channelFromTraining(bestD)
    const headerStart = bestD + SYM_LEN
    if (headerStart + FFT_N > this.len) return null
    const { zr, zi } = this.equalizeSymbol(headerStart, channel)
    const llr = new Float32Array(DATA_COUNT * 2)
    for (let d = 0; d < DATA_COUNT; d++) {
      llr[d * 2] = zr[d]
      llr[d * 2 + 1] = zi[d]
    }
    const codedLen = codedBitCount(HEADER_INFO_BITS, '1/2')
    const bits = viterbiDecode(llr.subarray(0, codedLen), HEADER_INFO_BITS, '1/2')
    const header = bitsToBytes(bits, HEADER_BYTES)
    if (header[0] !== HEADER_MAGIC) return null
    const speedFlag = header[1]
    if (speedFlag !== 0 && speedFlag !== 1) return null
    const payloadLen = (header[2] << 8) | header[3]
    if (payloadLen < 1 || payloadLen > SOUND_MAX_FRAME_BYTES) return null
    const crc = crc16ccitt(header.subarray(0, 4))
    if (((header[4] << 8) | header[5]) !== crc) return null
    return { dPeak: bestD, speed: speedFlag === 0 ? 'fast' : 'safe', payloadLen }
  }

  private decodePayload(pend: PendingPacket): Frame | null {
    const layout = payloadLayout(pend.speed)
    const infoBits = pend.payloadLen * 8
    const codedLen = codedBitCount(infoBits, layout.rate)
    const slots = layout.slots
    const channel = this.channelFromTraining(pend.dPeak)
    const tracker: ResidualTracker = {
      re: new Float64Array(PILOT_POSITIONS.length),
      im: new Float64Array(PILOT_POSITIONS.length),
      ready: false,
    }
    // Das Kopfsymbol liegt direkt vor den Nutzdaten und startet die Glättung.
    this.equalizeSymbol(pend.dPeak + SYM_LEN, channel, tracker)
    const rx = new Float32Array(pend.nSyms * slots)
    const llrBuf = new Float32Array(slots)
    for (let s = 0; s < pend.nSyms; s++) {
      const bodyStart = pend.dPeak + SYM_LEN * (s + 2)
      const { zr, zi } = this.equalizeSymbol(bodyStart, channel, tracker)
      let pos = 0
      if (layout.constellation === 'qpsk') {
        for (let d = 0; d < DATA_COUNT; d++) {
          llrBuf[pos++] = zr[d]
          llrBuf[pos++] = zi[d]
        }
      } else {
        for (let d = 0; d < DATA_COUNT; d++) {
          const [i0, i1] = llrQam16Level(zr[d])
          const [q0, q1] = llrQam16Level(zi[d])
          llrBuf[pos++] = i0
          llrBuf[pos++] = i1
          llrBuf[pos++] = q0
          llrBuf[pos++] = q1
        }
      }
      rx.set(llrBuf, s * slots)
    }
    const codedLlrs = deinterleaveLlrs(rx, codedLen, pend.nSyms, slots)
    const bits = viterbiDecode(codedLlrs, infoBits, layout.rate)
    const bytes = bitsToBytes(bits, pend.payloadLen)
    return decodeFrame(bytes)
  }
}


