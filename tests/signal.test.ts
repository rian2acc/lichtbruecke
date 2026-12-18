import { expect, test } from 'bun:test'
import { decodeFrame, FrameCollector } from '../src/core/protocol'
import { chooseDataChunkSize, compressSignal, createSignalFrames, decompressSignal } from '../web/webrtc'

test('Verbindungssignal wird komprimiert, zerlegt und wieder zusammengesetzt', async () => {
  const payload = {
    type: 'offer' as const,
    sdp: 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n' + 'a=candidate:1 1 udp 1 192.168.1.5 5000 typ host\r\n'.repeat(40),
  }
  const compressed = await compressSignal(payload)
  expect(compressed.length).toBeGreaterThan(1)
  expect(compressed.length).toBeLessThan(new TextEncoder().encode(JSON.stringify(payload)).length)

  const signal = createSignalFrames(payload, compressed)
  expect(signal.meta.kind).toBe('signal')
  expect(signal.meta.signalType).toBe('offer')
  expect(signal.frames.length).toBeGreaterThanOrEqual(1)

  const collector = new FrameCollector()
  let complete: ReturnType<FrameCollector['addFrame']> | null = null
  for (const raw of signal.frames) {
    const frame = decodeFrame(raw)
    expect(frame).not.toBeNull()
    const result = collector.addFrame(frame!)
    if (result.status === 'complete') complete = result
  }
  expect(complete).not.toBeNull()
  expect(complete!.meta?.kind).toBe('signal')
  expect(complete!.meta?.signalType).toBe('offer')
  expect(await decompressSignal(complete!.data!)).toEqual(payload)
})

test('Die Sendegröße für den Datenkanal nutzt das Browser-Limit', () => {
  const pc = (max: number | null) => ({ sctp: max === null ? null : { maxMessageSize: max } }) as unknown as RTCPeerConnection
  expect(chooseDataChunkSize(null)).toBe(64 * 1024)
  expect(chooseDataChunkSize(pc(null))).toBe(64 * 1024)
  expect(chooseDataChunkSize(pc(64 * 1024))).toBe(64 * 1024)
  expect(chooseDataChunkSize(pc(256 * 1024))).toBe(256 * 1024)
  expect(chooseDataChunkSize(pc(1024 * 1024 * 1024))).toBe(256 * 1024)
  expect(chooseDataChunkSize(pc(4096))).toBe(4096)
  expect(chooseDataChunkSize(pc(0))).toBe(64 * 1024)
})

test('Antwortcode funktioniert genauso', async () => {
  const payload = { type: 'answer' as const, sdp: 'v=0\r\n' + 'a=rtpmap:1 x\r\n'.repeat(20) }
  const compressed = await compressSignal(payload)
  const signal = createSignalFrames(payload, compressed)
  const collector = new FrameCollector()
  let data: Uint8Array | null = null
  for (const raw of signal.frames) {
    const result = collector.addFrame(decodeFrame(raw)!)
    if (result.status === 'complete') data = result.data!
  }
  expect(data).not.toBeNull()
  expect(signal.meta.signalType).toBe('answer')
  expect(await decompressSignal(data!)).toEqual(payload)
})
