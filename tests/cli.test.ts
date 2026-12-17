import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname

async function run(...args: string[]) {
  const child = Bun.spawn([process.execPath, 'src/index.ts', ...args], {
    cwd: root,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code }
}

test('zeigt Hilfe und Version', async () => {
  const help = await run('--help')
  expect(help.code).toBe(0)
  expect(help.stdout).toContain('Lichtbrücke')
  expect(help.stdout).toContain('lichtbruecke send')
  expect(help.stdout).toContain('lichtbruecke funk')
  expect(help.stdout).toContain('--ascii')

  const version = await run('--version')
  expect(version.code).toBe(0)
  expect(version.stdout.trim()).toBe('lichtbruecke 1.0.0')
})

test('unbekannte Optionen und fehlende Dateien ergeben klare Fehler', async () => {
  const unknown = await run('--unknown')
  expect(unknown.code).toBe(1)
  expect(unknown.stderr).toContain('--help')

  const missing = await run('send', 'gibt-es-nicht.txt')
  expect(missing.code).toBe(1)
  expect(missing.stderr).toContain('nicht gefunden')

  const noFile = await run('funk')
  expect(noFile.code).toBe(1)
  expect(noFile.stderr).toContain('Bitte eine Datei')
})

test('send zeigt im Blockmodus einen QR-Rahmen', async () => {
  const result = await run('send', '--text', 'Hallo vom PC', '--once', '--blocks')
  expect(result.code).toBe(0)
  expect(result.stdout).toContain('Lichtbrücke')
  expect(result.stdout).toContain('nachricht.txt')
  expect(result.stdout).toContain('▀')
  expect(result.stderr).toBe('')
})

test('send im ASCII-Modus verlangt ein ausreichend großes Terminal', async () => {
  const result = await run('send', '--text', 'Hallo', '--once', '--ascii')
  expect(result.code).toBe(1)
  expect(result.stderr).toContain('zu klein für ASCII')
})

test('Funkbrücke liefert Seite und Datei und nimmt Uploads an', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lichtbruecke-test-'))
  const filePath = join(dir, 'hallo.txt')
  writeFileSync(filePath, 'Hallo vom PC')
  const outDir = join(dir, 'received')

  const probe = Bun.serve({ port: 0, fetch: () => new Response('ok') })
  const port = probe.port
  probe.stop(true)

  const child = Bun.spawn(
    [process.execPath, 'src/index.ts', 'funk', filePath, '--port', String(port), '--out', outDir, '--no-qr'],
    { cwd: root, stdout: 'pipe', stderr: 'pipe' },
  )
  const reader = child.stdout.getReader()
  const decoder = new TextDecoder()
  let output = ''
  let token = ''
  const deadline = Date.now() + 6000
  try {
    while (Date.now() < deadline) {
      const { value, done } = await reader.read()
      if (done) break
      output += decoder.decode(value, { stream: true })
      const match = output.match(/\/t\/([a-f0-9]+)/)
      if (match) {
        token = match[1]
        break
      }
    }
    expect(token).toMatch(/^[a-f0-9]+$/)
    const base = `http://127.0.0.1:${port}/t/${token}`

    const page = await fetch(base)
    expect(page.status).toBe(200)
    const html = await page.text()
    expect(html).toContain('hallo.txt')
    expect(html).toContain('Datei herunterladen')

    const download = await fetch(`${base}/file`)
    expect(download.status).toBe(200)
    expect(await download.text()).toBe('Hallo vom PC')

    const upload = await fetch(`${base}/upload?name=antwort.txt`, {
      method: 'POST',
      body: 'Antwort vom Handy',
    })
    expect(upload.status).toBe(200)
    const result = (await upload.json()) as { ok: boolean; name: string; size: number }
    expect(result.ok).toBe(true)
    expect(result.name).toBe('antwort.txt')
    expect(result.size).toBe(Buffer.byteLength('Antwort vom Handy'))
    expect(readFileSync(join(outDir, 'antwort.txt'), 'utf8')).toBe('Antwort vom Handy')

    const second = await fetch(`${base}/upload?name=antwort.txt`, { method: 'POST', body: 'Nochmal' })
    const secondResult = (await second.json()) as { name: string }
    expect(secondResult.name).toBe('antwort-1.txt')
    expect(existsSync(join(outDir, 'antwort-1.txt'))).toBe(true)

    const wrong = await fetch(`http://127.0.0.1:${port}/t/00000000`)
    expect(wrong.status).toBe(404)
  } finally {
    child.kill()
    await child.exited
    reader.cancel().catch(() => {})
    rmSync(dir, { recursive: true, force: true })
  }
})
