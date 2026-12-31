// Haelt nur die App-Oberflaeche und die letzte Dateiliste vor. Audiodateien laufen am Service Worker vorbei,
// weil Safari sie in Teilstuecken (Range) anfordert, die der Cache nicht beantworten kann.
const VERSION = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = `rsb-${VERSION}`;
const SHELL = [
  './',
  `assets/app.css?v=${VERSION}`,
  `assets/app.js?v=${VERSION}`,
  'assets/engine.js',
  'manifest.webmanifest',
  `assets/icons/icon.svg?v=${VERSION}`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('rsb-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || (url.pathname.includes('/api/') && !url.pathname.endsWith('/library.php'))) return;
  // Erst Netz, dann Cache: neue Dateien und Versionen erscheinen sofort.
  event.respondWith(fetch(event.request).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)));
    }
    return response;
  }).catch(async () => (await caches.match(event.request))
    || (event.request.mode === 'navigate' && await caches.match('./'))
    || Response.error()));
});
