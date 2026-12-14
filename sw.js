// 네온 코어 service worker for https://hyunki0709.github.io/ (scope "/").
// This origin also serves other sites under /hotdeal/ (a deals page and the One Store build of the game).
// So this worker only touches an allowlist of game files. Every other request is left alone (no respondWith),
// and Google Fonts are handled only for pages of the game itself.
// Game files: network first (web updates show up without a new Store package); after 4 s or when offline, the cached copy.
const VERSION = 'v2';
const PREFIX = 'neon-root-';
const SHELL_CACHE = PREFIX + 'shell-' + VERSION;
const FONT_CACHE = PREFIX + 'fonts-' + VERSION;
const TIMEOUT_MS = 4000;
const SHELL = [
  '/',
  '/manifest.webmanifest',
  '/privacy.html',
  '/icons/favicon-32.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-512-maskable.png',
  '/icons/apple-touch-icon.png',
];
const GAME_PAGES = ['/', '/index.html'];
const FILES = ['/', '/index.html', '/manifest.webmanifest', '/privacy.html'];
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

const isGameFile = (path) => FILES.includes(path) || path.startsWith('/icons/') || path.startsWith('/screenshots/');

// Ids of open game windows. Font requests from any other page (e.g. under /hotdeal/) are not touched.
const gameClients = new Set();
function rememberGameClients() {
  return self.clients.matchAll({ type: 'window' }).then((list) => {
    for (const c of list) if (GAME_PAGES.includes(new URL(c.url).pathname)) gameClients.add(c.id);
  }).catch(() => {});
}
rememberGameClients();

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== SHELL_CACHE && k !== FONT_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
      .then(rememberGameClients)
  );
});

function fromCache(cacheName, req, fallbackPath) {
  return caches.open(cacheName)
    .then((c) => c.match(req, { ignoreSearch: true, ignoreVary: true })
      .then((hit) => hit || (fallbackPath ? c.match(fallbackPath) : undefined)))
    .catch(() => undefined);
}

function networkFirst(e, cacheName, fallbackPath) {
  const req = e.request;
  let saving;
  const net = fetch(req).then((res) => {
    if (res && (res.ok || res.type === 'opaque')) {
      const copy = res.clone();
      saving = caches.open(cacheName).then((c) => c.put(req, copy)).catch(() => {});
    }
    return res;
  });
  e.waitUntil(net.then(() => saving, () => {}));
  return new Promise((resolve) => {
    let done = false;
    const finish = (res) => { if (!done && res) { done = true; resolve(res); } };
    // slow network: use the cached copy after TIMEOUT_MS; with no cached copy keep waiting for the network
    const timer = setTimeout(() => fromCache(cacheName, req, fallbackPath).then(finish), TIMEOUT_MS);
    net.then(
      (res) => { clearTimeout(timer); finish(res); },
      () => {
        clearTimeout(timer);
        fromCache(cacheName, req, fallbackPath).then((hit) => finish(hit || Response.error()));
      }
    );
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (FONT_HOSTS.includes(url.hostname)) {
    if (gameClients.has(e.clientId)) e.respondWith(networkFirst(e, FONT_CACHE));
    return;
  }
  if (url.origin !== self.location.origin || !isGameFile(url.pathname)) return;
  if (req.mode === 'navigate') {
    const isGamePage = GAME_PAGES.includes(url.pathname);
    if (isGamePage && e.resultingClientId) gameClients.add(e.resultingClientId);
    // only game pages fall back to the cached game; /privacy.html falls back to its own cached copy
    e.respondWith(networkFirst(e, SHELL_CACHE, isGamePage ? '/' : undefined));
    return;
  }
  e.respondWith(networkFirst(e, SHELL_CACHE));
});
