// Service worker for the Solitaire PWA.
// Precaches the app shell on install, then serves cache-first with a network
// fallback and runtime caching so the game works fully offline.
const CACHE = 'solitaire-pwa-v1';
const ASSETS = [
  './index.html',
  './css/style.css',
  './js/game.js',
  './js/ui.js',
  './js/main.js',
  './manifest.webmanifest',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return; // let cross-origin requests pass through
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;
      return fetch(event.request).then(response => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE).then(cache => cache.put(event.request, clone));
        }
        return response;
      }).catch(() => {
        // offline: serve the app shell for navigations, otherwise fail loudly
        if (event.request.mode === 'navigate') return caches.match('./index.html');
        throw new Error('offline and not cached: ' + event.request.url);
      });
    })
  );
});
