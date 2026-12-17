#!/usr/bin/env bun
import { existsSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { runFunkServer } from './cli/server'
import { runTerminalSend } from './cli/terminal'

const VERSION = '1.0.0'
const MAX_TERMINAL_BYTES = 4 * 1024 * 1024

const HELP = `Lichtbrücke ${VERSION} — Offline-Datentransfer über Licht und lokales WLAN

Verwendung:
  lichtbruecke send <datei> [--ascii|--blocks] [--fps 8] [--once]
  lichtbruecke send --text "Nachricht" [--ascii|--blocks] [--fps 8] [--once]
  lichtbruecke funk <datei> [--port 8787] [--out received] [--host IP] [--no-qr]
  lichtbruecke --help
  lichtbruecke --version

Befehle:
  send    Zeigt die Datei als Folge von QR-Codes im Terminal.
          Das Handy scannt sie in der Lichtbrücke-App (Licht → Empfangen).
          --ascii   reines ASCII-Raster (## und Leerzeichen), braucht ein hohes Terminal
          --blocks  farbige Halbblöcke, dichter und für kleinere Terminals
          --fps N   Bilder pro Sekunde (1–20, Standard 8)
          --once    nur den ersten Rahmen ausgeben und beenden
          --text    kurze Nachricht statt einer Datei senden

  funk    Startet die lokale Funkbrücke. Das Handy öffnet die angezeigte
          Adresse oder scannt den QR-Code. Große Dateien laufen über WLAN.
          --port N  Port (Standard 8787)
          --out DIR Ordner für Dateien vom Handy (Standard received)
          --host IP lokale Adresse, die im QR-Code erscheint
          --no-qr   keinen QR-Code im Terminal zeigen

Beispiele:
  lichtbruecke send foto.jpg
  lichtbruecke send foto.jpg --ascii --fps 6
  lichtbruecke send --text "Hallo vom PC"
  lichtbruecke funk video.mp4
`

function fail(message: string): never {
  console.error(`Fehler: ${message}`)
  console.error('Mit --help siehst du alle Befehle.')
  process.exit(1)
}

function parseNumber(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) fail(`${name} muss eine Zahl sein.`)
  return parsed
}

try {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: {
      ascii: { type: 'boolean' },
      blocks: { type: 'boolean' },
      fps: { type: 'string' },
      once: { type: 'boolean' },
      text: { type: 'string' },
      port: { type: 'string' },
      out: { type: 'string' },
      host: { type: 'string' },
      'no-qr': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
    strict: true,
    allowPositionals: true,
  })

  if (values.version) {
    console.log(`lichtbruecke ${VERSION}`)
    process.exit(0)
  }

  const command = positionals[0]
  if (values.help || !command) {
    console.log(HELP)
    process.exit(0)
  }

  if (values.ascii && values.blocks) fail('Bitte nur --ascii oder --blocks wählen.')

  if (command === 'send') {
    const fileArg = positionals[1]
    if (values.text !== undefined && fileArg) fail('Bitte entweder eine Datei oder --text angeben.')
    if (values.text === undefined && !fileArg) fail('Bitte eine Datei oder --text angeben.')

    let data: Uint8Array
    let name: string
    let mime: string
    if (values.text !== undefined) {
      data = new TextEncoder().encode(values.text)
      name = 'nachricht.txt'
      mime = 'text/plain;charset=utf-8'
    } else {
      const filePath = resolve(fileArg!)
      if (!existsSync(filePath)) fail(`Datei nicht gefunden: ${fileArg}`)
      const file = Bun.file(filePath)
      if (file.size > MAX_TERMINAL_BYTES) {
        fail(
          `Diese Datei ist mit ${(file.size / 1024 / 1024).toFixed(1)} MB zu groß für den Licht-Modus im Terminal (maximal 4 MB). Nutze stattdessen: lichtbruecke funk <datei>`,
        )
      }
      data = new Uint8Array(await file.arrayBuffer())
      name = basename(filePath)
      mime = file.type || 'application/octet-stream'
    }

    const fps = parseNumber(values.fps, 8, '--fps')
    if (fps < 1 || fps > 20) fail('--fps muss zwischen 1 und 20 liegen.')
    const style = values.ascii ? 'ascii' : values.blocks ? 'blocks' : 'auto'
    await runTerminalSend({ data, name, mime, style, fps, once: Boolean(values.once) })
    process.exit(0)
  }

  if (command === 'funk') {
    const fileArg = positionals[1]
    if (!fileArg) fail('Bitte eine Datei angeben: lichtbruecke funk <datei>')
    if (values.text !== undefined) fail('--text funktioniert nur mit send.')
    const filePath = resolve(fileArg)
    if (!existsSync(filePath)) fail(`Datei nicht gefunden: ${fileArg}`)
    const port = parseNumber(values.port, 8787, '--port')
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail('--port muss zwischen 1 und 65535 liegen.')
    runFunkServer({
      filePath,
      port,
      outDir: values.out,
      host: values.host,
      noQr: Boolean(values['no-qr']),
    })
  } else {
    fail(`Unbekannter Befehl: ${command}`)
  }
} catch (error) {
  if (error instanceof Error && error.message.includes('Unknown option')) {
    console.error(`Fehler: ${error.message}`)
    console.error('Mit --help siehst du alle Befehle.')
    process.exit(1)
  }
  console.error(`Fehler: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
