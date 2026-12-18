import { crc32 } from './crc32'

/**
 * Morse-Modus: Ein großes Kästchen auf dem Bildschirm wechselt zwischen Schwarz
 * und Weiß. Kurz hell = Punkt, lang hell = Strich. Zwischen den Zeichen und
 * Wörtern bleibt das Kästchen dunkel. Die Kamera des anderen Geräts liest die
 * Helligkeit in der Bildmitte und setzt die Zeichen wieder zusammen.
 *
 * Jeder Durchlauf beginnt mit einem Trainingsmuster (.-.-.-.-.-.-). Daran misst
 * der Empfänger die Grundzeit (Punktlänge) und findet den Anfang des Rahmens.
 * Der Rahmen selbst besteht aus gültigen Morsezeichen: "=" als Start- und
 * Endmarke, einem Kopf mit Art, Länge und CRC32 und den Nutzdaten als Base32.
 */

export type MorseSpeed = 'slow' | 'normal' | 'fast'
export type MorseKind = 'text' | 'file'

export const MORSE_SPEEDS: Record<MorseSpeed, number> = {
  slow: 160,
  normal: 100,
  fast: 70,
}

export const MORSE_SPEED_LABELS: Record<MorseSpeed, string> = {
  slow: 'Langsam',
  normal: 'Mittel',
  fast: 'Schnell',
}

/** Grenzen: Morse ist langsam und für kurze Nachrichten und kleine Dateien gedacht. */
export const MORSE_MAX_TEXT = 400
export const MORSE_MAX_FILE = 1024

/** Trainingsmuster: 12 Zeichen im Wechsel, danach eine Wortpause. */
export const MORSE_PREAMBLE = '.-.-.-.-.-.-'
/** Dunkelzeit nach dem Endzeichen bis zum nächsten Durchlauf, in Grundzeiten. */
export const MORSE_END_GAP_UNITS = 15

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const BASE32_SET = new Set(BASE32_ALPHABET.split(''))

/** Internationales Morse-Alphabet. "=" ist die Start- und Endmarke im Rahmen. */
export const MORSE_TABLE: Record<string, string> = {
  A: '.-',
  B: '-...',
  C: '-.-.',
  D: '-..',
  E: '.',
  F: '..-.',
  G: '--.',
  H: '....',
  I: '..',
  J: '.---',
  K: '-.-',
  L: '.-..',
  M: '--',
  N: '-.',
  O: '---',
  P: '.--.',
  Q: '--.-',
  R: '.-.',
  S: '...',
  T: '-',
  U: '..-',
  V: '...-',
  W: '.--',
  X: '-..-',
  Y: '-.--',
  Z: '--..',
  '0': '-----',
  '1': '.----',
  '2': '..---',
  '3': '...--',
  '4': '....-',
  '5': '.....',
  '6': '-....',
  '7': '--...',
  '8': '---..',
  '9': '----.',
  '.': '.-.-.-',
  ',': '--..--',
  '?': '..--..',
  "'": '.----.',
  '!': '-.-.--',
  '/': '-..-.',
  '(': '-.--.',
  ')': '-.--.-',
  '&': '.-...',
  ':': '---...',
  ';': '-.-.-.',
  '=': '-...-',
  '+': '.-.-.',
  '-': '-....-',
  _: '..--.-',
  '"': '.-..-.',
  $: '...-..-',
  '@': '.--.-.',
}

const REVERSE_TABLE = new Map<string, string>(Object.entries(MORSE_TABLE).map(([char, code]) => [code, char]))
const CODE_PREFIXES = new Set<string>()
for (const code of Object.values(MORSE_TABLE)) {
  for (let i = 1; i <= code.length; i++) CODE_PREFIXES.add(code.slice(0, i))
}

// ---------- Base32 (RFC 4648, ohne Füllzeichen) ----------

export function base32Encode(data: Uint8Array): string {
  let out = ''
  let bits = 0
  let value = 0
  for (let i = 0; i < data.length; i++) {
    value = (value << 8) | data[i]
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += BASE32_ALPHABET[(value >>> bits) & 31]
      value &= (1 << bits) - 1
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(text: string): Uint8Array | null {
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const char of text) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index < 0) return null
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out.push((value >>> bits) & 0xff)
      value &= (1 << bits) - 1
    }
  }
  // Höchstens vier Restbits sind gültig; sie müssen null sein.
  if (bits >= 5) return null
  if (bits > 0 && value !== 0) return null
  return Uint8Array.from(out)
}

function encodeBase32Number(value: number, chars: number): string {
  let out = ''
  for (let i = chars - 1; i >= 0; i--) {
    out += BASE32_ALPHABET[Math.floor(value / 2 ** (i * 5)) % 32]
  }
  return out
}

function decodeBase32Number(text: string): number | null {
  let value = 0
  for (const char of text) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index < 0) return null
    value = value * 32 + index
  }
  return value
}

// ---------- Nachrichtenformat ----------

export interface MorseInput {
  kind: MorseKind
  name: string
  mime: string
  data: Uint8Array
}

export interface MorsePacket {
  kind: MorseKind
  name: string
  mime: string
  data: Uint8Array
}

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

/**
 * Binärer Inhalt des Rahmens: Version, Art, Name, Typ und Nutzdaten.
 * Als Text gesendet wird alles zusammen als Base32.
 */
export function buildMorsePacket(input: MorseInput): Uint8Array {
  const name = textEncoder.encode(input.name)
  const mime = textEncoder.encode(input.mime)
  if (name.length < 1 || name.length > 255) throw new Error('Der Name ist zu lang für Morse.')
  if (mime.length > 255) throw new Error('Der Dateityp ist zu lang für Morse.')
  const out = new Uint8Array(4 + name.length + mime.length + input.data.length)
  out[0] = 1
  out[1] = input.kind === 'file' ? 1 : 0
  out[2] = name.length
  out.set(name, 3)
  out[3 + name.length] = mime.length
  out.set(mime, 4 + name.length)
  out.set(input.data, 4 + name.length + mime.length)
  return out
}

export function parseMorsePacket(bytes: Uint8Array): MorsePacket | null {
  if (bytes.length < 5 || bytes[0] !== 1) return null
  const kindByte = bytes[1]
  if (kindByte !== 0 && kindByte !== 1) return null
  const nameLength = bytes[2]
  if (nameLength < 1) return null
  const nameStart = 3
  const nameEnd = nameStart + nameLength
  if (nameEnd >= bytes.length) return null
  const mimeLength = bytes[nameEnd]
  const mimeStart = nameEnd + 1
  const dataStart = mimeStart + mimeLength
  if (dataStart > bytes.length) return null
  const name = textDecoder.decode(bytes.subarray(nameStart, nameEnd))
  const mime = textDecoder.decode(bytes.subarray(mimeStart, dataStart))
  if (!name) return null
  return {
    kind: kindByte === 1 ? 'file' : 'text',
    name,
    mime,
    data: bytes.slice(dataStart),
  }
}

export interface MorseEncoded {
  kind: MorseKind
  name: string
  mime: string
  data: Uint8Array
  packet: Uint8Array
  /** 12 Zeichen: Art (A = Text, B = Datei), Länge (4) und CRC32 (7) in Base32. */
  header: string
  /** Nutzdaten als Base32. */
  payload: string
  /** Kopf und Nutzdaten zusammen. */
  base32: string
  /** Wörter des Rahmens: "=", dann Vierergruppen, dann "=". */
  words: string[]
}

const MAX_PACKET_LENGTH = 0xfffff

/** Kurzform für reine Texte: "T" + 5 Zeichen CRC32 + Nutzdaten als Base32. */
export const MORSE_COMPACT_PREFIX = 'T'
export const MORSE_COMPACT_CRC_CHARS = 5
const COMPACT_HEADER_CHARS = 1 + MORSE_COMPACT_CRC_CHARS
/** 400 Zeichen UTF-8 sind höchstens 1.600 Bytes, als Base32 also 2.560 Zeichen. */
const COMPACT_MAX_CHARS = COMPACT_HEADER_CHARS + 2600

export function encodeMorseText(text: string): MorseEncoded {
  const data = textEncoder.encode(text)
  const crcText = encodeBase32Number(crc32(data) & 0x1ffffff, MORSE_COMPACT_CRC_CHARS)
  const payload = base32Encode(data)
  const base32 = MORSE_COMPACT_PREFIX + crcText + payload
  const words: string[] = ['=']
  for (let pos = 0; pos < base32.length; pos += 4) words.push(base32.slice(pos, pos + 4))
  words.push('=')
  return {
    kind: 'text',
    name: 'Nachricht.txt',
    mime: 'text/plain;charset=utf-8',
    data,
    packet: data,
    header: base32.slice(0, COMPACT_HEADER_CHARS),
    payload,
    base32,
    words,
  }
}

export function encodeMorseMessage(input: MorseInput): MorseEncoded {
  const packet = buildMorsePacket(input)
  if (packet.length > MAX_PACKET_LENGTH) throw new Error('Die Nachricht ist zu groß für Morse.')
  const header =
    (input.kind === 'text' ? 'A' : 'B') +
    encodeBase32Number(packet.length, 4) +
    encodeBase32Number(crc32(packet), 7)
  const payload = base32Encode(packet)
  const base32 = header + payload
  const words: string[] = ['=']
  for (let pos = 0; pos < base32.length; pos += 4) words.push(base32.slice(pos, pos + 4))
  words.push('=')
  return {
    kind: input.kind,
    name: input.name,
    mime: input.mime,
    data: input.data,
    packet,
    header,
    payload,
    base32,
    words,
  }
}

// ---------- Sende-Takt ----------

export interface MorseSegment {
  on: boolean
  ms: number
}

/**
 * Baut die Helligkeitsfolge für einen Durchlauf: Trainingsmuster, Rahmen und
 * die Pause bis zum nächsten Durchlauf. Punkt = 1 Grundzeit, Strich = 3,
 * Zeichenpause = 3, Wortpause = 7.
 */
export function buildMorseSegments(
  encoded: Pick<MorseEncoded, 'words'>,
  unitMs: number,
  endGapUnits = MORSE_END_GAP_UNITS,
): MorseSegment[] {
  if (!(unitMs > 0)) throw new Error('Die Grundzeit muss größer als null sein.')
  const segments: MorseSegment[] = []
  const push = (on: boolean, ms: number) => {
    if (ms <= 0) return
    const last = segments[segments.length - 1]
    if (last && last.on === on) last.ms += ms
    else segments.push({ on, ms })
  }
  // Ein Morsezeichen: Symbole mit je 1 Grundzeit Pause, danach die Pause bis zum nächsten Zeichen oder Wort.
  const pushCode = (code: string, afterMs: number) => {
    for (let i = 0; i < code.length; i++) {
      push(true, (code[i] === '.' ? 1 : 3) * unitMs)
      push(false, i < code.length - 1 ? unitMs : afterMs)
    }
  }
  // Das Trainingsmuster besteht aus rohen Punkten und Strichen, nicht aus Schriftzeichen.
  const preamble = [...MORSE_PREAMBLE]
  for (let i = 0; i < preamble.length; i++) {
    push(true, (preamble[i] === '.' ? 1 : 3) * unitMs)
    push(false, i < preamble.length - 1 ? unitMs : 7 * unitMs)
  }
  encoded.words.forEach((word, wordIndex) => {
    const chars = [...word]
    chars.forEach((char, charIndex) => {
      const code = MORSE_TABLE[char]
      if (!code) throw new Error(`Zeichen nicht in Morse: ${char}`)
      const after =
        charIndex < chars.length - 1
          ? 3 * unitMs
          : wordIndex < encoded.words.length - 1
            ? 7 * unitMs
            : endGapUnits * unitMs
      pushCode(code, after)
    })
  })
  return segments
}

/** Dauer eines vollständigen Durchlaufs in Millisekunden. */
export function morseCycleMs(encoded: Pick<MorseEncoded, 'words'>, unitMs: number): number {
  let total = 0
  for (const segment of buildMorseSegments(encoded, unitMs)) total += segment.ms
  return total
}

// ---------- Empfänger ----------

export interface MorseRun {
  on: boolean
  start: number
  end: number
  ms: number
}

export interface MorseDecodedMessage {
  kind: MorseKind
  name: string
  mime: string
  data: Uint8Array
  text: string | null
  size: number
  unitMs: number
  payloadChars: number
}

export type MorseDecoderEvent =
  | { type: 'sync'; unitMs: number }
  | { type: 'message'; message: MorseDecodedMessage }
  | { type: 'fail'; reason: string }

export interface MorseDecoderProgress {
  state: 'searching' | 'receiving'
  /** Gemessene Grundzeit in Millisekunden, sobald das Startmuster erkannt ist. */
  unitMs: number | null
  /** Zeichen des aktuellen Rahmens (Kopf und Nutzdaten), die schon da sind. */
  chars: number
  /** Gesamtzahl der Zeichen, sobald der Kopf gelesen ist, sonst 0. */
  totalChars: number
  luma: number
  contrast: number
  lit: boolean
}

const PREAMBLE_RUNS = 24
const SHORT_DOT_RATIO_MIN = 0.25
const SHORT_DOT_RATIO_MAX = 2.1
const LONG_DASH_RATIO_MIN = 1.8
const LONG_DASH_RATIO_MAX = 5.2
/** Ab diesem Vielfachen der Grundzeit gilt eine Pause als Zeichenpause. */
const LETTER_GAP_RATIO = 2.2
/** Ab diesem Vielfachen der Grundzeit gilt eine Pause als Wortpause. */
const WORD_GAP_RATIO = 4.6

/**
 * Liest Helligkeitswerte (0–255) mit Zeitstempeln und liefert fertige
 * Nachrichten. Der Schwellwert passt sich an Licht und Umgebung an.
 */
export class MorseDecoder {
  private dark = -1
  private bright = -1
  private on = false
  private level: boolean | null = null
  private luma = 0
  private contrast = 0
  private prevT = 0
  private runStart = 0
  private gapHandled = false
  private lastEdgeAt = 0

  private state: 'searching' | 'receiving' = 'searching'
  private unitMs = 0
  private searchRuns: MorseRun[] = []

  private elements = ''
  private pendingOnMs = 0
  private word = ''
  private frameChars = ''
  private started = false
  private expectedKind: MorseKind | null = null
  private expectedLength = 0
  private expectedCrc = 0
  private expectedPayloadChars = 0
  private expectedTotalChars = 0
  private compactText = false
  private compactCrcRead = false

  get progress(): MorseDecoderProgress {
    return {
      state: this.state,
      unitMs: this.state === 'receiving' ? this.unitMs : null,
      chars: this.state === 'receiving' ? this.frameChars.length + this.word.length : 0,
      totalChars: this.state === 'receiving' ? this.expectedTotalChars : 0,
      luma: this.luma,
      contrast: this.contrast,
      lit: this.on,
    }
  }

  reset(): void {
    this.dark = -1
    this.bright = -1
    this.on = false
    this.level = null
    this.luma = 0
    this.contrast = 0
    this.prevT = 0
    this.runStart = 0
    this.gapHandled = false
    this.lastEdgeAt = 0
    this.resetFrame()
    this.state = 'searching'
    this.searchRuns = []
  }

  private resetFrame(): void {
    this.unitMs = 0
    this.elements = ''
    this.pendingOnMs = 0
    this.word = ''
    this.frameChars = ''
    this.started = false
    this.expectedKind = null
    this.expectedLength = 0
    this.expectedCrc = 0
    this.expectedPayloadChars = 0
    this.expectedTotalChars = 0
    this.compactText = false
    this.compactCrcRead = false
    this.gapHandled = false
  }

  /** Schwellwert mit Hysterese: hell wird erst über 62 %, dunkel unter 38 %. */
  private gate(luma: number): boolean | null {
    if (this.dark < 0) {
      this.dark = luma
      this.bright = luma
      this.luma = luma
      this.contrast = 0
      return null
    }
    if (luma < this.dark) this.dark = luma
    else this.dark += (luma - this.dark) * 0.002
    if (luma > this.bright) this.bright = luma
    else this.bright += (luma - this.bright) * 0.002
    const contrast = this.bright - this.dark
    this.luma = luma
    this.contrast = Math.max(0, contrast)
    if (contrast < 28) return null
    const pos = (luma - this.dark) / contrast
    if (this.on) {
      if (pos < 0.38) this.on = false
    } else if (pos > 0.62) {
      this.on = true
    }
    return this.on
  }

  pushSample(timeMs: number, luma: number): MorseDecoderEvent | null {
    const lit = this.gate(luma)
    if (lit === null) {
      this.prevT = timeMs
      return this.staleFrame(timeMs)
    }
    if (this.level === null) {
      this.level = lit
      this.runStart = timeMs
      this.prevT = timeMs
      return null
    }
    let event: MorseDecoderEvent | null = null
    if (lit !== this.level) {
      // Der Wechsel lag zwischen dem letzten und diesem Bild.
      const transitionT = (this.prevT + timeMs) / 2
      const run: MorseRun = {
        on: this.level,
        start: this.runStart,
        end: transitionT,
        ms: transitionT - this.runStart,
      }
      this.level = lit
      this.runStart = transitionT
      this.lastEdgeAt = transitionT
      this.prevT = timeMs
      event = this.handleRun(run)
      if (event) return event
    } else {
      this.prevT = timeMs
    }

    if (
      this.level === false &&
      this.state === 'receiving' &&
      !this.gapHandled &&
      (this.pendingOnMs > 0 || this.elements || this.word)
    ) {
      const gap = timeMs - this.runStart
      if (gap >= WORD_GAP_RATIO * this.unitMs) {
        const event = this.commitSymbol()
        if (event) return event
        if (this.pendingOnMs === 0 && !this.elements && !this.word) return null
        return this.flushWordGap(true)
      }
    }
    return this.staleFrame(timeMs)
  }

  /** Bricht den Empfang ab, wenn lange kein Hell-Dunkel-Wechsel mehr kam. */
  private staleFrame(timeMs: number): MorseDecoderEvent | null {
    if (this.state !== 'receiving' || !this.unitMs) return null
    if (timeMs - this.lastEdgeAt <= 18 * this.unitMs) return null
    return this.fail('Der Takt ist abgerissen.')
  }

  private handleRun(run: MorseRun): MorseDecoderEvent | null {
    if (this.state === 'searching') {
      this.searchRuns.push(run)
      if (this.searchRuns.length > PREAMBLE_RUNS + 8) this.searchRuns.shift()
      const unit = this.detectPreamble()
      if (unit !== null) {
        this.state = 'receiving'
        this.resetFrame()
        this.unitMs = unit
        this.searchRuns = []
        return { type: 'sync', unitMs: unit }
      }
      return null
    }

    // Empfang läuft: Symbole (hell) und Pausen (dunkel) auswerten.
    if (this.gapHandled && !run.on) {
      // Diese Pause wurde schon live als Wortpause gewertet.
      this.gapHandled = false
      return null
    }
    if (run.on) {
      // Helle Zeit sammeln. Kurze Lücken durch Rauschen kommen gleich dazu.
      this.pendingOnMs += run.ms
      if (this.pendingOnMs > 5.5 * this.unitMs) return this.fail('Der Takt ist abgerissen.')
      return null
    }
    return this.handleGap(run.ms)
  }

  private commitSymbol(): MorseDecoderEvent | null {
    if (this.pendingOnMs <= 0) return null
    const onMs = this.pendingOnMs
    this.pendingOnMs = 0
    const ratio = onMs / this.unitMs
    if (ratio > 5.5) return this.fail('Der Takt ist abgerissen.')
    if (ratio < 0.22) return null // Kurzes Aufzucken durch Rauschen.
    this.elements += ratio < 2 ? '.' : '-'
    if (!CODE_PREFIXES.has(this.elements)) return this.fail('Unbekanntes Morsezeichen.')
    return null
  }

  private handleGap(gap: number): MorseDecoderEvent | null {
    // Eine sehr kurze Lücke mitten im Symbol ist Rauschen und gehört zum Symbol.
    if (this.pendingOnMs > 0 && gap < 0.2 * this.unitMs) {
      this.pendingOnMs += gap
      return null
    }
    const event = this.commitSymbol()
    if (event) return event
    if (!this.elements) return null
    const ratio = gap / this.unitMs
    if (ratio < LETTER_GAP_RATIO) return null // Kurze Pause: das Zeichen geht weiter.
    if (ratio < WORD_GAP_RATIO) {
      // Zeichenpause: Zeichen abschließen, das Wort geht weiter.
      return this.finishChar()
    }
    return this.flushWordGap(false)
  }

  private finishChar(): MorseDecoderEvent | null {
    const code = this.elements
    this.elements = ''
    const char = REVERSE_TABLE.get(code)
    if (!char) return this.fail('Unbekanntes Morsezeichen.')
    if (char === '=') {
      if (this.word !== '') return this.fail('Endmarke mitten im Wort.')
      this.word = '='
      return null
    }
    if (!BASE32_SET.has(char)) return this.fail('Unerwartetes Zeichen im Rahmen.')
    if (this.word === '=') return this.fail('Endmarke mitten im Wort.')
    this.word += char
    if (this.word.length > 4) return this.fail('Wort ist zu lang.')
    return null
  }

  private flushWordGap(live: boolean): MorseDecoderEvent | null {
    if (this.elements) {
      const event = this.finishChar()
      if (event) return event
    }
    if (!this.word) {
      if (live) this.gapHandled = true
      return null
    }
    const word = this.word
    this.word = ''
    if (live) this.gapHandled = true
    return this.finishWord(word)
  }

  private finishWord(word: string): MorseDecoderEvent | null {
    if (!this.started) {
      if (word !== '=') return this.fail('Startmarke fehlt.')
      this.started = true
      return null
    }
    if (word === '=') return this.completeFrame()
    for (const char of word) {
      if (!BASE32_SET.has(char)) return this.fail('Unerwartetes Zeichen im Rahmen.')
    }
    if (this.frameChars.length === 0 && word[0] === MORSE_COMPACT_PREFIX) {
      this.compactText = true
    }
    if (this.compactText) {
      this.frameChars += word
      if (this.frameChars.length > COMPACT_MAX_CHARS) return this.fail('Der Rahmen ist zu lang.')
      if (!this.compactCrcRead && this.frameChars.length >= COMPACT_HEADER_CHARS) {
        const crcText = this.frameChars.slice(1, COMPACT_HEADER_CHARS)
        const value = decodeBase32Number(crcText)
        if (value === null) return this.fail('Der Kopf ist ungültig.')
        this.expectedCrc = value >>> 0
        this.compactCrcRead = true
      }
      return null
    }
    if (this.frameChars.length < 12) {
      this.frameChars += word
      if (this.frameChars.length >= 12) {
        if (!this.readHeader()) return this.fail('Der Kopf ist ungültig.')
      }
    } else {
      if (this.expectedKind === null) return this.fail('Der Kopf fehlt.')
      this.frameChars += word
    }
    if (this.expectedTotalChars && this.frameChars.length > this.expectedTotalChars) {
      return this.fail('Der Rahmen ist zu lang.')
    }
    return null
  }

  private readHeader(): boolean {
    if (this.frameChars.length < 12) return false
    const header = this.frameChars.slice(0, 12)
    const kindChar = header[0]
    if (kindChar !== 'A' && kindChar !== 'B') return false
    const length = decodeBase32Number(header.slice(1, 5))
    if (length === null || length < 5 || length > MAX_PACKET_LENGTH) return false
    const checksum = decodeBase32Number(header.slice(5, 12))
    if (checksum === null || checksum > 0xffffffff) return false
    this.expectedKind = kindChar === 'A' ? 'text' : 'file'
    this.expectedLength = length
    this.expectedCrc = checksum >>> 0
    this.expectedPayloadChars = Math.ceil((length * 8) / 5)
    this.expectedTotalChars = 12 + this.expectedPayloadChars
    return true
  }

  private completeFrame(): MorseDecoderEvent | null {
    if (!this.started) return this.fail('Startmarke fehlt.')
    if (this.compactText) {
      if (!this.compactCrcRead || this.frameChars.length < COMPACT_HEADER_CHARS) {
        return this.fail('Der Kopf ist unvollständig.')
      }
      const payloadText = this.frameChars.slice(COMPACT_HEADER_CHARS)
      const bytes = base32Decode(payloadText)
      if (!bytes) return this.fail('Die Nutzdaten sind unlesbar.')
      if ((crc32(bytes) & 0x1ffffff) !== this.expectedCrc) return this.fail('Die Prüfsumme stimmt nicht.')
      let text: string
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        return this.fail('Der Text ist unlesbar.')
      }
      const unitMs = this.unitMs
      const message: MorseDecodedMessage = {
        kind: 'text',
        name: 'Nachricht.txt',
        mime: 'text/plain;charset=utf-8',
        data: bytes,
        text,
        size: bytes.length,
        unitMs,
        payloadChars: payloadText.length,
      }
      this.state = 'searching'
      this.resetFrame()
      this.searchRuns = []
      return { type: 'message', message }
    }
    if (this.expectedKind === null || !this.expectedTotalChars) return this.fail('Der Kopf ist unvollständig.')
    const payloadText = this.frameChars.slice(12)
    if (payloadText.length !== this.expectedPayloadChars) return this.fail('Der Rahmen ist unvollständig.')
    const bytes = base32Decode(payloadText)
    if (!bytes || bytes.length !== this.expectedLength) return this.fail('Die Nutzdaten sind unlesbar.')
    if (crc32(bytes) !== this.expectedCrc) return this.fail('Die Prüfsumme stimmt nicht.')
    const packet = parseMorsePacket(bytes)
    if (!packet) return this.fail('Der Rahmeninhalt ist ungültig.')
    if (packet.kind !== this.expectedKind) return this.fail('Die Art passt nicht zum Kopf.')
    const unitMs = this.unitMs
    const message: MorseDecodedMessage = {
      kind: packet.kind,
      name: packet.name,
      mime: packet.mime,
      data: packet.data,
      text: packet.kind === 'text' ? textDecoder.decode(packet.data) : null,
      size: packet.data.length,
      unitMs,
      payloadChars: payloadText.length,
    }
    this.state = 'searching'
    this.resetFrame()
    this.searchRuns = []
    return { type: 'message', message }
  }

  private fail(reason: string): MorseDecoderEvent {
    this.state = 'searching'
    this.resetFrame()
    this.searchRuns = []
    return { type: 'fail', reason }
  }

  /** Prüft, ob die letzten 24 Phasen ein Trainingsmuster ergeben, und schätzt die Grundzeit. */
  private detectPreamble(): number | null {
    if (this.searchRuns.length < PREAMBLE_RUNS) return null
    const runs = this.searchRuns.slice(-PREAMBLE_RUNS)
    for (let i = 0; i < PREAMBLE_RUNS; i++) {
      if (runs[i].on !== (i % 2 === 0)) return null
    }
    if (runs[PREAMBLE_RUNS - 1].on !== false) return null
    const dots: number[] = []
    const gaps: number[] = []
    const dashes: number[] = []
    for (let i = 0; i < PREAMBLE_RUNS; i += 2) {
      if (i % 4 === 0) dots.push(runs[i].ms)
      else dashes.push(runs[i].ms)
      if (i < PREAMBLE_RUNS - 2) gaps.push(runs[i + 1].ms)
    }
    const shorts = [...dots, ...gaps]
    if (shorts.some((value) => !(value > 0)) || dashes.some((value) => !(value > 0))) return null
    // Das Muster dauert ohne die Schlusspause genau 35 Grundzeiten:
    // 6 Punkte (6), 6 Striche (18) und 11 kurze Pausen (11).
    let total = 0
    for (let i = 0; i < PREAMBLE_RUNS - 1; i++) total += runs[i].ms
    const unit = total / 35
    if (!(unit > 0)) return null
    for (const short of shorts) {
      if (short < SHORT_DOT_RATIO_MIN * unit || short > SHORT_DOT_RATIO_MAX * unit) return null
    }
    for (const dash of dashes) {
      if (dash < LONG_DASH_RATIO_MIN * unit || dash > LONG_DASH_RATIO_MAX * unit) return null
    }
    // Die Wortpause nach dem Muster ist deutlich länger als ein Punkt.
    const pause = runs[PREAMBLE_RUNS - 1].ms
    if (pause < 2.5 * unit || pause > 14 * unit) return null
    return unit
  }
}
