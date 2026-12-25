const CACHE_NAME = 'telemark-v8';
const ASSETS = [
  '/',
  '/judge.html',
  '/studio.html',
  '/studio.js',
  '/studio.css',
  '/theme.css',
  '/judge.css',
  '/pro.css',
  '/fonts/number-800.woff2',
  '/fonts/firago-latin-400-normal.woff2',
  '/fonts/firago-latin-600-normal.woff2',
  '/fonts/firago-latin-700-normal.woff2',
  '/fonts/firago-georgian-400-normal.woff2',
  '/fonts/firago-georgian-600-normal.woff2',
  '/fonts/firago-georgian-700-normal.woff2',
  '/fonts/firago-cyrillic-400-normal.woff2',
  '/fonts/firago-cyrillic-600-normal.woff2',
  '/fonts/firago-cyrillic-700-normal.woff2',
  '/studio-i18n.js',
  '/session.js',
  '/ui.js',
  '/i18n.js',
  '/logo_telemark.png',
  '/logo_telemark_512.png',
  '/manifest.json'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  // Try network first, fallback to cache for static assets or offline support
  const url = new URL(e.request.url);
  if (e.request.method === 'GET' && url.origin === location.origin && !/^\/(api|print)\//.test(url.pathname)) {
    e.respondWith(
      fetch(e.request).catch(() => {
        return caches.match(e.request);
      })
    );
  }
});
