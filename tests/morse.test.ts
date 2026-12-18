import { expect, test } from 'bun:test'
import {
  base32Decode,
  base32Encode,
  buildMorsePacket,
  buildMorseSegments,
  encodeMorseMessage,
  encodeMorseText,
  MORSE_END_GAP_UNITS,
  MORSE_MAX_FILE,
  MORSE_MAX_TEXT,
  MORSE_PREAMBLE,
  MORSE_SPEEDS,
  MORSE_TABLE,
  MorseDecoder,
  morseCycleMs,
  parseMorsePacket,
  type MorseDecodedMessage,
  type MorseDecoderEvent,
  type MorseEncoded,
  type MorseSpeed,
} from '../src/core/morse'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function bytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length)
  let value = seed >>> 0
  for (let i = 0; i < length; i++) {
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff
    out[i] = value & 0xff
  }
  return out
}

function textMessage(text = 'Hallo Welt!'): MorseEncoded {
  return encodeMorseMessage({
    kind: 'text',
    name: 'Nachricht.txt',
    mime: 'text/plain;charset=utf-8',
    data: encoder.encode(text),
  })
}

interface ChannelOptions {
  seed?: number
  /** Rauschanteil der Helligkeit (Spitze-Spitze), in Prozent der Kontrastspanne. */
  noise?: number
  /** Helligkeit des dunklen und des hellen Kästchens (0–255). */
  lo?: number
  hi?: number
  /** Nachleuchten der Kamera: 0 = scharf, 0.5 = träge. */
  blur?: number
  /** Langsame Helligkeitsschwankung wie bei automatischer Belichtung. */
  drift?: number
  camHz?: number
  sampleHz?: number
  /** Startpunkt im Durchlauf, 0 bis 1. */
  offset?: number
  /** Wie viele Durchläufe lang aufgenommen wird. */
  cycles?: number
}

interface SimulationResult {
  messages: MorseDecodedMessage[]
  events: MorseDecoderEvent[]
  decoder: MorseDecoder
}

/** Spielt die Helligkeitsfolge wie eine Kamera ab und füttert den Empfänger. */
function simulate(encoded: Pick<MorseEncoded, 'words'>, unitMs: number, options: ChannelOptions = {}): SimulationResult {
  const seed = options.seed ?? 1
  const noise = options.noise ?? 0
  const lo = options.lo ?? 25
  const hi = options.hi ?? 225
  const blur = options.blur ?? 0
  const drift = options.drift ?? 0
  const camHz = options.camHz ?? 30
  const sampleHz = options.sampleHz ?? 60
  const offset = options.offset ?? 0
  const cycles = options.cycles ?? 2.4
  const span = hi - lo

  const segments = buildMorseSegments(encoded, unitMs)
  const starts: number[] = []
  let acc = 0
  for (const segment of segments) {
    starts.push(acc)
    acc += segment.ms
  }
  const cycle = acc
  const levelAt = (t: number): boolean => {
    const x = ((t % cycle) + cycle) % cycle
    let left = 0
    let right = segments.length - 1
    while (left < right) {
      const mid = (left + right + 1) >> 1
      if (starts[mid] <= x) left = mid
      else right = mid - 1
    }
    return segments[left].on
  }

  let state = seed >>> 0
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return state / 0x7fffffff
  }

  const receiver = new MorseDecoder()
  const messages: MorseDecodedMessage[] = []
  const events: MorseDecoderEvent[] = []
  const dt = 1000 / sampleHz
  const camDt = 1000 / camHz
  let filtered = 0
  let camValue = 0
  let lastCameraFrame = -1

  const end = cycle * cycles
  for (let t = 7; t < end; t += dt) {
    const cameraFrame = Math.floor(t / camDt)
    if (cameraFrame !== lastCameraFrame) {
      lastCameraFrame = cameraFrame
      const target = levelAt(cameraFrame * camDt + cycle * offset) ? hi : lo
      filtered = filtered * blur + target * (1 - blur)
      camValue = filtered + (random() - 0.5) * (noise / 100) * span + Math.sin(cameraFrame / 97) * drift
    }
    const event = receiver.pushSample(t, camValue)
    if (event) {
      events.push(event)
      if (event.type === 'message') messages.push(event.message)
    }
  }
  return { messages, events, decoder: receiver }
}

// ---------- Zeichen, Base32 und Rahmen ----------

test('Morse-Tabelle, Base32 und Rahmeninhalt stimmen', () => {
  expect(MORSE_TABLE.S).toBe('...')
  expect(MORSE_TABLE.O).toBe('---')
  expect(MORSE_TABLE['=']).toBe('-...-')
  expect(MORSE_TABLE['7']).toBe('--...')
  // Kein Morsezeichen doppelt belegt.
  expect(new Set(Object.values(MORSE_TABLE)).size).toBe(Object.values(MORSE_TABLE).length)

  for (let length = 0; length <= 48; length++) {
    const data = bytes(length, length + 3)
    const encoded = base32Encode(data)
    expect([...base32Decode(encoded)!]).toEqual([...data])
    expect(encoded).toMatch(/^[A-Z2-7]*$/)
  }
  expect(base32Decode('A')).toBeNull()
  expect(base32Decode('AB')).toBeNull()
  expect(base32Decode('abc')).toBeNull()
  expect(base32Decode('AB1')).toBeNull()

  const packet = buildMorsePacket({
    kind: 'file',
    name: 'notiz.txt',
    mime: 'text/plain',
    data: bytes(20, 9),
  })
  const parsed = parseMorsePacket(packet)
  expect(parsed?.kind).toBe('file')
  expect(parsed?.name).toBe('notiz.txt')
  expect(parsed?.mime).toBe('text/plain')
  expect([...(parsed?.data ?? [])]).toEqual([...bytes(20, 9)])
  expect(parseMorsePacket(new Uint8Array(0))).toBeNull()
  expect(parseMorsePacket(new Uint8Array([2, 0, 1, 65, 0]))).toBeNull()
  expect(() => buildMorsePacket({ kind: 'file', name: 'x'.repeat(256), mime: '', data: new Uint8Array(1) })).toThrow()
})

test('Der Rahmen besteht aus gültigen Morsezeichen und endet mit der Endmarke', () => {
  const message = encodeMorseMessage({
    kind: 'text',
    name: 'Nachricht.txt',
    mime: 'text/plain;charset=utf-8',
    data: encoder.encode('Grüße'),
  })
  expect(message.header.length).toBe(12)
  expect(message.header[0]).toBe('A')
  expect(message.words[0]).toBe('=')
  expect(message.words[message.words.length - 1]).toBe('=')
  expect(message.words.slice(1, -1).join('')).toBe(message.header + message.payload)
  for (const word of message.words) {
    expect(word.length).toBeLessThanOrEqual(4)
    for (const char of word) expect(MORSE_TABLE[char]).toBeDefined()
  }
  const fileMessage = encodeMorseMessage({ kind: 'file', name: 'a.bin', mime: 'x/y', data: new Uint8Array([1, 2]) })
  expect(fileMessage.header[0]).toBe('B')
  expect(message.payload).toMatch(/^[A-Z2-7]+$/)
  expect(base32Encode(message.packet)).toBe(message.payload)
})

// ---------- Sende-Takt ----------

test('Der Sende-Takt hat Punkt, Strich, Pausen und Trainingsmuster richtig', () => {
  const message = textMessage('A')
  const unit = 100
  const segments = buildMorseSegments(message, unit)
  // 1. Trainingsmuster: . - . - ... mit je 1 Punkt Pause dazwischen.
  const preamble = segments.slice(0, 23)
  for (let i = 0; i < 12; i++) {
    const expected = MORSE_PREAMBLE[i] === '.' ? 100 : 300
    expect(preamble[i * 2].on).toBe(true)
    expect(preamble[i * 2].ms).toBe(expected)
    if (i < 11) {
      expect(preamble[i * 2 + 1].on).toBe(false)
      expect(preamble[i * 2 + 1].ms).toBe(100)
    }
  }
  // Nach dem Trainingsmuster folgt eine Wortpause von 7 Grundzeiten.
  expect(segments[23]).toEqual({ on: false, ms: 700 })
  // Die Startmarke "=" besteht aus Strich, drei Punkten und Strich.
  expect(segments[24]).toEqual({ on: true, ms: 300 })
  expect(segments[25]).toEqual({ on: false, ms: 100 })
  expect(segments[26]).toEqual({ on: true, ms: 100 })
  expect(segments[28]).toEqual({ on: true, ms: 100 })
  expect(segments[30]).toEqual({ on: true, ms: 100 })
  expect(segments[32]).toEqual({ on: true, ms: 300 })
  expect(segments[33]).toEqual({ on: false, ms: 700 })
  // Am Ende wartet der Sender eine lange Pause ab, bevor er neu beginnt.
  const last = segments[segments.length - 1]
  expect(last).toEqual({ on: false, ms: MORSE_END_GAP_UNITS * unit })
  for (let i = 1; i < segments.length; i++) expect(segments[i].on).not.toBe(segments[i - 1].on)
  expect(morseCycleMs(message, unit)).toBe(segments.reduce((sum, segment) => sum + segment.ms, 0))
  // Anderes Tempo skaliert alle Zeiten.
  expect(morseCycleMs(message, 70)).toBeCloseTo(morseCycleMs(message, 100) * 0.7, 5)
  expect(() => buildMorseSegments({ words: ['#'] }, 100)).toThrow()
  expect(() => buildMorseSegments(message, 0)).toThrow()
})

test('Das Tempo und die Grenzen passen zu Texten und kleinen Dateien', () => {
  expect(MORSE_SPEEDS.slow).toBeGreaterThan(MORSE_SPEEDS.normal)
  expect(MORSE_SPEEDS.normal).toBeGreaterThan(MORSE_SPEEDS.fast)
  expect(MORSE_MAX_TEXT).toBeGreaterThanOrEqual(200)
  expect(MORSE_MAX_TEXT).toBeLessThanOrEqual(1000)
  expect(MORSE_MAX_FILE).toBeGreaterThanOrEqual(512)
  expect(MORSE_MAX_FILE).toBeLessThanOrEqual(4096)
  const cycle = morseCycleMs(textMessage('Hallo'), MORSE_SPEEDS.normal)
  expect(cycle).toBeGreaterThan(10_000)
  expect(cycle).toBeLessThan(200_000)
})

// ---------- Empfänger ohne Störung ----------

test('Texte kommen in allen drei Tempi sauber an', () => {
  const text = 'Hallo Welt!'
  const message = textMessage(text)
  for (const speed of ['slow', 'normal', 'fast'] as MorseSpeed[]) {
    for (const offset of [0, 0.33, 0.71]) {
      const result = simulate(message, MORSE_SPEEDS[speed], { offset, seed: 3, noise: 0, camHz: 30, cycles: 2.4 })
      expect(result.messages.length).toBeGreaterThanOrEqual(1)
      for (const got of result.messages) {
        expect(got.kind).toBe('text')
        expect(got.text).toBe(text)
        expect(decoder.decode(got.data)).toBe(text)
        expect(got.name).toBe('Nachricht.txt')
        expect(got.mime).toBe('text/plain;charset=utf-8')
        expect(Math.abs(got.unitMs - MORSE_SPEEDS[speed])).toBeLessThan(MORSE_SPEEDS[speed] * 0.06)
      }
      expect(result.events.some((event) => event.type === 'sync')).toBe(true)
    }
  }
})

test('Der Empfänger steigt mitten im Rahmen ein und wird in der nächsten Runde fertig', () => {
  const message = textMessage('Kleine Nachricht')
  const result = simulate(message, MORSE_SPEEDS.normal, {
    offset: 0.45,
    cycles: 2.6,
    seed: 11,
    noise: 0,
    camHz: 30,
  })
  expect(result.messages.length).toBeGreaterThanOrEqual(1)
  // Der erste vollständige Rahmen kommt erst nach dem Einstieg in der nächsten Runde.
  expect(result.messages[0].text).toBe('Kleine Nachricht')
  expect(result.messages[0].payloadChars).toBe(message.payload.length)
})

test('Dateien, Umlaute und Sonderzeichen überstehen die Übertragung', () => {
  const fileData = bytes(300, 42)
  const fileMessage = encodeMorseMessage({
    kind: 'file',
    name: 'foto-änderung.bin',
    mime: 'application/octet-stream',
    data: fileData,
  })
  const fileResult = simulate(fileMessage, MORSE_SPEEDS.fast, { offset: 0.28, seed: 7, camHz: 30, cycles: 2.4 })
  expect(fileResult.messages.length).toBeGreaterThanOrEqual(1)
  const gotFile = fileResult.messages[0]
  expect(gotFile.kind).toBe('file')
  expect(gotFile.name).toBe('foto-änderung.bin')
  expect(gotFile.mime).toBe('application/octet-stream')
  expect([...gotFile.data]).toEqual([...fileData])
  expect(gotFile.text).toBeNull()

  const text = 'Grüße aus Köln! 🚀\nZeile 2: äöüß'
  const textResult = simulate(textMessage(text), MORSE_SPEEDS.normal, { offset: 0.62, seed: 5, camHz: 30, cycles: 2.4 })
  expect(textResult.messages.length).toBeGreaterThanOrEqual(1)
  expect(textResult.messages[0].kind).toBe('text')
  expect(textResult.messages[0].text).toBe(text)
})

// ---------- Kamerakanal ----------

test('Die Text-Kurzform ist deutlich kürzer und kommt in allen Tempi an', () => {
  const text = 'Hallo Welt! Grüße 🚀'
  const full = textMessage(text)
  const compact = encodeMorseText(text)
  expect(compact.words.length).toBeLessThan(full.words.length)
  expect(compact.header[0]).toBe('T')
  expect(compact.words[0]).toBe('=')
  expect(compact.words[compact.words.length - 1]).toBe('=')
  expect(compact.words.slice(1, -1).join('')).toBe(compact.base32)
  for (const speed of ['slow', 'normal', 'fast'] as MorseSpeed[]) {
    const result = simulate(compact, MORSE_SPEEDS[speed], {
      offset: 0.4,
      seed: 9,
      noise: 8,
      blur: 0.3,
      camHz: 30,
      cycles: 2.4,
    })
    expect(result.messages.length).toBeGreaterThanOrEqual(1)
    const got = result.messages[0]
    expect(got.kind).toBe('text')
    expect(got.text).toBe(text)
    expect(got.name).toBe('Nachricht.txt')
    expect(got.mime).toBe('text/plain;charset=utf-8')
    expect(got.payloadChars).toBe(compact.payload.length)
  }
})

test('Eine falsche Prüfsumme in der Text-Kurzform wird abgelehnt', () => {
  const good = encodeMorseText('Prüfung')
  const wrong = good.base32[1] === 'A' ? 'B' : 'A'
  const badBase32 = good.base32.slice(0, 1) + wrong + good.base32.slice(2)
  const badWords = ['=']
  for (let pos = 0; pos < badBase32.length; pos += 4) badWords.push(badBase32.slice(pos, pos + 4))
  badWords.push('=')
  const bad = simulate({ words: badWords }, MORSE_SPEEDS.normal, { cycles: 2.2, offset: 0, seed: 4 })
  expect(bad.messages.length).toBe(0)
  expect(bad.events.some((event) => event.type === 'fail' && event.reason.includes('Prüfsumme'))).toBe(true)
  const fine = simulate(good, MORSE_SPEEDS.normal, { cycles: 2.2, offset: 0, seed: 4 })
  expect(fine.messages.length).toBeGreaterThanOrEqual(1)
  expect(fine.messages[0].text).toBe('Prüfung')
})

test('Der Empfänger übersteht Unschärfe, Rauschen und Lichtschwankungen', () => {
  const text = 'Hallo Welt!'
  const message = textMessage(text)
  const cases: Array<{ speed: MorseSpeed; options: ChannelOptions }> = [
    {
      speed: 'slow',
      options: { seed: 5, noise: 12, blur: 0.5, drift: 20, lo: 25, hi: 225, camHz: 24, offset: 0.2 },
    },
    {
      speed: 'normal',
      options: { seed: 7, noise: 12, blur: 0.5, drift: 20, lo: 25, hi: 225, camHz: 24, offset: 0.4 },
    },
    {
      speed: 'normal',
      options: { seed: 3, noise: 10, blur: 0.4, drift: 15, lo: 90, hi: 170, camHz: 30, offset: 0.5 },
    },
    {
      // Schnelles Tempo: helle Kamera mit flüssigem Bild (30/s), etwas Nachleuchten und Rauschen.
      speed: 'fast',
      options: { seed: 5, noise: 10, blur: 0.35, drift: 10, lo: 25, hi: 225, camHz: 30, offset: 0.33 },
    },
  ]
  for (const item of cases) {
    const result = simulate(message, MORSE_SPEEDS[item.speed], { ...item.options, cycles: 2.4 })
    expect(result.messages.length).toBeGreaterThanOrEqual(1)
    expect(result.messages[0].text).toBe(text)
  }
})

test('Dunkelheit und Kälte: Ein schwacher Kontrast reicht für das langsame Tempo', () => {
  const text = 'Test'
  const message = textMessage(text)
  const result = simulate(message, MORSE_SPEEDS.slow, {
    seed: 13,
    noise: 8,
    blur: 0.45,
    lo: 100,
    hi: 150,
    camHz: 30,
    offset: 0.17,
    cycles: 2.4,
  })
  expect(result.messages.length).toBeGreaterThanOrEqual(1)
  expect(result.messages[0].text).toBe(text)
})

test('Ruhiges Bild und Dunkelheit erzeugen keine falsche Nachricht', () => {
  const receiver = new MorseDecoder()
  let state = 99
  const random = () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return state / 0x7fffffff
  }
  const events: MorseDecoderEvent[] = []
  for (let t = 0; t < 20_000; t += 16.7) {
    const event = receiver.pushSample(t, 120 + (random() - 0.5) * 16)
    if (event) events.push(event)
  }
  expect(events.length).toBe(0)
  expect(receiver.progress.state).toBe('searching')
})

// ---------- Fehler erkennen ----------

test('Eine falsche Prüfsumme wird erkannt und die nächste Runde kommt durch', () => {
  const good = textMessage('Prüfung')
  const badHeader = good.header.slice(0, 11) + (good.header[11] === 'A' ? 'B' : 'A')
  const badBase32 = badHeader + good.payload
  const badWords = ['=']
  for (let pos = 0; pos < badBase32.length; pos += 4) badWords.push(badBase32.slice(pos, pos + 4))
  badWords.push('=')
  const unit = MORSE_SPEEDS.normal
  const badSegments = buildMorseSegments({ words: badWords }, unit)
  const goodSegments = buildMorseSegments(good, unit)

  const receiver = new MorseDecoder()
  const events: MorseDecoderEvent[] = []
  let t = 7
  const feed = (segments: Array<{ on: boolean; ms: number }>) => {
    for (const segment of segments) {
      const end = t + segment.ms
      while (t < end) {
        const event = receiver.pushSample(t, segment.on ? 225 : 25)
        if (event) events.push(event)
        t += 1000 / 60
      }
    }
  }
  // Zwei kaputte Runden, damit der Empfänger nach dem Aufwärmen sicher synchronisiert.
  feed(badSegments)
  feed(badSegments)
  feed(goodSegments)
  const messages = events.filter((event) => event.type === 'message')
  const fails = events.filter((event) => event.type === 'fail')
  expect(messages.length).toBe(1)
  expect(messages[0].type === 'message' ? messages[0].message.text : '').toBe('Prüfung')
  expect(fails.length).toBeGreaterThanOrEqual(1)
  for (const fail of fails) {
    expect(fail.type === 'fail' ? fail.reason : '').toContain('Prüfsumme')
  }
})
