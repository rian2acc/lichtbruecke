import { existsSync, statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { formatBytes } from '../core/protocol'
import { HELP } from './help'
import { runFunkServer } from './server'
import { runTerminalSend } from './terminal'

const MAX_LIGHT_BYTES = 4 * 1024 * 1024

/** Entfernt Anführungszeichen und Vorsätze, die beim Ziehen von Dateien ins Terminal entstehen. */
export function cleanInputPath(input: string): string {
  let value = input.trim()
  if (value.length >= 2) {
    const first = value[0]
    const last = value[value.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) value = value.slice(1, -1)
  }
  if (value.startsWith('& ')) value = value.slice(2)
  return value.trim()
}

export function existingFile(input: string): string | null {
  const cleaned = cleanInputPath(input)
  if (!cleaned) return null
  const full = resolve(cleaned)
  try {
    if (existsSync(full) && statSync(full).isFile()) return full
  } catch {
    // Ungültiger Pfad.
  }
  return null
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Liest Zeilen im normalen Terminalmodus. Das Terminal erledigt Echo und Rücktaste,
 * und Strg+C kommt als echtes Abbruchsignal an. Während QR-Code oder Funkbrücke laufen,
 * ist der Leser abgemeldet, damit Strg+C das laufende Programm beendet.
 */
class LineReader {
  private readonly queue: string[] = []
  private buffer = ''
  private waiting: ((value: string | null) => void) | null = null
  private listening = false
  private ended = false
  private aborted = false
  private readonly decoder = new TextDecoder()

  private readonly onData = (chunk: Uint8Array | string): void => {
    this.buffer += typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true })
    let newline = this.buffer.indexOf('\n')
    while (newline >= 0) {
      let line = this.buffer.slice(0, newline)
      this.buffer = this.buffer.slice(newline + 1)
      if (line.endsWith('\r')) line = line.slice(0, -1)
      this.push(line)
      newline = this.buffer.indexOf('\n')
    }
  }

  private readonly onEnd = (): void => {
    this.ended = true
    if (this.buffer.length) {
      const rest = this.buffer.replace(/\r$/, '')
      this.buffer = ''
      this.push(rest)
    }
    this.unlisten()
    if (this.waiting) {
      const resolve = this.waiting
      this.waiting = null
      resolve(null)
    }
  }

  private readonly onSigint = (): void => {
    this.aborted = true
    this.queue.length = 0
    const resolve = this.waiting
    this.waiting = null
    this.unlisten()
    resolve?.(null)
  }

  private push(line: string): void {
    if (this.waiting) {
      const resolve = this.waiting
      this.waiting = null
      resolve(line)
    } else {
      this.queue.push(line)
    }
  }

  private listen(): void {
    if (this.listening || this.ended || this.aborted) return
    this.listening = true
    process.stdin.on('data', this.onData)
    process.stdin.on('end', this.onEnd)
    process.on('SIGINT', this.onSigint)
    process.stdin.resume()
  }

  private unlisten(): void {
    if (!this.listening) return
    this.listening = false
    process.stdin.off('data', this.onData)
    process.stdin.off('end', this.onEnd)
    process.off('SIGINT', this.onSigint)
    process.stdin.pause()
  }

  /** Gibt die Tastatur frei, damit Strg+C während QR-Code oder Funkbrücke beim laufenden Programm ankommt. */
  suspend(): void {
    this.unlisten()
  }

  ask(promptText: string): Promise<string | null> {
    process.stdout.write(promptText)
    if (this.queue.length) return Promise.resolve(this.queue.shift() ?? '')
    if (this.aborted || this.ended) return Promise.resolve(null)
    this.listen()
    return new Promise((resolve) => {
      this.waiting = resolve
    })
  }

  close(): void {
    this.aborted = true
    this.unlisten()
  }
}

async function waitForEnter(reader: LineReader): Promise<void> {
  await reader.ask('\nEnter drücken für das Menü … ')
}

async function askForFile(reader: LineReader, label: string): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const answer = await reader.ask(label)
    if (answer === null) return null
    if (!answer.trim()) return null
    const full = existingFile(answer)
    if (full) return full
    console.log(`  Datei nicht gefunden: ${cleanInputPath(answer) || answer}`)
    console.log('  Ziehe die Datei in dieses Fenster oder gib den vollen Pfad ein. Leer lassen = zurück.')
  }
  return null
}

/** Menü für den Doppelklick auf lichtbruecke.exe. Ohne Argumente startet es automatisch. */
export async function runInteractiveMenu(): Promise<void> {
  if (process.platform === 'win32' && process.stdout.isTTY) {
    try {
      // Sorgt im klassischen Windows-Fenster für UTF-8 (Umlaute und Blockzeichen).
      Bun.spawnSync(['cmd', '/c', 'chcp 65001'], { stdout: 'ignore', stderr: 'ignore' })
    } catch {
      // Ohne UTF-8-Codepage läuft das Menü trotzdem.
    }
  }
  const reader = new LineReader()
  const clearScreen = () => {
    if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H')
  }
  let keepRunning = true
  try {
    while (keepRunning) {
      clearScreen()
      console.log('Lichtbrücke 1.0 · Offline-Datentransfer')
      console.log('────────────────────────────────────────')
      console.log('')
      console.log('  1  Datei als QR-Codes zeigen (Licht)')
      console.log('  2  Nachricht als QR-Code zeigen (Licht)')
      console.log('  3  Funkbrücke starten (große Datei über WLAN)')
      console.log('  4  Hilfe')
      console.log('  0  Beenden')
      console.log('')
      const rawChoice = await reader.ask('Nummer eingeben und Enter drücken: ')
      if (rawChoice === null) break
      const choice = rawChoice.trim()
      console.log('')
      if (choice === '') continue
      if (choice === '0') break

      if (choice === '4' || choice.toLowerCase() === 'h' || choice === '?') {
        console.log(HELP)
        await waitForEnter(reader)
        continue
      }

      if (choice === '1') {
        const filePath = await askForFile(reader, 'Dateipfad (oder Datei hierher ziehen): ')
        if (!filePath) continue
        const file = Bun.file(filePath)
        if (file.size > MAX_LIGHT_BYTES) {
          console.log(`Diese Datei ist mit ${formatBytes(file.size)} zu groß für Licht im Terminal (höchstens 4 MB).`)
          console.log('Nutze die Funkbrücke (Menüpunkt 3).')
          await waitForEnter(reader)
          continue
        }
        try {
          const data = new Uint8Array(await file.arrayBuffer())
          reader.suspend()
          await runTerminalSend({
            data,
            name: basename(filePath),
            mime: file.type || 'application/octet-stream',
            style: 'auto',
            fps: 8,
            once: false,
          })
        } catch (error) {
          console.log(`Fehler: ${errorText(error)}`)
          await waitForEnter(reader)
        }
        continue
      }

      if (choice === '2') {
        const message = await reader.ask('Nachricht: ')
        if (message === null) break
        if (!message.trim()) continue
        try {
          reader.suspend()
          await runTerminalSend({
            data: new TextEncoder().encode(message),
            name: 'nachricht.txt',
            mime: 'text/plain;charset=utf-8',
            style: 'auto',
            fps: 8,
            once: false,
          })
        } catch (error) {
          console.log(`Fehler: ${errorText(error)}`)
          await waitForEnter(reader)
        }
        continue
      }

      if (choice === '3') {
        const filePath = await askForFile(reader, 'Dateipfad der Datei für die Funkbrücke (oder Datei hierher ziehen): ')
        if (!filePath) continue
        try {
          reader.suspend()
          runFunkServer({ filePath })
          keepRunning = false
        } catch (error) {
          console.log(`Fehler: ${errorText(error)}`)
          await waitForEnter(reader)
        }
        continue
      }

      console.log(`Unbekannte Auswahl: ${choice}`)
      await waitForEnter(reader)
    }
  } finally {
    reader.close()
  }
}
