import { extractTextFromPdfBytes } from './parsers.js';
import {
  PdfPasswordError,
  isPdfPasswordError,
  type PdfPasswordReason,
} from './pdf-errors.js';

export { PdfPasswordError, isPdfPasswordError, type PdfPasswordReason };

export interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

export interface PdfTextExtractionResult {
  text: string;
  lines: string[];
  items: PositionedTextItem[];
  pageCount: number;
  engine: 'pdfjs-dist' | 'fallback';
}

export interface PdfJsExtractOptions {
  /** Override base URL for local cmaps directory (must end with '/'). */
  cMapUrl?: string;
  /** Override URL for local pdf.worker.min.mjs / pdf.worker.mjs. */
  workerSrc?: string;
  /** Custom Y-clustering tolerance in PDF points (default 3.5). */
  yTolerance?: number;
  /** Optional local decryption password for password-protected PDFs (never persisted). */
  password?: string;
}

function toPdfPasswordError(err: unknown): PdfPasswordError | null {
  if (isPdfPasswordError(err)) return err;
  if (typeof err === 'object' && err !== null) {
    const rec = err as { name?: string; code?: number; message?: string };
    if (rec.name === 'PasswordException') {
      // pdfjs-dist PasswordResponses: NEED_PASSWORD = 1, INCORRECT_PASSWORD = 2
      const reason: PdfPasswordReason =
        rec.code === 2 ? 'INCORRECT_PASSWORD' : 'NEED_PASSWORD';
      return new PdfPasswordError(reason, rec.message);
    }
  }
  return null;
}

const CJK_CHAR_RE = /[\u3000-\u303f\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

function isCjkChar(ch: string | undefined): boolean {
  return Boolean(ch && CJK_CHAR_RE.test(ch));
}

function cleanPdfItemStr(raw: string): string {
  // Strip UTF-16BE BOM (\uFEFF) and NULL bytes that can appear in CIDFont UniGB-UCS2-H runs
  return raw.replace(/[\uFEFF\u0000]/g, '');
}

/**
 * Cluster positioned PDF text items into clean logical reading lines.
 * - Sorts pages ascending
 * - Within each page, clusters items by PDF Y-coordinate (top-to-bottom, descending Y)
 * - Within each line, sorts left-to-right (ascending X) and preserves column gaps without
 *   splitting adjacent CJK characters.
 */
export function clusterPositionedTextIntoLines(
  items: readonly PositionedTextItem[],
  yTolerance = 3.5,
): string[] {
  const byPage = new Map<number, PositionedTextItem[]>();
  for (const rawItem of items) {
    const cleaned = cleanPdfItemStr(rawItem.str);
    if (!cleaned.trim()) continue;
    const list = byPage.get(rawItem.page) ?? [];
    list.push({
      ...rawItem,
      str: cleaned,
      height: rawItem.height > 0 ? rawItem.height : 10,
      width: rawItem.width >= 0 ? rawItem.width : 0,
    });
    byPage.set(rawItem.page, list);
  }

  const pages = Array.from(byPage.keys()).sort((a, b) => a - b);
  const allLines: string[] = [];

  for (const page of pages) {
    const pageItems = byPage.get(page)!;
    // PDF Y grows bottom-to-top, so descending Y reads top-to-bottom
    pageItems.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 0.01) return b.y - a.y;
      return a.x - b.x;
    });

    interface LineCluster {
      ySum: number;
      count: number;
      avgHeight: number;
      items: PositionedTextItem[];
    }

    const clusters: LineCluster[] = [];

    for (const item of pageItems) {
      let bestCluster: LineCluster | null = null;
      let bestDist = Infinity;

      for (const cluster of clusters) {
        const avgY = cluster.ySum / cluster.count;
        const tol = Math.max(yTolerance, Math.min(item.height, cluster.avgHeight) * 0.45);
        const dist = Math.abs(item.y - avgY);
        if (dist <= tol && dist < bestDist) {
          bestDist = dist;
          bestCluster = cluster;
        }
      }

      if (bestCluster) {
        bestCluster.items.push(item);
        bestCluster.ySum += item.y;
        bestCluster.count += 1;
        bestCluster.avgHeight =
          (bestCluster.avgHeight * (bestCluster.count - 1) + item.height) / bestCluster.count;
      } else {
        clusters.push({
          ySum: item.y,
          count: 1,
          avgHeight: item.height,
          items: [item],
        });
      }
    }

    // Order line clusters top-to-bottom
    clusters.sort((a, b) => b.ySum / b.count - a.ySum / a.count);

    for (const cluster of clusters) {
      cluster.items.sort((a, b) => a.x - b.x);
      let line = '';
      let prevEndX: number | null = null;
      let prevStr = '';

      for (const item of cluster.items) {
        const piece = item.str;
        if (!line) {
          line = piece;
        } else {
          const gap = prevEndX !== null ? item.x - prevEndX : 0;
          const fontSize = Math.max(6, Math.min(24, item.height || cluster.avgHeight || 10));
          const prevLast = prevStr[prevStr.length - 1];
          const currFirst = piece[0];
          const alreadySpaced = /\s$/.test(line) || /^\s/.test(piece);

          if (!alreadySpaced) {
            if (isCjkChar(prevLast) && isCjkChar(currFirst)) {
              // Avoid splitting CJK characters with wide kerning while preserving column gaps
              if (gap >= fontSize * 2.1) {
                line += '  ';
              } else if (gap >= fontSize * 1.15) {
                line += ' ';
              }
            } else {
              if (gap >= Math.max(14, fontSize * 1.65)) {
                line += '  ';
              } else if (gap >= Math.max(2.2, fontSize * 0.25)) {
                line += ' ';
              }
            }
          }
          line += piece;
        }

        const estWidth =
          item.width > 0
            ? item.width
            : piece.length * (Math.max(6, item.height || 10) * 0.55);
        prevEndX = item.x + estWidth;
        prevStr = piece;
      }

      const trimmed = line.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, '');
      if (trimmed) {
        allLines.push(trimmed);
      }
    }
  }

  return allLines;
}

interface PdfJsResolvedRuntime {
  pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs');
  cMapUrl?: string;
}

let cachedRuntimePromise: Promise<PdfJsResolvedRuntime> | null = null;

function isNodeRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof window === 'undefined'
  );
}

async function resolvePdfJsRuntime(options?: PdfJsExtractOptions): Promise<PdfJsResolvedRuntime> {
  if (!cachedRuntimePromise || options?.workerSrc || options?.cMapUrl) {
    const loader = (async (): Promise<PdfJsResolvedRuntime> => {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

      if (isNodeRuntime()) {
        // Resolve local node_modules/pdfjs-dist worker & cmaps with zero network access
        const modulePkg = 'node:module';
        const pathPkg = 'node:path';
        const urlPkg = 'node:url';
        const [{ createRequire }, pathMod, urlMod] = await Promise.all([
          import(/* @vite-ignore */ modulePkg) as Promise<typeof import('node:module')>,
          import(/* @vite-ignore */ pathPkg) as Promise<typeof import('node:path')>,
          import(/* @vite-ignore */ urlPkg) as Promise<typeof import('node:url')>,
        ]);

        const req = createRequire(import.meta.url);
        const workerPath = req.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs');
        const pkgJsonPath = req.resolve('pdfjs-dist/package.json');
        const cmapsDir = pathMod.join(pathMod.dirname(pkgJsonPath), 'cmaps');

        pdfjs.GlobalWorkerOptions.workerSrc =
          options?.workerSrc ?? urlMod.pathToFileURL(workerPath).href;

        const cMapUrl =
          options?.cMapUrl ??
          (cmapsDir.endsWith(pathMod.sep) ? cmapsDir : `${cmapsDir}${pathMod.sep}`);

        return { pdfjs, cMapUrl };
      }

      // Browser: load strictly same-origin bundled worker & CJK cmaps (ZERO external CDN!)
      const baseHref =
        typeof window !== 'undefined' && window.location?.href
          ? window.location.href
          : 'http://localhost/';
      const workerUrl =
        options?.workerSrc ?? new URL('./bundle/pdfjs/pdf.worker.min.mjs', baseHref).href;
      const cMapUrl =
        options?.cMapUrl ?? new URL('./bundle/pdfjs/cmaps/', baseHref).href;

      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return { pdfjs, cMapUrl };
    })();

    if (!options?.workerSrc && !options?.cMapUrl) {
      cachedRuntimePromise = loader;
    }
    return loader;
  }

  return cachedRuntimePromise;
}

/**
 * Extract positioned CJK + Latin text from compressed CIDFont PDFs using `pdfjs-dist`,
 * clustering items by Y-coordinate into clean logical reading lines.
 * Falls back gracefully to the lightweight FlateDecode/ToUnicode extractor if a synthetic
 * or truncated PDF lacks a standard xref table.
 */
export async function extractPdfTextWithPdfJs(
  bytes: Uint8Array,
  options?: PdfJsExtractOptions,
): Promise<PdfTextExtractionResult> {
  try {
    const { pdfjs, cMapUrl } = await resolvePdfJsRuntime(options);
    // Copy into fresh Uint8Array because pdf.js may detach/transfer the underlying buffer to its worker
    const dataCopy = new Uint8Array(bytes.byteLength);
    dataCopy.set(bytes);

    const loadingTask = pdfjs.getDocument({
      data: dataCopy,
      ...(options?.password !== undefined ? { password: options.password } : {}),
      cMapUrl,
      cMapPacked: true,
      useSystemFonts: true,
      disableFontFace: true,
      isEvalSupported: false,
      verbosity: 0,
    });

    const doc = await loadingTask.promise;
    const items: PositionedTextItem[] = [];
    let pageCount = 0;

    try {
      pageCount = doc.numPages;
      for (let pageNo = 1; pageNo <= pageCount; pageNo++) {
        const page = await doc.getPage(pageNo);
        const content = await page.getTextContent();

        for (const raw of content.items) {
          if (!raw || typeof raw !== 'object' || !('str' in raw)) continue;
          const item = raw as {
            str?: string;
            transform?: number[];
            width?: number;
            height?: number;
          };
          const str = cleanPdfItemStr(item.str ?? '');
          if (!str) continue;

          const transform = Array.isArray(item.transform) ? item.transform : [10, 0, 0, 10, 0, 0];
          const x = Number(transform[4] ?? 0);
          const y = Number(transform[5] ?? 0);
          const scaleY = Math.hypot(Number(transform[2] ?? 0), Number(transform[3] ?? 0));
          const height = item.height && item.height > 0 ? item.height : scaleY || 10;
          const width = typeof item.width === 'number' && Number.isFinite(item.width) ? item.width : 0;

          items.push({
            str,
            x,
            y,
            width,
            height,
            page: pageNo,
          });
        }
        page.cleanup();
      }
    } finally {
      await doc.destroy().catch(() => {});
    }

    const lines = clusterPositionedTextIntoLines(items, options?.yTolerance);
    const text = lines.join('\n');

    if (text.trim().length > 0) {
      return {
        text,
        lines,
        items,
        pageCount,
        engine: 'pdfjs-dist',
      };
    }
  } catch (err) {
    const pwErr = toPdfPasswordError(err);
    if (pwErr) {
      throw pwErr;
    }
    // Fall through to lightweight FlateDecode/ToUnicode fallback
  }

  const fallbackText = extractTextFromPdfBytes(bytes);
  const fallbackLines = fallbackText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  return {
    text: fallbackText,
    lines: fallbackLines,
    items: [],
    pageCount: fallbackLines.length > 0 ? 1 : 0,
    engine: 'fallback',
  };
}
