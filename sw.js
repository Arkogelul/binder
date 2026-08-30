/* Binder — service worker : l'app s'ouvre hors-ligne. */
const CACHE = 'binder-v3.1.4';           // <- garder aligne avec APP_VERSION dans app.js
const CV_CACHE = 'binder-opencv';        // gros modules de detection, gardes entre versions

self.addEventListener('message', e => {
  if (e.data === 'skipWaiting') self.skipWaiting();
  if (e.data === 'version') {
    const reply = { swCache: CACHE };
    if (e.ports && e.ports[0]) e.ports[0].postMessage(reply);
    else if (e.source) e.source.postMessage(reply);
  }
});
const SHELL = [
  './', './index.html', './app.js', './manifest.webmanifest',
  './data/cards.json', './assets/icon.svg',
  './assets/icon-192.png', './assets/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CV_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;            // ne touche pas a l'API GitHub

  if (u.pathname.includes('/assets/opencv/')) {        // OpenCV.js : cache dedie, jamais purge
    e.respondWith(caches.open(CV_CACHE).then(c =>
      c.match(e.request).then(hit => hit || fetch(e.request).then(r => {
        if (r.ok) c.put(e.request, r.clone());
        return r;
      }))));
    return;
  }
  if (u.pathname.endsWith('/data/cards.json')) {       // checklist : reseau d'abord
    e.respondWith(
      fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; })
        .catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));  // reste : cache d'abord
});
