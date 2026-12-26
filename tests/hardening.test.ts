import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PdfPasswordError,
  extractPdfTextWithPdfJs,
  isPdfPasswordError,
} from '../src/engine/pdf-text.js';
import {
  parseDocumentBytesAsync,
  parsePdfDocumentAsync,
} from '../src/engine/parsers.js';
import {
  detectInAppWebView,
  extractClipboardImageFiles,
  extractLaunchQueueFiles,
  isEditableEventTarget,
} from '../web/src/utils/platform.js';

// Standard PDF 1.4 RC4-40 (V=1, R=2) padding string per PDF Reference §3.5.2
const PDF_PW_PADDING = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function md5(chunks: Uint8Array[]): Uint8Array {
  const hash = crypto.createHash('md5');
  for (const c of chunks) hash.update(c);
  return new Uint8Array(hash.digest());
}

function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    const tmp = s[i]!;
    s[i] = s[j]!;
    s[j] = tmp;
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]!) & 0xff;
    const tmp = s[i]!;
    s[i] = s[j]!;
    s[j] = tmp;
    out[k] = data[k]! ^ s[(s[i]! + s[j]!) & 0xff]!;
  }
  return out;
}

function padPassword(pw: string): Uint8Array {
  const raw = new TextEncoder().encode(pw);
  const out = new Uint8Array(32);
  const take = Math.min(32, raw.length);
  out.set(raw.subarray(0, take), 0);
  if (take < 32) out.set(PDF_PW_PADDING.subarray(0, 32 - take), take);
  return out;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toUtf16BeHex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

/**
 * Construct a genuinely RC4-40 (Standard Security Handler V=1, R=2) password-protected PDF
 * containing a real Chinese e-invoice page so `pdfjs-dist` exercises its real `PasswordException`
 * and decryption codepath end-to-end!
 */
function buildRealEncryptedInvoicePdf(userPassword: string): Uint8Array {
  const fileId = Uint8Array.from([
    0x10, 0x21, 0x32, 0x43, 0x54, 0x65, 0x76, 0x87, 0x98, 0xa9, 0xba, 0xcb, 0xdc, 0xed, 0xfe, 0x0f,
  ]);
  const permissions = -4; // Print & extract permitted
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, permissions, true);

  const paddedOwner = padPassword(userPassword);
  const ownerKey = md5([paddedOwner]).subarray(0, 5);
  const oEntry = rc4(ownerKey, padPassword(userPassword));

  const encKey = md5([padPassword(userPassword), oEntry, pBytes, fileId]).subarray(0, 5);
  const uEntry = rc4(encKey, PDF_PW_PADDING);

  // Content stream for object 5 (gen 0)
  const plainStream = new TextEncoder().encode(
    [
      'BT',
      `/F3 11 Tf 1 0 0 1 180 780 Tm <${toUtf16BeHex('电子发票（普通发票）')}> Tj`,
      `/F3 9 Tf 1 0 0 1 280 755 Tm <${toUtf16BeHex('发票号码：25123100000011223344')}> Tj`,
      `/F3 9 Tf 1 0 0 1 280 738 Tm <${toUtf16BeHex('开票日期：2025年12月22日')}> Tj`,
      `/F3 9 Tf 1 0 0 1 32 700 Tm <${toUtf16BeHex('名称：北京星河智造科技有限公司')}> Tj`,
      `/F3 9 Tf 1 0 0 1 300 700 Tm <${toUtf16BeHex('名称：上海全季酒店管理有限公司')}> Tj`,
      `/F3 9 Tf 1 0 0 1 32 682 Tm <${toUtf16BeHex('统一社会信用代码：91110108MA01FAPIAO')}> Tj`,
      `/F3 9 Tf 1 0 0 1 300 682 Tm <${toUtf16BeHex('统一社会信用代码：91310115MA1K88990X')}> Tj`,
      `/F3 9 Tf 1 0 0 1 32 645 Tm <${toUtf16BeHex('*住宿服务*差旅住宿费')}> Tj`,
      `/F3 9 Tf 1 0 0 1 32 615 Tm <${toUtf16BeHex('价税合计（小写）¥528.00')}> Tj`,
      'ET',
    ].join('\n'),
  );

  // Per-object RC4 key for object 5, generation 0
  const obj5Suffix = Uint8Array.from([5, 0, 0, 0, 0]);
  const obj5Key = md5([encKey, obj5Suffix]).subarray(0, 10);
  const encryptedStream = rc4(obj5Key, plainStream);

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let cursor = 0;

  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    cursor += b.length;
  };
  const pushStr = (s: string) => pushBytes(enc.encode(s));

  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

  const writeObj = (num: number, body: string | Uint8Array[]) => {
    offsets[num] = cursor;
    pushStr(`${num} 0 obj\n`);
    if (typeof body === 'string') {
      pushStr(body);
    } else {
      for (const b of body) pushBytes(b);
    }
    pushStr('\nendobj\n');
  };

  writeObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  writeObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  writeObj(
    3,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F3 4 0 R >> >> /Contents 5 0 R >>',
  );
  writeObj(
    4,
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>',
  );
  writeObj(5, [
    enc.encode(`<< /Length ${encryptedStream.length} >>\nstream\n`),
    encryptedStream,
    enc.encode('\nendstream'),
  ]);
  // Per-object RC4 key for object 6 (strings inside CIDSystemInfo must be encrypted per PDF §3.5)
  const obj6Key = md5([encKey, Uint8Array.from([6, 0, 0, 0, 0])]).subarray(0, 10);
  const encRegistryHex = toHex(rc4(obj6Key, enc.encode('Adobe')));
  const encOrderingHex = toHex(rc4(obj6Key, enc.encode('GB1')));

  writeObj(
    6,
    `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry <${encRegistryHex}> /Ordering <${encOrderingHex}> /Supplement 4 >> /FontDescriptor 8 0 R /DW 1000 >>`,
  );
  writeObj(
    7,
    `<< /Filter /Standard /V 1 /R 2 /Length 40 /O <${toHex(oEntry)}> /U <${toHex(uEntry)}> /P ${permissions} >>`,
  );
  writeObj(
    8,
    '<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-250 -250 1000 1000] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 780 /StemV 80 >>',
  );

  const xrefOffset = cursor;
  pushStr(`xref\n0 ${offsets.length}\n`);
  pushStr('0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]!).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R /Encrypt 7 0 R /ID [<${toHex(fileId)}> <${toHex(fileId)}>] >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  const total = new Uint8Array(cursor);
  let pos = 0;
  for (const c of chunks) {
    total.set(c, pos);
    pos += c.length;
  }
  return total;
}

describe('FapiaoDesk Security Hardening: Encrypted PDFs, Clipboard Paste, WebView Guard & launchQueue', () => {
  describe('Encrypted / Password-Protected PDF Support (real pdfjs-dist PasswordException)', () => {
    it('throws NEED_PASSWORD without password, INCORRECT_PASSWORD on wrong password, and parses CJK invoice on right password', async () => {
      const secret = 'fapiao2025';
      const encryptedPdf = buildRealEncryptedInvoicePdf(secret);

      // 1) No password -> PdfPasswordError(NEED_PASSWORD)
      let caughtNoPw: unknown;
      try {
        await parseDocumentBytesAsync(encryptedPdf, 'protected-hotel.pdf');
      } catch (err) {
        caughtNoPw = err;
      }
      expect(isPdfPasswordError(caughtNoPw)).toBe(true);
      expect((caughtNoPw as PdfPasswordError).code).toBe('NEED_PASSWORD');
      expect((caughtNoPw as PdfPasswordError).fileName).toBe('protected-hotel.pdf');

      // 2) Wrong password -> PdfPasswordError(INCORRECT_PASSWORD)
      let caughtWrongPw: unknown;
      try {
        await extractPdfTextWithPdfJs(encryptedPdf, { password: 'wrong-password' });
      } catch (err) {
        caughtWrongPw = err;
      }
      expect(isPdfPasswordError(caughtWrongPw)).toBe(true);
      expect((caughtWrongPw as PdfPasswordError).code).toBe('INCORRECT_PASSWORD');

      // 3) Correct password -> decrypts locally via real pdfjs-dist & extracts structured CJK fields!
      const extracted = await extractPdfTextWithPdfJs(encryptedPdf, { password: secret });
      expect(extracted.engine).toBe('pdfjs-dist');
      expect(extracted.text).toContain('25123100000011223344');

      const { record, detectedFormat } = await parsePdfDocumentAsync(
        encryptedPdf,
        'protected-hotel.pdf',
        { password: secret },
      );
      expect(detectedFormat).toBe('pdf');
      expect(record.kind).toBe('invoice');
      expect(record.invoiceNumber).toBe('25123100000011223344');
      expect(record.issueDate).toBe('2025-12-22');
      expect(record.buyerName).toBe('北京星河智造科技有限公司');
      expect(record.sellerName).toBe('上海全季酒店管理有限公司');
      expect(record.buyerTaxId).toBe('91110108MA01FAPIAO');
      expect(record.totalAmountCents).toBe(52800);
      expect(record.category).toBe('lodging');
    });
  });

  describe('Global Ctrl+V / Cmd+V Clipboard Image Paste Helpers', () => {
    it('ignores paste events targeting <input>, <textarea>, <select>, and contentEditable elements', () => {
      expect(isEditableEventTarget({ tagName: 'INPUT' })).toBe(true);
      expect(isEditableEventTarget({ tagName: 'textarea' })).toBe(true);
      expect(isEditableEventTarget({ tagName: 'SELECT' })).toBe(true);
      expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
      expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: false })).toBe(false);
      expect(isEditableEventTarget({ tagName: 'BODY' })).toBe(false);
      expect(isEditableEventTarget(null)).toBe(false);
    });

    it('extracts clipboard screenshot images and guarantees a scannable image filename', () => {
      const rawPng = new File([new Uint8Array([137, 80, 78, 71])], 'image', {
        type: 'image/png',
      });
      const namedJpg = new File([new Uint8Array([255, 216, 255])], 'wechat-qr.jpg', {
        type: 'image/jpeg',
      });

      const fromItems = extractClipboardImageFiles({
        items: [
          { type: 'text/plain', getAsFile: () => null },
          { type: 'image/png', getAsFile: () => rawPng },
          { type: 'image/jpeg', getAsFile: () => namedJpg },
        ],
      });
      expect(fromItems).toHaveLength(2);
      expect(fromItems[0]?.name).toMatch(/^clipboard-invoice-\d{14}-1\.png$/);
      expect(fromItems[1]?.name).toBe('wechat-qr.jpg');

      // Fallback to clipboardData.files when items is absent
      const fromFiles = extractClipboardImageFiles({
        files: [new File([new Uint8Array([1, 2, 3])], 'shot.webp', { type: 'image/webp' })],
      });
      expect(fromFiles).toHaveLength(1);
      expect(fromFiles[0]?.name).toBe('shot.webp');

      expect(extractClipboardImageFiles(null)).toEqual([]);
    });
  });

  describe('In-App WebView Guard & PWA launchQueue Helpers', () => {
    it('detects WeChat, Xiaohongshu, QQ, Weibo, Lark WebViews and ?webview=1 override', () => {
      expect(detectInAppWebView('Mozilla/5.0 Chrome/131.0', '')).toEqual({
        isInApp: false,
        forcedByQuery: false,
        appKind: null,
      });

      expect(detectInAppWebView('MicroMessenger/8.0.51', '')).toMatchObject({
        isInApp: true,
        appKind: 'wechat',
      });
      expect(detectInAppWebView('XiaoHongShu/8.45', '')).toMatchObject({
        isInApp: true,
        appKind: 'xhs',
      });
      expect(detectInAppWebView('xhs-ios', '')).toMatchObject({
        isInApp: true,
        appKind: 'xhs',
      });
      expect(detectInAppWebView('Mobile QQ/9.0.60', '')).toMatchObject({
        isInApp: true,
        appKind: 'qq',
      });
      expect(detectInAppWebView('Weibo__14.8', '')).toMatchObject({
        isInApp: true,
        appKind: 'weibo',
      });
      expect(detectInAppWebView('Lark/7.26', '')).toMatchObject({
        isInApp: true,
        appKind: 'lark',
      });
      expect(detectInAppWebView('Safari/605.1.15', '?webview=1')).toEqual({
        isInApp: true,
        forcedByQuery: true,
        appKind: 'generic',
      });
    });

    it('extracts launched XML/OFD/PDF/image files from window.launchQueue cleanly', async () => {
      const f1 = new File(['<EInvoice/>'], 'inv.xml', { type: 'application/xml' });
      const f2 = new File(['%PDF-1.4'], 'didi.pdf', { type: 'application/pdf' });
      const files = await extractLaunchQueueFiles({
        files: [
          { getFile: async () => f1 },
          {
            getFile: async () => {
              throw new Error('unreadable');
            },
          },
          { getFile: async () => f2 },
        ],
      });
      expect(files.map((f) => f.name)).toEqual(['inv.xml', 'didi.pdf']);
      expect(await extractLaunchQueueFiles(null)).toEqual([]);
    });
  });
});
