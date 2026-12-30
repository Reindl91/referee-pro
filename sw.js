const BUILD = '0.18.0-rc.10';
const SHELL_CACHE = `refpro-shell-${BUILD}-17`;
const SHELL_PATHS = [
  './', './admin/', './manifest.json',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png',
  './assets/refpro17.css', './assets/release18.css', './assets/vendor/supabase.js',
  './assets/vendor/fflate.js', './assets/vendor/pdf-lib.js', './assets/config17.js',
  './assets/data17.js', './assets/fees17-data.js', './assets/fees17.js',
  './assets/assignments17.js', './assets/auth17.js', './assets/sync17.js',
  './assets/app17.js', './assets/reports17.js', './assets/address17.js',
  './assets/arenas17.js', './assets/clubs17-data.js', './assets/catalog17-data.js',
  './assets/library17.js', './assets/time19.js', './assets/coaching-files19.js', './assets/logo-data17.js', './assets/deb-logo-sources17.js', './assets/clubs17.js',
  './assets/navigation17.js', './assets/schedule-data17.js', './assets/schedule17.js',
  './assets/official17.js', './assets/history-match17.js', './assets/history-review17.js', './assets/game-link17.js', './assets/import-core17.js', './assets/import-workbook17.js',
  './assets/import17.js', './assets/trips17.js', './assets/easyref17.js',
  './assets/venue-stats17.js', './assets/home181.js', './assets/crew181.js', './assets/statistics18.js', './assets/features17.js',
  './assets/logos17.js', './assets/dialog17.js', './assets/setup17.js',
  './assets/beta17.js', './assets/profile18.js', './assets/start17.js',
  './assets/admin17.css', './assets/schedule-import17.js', './assets/beta-admin17.js',
  './assets/admin17.js', './assets/avatars/head.png', './assets/avatars/helmet.png',
  './assets/avatars/line.png', './assets/avatars/puck.png', './assets/avatars/referee.png',
  './assets/avatars/rink.png', './assets/avatars/skates.png', './assets/avatars/whistle.png',
];
const relative = path => new URL(path,self.registration.scope);
const shell = new Set(SHELL_PATHS.map(path => relative(path).pathname));

async function populate() {
  const cache = await caches.open(SHELL_CACHE);
  const files = SHELL_PATHS.slice();
  async function fetchNext() {
    while (files.length) {
      const url = relative(files.shift());
      try {
        const response = await fetch(url,{cache:'reload',redirect:'error',credentials:'omit'});
        if (response.ok && !response.redirected) await cache.put(url,response);
      } catch {
        // Online navigation remains available if one static file cannot be precached.
      }
    }
  }
  await Promise.all(Array.from({length:5},fetchNext));
}

self.addEventListener('install', event => event.waitUntil(populate().then(() => {
  if (!self.registration.active) return self.skipWaiting();
})));
self.addEventListener('activate', event => event.waitUntil((async () => {
  await self.clients.claim();
  await Promise.all((await caches.keys()).filter(key => key.startsWith('refpro-shell-') && key !== SHELL_CACHE)
    .map(key => caches.delete(key)));
})()));

self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !shell.has(url.pathname)) return;
  if (request.mode === 'navigate' && (url.search || !url.pathname.endsWith('/'))) return;
  event.respondWith(fetch(request).catch(async error => {
    const cache = await caches.open(SHELL_CACHE);
    const cached = await cache.match(url.origin + url.pathname);
    if (cached && !cached.redirected) return cached;
    throw error;
  }));
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
  if (event.data === 'REFPRO_BUILD') event.ports[0]?.postMessage(BUILD);
});
