import { MORSE_MAX_FILE, type MorseSpeed } from '../src/core/morse'
import { PRISMA_CHUNK_SIZE } from '../src/core/prisma'
import type { FrameCollector, ScheduledFrame } from '../src/core/protocol'
import { soundRate, type SoundSpeed } from '../src/core/sound'
import { TURBO_CHUNK_SIZE } from '../src/core/turbo'
import type { TurboGuide } from './guide'
import type { MorseBoxSize } from './morse'
import type { CameraScanner } from './scanner'
import type { ReceivedFile } from './webrtc'

export type Role = 'send' | 'receive'
export type Mode = 'light' | 'turbo' | 'prisma' | 'ton' | 'morse' | 'funk'
export type View =
  | 'home'
  | 'send-ready'
  | 'send-stage'
  | 'receive-scan'
  | 'receive-done'
  | 'funk-send-offer'
  | 'funk-send-scan'
  | 'funk-send-transfer'
  | 'funk-send-done'
  | 'funk-receive-scan'
  | 'funk-receive-answer'
  | 'funk-receive-transfer'
  | 'funk-receive-done'
  | 'funk-pc-link'
  | 'ton-send'
  | 'ton-receive'
  | 'morse-send'
  | 'morse-receive'
  | 'pc'

export interface FunkState {
  pc: RTCPeerConnection | null
  dc: RTCDataChannel | null
  collector: FrameCollector | null
  offerFrames: Uint8Array[] | null
  answerFrames: Uint8Array[] | null
  preparing: boolean
  transferStarted: boolean
  error: string | null
  receivePromise: Promise<ReceivedFile> | null
}

export interface AppState {
  role: Role
  mode: Mode
  toneSpeed: SoundSpeed
  morseSpeed: MorseSpeed
  morseRepeat: boolean
  morseSize: MorseBoxSize
  morseText: string
  morseKind: 'text' | 'file'
  view: View
  file: File | null
  received: ReceivedFile | null
  receivedText: string | null
  error: string | null
  notice: string | null
  frames: ScheduledFrame[] | null
  frameTotal: number
  fps: number
  paused: boolean
  collector: FrameCollector | null
  receivedFrames: number
  totalFrames: number
  funk: FunkState
  pcUrl: string | null
  transferProgress: number
  transferTotal: number
  transferStatus: string
  stopStage: (() => void) | null
  stopSignal: (() => void) | null
  stopVideo: (() => void) | null
  scanner: CameraScanner | null
  guide: TurboGuide | null
  wakeLock: WakeLockSentinel | null
}

export const LIGHT_CHUNK = 500
export const LIGHT_MAX = 6 * 1024 * 1024
export const TURBO_MAX = 16 * 1024 * 1024
export const PRISMA_MAX = 24 * 1024 * 1024
export const SOUND_MAX = 4 * 1024 * 1024
export const LIGHT_FPS = [4, 8, 12]
export const TURBO_FPS = [8, 12, 16]
export const PRISMA_FPS = [10, 15, 20]
export const SIGNAL_FPS = 8

export function emptyFunk(): FunkState {
  return {
    pc: null,
    dc: null,
    collector: null,
    offerFrames: null,
    answerFrames: null,
    preparing: false,
    transferStarted: false,
    error: null,
    receivePromise: null,
  }
}

export const state: AppState = {
  role: 'send',
  mode: 'light',
  toneSpeed: 'fast',
  morseSpeed: 'normal',
  morseRepeat: true,
  morseSize: 'large',
  morseText: '',
  morseKind: 'text',
  view: 'home',
  file: null,
  received: null,
  receivedText: null,
  error: null,
  notice: null,
  frames: null,
  frameTotal: 0,
  fps: 8,
  paused: false,
  collector: null,
  receivedFrames: 0,
  totalFrames: 0,
  funk: emptyFunk(),
  pcUrl: null,
  transferProgress: 0,
  transferTotal: 0,
  transferStatus: '',
  stopStage: null,
  stopSignal: null,
  stopVideo: null,
  scanner: null,
  guide: null,
  wakeLock: null,
}

export const app = document.getElementById('app') as HTMLDivElement

export function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function $(id: string): HTMLElement | null {
  return document.getElementById(id)
}

export function modeLabel(mode: Mode = state.mode): string {
  if (mode === 'light') return 'Licht'
  if (mode === 'turbo') return 'Turbo'
  if (mode === 'prisma') return 'Prisma'
  if (mode === 'ton') return 'Ton'
  if (mode === 'morse') return 'Morse'
  return 'Funkbrücke'
}

export function modeLimit(mode: Mode): number {
  if (mode === 'turbo') return TURBO_MAX
  if (mode === 'prisma') return PRISMA_MAX
  if (mode === 'ton') return SOUND_MAX
  if (mode === 'morse') return MORSE_MAX_FILE
  return LIGHT_MAX
}

export function modeRate(mode: Mode, toneSpeed: SoundSpeed = 'fast'): number {
  if (mode === 'turbo') return TURBO_CHUNK_SIZE * 12
  if (mode === 'prisma') return PRISMA_CHUNK_SIZE * 15
  if (mode === 'ton') return soundRate(toneSpeed)
  if (mode === 'morse') return 0
  return LIGHT_CHUNK * 8
}
