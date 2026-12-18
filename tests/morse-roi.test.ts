import { expect, test } from 'bun:test'
import { buildMorseSegments, encodeMorseMessage, MorseDecoder, MORSE_SPEEDS, type MorseDecoderEvent } from '../src/core/morse'
import { MorseRoi } from '../src/core/morse-roi'

const COLS = 8
const ROWS = 6
const AT = (col: number, row: number): number => row * COLS + col

test('Die automatische Erkennung findet ein kleines blinkendes Kästchen außerhalb der Mitte', () => {
  const roi = new MorseRoi(COLS, ROWS)
  const box = new Set([AT(1, 1), AT(2, 1), AT(1, 2), AT(2, 2)])
  let selected: number[] = []
  let bright = 0
  let dark = 255
  for (let t = 0; t <= 4000; t += 16.7) {
    const on = Math.floor(t / 100) % 2 === 0
    const means = new Array<number>(COLS * ROWS).fill(128)
    for (let i = 0; i < means.length; i++) {
      if (!box.has(i)) means[i] += Math.sin(t / 130 + i) * 5
    }
    for (const index of box) means[index] = on ? 235 : 15
    const result = roi.update(t, means)
    if (t > 3200) {
      selected = result.cells
      expect(result.detected).toBe(true)
      if (on) bright = Math.max(bright, result.luma)
      else dark = Math.min(dark, result.luma)
    }
  }
  expect(bright).toBeGreaterThan(200)
  expect(dark).toBeLessThan(50)
  expect(selected.length).toBeGreaterThan(0)
  for (const index of selected) expect(box.has(index)).toBe(true)
})

test('Ein ruhiges Bild mit Rauschen wählt die Bildmitte und täuscht kein Kästchen vor', () => {
  const roi = new MorseRoi(COLS, ROWS)
  let last = roi.update(0, new Array<number>(COLS * ROWS).fill(120))
  for (let t = 16.7; t <= 9000; t += 16.7) {
    const means = new Array<number>(COLS * ROWS)
    for (let i = 0; i < means.length; i++) means[i] = 120 + Math.sin(t / 170 + i * 1.7) * 5
    last = roi.update(t, means)
  }
  expect(last.detected).toBe(false)
  expect(last.range).toBeLessThan(50)
  expect(last.luma).toBeGreaterThan(110)
  expect(last.luma).toBeLessThan(130)
})

test('Festgehaltene Zellen bleiben ruhig; nach dem Lösen wird das neue Kästchen gefunden', () => {
  const roi = new MorseRoi(COLS, ROWS)
  const first = new Set([AT(1, 1), AT(2, 1), AT(1, 2), AT(2, 2)])
  const second = new Set([AT(5, 3), AT(6, 3), AT(5, 4), AT(6, 4)])
  const feed = (t: number, box: Set<number> | null, on: boolean): ReturnType<MorseRoi['update']> => {
    const means = new Array<number>(COLS * ROWS).fill(128)
    if (box) for (const index of box) means[index] = on ? 230 : 20
    return roi.update(t, means)
  }
  let t = 0
  for (; t < 3600; t += 16.7) feed(t, first, Math.floor(t / 100) % 2 === 0)
  const before = feed(t, first, true)
  expect(before.detected).toBe(true)
  for (const index of before.cells) expect(first.has(index)).toBe(true)

  roi.lock()
  let lockedSelection: number[] = []
  for (; t < 4600; t += 16.7) {
    // Die Kamera schwenkt: Das alte Kästchen ist weg, nur der Hintergrund bleibt.
    const result = feed(t, null, false)
    expect(result.detected).toBe(true)
    expect(result.cells).toEqual(before.cells)
    expect(result.luma).toBeGreaterThan(110)
    expect(result.luma).toBeLessThan(146)
    lockedSelection = result.cells
  }
  expect(lockedSelection).toEqual(before.cells)

  roi.unlock()
  let foundSecond = false
  for (; t < 9000; t += 16.7) {
    const result = feed(t, second, Math.floor(t / 100) % 2 === 0)
    if (result.detected && result.cells.every((index) => second.has(index))) {
      foundSecond = true
      break
    }
  }
  expect(foundSecond).toBe(true)

  roi.reset()
  const flat = roi.update(t, new Array<number>(COLS * ROWS).fill(128))
  expect(flat.detected).toBe(false)
})

test('Der Empfänger bricht ab, wenn das Kästchen mitten im Rahmen verschwindet', () => {
  const message = encodeMorseMessage({
    kind: 'text',
    name: 'Nachricht.txt',
    mime: 'text/plain;charset=utf-8',
    data: new TextEncoder().encode('A'),
  })
  const unit = MORSE_SPEEDS.normal
  const segments = buildMorseSegments(message, unit)
  const decoder = new MorseDecoder()
  let t = 7
  let synced = false
  const events: MorseDecoderEvent[] = []
  // Der erste Durchlauf wärmt nur die Helligkeitsmessung auf; im zweiten greift das Startmuster.
  outer: for (let cycle = 0; cycle < 2; cycle++) {
    for (const segment of segments) {
      const end = t + segment.ms
      while (t < end) {
        const event = decoder.pushSample(t, segment.on ? 225 : 25)
        if (event) events.push(event)
        t += 1000 / 60
      }
      if (decoder.progress.state === 'receiving') {
        synced = true
        break outer
      }
    }
  }
  expect(synced).toBe(true)
  let failure: MorseDecoderEvent | null = null
  for (let i = 0; i < 400 && !failure; i++) {
    failure = decoder.pushSample(t, 120)
    t += 1000 / 60
  }
  expect(failure?.type).toBe('fail')
  expect(failure?.type === 'fail' ? failure.reason : '').toContain('Takt')
  expect(decoder.progress.state).toBe('searching')
})
