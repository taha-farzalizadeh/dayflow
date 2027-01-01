/**
 * Dayflow service worker (vanilla, no build step — CSP-friendly: the page's
 * worker-src 'self' policy covers this same-origin script).
 *
 * OFFLINE STRATEGY & LIMITS (also documented in docs/INTEGRATION_REVIEW.md):
 * - App shell: precached at install → the PWA opens with NO internet.
 * - Navigations: installed shell first; updates install as a complete build.
 * - Static assets: cache-first with background revalidation (fresh content
 *   arrives on the NEXT visit; instant loads always).
 * - Cache invalidation: every deploy bumps CACHE_VERSION (old caches are
 *   purged in the activate hook).
 * - Data lives in IndexedDB, which the SW never touches — backups remain the
 *   portability story. NO push handler exists: with no push server configured
 *   (and by privacy design) reminders fire ONLY while the app is open — see
 *   MEDICATION_MODULE.md for the full notification-limitation contract.
 */

const CACHE_VERSION = 'dayflow-v20-3205d5a479721bf4';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './fonts/inter.woff2',
  './fonts/vazirmatn.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(async () => {
        // Include Vite's hashed entry and stylesheet on the first offline launch.
        const cache = await caches.open(CACHE_VERSION);
        const html = await (await cache.match('./index.html')).text();
        await cache.addAll([...html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)].map(match => match[1]));
        return self.skipWaiting();
      }),
  );
});

self.addEventListener('activate', (event) => {
  // Cache invalidation: drop every cache that isn't the current version.
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('dayflow-') && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return; // API-ish traffic passes straight through

  const url = new URL(request.url);
  if (!url.href.startsWith(self.registration.scope)) return; // never touch cross-origin

  if (request.mode === 'navigate') {
    // Serve the installed shell even if the LAN server is unreachable.
    event.respondWith(
      caches.open(CACHE_VERSION)
        .then(cache => cache.match('./index.html', { ignoreVary: true }))
        .then(cached => cached ?? fetch(request)),
    );
    return;
  }

  // Cache-first + revalidate for static assets.
  event.respondWith(
    caches.match(request, { ignoreVary: url.href.startsWith(self.registration.scope + 'assets/') || url.href.startsWith(self.registration.scope + 'fonts/') }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached ?? network;
    }),
  );
});