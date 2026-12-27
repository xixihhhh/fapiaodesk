import { reimbursementSummary } from './cover.js';
import { blockedTravel } from './travel-tickets.js';
import { strToU8, zipSync, zlibSync } from 'fflate';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  type AuditReport,
  type CompanyProfile,
  type ImpositionConfig,
  type ImpositionPlan,
  type ImpositionSheet,
  type ImpositionSlot,
  type InvoiceRecord,
  type PairingResult,
} from './types.js';
import { centsToChineseUppercase, centsToYuan, formatCNY } from './money.js';
import { A4_HEIGHT_MM, A4_WIDTH_MM, buildImpositionPlan, mmToPt } from './imposition.js';
import { pairItineraries } from './pairing.js';

export interface ExportContext {
  records: readonly InvoiceRecord[];
  companyProfile: CompanyProfile;
  auditReport: AuditReport;
  pairing?: PairingResult;
  batchTitle?: string;
  generatedDate?: string;
}

/* ============================================================================
 * 1. UTF-8 BOM CSV Exporter (Excel-safe: preserves 20-digit invoice numbers!)
 * ========================================================================== */

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Generates UTF-8 with BOM CSV so Excel on Windows/macOS opens Chinese text cleanly
 * and preserves 20-digit 数电票 numbers as text (="2511...") without scientific notation.
 */
export function exportFinanceCsv(ctx: ExportContext): Uint8Array {
  const pairing = ctx.pairing ?? pairItineraries(ctx.records);
  const selectedInvoices = ctx.records.filter((r) => r.kind === 'invoice' && r.selected && !blockedTravel(r));

  const headers = [
    '序号',
    '格式',
    '发票号码(20位数电票号)',
    '开票日期',
    '费用分类',
    '销售方名称',
    '销售方税号',
    '购买方名称',
    '购买方税号',
    '项目明细',
    '不含税金额(元)',
    '税额(元)',
    '价税合计(元)',
    '税率',
    '关联行程单',
    '合规审计状态',
    '源文件',
  ];

  const rows: string[][] = [headers];

  selectedInvoices.forEach((inv, idx) => {
    const partner = pairing.invoiceToItinerary[inv.id];
    const issues = ctx.auditReport.issuesByDocId[inv.id] ?? [];
    const status =
      issues.some((i) => i.severity === 'blocker')
        ? `阻断: ${issues.map((i) => i.titleZh).join('; ')}`
        : issues.some((i) => i.severity === 'warning')
          ? `预警: ${issues.map((i) => i.titleZh).join('; ')}`
          : '通过';

    rows.push([
      String(idx + 1),
      inv.format.toUpperCase(),
      // Prefix with tab inside quotes or Excel text formula to prevent 2.51E+19 corruption
      inv.invoiceNumber ? `="${inv.invoiceNumber}"` : '',
      inv.issueDate,
      CATEGORY_META[inv.category].zh,
      inv.sellerName,
      inv.sellerTaxId ? `="${inv.sellerTaxId}"` : '',
      inv.buyerName,
      inv.buyerTaxId ? `="${inv.buyerTaxId}"` : '',
      inv.itemSummary,
      centsToYuan(inv.amountWithoutTaxCents),
      centsToYuan(inv.taxAmountCents),
      centsToYuan(inv.totalAmountCents),
      inv.taxRate ?? '',
      partner ? `${partner.sellerName} (${formatCNY(partner.totalAmountCents)})` : '',
      status,
      inv.fileName,
    ]);
  });

  // Summary row
  const sumWithout = selectedInvoices.reduce((s, i) => s + i.amountWithoutTaxCents, 0);
  const sumTax = selectedInvoices.reduce((s, i) => s + i.taxAmountCents, 0);
  const sumTotal = selectedInvoices.reduce((s, i) => s + i.totalAmountCents, 0);

  rows.push([
    '合计',
    '',
    `共 ${selectedInvoices.length} 张`,
    '',
    '',
    '',
    '',
    ctx.companyProfile.companyName,
    ctx.companyProfile.taxId ? `="${ctx.companyProfile.taxId}"` : '',
    `大写: ${centsToChineseUppercase(sumTotal)}`,
    centsToYuan(sumWithout),
    centsToYuan(sumTax),
    centsToYuan(sumTotal),
    '',
    '',
    ctx.auditReport.blockerCount === 0 ? '全部合规' : `${ctx.auditReport.blockerCount} 项风控待处理`,
    '',
  ]);

  const csvBody = '\uFEFF' + rows.map((row) => row.map(csvEscape).join(',')).join('\r\n') + '\r\n';
  return strToU8(csvBody);
}

/* ============================================================================
 * 2. Real OOXML Multi-Sheet Finance `.xlsx` Exporter (Pure JS via fflate)
 * ========================================================================== */

function xmlEsc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colLetter(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

class SharedStringPool {
  private readonly list: string[] = [];
  private readonly map = new Map<string, number>();

  intern(str: string): number {
    const existing = this.map.get(str);
    if (existing !== undefined) return existing;
    const idx = this.list.length;
    this.list.push(str);
    this.map.set(str, idx);
    return idx;
  }

  toXml(): string {
    const items = this.list
      .map((s) => `<si><t xml:space="preserve">${xmlEsc(s)}</t></si>`)
      .join('');
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.list.length}" uniqueCount="${this.list.length}">${items}</sst>`
    );
  }
}

type CellSpec =
  | { type: 'str'; value: string; style?: number }
  | { type: 'num'; value: number; style?: number }
  | { type: 'formula'; formula: string; cached: number; style?: number };

// Style indices in xl/styles.xml:
// 0: default body text
// 1: dark archival header cell (white bold on #141418)
// 2: currency ¥#,##0.00 right-aligned
// 3: bold summary label (alabaster fill #F0EEE7)
// 4: bold summary currency (alabaster fill #F0EEE7, ¥#,##0.00)
// 5: emerald OK status (#15803D on #F0FDF4)
// 6: vermilion blocker status (#C81E1E on #FEF2F2)
// 7: amber warning status (#B45309 on #FFFBEB)
// 8: percentage 0.0%
// 9: section title bold 13pt
// 10: integer count right-aligned

function buildWorksheetXml(
  pool: SharedStringPool,
  rows: CellSpec[][],
  colWidths: number[],
  options?: { freezeHeaderRow?: boolean; autoFilterCols?: number },
): string {
  const colsXml = colWidths
    .map(
      (w, idx) =>
        `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`,
    )
    .join('');

  const rowsXml = rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = row
        .map((cell, cIdx) => {
          const ref = `${colLetter(cIdx)}${rowNum}`;
          const styleAttr = cell.style !== undefined ? ` s="${cell.style}"` : '';
          if (cell.type === 'str') {
            const sstIdx = pool.intern(cell.value);
            return `<c r="${ref}" t="s"${styleAttr}><v>${sstIdx}</v></c>`;
          }
          if (cell.type === 'num') {
            return `<c r="${ref}"${styleAttr}><v>${cell.value}</v></c>`;
          }
          return `<c r="${ref}"${styleAttr}><f>${xmlEsc(cell.formula)}</f><v>${cell.cached}</v></c>`;
        })
        .join('');
      const ht = rIdx === 0 ? ' ht="24" customHeight="1"' : ' ht="20" customHeight="1"';
      return `<row r="${rowNum}"${ht}>${cellsXml}</row>`;
    })
    .join('');

  const sheetViews = options?.freezeHeaderRow
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const autoFilter =
    options?.autoFilterCols && rows.length > 1
      ? `<autoFilter ref="A1:${colLetter(options.autoFilterCols - 1)}${rows.length}"/>`
      : '';

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    sheetViews +
    `<sheetFormatPr defaultRowHeight="20"/>` +
    `<cols>${colsXml}</cols>` +
    `<sheetData>${rowsXml}</sheetData>` +
    autoFilter +
    `</worksheet>`
  );
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0.00"/>
    <numFmt numFmtId="165" formatCode="0.0%"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="10"/><color rgb="FF0C0C0E"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FF0C0C0E"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FF15803D"/><name val="PingFang SC"/></font>
    <font><b/><sz val="10"/><color rgb="FFC81E1E"/><name val="PingFang SC"/></font>
    <font><b/><sz val="13"/><color rgb="FF0C0C0E"/><name val="PingFang SC"/></font>
  </fonts>
  <fills count="7">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF141418"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0EEE7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0FDF4"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFDFDDD4"/></left>
      <right style="thin"><color rgb="FFDFDDD4"/></right>
      <top style="thin"><color rgb="FFDFDDD4"/></top>
      <bottom style="thin"><color rgb="FFDFDDD4"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="11">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

/**
 * Generate a 100% spec-compliant 3-sheet Finance Excel `.xlsx` workbook:
 * - Sheet 1: 报销明细 (all selected invoices, 20-digit invoice numbers preserved as text, real =SUM formulas!)
 * - Sheet 2: 分类汇总 (category breakdown with real =COUNTIF / =SUMIF formulas + batch claim header + 大写金额!)
 * - Sheet 3: 行程与审计 (paired DiDi/Amap itineraries + full compliance & duplicate audit log!)
 */
export function exportFinanceXlsx(ctx: ExportContext): Uint8Array {
  const pool = new SharedStringPool();
  const pairing = ctx.pairing ?? pairItineraries(ctx.records);
  const selectedInvoices = ctx.records.filter((r) => r.kind === 'invoice' && r.selected && !blockedTravel(r));
  const itineraries = ctx.records.filter((r) => r.kind === 'itinerary');
  const genDate = ctx.generatedDate ?? new Date().toISOString().slice(0, 10);
  const title = ctx.batchTitle ?? '费用报销汇总台账';

  // ---- Sheet 1: 报销明细 ----
  const s1Rows: CellSpec[][] = [
    [
      { type: 'str', value: '序号', style: 1 },
      { type: 'str', value: '格式', style: 1 },
      { type: 'str', value: '发票号码 (20位数电票)', style: 1 },
      { type: 'str', value: '开票日期', style: 1 },
      { type: 'str', value: '费用分类', style: 1 },
      { type: 'str', value: '销售方名称', style: 1 },
      { type: 'str', value: '销售方税号', style: 1 },
      { type: 'str', value: '购买方名称', style: 1 },
      { type: 'str', value: '购买方税号', style: 1 },
      { type: 'str', value: '项目明细', style: 1 },
      { type: 'str', value: '不含税金额', style: 1 },
      { type: 'str', value: '税额', style: 1 },
      { type: 'str', value: '价税合计', style: 1 },
      { type: 'str', value: '关联行程单', style: 1 },
      { type: 'str', value: '审计状态', style: 1 },
      ...['电子客票号', '旅客姓名', '出行日期', '车次或航班', '出发站', '到达站', '票价', '燃油附加费',
        '民航发展基金（不可抵扣）', '其他税费', '可抵扣税额（待核）', '税额来源'].map(value =>
        ({ type: 'str' as const, value, style: 1 })),
    ],
  ];

  let totalWithoutTaxCents = 0;
  let totalTaxCents = 0;
  let totalIncludedCents = 0;

  selectedInvoices.forEach((inv, idx) => {
    totalWithoutTaxCents += inv.amountWithoutTaxCents;
    totalTaxCents += inv.taxAmountCents;
    totalIncludedCents += inv.totalAmountCents;

    const partner = pairing.invoiceToItinerary[inv.id];
    const docIssues = ctx.auditReport.issuesByDocId[inv.id] ?? [];
    const hasBlocker = docIssues.some((i) => i.severity === 'blocker');
    const hasWarning = docIssues.some((i) => i.severity === 'warning');
    const statusLabel = hasBlocker
      ? `阻断 (${docIssues[0]?.titleZh ?? ''})`
      : hasWarning
        ? `预警 (${docIssues[0]?.titleZh ?? ''})`
        : '核验通过';
    const statusStyle = hasBlocker ? 6 : hasWarning ? 7 : 5;

    const travel = inv.travelTicket;
    const joinLegs = (key: 'number' | 'departure' | 'arrival' | 'date') =>
      travel?.legs.map(l => l[key]).join(' / ') || '';
    const info = [travel?.ticketNumber, travel?.passengerName, joinLegs('date') || travel?.travelDate,
      joinLegs('number'), joinLegs('departure'), joinLegs('arrival')];
    s1Rows.push([
      { type: 'num', value: idx + 1, style: 10 },
      { type: 'str', value: inv.format.toUpperCase(), style: 0 },
      { type: 'str', value: inv.invoiceNumber, style: 0 },
      { type: 'str', value: inv.issueDate, style: 0 },
      { type: 'str', value: CATEGORY_META[inv.category].zh, style: 0 },
      { type: 'str', value: inv.sellerName, style: 0 },
      { type: 'str', value: inv.sellerTaxId, style: 0 },
      { type: 'str', value: inv.buyerName, style: 0 },
      { type: 'str', value: inv.buyerTaxId, style: 0 },
      { type: 'str', value: inv.itemSummary, style: 0 },
      { type: 'num', value: Number(centsToYuan(inv.amountWithoutTaxCents)), style: 2 },
      { type: 'num', value: Number(centsToYuan(inv.taxAmountCents)), style: 2 },
      { type: 'num', value: Number(centsToYuan(inv.totalAmountCents)), style: 2 },
      {
        type: 'str',
        value: partner ? `${partner.sellerName} (${partner.itinerary?.tripCount ?? 1}笔)` : '—',
        style: 0,
      },
      { type: 'str', value: statusLabel, style: statusStyle },
      ...info.map(value => ({ type: 'str' as const, value: value ?? '', style: 0 })),
      ...[travel?.fareCents, travel?.fuelSurchargeCents, travel?.airportFeeCents,
        travel?.otherTaxesCents, travel?.deductibleVatCents].map((amount): CellSpec => amount === undefined
          ? { type: 'str', value: '', style: 0 }
          : { type: 'num', value: Number(centsToYuan(amount)), style: 2 }),
      { type: 'str', value: !travel ? '' : travel.vatSource === 'stated' ? '票面'
        : travel.vatSource === 'manual' ? '手工核对' : travel.vatSource === 'estimated' ? '估算，请核对' : '待核对', style: 0 },
    ]);
  });

  const lastDataRow = Math.max(2, selectedInvoices.length + 1);
  const sumFormula = (col: string, cachedCents: number): CellSpec =>
    selectedInvoices.length > 0
      ? {
          type: 'formula',
          formula: `SUM(${col}2:${col}${lastDataRow})`,
          cached: Number(centsToYuan(cachedCents)),
          style: 4,
        }
      : { type: 'num', value: 0, style: 4 };

  s1Rows.push([
    { type: 'str', value: '合计', style: 3 },
    { type: 'str', value: '', style: 3 },
    { type: 'str', value: `共 ${selectedInvoices.length} 张有效票据`, style: 3 },
    { type: 'str', value: '', style: 3 },
    { type: 'str', value: '', style: 3 },
    { type: 'str', value: `大写：${centsToChineseUppercase(totalIncludedCents)}`, style: 3 },
    { type: 'str', value: '', style: 3 },
    { type: 'str', value: ctx.companyProfile.companyName, style: 3 },
    { type: 'str', value: ctx.companyProfile.taxId, style: 3 },
    { type: 'str', value: '', style: 3 },
    sumFormula('K', totalWithoutTaxCents),
    sumFormula('L', totalTaxCents),
    sumFormula('M', totalIncludedCents),
    { type: 'str', value: `已配对 ${pairing.pairedInvoiceIds.size} 份行程单`, style: 3 },
    { type: 'str', value: 'FapiaoDesk 离线校验', style: 5 },
    ...Array.from({ length: 6 }, () => ({ type: 'str' as const, value: '', style: 3 })),
    ...(['fareCents', 'fuelSurchargeCents', 'airportFeeCents', 'otherTaxesCents', 'deductibleVatCents'] as const)
      .map((key, i) => sumFormula(colLetter(21 + i), selectedInvoices.reduce((sum, inv) => sum + (inv.travelTicket?.[key] ?? 0), 0))),
  ]);

  const sheet1Xml = buildWorksheetXml(
    pool,
    s1Rows,
    [7, 8, 25, 13, 12, 28, 22, 26, 22, 30, 14, 12, 14, 22, 16, 26, 16, 26, 20, 24, 24, 14, 14, 25, 14, 22, 18],
    { freezeHeaderRow: true, autoFilterCols: 27 },
  );

  // ---- Sheet 2: 分类汇总 ----
  const s2Rows: CellSpec[][] = [
    [{ type: 'str', value: `${title} · 分类汇总表`, style: 9 }],
    [
      { type: 'str', value: '报销主体', style: 3 },
      { type: 'str', value: ctx.companyProfile.companyName, style: 0 },
      { type: 'str', value: '纳税人识别号', style: 3 },
      { type: 'str', value: ctx.companyProfile.taxId, style: 0 },
      { type: 'str', value: '制表日期', style: 3 },
      { type: 'str', value: genDate, style: 0 },
    ],
    [
      { type: 'str', value: '报销人', style: 3 },
      { type: 'str', value: ctx.companyProfile.claimantName, style: 0 },
      { type: 'str', value: '所属部门', style: 3 },
      { type: 'str', value: ctx.companyProfile.department, style: 0 },
      { type: 'str', value: '人民币大写', style: 3 },
      { type: 'str', value: centsToChineseUppercase(totalIncludedCents), style: 3 },
    ],
    [],
    [
      { type: 'str', value: '费用分类', style: 1 },
      { type: 'str', value: 'Category', style: 1 },
      { type: 'str', value: '票据张数', style: 1 },
      { type: 'str', value: '不含税金额', style: 1 },
      { type: 'str', value: '税额', style: 1 },
      { type: 'str', value: '价税合计', style: 1 },
      { type: 'str', value: '金额占比', style: 1 },
    ],
  ];

  const catStartRow = 6;
  const catEndRow = catStartRow + ALL_CATEGORIES.length - 1;
  const summaryTotalRow = catEndRow + 1;

  ALL_CATEGORIES.forEach((cat, idx) => {
    const rowNum = catStartRow + idx;
    const catLabel = CATEGORY_META[cat].zh;
    const catDocs = selectedInvoices.filter((d) => d.category === cat);
    const catWithout = catDocs.reduce((s, d) => s + d.amountWithoutTaxCents, 0);
    const catTax = catDocs.reduce((s, d) => s + d.taxAmountCents, 0);
    const catTotal = catDocs.reduce((s, d) => s + d.totalAmountCents, 0);
    const share = totalIncludedCents > 0 ? catTotal / totalIncludedCents : 0;

    const rangeE = `'报销明细'!$E$2:$E$${lastDataRow}`;
    const rangeK = `'报销明细'!$K$2:$K$${lastDataRow}`;
    const rangeL = `'报销明细'!$L$2:$L$${lastDataRow}`;
    const rangeM = `'报销明细'!$M$2:$M$${lastDataRow}`;

    s2Rows.push([
      { type: 'str', value: catLabel, style: 0 },
      { type: 'str', value: CATEGORY_META[cat].en, style: 0 },
      selectedInvoices.length > 0
        ? { type: 'formula', formula: `COUNTIF(${rangeE},A${rowNum})`, cached: catDocs.length, style: 10 }
        : { type: 'num', value: 0, style: 10 },
      selectedInvoices.length > 0
        ? {
            type: 'formula',
            formula: `SUMIF(${rangeE},A${rowNum},${rangeK})`,
            cached: Number(centsToYuan(catWithout)),
            style: 2,
          }
        : { type: 'num', value: 0, style: 2 },
      selectedInvoices.length > 0
        ? {
            type: 'formula',
            formula: `SUMIF(${rangeE},A${rowNum},${rangeL})`,
            cached: Number(centsToYuan(catTax)),
            style: 2,
          }
        : { type: 'num', value: 0, style: 2 },
      selectedInvoices.length > 0
        ? {
            type: 'formula',
            formula: `SUMIF(${rangeE},A${rowNum},${rangeM})`,
            cached: Number(centsToYuan(catTotal)),
            style: 2,
          }
        : { type: 'num', value: 0, style: 2 },
      {
        type: 'formula',
        formula: `IF($F$${summaryTotalRow}>0,F${rowNum}/$F$${summaryTotalRow},0)`,
        cached: Number(share.toFixed(4)),
        style: 8,
      },
    ]);
  });

  s2Rows.push([
    { type: 'str', value: '总计 (Total)', style: 3 },
    { type: 'str', value: 'ALL', style: 3 },
    {
      type: 'formula',
      formula: `SUM(C${catStartRow}:C${catEndRow})`,
      cached: selectedInvoices.length,
      style: 3,
    },
    {
      type: 'formula',
      formula: `SUM(D${catStartRow}:D${catEndRow})`,
      cached: Number(centsToYuan(totalWithoutTaxCents)),
      style: 4,
    },
    {
      type: 'formula',
      formula: `SUM(E${catStartRow}:E${catEndRow})`,
      cached: Number(centsToYuan(totalTaxCents)),
      style: 4,
    },
    {
      type: 'formula',
      formula: `SUM(F${catStartRow}:F${catEndRow})`,
      cached: Number(centsToYuan(totalIncludedCents)),
      style: 4,
    },
    {
      type: 'formula',
      formula: `SUM(G${catStartRow}:G${catEndRow})`,
      cached: totalIncludedCents > 0 ? 1 : 0,
      style: 8,
    },
  ]);

  const sheet2Xml = buildWorksheetXml(pool, s2Rows, [18, 26, 14, 22, 16, 26, 14]);

  // ---- Sheet 3: 行程与审计 ----
  const s3Rows: CellSpec[][] = [
    [
      { type: 'str', value: '类型', style: 1 },
      { type: 'str', value: '级别 / 状态', style: 1 },
      { type: 'str', value: '关联票据 / 行程单', style: 1 },
      { type: 'str', value: '发票号码', style: 1 },
      { type: 'str', value: '金额', style: 1 },
      { type: 'str', value: '核验详情', style: 1 },
    ],
  ];

  for (const itin of itineraries) {
    const matchedInv = pairing.itineraryToInvoice[itin.id];
    s3Rows.push([
      { type: 'str', value: '行程单配对', style: 0 },
      { type: 'str', value: matchedInv ? '已自动配对' : '未匹配发票', style: matchedInv ? 5 : 7 },
      { type: 'str', value: itin.fileName, style: 0 },
      { type: 'str', value: matchedInv?.invoiceNumber ?? '—', style: 0 },
      { type: 'num', value: Number(centsToYuan(itin.totalAmountCents)), style: 2 },
      {
        type: 'str',
        value: matchedInv
          ? `与 ${matchedInv.sellerName}（${matchedInv.issueDate}）金额完全一致，拼版时紧邻排布`
          : '当前批次未找到匹配金额的交通发票',
        style: 0,
      },
    ]);
  }

  for (const issue of ctx.auditReport.issues) {
    const doc = ctx.records.find((r) => r.id === issue.documentId);
    s3Rows.push([
      { type: 'str', value: '风控审计', style: 0 },
      {
        type: 'str',
        value: issue.severity === 'blocker' ? '阻断 Blocker' : issue.severity === 'warning' ? '预警 Warning' : '提示 Info',
        style: issue.severity === 'blocker' ? 6 : 7,
      },
      { type: 'str', value: doc?.fileName ?? issue.documentId, style: 0 },
      { type: 'str', value: doc?.invoiceNumber ?? '', style: 0 },
      { type: 'num', value: Number(centsToYuan(doc?.totalAmountCents ?? 0)), style: 2 },
      { type: 'str', value: `${issue.titleZh}：${issue.detailZh}`, style: 0 },
    ]);
  }

  if (s3Rows.length === 1) {
    s3Rows.push([
      { type: 'str', value: '风控审计', style: 0 },
      { type: 'str', value: '全部通过', style: 5 },
      { type: 'str', value: '—', style: 0 },
      { type: 'str', value: '—', style: 0 },
      { type: 'num', value: 0, style: 2 },
      { type: 'str', value: '本批次无重复报销、无税号错误、无孤立行程单', style: 0 },
    ]);
  }

  const sheet3Xml = buildWorksheetXml(pool, s3Rows, [14, 15, 28, 25, 14, 58], {
    freezeHeaderRow: true,
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="报销明细" sheetId="1" r:id="rId1"/>
    <sheet name="分类汇总" sheetId="2" r:id="rId2"/>
    <sheet name="行程与审计" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypesXml),
      '_rels/.rels': strToU8(rootRelsXml),
      'xl/workbook.xml': strToU8(workbookXml),
      'xl/_rels/workbook.xml.rels': strToU8(workbookRelsXml),
      'xl/styles.xml': strToU8(buildStylesXml()),
      'xl/sharedStrings.xml': strToU8(pool.toXml()),
      'xl/worksheets/sheet1.xml': strToU8(sheet1Xml),
      'xl/worksheets/sheet2.xml': strToU8(sheet2Xml),
      'xl/worksheets/sheet3.xml': strToU8(sheet3Xml),
    },
    { level: 6 },
  );
}

/* ============================================================================
 * 3. Real Multi-Page Printable A4 PDF 1.4 Generator (Pure TS, CJK CIDFont!)
 * ========================================================================== */

function toUtf16BeHex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

function pdfAsciiLiteral(text: string): string {
  const safe = text.replace(/[^\x20-\x7e]/g, ' ');
  return '(' + safe.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)') + ')';
}

function fmtNum(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

/**
 * Convert top-down mm Y coordinate into bottom-up PDF points Y coordinate on A4.
 */
function yPt(topDownMm: number): number {
  return mmToPt(A4_HEIGHT_MM - topDownMm);
}

function drawTextCjk(ops: string[], text: string, xMm: number, yTopMm: number, fontSizePt: number, rgb = '0.05 0.05 0.06'): void {
  if (!text) return;
  const x = mmToPt(xMm);
  const y = yPt(yTopMm);
  const isPureAscii = /^[\x20-\x7e]+$/.test(text);
  ops.push(`q ${rgb} rg BT`);
  if (isPureAscii) {
    ops.push(`/F1 ${fmtNum(fontSizePt)} Tf ${fmtNum(x)} ${fmtNum(y)} Td ${pdfAsciiLiteral(text)} Tj`);
  } else {
    ops.push(`/F3 ${fmtNum(fontSizePt)} Tf ${fmtNum(x)} ${fmtNum(y)} Td <${toUtf16BeHex(text)}> Tj`);
  }
  ops.push('ET Q');
}

function drawTextBoldAscii(ops: string[], text: string, xMm: number, yTopMm: number, fontSizePt: number, rgb = '0.05 0.05 0.06'): void {
  if (!text) return;
  ops.push(
    `q ${rgb} rg BT /F2 ${fmtNum(fontSizePt)} Tf ${fmtNum(mmToPt(xMm))} ${fmtNum(yPt(yTopMm))} Td ${pdfAsciiLiteral(text)} Tj ET Q`,
  );
}

function drawRectMm(
  ops: string[],
  xMm: number,
  yTopMm: number,
  wMm: number,
  hMm: number,
  opts: { strokeRgb?: string; fillRgb?: string; lineWidthPt?: number; dash?: string },
): void {
  const x = mmToPt(xMm);
  const yBottom = mmToPt(A4_HEIGHT_MM - (yTopMm + hMm));
  const w = mmToPt(wMm);
  const h = mmToPt(hMm);
  ops.push('q');
  if (opts.lineWidthPt !== undefined) ops.push(`${fmtNum(opts.lineWidthPt)} w`);
  if (opts.dash) ops.push(`[${opts.dash}] 0 d`);
  if (opts.fillRgb) ops.push(`${opts.fillRgb} rg`);
  if (opts.strokeRgb) ops.push(`${opts.strokeRgb} RG`);
  const cmd = opts.fillRgb && opts.strokeRgb ? 'B' : opts.fillRgb ? 'f' : 'S';
  ops.push(`${fmtNum(x)} ${fmtNum(yBottom)} ${fmtNum(w)} ${fmtNum(h)} re ${cmd}`);
  ops.push('Q');
}

function drawLineMm(
  ops: string[],
  x1Mm: number,
  y1Mm: number,
  x2Mm: number,
  y2Mm: number,
  opts: { strokeRgb?: string; lineWidthPt?: number; dash?: string },
): void {
  ops.push('q');
  ops.push(`${fmtNum(opts.lineWidthPt ?? 0.6)} w`);
  if (opts.dash) ops.push(`[${opts.dash}] 0 d`);
  ops.push(`${opts.strokeRgb ?? '0.65 0.63 0.58'} RG`);
  ops.push(
    `${fmtNum(mmToPt(x1Mm))} ${fmtNum(yPt(y1Mm))} m ${fmtNum(mmToPt(x2Mm))} ${fmtNum(yPt(y2Mm))} l S`,
  );
  ops.push('Q');
}

function drawCircleMm(
  ops: string[],
  cxMm: number,
  cyMm: number,
  rxMm: number,
  ryMm: number,
  strokeRgb: string,
  lineWidthPt = 0.8,
): void {
  // 4-segment cubic Bezier approximation of ellipse (kappa = 0.55228475)
  const k = 0.55228475;
  const cx = mmToPt(cxMm);
  const cy = yPt(cyMm);
  const rx = mmToPt(rxMm);
  const ry = mmToPt(ryMm);
  const kx = rx * k;
  const ky = ry * k;
  ops.push('q');
  ops.push(`${fmtNum(lineWidthPt)} w ${strokeRgb} RG`);
  ops.push(`${fmtNum(cx + rx)} ${fmtNum(cy)} m`);
  ops.push(`${fmtNum(cx + rx)} ${fmtNum(cy + ky)} ${fmtNum(cx + kx)} ${fmtNum(cy + ry)} ${fmtNum(cx)} ${fmtNum(cy + ry)} c`);
  ops.push(`${fmtNum(cx - kx)} ${fmtNum(cy + ry)} ${fmtNum(cx - rx)} ${fmtNum(cy + ky)} ${fmtNum(cx - rx)} ${fmtNum(cy)} c`);
  ops.push(`${fmtNum(cx - rx)} ${fmtNum(cy - ky)} ${fmtNum(cx - kx)} ${fmtNum(cy - ry)} ${fmtNum(cx)} ${fmtNum(cy - ry)} c`);
  ops.push(`${fmtNum(cx + kx)} ${fmtNum(cy - ry)} ${fmtNum(cx + rx)} ${fmtNum(cy - ky)} ${fmtNum(cx + rx)} ${fmtNum(cy)} c S`);
  ops.push('Q');
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, Math.max(1, maxChars - 1)) + '…';
}

function renderCoverPageStream(ctx: ExportContext, plan: ImpositionPlan): string {
  const ops: string[] = [];
  const genDate = ctx.generatedDate ?? new Date().toISOString().slice(0, 10);
  const summary = reimbursementSummary(ctx.records, ctx.auditReport.blockerDocIds);
  const margin = Math.max(18, plan.config.bindingMarginMm + 4);
  const rightX = A4_WIDTH_MM - 14;
  const contentW = rightX - margin;

  // Binding strip
  if (plan.config.bindingMarginMm > 0) {
    drawRectMm(ops, 0, 0, plan.config.bindingMarginMm, A4_HEIGHT_MM, {
      fillRgb: '0.96 0.955 0.94',
    });
    drawLineMm(ops, plan.config.bindingMarginMm, 0, plan.config.bindingMarginMm, A4_HEIGHT_MM, {
      strokeRgb: '0.78 0.76 0.72',
      lineWidthPt: 0.6,
      dash: '3 3',
    });
    if (plan.config.showBindingHoles && plan.config.bindingMarginMm >= 8) {
      const hx = plan.config.bindingMarginMm / 2;
      for (const cy of [A4_HEIGHT_MM / 2 - 80, A4_HEIGHT_MM / 2, A4_HEIGHT_MM / 2 + 80]) {
        drawCircleMm(ops, hx, cy, 2.6, 2.6, '0.55 0.53 0.50', 0.7);
      }
    }
  }

  // Title block
  drawTextCjk(ops, plan.config.batchTitle || '费用报销汇总封面单', margin, 26, 17, '0.05 0.05 0.06');
  drawTextBoldAscii(ops, 'FAPIAODESK ARCHIVAL REIMBURSEMENT COVER SHEET', margin, 32, 8, '0.45 0.43 0.39');
  drawLineMm(ops, margin, 35, rightX, 35, { strokeRgb: '0.78 0.12 0.12', lineWidthPt: 1.4 });
  drawLineMm(ops, margin, 36.4, rightX, 36.4, { strokeRgb: '0.78 0.12 0.12', lineWidthPt: 0.5 });

  // Company & Claimant box
  drawRectMm(ops, margin, 42, contentW, 28, {
    strokeRgb: '0.84 0.83 0.79',
    fillRgb: '0.985 0.983 0.975',
    lineWidthPt: 0.7,
  });
  drawTextCjk(ops, `报销单位：${ctx.companyProfile.companyName}`, margin + 4, 49, 9.5);
  drawTextCjk(ops, `纳税人识别号：${ctx.companyProfile.taxId}`, margin + 4, 56, 9);
  drawTextCjk(
    ops,
    `报销人：${ctx.companyProfile.claimantName}   部门：${ctx.companyProfile.department}   制单日期：${genDate}`,
    margin + 4,
    63.5,
    9,
    '0.32 0.31 0.29',
  );

  // Total Amount Highlight Box
  drawRectMm(ops, margin, 76, contentW, 24, {
    strokeRgb: '0.08 0.08 0.09',
    fillRgb: '1 1 1',
    lineWidthPt: 1.0,
  });
  drawTextCjk(ops, '本次报销总金额（小写）', margin + 5, 84, 9, '0.42 0.40 0.37');
  drawTextCjk(ops, formatCNY(plan.totalClaimCents), margin + 5, 93, 14, '0.05 0.05 0.06');
  drawTextCjk(
    ops,
    `人民币大写：${centsToChineseUppercase(plan.totalClaimCents)}`,
    margin + 66,
    86,
    10.5,
    '0.78 0.12 0.12',
  );
  drawTextCjk(
    ops,
    `附件 ${summary.attachmentCount} 张，含发票 ${plan.totalInvoices} 张、配套行程单 ${plan.totalItineraries} 份`,
    margin + 66,
    94,
    8.5,
    '0.32 0.31 0.29',
  );

  // Category Breakdown Table
  let y = 112;
  drawTextCjk(ops, '一、费用分类明细汇总', margin, y, 10.5);
  y += 5;
  drawRectMm(ops, margin, y, contentW, 8, { fillRgb: '0.08 0.08 0.10' });
  drawTextCjk(ops, '费用类别', margin + 4, y + 5.5, 8.5, '1 1 1');
  drawTextCjk(ops, '张数', margin + 58, y + 5.5, 8.5, '1 1 1');
  drawTextCjk(ops, '不含税金额', margin + 84, y + 5.5, 8.5, '1 1 1');
  drawTextCjk(ops, '税额', margin + 118, y + 5.5, 8.5, '1 1 1');
  drawTextCjk(ops, '价税合计', margin + 144, y + 5.5, 8.5, '1 1 1');
  y += 8;

  for (const { key: cat, count, netCents: wSum, taxCents: tSum, grossCents: tot } of summary.categories) {

    drawRectMm(ops, margin, y, contentW, 8, {
      strokeRgb: '0.88 0.87 0.84',
      fillRgb: count > 0 ? '1 1 1' : '0.985 0.983 0.98',
      lineWidthPt: 0.4,
    });
    drawTextCjk(ops, `${CATEGORY_META[cat].zh} (${CATEGORY_META[cat].shortEn})`, margin + 4, y + 5.5, 8.5);
    drawTextBoldAscii(ops, String(count), margin + 60, y + 5.5, 8.5);
    drawTextBoldAscii(ops, formatCNY(wSum), margin + 84, y + 5.5, 8.5, '0.32 0.31 0.29');
    drawTextBoldAscii(ops, formatCNY(tSum), margin + 118, y + 5.5, 8.5, '0.32 0.31 0.29');
    drawTextBoldAscii(ops, formatCNY(tot), margin + 144, y + 5.5, 8.5);
    y += 8;
  }

  // Audit Compliance Stamp
  y += 10;
  const auditOk = summary.selectedBlockers === 0;
  drawRectMm(ops, margin, y, contentW, 18, {
    strokeRgb: auditOk ? '0.08 0.50 0.24' : '0.78 0.12 0.12',
    fillRgb: auditOk ? '0.94 0.99 0.955' : '0.995 0.95 0.95',
    lineWidthPt: 0.8,
  });
  drawTextCjk(
    ops,
    auditOk
      ? '已选票据未发现阻断项'
      : `已选票据中有 ${summary.selectedBlockers} 张需要核对，请检查报销清单。`,
    margin + 5,
    y + 7.5,
    9,
    auditOk ? '0.08 0.50 0.24' : '0.78 0.12 0.12',
  );
  drawTextCjk(
    ops,
    summary.hasEstimatedVat ? '部分客票税额按票价估算，报销前请核对票面税额。' : '请核对票据原件、金额和附件张数。',
    margin + 5,
    y + 13.8,
    8,
    '0.42 0.40 0.37',
  );

  drawRectMm(ops, margin, 209, contentW, 40, { strokeRgb: '0.73 0.72 0.70', lineWidthPt: 0.5 });
  drawTextCjk(ops, '票据粘贴处', margin + contentW / 2 - 9, 230, 10, '0.52 0.50 0.47');

  // Approval Signature Lines at Bottom
  const sigY = 258;
  drawLineMm(ops, margin, sigY, rightX, sigY, { strokeRgb: '0.84 0.83 0.79', lineWidthPt: 0.6 });
  for (const [index, label] of ['报销人签字', '部门审批', '财务审核'].entries()) {
    const start = margin + index * contentW / 3;
    drawTextCjk(ops, label, start, sigY + 10, 9);
    drawLineMm(ops, start + 18, sigY + 11, start + contentW / 3 - 5, sigY + 11,
      { strokeRgb: '0.45 0.44 0.43', lineWidthPt: 0.5 });
  }

  drawTextBoldAscii(ops, 'FapiaoDesk Cover · Page 1', margin, 287, 7.5, '0.52 0.50 0.47');
  return ops.join('\n');
}

function renderVoucherSlot(ops: string[], slot: ImpositionSlot, compact: boolean): void {
  const { outerBox, contentBox, document: doc } = slot;

  // Outer cell frame (subtle archival border)
  drawRectMm(ops, outerBox.x, outerBox.y, outerBox.width, outerBox.height, {
    strokeRgb: '0.86 0.85 0.81',
    fillRgb: '1 1 1',
    lineWidthPt: 0.45,
  });

  // Safe inner box protecting electronic seals from edge clipping
  const x = contentBox.x;
  const y = contentBox.y;
  const w = contentBox.width;
  const h = contentBox.height;

  const isItinerary = doc.kind === 'itinerary';
  const accentRgb = isItinerary ? '0.12 0.35 0.55' : '0.78 0.12 0.12'; // Vermilion #C81E1E for official invoice, ink slate for itinerary

  drawRectMm(ops, x, y, w, h, {
    strokeRgb: accentRgb,
    lineWidthPt: 0.85,
  });

  const titleSize = compact ? 9.5 : 12.5;
  const bodySize = compact ? 6.8 : 8.5;
  const smallSize = compact ? 6.0 : 7.5;

  if (isItinerary) {
    // Ride-hailing / 12306 Itinerary Voucher
    drawTextCjk(ops, `${doc.itinerary?.providerLabel ?? '出行'} · 电子行程报销单`, x + 4, y + (compact ? 7 : 9), titleSize, '0.05 0.05 0.06');
    drawTextBoldAscii(
      ops,
      `PAIRED ITINERARY · ${formatCNY(doc.totalAmountCents)}`,
      x + w - (compact ? 42 : 58),
      y + (compact ? 7 : 9),
      smallSize,
      '0.08 0.50 0.24',
    );
    drawLineMm(ops, x + 3, y + (compact ? 10.5 : 13), x + w - 3, y + (compact ? 10.5 : 13), {
      strokeRgb: '0.80 0.79 0.75',
      lineWidthPt: 0.6,
    });

    const infoY = y + (compact ? 16 : 20);
    drawTextCjk(
      ops,
      `起止日期：${doc.itinerary?.tripStartDate ?? doc.issueDate} 至 ${doc.itinerary?.tripEndDate ?? doc.issueDate}   共 ${doc.itinerary?.tripCount ?? 1} 笔行程   合计：${formatCNY(doc.totalAmountCents)}`,
      x + 4,
      infoY,
      bodySize,
    );

    // Table header
    const thY = infoY + (compact ? 5 : 7);
    drawRectMm(ops, x + 3, thY, w - 6, compact ? 5.5 : 6.5, { fillRgb: '0.94 0.935 0.915' });
    drawTextCjk(ops, '日期', x + 5, thY + (compact ? 4 : 4.6), smallSize, '0.25 0.24 0.22');
    drawTextCjk(ops, '起止路线 (起点 -> 终点)', x + (compact ? 22 : 34), thY + (compact ? 4 : 4.6), smallSize, '0.25 0.24 0.22');
    drawTextCjk(ops, '金额', x + w - (compact ? 18 : 24), thY + (compact ? 4 : 4.6), smallSize, '0.25 0.24 0.22');

    const routes = doc.itinerary?.routes ?? [];
    const maxRoutes = compact ? 6 : 9;
    let ry = thY + (compact ? 10 : 12);
    const stepY = compact ? 6.2 : 8.2;

    routes.slice(0, maxRoutes).forEach((rt) => {
      drawTextBoldAscii(ops, rt.date, x + 5, ry, smallSize, '0.35 0.34 0.31');
      drawTextCjk(
        ops,
        truncateText(`${rt.from} -> ${rt.to}`, compact ? 22 : 42),
        x + (compact ? 22 : 34),
        ry,
        smallSize,
      );
      drawTextBoldAscii(ops, formatCNY(rt.amountCents), x + w - (compact ? 18 : 24), ry, smallSize);
      drawLineMm(ops, x + 3, ry + 2, x + w - 3, ry + 2, {
        strokeRgb: '0.92 0.91 0.89',
        lineWidthPt: 0.35,
      });
      ry += stepY;
    });

    drawTextCjk(
      ops,
      `源文件：${truncateText(doc.fileName, compact ? 28 : 54)} · 紧邻关联发票排布`,
      x + 4,
      y + h - 4,
      smallSize,
      '0.48 0.46 0.43',
    );
    return;
  }

  // Official Chinese Digital Invoice Voucher (数电票)
  // Header Title + Double Vermilion Rule
  const headerCenterX = x + w / 2;
  drawTextCjk(
    ops,
    doc.invoiceTypeLabel || '电子发票（普通发票）',
    headerCenterX - (doc.invoiceTypeLabel?.length ?? 10) * titleSize * 25.4 / 144,
    y + (compact ? 8 : 11),
    titleSize,
    '0.78 0.12 0.12',
  );
  drawLineMm(ops, headerCenterX - (compact ? 20 : 32), y + (compact ? 10 : 13.2), headerCenterX + (compact ? 20 : 32), y + (compact ? 10 : 13.2), {
    strokeRgb: '0.78 0.12 0.12',
    lineWidthPt: 0.9,
  });
  drawLineMm(ops, headerCenterX - (compact ? 20 : 32), y + (compact ? 11 : 14.3), headerCenterX + (compact ? 20 : 32), y + (compact ? 11 : 14.3), {
    strokeRgb: '0.78 0.12 0.12',
    lineWidthPt: 0.4,
  });

  // Travel summaries are internal references. The matching original stays in the finance ZIP.
  if (!doc.travelTicket) {
    const sealCx = x + w - (compact ? 14 : 20);
    const sealCy = y + (compact ? 7.2 : 9.4);
    drawCircleMm(ops, sealCx, sealCy, compact ? 6.8 : 9.8, compact ? 3.9 : 5.4, '0.78 0.12 0.12', 0.9);
    drawCircleMm(ops, sealCx, sealCy, compact ? 5.9 : 8.6, compact ? 3.2 : 4.5, '0.78 0.12 0.12', 0.35);
    drawTextCjk(ops, '监制章', sealCx - (compact ? 4.2 : 5.2), sealCy + 1.2, compact ? 5.0 : 6.4, '0.78 0.12 0.12');
  }

  // Top-left metadata: Invoice Number & Issue Date
  drawTextCjk(ops, `发票号码：`, x + 3.5, y + (compact ? 16.5 : 21), smallSize, '0.45 0.43 0.40');
  drawTextBoldAscii(ops, doc.invoiceNumber || '—', x + (compact ? 16 : 20), y + (compact ? 16.5 : 21), smallSize);
  drawTextCjk(ops, `开票日期：${doc.issueDate}`, x + w - (compact ? 36 : 48), y + (compact ? 16.5 : 21), smallSize, '0.32 0.31 0.29');

  // Buyer & Seller two-column box
  const partyY = y + (compact ? 19.5 : 24.5);
  const partyH = compact ? 20 : 24;
  drawRectMm(ops, x + 3, partyY, w - 6, partyH, {
    strokeRgb: '0.78 0.12 0.12',
    lineWidthPt: 0.5,
  });
  drawLineMm(ops, x + w / 2, partyY, x + w / 2, partyY + partyH, {
    strokeRgb: '0.78 0.12 0.12',
    lineWidthPt: 0.5,
  });

  const maxPartyChars = compact ? 14 : 24;
  drawTextCjk(ops, '购买方信息', x + 5, partyY + 5, smallSize, '0.78 0.12 0.12');
  drawTextCjk(ops, truncateText(doc.buyerName || '—', maxPartyChars), x + 5, partyY + (compact ? 11 : 12.5), bodySize);
  drawTextBoldAscii(ops, doc.buyerTaxId || '—', x + 5, partyY + (compact ? 16.5 : 19.5), smallSize, '0.35 0.34 0.31');

  drawTextCjk(ops, '销售方信息', x + w / 2 + 3, partyY + 5, smallSize, '0.78 0.12 0.12');
  drawTextCjk(ops, truncateText(doc.sellerName, maxPartyChars), x + w / 2 + 3, partyY + (compact ? 11 : 12.5), bodySize);
  drawTextBoldAscii(ops, doc.sellerTaxId || '—', x + w / 2 + 3, partyY + (compact ? 16.5 : 19.5), smallSize, '0.35 0.34 0.31');

  // Line Item Box
  const itemY = partyY + partyH + (compact ? 2.5 : 3.5);
  const itemH = compact ? 24 : 30;
  drawRectMm(ops, x + 3, itemY, w - 6, itemH, {
    strokeRgb: '0.82 0.81 0.77',
    lineWidthPt: 0.5,
  });
  drawRectMm(ops, x + 3, itemY, w - 6, compact ? 5.5 : 7, { fillRgb: '0.96 0.955 0.94' });
  drawTextCjk(ops, '项目名称 / 费用分类', x + 5, itemY + (compact ? 4 : 5), smallSize, '0.40 0.38 0.35');
  drawTextCjk(ops, '不含税金额', x + w - (compact ? 36 : 56), itemY + (compact ? 4 : 5), smallSize, '0.40 0.38 0.35');
  drawTextCjk(ops, '税额', x + w - (compact ? 16 : 26), itemY + (compact ? 4 : 5), smallSize, '0.40 0.38 0.35');

  drawTextCjk(
    ops,
    truncateText(doc.travelTicket
      ? doc.travelTicket.legs.map(l => [l.number, l.departure, l.arrival].join(' ')).join(' / ') || doc.invoiceTypeLabel || doc.itemSummary
      : doc.itemSummary, Math.floor(mmToPt(w - (compact ? 44 : 64)) / bodySize)),
    x + 5,
    itemY + (compact ? 12 : 15),
    bodySize,
  );
  drawTextCjk(
    ops,
    doc.travelTicket
      ? truncateText([doc.travelTicket.passengerName, doc.travelTicket.travelDate, doc.travelTicket.ticketNumber].filter(Boolean).join(' '), compact ? 23 : 47)
      : `分类：${CATEGORY_META[doc.category].zh}   格式：${doc.format.toUpperCase()}`,
    x + 5,
    itemY + (compact ? 18 : 22),
    smallSize,
    '0.45 0.43 0.40',
  );
  drawTextBoldAscii(ops, formatCNY(doc.amountWithoutTaxCents), x + w - (compact ? 36 : 56), itemY + (compact ? 12 : 15), bodySize);
  drawTextBoldAscii(ops, formatCNY(doc.taxAmountCents), x + w - (compact ? 16 : 26), itemY + (compact ? 12 : 15), bodySize);

  // Grand Total Strip (大写 + 小写)
  const totY = itemY + itemH + (compact ? 2.5 : 3.5);
  const totH = compact ? 11 : 13;
  drawRectMm(ops, x + 3, totY, w - 6, totH, {
    strokeRgb: '0.78 0.12 0.12',
    fillRgb: '0.995 0.988 0.985',
    lineWidthPt: 0.6,
  });
  drawTextCjk(
    ops,
    `价税合计(大写)：${truncateText(centsToChineseUppercase(doc.totalAmountCents), compact ? 16 : 32)}`,
    x + 5,
    totY + (compact ? 7.2 : 8.5),
    compact ? 6.8 : 8.8,
  );
  drawTextBoldAscii(
    ops,
    formatCNY(doc.totalAmountCents),
    x + w - (compact ? 24 : 36),
    totY + (compact ? 7.2 : 8.5),
    compact ? 9.0 : 12.0,
    '0.05 0.05 0.06',
  );

  // Footer verification tag
  drawTextCjk(
    ops,
    doc.travelTicket ? `报销摘要，原件另附 · ${truncateText(doc.fileName, compact ? 18 : 38)}` : slot.pairedPartnerId
      ? `✓ 已自动关联同页行程单 · 源文件：${truncateText(doc.fileName, compact ? 18 : 38)}`
      : `✓ FapiaoDesk 离线无损拼版 · 源文件：${truncateText(doc.fileName, compact ? 20 : 42)}`,
    x + 3.5,
    y + h - 3.5,
    smallSize,
    slot.pairedPartnerId ? '0.08 0.50 0.24' : '0.48 0.46 0.43',
  );
}

function renderImpositionSheetStream(sheet: ImpositionSheet, config: ImpositionConfig): string {
  const ops: string[] = [];

  // 1. Left Binding Margin Strip + 3 Punch Holes
  if (sheet.bindingStrip.width > 0) {
    drawRectMm(ops, 0, 0, sheet.bindingStrip.width, A4_HEIGHT_MM, {
      fillRgb: '0.965 0.96 0.945',
    });
    drawLineMm(ops, sheet.bindingStrip.width, 0, sheet.bindingStrip.width, A4_HEIGHT_MM, {
      strokeRgb: '0.78 0.76 0.72',
      lineWidthPt: 0.5,
      dash: '3 3',
    });
    for (const hole of sheet.bindingHoles) {
      drawCircleMm(ops, hole.cx, hole.cy, hole.r, hole.r, '0.52 0.50 0.47', 0.7);
    }
  }

  // 2. Page Header / Footer
  if (config.showHeaderFooter) {
    const startX = Math.max(sheet.bindingStrip.width, config.outerMarginMm);
    drawTextCjk(
      ops,
      `${config.batchTitle} · ${config.layout === '4up' ? 'A4 四联拼版' : 'A4 上下双联拼版'}`,
      startX,
      config.outerMarginMm + 4.5,
      8,
      '0.35 0.34 0.31',
    );
    drawTextBoldAscii(
      ops,
      `Sheet ${sheet.sheetNumber}/${sheet.totalSheets}  |  Subtotal ${formatCNY(sheet.sheetSubtotalCents)}`,
      A4_WIDTH_MM - config.outerMarginMm - 62,
      config.outerMarginMm + 4.5,
      8,
      '0.20 0.19 0.18',
    );

    drawTextBoldAscii(
      ops,
      `Binding Margin ${config.bindingMarginMm}mm  ·  Seal Safety Inset ${config.sealSafetyInsetMm}mm  ·  FapiaoDesk Local-First`,
      startX,
      A4_HEIGHT_MM - config.outerMarginMm + 1,
      6.8,
      '0.52 0.50 0.47',
    );
  }

  // 3. Dashed Scissor Cut Lines
  for (const line of sheet.cutLines) {
    drawLineMm(ops, line.x1, line.y1, line.x2, line.y2, {
      strokeRgb: '0.58 0.56 0.52',
      lineWidthPt: 0.65,
      dash: '5 3',
    });
    // Small scissor indicator label on horizontal cut line
    if (Math.abs(line.y1 - line.y2) < 0.1) {
      drawTextBoldAscii(ops, 'CUT -- --', line.x1 + 1, line.y1 - 1.2, 6, '0.58 0.56 0.52');
    }
  }

  // 4. Render every voucher slot in this sheet
  const compact = sheet.layout === '4up';
  for (const slot of sheet.slots) {
    renderVoucherSlot(ops, slot, compact);
  }

  return ops.join('\n');
}

/**
 * Assemble a real, multi-page, spec-compliant PDF 1.4 binary with FlateDecode streams,
 * Type0 CJK CIDFont (`STSong-Light` + `UniGB-UCS2-H`), and exact byte-offset xref table.
 */
export function buildPdfFromPageStreams(pageStreams: string[]): Uint8Array {
  // Object map:
  // 1: Catalog
  // 2: Pages
  // 3: Font F1 (Helvetica)
  // 4: Font F2 (Helvetica-Bold)
  // 5: Font F3 (Type0 STSong-Light UniGB-UCS2-H)
  // 6: CIDFont descendant for F3
  // 7: FontDescriptor for CIDFont
  // 8..: pairs of (Page object, Content stream object)

  const objects: Array<{ id: number; body: Uint8Array }> = [];
  const pageIds: number[] = [];

  const nextStartId = 8;
  for (let i = 0; i < pageStreams.length; i++) {
    pageIds.push(nextStartId + i * 2);
  }

  const pushStrObj = (id: number, str: string) => {
    objects.push({ id, body: strToU8(str) });
  };

  pushStrObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
  pushStrObj(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );
  pushStrObj(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
  pushStrObj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`);
  pushStrObj(
    5,
    `<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>`,
  );
  pushStrObj(
    6,
    `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor 7 0 R /DW 1000 >>`,
  );
  pushStrObj(
    7,
    `<< /Type /FontDescriptor /FontName /STSong-Light /Flags 4 /FontBBox [-250 -250 1000 1000] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 780 /StemV 80 >>`,
  );

  const pageW = fmtNum(mmToPt(A4_WIDTH_MM));
  const pageH = fmtNum(mmToPt(A4_HEIGHT_MM));

  for (let i = 0; i < pageStreams.length; i++) {
    const pageObjId = nextStartId + i * 2;
    const contentObjId = pageObjId + 1;
    const compressed = zlibSync(strToU8(pageStreams[i] ?? ''), { level: 6 });

    pushStrObj(
      pageObjId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R >>`,
    );

    const header = strToU8(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`);
    const footer = strToU8(`\nendstream`);
    const combined = new Uint8Array(header.length + compressed.length + footer.length);
    combined.set(header, 0);
    combined.set(compressed, header.length);
    combined.set(footer, header.length + compressed.length);
    objects.push({ id: contentObjId, body: combined });
  }

  // Serialize PDF with exact xref byte offsets
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const append = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.length;
  };

  // Binary comment header per PDF spec
  append(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const offsets = new Map<number, number>();
  for (const obj of objects) {
    offsets.set(obj.id, offset);
    append(strToU8(`${obj.id} 0 obj\n`));
    append(obj.body);
    append(strToU8(`\nendobj\n`));
  }

  const xrefStart = offset;
  const maxId = objects[objects.length - 1]!.id;
  let xref = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id++) {
    const pos = offsets.get(id) ?? 0;
    xref += `${pos.toString().padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  append(strToU8(xref));

  const finalPdf = new Uint8Array(offset);
  let cursor = 0;
  for (const chunk of chunks) {
    finalPdf.set(chunk, cursor);
    cursor += chunk.length;
  }
  return finalPdf;
}

export function exportCoverPdf(ctx: ExportContext, config: ImpositionConfig): Uint8Array {
  const plan = buildImpositionPlan(ctx.records, { ...config, batchTitle: ctx.batchTitle ?? config.batchTitle }, ctx.pairing);
  return buildPdfFromPageStreams([renderCoverPageStream(ctx, plan)]);
}

/**
 * Generate a complete multi-page printable A4 imposition PDF!
 */
export function exportImposedA4Pdf(
  ctx: ExportContext,
  impositionConfig: ImpositionConfig,
): { pdfBytes: Uint8Array; plan: ImpositionPlan; pageCount: number } {
  const pairing = ctx.pairing ?? pairItineraries(ctx.records);
  const plan = buildImpositionPlan(ctx.records, impositionConfig, pairing);

  const pageStreams: string[] = [];
  if (impositionConfig.includeCoverSheet) {
    pageStreams.push(renderCoverPageStream(ctx, plan));
  }
  for (const sheet of plan.sheets) {
    pageStreams.push(renderImpositionSheetStream(sheet, impositionConfig));
  }
  if (pageStreams.length === 0) {
    pageStreams.push(renderCoverPageStream(ctx, plan));
  }

  const pdfBytes = buildPdfFromPageStreams(pageStreams);
  return { pdfBytes, plan, pageCount: pageStreams.length };
}
