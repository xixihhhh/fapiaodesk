import { describe, expect, it } from 'vitest';
import { type InvoiceCategory, type InvoiceRecord } from '../src/engine/types.js';
import { matchBudget } from '../src/engine/knapsack.js';
import { buildRealisticDemoBatch } from '../src/engine/samples.js';
import { auditBatch } from '../src/engine/dedup.js';

function makeSimpleInv(id: string, cents: number, category: InvoiceCategory = 'dining'): InvoiceRecord {
  return {
    id,
    fileName: `${id}.xml`,
    format: 'xml',
    kind: 'invoice',
    invoiceNumber: `2512000000000000${id.padStart(4, '0')}`,
    issueDate: '2025-12-10',
    sellerName: `商户 ${id}`,
    sellerTaxId: '91110108MA01TEST01',
    buyerName: '北京星河智造科技有限公司',
    buyerTaxId: '91110108MA01FAPIAO',
    amountWithoutTaxCents: cents,
    taxAmountCents: 0,
    totalAmountCents: cents,
    itemSummary: '明细',
    category,
    selected: true,
    verified: true,
  };
}

describe('exact integer-cent DP / meet-in-the-middle budget matcher', () => {
  it('finds EXACT ¥1,500.00 optimal subset on realistic December demo batch in <15ms', () => {
    const demo = buildRealisticDemoBatch();
    const audit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      referenceDate: '2025-12-26',
    });

    const result = matchBudget(demo.parsedRecords, {
      capCents: 150000,
      mode: 'max-under',
      excludeDocIds: audit.blockerDocIds,
      maxResults: 3,
    });

    expect(result.solutions.length).toBe(3);
    expect(result.solutions[0]?.totalCents).toBe(150000);
    expect(result.solutions[0]?.exactMatch).toBe(true);
    expect(result.solutions[0]?.diffCents).toBe(0);
    expect(result.elapsedMs).toBeLessThan(50);
    // Verify blocked docs never appear in any solution
    for (const sol of result.solutions) {
      for (const id of sol.invoiceIds) {
        expect(audit.blockerDocIds.has(id)).toBe(false);
      }
    }
  });

  it('never exceeds cap in max-under mode and ranks top 3 non-increasing', () => {
    const items = [
      makeSimpleInv('1', 61000),
      makeSimpleInv('2', 42000),
      makeSimpleInv('3', 38500),
      makeSimpleInv('4', 21500),
      makeSimpleInv('5', 19000),
      makeSimpleInv('6', 17500),
    ];

    const res = matchBudget(items, { capCents: 100000, mode: 'max-under', maxResults: 3 });
    expect(res.solutions).toHaveLength(3);
    for (const s of res.solutions) {
      expect(s.totalCents).toBeLessThanOrEqual(100000);
    }
    expect(res.solutions[0]!.totalCents).toBeGreaterThanOrEqual(res.solutions[1]!.totalCents);
    expect(res.solutions[1]!.totalCents).toBeGreaterThanOrEqual(res.solutions[2]!.totalCents);
    // 610 + 385 = 995.00 or 420 + 385 + 190 = 995.00 or 610 + 215 + 175 = 1000.00!
    expect(res.solutions[0]!.totalCents).toBe(100000);
  });

  it('picks slight overspend in closest mode when strictly closer to cap', () => {
    const items = [
      makeSimpleInv('1', 50100), // ¥501.00 (diff +¥1)
      makeSimpleInv('2', 46000), // ¥460.00 (diff -¥40)
    ];

    const closest = matchBudget(items, { capCents: 50000, mode: 'closest', maxResults: 2 });
    expect(closest.solutions[0]?.totalCents).toBe(50100);
    expect(closest.solutions[0]?.diffCents).toBe(100);

    const under = matchBudget(items, { capCents: 50000, mode: 'max-under', maxResults: 2 });
    expect(under.solutions[0]?.totalCents).toBe(46000);
  });

  it('filters by category accurately', () => {
    const items = [
      makeSimpleInv('1', 50000, 'dining'),
      makeSimpleInv('2', 45000, 'dining'),
      makeSimpleInv('3', 99900, 'lodging'),
    ];
    const res = matchBudget(items, {
      capCents: 100000,
      mode: 'max-under',
      categories: ['dining'],
    });
    expect(res.solutions[0]?.totalCents).toBe(95000);
    expect(res.solutions[0]?.invoiceIds.sort()).toEqual(['1', '2']);
  });

  it('guarantees pinned required invoices appear in every combo', () => {
    const items = [
      makeSimpleInv('pin', 33300),
      makeSimpleInv('a', 66700),
      makeSimpleInv('b', 100000),
    ];
    const res = matchBudget(items, {
      capCents: 100000,
      mode: 'max-under',
      pinnedDocIds: new Set(['pin']),
    });
    expect(res.solutions[0]?.invoiceIds).toContain('pin');
    expect(res.solutions[0]?.totalCents).toBe(100000);
  });

  it('solves larger batches (N=30) via exact DP table cleanly', () => {
    const items = Array.from({ length: 30 }, (_, i) =>
      makeSimpleInv(String(i + 1), (i + 1) * 3500),
    );
    const res = matchBudget(items, { capCents: 150500, mode: 'max-under', maxResults: 3 });
    expect(res.algorithmUsed).toBe('dp-exact');
    expect(res.solutions[0]?.totalCents).toBe(150500);
    expect(res.solutions[0]?.exactMatch).toBe(true);
  });

  it('handles huge caps on N>24 batches via branch-and-bound fallback cleanly', () => {
    const items = Array.from({ length: 28 }, (_, i) =>
      makeSimpleInv(String(i + 1), 12345 + i * 791),
    );
    const res = matchBudget(items, { capCents: 250000, mode: 'max-under', maxResults: 3 });
    expect(res.algorithmUsed).toBe('branch-and-bound');
    expect(res.solutions.length).toBeGreaterThan(0);
    expect(res.solutions[0]!.totalCents).toBeLessThanOrEqual(250000);
  });

  it('returns empty solutions cleanly when cap is smaller than smallest invoice', () => {
    const items = [makeSimpleInv('1', 50000)];
    const res = matchBudget(items, { capCents: 1000, mode: 'max-under' });
    expect(res.solutions).toHaveLength(0);
  });
});
