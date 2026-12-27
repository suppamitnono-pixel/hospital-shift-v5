const CACHE_NAME = 'hospital-shift-v5-offline-v5';

const LOCAL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-512.png'
];

// ให้ sw.js แคช Tailwind CDN ล่วงหน้าตอนติดตั้ง (ถ้าเปลี่ยนไปใช้ ./tailwind.js แล้ว ให้คอมเมนต์บรรทัดล่างออกได้)
const CDN_ASSETS = [
  'https://cdn.tailwindcss.com/'
];

const ALLOWED_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
];

async function fetchWithTimeout(request, ms = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function isValidSameOriginResponse(res, requestUrl) {
  if (!res || res.status !== 200 || res.type !== 'basic' || res.redirected) return false;
  try {
    if (new URL(res.url).origin !== self.location.origin) return false;
    const reqPath = new URL(requestUrl).pathname.toLowerCase();
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    // ป้องกันหน้า HTML 200 ผิดพลาดมาทับแคชไฟล์ระบบ/สคริปต์/รูปภาพ
    if (/\.(js|css|json|png|jpe?g|svg|webp|ico)$/.test(reqPath) && ct.includes('text/html')) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

function safePutCache(event, request, response) {
  const clone = response.clone();
  const task = caches.open(CACHE_NAME)
    .then((cache) => cache.put(request, clone))
    .catch(() => {});
  try {
    event.waitUntil(task);
  } catch (_) {
    // ป้องกัน InvalidStateError ในเบราว์เซอร์บางเวอร์ชัน
  }
}

async function handleCdnRequest(event) {
  // ใช้การจับคู่ URL แบบตรงตัวเพื่อกัน query string ของ Google Fonts ชนกัน
  const cached = await caches.match(event.request);
  if (cached) return cached;

  try {
    const res = await fetchWithTimeout(event.request, 4000);
    if (res && (res.status === 200 || res.type === 'opaque')) {
      safePutCache(event, event.request, res);
    }
    return res;
  } catch (_) {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function handleSameOrigin(event) {
  try {
    const res = await fetchWithTimeout(event.request, 3500);
    if (isValidSameOriginResponse(res, event.request.url)) {
      safePutCache(event, event.request, res);
      return res;
    }
    // ถ้าเซิร์ฟเวอร์คืน 5xx ลองใช้สำเนาใน Cache เดิมก่อน
    if (res && res.status >= 500) {
      const fallback =
        (await caches.match(event.request)) ||
        (await caches.match(event.request, { ignoreSearch: true })) ||
        (event.request.mode === 'navigate'
          ? ((await caches.match('./index.html')) || (await caches.match('./')))
          : null);
      if (fallback) return fallback;
    }
    return res;
  } catch (_) {
    const exact = await caches.match(event.request);
    if (exact) return exact;
    const loose = await caches.match(event.request, { ignoreSearch: true });
    if (loose) return loose;
    if (event.request.mode === 'navigate') {
      const fallback = (await caches.match('./index.html')) || (await caches.match('./'));
      if (fallback) return fallback;
    }
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        LOCAL_ASSETS.map(async (asset) => {
          try {
            const req = new Request(asset, { cache: 'reload' });
            const res = await fetchWithTimeout(req, 5000);
            if (isValidSameOriginResponse(res, req.url)) {
              await cache.put(asset, res);
            }
          } catch (_) {
            // ข้ามไฟล์ที่ยังไม่พบชั่วคราว เพื่อไม่ให้ Service Worker ทั้งตัวติดตั้งไม่ผ่าน
          }
        })
      );
      await Promise.allSettled(
        CDN_ASSETS.map(async (url) => {
          try {
            const res = await fetchWithTimeout(new Request(url, { mode: 'no-cors' }), 6000);
            if (res && (res.status === 200 || res.type === 'opaque')) {
              await cache.put(url, res);
            }
          } catch (_) {
            // ข้ามหากไม่มีเน็ตตอนติดตั้งครั้งแรก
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

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  if (event.request.cache === 'only-if-cached' && event.request.mode !== 'same-origin') return;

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

  if (isAllowedCdn) {
    event.respondWith(handleCdnRequest(event));
    return;
  }

  event.respondWith(handleSameOrigin(event));
});