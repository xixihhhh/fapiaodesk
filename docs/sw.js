/* FapiaoDesk Offline Service Worker — Cache-First Local-First PWA */
const CACHE_NAME = "fapiaodesk-v0.4.0-307a7fa4";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./bundle/index-7NIohGDX.js",
  "./bundle/index-DIkbdSfz.css",
  "./bundle/pdf-CIFzrehN.js",
  "./bundle/pdf-text-CuG8uFFs.js",
  "./bundle/pdfjs/cmaps/Adobe-GB1-0.bcmap",
  "./bundle/pdfjs/cmaps/Adobe-GB1-1.bcmap",
  "./bundle/pdfjs/cmaps/Adobe-GB1-2.bcmap",
  "./bundle/pdfjs/cmaps/Adobe-GB1-3.bcmap",
  "./bundle/pdfjs/cmaps/Adobe-GB1-4.bcmap",
  "./bundle/pdfjs/cmaps/Adobe-GB1-5.bcmap",
  "./bundle/pdfjs/cmaps/Adobe-GB1-UCS2.bcmap",
  "./bundle/pdfjs/cmaps/GB-EUC-H.bcmap",
  "./bundle/pdfjs/cmaps/GB-EUC-V.bcmap",
  "./bundle/pdfjs/cmaps/GB-H.bcmap",
  "./bundle/pdfjs/cmaps/GB-V.bcmap",
  "./bundle/pdfjs/cmaps/GBK-EUC-H.bcmap",
  "./bundle/pdfjs/cmaps/GBK-EUC-V.bcmap",
  "./bundle/pdfjs/cmaps/GBK2K-H.bcmap",
  "./bundle/pdfjs/cmaps/GBK2K-V.bcmap",
  "./bundle/pdfjs/cmaps/GBKp-EUC-H.bcmap",
  "./bundle/pdfjs/cmaps/GBKp-EUC-V.bcmap",
  "./bundle/pdfjs/cmaps/GBpc-EUC-H.bcmap",
  "./bundle/pdfjs/cmaps/GBpc-EUC-V.bcmap",
  "./bundle/pdfjs/cmaps/GBT-EUC-H.bcmap",
  "./bundle/pdfjs/cmaps/GBT-EUC-V.bcmap",
  "./bundle/pdfjs/cmaps/GBT-H.bcmap",
  "./bundle/pdfjs/cmaps/GBT-V.bcmap",
  "./bundle/pdfjs/cmaps/GBTpc-EUC-H.bcmap",
  "./bundle/pdfjs/cmaps/GBTpc-EUC-V.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UCS2-H.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UCS2-V.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UTF16-H.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UTF16-V.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UTF32-H.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UTF32-V.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UTF8-H.bcmap",
  "./bundle/pdfjs/cmaps/UniGB-UTF8-V.bcmap",
  "./bundle/pdfjs/pdf.worker.min.mjs"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('fapiaodesk-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;

  // Never store a deep link, error page or query result over the installed shell.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return (await cache.match('./index.html')) || offline();
      })
    );
    return;
  }

  // Match this app's cache only. A missing asset must never receive HTML.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(request);
    if (hit) return hit;
    try {
      const response = await fetch(request);
      if (response.status === 200 && response.type === 'basic' && !response.redirected && !url.search) {
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      return offline();
    }
  })());
});

function offline() {
  return new Response('Unavailable offline', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
