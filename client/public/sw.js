// Offline app shell (the scorecard itself is saved by the page), plus wicket notifications.
const CACHE = '__SLUG__-__VERSION__';
const ASSETS = [/* __PRECACHE__ */]; // filled in by the build

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // The plain page, not any particular one: the server writes each page's own title and preview.
    await cache.put('/index.html', await fetch('/index.html', { cache: 'reload' }));
    await cache.addAll([...ASSETS, '/manifest.webmanifest', '/icon-192.png']);
  })());
});

// A new version waits until the page says so; taking over mid-match would mix old and new code.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match('/index.html')) ?? Response.error()));
  }
  else if (url.pathname.startsWith('/assets/')) event.respondWith(cacheFirst(request));
  else if (/^\/api\/matches\/[^/]+\/(summaries|leaderboard)$/.test(url.pathname)) {
    event.respondWith(networkFirst(request));
  }
});

self.addEventListener('push', (event) => {
  const { title, body, url, tag } = event.data.json();
  // One notification per match: the next one replaces it instead of piling up.
  event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', tag, renotify: true, data: { url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window' });
    const there = open.find((client) => client.url === url);
    if (there) return there.focus();
    return self.clients.openWindow(url);
  })());
});
