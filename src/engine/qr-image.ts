import jsQR from 'jsqr';
import { type InvoiceRecord } from './types.js';
import {
  parseQrString,
  type QrParseDefaults,
  type QrParseItemResult,
} from './qr-parser.js';

export interface RgbaImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface QrImageScanResult {
  ok: boolean;
  qrText?: string;
  decoder?: 'barcode-detector' | 'jsqr' | 'jsqr-region';
  parsed?: QrParseItemResult;
  record?: InvoiceRecord;
  error?: string;
}

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect: (source: ImageBitmapSource) => Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp)$/i;
const IMAGE_MIME_SET = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

export function isSupportedImageFile(fileName: string, mimeType = ''): boolean {
  if (mimeType && IMAGE_MIME_SET.has(mimeType.toLowerCase())) {
    return true;
  }
  return IMAGE_EXT_RE.test(fileName);
}

/**
 * Pure RGBA sub-rectangle cropper (works in Node & Browser without DOM).
 */
export function cropRgba(
  image: RgbaImageData,
  x: number,
  y: number,
  width: number,
  height: number,
): RgbaImageData {
  const sx = Math.max(0, Math.min(image.width - 1, Math.floor(x)));
  const sy = Math.max(0, Math.min(image.height - 1, Math.floor(y)));
  const cw = Math.max(1, Math.min(image.width - sx, Math.floor(width)));
  const ch = Math.max(1, Math.min(image.height - sy, Math.floor(height)));

  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const srcOffset = ((sy + row) * image.width + sx) * 4;
    const dstOffset = row * cw * 4;
    out.set(image.data.subarray(srcOffset, srcOffset + cw * 4), dstOffset);
  }
  return { data: out, width: cw, height: ch };
}

/**
 * Pure RGBA 2x box-filter downsampler for noisy high-resolution phone photos.
 */
export function downsampleRgba(image: RgbaImageData, factor = 2): RgbaImageData {
  const step = Math.max(2, Math.floor(factor));
  const dw = Math.max(1, Math.floor(image.width / step));
  const dh = Math.max(1, Math.floor(image.height / step));
  const out = new Uint8ClampedArray(dw * dh * 4);

  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let dy = 0; dy < step; dy++) {
        const sy = y * step + dy;
        if (sy >= image.height) continue;
        for (let dx = 0; dx < step; dx++) {
          const sx = x * step + dx;
          if (sx >= image.width) continue;
          const idx = (sy * image.width + sx) * 4;
          r += image.data[idx]!;
          g += image.data[idx + 1]!;
          b += image.data[idx + 2]!;
          a += image.data[idx + 3]!;
          count += 1;
        }
      }
      const dst = (y * dw + x) * 4;
      out[dst] = Math.round(r / count);
      out[dst + 1] = Math.round(g / count);
      out[dst + 2] = Math.round(b / count);
      out[dst + 3] = Math.round(a / count);
    }
  }

  return { data: out, width: dw, height: dh };
}

function tryJsQr(image: RgbaImageData): string | null {
  if (image.width < 21 || image.height < 21) return null;
  if (image.data.length < image.width * image.height * 4) return null;
  const decoded = jsQR(image.data, image.width, image.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded?.data?.trim() || null;
}

/**
 * Decode a QR code string from raw RGBA pixels using pure-JS `jsqr`.
 * Scans:
 * 1) Full image
 * 2) High-probability Chinese invoice QR regions (top-left, top-right, center)
 * 3) 2x downsampled pass for high-res phone photos
 */
export function decodeQrFromRgba(
  image: RgbaImageData,
): { qrText: string; decoder: 'jsqr' | 'jsqr-region' } | null {
  const full = tryJsQr(image);
  if (full) {
    return { qrText: full, decoder: 'jsqr' };
  }

  // Official Chinese VAT & 数电票 invoices place their QR code in the top-left corner
  if (image.width >= 260 && image.height >= 260) {
    const regions: Array<[number, number, number, number]> = [
      // Top-left quadrant (standard STA Chinese invoice QR location)
      [0, 0, Math.floor(image.width * 0.48), Math.floor(image.height * 0.55)],
      // Top-right quadrant (some receipts / rotated photos)
      [Math.floor(image.width * 0.52), 0, Math.floor(image.width * 0.48), Math.floor(image.height * 0.55)],
      // Center region (close-up phone photo of QR code)
      [
        Math.floor(image.width * 0.15),
        Math.floor(image.height * 0.15),
        Math.floor(image.width * 0.7),
        Math.floor(image.height * 0.7),
      ],
      // Bottom-left quadrant (upside-down / rotated paper invoice)
      [0, Math.floor(image.height * 0.45), Math.floor(image.width * 0.48), Math.floor(image.height * 0.55)],
    ];

    for (const [rx, ry, rw, rh] of regions) {
      const sub = cropRgba(image, rx, ry, rw, rh);
      const found = tryJsQr(sub);
      if (found) {
        return { qrText: found, decoder: 'jsqr-region' };
      }
    }
  }

  // High-res camera photo fallback: downsample 2x to smooth sensor noise
  if (image.width >= 1400 || image.height >= 1400) {
    const down = downsampleRgba(image, 2);
    const downFound = tryJsQr(down);
    if (downFound) {
      return { qrText: downFound, decoder: 'jsqr-region' };
    }
  }

  return null;
}

function finalizeDecodedInvoiceQr(
  qrText: string,
  decoder: 'barcode-detector' | 'jsqr' | 'jsqr-region',
  fileName: string,
  defaults: QrParseDefaults,
): QrImageScanResult {
  const parsed = parseQrString(qrText, defaults, 1);
  if (!parsed.ok || !parsed.record) {
    return {
      ok: false,
      qrText,
      decoder,
      parsed,
      error: `QR code decoded ("${qrText.slice(0, 48)}${qrText.length > 48 ? '…' : ''}"), but it is not a valid Chinese invoice QR string: ${parsed.error ?? 'invalid format'}`,
    };
  }

  const record: InvoiceRecord = {
    ...parsed.record,
    fileName,
    remark: parsed.record.remark
      ? `${parsed.record.remark} · 截图二维码识别`
      : '截图二维码识别',
  };

  return {
    ok: true,
    qrText,
    decoder,
    parsed: { ...parsed, record },
    record,
  };
}

/**
 * Scan raw RGBA pixels for an official Chinese VAT / 数电票 QR code and return a structured InvoiceRecord.
 * Works identically in Node.js (Vitest/CLI) and Browser RAM.
 */
export function scanInvoiceQrFromRgba(
  image: RgbaImageData,
  fileName = 'invoice-qr.png',
  defaults: QrParseDefaults = {},
): QrImageScanResult {
  const decoded = decodeQrFromRgba(image);
  if (!decoded) {
    return {
      ok: false,
      error: `No QR code detected in "${fileName}". Ensure the invoice QR code is clear and well-lit.`,
    };
  }

  return finalizeDecodedInvoiceQr(decoded.qrText, decoded.decoder, fileName, defaults);
}

async function decodeImageBlobToRgba(file: Blob, maxDimension = 2200): Promise<RgbaImageData> {
  if (typeof document === 'undefined') {
    throw new Error('Browser Canvas API is required to decode image files');
  }

  let width = 0;
  let height = 0;
  let source: CanvasImageSource;
  let cleanup = () => {};

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    width = bitmap.width;
    height = bitmap.height;
    source = bitmap;
    cleanup = () => bitmap.close();
  } else {
    const url = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load image'));
      el.src = url;
    });
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    source = img;
    cleanup = () => URL.revokeObjectURL(url);
  }

  try {
    const scale = Math.min(1, maxDimension / Math.max(width, height, 1));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not acquire 2D canvas context');
    }
    ctx.drawImage(source, 0, 0, targetW, targetH);
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    return {
      data: imgData.data,
      width: imgData.width,
      height: imgData.height,
    };
  } finally {
    cleanup();
  }
}

/**
 * Scan an invoice screenshot or photographed paper invoice (PNG / JPEG / WebP) locally in browser RAM.
 * Uses native `BarcodeDetector` fast path when supported, falling back cleanly to pure-JS `jsqr`.
 */
export async function scanInvoiceQrFromImageFile(
  file: Blob,
  fileName = 'invoice-qr.png',
  defaults: QrParseDefaults = {},
): Promise<QrImageScanResult> {
  // 1) Fast path: native BarcodeDetector (Chrome/Edge macOS/Android/ChromeOS)
  const BarcodeDetectorCtor = (
    globalThis as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
  ).BarcodeDetector;

  if (typeof BarcodeDetectorCtor === 'function' && typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file);
      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      const results = await detector.detect(bitmap);
      const rawValues = results
        .map((r) => (r.rawValue ?? '').trim())
        .filter(Boolean);
      const invoiceCandidate =
        rawValues.find((v) => v.replace(/，/g, ',').startsWith('01,')) ?? rawValues[0];
      if (invoiceCandidate) {
        const res = finalizeDecodedInvoiceQr(
          invoiceCandidate,
          'barcode-detector',
          fileName,
          defaults,
        );
        if (res.ok) return res;
      }
    } catch {
      // Fall through silently to pure-JS jsQR path
    } finally {
      bitmap?.close();
    }
  }

  // 2) Universal pure-JS jsQR path in browser RAM
  try {
    const rgba = await decodeImageBlobToRgba(file);
    return scanInvoiceQrFromRgba(rgba, fileName, defaults);
  } catch (err) {
    return {
      ok: false,
      error: `Could not decode image "${fileName}": ${(err as Error).message}`,
    };
  }
}
