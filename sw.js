const CACHE = 'referee-pro-v170-document-sync-club-stats';
const assets = [
  'index.html', 'manifest.json', 'icon.png', 'version.json', 'data/content.json', 'data/postcodes17.json',
  'admin/index.html', 'backup.html', 'assets/refpro17.css', 'assets/admin17.css',
  'assets/vendor/supabase.js', 'assets/vendor/fflate.js', 'assets/vendor/pdf-lib.js',
  'assets/vendor/pdf.min.mjs', 'assets/vendor/pdf.worker.min.mjs',
  'assets/config17.js', 'assets/data17.js', 'assets/fees17-data.js', 'assets/fees17.js', 'assets/assignments17.js', 'assets/auth17.js', 'assets/sync17.js',
  'assets/app17.js', 'assets/reports17.js', 'assets/address17.js', 'assets/arenas17.js', 'assets/venue-stats17.js', 'assets/clubs17-data.js', 'assets/catalog17-data.js', 'assets/logo-data17.js', 'assets/deb-logo-sources17.js', 'assets/clubs17.js', 'assets/logos17.js',
  'assets/import-core17.js', 'assets/import-workbook17.js', 'assets/import17.js', 'assets/import-worker17.js', 'assets/vendor/xlsx.js', 'assets/trips17.js', 'assets/navigation17.js', 'assets/schedule-data17.js', 'assets/schedule-import17.js', 'assets/schedule17.js', 'assets/official17.js', 'assets/easyref17.js', 'assets/features17.js', 'assets/dialog17.js', 'assets/setup17.js', 'assets/start17.js', 'assets/admin17.js'
];
const absolute = path => new URL(path, self.registration.scope).href;
const allowed = new Set(assets.map(absolute));

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await cache.addAll(assets.map(path => new Request(absolute(path), {cache: 'reload'})));
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    if (name.startsWith('referee-pro-') && name !== CACHE) await caches.delete(name);
  }
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || request.headers.has('Authorization')) return;
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  let key = url.href;
  if (key === self.registration.scope) key = absolute('index.html');
  if (key === absolute('admin/')) key = absolute('admin/index.html');
  if (!allowed.has(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request, {cache: 'no-store'});
      // Cache the generic page under its canonical URL, never the authentication link.
      if (response.ok && !url.search && !new URL(request.url).searchParams.has('token_hash') &&
          !new URL(request.url).searchParams.has('code')) await cache.put(key, response.clone());
      return response;
    } catch {
      return (await cache.match(key)) || Response.error();
    }
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
