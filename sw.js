// 앱 버전이 바뀔 때마다 캐시 이름도 함께 변경합니다.
const APP_VERSION = '5.61';
const CACHE_NAME = `arrow-sim-v${APP_VERSION}`;
const ASSETS_TO_CACHE = [
  `./?v=${APP_VERSION}`,
  `./index.html?v=${APP_VERSION}`,
  `./style.css?v=${APP_VERSION}`,
  './manifest.json',
  `./background-transform.js?v=${APP_VERSION}`,
  `./weather-services.js?v=${APP_VERSION}`,
  `./aim-reference.js?v=${APP_VERSION}`,
  `./ui.js?v=${APP_VERSION}`,
  `./physics.js?v=${APP_VERSION}`,
  './default-background-front.svg',
  './default-background-target.svg',
  './default-background-side.svg',
  './default-background-top.svg',
  './icon-192-v316.png',
  './icon-512-v316.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      console.log('오프라인 자원 캐싱 중...', APP_VERSION);
      return cache.addAll(ASSETS_TO_CACHE);
    })
  );
  // 대기 상태를 건너뛰어 새 버전을 즉시 활성화합니다.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      )),
      self.clients.claim()
    ])
  );
});

// 온라인에서는 최신 파일을 우선 사용하고, 네트워크가 끊기면 캐시로 전환합니다.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  // 날씨 프록시는 서버가 최신 Open-Meteo 응답을 반환해야 하므로
  // 서비스워커의 정적 자원 캐시에 넣거나 캐시에서 꺼내지 않는다.
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin === self.location.origin && ['/api/weather', '/api/config'].includes(requestUrl.pathname)) {
    event.respondWith(fetch(event.request, { cache: 'no-store' }));
    return;
  }

  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok && new URL(event.request.url).origin === self.location.origin) {
          const responseForCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseForCache));
        }
        return networkResponse;
      })
      .catch(() => caches.match(event.request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;
        if (event.request.mode === 'navigate') return caches.match(`./index.html?v=${APP_VERSION}`);
        return new Response('오프라인 상태입니다. 네트워크 연결을 확인해주세요.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }))
  );
});
