const CACHE = 'lichtbruecke-v13'
const SCOPE = self.registration.scope
const INDEX = new URL('./index.html', SCOPE).href
const ASSETS = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './morse.css',
  './touch.css',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './fonts/bricolage-grotesque.woff2',
  './fonts/instrument-sans.woff2',
  './fonts/ibm-plex-mono-400.woff2',
  './fonts/ibm-plex-mono-500.woff2',
].map((path) => new URL(path, SCOPE).href)

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // Das PC-Programm wird nicht im Offline-Cache gespeichert. Es ist zu groß dafür.
  if (url.pathname.includes('/download/')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      caches
        .match(INDEX)
        .then((cached) => cached || fetch(request))
        .catch(() => caches.match(INDEX)),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached
      return fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone()
            caches.open(CACHE).then((cache) => cache.put(request, copy))
          }
          return response
        })
        .catch(() => caches.match(INDEX))
    }),
  )
})
