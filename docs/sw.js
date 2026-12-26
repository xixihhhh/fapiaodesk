/* FapiaoDesk Offline Service Worker — Cache-First Local-First PWA */
const CACHE_NAME = "fapiaodesk-v0.3.0-479c5385";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./favicon.svg",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./bundle/index-CqnK-BZj.js",
  "./bundle/index-gJg8uO_a.css",
  "./bundle/pdf-CIFzrehN.js",
  "./bundle/pdf-text-BJFzQPM1.js",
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
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;

      return fetch(req)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return response;
        })
        .catch(() => {
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
    }),
  );
});
