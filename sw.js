const BUILD = '0.17-beta.2';

// Replace the previous worker even when another tab still uses it. Let the browser
// handle navigation and redirects directly until an offline strategy is verified.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
  if (event.data === 'REFPRO_BUILD') event.ports[0]?.postMessage(BUILD);
});
