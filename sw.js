const CACHE_NAME = 'hospital-shift-v5-offline-v4';
const LOCAL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './tailwind.js',
  './icon-512.png'
];
const ALLOWED_CDN_HOSTS = [
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        LOCAL_ASSETS.map(async (asset) => {
          try {
            const res = await fetch(asset, { cache: 'reload' });
            if (
              res &&
              res.status === 200 &&
              res.type === 'basic' &&
              !res.redirected &&
              res.url.startsWith(self.location.origin)
            ) {
              await cache.put(asset, res);
            }
          } catch (_) {
            // ข้ามไฟล์ที่ยังไม่พบชั่วคราว เพื่อไม่ให้ Service Worker ทั้งตัวติดตั้งไม่ผ่าน
          }
        })
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function fetchWithTimeout(request, ms = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  let url;
  try {
    url = new URL(event.request.url);
  } catch (_) {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = ALLOWED_CDN_HOSTS.includes(url.hostname);
  if (!isSameOrigin && !isAllowedCdn) return;

  // Google Fonts: Cache-First พร้อม Timeout กัน Wi-Fi ค้าง
  if (isAllowedCdn) {
    event.respondWith(
      caches.match(event.request).then(async (cached) => {
        if (cached) return cached;
        try {
          const res = await fetchWithTimeout(event.request, 3500);
          if (res && (res.status === 200 || res.type === 'opaque')) {
            const clone = res.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {})
            );
          }
          return res;
        } catch (_) {
          return cached || new Response('', { status: 504, statusText: 'Offline' });
        }
      })
    );
    return;
  }

  // ไฟล์ระบบในเครื่อง (index.html, manifest.json, tailwind.js, icon-512.png):
  // Network-First พร้อม Timeout กัน Wi-Fi หลุด/ค้าง และกัน Captive Portal ทับ Cache
  event.respondWith(
    fetchWithTimeout(event.request, 3500).then((res) => {
      if (
        res &&
        res.status === 200 &&
        res.type === 'basic' &&
        !res.redirected &&
        res.url.startsWith(self.location.origin)
      ) {
        const clone = res.clone();
        event.waitUntil(
          caches.open(CACHE_NAME).then((c) => c.put(event.request, clone)).catch(() => {})
        );
      }
      return res;
    }).catch(async () => {
      const exact = await caches.match(event.request);
      if (exact) return exact;
      const loose = await caches.match(event.request, { ignoreSearch: true });
      if (loose) return loose;
      if (event.request.mode === 'navigate') {
        const fallback = (await caches.match('./index.html')) || (await caches.match('./'));
        if (fallback) return fallback;
      }
      return new Response('', { status: 504, statusText: 'Offline' });
    })
  );
});