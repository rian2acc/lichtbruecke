import type { Frame, ScheduledFrame } from '../src/core/protocol'
import {
  renderSoundPacket,
  resampleComplete,
  SOUND_RATE,
  SoundDemodulator,
  StreamResampler,
  type SoundSpeed,
} from '../src/core/sound'

type AudioContextCtor = typeof AudioContext

function audioContextConstructor(): AudioContextCtor | null {
  const win = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return win.AudioContext ?? win.webkitAudioContext ?? null
}

/**
 * Legt den Audio-Kontext an. Am besten direkt im Klick-Handler aufrufen, denn
 * Browser erlauben Ton und Mikrofon erst nach einer Eingabe des Nutzers.
 */
export function createToneContext(): AudioContext | null {
  const Ctor = audioContextConstructor()
  if (!Ctor) return null
  let ctx: AudioContext
  try {
    ctx = new Ctor({ sampleRate: SOUND_RATE })
  } catch {
    try {
      ctx = new Ctor()
    } catch {
      return null
    }
  }
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
  return ctx
}

export function closeToneContext(ctx: AudioContext | null): void {
  if (!ctx) return
  if (ctx.state !== 'closed') void ctx.close().catch(() => {})
}

export interface ToneHandle {
  pause(): void
  resume(): void
  stop(): void
}

export interface TonePlaybackOptions {
  frames: ScheduledFrame[]
  speed: SoundSpeed
  context: AudioContext | null
  onProgress: (info: { dataIndex: number | null; cycle: number }) => void
}

interface ScheduledPacket {
  start: number
  dataIndex: number | null
  cycle: number
}

/**
 * Spielt die Rahmen nacheinander als Ton ab und wiederholt die Runde endlos.
 * Die nächsten Pakete werden vorgeplant, damit keine Lücken entstehen.
 * Pause friert den Audio-Kontext ein; danach geht es an derselben Stelle weiter.
 */
export async function startTonePlayback(options: TonePlaybackOptions): Promise<ToneHandle> {
  const ctx = options.context ?? createToneContext()
  if (!ctx) throw new Error('Dieser Browser kann keinen Ton abspielen.')
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
    } catch {
      // Der Aufruf scheitert gleich beim Abspielen; das wird oben gemeldet.
    }
  }
  const ctxRate = ctx.sampleRate
  const master = ctx.createGain()
  master.gain.value = 0.92
  master.connect(ctx.destination)
  const active = new Set<AudioBufferSourceNode>()
  const queue: ScheduledPacket[] = []
  let stopped = false
  let cursor = 0
  let cycle = 1
  let nextTime = ctx.currentTime + 0.15
  let lastKey = ''

  const schedule = () => {
    if (stopped) return
    while (nextTime < ctx.currentTime + 0.35) {
      const entry = options.frames[cursor]
      if (!entry) return
      let samples = renderSoundPacket(entry.frame, options.speed)
      if (ctxRate !== SOUND_RATE) samples = resampleComplete(samples, SOUND_RATE, ctxRate)
      const buffer = ctx.createBuffer(1, samples.length, ctxRate)
      buffer.getChannelData(0).set(samples)
      const node = ctx.createBufferSource()
      node.buffer = buffer
      node.connect(master)
      const startAt = Math.max(nextTime, ctx.currentTime + 0.02)
      node.start(startAt)
      active.add(node)
      node.onended = () => active.delete(node)
      queue.push({ start: startAt, dataIndex: entry.dataIndex, cycle })
      nextTime = startAt + buffer.duration
      cursor++
      if (cursor >= options.frames.length) {
        cursor = 0
        cycle++
      }
    }
  }
  schedule()
  const scheduleTimer = window.setInterval(schedule, 40)
  const progressTimer = window.setInterval(() => {
    if (stopped) return
    const now = ctx.currentTime
    let current: ScheduledPacket | null = null
    while (queue.length && queue[0].start <= now) current = queue.shift()!
    if (!current) return
    const key = `${current.cycle}:${current.dataIndex}`
    if (key === lastKey) return
    lastKey = key
    options.onProgress({ dataIndex: current.dataIndex, cycle: current.cycle })
  }, 50)

  return {
    pause() {
      if (!stopped && ctx.state === 'running') void ctx.suspend().catch(() => {})
    },
    resume() {
      if (!stopped && ctx.state === 'suspended') void ctx.resume().catch(() => {})
    },
    stop() {
      if (stopped) return
      stopped = true
      clearInterval(scheduleTimer)
      clearInterval(progressTimer)
      for (const node of active) {
        try {
          node.onended = null
          node.stop()
        } catch {
          // Schon von selbst zu Ende.
        }
        try {
          node.disconnect()
        } catch {
          // Egal.
        }
      }
      active.clear()
      try {
        master.disconnect()
      } catch {
        // Egal.
      }
      closeToneContext(ctx)
    },
  }
}

export interface ToneCaptureOptions {
  context: AudioContext | null
  onFrame: (frame: Frame) => void
  onReady?: () => void
}

function microphoneErrorMessage(error: unknown): string {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Kein Zugriff auf das Mikrofon. Erlaube das Mikrofon in den Browser-Einstellungen und versuche es noch einmal.'
    }
    if (error.name === 'NotFoundError' || error.name === 'DevicesNotFoundError') {
      return 'Kein Mikrofon gefunden. Prüfe, ob ein Mikrofon eingebaut oder angeschlossen ist.'
    }
    if (error.name === 'NotReadableError' || error.name === 'TrackStartError') {
      return 'Das Mikrofon wird gerade von einer anderen App benutzt. Schließe diese App und versuche es noch einmal.'
    }
  }
  return 'Das Mikrofon konnte nicht geöffnet werden. Prüfe die Berechtigung im Browser.'
}

/**
 * Hört über das Mikrofon zu und gibt fertige Rahmen an die App weiter.
 * Die eingebauten Mikrofon-Filter (Rauschunterdrückung, Echo, Verstärkung)
 * werden abgeschaltet, damit der Ton unverfälscht ankommt.
 */
export async function startToneCapture(options: ToneCaptureOptions): Promise<ToneHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    closeToneContext(options.context)
    throw new Error('Dieser Browser erlaubt keinen Mikrofonzugriff. Öffne die Seite über HTTPS.')
  }
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
        sampleRate: { ideal: SOUND_RATE },
      },
      video: false,
    })
  } catch (error) {
    closeToneContext(options.context)
    throw new Error(microphoneErrorMessage(error))
  }
  const ctx = options.context ?? createToneContext()
  if (!ctx) {
    for (const track of stream.getTracks()) track.stop()
    throw new Error('Dieser Browser kann den Ton nicht verarbeiten.')
  }
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
    } catch {
      // Der Kontext bleibt dann stumm; der Nutzer sieht den Hinweis unten.
    }
  }
  if (ctx.sampleRate < 24000) {
    for (const track of stream.getTracks()) track.stop()
    closeToneContext(ctx)
    throw new Error('Dein Gerät liefert den Ton nur mit zu niedriger Abtastrate. Versuche einen anderen Browser.')
  }
  const source = ctx.createMediaStreamSource(stream)
  // ScriptProcessor ist zwar alt, funktioniert aber in allen Browsern und offline.
  const processor = ctx.createScriptProcessor(4096, 1, 1)
  const sink = ctx.createGain()
  sink.gain.value = 0
  source.connect(processor)
  processor.connect(sink)
  sink.connect(ctx.destination)
  const resampler = new StreamResampler(ctx.sampleRate, SOUND_RATE)
  const demod = new SoundDemodulator({ onFrame: options.onFrame })
  let stopped = false
  let first = true
  processor.onaudioprocess = (event) => {
    if (stopped) return
    const data = event.inputBuffer.getChannelData(0)
    const samples = resampler.push(data)
    if (samples.length) demod.push(samples)
    if (first) {
      first = false
      options.onReady?.()
    }
  }
  return {
    pause() {},
    resume() {},
    stop() {
      if (stopped) return
      stopped = true
      processor.onaudioprocess = null
      try {
        processor.disconnect()
        source.disconnect()
        sink.disconnect()
      } catch {
        // Egal.
      }
      for (const track of stream.getTracks()) track.stop()
      closeToneContext(ctx)
    },
  }
}
