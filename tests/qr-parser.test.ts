import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  normalizeAndValidateQrDate,
  parseQrBatch,
  parseQrString,
  SAMPLE_QR_STRINGS,
} from '../src/engine/qr-parser.js';
import { auditBatch, getCanonicalInvoiceKey } from '../src/engine/dedup.js';
import { matchBudget } from '../src/engine/knapsack.js';
import { DEFAULT_COMPANY_PROFILE, type LedgerEntry } from '../src/engine/types.js';
import { runCli } from '../src/cli.js';

describe('Chinese invoice QR-string parser & quick-scan importer', () => {
  it('parses 20-digit 数电票 QR string with empty invoiceCode, tax breakdown, and CRC', () => {
    const raw =
      '01,32,,25121100000097531024,248.00,20251220,,a7c4 | 销方=北京大董烤鸭店有限公司 | 明细=*餐饮服务*商务接待餐费 | 税率=6%';
    const res = parseQrString(raw, {
      buyerName: DEFAULT_COMPANY_PROFILE.companyName,
      buyerTaxId: DEFAULT_COMPANY_PROFILE.taxId,
    });

    expect(res.ok).toBe(true);
    expect(res.meta?.isShudianpiao).toBe(true);
    expect(res.meta?.typeCode).toBe('32');
    expect(res.meta?.crcHex).toBe('A7C4');
    expect(res.record).toBeDefined();

    const rec = res.record!;
    expect(rec.format).toBe('qr');
    expect(rec.invoiceNumber).toBe('25121100000097531024');
    expect(rec.invoiceCode).toBeUndefined();
    expect(rec.issueDate).toBe('2025-12-20');
    expect(rec.totalAmountCents).toBe(24800);
    expect(rec.amountWithoutTaxCents + rec.taxAmountCents).toBe(24800);
    expect(rec.taxAmountCents).toBeGreaterThan(0);
    expect(rec.category).toBe('dining');
    expect(rec.sellerName).toBe('北京大董烤鸭店有限公司');
    expect(rec.buyerTaxId).toBe(DEFAULT_COMPANY_PROFILE.taxId);
    expect(getCanonicalInvoiceKey(rec)).toBe('EINV:25121100000097531024');
  });

  it('parses legacy 12-digit code + 8-digit number VAT QR string and computes VAT on pre-tax amount', () => {
    const raw =
      '01,10,011002300111,88451209,150.00,20251219,09876543211234567890,3B1D, | seller=北京首都机场高速 | rate=3% | category=transport';
    const res = parseQrString(raw, {
      buyerName: DEFAULT_COMPANY_PROFILE.companyName,
      buyerTaxId: DEFAULT_COMPANY_PROFILE.taxId,
    });

    expect(res.ok).toBe(true);
    expect(res.meta?.isShudianpiao).toBe(false);
    expect(res.meta?.checkCode).toBe('09876543211234567890');
    expect(res.meta?.crcHex).toBe('3B1D');

    const rec = res.record!;
    expect(rec.invoiceCode).toBe('011002300111');
    expect(rec.invoiceNumber).toBe('88451209');
    expect(rec.issueDate).toBe('2025-12-19');
    expect(rec.amountWithoutTaxCents).toBe(15000);
    expect(rec.taxAmountCents).toBe(450);
    expect(rec.totalAmountCents).toBe(15450);
    expect(rec.category).toBe('transport');
    expect(getCanonicalInvoiceKey(rec)).toBe('LEGACY:011002300111:88451209');
  });

  it('supports full-width Chinese commas and multi-line batch paste ignoring blanks & comments', () => {
    const batchText = [
      '# December scanned receipts',
      '',
      ...SAMPLE_QR_STRINGS,
      '// full-width commas test',
      '01，32，，25121100000055556666，99.50，20251222，，1F2E',
    ].join('\n');

    const res = parseQrBatch(batchText, {
      buyerName: DEFAULT_COMPANY_PROFILE.companyName,
      buyerTaxId: DEFAULT_COMPANY_PROFILE.taxId,
    });

    expect(res.successCount).toBe(4);
    expect(res.errorCount).toBe(0);
    expect(res.records).toHaveLength(4);
    expect(res.records[3]?.totalAmountCents).toBe(9950);
  });

  it('validates calendar dates strictly including leap years', () => {
    expect(normalizeAndValidateQrDate('20240229')).toBe('2024-02-29'); // leap year valid
    expect(normalizeAndValidateQrDate('20250229')).toBeNull(); // non-leap year invalid
    expect(normalizeAndValidateQrDate('20251301')).toBeNull(); // month 13 invalid
    expect(normalizeAndValidateQrDate('20250431')).toBeNull(); // April 31 invalid
    expect(normalizeAndValidateQrDate('20251208')).toBe('2025-12-08');
  });

  it('rejects malformed QR strings (version, invoice number, missing legacy code, bad date, bad amount, bad CRC)', () => {
    // Wrong version
    expect(parseQrString('02,32,,25121100000097531024,100.00,20251220,,A7C4').ok).toBe(false);
    // Too few fields
    expect(parseQrString('01,32,,25121100000097531024').ok).toBe(false);
    // Invalid invoice number length (neither 8 nor 20)
    expect(parseQrString('01,32,,123456789012,100.00,20251220,,A7C4').ok).toBe(false);
    // Legacy 8-digit invoice missing 10/12-digit code
    expect(parseQrString('01,10,,88451209,100.00,20251220,,A7C4').ok).toBe(false);
    // Invalid date
    expect(parseQrString('01,32,,25121100000097531024,100.00,20250230,,A7C4').ok).toBe(false);
    // Invalid amount (>2 decimal places / zero / alpha)
    expect(parseQrString('01,32,,25121100000097531024,100.123,20251220,,A7C4').ok).toBe(false);
    expect(parseQrString('01,32,,25121100000097531024,0.00,20251220,,A7C4').ok).toBe(false);
    expect(parseQrString('01,32,,25121100000097531024,abc,20251220,,A7C4').ok).toBe(false);
    // Invalid non-hex CRC
    expect(parseQrString('01,32,,25121100000097531024,100.00,20251220,,ZZZZ').ok).toBe(false);
    // Invalid non-numeric checkCode
    expect(parseQrString('01,10,011002300111,88451209,100.00,20251220,BADCODE,A7C4').ok).toBe(false);
  });

  it('flags negative red-ink QR invoice with warning while preserving exact negative cents', () => {
    const res = parseQrString('01,32,,25121100000097531099,-128.50,20251220,,BEEF');
    expect(res.ok).toBe(true);
    expect(res.record?.totalAmountCents).toBe(-12850);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it('integrates QR-imported records seamlessly into dedup blocker, DP budget matcher, and CLI qr command', () => {
    const batch = parseQrBatch(
      [
        '01,32,,25121100000011110001,400.00,20251215,,1A2B | 销方=北京餐饮公司 | 税率=6%',
        '01,32,,25121100000011110002,600.00,20251216,,3C4D | 销方=上海酒店集团 | 税率=6%',
        // Duplicate of past ledger entry!
        '01,32,,25112000000084910234,328.00,20251124,,5E6F | 销方=海底捞',
      ].join('\n'),
      {
        buyerName: DEFAULT_COMPANY_PROFILE.companyName,
        buyerTaxId: DEFAULT_COMPANY_PROFILE.taxId,
      },
    );
    expect(batch.successCount).toBe(3);

    const ledger: LedgerEntry[] = [
      {
        key: 'EINV:25112000000084910234',
        invoiceNumber: '25112000000084910234',
        totalAmountCents: 32800,
        sellerName: '海底捞',
        issueDate: '2025-11-24',
        category: 'dining',
        batchName: '2025-11 Batch',
        claimedAt: '2025-11-28',
      },
    ];

    const audit = auditBatch(batch.records, {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: ledger,
      referenceDate: '2025-12-26',
    });
    expect(audit.blockerCount).toBe(1);
    expect(audit.duplicateCount).toBe(1);

    const match = matchBudget(batch.records, {
      capCents: 100000, // ¥1,000 exact = ¥400 + ¥600!
      mode: 'max-under',
      excludeDocIds: audit.blockerDocIds,
    });
    expect(match.solutions[0]?.exactMatch).toBe(true);
    expect(match.solutions[0]?.totalCents).toBe(100000);

    // CLI `qr` subcommand test with a .qr file
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-qr-cli-'));
    const origLog = console.log;
    const captured: string[] = [];
    console.log = (m?: unknown) => captured.push(String(m ?? ''));
    try {
      const qrFile = path.join(tmpDir, 'scans.qr');
      fs.writeFileSync(qrFile, SAMPLE_QR_STRINGS.join('\n'), 'utf-8');
      const code = runCli([
        'qr',
        qrFile,
        '--buyer-tax-id',
        DEFAULT_COMPANY_PROFILE.taxId,
        '--json',
      ]);
      expect(code).toBe(0);
      const parsed = JSON.parse(captured.pop()!) as { successCount: number; errorCount: number };
      expect(parsed.successCount).toBe(3);
      expect(parsed.errorCount).toBe(0);
    } finally {
      console.log = origLog;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
