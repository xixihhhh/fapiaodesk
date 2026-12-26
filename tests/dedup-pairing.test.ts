import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPANY_PROFILE,
  type InvoiceRecord,
  type LedgerEntry,
} from '../src/engine/types.js';
import {
  auditBatch,
  createLedgerEntriesFromBatch,
  getCanonicalInvoiceKey,
  mergeLedgerEntries,
} from '../src/engine/dedup.js';
import { pairItineraries } from '../src/engine/pairing.js';

function makeInvoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: overrides.id ?? 'inv-1',
    fileName: overrides.fileName ?? 'inv.xml',
    format: overrides.format ?? 'xml',
    kind: 'invoice',
    invoiceNumber: overrides.invoiceNumber ?? '25121100000010000001',
    invoiceCode: overrides.invoiceCode,
    issueDate: overrides.issueDate ?? '2025-12-10',
    sellerName: overrides.sellerName ?? '北京测试商贸有限公司',
    sellerTaxId: overrides.sellerTaxId ?? '91110108MA01TEST01',
    buyerName: overrides.buyerName ?? DEFAULT_COMPANY_PROFILE.companyName,
    buyerTaxId: overrides.buyerTaxId ?? DEFAULT_COMPANY_PROFILE.taxId,
    amountWithoutTaxCents: overrides.amountWithoutTaxCents ?? 10000,
    taxAmountCents: overrides.taxAmountCents ?? 600,
    totalAmountCents: overrides.totalAmountCents ?? 10600,
    itemSummary: overrides.itemSummary ?? '*餐饮服务*工作餐',
    category: overrides.category ?? 'dining',
    selected: overrides.selected ?? true,
    verified: overrides.verified ?? false,
  };
}

function makeItinerary(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: overrides.id ?? 'itin-1',
    fileName: overrides.fileName ?? 'didi.pdf',
    format: 'pdf',
    kind: 'itinerary',
    invoiceNumber: overrides.invoiceNumber ?? 'ITIN-DIDI-1',
    issueDate: overrides.issueDate ?? '2025-12-04',
    sellerName: overrides.sellerName ?? '滴滴出行行程报销单',
    sellerTaxId: '',
    buyerName: '林致远',
    buyerTaxId: '',
    amountWithoutTaxCents: overrides.totalAmountCents ?? 18640,
    taxAmountCents: 0,
    totalAmountCents: overrides.totalAmountCents ?? 18640,
    itemSummary: '滴滴出行行程单',
    category: 'transport',
    itinerary: overrides.itinerary ?? {
      provider: 'didi',
      providerLabel: '滴滴出行',
      tripCount: 2,
      tripStartDate: '2025-12-03',
      tripEndDate: '2025-12-04',
      routes: [],
    },
    selected: true,
    verified: false,
  };
}

describe('cross-month dedup blocker, compliance auditor & itinerary pairing', () => {
  it('generates distinct canonical keys for 20-digit 数电票 and legacy code+number invoices', () => {
    const einv = makeInvoice({ invoiceNumber: '25121100000010452811' });
    expect(getCanonicalInvoiceKey(einv)).toBe('EINV:25121100000010452811');

    const legacy = makeInvoice({ invoiceCode: '011002300111', invoiceNumber: '12345678' });
    expect(getCanonicalInvoiceKey(legacy)).toBe('LEGACY:011002300111:12345678');
  });

  it('blocks duplicate 20-digit invoices within the same batch', () => {
    const a = makeInvoice({ id: 'a', fileName: 'first.xml', invoiceNumber: '25121100000099990001' });
    const b = makeInvoice({ id: 'b', fileName: 'copy.ofd', format: 'ofd', invoiceNumber: '25121100000099990001' });

    const report = auditBatch([a, b], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
    });

    expect(report.duplicateCount).toBe(1);
    expect(report.blockerDocIds.has('b')).toBe(true);
    expect(report.issuesByDocId['b']?.[0]?.code).toBe('DUPLICATE_IN_BATCH');
  });

  it('blocks cross-month duplicates against local history ledger with exact past batch name & date', () => {
    const ledger: LedgerEntry[] = [
      {
        key: 'EINV:25112000000084910234',
        invoiceNumber: '25112000000084910234',
        totalAmountCents: 32800,
        sellerName: '北京海底捞餐饮管理有限公司',
        issueDate: '2025-11-24',
        category: 'dining',
        batchName: '2025年11月-研发差旅报销',
        claimedAt: '2025-11-28',
      },
    ];
    const reClaim = makeInvoice({
      id: 'dup-nov',
      invoiceNumber: '25112000000084910234',
      totalAmountCents: 32800,
      amountWithoutTaxCents: 30943,
      taxAmountCents: 1857,
    });

    const report = auditBatch([reClaim], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: ledger,
      referenceDate: '2025-12-26',
    });

    expect(report.blockerCount).toBe(1);
    const issue = report.issuesByDocId['dup-nov']?.[0];
    expect(issue?.code).toBe('DUPLICATE_IN_LEDGER');
    expect(issue?.pastClaim?.batchName).toBe('2025年11月-研发差旅报销');
    expect(issue?.pastClaim?.claimedAt).toBe('2025-11-28');
    expect(issue?.detailZh).toContain('2025年11月-研发差旅报销');
  });

  it('blocks wrong or missing buyer tax ID (抬头税号核验)', () => {
    const wrongTax = makeInvoice({
      id: 'wrong-tax',
      buyerTaxId: '91310000MA1K99999X',
      buyerName: '上海旧公司',
    });
    const personal = makeInvoice({
      id: 'personal',
      invoiceNumber: '25121100000010000002',
      buyerTaxId: '',
      buyerName: '个人',
    });

    const report = auditBatch([wrongTax, personal], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
    });

    expect(report.taxMismatchCount).toBe(2);
    expect(report.blockerDocIds.has('wrong-tax')).toBe(true);
    expect(report.blockerDocIds.has('personal')).toBe(true);
  });

  it('flags consecutive-number split anomaly on same seller and date', () => {
    const inv1 = makeInvoice({
      id: 'c1',
      invoiceNumber: '25121100000090241801',
      issueDate: '2025-12-15',
      sellerTaxId: '91110108589102348E',
    });
    const inv2 = makeInvoice({
      id: 'c2',
      invoiceNumber: '25121100000090241802',
      issueDate: '2025-12-15',
      sellerTaxId: '91110108589102348E',
    });

    const report = auditBatch([inv1, inv2], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
      referenceDate: '2025-12-26',
    });

    expect(report.warningCount).toBe(1);
    expect(report.issuesByDocId['c2']?.some((i) => i.code === 'CONSECUTIVE_SPLIT_SUSPECT')).toBe(true);
  });

  it('flags exact integer-cent tax math mismatch, negative red-ink invoice, and stale date', () => {
    const mathBad = makeInvoice({
      id: 'math-bad',
      amountWithoutTaxCents: 10000,
      taxAmountCents: 600,
      totalAmountCents: 10601, // 1 cent off!
    });
    const redInk = makeInvoice({
      id: 'red',
      invoiceNumber: '25121100000010000009',
      amountWithoutTaxCents: -10000,
      taxAmountCents: -600,
      totalAmountCents: -10600,
    });
    const stale = makeInvoice({
      id: 'stale',
      invoiceNumber: '25011100000010000008',
      issueDate: '2025-01-10',
    });

    const report = auditBatch([mathBad, redInk, stale], {
      companyProfile: { ...DEFAULT_COMPANY_PROFILE, maxInvoiceAgeDays: 90 },
      historyLedger: [],
      referenceDate: '2025-12-26',
    });

    expect(report.issuesByDocId['math-bad']?.some((i) => i.code === 'AMOUNT_MATH_MISMATCH')).toBe(true);
    expect(report.issuesByDocId['red']?.some((i) => i.code === 'NEGATIVE_RED_INVOICE')).toBe(true);
    expect(report.issuesByDocId['stale']?.some((i) => i.code === 'STALE_INVOICE_DATE')).toBe(true);
  });

  it('auto-pairs DiDi itinerary with exact-cent transport invoice without double-counting totals', () => {
    const didiInv = makeInvoice({
      id: 'didi-inv',
      sellerName: '滴滴出行科技有限公司',
      category: 'transport',
      issueDate: '2025-12-04',
      amountWithoutTaxCents: 18097,
      taxAmountCents: 543,
      totalAmountCents: 18640,
    });
    const didiItin = makeItinerary({
      id: 'didi-itin',
      totalAmountCents: 18640,
      issueDate: '2025-12-04',
    });

    const pairing = pairItineraries([didiInv, didiItin]);
    expect(pairing.pairedInvoiceIds.has('didi-inv')).toBe(true);
    expect(pairing.invoiceToItinerary['didi-inv']?.id).toBe('didi-itin');
    expect(pairing.unmatchedItineraries).toHaveLength(0);

    const report = auditBatch([didiInv, didiItin], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
      pairing,
      referenceDate: '2025-12-26',
    });
    // Total must equal ¥186.40, NOT ¥372.80!
    expect(report.selectedTotalCents).toBe(18640);
    expect(report.selectedInvoiceCount).toBe(1);
    expect(report.selectedItineraryCount).toBe(1);
    expect(report.warningCount).toBe(0);
  });

  it('flags orphaned itineraries when no matching transport invoice exists', () => {
    const orphan = makeItinerary({ id: 'orphan-1', totalAmountCents: 9999 });
    const report = auditBatch([orphan], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
    });
    expect(report.issuesByDocId['orphan-1']?.some((i) => i.code === 'ORPHANED_ITINERARY')).toBe(true);
  });

  it('creates and deduplicates ledger entries when committing batches', () => {
    const inv1 = makeInvoice({ id: '1', invoiceNumber: '25121100000011111111' });
    const inv2 = makeInvoice({ id: '2', invoiceNumber: '25121100000022222222', selected: false });
    const created = createLedgerEntriesFromBatch([inv1, inv2], 'Dec Batch', '2025-12-26');
    expect(created).toHaveLength(1);
    expect(created[0]?.batchName).toBe('Dec Batch');

    const merged = mergeLedgerEntries(created, created);
    expect(merged).toHaveLength(1);
  });
});
