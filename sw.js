const APP_VERSION = '1.2';
const CACHE_NAME = `yaeyama-zukan-v${APP_VERSION}`;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/config.js',
  './js/icons.js',
  './js/data.js',
  './js/services.js',
  './js/app.js',
  './assets/icons/icon.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/images/manta_ray.jpg',
  './assets/images/clownfish.jpg',
  './assets/images/dolphin.jpg',
  './assets/images/sea_turtle.jpg',
  './assets/images/banded_shrimp.jpg',
  './assets/images/blue_nudibranch.jpg',
  './assets/images/blue_starfish.jpg',
  './assets/images/table_coral.jpg',
  './assets/images/box_jellyfish.jpg',
  './assets/images/sea_grapes.jpg',
  './assets/images/iriomote_cat.jpg',
  './assets/images/sagaribana.jpg',
  './assets/images/paper_kite.svg',
  './assets/images/crested_eagle.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith('yaeyama-zukan-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // 公開カタログJSONは常に最新を優先取得（オフライン時のみキャッシュへフォールバック）
  if (event.request.url.includes('/data/catalog.json')) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request)
        .then((response) => {
          if (!response || response.status !== 200 || response.type !== 'basic') {
            return response;
          }
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          return response;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
