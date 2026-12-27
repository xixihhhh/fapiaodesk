import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import {
  clusterPositionedTextIntoLines,
  extractPdfTextWithPdfJs,
  type PositionedTextItem,
} from '../src/engine/pdf-text.js';
import {
  parseDocumentBytesAsync,
  parsePdfDocumentAsync,
} from '../src/engine/parsers.js';
import {
  decodeQrFromRgba,
  isSupportedImageFile,
  scanInvoiceQrFromRgba,
  type RgbaImageData,
} from '../src/engine/qr-image.js';
import {
  formatBytesCompact,
  isLocalOrSameOriginUrl,
  summarizePrivacyAudit,
} from '../src/engine/privacy-audit.js';
import { auditBatch } from '../src/engine/dedup.js';
import { DEFAULT_COMPANY_PROFILE, type LedgerEntry } from '../src/engine/types.js';
import { buildPdfFromPageStreams } from '../src/engine/export.js';
import { buildRealTextPdf } from '../src/engine/samples.js';
import { runCliAsync } from '../src/cli.js';
import { detectInitialLang } from '../web/src/i18n.js';

function toUtf16BeHex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

/**
 * Render a genuine scannable QR code into an RGBA Uint8ClampedArray bitmap (no canvas/DOM needed).
 */
function renderQrToRgba(
  payload: string,
  options?: {
    moduleSize?: number;
    quietZone?: number;
    canvasWidth?: number;
    canvasHeight?: number;
    offsetX?: number;
    offsetY?: number;
  },
): RgbaImageData {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const moduleSize = options?.moduleSize ?? 6;
  const quiet = options?.quietZone ?? 4;
  const qrPx = (size + quiet * 2) * moduleSize;

  const width = options?.canvasWidth ?? qrPx;
  const height = options?.canvasHeight ?? qrPx;
  const offsetX = options?.offsetX ?? 0;
  const offsetY = options?.offsetY ?? 0;

  // Fill white RGBA background (simulating white invoice paper / screenshot)
  const data = new Uint8ClampedArray(width * height * 4);
  data.fill(255);

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!qr.modules.get(row, col)) continue;
      const pxStart = offsetX + (col + quiet) * moduleSize;
      const pyStart = offsetY + (row + quiet) * moduleSize;
      for (let dy = 0; dy < moduleSize; dy++) {
        const py = pyStart + dy;
        if (py < 0 || py >= height) continue;
        for (let dx = 0; dx < moduleSize; dx++) {
          const px = pxStart + dx;
          if (px < 0 || px >= width) continue;
          const idx = (py * width + px) * 4;
          data[idx] = 12;
          data[idx + 1] = 12;
          data[idx + 2] = 14;
          data[idx + 3] = 255;
        }
      }
    }
  }

  return { data, width, height };
}

describe('v0.3.0 real CJK pdfjs-dist extraction, QR image scanning, language detection & privacy audit', () => {
  describe('pdfjs-dist multi-line CJK coordinate extraction', () => {
    it('clusters scrambled multi-column CJK positioned text items by Y then X cleanly', () => {
      const items: PositionedTextItem[] = [
        // Row 2 (lower Y = 720): right column first, then left column
        { str: '名称：上海亚朵酒店有限公司', x: 320, y: 720.2, width: 140, height: 10, page: 1 },
        { str: '名称：北京星河智造科技有限公司', x: 42, y: 720.0, width: 150, height: 10, page: 1 },
        // Row 1 (higher Y = 760): letter-spaced CJK characters + 20-digit invoice number
        { str: '发', x: 350, y: 760, width: 10, height: 10, page: 1 },
        { str: '票', x: 363, y: 760, width: 10, height: 10, page: 1 },
        { str: '号', x: 376, y: 760, width: 10, height: 10, page: 1 },
        { str: '码：', x: 389, y: 760, width: 18, height: 10, page: 1 },
        { str: '25123100000099887766', x: 408, y: 760, width: 110, height: 10, page: 1 },
        { str: '\uFEFF电子发票（普通发票）', x: 180, y: 785, width: 130, height: 14, page: 1 },
        // Page 2 item
        { str: '价税合计（小写）¥489.00', x: 400, y: 500, width: 110, height: 10, page: 2 },
      ];

      const lines = clusterPositionedTextIntoLines(items);
      expect(lines).toEqual([
        '电子发票（普通发票）',
        '发票号码：25123100000099887766',
        '名称：北京星河智造科技有限公司  名称：上海亚朵酒店有限公司',
        '价税合计（小写）¥489.00',
      ]);
    });

    it('extracts real compressed Type0 CIDFont (STSong-Light UniGB-UCS2-H) Chinese e-invoice PDF via pdfjs-dist', async () => {
      // Build a realistic multi-column STA 数电票 PDF with explicit Tm absolute positioning
      const ops = [
        'BT',
        `/F3 12 Tf 1 0 0 1 190 790 Tm <${toUtf16BeHex('电子发票（普通发票）')}> Tj`,
        `/F3 9 Tf 1 0 0 1 300 765 Tm <${toUtf16BeHex('发票号码：25123100000077665544')}> Tj`,
        `/F3 9 Tf 1 0 0 1 300 748 Tm <${toUtf16BeHex('开票日期：2025年12月18日')}> Tj`,
        // Same Y=710 row, two columns: Buyer on left, Seller on right!
        `/F3 8.5 Tf 1 0 0 1 28 710 Tm <${toUtf16BeHex('名称：北京星河智造科技有限公司')}> Tj`,
        `/F3 8.5 Tf 1 0 0 1 310 710 Tm <${toUtf16BeHex('名称：北京大董烤鸭店有限公司')}> Tj`,
        // Same Y=692 row, two columns: Buyer Tax ID left, Seller Tax ID right!
        `/F3 8.5 Tf 1 0 0 1 28 692 Tm <${toUtf16BeHex('统一社会信用代码：91110108MA01FAPIAO')}> Tj`,
        `/F3 8.5 Tf 1 0 0 1 310 692 Tm <${toUtf16BeHex('统一社会信用代码：91110105749382910X')}> Tj`,
        `/F3 9 Tf 1 0 0 1 28 650 Tm <${toUtf16BeHex('*餐饮服务*商务接待餐费')}> Tj`,
        `/F3 9 Tf 1 0 0 1 28 620 Tm <${toUtf16BeHex('合计金额：¥339.62')}> Tj`,
        `/F3 9 Tf 1 0 0 1 240 620 Tm <${toUtf16BeHex('合计税额：¥20.38')}> Tj`,
        `/F3 9 Tf 1 0 0 1 28 595 Tm <${toUtf16BeHex('价税合计（小写）¥360.00')}> Tj`,
        'ET',
      ].join('\n');

      const pdfBytes = buildPdfFromPageStreams([ops]);
      const extracted = await extractPdfTextWithPdfJs(pdfBytes);

      expect(extracted.engine).toBe('pdfjs-dist');
      expect(extracted.pageCount).toBe(1);
      expect(extracted.items.length).toBeGreaterThanOrEqual(8);
      expect(extracted.text).toContain('25123100000077665544');
      expect(extracted.text).toContain('北京大董烤鸭店有限公司');

      const { record, detectedFormat } = await parseDocumentBytesAsync(pdfBytes, 'tax-bureau.pdf');
      expect(detectedFormat).toBe('pdf');
      expect(record.kind).toBe('invoice');
      expect(record.invoiceNumber).toBe('25123100000077665544');
      expect(record.issueDate).toBe('2025-12-18');
      expect(record.buyerName).toBe('北京星河智造科技有限公司');
      expect(record.sellerName).toBe('北京大董烤鸭店有限公司');
      expect(record.buyerTaxId).toBe('91110108MA01FAPIAO');
      expect(record.sellerTaxId).toBe('91110105749382910X');
      expect(record.amountWithoutTaxCents).toBe(33962);
      expect(record.taxAmountCents).toBe(2038);
      expect(record.totalAmountCents).toBe(36000);
      expect(record.category).toBe('dining');
    });

    it('parses DiDi itinerary PDF via async pdfjs-dist extractor and CLI runCliAsync', async () => {
      const itinPdf = buildRealTextPdf([
        '滴滴出行-行程报销单',
        '行程人：林致远   手机：138****6021',
        '起止日期：2025-12-10 至 2025-12-12',
        '共 2 笔行程，合计金额：¥145.60 元',
        '1 | 2025-12-10 09:05 | 北京 | 快车 | 西二旗地铁站 -> 北京大兴国际机场 | ¥78.40',
        '2 | 2025-12-12 20:10 | 北京 | 快车 | 北京大兴国际机场 -> 中关村软件园 | ¥67.20',
      ]);

      const { record } = await parsePdfDocumentAsync(itinPdf, 'didi-real.pdf');
      expect(record.kind).toBe('itinerary');
      expect(record.totalAmountCents).toBe(14560);
      expect(record.itinerary?.provider).toBe('didi');
      expect(record.itinerary?.routes).toHaveLength(2);

      // Verify async Node CLI path uses pdfjs-dist seamlessly
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-pdfjs-cli-'));
      try {
        fs.writeFileSync(path.join(tmpDir, 'didi-real.pdf'), itinPdf);
        const origLog = console.log;
        const captured: string[] = [];
        console.log = (msg?: unknown) => captured.push(String(msg ?? ''));
        try {
          const code = await runCliAsync(['scan', tmpDir, '--json']);
          expect(code).toBe(0);
          const out = JSON.parse(captured.pop()!) as {
            fileCount: number;
            records: Array<{ kind: string; totalAmountCents: number }>;
          };
          expect(out.fileCount).toBe(1);
          expect(out.records[0]?.kind).toBe('itinerary');
          expect(out.records[0]?.totalAmountCents).toBe(14560);
        } finally {
          console.log = origLog;
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('jsqr real QR-code bitmap decoding into invoice records', () => {
    it('decodes a real 20-digit 数电票 QR bitmap into a verified InvoiceRecord & audits duplicates', () => {
      const qrPayload = '01,32,,25121100000097531024,248.00,20251220,,A7C4';
      const rgba = renderQrToRgba(qrPayload, { moduleSize: 6, quietZone: 4 });

      const res = scanInvoiceQrFromRgba(rgba, 'wechat-shudian.png', {
        buyerName: DEFAULT_COMPANY_PROFILE.companyName,
        buyerTaxId: DEFAULT_COMPANY_PROFILE.taxId,
      });

      expect(res.ok).toBe(true);
      expect(res.qrText).toBe(qrPayload);
      expect(res.decoder).toBe('jsqr');
      expect(res.record).toBeDefined();
      expect(res.record?.format).toBe('qr');
      expect(res.record?.fileName).toBe('wechat-shudian.png');
      expect(res.record?.invoiceNumber).toBe('25121100000097531024');
      expect(res.record?.totalAmountCents).toBe(24800);
      expect(res.record?.issueDate).toBe('2025-12-20');

      // Feed into cross-month duplicate blocker to confirm immediate blocker detection!
      const historyLedger: LedgerEntry[] = [
        {
          key: 'EINV:25121100000097531024',
          invoiceNumber: '25121100000097531024',
          totalAmountCents: 24800,
          sellerName: '北京大董烤鸭店',
          issueDate: '2025-12-20',
          category: 'dining',
          batchName: '2025年11月招待报销',
          claimedAt: '2025-11-30',
        },
      ];
      const audit = auditBatch([res.record!], {
        companyProfile: DEFAULT_COMPANY_PROFILE,
        historyLedger,
        referenceDate: '2025-12-26',
      });
      expect(audit.blockerCount).toBe(1);
      expect(audit.duplicateCount).toBe(1);
    });

    it('detects a small legacy VAT QR code placed in the top-left quadrant of a full 1200x800 invoice screenshot', () => {
      const legacyQr = '01,10,011002300111,88451209,150.00,20251219,09876543211234567890,3B1D';
      const screenshot = renderQrToRgba(legacyQr, {
        moduleSize: 3,
        quietZone: 4,
        canvasWidth: 1200,
        canvasHeight: 800,
        offsetX: 36,
        offsetY: 28,
      });

      const decoded = decodeQrFromRgba(screenshot);
      expect(decoded?.qrText).toBe(legacyQr);

      const res = scanInvoiceQrFromRgba(screenshot, 'wechat-full-screenshot.jpg');
      expect(res.ok).toBe(true);
      expect(res.record?.invoiceCode).toBe('011002300111');
      expect(res.record?.invoiceNumber).toBe('88451209');
      expect(res.record?.totalAmountCents).toBe(15000);
      expect(res.record?.issueDate).toBe('2025-12-19');
    });

    it('returns clear errors on non-invoice QR URLs or blank images, and identifies image MIME/extensions', () => {
      const urlQr = renderQrToRgba('https://example.com/not-a-fapiao');
      const res = scanInvoiceQrFromRgba(urlQr, 'random-qr.png');
      expect(res.ok).toBe(false);
      expect(res.qrText).toBe('https://example.com/not-a-fapiao');
      expect(res.error).toContain('not a valid Chinese invoice QR');

      const blank: RgbaImageData = {
        data: new Uint8ClampedArray(200 * 200 * 4).fill(255),
        width: 200,
        height: 200,
      };
      const blankRes = scanInvoiceQrFromRgba(blank, 'blank.webp');
      expect(blankRes.ok).toBe(false);
      expect(blankRes.error).toContain('No QR code detected');

      expect(isSupportedImageFile('invoice.png')).toBe(true);
      expect(isSupportedImageFile('photo.JPEG')).toBe(true);
      expect(isSupportedImageFile('shot.webp')).toBe(true);
      expect(isSupportedImageFile('unknown', 'image/png')).toBe(true);
      expect(isSupportedImageFile('invoice.pdf', 'application/pdf')).toBe(false);
      expect(isSupportedImageFile('invoice.xml', 'application/xml')).toBe(false);
    });
  });

  describe('detectInitialLang automatic browser language detection', () => {
    it('follows exact priority: URL ?lang=zh|en -> localStorage -> navigator.language', () => {
      // 1. URL query takes highest priority
      expect(
        detectInitialLang({ search: '?lang=en', stored: 'zh', navigatorLanguage: 'zh-CN' }),
      ).toBe('en');
      expect(
        detectInitialLang({ search: '?lang=zh', stored: 'en', navigatorLanguage: 'en-US' }),
      ).toBe('zh');

      // 2. localStorage beats navigator.language when URL lacks ?lang
      expect(
        detectInitialLang({ search: '', stored: 'en', navigatorLanguage: 'zh-CN' }),
      ).toBe('en');
      expect(
        detectInitialLang({ search: '?tab=matcher', stored: 'zh', navigatorLanguage: 'en-GB' }),
      ).toBe('zh');

      // 3. Falls back to navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
      expect(
        detectInitialLang({ search: '', stored: null, navigatorLanguage: 'zh-CN' }),
      ).toBe('zh');
      expect(
        detectInitialLang({ search: '', stored: null, navigatorLanguage: 'ZH-TW' }),
      ).toBe('zh');
      expect(
        detectInitialLang({ search: '', stored: null, navigatorLanguage: 'en-US' }),
      ).toBe('en');
      expect(
        detectInitialLang({ search: '', stored: null, navigatorLanguage: 'ja-JP' }),
      ).toBe('en');
      expect(
        detectInitialLang({ search: '', stored: 'invalid', navigatorLanguage: 'fr-FR' }),
      ).toBe('en');
    });
  });

  describe('Live Zero-Upload Privacy Audit classifier', () => {
    it('reports 0 B uploaded and 0 external requests for same-origin, SW, blob & data resources', () => {
      const origin = 'https://xixihhhh.github.io';
      const summary = summarizePrivacyAudit(
        [
          { name: 'https://xixihhhh.github.io/fapiaodesk/bundle/index.js', transferSize: 120000 },
          { name: 'https://xixihhhh.github.io/fapiaodesk/bundle/pdfjs/pdf.worker.min.mjs', transferSize: 0 },
          { name: 'https://xixihhhh.github.io/fapiaodesk/bundle/pdfjs/cmaps/UniGB-UCS2-H.bcmap', transferSize: 42000 },
          { name: 'blob:https://xixihhhh.github.io/0f1234-abcd', transferSize: 0 },
          { name: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', transferSize: 0 },
        ],
        origin,
      );

      expect(summary.uploadedBytes).toBe(0);
      expect(summary.externalRequests).toBe(0);
      expect(summary.externalUrls).toEqual([]);
      expect(summary.localAssetRequests).toBe(5);
      expect(summary.totalInspectedEntries).toBe(5);
    });

    it('detects external third-party requests immediately if any ever occur', () => {
      const origin = 'https://xixihhhh.github.io';
      const summary = summarizePrivacyAudit(
        [
          { name: 'https://xixihhhh.github.io/fapiaodesk/bundle/index.js', transferSize: 50000 },
          { name: 'https://cdn.thirdparty.example/analytics.js', transferSize: 4096 },
        ],
        origin,
      );

      expect(summary.externalRequests).toBe(1);
      expect(summary.uploadedBytes).toBe(0); // downloading a script does not upload its bytes
      expect(summarizePrivacyAudit([], origin, 37).uploadedBytes).toBe(37);
      expect(summary.externalUrls).toEqual(['https://cdn.thirdparty.example/analytics.js']);
      expect(isLocalOrSameOriginUrl('https://cdn.thirdparty.example/analytics.js', origin)).toBe(false);
      expect(isLocalOrSameOriginUrl('https://xixihhhh.github.io/fapiaodesk/sw.js', origin)).toBe(true);
      expect(formatBytesCompact(0)).toBe('0 B');
      expect(formatBytesCompact(512)).toBe('512 B');
      expect(formatBytesCompact(2048)).toBe('2.0 KB');
      expect(formatBytesCompact(2 * 1024 * 1024)).toBe('2.00 MB');
    });
  });
});
