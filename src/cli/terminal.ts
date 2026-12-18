import { makeQrMatrix, encodeFrameToQrText, type QrMatrix } from '../core/qr'
import {
  buildFrameSchedule,
  createTransferFrames,
  encodeFrame,
  encodeMetaBinary,
  formatBytes,
  MAX_FRAMES,
  TYPE_DATA,
  TYPE_META,
  type ScheduledFrame,
  type TransferMeta,
} from '../core/protocol'

export type TerminalStyle = 'ascii' | 'blocks'

const QUIET = 2
const TERMINAL_ECC = 'L'

export function renderQrBlocks(matrix: QrMatrix, quiet = QUIET): string[] {
  const total = matrix.size + quiet * 2
  const isDark = (row: number, col: number) => {
    const r = row - quiet
    const c = col - quiet
    return r >= 0 && c >= 0 && r < matrix.size && c < matrix.size && matrix.isDark(r, c)
  }
  const lines: string[] = []
  for (let row = 0; row < total; row += 2) {
    let line = ''
    for (let col = 0; col < total; col++) {
      const top = isDark(row, col)
      const bottom = row + 1 < total ? isDark(row + 1, col) : false
      line += `\x1b[38;5;${top ? 15 : 16}m\x1b[48;5;${bottom ? 15 : 16}m▀`
    }
    line += '\x1b[0m'
    lines.push(line)
  }
  return lines
}

export function renderQrAscii(matrix: QrMatrix, quiet = QUIET): string[] {
  const total = matrix.size + quiet * 2
  const isDark = (row: number, col: number) => {
    const r = row - quiet
    const c = col - quiet
    return r >= 0 && c >= 0 && r < matrix.size && c < matrix.size && matrix.isDark(r, c)
  }
  const lines: string[] = []
  for (let row = 0; row < total; row++) {
    let line = ''
    for (let col = 0; col < total; col++) line += isDark(row, col) ? '##' : '  '
    lines.push(line)
  }
  return lines
}

/** Wie viele QR-Module passen in das Terminal? Eine Zeile bleibt für den Status. */
export function terminalModuleCapacity(rows: number, cols: number, style: TerminalStyle): number {
  if (style === 'blocks') {
    return Math.min(cols - QUIET * 2, (rows - 1) * 2 - QUIET * 2)
  }
  return Math.min(Math.floor(cols / 2) - QUIET * 2, rows - 1 - QUIET * 2)
}

function qrFits(text: string, capacity: number): boolean {
  if (capacity < 21) return false
  try {
    return makeQrMatrix(text, TERMINAL_ECC).size <= capacity
  } catch {
    return false
  }
}

const CHUNK_CANDIDATES = [24, 32, 40, 50, 60, 80, 100, 130, 160, 200, 250, 300, 360, 420, 500, 600, 750, 900, 1100, 1300]

/** Sucht die größte Blockgröße, bei der Metadaten und Daten in das Terminal passen. */
export function chooseTerminalChunkSize(
  rows: number,
  cols: number,
  style: TerminalStyle,
  name: string,
  mime: string,
  size: number,
): number {
  const capacity = terminalModuleCapacity(rows, cols, style)
  if (capacity < 21) return 0
  let best = 0
  for (const candidate of CHUNK_CANDIDATES) {
    const total = Math.ceil(size / candidate)
    if (total > MAX_FRAMES) continue
    const meta: TransferMeta = {
      v: 1,
      kind: 'file',
      name,
      mime,
      size,
      crc32: 0,
      chunkSize: candidate,
      total,
    }
    const metaFrame = encodeFrame({ type: TYPE_META, transferId: 1, seq: 0, total: 0, payload: encodeMetaBinary(meta) })
    if (!qrFits(encodeFrameToQrText(metaFrame), capacity)) continue
    const dataFrame = encodeFrame({
      type: TYPE_DATA,
      transferId: 1,
      seq: 0,
      total: Math.max(1, total),
      payload: new Uint8Array(candidate),
    })
    if (!qrFits(encodeFrameToQrText(dataFrame), capacity)) continue
    best = candidate
  }
  return best
}

export interface TerminalSendOptions {
  data: Uint8Array
  name: string
  mime: string
  style: 'auto' | TerminalStyle
  fps: number
  once: boolean
}

function truncate(text: string, max: number): string {
  if (max <= 0) return ''
  return text.length <= max ? text : text.slice(0, Math.max(0, max - 1)) + '…'
}

export async function runTerminalSend(options: TerminalSendOptions): Promise<void> {
  const rows = process.stdout.rows || 24
  const cols = process.stdout.columns || 80
  const fps = Math.max(1, Math.min(20, Math.round(options.fps || 8)))

  let style: TerminalStyle
  let chunkSize: number
  let fallbackNote = ''
  if (options.style === 'auto') {
    chunkSize = chooseTerminalChunkSize(rows, cols, 'ascii', options.name, options.mime, options.data.length)
    if (chunkSize > 0) {
      style = 'ascii'
    } else {
      style = 'blocks'
      chunkSize = chooseTerminalChunkSize(rows, cols, 'blocks', options.name, options.mime, options.data.length)
      fallbackNote = ' · ASCII passt nicht, Blockmodus'
    }
  } else {
    style = options.style
    chunkSize = chooseTerminalChunkSize(rows, cols, style, options.name, options.mime, options.data.length)
  }

  if (!chunkSize) {
    const hint =
      style === 'ascii'
        ? 'Das Terminal ist zu klein für ASCII. Vergrößere das Fenster oder nutze --blocks.'
        : 'Das Terminal ist zu klein. Vergrößere das Fenster.'
    throw new Error(hint)
  }

  const transfer = createTransferFrames(options.data, {
    name: options.name,
    mime: options.mime,
    chunkSize,
  })
  // Der Startrahmen wird regelmäßig eingeschoben, damit ein später gestarteter
  // Empfänger nicht einen ganzen Durchlauf lang auf die Dateidaten warten muss.
  const schedule = buildFrameSchedule(transfer)
  const total = transfer.total

  const renderFrame = (frame: Uint8Array): string[] => {
    const matrix = makeQrMatrix(encodeFrameToQrText(frame), TERMINAL_ECC)
    return style === 'ascii' ? renderQrAscii(matrix, QUIET) : renderQrBlocks(matrix, QUIET)
  }

  const statusFor = (slot: ScheduledFrame) =>
    truncate(
      `Lichtbrücke · ${options.name} · ${formatBytes(options.data.length)} · ${
        slot.dataIndex === null ? 'Startrahmen' : `Rahmen ${slot.dataIndex + 1}/${total}`
      } · ${fps} fps · ${style === 'ascii' ? 'ASCII' : 'Blöcke'}${fallbackNote} · Strg+C beendet`,
      cols - 1,
    )

  if (options.once) {
    const lines = renderFrame(schedule[0].frame)
    const body = style === 'ascii' ? `\x1b[30;47m${lines.join('\n')}\x1b[0m` : lines.join('\n')
    process.stdout.write(`${statusFor(schedule[0])}\n${body}\n`)
    return
  }

  const out = process.stdout
  let cleaned = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    if (timer) clearTimeout(timer)
    out.write('\x1b[0m\x1b[?25h\x1b[?1049l')
  }
  const stop = () => {
    cleanup()
    process.exit(0)
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  process.on('exit', cleanup)

  out.write('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H')
  let index = 0
  let nextAt = performance.now()
  const tick = () => {
    if (cleaned) return
    const slot = schedule[index % schedule.length]
    const lines = renderFrame(slot.frame)
    const body = style === 'ascii' ? `\x1b[30;47m${lines.join('\n')}\x1b[0m` : lines.join('\n')
    out.write(`\x1b[0m\x1b[H${statusFor(slot)}\n${body}\x1b[J`)
    index++
    const now = performance.now()
    nextAt = Math.max(nextAt + 1000 / fps, now)
    timer = setTimeout(tick, Math.max(0, nextAt - now))
  }
  tick()
}
