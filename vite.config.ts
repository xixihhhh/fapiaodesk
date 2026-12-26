import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function fapiaodeskServiceWorkerPlugin(): Plugin {
  return {
    name: 'fapiaodesk-offline-sw',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(__dirname, 'docs');
      const bundleDir = path.join(outDir, 'bundle');
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'),
      ) as { version: string };

      const bundleAssets: string[] = [];
      if (fs.existsSync(bundleDir)) {
        for (const file of fs.readdirSync(bundleDir).sort()) {
          if (/\.(js|css|svg|png|woff2?)$/i.test(file)) {
            bundleAssets.push(`./bundle/${file}`);
          }
        }
      }

      const precacheUrls = [
        './',
        './index.html',
        './manifest.webmanifest',
        './favicon.svg',
        './assets/icon-192.png',
        './assets/icon-512.png',
        ...bundleAssets,
      ];

      const buildHash = crypto
        .createHash('sha256')
        .update(pkg.version + ':' + precacheUrls.join('|'))
        .digest('hex')
        .slice(0, 8);

      const cacheName = `fapiaodesk-v${pkg.version}-${buildHash}`;

      const swSource = `/* FapiaoDesk Offline Service Worker — Cache-First Local-First PWA */
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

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
`;

      fs.writeFileSync(path.join(outDir, 'sw.js'), swSource, 'utf-8');
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'web'),
  base: './',
  plugins: [react(), fapiaodeskServiceWorkerPlugin()],
  resolve: {
    alias: {
      '@engine': path.resolve(__dirname, 'src/engine'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'docs'),
    assetsDir: 'bundle',
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2022',
  },
});
