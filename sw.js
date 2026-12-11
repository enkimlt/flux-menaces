// Hors connexion (tunnel, RER) : la page, sa logique et la banque de positions restent ouvrables.
// Réseau d'abord, pour qu'une mise à jour arrive dès la prochaine ouverture ; copie gardée sinon.
// Seuls les fichiers de la page passent par ici : les appels à GitHub ne sont jamais gardés.
const CACHE = 'flux-menaces-1';
const FILES = ['./', 'index.html', 'core.js', 'pieces.css', 'items.json', 'manifest.webmanifest', 'icon.svg'];
const WAIT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const kept = await cache.match(request, { ignoreSearch: true });
    const fresh = fetch(request).then((response) => {
      if (response.ok) cache.put(request, response.clone()).catch(() => {});
      return response;
    });
    if (!kept) return fresh;
    fresh.catch(() => {});                                   // la copie répond si le réseau échoue ou traîne
    const late = new Promise((resolve) => setTimeout(() => resolve(kept), WAIT_MS));
    return Promise.race([fresh.catch(() => kept), late]);
  })());
});
