import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { DEFAULT_IMPOSITION_CONFIG } from '../src/engine/types.js';
import { buildRealisticDemoBatch } from '../src/engine/samples.js';
import { pairItineraries } from '../src/engine/pairing.js';
import { auditBatch } from '../src/engine/dedup.js';
import {
  ZIP_PDF_FILENAME,
  ZIP_VOUCHERS_DIR,
  ZIP_XLSX_FILENAME,
  buildReimbursementZip,
  formatVoucherFilename,
  shortenSellerName,
  type OriginalVoucherSource,
} from '../src/engine/reimbursement-zip.js';
import { runCli } from '../src/cli.js';

describe('1-Click Finance Reimbursement Bundle (.zip)', () => {
  it('shortens corporate seller names cleanly and formats deduplicated UTF-8 voucher filenames', () => {
    expect(shortenSellerName('滴滴出行科技有限公司')).toBe('滴滴');
    expect(shortenSellerName('北京星巴克咖啡有限公司望京SOHO店')).toBe('北京星巴克咖啡望京SOH');
    expect(shortenSellerName('上海亚朵酒店管理有限公司张江高科店')).toBe('上海亚朵张江高科店');
    expect(shortenSellerName('非法/名称:*?"<>|测试有限公司')).toBe('非法_名称_测试');

    const used = new Set<string>();
    const sample = {
      issueDate: '2025-12-04',
      category: 'transport' as const,
      kind: 'invoice' as const,
      totalAmountCents: 18640,
      sellerName: '滴滴出行科技有限公司',
      fileName: '02_didi.xml',
      format: 'xml' as const,
    };

    const first = formatVoucherFilename(sample, 'xml', used);
    const second = formatVoucherFilename(sample, 'xml', used);
    expect(first).toBe('2025-12-04_交通_¥186.40_滴滴.xml');
    expect(second).toBe('2025-12-04_交通_¥186.40_滴滴_2.xml');

    const itinName = formatVoucherFilename(
      { ...sample, kind: 'itinerary', fileName: 'didi-itin.pdf', format: 'pdf' },
      'pdf',
      used,
    );
    expect(itinName).toBe('2025-12-04_行程单_¥186.40_滴滴.pdf');
  });

  it('builds a valid Finance Reimbursement ZIP with Excel, A4 PDF, and renamed original vouchers', () => {
    const demo = buildRealisticDemoBatch();
    const pairing = pairItineraries(demo.parsedRecords);
    const audit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });

    const byName = new Map(demo.files.map((f) => [f.fileName, f.bytes]));
    const originalFilesById = new Map<string, OriginalVoucherSource>();
    for (const r of demo.parsedRecords) {
      const bytes = byName.get(r.fileName);
      if (bytes) {
        originalFilesById.set(r.id, { bytes });
      }
    }

    const result = buildReimbursementZip({
      records: demo.parsedRecords,
      companyProfile: demo.companyProfile,
      auditReport: audit,
      pairing,
      impositionConfig: DEFAULT_IMPOSITION_CONFIG,
      originalFilesById,
      batchTitle: '2025年12月 差旅报销',
    });

    // Verify UTF-8 filename flag (0x0800) on ZIP header
    const dv = new DataView(
      result.zipBytes.buffer,
      result.zipBytes.byteOffset,
      result.zipBytes.byteLength,
    );
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint16(6, true) & 0x0800).toBe(0x0800);

    // Unzip & inspect all packaged files
    const unpacked = unzipSync(result.zipBytes);
    const paths = Object.keys(unpacked).sort();

    expect(unpacked[ZIP_XLSX_FILENAME]).toBeDefined();
    expect(unpacked[ZIP_PDF_FILENAME]).toBeDefined();

    // Inner XLSX must itself be a valid OOXML ZIP
    const innerXlsx = unzipSync(unpacked[ZIP_XLSX_FILENAME]!);
    expect(innerXlsx['xl/workbook.xml']).toBeDefined();

    // Inner PDF must be a valid %PDF-1.4 document
    const pdfStr = new TextDecoder('latin1').decode(unpacked[ZIP_PDF_FILENAME]!);
    expect(pdfStr.startsWith('%PDF-1.4\n')).toBe(true);

    // Selected vouchers: 12 clean invoices + 2 paired itineraries = 14 files in 03_原始发票凭证/
    const voucherPaths = paths.filter((p) => p.startsWith(`${ZIP_VOUCHERS_DIR}/`));
    expect(voucherPaths).toHaveLength(14);
    expect(result.voucherCount).toBe(14);
    expect(result.totalClaimCents).toBe(311930);

    // Spot-check clean naming format YYYY-MM-DD_<类别>_¥<金额>_<销方简称>.<ext>
    for (const vp of voucherPaths) {
      const base = vp.slice(ZIP_VOUCHERS_DIR.length + 1);
      expect(base).toMatch(/^\d{4}-\d{2}-\d{2}_[^_]+_¥\d+\.\d{2}_.+\.(?:xml|ofd|pdf)$/);
    }
    expect(voucherPaths.some((p) => p.includes('2025-12-04_交通_¥186.40_') && p.endsWith('.xml'))).toBe(
      true,
    );
    expect(voucherPaths.some((p) => p.includes('2025-12-04_行程单_¥186.40_') && p.endsWith('.pdf'))).toBe(
      true,
    );
  });

  it('executes CLI "fapiaodesk pack --zip" end-to-end with DP budget cap', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-pack-cli-'));
    try {
      const demoDir = path.join(tmpDir, 'invoices');
      const zipOut = path.join(tmpDir, 'finance-bundle.zip');

      const origLog = console.log;
      const captured: string[] = [];
      console.log = (msg?: unknown) => captured.push(String(msg ?? ''));
      try {
        expect(runCli(['demo', demoDir, '--json'])).toBe(0);
        captured.pop();

        expect(
          runCli([
            'pack',
            demoDir,
            '--ledger',
            path.join(demoDir, 'seed-ledger.json'),
            '--buyer-tax-id',
            '91110108MA01FAPIAO',
            '--cap',
            '1500',
            '--zip',
            zipOut,
            '--json',
          ]),
        ).toBe(0);

        const out = JSON.parse(captured.pop()!) as {
          selectedTotalCents: number;
          outputs: { zip: { path: string; bytes: number; entries: string[] } };
        };
        expect(out.selectedTotalCents).toBe(150000);
        expect(fs.existsSync(zipOut)).toBe(true);
        expect(out.outputs.zip.entries).toContain(ZIP_XLSX_FILENAME);
        expect(out.outputs.zip.entries).toContain(ZIP_PDF_FILENAME);

        const unpacked = unzipSync(new Uint8Array(fs.readFileSync(zipOut)));
        expect(Object.keys(unpacked)).toContain(ZIP_XLSX_FILENAME);
        expect(Object.keys(unpacked)).toContain(ZIP_PDF_FILENAME);
        expect(
          Object.keys(unpacked).filter((k) => k.startsWith(`${ZIP_VOUCHERS_DIR}/`)).length,
        ).toBeGreaterThanOrEqual(4);
      } finally {
        console.log = origLog;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
