import { existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve } from 'node:path'

const root = resolve(join(import.meta.dir, '..', 'docs'))
const port = Number(process.env.PORT || 3000)

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

const server = Bun.serve({
  port,
  hostname: '0.0.0.0',
  fetch(request) {
    const url = new URL(request.url)
    let pathname = decodeURIComponent(url.pathname)
    if (pathname === '/') pathname = '/index.html'
    const filePath = normalize(join(root, pathname))
    if (!filePath.startsWith(root)) return new Response('Nicht gefunden', { status: 404 })
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      return new Response('Nicht gefunden', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
    }
    const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream'
    return new Response(Bun.file(filePath), {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Service-Worker-Allowed': '/',
      },
    })
  },
})

console.log(`Lichtbrücke Web-App läuft auf http://0.0.0.0:${server.port}`)
