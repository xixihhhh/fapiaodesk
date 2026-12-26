import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMPANY_PROFILE,
  type InvoiceRecord,
} from '../src/engine/types.js';
import {
  POLICY_PRESETS,
  applyPolicyPreset,
  evaluateReimbursementPolicy,
  isPersonalBuyerName,
  isValidCorporateTaxId,
  normalizeReimbursementPolicy,
} from '../src/engine/policy.js';
import { auditBatch } from '../src/engine/dedup.js';
import { buildRealisticDemoBatch } from '../src/engine/samples.js';
import { runCli } from '../src/cli.js';

function makeInvoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  return {
    id: overrides.id ?? 'inv-1',
    fileName: overrides.fileName ?? 'inv.xml',
    format: overrides.format ?? 'xml',
    kind: 'invoice',
    invoiceNumber: overrides.invoiceNumber ?? '25121100000010000001',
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

describe('Enterprise Reimbursement Policy Engine', () => {
  it('blocks cross-year invoices when issue year != target reimbursement year', () => {
    const oldYearInv = makeInvoice({ id: 'old-2024', issueDate: '2024-12-29' });
    const currYearInv = makeInvoice({
      id: 'curr-2025',
      invoiceNumber: '25121100000010000002',
      issueDate: '2025-12-15',
    });

    const policy = applyPolicyPreset('standard', 2025);
    const issues = evaluateReimbursementPolicy([oldYearInv, currYearInv], policy, {
      referenceDate: '2025-12-26',
    });

    const crossYear = issues.filter((i) => i.code === 'CROSS_YEAR_INVOICE');
    expect(crossYear).toHaveLength(1);
    expect(crossYear[0]?.documentId).toBe('old-2024');
    expect(crossYear[0]?.severity).toBe('blocker');
    expect(crossYear[0]?.detailZh).toContain('2024');
    expect(crossYear[0]?.detailZh).toContain('2025');
  });

  it('warns on stale/expired invoices beyond configurable N-day window (90 vs 180 days)', () => {
    const inv120DaysAgo = makeInvoice({
      id: 'stale-120',
      issueDate: '2025-08-20', // 128 days before 2025-12-26
    });

    const standardIssues = evaluateReimbursementPolicy([inv120DaysAgo], POLICY_PRESETS.standard, {
      referenceDate: '2025-12-26',
    });
    expect(standardIssues.some((i) => i.code === 'STALE_INVOICE_DATE')).toBe(false);

    const strictIssues = evaluateReimbursementPolicy([inv120DaysAgo], POLICY_PRESETS.strict, {
      referenceDate: '2025-12-26',
    });
    const stale = strictIssues.find((i) => i.code === 'STALE_INVOICE_DATE');
    expect(stale).toBeDefined();
    expect(stale?.severity).toBe('warning');
    expect(stale?.detailZh).toContain('90 天');
  });

  it('enforces dining / transport / lodging single-item and daily cumulative caps', () => {
    // Two dining invoices on 2025-12-15: ¥280 + ¥180 = ¥460 (under ¥300 single in strict, OVER ¥400 daily!)
    const d1 = makeInvoice({
      id: 'd1',
      issueDate: '2025-12-15',
      category: 'dining',
      totalAmountCents: 28000,
      amountWithoutTaxCents: 26415,
      taxAmountCents: 1585,
    });
    const d2 = makeInvoice({
      id: 'd2',
      invoiceNumber: '25121100000010000002',
      issueDate: '2025-12-15',
      category: 'dining',
      totalAmountCents: 18000,
      amountWithoutTaxCents: 16981,
      taxAmountCents: 1019,
    });
    // Single lodging invoice ¥580 (OVER strict ¥500 single cap, under standard ¥700 cap)
    const h1 = makeInvoice({
      id: 'h1',
      invoiceNumber: '25121100000010000003',
      issueDate: '2025-12-16',
      category: 'lodging',
      totalAmountCents: 58000,
      amountWithoutTaxCents: 54717,
      taxAmountCents: 3283,
    });
    // Single transport invoice ¥553 (OVER strict ¥400 single cap, under standard ¥600 cap)
    const t1 = makeInvoice({
      id: 't1',
      invoiceNumber: '25121100000010000004',
      issueDate: '2025-12-17',
      category: 'transport',
      totalAmountCents: 55300,
      amountWithoutTaxCents: 50734,
      taxAmountCents: 4566,
    });

    // Under standard preset: all pass!
    const std = evaluateReimbursementPolicy([d1, d2, h1, t1], POLICY_PRESETS.standard, {
      referenceDate: '2025-12-26',
    });
    expect(std).toHaveLength(0);

    // Under strict preset: daily dining cap + single lodging cap + single transport cap!
    const strict = evaluateReimbursementPolicy([d1, d2, h1, t1], POLICY_PRESETS.strict, {
      referenceDate: '2025-12-26',
    });
    expect(strict.some((i) => i.code === 'CATEGORY_DAILY_CAP_EXCEEDED' && i.documentId === 'd2')).toBe(
      true,
    );
    expect(strict.some((i) => i.code === 'CATEGORY_SINGLE_CAP_EXCEEDED' && i.documentId === 'h1')).toBe(
      true,
    );
    expect(strict.some((i) => i.code === 'CATEGORY_SINGLE_CAP_EXCEEDED' && i.documentId === 't1')).toBe(
      true,
    );
  });

  it('catches personal buyer names, missing buyer tax IDs, and malformed tax IDs', () => {
    expect(isPersonalBuyerName('个人')).toBe(true);
    expect(isPersonalBuyerName('个人抬头')).toBe(true);
    expect(isPersonalBuyerName('Individual')).toBe(true);
    expect(isPersonalBuyerName('北京星河智造科技有限公司')).toBe(false);
    expect(isValidCorporateTaxId('91110108MA01FAPIAO')).toBe(true);
    expect(isValidCorporateTaxId('12345')).toBe(false);

    const missingTax = makeInvoice({
      id: 'no-tax',
      invoiceNumber: '25121100000010000010',
      buyerTaxId: '',
      buyerName: '个人',
    });
    const badFormat = makeInvoice({
      id: 'bad-fmt',
      invoiceNumber: '25121100000010000050',
      buyerTaxId: 'ABC123',
      buyerName: '某公司',
    });
    const personalNamed = makeInvoice({
      id: 'pers-name',
      invoiceNumber: '25121100000010000090',
      buyerTaxId: '91110108MA01FAPIAO',
      buyerName: '个人',
    });

    const report = auditBatch([missingTax, badFormat, personalNamed], {
      companyProfile: DEFAULT_COMPANY_PROFILE,
      historyLedger: [],
      policy: POLICY_PRESETS.standard,
      referenceDate: '2025-12-26',
    });

    expect(report.blockerCount).toBe(3);
    expect(report.policyViolationCount).toBe(3);
    expect(
      report.issuesByDocId['no-tax']?.some((i) => i.code === 'PERSONAL_OR_MISSING_BUYER_TAX_ID'),
    ).toBe(true);
    expect(
      report.issuesByDocId['bad-fmt']?.some((i) => i.code === 'PERSONAL_OR_MISSING_BUYER_TAX_ID'),
    ).toBe(true);
    expect(
      report.issuesByDocId['pers-name']?.some((i) => i.code === 'PERSONAL_OR_MISSING_BUYER_TAX_ID'),
    ).toBe(true);
  });

  it('normalizes persisted custom policies safely and integrates with CLI --policy strict', () => {
    const normalized = normalizeReimbursementPolicy({
      presetId: 'custom',
      maxInvoiceAgeDays: 45,
      targetYear: 2025,
      categoryCaps: {
        dining: { singleItemCapCents: 20000, dailyCapCents: 35000 },
      },
    });
    expect(normalized.presetId).toBe('custom');
    expect(normalized.maxInvoiceAgeDays).toBe(45);
    expect(normalized.categoryCaps.dining.singleItemCapCents).toBe(20000);
    expect(normalized.categoryCaps.lodging.singleItemCapCents).toBe(70000);

    // Demo batch under strict policy flags Dec 15 dining (¥365 + ¥84 = ¥449 > ¥400 daily, ¥365 > ¥300 single) & ¥553 HSR (> ¥400)
    const demo = buildRealisticDemoBatch();
    const strictAudit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      policy: POLICY_PRESETS.strict,
      referenceDate: '2025-12-26',
    });
    expect(strictAudit.policyViolationCount).toBeGreaterThanOrEqual(3);

    // Verify CLI --policy strict output
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-policy-cli-'));
    try {
      const origLog = console.log;
      const captured: string[] = [];
      console.log = (msg?: unknown) => captured.push(String(msg ?? ''));
      try {
        expect(runCli(['demo', tmpDir, '--json'])).toBe(0);
        captured.pop();

        expect(
          runCli([
            'scan',
            tmpDir,
            '--ledger',
            path.join(tmpDir, 'seed-ledger.json'),
            '--buyer-tax-id',
            '91110108MA01FAPIAO',
            '--policy',
            'strict',
            '--target-year',
            '2025',
            '--reference-date',
            '2025-12-26',
            '--json',
          ]),
        ).toBe(0);
        const scanOut = JSON.parse(captured.pop()!) as {
          summary: { policyViolations: number; policyPreset: string };
        };
        expect(scanOut.summary.policyPreset).toBe('strict');
        expect(scanOut.summary.policyViolations).toBeGreaterThanOrEqual(3);
      } finally {
        console.log = origLog;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
