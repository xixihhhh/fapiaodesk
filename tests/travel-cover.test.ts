import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { runCliAsync } from '../src/cli.js';
import {
  DEFAULT_COMPANY_PROFILE as companyProfile, DEFAULT_IMPOSITION_CONFIG as imposition,
  auditBatch, buildImpositionPlan, buildReimbursementZip, centsToChineseUppercase,
  createDefaultProfileStore, createLedgerEntriesFromBatch, estimateTravelVatCents,
  exportCoverHtml, exportCoverPdf, exportFinanceXlsx, exportImposedA4Pdf, matchBudget,
  pairItineraries, profileForBatch, parseDocumentBytes, parseDocumentBytesAsync, parseInvoiceXml, parsePdfText,
  reimbursementSummary, serializeBackup, toChineseUppercaseRmb, validateAndParseBackup,
  type InvoiceRecord,
} from '../src/index.js';

const fixtures = path.resolve('tests/fixtures/travel');
const bytes = (name: string) => new Uint8Array(fs.readFileSync(path.join(fixtures, name)));
const parse = (name: string) => parseDocumentBytes(bytes(name), name).record;
const railXml = strFromU8(bytes('rail.xml'));
const airXml = strFromU8(bytes('flight.xml'));
const referenceDate = '2026-12-27';
const auditOptions = { companyProfile, referenceDate, historyLedger: [] };
function context(records = [parse('rail.xml'), parse('flight.pdf')]) {
  return { records, companyProfile, generatedDate: referenceDate, auditReport: auditBatch(records, auditOptions) };
}

describe('12306 and air transport electronic invoices', () => {
  it.each(['rail.xml', 'rail.pdf', 'flight.xml', 'flight.pdf'])('reads %s with both parser paths', async name => {
    const r = parse(name);
    const asyncResult = await parseDocumentBytesAsync(bytes(name), name);
    expect(asyncResult.record.travelTicket).toEqual(r.travelTicket);
    expect(r).toMatchObject({
      kind: 'invoice', category: 'transport', selected: true, buyerTaxId: companyProfile.taxId,
      travelTicket: { passengerName: '陆小样', status: 'valid' },
    });
    if (name.startsWith('rail')) {
      expect(r).toMatchObject({
        invoiceNumber: '26110000000000004201', issueDate: '2026-12-02',
        totalAmountCents: 55300, amountWithoutTaxCents: 50734, taxAmountCents: 4566,
        travelTicket: {
          kind: 'rail', trainNumber: 'G115', departureStation: '北京南', arrivalStation: '上海虹桥',
          travelDate: '2026-12-01', fareCents: 55300, deductibleVatCents: 4566, vatSource: 'estimated',
        },
      });
      expect(auditBatch([r], auditOptions).issues.map(i => i.code)).toContain('TRAVEL_VAT_REVIEW');
    } else {
      expect(r).toMatchObject({
        invoiceNumber: '26110000000000004202', issueDate: '2026-12-05',
        totalAmountCents: 68156, amountWithoutTaxCents: 62941, taxAmountCents: 5215,
        travelTicket: {
          kind: 'flight', ticketNumber: '9990000001234', departureStation: '上海虹桥', arrivalStation: '深圳宝安',
          fareCents: 56000, fuelSurchargeCents: 1941, airportFeeCents: 5000, deductibleVatCents: 5215,
          vatSource: 'stated',
          legs: [
            { number: 'MU1234', date: '2026-12-03', departure: '上海虹桥', arrival: '武汉天河', time: '10:00' },
            { number: 'CZ5678', date: '2026-12-04', departure: '武汉天河', arrival: '深圳宝安', time: '13:15' },
          ],
        },
      });
    }
  });

  it('uses integer half-up VAT, excludes airport fees, and respects zero VAT and international tickets', () => {
    expect(estimateTravelVatCents(6)).toBe(0);
    expect(estimateTravelVatCents(7)).toBe(1);
    expect(estimateTravelVatCents(109)).toBe(9);
    expect(() => estimateTravelVatCents(0.1)).toThrow(RangeError);
    // Change the element itself, independent of the checkout's line endings.
    const absent = airXml.replace(/<atr:VatTaxAmount\b[^>]*>[^<]*<\/atr:VatTaxAmount>/, '');
    expect(absent).not.toContain('VatTaxAmount');
    expect(parseInvoiceXml(absent.replace(/\r?\n/g, '\r\n')).record.taxAmountCents).toBe(4784);
    const estimate = parseInvoiceXml(absent).record;
    expect(estimate.travelTicket).toMatchObject({ vatSource: 'estimated', deductibleVatCents: 4784 });
    expect(estimate.taxAmountCents).toBe(estimateTravelVatCents(56000 + 1941));
    expect(parseInvoiceXml(airXml.replace('52.15', '0.00')).record.travelTicket)
      .toMatchObject({ vatSource: 'stated', deductibleVatCents: 0 });
    expect(parseInvoiceXml(absent.replace('</xbrli:xbrl>', '<FlightType>国际</FlightType></xbrli:xbrl>'))
      .record.travelTicket).toMatchObject({ vatSource: 'unavailable', deductibleVatCents: 0 });
  });

  it('handles a compressed rail layout with a masked ID and a flight table with multiple rows', () => {
    const train = parsePdfText([
      '电子发票（铁路电子客票）', '发 票 号 码：26110000000000004201', '北京南站 G115 上海虹桥站',
      '2026年12月1日 09:22 开', '000000********0000 陆小样', '票价：￥1,203.47', '开票日期：2026/12/02',
    ].join('\n')).record;
    expect(train).toMatchObject({
      invoiceNumber: '26110000000000004201', totalAmountCents: 120347, issueDate: '2026-12-02',
      travelTicket: { passengerName: '陆小样', trainNumber: 'G115', travelDate: '2026-12-01' },
    });
    const air = parsePdfText([
      '航空运输电子客票行程单', '客票号：999-0000001234', '乘机人：陆小样',
      '出发地 目的地 航班号 日期 时间', '上海虹桥 武汉天河 MU1234 20261203 10:00',
      '武汉天河 深圳宝安 CZ5678 20261204 13:15', '票价 燃油附加费 机场建设费 合计',
      '560.00 19.41 50.00 681.56',
    ].join('\n')).record;
    expect(air.totalAmountCents).toBe(68156);
    expect(air.travelTicket?.legs).toEqual(parse('flight.xml').travelTicket?.legs);
  });

  it('leaves a regular VAT invoice with rail-related line items in the general parser', () => {
    const result = parseInvoiceXml('<EInvoice><InvoiceNumber>26110000000000001234</InvoiceNumber>'
      + '<ItemName>铁路电子客票代订服务</ItemName><TotalTax-includedAmount>25.00</TotalTax-includedAmount></EInvoice>');
    expect(result.record.travelTicket).toBeUndefined();
  });

  it.each([
    [railXml.replace('>售<', '>退<'), 'refunded'],
    [airXml.replace('正常', '已退票'), 'refunded'],
    [airXml.replace('正常', '已作废'), 'voided'],
    [railXml.replace('</xbrli:xbrl>', '<IsRedInvoice>true</IsRedInvoice></xbrli:xbrl>'), 'voided'],
  ])('excludes cancelled XML %$ from selection, ledger and exports', (input, status) => {
    const r = parseInvoiceXml(input).record;
    expect(r.travelTicket).toMatchObject({ status, deductibleVatCents: 0 });
    expect(r.selected).toBe(false);
    r.selected = true;
    const ctx = context([r]);
    expect(ctx.auditReport.issues.map(i => i.code)).toContain('TRAVEL_TICKET_CANCELLED');
    expect(ctx.auditReport.selectedTotalCents).toBe(0);
    expect(matchBudget([r], { capCents: 99999, mode: 'max-under' }).candidateCount).toBe(0);
    expect(createLedgerEntriesFromBatch([r], 'December')).toHaveLength(0);
    expect(buildImpositionPlan([r], imposition).totalVouchers).toBe(0);
    expect(buildReimbursementZip(ctx).voucherCount).toBe(0);
    expect(reimbursementSummary([r]).totalCents).toBe(0);
  });

  it('prevents claims on missing amounts, void PDF stamps, and refunds imported before or after a sale', () => {
    const base = '铁路电子客票\n发票号码：26110000000000004201\n';
    expect(auditBatch([parsePdfText(base).record], auditOptions).issues.map(i => i.code))
      .toContain('TRAVEL_TICKET_INCOMPLETE');
    expect(parsePdfText(base + '票价：553.00\n作废').record.travelTicket?.status).toBe('voided');
    const refund = parsePdfText(base + '票价：553.00\n票据状态：已退票').record;
    const sale = parse('rail.xml');
    expect(refund.travelTicket?.status).toBe('refunded');
    for (const batch of [[sale, refund], [refund, sale]]) {
      expect(auditBatch(batch, auditOptions).blockerDocIds).toEqual(new Set([sale.id, refund.id]));
    }
  });

  it('deduplicates both formats and picks exactly two eligible tickets within the allowance', () => {
    const records = ['rail.xml', 'flight.pdf', 'rail.pdf', 'flight.xml'].map(parse);
    const report = auditBatch(records, auditOptions);
    expect(report.duplicateCount).toBe(2);
    expect(reimbursementSummary(records, report.blockerDocIds).selectedBlockers).toBe(2);
    for (const r of records) r.selected = !report.blockerDocIds.has(r.id);
    expect(reimbursementSummary(records, report.blockerDocIds).selectedBlockers).toBe(0);
    expect(report.blockerDocIds).toEqual(new Set(records.slice(2).map(r => r.id)));
    const match = matchBudget(records, { mode: 'max-under', capCents: 123456, excludeDocIds: report.blockerDocIds });
    expect(match.solutions[0]).toMatchObject({ totalCents: 123456, exactMatch: true });
    expect(new Set(match.solutions[0]?.invoiceIds)).toEqual(new Set(records.slice(0, 2).map(r => r.id)));
  });

  it('preserves the secondary ticket key when backing up and restoring a previous claim', () => {
    const original = parse('flight.xml');
    const partial = parsePdfText('航空运输电子客票行程单\n电子客票号码：999-0000001234\n合计：681.56').record;
    expect(partial.invoiceNumber).toBe('9990000001234');
    expect(auditBatch([original, partial], auditOptions).duplicateCount).toBe(1);
    const ledger = createLedgerEntriesFromBatch([original, partial], 'November', '2026-11-28');
    expect(ledger).toHaveLength(1);
    const restored = validateAndParseBackup(serializeBackup({ ledger, profileStore: createDefaultProfileStore() }));
    if (!restored.ok) throw new Error(restored.error);
    const report = auditBatch([partial], { ...auditOptions, historyLedger: restored.backup.ledger });
    expect(report.issues.map(i => i.code)).toContain('DUPLICATE_IN_LEDGER');
  });
});

describe('printable reimbursement sheet', () => {
  it.each([
    [0, '零元整'], [1, '壹分'], [50, '伍角整'], [56, '伍角陆分'], [100, '壹元整'],
    [101, '壹元零壹分'], [123456, '壹仟贰佰叁拾肆元伍角陆分'], [149850, '壹仟肆佰玖拾捌元伍角整'],
    [1_000_508, '壹万零伍元零捌分'], [10_100_000, '壹拾万壹仟元整'],
    [10_000_000_101, '壹亿零壹元零壹分'], [10_001_000_000, '壹亿零壹万元整'],
    [100_000_000_000_100, '壹兆零壹元整'], [-105, '负壹元零伍分'],
  ] as const)('converts %i integer cents to %s', (cents, words) => {
    expect(toChineseUppercaseRmb(cents)).toBe(words);
    expect(centsToChineseUppercase(cents)).toBe(words);
  });

  it('rejects non-integral and unsafe cent values', () => {
    for (const n of [0.01, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => toChineseUppercaseRmb(n)).toThrow(RangeError);
    }
  });

  it('counts supporting attachments once and totals only the selected invoices', () => {
    const ctx = context();
    const support: InvoiceRecord = { ...parse('rail.xml'), id: 'support', kind: 'itinerary', travelTicket: undefined,
      itinerary: { provider: 'didi', providerLabel: '滴滴', tripCount: 1, tripStartDate: '2026-12-01', tripEndDate: '2026-12-01', routes: [] } };
    const records = [...ctx.records, support, { ...parse('rail.xml'), selected: false }];
    expect(pairItineraries(records).pairedItineraryIds.size).toBe(0);
    const summary = reimbursementSummary(records);
    expect(summary).toMatchObject({
      totalCents: 123456, netCents: 113675, taxCents: 9781, invoiceCount: 2, attachmentCount: 3,
      uppercase: '壹仟贰佰叁拾肆元伍角陆分', hasEstimatedVat: true,
    });
    expect(summary.categories.find(c => c.key === 'transport')).toMatchObject({ count: 2, grossCents: 123456 });
    expect(reimbursementSummary([])).toMatchObject({ totalCents: 0, uppercase: '零元整' });
  });

  it('keeps demo claimant details off a real cover while respecting configured profiles', () => {
    const store = createDefaultProfileStore();
    const ticket = { ...parse('rail.pdf'), buyerName: '示例商户', buyerTaxId: '91110108MA01TEST01' };
    expect(profileForBatch(store, [{ ...ticket, example: true }])).toMatchObject(companyProfile);
    expect(profileForBatch(store, [ticket])).toMatchObject({
      companyName: ticket.buyerName, taxId: ticket.buyerTaxId, department: '', claimantName: '',
    });
    store.profiles[0]!.claimantName = '自定义报销人';
    expect(profileForBatch(store, [ticket]).claimantName).toBe('自定义报销人');
  });

  it('escapes profile values, prints all signature lines, and uses a self-contained A4 page', () => {
    const html = exportCoverHtml({ ...context(), batchTitle: '差旅 <script>alert(1)</script>',
      companyProfile: { ...companyProfile, claimantName: '陆小样 & 吴小样' } });
    for (const t of [companyProfile.companyName, companyProfile.taxId, companyProfile.department, referenceDate,
      '陆小样 &amp; 吴小样', '&lt;script&gt;', '@page{size:A4 portrait', 'width:15mm', '报销人', '部门审批',
      '财务审核', '票据粘贴处', '壹仟贰佰叁拾肆元伍角陆分', '¥1,234.56', '交通出行', '附件 2 张',
      '¥1,136.75', '¥97.81', '税额按票价估算']) expect(html).toContain(t);
    expect(html).not.toMatch(/<script|https?:|@import|url\(/i);
  });

  it.each(['2up', '4up'] as const)('inserts exactly one A4 cover before %s pages, with matching margins', layout => {
    const ctx = context();
    const config = { ...imposition, layout };
    const pdf = Buffer.from(exportCoverPdf(ctx, config)).toString('latin1');
    expect(pdf).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(pdf).toContain('/Count 1');
    const packet = exportImposedA4Pdf(ctx, config);
    expect(packet.plan.sheets[0]?.bindingStrip.width).toBe(15);
    expect(packet.pageCount).toBe(2);
    expect(exportImposedA4Pdf(ctx, { ...config, includeCoverSheet: false }).pageCount).toBe(1);
  });

  it('exports string-safe numbers, itineraries, fee and VAT cells with cached formulas on the three-sheet workbook', () => {
    const files = unzipSync(exportFinanceXlsx(context()));
    expect(Object.keys(files).filter(k => /worksheets\/sheet\d\.xml$/.test(k))).toHaveLength(3);
    const labels = strFromU8(files['xl/sharedStrings.xml']!);
    for (const item of ['26110000000000004201', '9990000001234', '陆小样', 'G115', 'MU1234 / CZ5678',
      '2026-12-03 / 2026-12-04', '民航发展基金（不可抵扣）', '估算，请核对', '票面']) expect(labels).toContain(item);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
    for (const [col, value] of [['M', '1234.56'], ['V', '1113'], ['W', '19.41'], ['X', '50'], ['Z', '97.81']]) {
      expect(sheet).toContain('<f>SUM(' + col + '2:' + col + '3)</f><v>' + value + '</v>');
    }
  });

  it('exports one copy of each original with the HTML cover and a matching combined PDF, including the opt-out', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-travel-'));
    const args = ['export', fixtures, '--ledger', path.join(tmp, 'empty.json'), '--claimant', '陆小样',
      '--department', '示例部', '--batch-date', referenceDate, '--json'];
    const html = path.join(tmp, 'cover.html');
    const pdf = path.join(tmp, 'cover.pdf');
    const file = path.join(tmp, 'reimbursement.zip');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const xbrl = path.join(tmp, 'issuer.xbrl');
      fs.writeFileSync(xbrl, railXml);
      expect(await runCliAsync(['export', xbrl, '--ledger', path.join(tmp, 'empty.json'), '--cover-html', html])).toBe(0);
      expect(fs.readFileSync(html, 'utf8')).toContain('¥553.00');
      expect(await runCliAsync([...args, '--cap', '0.01', '--zip', file])).toBe(1);
      expect(fs.existsSync(file)).toBe(false);
      expect(await runCliAsync([...args, '--cap', '1234.56', '--cover-html', html,
        '--cover-pdf', pdf, '--zip', file])).toBe(0);
      const zip = unzipSync(fs.readFileSync(file));
      const standalone = fs.readFileSync(html, 'utf8');
      expect(standalone).toBe(strFromU8(zip['00_报销粘贴单.html']!));
      for (const text of ['示例部', '陆小样', referenceDate, '壹仟贰佰叁拾肆元伍角陆分']) expect(standalone).toContain(text);
      expect(fs.readFileSync(pdf, 'latin1')).toContain('/Count 1');
      expect(Buffer.from(zip['02_A4省纸排版打印.pdf']!).toString('latin1')).toContain('/Count 2');
      const originals = Object.keys(zip).filter(k => k.startsWith('03_'));
      expect(originals).toHaveLength(2);
      for (const k of originals) {
        const input = (k.includes('553.00') ? 'rail' : 'flight') + path.extname(k);
        expect(Buffer.from(zip[k]!)).toEqual(Buffer.from(bytes(input)));
      }
      expect(await runCliAsync([...args, '--zip', file, '--no-cover'])).toBe(0);
      const without = unzipSync(fs.readFileSync(file));
      expect(without['00_报销粘贴单.html']).toBeUndefined();
      expect(Buffer.from(without['02_A4省纸排版打印.pdf']!).toString('latin1')).toContain('/Count 1');
    } finally {
      log.mockRestore();
      error.mockRestore();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
