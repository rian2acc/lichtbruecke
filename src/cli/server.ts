import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { formatBytes } from '../core/protocol'
import { makeQrMatrix } from '../core/qr'
import { renderQrBlocks } from './terminal'

export interface FunkServerOptions {
  filePath: string
  port?: number
  outDir?: string
  host?: string
  noQr?: boolean
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeFileName(input: string): string {
  const base = basename(input.replace(/\\/g, '/'))
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
  const cleaned = base.replace(/[<>:"/\\|?*]/g, '_')
  if (!cleaned || cleaned === '.' || cleaned === '..') return 'datei'
  return cleaned.slice(0, 180)
}

function uniquePath(dir: string, name: string): string {
  let candidate = join(dir, name)
  if (!existsSync(candidate)) return candidate
  const ext = extname(name)
  const stem = name.slice(0, name.length - ext.length)
  let index = 1
  while (existsSync(candidate)) {
    candidate = join(dir, `${stem}-${index}${ext}`)
    index++
  }
  return candidate
}

function lanAddresses(): string[] {
  const found: string[] = []
  for (const list of Object.values(networkInterfaces())) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) found.push(info.address)
    }
  }
  const unique = [...new Set(found)]
  const score = (ip: string) => {
    if (ip.startsWith('192.168.')) return 0
    if (ip.startsWith('10.')) return 1
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2
    return 3
  }
  return unique.sort((a, b) => score(a) - score(b))
}

function localPage(fileName: string, fileSize: number, outLabel: string): string {
  const safeName = escapeHtml(fileName)
  const safeOut = escapeHtml(outLabel)
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#EDF2F4">
<title>Lichtbrücke · Funkbrücke</title>
<style>
  :root { --paper:#EDF2F4; --ink:#0B1B2B; --cobalt:#1F4BFF; --orange:#FF5A2A; --mint:#8CE0C3; --line:rgba(11,27,43,.16); --card:#F8FAFB; }
  * { box-sizing:border-box; }
  html,body { margin:0; min-height:100%; background:var(--paper); color:var(--ink); }
  body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; line-height:1.45; padding:22px 16px 48px; }
  .wrap { max-width:560px; margin:0 auto; }
  .top { display:flex; align-items:center; justify-content:space-between; gap:12px; padding-bottom:16px; border-bottom:2px solid var(--ink); }
  .brand { font-weight:800; letter-spacing:-.03em; font-size:20px; }
  .brand span { color:var(--cobalt); }
  .pill { font:600 11px/1 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing:.12em; text-transform:uppercase; border:1.5px solid var(--ink); border-radius:999px; padding:7px 10px; background:var(--mint); }
  h1 { font-size:clamp(32px,9vw,48px); line-height:.98; letter-spacing:-.055em; margin:30px 0 10px; font-weight:800; }
  .lead { color:rgba(11,27,43,.72); margin:0 0 24px; font-size:15px; max-width:44ch; }
  .card { background:var(--card); border:2px solid var(--ink); border-radius:18px; padding:20px; box-shadow:6px 6px 0 rgba(11,27,43,.12); margin-bottom:18px; }
  .eyebrow { font:600 11px/1.2 ui-monospace, SFMono-Regular, Menlo, monospace; letter-spacing:.12em; text-transform:uppercase; color:rgba(11,27,43,.6); margin:0 0 10px; }
  .file { font-size:20px; font-weight:750; letter-spacing:-.025em; overflow-wrap:anywhere; margin:0 0 4px; }
  .meta { color:rgba(11,27,43,.62); font-size:13px; margin:0 0 18px; }
  .btn { appearance:none; display:inline-flex; align-items:center; justify-content:center; gap:8px; width:100%; min-height:52px; border:2px solid var(--ink); border-radius:12px; padding:12px 16px; font:700 15px/1.1 inherit; cursor:pointer; text-decoration:none; transition:transform .12s ease, box-shadow .12s ease; }
  .btn:active { transform:translateY(2px); }
  .btn.primary { background:var(--cobalt); color:#fff; box-shadow:4px 4px 0 var(--ink); }
  .btn.primary:hover { box-shadow:2px 2px 0 var(--ink); transform:translate(2px,2px); }
  .btn.ghost { background:transparent; color:var(--ink); margin-top:10px; }
  .btn.ghost:hover { background:rgba(11,27,43,.06); }
  .btn[disabled] { opacity:.45; cursor:not-allowed; box-shadow:none; transform:none; }
  input[type=file] { width:100%; font:inherit; font-size:14px; padding:12px; border:1.5px dashed rgba(11,27,43,.4); border-radius:12px; background:#fff; margin-bottom:12px; }
  .bar { height:10px; border:1.5px solid var(--ink); border-radius:999px; background:#fff; overflow:hidden; margin:14px 0 8px; }
  .bar > i { display:block; height:100%; width:0%; background:var(--orange); transition:width .15s linear; }
  .status { font-size:13px; color:rgba(11,27,43,.72); min-height:20px; margin:0; overflow-wrap:anywhere; }
  .status.ok { color:#0a6b4a; font-weight:650; }
  .status.err { color:#b42318; font-weight:650; }
  .note { font-size:12px; color:rgba(11,27,43,.58); margin:16px 0 0; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:.92em; background:rgba(11,27,43,.07); padding:2px 5px; border-radius:5px; }
  @media (min-width:640px) { body { padding-top:36px; } .card { padding:24px; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div class="brand">Licht<span>brücke</span></div>
    <div class="pill">Funkbrücke · lokal</div>
  </div>
  <h1>Datei direkt<br>zum PC.</h1>
  <p class="lead">Diese Seite kommt von deinem PC. Die Daten laufen nur über dein lokales WLAN. Kein Internet, kein Konto, kein Server dazwischen.</p>

  <section class="card">
    <p class="eyebrow">Vom PC aufs Handy</p>
    <p class="file">${safeName}</p>
    <p class="meta">${escapeHtml(formatBytes(fileSize))} · bereit zum Herunterladen</p>
    <a class="btn primary" href="./file" download>Datei herunterladen</a>
  </section>

  <section class="card">
    <p class="eyebrow">Vom Handy auf den PC</p>
    <input id="file" type="file" aria-label="Datei auswählen">
    <button id="send" class="btn primary" type="button">Datei an den PC senden</button>
    <div class="bar" aria-hidden="true"><i id="bar"></i></div>
    <p id="status" class="status">Wähle eine Datei. Sie landet auf dem PC im Ordner <code>${safeOut}</code>.</p>
    <p class="note">Große Dateien werden in Stücken übertragen. Lass diesen Tab offen, bis der Balken voll ist.</p>
  </section>
</div>
<script>
  const input = document.getElementById('file');
  const send = document.getElementById('send');
  const bar = document.getElementById('bar');
  const status = document.getElementById('status');
  send.addEventListener('click', () => {
    const file = input.files && input.files[0];
    if (!file) { status.className = 'status err'; status.textContent = 'Wähle zuerst eine Datei aus.'; return; }
    send.disabled = true;
    bar.style.width = '0%';
    status.className = 'status';
    status.textContent = 'Verbinde mit dem PC …';
    const xhr = new XMLHttpRequest();
    xhr.open('POST', './upload?name=' + encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const percent = Math.round((event.loaded / event.total) * 100);
      bar.style.width = percent + '%';
      status.textContent = 'Sende ' + percent + '% …';
    };
    xhr.onload = () => {
      send.disabled = false;
      try {
        const result = JSON.parse(xhr.responseText);
        if (xhr.status >= 200 && xhr.status < 300 && result.ok) {
          bar.style.width = '100%';
          status.className = 'status ok';
          status.textContent = 'Gespeichert als ' + result.name + ' (' + result.size + ' Bytes).';
        } else {
          throw new Error(result.error || 'Der PC hat die Datei nicht angenommen.');
        }
      } catch (error) {
        status.className = 'status err';
        status.textContent = error instanceof Error ? error.message : 'Übertragung fehlgeschlagen.';
      }
    };
    xhr.onerror = () => {
      send.disabled = false;
      status.className = 'status err';
      status.textContent = 'Verbindung zum PC verloren. Bist du noch im gleichen WLAN?';
    };
    xhr.send(file);
  });
</script>
</body>
</html>`
}

export function runFunkServer(options: FunkServerOptions): ReturnType<typeof Bun.serve> {
  const filePath = resolve(options.filePath)
  if (!existsSync(filePath)) throw new Error(`Datei nicht gefunden: ${options.filePath}`)
  const file = Bun.file(filePath)
  const fileName = basename(filePath)
  const fileSize = statSync(filePath).size
  const port = options.port ?? 8787
  const outDir = resolve(options.outDir ?? 'received')
  mkdirSync(outDir, { recursive: true })
  const token = randomBytes(4).toString('hex')
  const outLabel = basename(outDir)

  const addresses = options.host ? [options.host] : lanAddresses()
  const usable = addresses.length ? addresses : ['127.0.0.1']
  const urls = usable.map((ip) => `http://${ip}:${port}/t/${token}`)
  const primaryUrl = urls[0]

  const server = Bun.serve({
    port,
    hostname: '0.0.0.0',
    async fetch(request) {
      const url = new URL(request.url)
      const base = `/t/${token}`
      const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

      if (request.method === 'GET' && (url.pathname === base || url.pathname === `${base}/`)) {
        return new Response(localPage(fileName, fileSize, outLabel), {
          headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
        })
      }

      if (request.method === 'GET' && url.pathname === `${base}/file`) {
        return new Response(file, {
          headers: {
            ...headers,
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(fileSize),
            'Accept-Ranges': 'bytes',
            'Content-Disposition': `attachment; filename="${fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          },
        })
      }

      if (request.method === 'POST' && url.pathname === `${base}/upload`) {
        const requested = safeFileName(url.searchParams.get('name') || 'datei')
        const destination = uniquePath(outDir, requested)
        let writer: { write(chunk: Uint8Array): unknown; end(): unknown } | null = null
        try {
          writer = Bun.file(destination).writer()
          const body = request.body
          if (body) {
            const reader = body.getReader()
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              if (value) await writer.write(value)
            }
          }
          await writer.end()
          writer = null
          const size = statSync(destination).size
          console.log(`\nEmpfangen: ${basename(destination)} (${formatBytes(size)}) → ${destination}`)
          return Response.json({ ok: true, name: basename(destination), size }, { headers })
        } catch (error) {
          // Keine halbe Datei liegen lassen, wenn die Verbindung abbricht.
          if (writer) {
            try {
              await writer.end()
            } catch {
              // Der Schreibvorgang ist schon beendet.
            }
          }
          rmSync(destination, { force: true })
          return Response.json(
            { ok: false, error: error instanceof Error ? error.message : 'Speichern fehlgeschlagen' },
            { status: 500, headers },
          )
        }
      }

      return new Response('Nicht gefunden. Der Einmal-Schlüssel ist ungültig.', {
        status: 404,
        headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' },
      })
    },
  })

  console.log('\nLichtbrücke · Funkbrücke')
  console.log('────────────────────────────────────────')
  console.log(`Datei:   ${fileName} (${formatBytes(fileSize)})`)
  console.log(`Empfang: ${outDir}`)
  console.log('Netz:    lokales WLAN oder Hotspot, kein Internet nötig')
  if (!addresses.length) {
    console.log('Hinweis: Keine lokale Netzwerkadresse gefunden. Verbinde den PC mit dem WLAN.')
  }
  console.log('\nAdresse für das Handy:')
  for (const item of urls) console.log(`  ${item}`)
  if (!options.noQr) {
    console.log('\nQR-Code für die Handy-App scannen (Funkbrücke → Empfangen):\n')
    const matrix = makeQrMatrix(primaryUrl, 'M')
    console.log(renderQrBlocks(matrix, 4).join('\n'))
  }
  console.log('\nMit Strg+C beenden.\n')

  process.on('SIGINT', () => {
    server.stop(true)
    process.exit(0)
  })

  return server
}
