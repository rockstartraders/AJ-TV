/* Graphite Sage Service Worker — app shell offline support, never caches streams/API */
const CACHE_NAME = 'graphite-sage-shell-v34';
const CORE_ASSETS = [
  './',
  './index.html',
  './home.html',
  './whats-on.html',
  './favorites.html',
  './settings.html',
  './manifest.webmanifest',
  './css/tokens.css',
  './css/base.css',
  './css/components.css',
  './js/theme.js',
  './js/store.js',
  './js/icons.js',
  './js/ui.js',
  './js/pull-to-refresh.js',
  './js/pwa-install.js',
  './js/m3u-source.js',
  './js/m3u-parser.js',
  './js/stream-relay.js',
  './js/demo-data.js',
  './js/epg.js',
  './js/player.js',
  './js/splash.js',
  './js/home.js',
  './js/whats-on.js',
  './js/favorites.js',
  './js/settings.js',
  './assets/apple-touch-icon.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(CORE_ASSETS.map((url) => cache.add(url)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;

  const url = new URL(req.url);
  // Only handle same-origin app shell requests. Never intercept streams or APIs.
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (/\.(mpd|m3u8|m4s|ts|mp4|mp3|aac|m4a|webm|key|lic)(\?|$)/i.test(url.pathname)) return;

  // Page navigations: network-first with offline fallback to cached page.
  if (req.mode === 'navigate' || req.destination === 'document') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req).then((cached) => cached || caches.match('./home.html'))
        )
    );
    return;
  }

  // Static CSS/JS: network-first so updates are immediate.
  if (url.pathname.endsWith('.css') || url.pathname.endsWith('.js') || url.pathname.endsWith('.webmanifest')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Logos & icons: cache-first with background fill.
  if (req.destination === 'image') {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(req, copy));
            }
            return res;
          })
      )
    );
  }
});
