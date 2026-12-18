import { expect, test } from 'bun:test'
import { buildFrameSchedule, createTransferFrames, decodeFrame, FrameCollector, type Frame, type ScheduledFrame } from '../src/core/protocol'
import {
  codedBitCount,
  convEncode,
  crc16ccitt,
  FSK_SYMBOL,
  renderSoundPacket,
  resampleComplete,
  SOUND_CHUNK_SIZE,
  SOUND_RATE,
  SoundDemodulator,
  soundPacketDuration,
  soundRate,
  StreamResampler,
  viterbiDecode,
  type SoundSpeed,
} from '../src/core/sound'

function bytes(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length)
  let value = seed >>> 0
  for (let i = 0; i < length; i++) {
    value = (Math.imul(value, 1103515245) + 12345) & 0x7fffffff
    out[i] = value & 0xff
  }
  return out
}

function makeTransfer(size = 700, seed = 9) {
  return createTransferFrames(bytes(size, seed), {
    name: 'ton-test.bin',
    mime: 'application/octet-stream',
    chunkSize: SOUND_CHUNK_SIZE,
    transferId: 0x1234,
  })
}

function renderSchedule(schedule: ScheduledFrame[], speed: SoundSpeed): Float32Array {
  const parts = schedule.map((entry) => renderSoundPacket(entry.frame, speed))
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Float32Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function feed(samples: Float32Array, onFrame: (frame: Frame) => void, chunk = 2048, start = 0): SoundDemodulator {
  const demod = new SoundDemodulator({ onFrame })
  let pos = start
  let step = 0
  while (pos < samples.length) {
    const size = step % 3 === 0 ? chunk : step % 3 === 1 ? 777 : 1500
    demod.push(samples.subarray(pos, Math.min(samples.length, pos + size)))
    pos += size
    step++
  }
  return demod
}

function framesEqual(a: Frame, b: Frame): boolean {
  if (a.type !== b.type || a.transferId !== b.transferId || a.seq !== b.seq || a.total !== b.total) return false
  if (a.payload.length !== b.payload.length) return false
  for (let i = 0; i < a.payload.length; i++) if (a.payload[i] !== b.payload[i]) return false
  return true
}

// ---------- Kanalsimulation ----------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gain(x: Float32Array, g: number): Float32Array {
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = x[i] * g
  return out
}

function addNoise(x: Float32Array, snrDb: number, seed: number): Float32Array {
  const rnd = mulberry32(seed)
  let power = 0
  for (let i = 0; i < x.length; i++) power += x[i] * x[i]
  power /= x.length
  const sigma = Math.sqrt(power / Math.pow(10, snrDb / 10))
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = x[i] + (rnd() + rnd() + rnd() + rnd() - 2) * 1.732 * sigma
  return out
}

function multipath(x: Float32Array, taps: Array<[number, number]>): Float32Array {
  const out = new Float32Array(x.length)
  for (const [delay, factor] of taps) {
    for (let i = delay; i < x.length; i++) out[i] += x[i - delay] * factor
  }
  return out
}

const echo = (x: Float32Array): Float32Array =>
  multipath(x, [
    [0, 1],
    [37, 0.45],
    [101, -0.3],
    [211, 0.2],
  ])

function softClip(x: Float32Array, limit: number): Float32Array {
  const out = new Float32Array(x.length)
  for (let i = 0; i < x.length; i++) out[i] = Math.tanh(x[i] / limit) * limit
  return out
}

/** Einfacher Lautsprecher-/Mikrofon-Frequenzgang: Tiefen weg, Höhen gedämpft. */
function phoneBand(x: Float32Array): Float32Array {
  const out = new Float32Array(x.length)
  let hp = 0
  let prev = 0
  let lp = 0
  for (let i = 0; i < x.length; i++) {
    const v = x[i]
    hp = 0.92 * (hp + v - prev)
    prev = v
    lp += 0.28 * (hp - lp)
    out[i] = lp
  }
  return out
}

function clockOffset(x: Float32Array, ppm: number): Float32Array {
  const step = 1 + ppm * 1e-6
  const out = new Float32Array(Math.floor((x.length - 1) / step))
  for (let i = 0; i < out.length; i++) {
    const pos = i * step
    const a = Math.floor(pos)
    const f = pos - a
    out[i] = x[a] * (1 - f) + x[a + 1] * f
  }
  return out
}

// ---------- Fehlercode ----------

test('Faltungsfehlercode codiert und decodiert alle Raten sauber', () => {
  expect(crc16ccitt(new TextEncoder().encode('123456789'))).toBe(0x29b1)
  for (const rate of ['1/2', '2/3', '3/4'] as const) {
    const info = new Uint8Array(240)
    for (let i = 0; i < info.length; i++) info[i] = (i * 5 + 3) & 1
    const coded = convEncode(info, rate)
    expect(coded.length).toBe(codedBitCount(info.length, rate))
    const llr = Float32Array.from(coded, (bit) => (bit === 0 ? 5 : -5))
    const decoded = viterbiDecode(llr, info.length, rate)
    expect([...decoded]).toEqual([...info])
  }
})

test('Der Viterbi-Decoder korrigiert gestörte weiche Bits', () => {
  const info = new Uint8Array(300)
  for (let i = 0; i < info.length; i++) info[i] = ((i * 7 + 1) >> 1) & 1
  const coded = convEncode(info, '1/2')
  const llr = Float32Array.from(coded, (bit) => (bit === 0 ? 3 : -3))
  for (const index of [5, 41, 97, 150, 211, 305, 402, 510]) llr[index] = -llr[index]
  const decoded = viterbiDecode(llr, info.length, '1/2')
  expect([...decoded]).toEqual([...info])
})

// ---------- Pakete ----------

test('Ton-Pakete werden in beiden Tempi fehlerfrei übertragen', () => {
  const transfer = makeTransfer(600)
  const schedule = buildFrameSchedule(transfer)
  const expected = schedule.map((entry) => decodeFrame(entry.frame)!)
  for (const speed of ['fast', 'safe'] as SoundSpeed[]) {
    const audio = renderSchedule(schedule, speed)
    const got: Frame[] = []
    feed(audio, (frame) => got.push(frame))
    expect(got.length).toBe(expected.length)
    for (let i = 0; i < expected.length; i++) expect(framesEqual(got[i], expected[i])).toBe(true)
  }
})

test('Echo, Lautsprecher-Frequenzgang und Taktversatz werden ausgeglichen', () => {
  const transfer = makeTransfer(450)
  const schedule = buildFrameSchedule(transfer)
  for (const speed of ['fast', 'safe'] as SoundSpeed[]) {
    const clean = renderSchedule(schedule, speed)
    const audio = clockOffset(phoneBand(echo(gain(clean, 0.5))), 80)
    const got: Frame[] = []
    feed(audio, (frame) => got.push(frame))
    expect(got.length).toBe(schedule.length)
  }
})

test('Rauschen und Übersteuerung: Das sichere Tempo hält durch, das schnelle meist auch', () => {
  const transfer = makeTransfer(350)
  const schedule = buildFrameSchedule(transfer)
  const safeBase = phoneBand(echo(renderSchedule(schedule, 'safe')))
  const noisy = addNoise(gain(safeBase, 0.5), 6, 11)
  const gotNoisy: Frame[] = []
  feed(noisy, (frame) => gotNoisy.push(frame))
  expect(gotNoisy.length).toBe(schedule.length)

  const clipped = softClip(gain(addNoise(phoneBand(echo(renderSchedule(schedule, 'safe'))), 12, 3), 2.5), 0.7)
  const gotClipped: Frame[] = []
  feed(clipped, (frame) => gotClipped.push(frame))
  expect(gotClipped.length).toBe(schedule.length)

  const fastBase = phoneBand(echo(renderSchedule(schedule, 'fast')))
  const fastNoisy = addNoise(gain(fastBase, 0.5), 14, 5)
  const gotFast: Frame[] = []
  feed(fastNoisy, (frame) => gotFast.push(frame))
  expect(gotFast.length).toBeGreaterThanOrEqual(schedule.length - 1)
})

test('Eine ganze Datei kommt trotz Einstieg mitten im Paket an', () => {
  const data = bytes(900, 19)
  const transfer = createTransferFrames(data, {
    name: 'foto.jpg',
    mime: 'image/jpeg',
    chunkSize: SOUND_CHUNK_SIZE,
    transferId: 77,
  })
  const schedule = buildFrameSchedule(transfer)
  const oneCycle = renderSchedule(schedule, 'safe')
  const twoCycles = new Float32Array(oneCycle.length * 2)
  twoCycles.set(oneCycle, 0)
  twoCycles.set(oneCycle, oneCycle.length)
  const received = phoneBand(echo(addNoise(gain(twoCycles, 0.5), 18, 7)))
  const collector = new FrameCollector()
  let done: ReturnType<FrameCollector['addFrame']> | null = null
  feed(
    received,
    (frame) => {
      const result = collector.addFrame(frame)
      if (result.status === 'complete') done = result
    },
    2048,
    Math.floor(oneCycle.length / 3),
  )
  expect(done).not.toBeNull()
  expect(done!.meta?.name).toBe('foto.jpg')
  expect(done!.meta?.size).toBe(data.length)
  expect([...(done!.data ?? [])]).toEqual([...data])
})

test('Ein gestörtes Paket wird verworfen, der nächste Rahmen kommt durch', () => {
  const transfer = makeTransfer(500)
  const schedule = buildFrameSchedule(transfer)
  const first = renderSoundPacket(schedule[0].frame, 'safe')
  const secondFrame = decodeFrame(schedule[1].frame)!
  const second = renderSoundPacket(schedule[1].frame, 'safe')
  // Mitte der Nutzdaten auf null setzen: Die Prüfsumme muss den Rahmen ablehnen.
  for (let i = Math.floor(first.length * 0.45); i < first.length; i++) first[i] = 0
  const audio = new Float32Array(first.length + second.length)
  audio.set(first, 0)
  audio.set(second, first.length)
  const got: Frame[] = []
  feed(audio, (frame) => got.push(frame))
  expect(got.length).toBe(1)
  expect(framesEqual(got[0], secondFrame)).toBe(true)
})

test('Stille und Zufallsrauschen erzeugen keine Fehlrahmen', () => {
  const rnd = mulberry32(123)
  const noise = new Float32Array(SOUND_RATE * 2)
  for (let i = 0; i < noise.length; i++) noise[i] = (rnd() * 2 - 1) * 0.3
  const got: Frame[] = []
  feed(noise, (frame) => got.push(frame))
  feed(new Float32Array(SOUND_RATE), (frame) => got.push(frame))
  expect(got.length).toBe(0)
})

// ---------- Abtastraten und Kenngrößen ----------

test('Abtastraten-Umrechnung erhält das Tonsignal', () => {
  const transfer = makeTransfer(500)
  const schedule = buildFrameSchedule(transfer)
  const audio = clockOffsetForTest(renderSchedule(schedule, 'safe'))
  const got: Frame[] = []
  feed(audio, (frame) => got.push(frame))
  expect(got.length).toBe(schedule.length)

  // 44,1 kHz: Der Browser liefert oder spielt mit einer anderen Rate.
  const one = renderSoundPacket(schedule[0].frame, 'safe')
  const at44100 = resampleComplete(one, SOUND_RATE, 44100)
  const resampler = new StreamResampler(44100, SOUND_RATE)
  const restored: number[] = []
  for (let pos = 0; pos < at44100.length; pos += 3000) {
    const chunk = resampler.push(at44100.subarray(pos, pos + 3000))
    for (let i = 0; i < chunk.length; i++) restored.push(chunk[i])
  }
  const got44100: Frame[] = []
  feed(Float32Array.from(restored), (frame) => got44100.push(frame))
  expect(got44100.length).toBe(1)
  expect(framesEqual(got44100[0], decodeFrame(schedule[0].frame)!)).toBe(true)

  const ramp = Float32Array.from({ length: 2000 }, (_, i) => Math.sin((i / 2000) * Math.PI * 40))
  const direct = resampleComplete(ramp, 44100, SOUND_RATE)
  const stream = new StreamResampler(44100, SOUND_RATE)
  const pieces: number[] = []
  for (let pos = 0; pos < ramp.length; pos += 512) {
    const chunk = stream.push(ramp.subarray(pos, pos + 512))
    for (let i = 0; i < chunk.length; i++) pieces.push(chunk[i])
  }
  expect(Math.abs(pieces.length - direct.length)).toBeLessThanOrEqual(1)
  for (let i = 0; i < 50; i++) expect(Math.abs(pieces[i] - direct[i])).toBeLessThan(1e-4)
})

function clockOffsetForTest(x: Float32Array): Float32Array {
  return resampleComplete(resampleComplete(x, SOUND_RATE, SOUND_RATE + 60), SOUND_RATE + 60, SOUND_RATE)
}

test('Die Kenngrößen für Tempo, Dauer und Rate passen', () => {
  const fast = soundRate('fast')
  const safe = soundRate('safe')
  expect(fast).toBeGreaterThan(safe * 1.2)
  expect(safe).toBeGreaterThan(10)
  expect(fast).toBeLessThan(45)
  expect(SOUND_RATE / FSK_SYMBOL).toBeGreaterThan(30)
  const frameLen = 14 + SOUND_CHUNK_SIZE + 4
  const duration = soundPacketDuration(frameLen, 'fast')
  expect(duration).toBeGreaterThan(20)
  expect(duration).toBeLessThan(60)
  expect(Math.round(duration * SOUND_RATE) % 1).toBe(0)
  expect(() => renderSoundPacket(new Uint8Array(5000), 'fast')).toThrow()
  expect(() => renderSoundPacket(new Uint8Array(0), 'fast')).toThrow()
})
