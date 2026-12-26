import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync } from 'fflate';
import {
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_IMPOSITION_CONFIG,
  type InvoiceRecord,
} from '../src/engine/types.js';
import { centsToChineseUppercase } from '../src/engine/money.js';
import { decodeXmlEntities, parseInvoiceOfd, parsePdfText } from '../src/engine/parsers.js';
import { auditBatch } from '../src/engine/dedup.js';
import { pairItineraries } from '../src/engine/pairing.js';
import { buildImpositionPlan } from '../src/engine/imposition.js';
import { exportFinanceCsv, exportFinanceXlsx, exportImposedA4Pdf } from '../src/engine/export.js';
import { runCli } from '../src/cli.js';

function makeDoc(overrides: Partial<InvoiceRecord>): InvoiceRecord {
  return {
    id: overrides.id ?? 'd1',
    fileName: overrides.fileName ?? 'd1.xml',
    format: overrides.format ?? 'xml',
    kind: overrides.kind ?? 'invoice',
    invoiceNumber: overrides.invoiceNumber ?? '25121100000010000001',
    issueDate: overrides.issueDate ?? '2025-12-10',
    sellerName: overrides.sellerName ?? '测试销方',
    sellerTaxId: overrides.sellerTaxId ?? '91110108MA01TEST01',
    buyerName: overrides.buyerName ?? DEFAULT_COMPANY_PROFILE.companyName,
    buyerTaxId: overrides.buyerTaxId ?? DEFAULT_COMPANY_PROFILE.taxId,
    amountWithoutTaxCents: overrides.amountWithoutTaxCents ?? 10000,
    taxAmountCents: overrides.taxAmountCents ?? 0,
    totalAmountCents: overrides.totalAmountCents ?? 10000,
    itemSummary: overrides.itemSummary ?? '*餐饮服务*餐费',
    category: overrides.category ?? 'dining',
    itinerary: overrides.itinerary,
    selected: overrides.selected ?? true,
    verified: overrides.verified ?? false,
  };
}

describe('deep edge-case resilience & subprocess CLI verification', () => {
  it('handles PBOC Chinese uppercase financial edge cases (万/零/分)', () => {
    expect(centsToChineseUppercase(1000000)).toBe('壹万元整');
    expect(centsToChineseUppercase(10050000)).toBe('壹拾万零伍佰元整');
    expect(centsToChineseUppercase(100000001)).toBe('壹佰万元零壹分');
    expect(centsToChineseUppercase(9)).toBe('玖分');
    expect(centsToChineseUppercase(10)).toBe('壹角整');
    expect(centsToChineseUppercase(101)).toBe('壹元零壹分');
  });

  it('decodes numeric hex, decimal, and named XML entities accurately', () => {
    expect(decodeXmlEntities('A &amp; B &lt;tag&gt; &quot;ok&quot; &#x53D1;&#31080;')).toBe(
      'A & B <tag> "ok" 发票',
    );
  });

  it('throws clear error when OFD archive bytes are corrupted', () => {
    expect(() => parseInvoiceOfd(strToU8('not-a-zip'), 'broken.ofd')).toThrow(/Invalid OFD ZIP archive/);
  });

  it('normalizes full-width/half-width brackets on strict buyer name audit', () => {
    const okDoc = makeDoc({
      id: 'b1',
      buyerName: '北京星河智造科技(北京)有限公司',
    });
    const badDoc = makeDoc({
      id: 'b2',
      invoiceNumber: '25121100000010000002',
      buyerName: '另一家完全不同的公司',
    });
    const profile = {
      ...DEFAULT_COMPANY_PROFILE,
      companyName: '北京星河智造科技（北京）有限公司',
      strictBuyerNameCheck: true,
    };
    const report = auditBatch([okDoc, badDoc], {
      companyProfile: profile,
      historyLedger: [],
      referenceDate: '2025-12-26',
    });
    expect(report.issuesByDocId['b1']).toBeUndefined();
    expect(report.issuesByDocId['b2']?.some((i) => i.code === 'BUYER_NAME_MISMATCH')).toBe(true);
  });

  it('skips buyer tax ID blocking when strictTaxIdCheck is disabled', () => {
    const doc = makeDoc({ id: 'no-tax', buyerTaxId: '' });
    const report = auditBatch([doc], {
      companyProfile: { ...DEFAULT_COMPANY_PROFILE, strictTaxIdCheck: false },
      historyLedger: [],
    });
    expect(report.blockerCount).toBe(0);
  });

  it('parses Amap & 12306 itineraries cleanly from extracted PDF text', () => {
    const amap = parsePdfText(
      `高德打车-电子行程报销单
起止日期：2025-12-05 至 2025-12-07
共 2 笔行程，合计金额：¥100.00 元
1 | 2025-12-05 09:00 | 上海 | 快车 | 虹桥站 -> 陆家嘴 | ¥60.00
2 | 2025-12-07 18:00 | 上海 | 舒适型 | 陆家嘴 -> 虹桥站 | ¥40.00`,
      'amap.pdf',
    );
    expect(amap.record.kind).toBe('itinerary');
    expect(amap.record.itinerary?.provider).toBe('amap');
    expect(amap.record.totalAmountCents).toBe(10000);
    expect(amap.record.itinerary?.routes).toHaveLength(2);
  });

  it('flushes A4 2-up sheet boundary so a paired invoice + itinerary NEVER split across pages', () => {
    // Slot 0 = standalone inv1; next is inv2 + itin2 pair!
    // Putting inv2 into slot 1 of sheet 1 would split it from itin2 on sheet 2 — planner MUST move pair to sheet 2!
    const inv1 = makeDoc({ id: 'inv1', invoiceNumber: '25121100000000000001', totalAmountCents: 10000 });
    const inv2 = makeDoc({
      id: 'inv2',
      invoiceNumber: '25121100000000000002',
      sellerName: '滴滴出行科技有限公司',
      category: 'transport',
      totalAmountCents: 18640,
      amountWithoutTaxCents: 18640,
    });
    const itin2 = makeDoc({
      id: 'itin2',
      kind: 'itinerary',
      format: 'pdf',
      invoiceNumber: 'ITIN-2',
      sellerName: '滴滴出行行程报销单',
      category: 'transport',
      totalAmountCents: 18640,
      amountWithoutTaxCents: 18640,
      itinerary: {
        provider: 'didi',
        providerLabel: '滴滴出行',
        tripCount: 2,
        tripStartDate: '2025-12-09',
        tripEndDate: '2025-12-10',
        routes: [],
      },
    });

    const pairing = pairItineraries([inv1, inv2, itin2]);
    const plan = buildImpositionPlan([inv1, inv2, itin2], DEFAULT_IMPOSITION_CONFIG, pairing);

    expect(plan.sheets).toHaveLength(2);
    expect(plan.sheets[0]?.slots.map((s) => s.document.id)).toEqual(['inv1']);
    expect(plan.sheets[1]?.slots.map((s) => s.document.id)).toEqual(['inv2', 'itin2']);
  });

  it('omits binding holes when bindingMarginMm = 0 and shifts content safely when bindingMarginMm = 22', () => {
    const inv = makeDoc({ id: 'i1' });
    const noBind = buildImpositionPlan([inv], { ...DEFAULT_IMPOSITION_CONFIG, bindingMarginMm: 0 });
    expect(noBind.sheets[0]?.bindingHoles).toHaveLength(0);

    const wideBind = buildImpositionPlan([inv], {
      ...DEFAULT_IMPOSITION_CONFIG,
      bindingMarginMm: 22,
      sealSafetyInsetMm: 4,
    });
    expect(wideBind.sheets[0]?.bindingHoles).toHaveLength(3);
    expect(wideBind.sheets[0]?.slots[0]?.outerBox.x).toBe(22);
    expect(wideBind.sheets[0]?.slots[0]?.contentBox.x).toBe(26);
  });

  it('exports valid empty-batch XLSX, CSV, and 4-up no-cover PDF cleanly without crashing', () => {
    const emptyAudit = auditBatch([], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
    });
    const ctx = {
      records: [],
      companyProfile: DEFAULT_COMPANY_PROFILE,
      auditReport: emptyAudit,
    };

    const xlsx = exportFinanceXlsx(ctx);
    const unzipped = unzipSync(xlsx);
    expect(unzipped['xl/worksheets/sheet1.xml']).toBeDefined();

    const csv = exportFinanceCsv(ctx);
    expect(new TextDecoder().decode(csv)).toContain('零元整');

    const { pdfBytes, pageCount } = exportImposedA4Pdf(ctx, {
      ...DEFAULT_IMPOSITION_CONFIG,
      layout: '4up',
      includeCoverSheet: false,
    });
    expect(pageCount).toBe(1);
    expect(new TextDecoder('latin1').decode(pdfBytes)).toContain('%PDF-1.4');
  });

  it('handles CLI help, version, ledger export/import/clear, and unknown command exit codes', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-ledger-test-'));
    const origLog = console.log;
    const origErr = console.error;
    console.log = () => {};
    console.error = () => {};
    try {
      expect(runCli(['--help'])).toBe(0);
      expect(runCli(['--version'])).toBe(0);
      expect(runCli(['nonexistent-cmd'])).toBe(1);

      const l1 = path.join(tmpDir, 'l1.json');
      const l2 = path.join(tmpDir, 'l2.json');
      expect(runCli(['ledger', 'clear', '--ledger', l1])).toBe(0);
      expect(runCli(['ledger', 'export', l2, '--ledger', l1])).toBe(0);
      expect(runCli(['ledger', 'import', l2, '--ledger', l1])).toBe(0);
    } finally {
      console.log = origLog;
      console.error = origErr;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('executes built dist/cli.js directly via node subprocess cleanly', () => {
    const cliPath = path.resolve('dist/cli.js');
    if (!fs.existsSync(cliPath)) return;
    const out = execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf-8' });
    expect(out.trim()).toBe('0.1.0');
  });
});
