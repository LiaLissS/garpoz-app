// Service worker básico de GarPoz: permite instalar la app en el teléfono y abrirla sin conexión.
const CACHE = 'garpoz-v5'
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './favicon.svg',
  './garpoz-logo.png',
  './icon-192.png',
  './icon-512.png',
  './fonts/fonts.css',
  './fonts/alata-latin.woff2',
  './fonts/instrument-sans-latin.woff2',
  './fonts/source-code-pro-400-latin.woff2',
  './fonts/source-code-pro-500-latin.woff2',
  './fonts/material-symbols-outlined.woff2',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  // El instalador ejecutable siempre se descarga desde la red para no quedar atrapado en caché.
  if (url.pathname.toLowerCase().endsWith('.exe')) return

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put('./index.html', copy)).catch(() => {})
          return response
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./'))),
    )
    return
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached
      return fetch(request).then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {})
        }
        return response
      })
    }),
  )
})
