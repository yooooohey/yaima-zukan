const APP_VERSION = '7.8';
const CACHE_NAME = `yaeyama-zukan-v${APP_VERSION}`;

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/styles.css',
  './js/config.js',
  './js/icons.js',
  './js/data.js',
  './js/i18n.js',
  './js/ruby.js',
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
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        CORE_ASSETS.map((asset) =>
          fetch(new Request(asset, { cache: 'reload' }))
            .then((res) => (res && res.ok ? cache.put(asset, res) : null))
            .catch(() => null)
        )
      )
    )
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

function isAppShellRequest(request) {
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return false;
  if (request.mode === 'navigate') return true;
  return /\.(html|css|js|json|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // HTML / CSS / JS / manifest / catalog.json は常に最新をネットワーク優先取得（オフライン時のみキャッシュ利用）
  if (isAppShellRequest(event.request)) {
    event.respondWith(
      fetch(new Request(event.request, { cache: 'no-cache' }))
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() =>
          caches.match(event.request).then((cached) =>
            cached || (event.request.mode === 'navigate' ? caches.match('./index.html') : undefined)
          )
        )
    );
    return;
  }

  // 画像・アイコン等の静的アセットはキャッシュ優先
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
