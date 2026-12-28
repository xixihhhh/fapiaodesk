import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const CJK_CMAP_FILE_RE = /^(?:Adobe-GB1|GB|UniGB|Identity)/i;

function walkRelativeFiles(baseDir: string, currentDir = baseDir): string[] {
  if (!fs.existsSync(currentDir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkRelativeFiles(baseDir, full));
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return out;
}

function copyPdfJsOfflineAssets(outDir: string): void {
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const workerSrc = path.join(pdfjsRoot, 'legacy/build/pdf.worker.min.mjs');
  const cmapsSrc = path.join(pdfjsRoot, 'cmaps');
  const targetPdfJsDir = path.join(outDir, 'bundle/pdfjs');
  const targetCmapsDir = path.join(targetPdfJsDir, 'cmaps');

  fs.mkdirSync(targetCmapsDir, { recursive: true });
  if (fs.existsSync(workerSrc)) {
    fs.copyFileSync(workerSrc, path.join(targetPdfJsDir, 'pdf.worker.min.mjs'));
  }
  if (fs.existsSync(cmapsSrc)) {
    for (const file of fs.readdirSync(cmapsSrc)) {
      if (file.endsWith('.bcmap') && CJK_CMAP_FILE_RE.test(file)) {
        fs.copyFileSync(path.join(cmapsSrc, file), path.join(targetCmapsDir, file));
      }
    }
  }
}

function fapiaodeskOfflinePdfJsPlugin(): Plugin {
  const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  return {
    name: 'fapiaodesk-offline-pdfjs',
    configureServer(server) {
      // Serve local pdfjs worker & CJK cmaps in vite dev with zero external CDN
      server.middlewares.use((req, res, next) => {
        const reqUrl = (req.url ?? '').split('?')[0] ?? '';
        if (reqUrl.endsWith('/bundle/pdfjs/pdf.worker.min.mjs')) {
          const workerPath = path.join(pdfjsRoot, 'legacy/build/pdf.worker.min.mjs');
          if (fs.existsSync(workerPath)) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.end(fs.readFileSync(workerPath));
            return;
          }
        }
        const cmapMatch = /\/bundle\/pdfjs\/cmaps\/([A-Za-z0-9._-]+\.bcmap)$/.exec(reqUrl);
        if (cmapMatch?.[1]) {
          const cmapPath = path.join(pdfjsRoot, 'cmaps', cmapMatch[1]);
          if (fs.existsSync(cmapPath)) {
            res.setHeader('Content-Type', 'application/octet-stream');
            res.end(fs.readFileSync(cmapPath));
            return;
          }
        }
        next();
      });
    },
  };
}

function fapiaodeskServiceWorkerPlugin(): Plugin {
  return {
    name: 'fapiaodesk-offline-sw',
    apply: 'build',
    closeBundle() {
      const outDir = path.resolve(__dirname, 'docs');
      copyPdfJsOfflineAssets(outDir);

      const bundleDir = path.join(outDir, 'bundle');
      const pkg = JSON.parse(
        fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'),
      ) as { version: string };

      const bundleAssets: string[] = [];
      for (const rel of walkRelativeFiles(bundleDir)) {
        if (/\.(?:m?js|css|svg|png|woff2?|bcmap)$/i.test(rel)) {
          bundleAssets.push(`./bundle/${rel}`);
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
        .update(fs.readFileSync(path.join(outDir, 'index.html')))
        .digest('hex')
        .slice(0, 8);

      const cacheName = `fapiaodesk-v${pkg.version}-${buildHash}`;

      const swSource = `/* FapiaoDesk Offline Service Worker — Cache-First Local-First PWA */
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${JSON.stringify(precacheUrls, null, 2)};

self.addEventListener('install', (event) => {
  // A new worker can otherwise copy the previous homepage from the HTTP cache.
  const requests = PRECACHE_URLS.map((path) =>
    path === './' || path === './index.html'
      ? new Request(new URL(path, self.registration.scope), { cache: 'reload' })
      : path
  );
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(requests))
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
`;

      fs.writeFileSync(path.join(outDir, 'sw.js'), swSource, 'utf-8');
    },
  };
}

export default defineConfig({
  root: path.resolve(__dirname, 'web'),
  base: './',
  plugins: [react(), fapiaodeskOfflinePdfJsPlugin(), fapiaodeskServiceWorkerPlugin()],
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
