import { ALL_CATEGORIES, CATEGORY_META, type InvoiceRecord } from './types.js';
import { formatCNY, sumCents, toChineseUppercaseRmb } from './money.js';
import { blockedTravel } from './travel-tickets.js';
import type { ExportContext } from './export.js';

export function reimbursementSummary(records: readonly InvoiceRecord[], blockers?: ReadonlySet<string>) {
  const attachments = records.filter(r => r.selected && !blockedTravel(r));
  const invoices = attachments.filter(r => r.kind === 'invoice');
  const totalCents = sumCents(invoices.map(r => r.totalAmountCents));
  const categories = ALL_CATEGORIES.map(key => {
    const rows = invoices.filter(r => r.category === key);
    return {
      key, label: CATEGORY_META[key].zh, count: rows.length,
      netCents: sumCents(rows.map(r => r.amountWithoutTaxCents)),
      taxCents: sumCents(rows.map(r => r.taxAmountCents)),
      grossCents: sumCents(rows.map(r => r.totalAmountCents)),
    };
  });
  return {
    selectedBlockers: attachments.filter(r => blockers?.has(r.id)).length,
    totalCents, uppercase: toChineseUppercaseRmb(totalCents),
    netCents: sumCents(categories.map(c => c.netCents)),
    taxCents: sumCents(categories.map(c => c.taxCents)),
    attachmentCount: attachments.length, invoiceCount: invoices.length,
    hasEstimatedVat: invoices.some(r => r.travelTicket?.vatSource === 'estimated'),
    categories,
  };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** A single printable A4 page with no scripts, remote fonts or external links. */
export function exportCoverHtml(ctx: ExportContext, bindingMarginMm = 15): string {
  const s = reimbursementSummary(ctx.records, ctx.auditReport.blockerDocIds);
  const p = ctx.companyProfile;
  const title = escapeHtml(ctx.batchTitle?.trim() || '费用报销粘贴单');
  const date = escapeHtml(ctx.generatedDate ?? new Date().toISOString().slice(0, 10));
  const margin = Number.isFinite(bindingMarginMm) ? Math.min(35, Math.max(0, bindingMarginMm)) : 15;
  const row = (label: string, count: number, net: number, tax: number, gross: number) =>
    `<tr><th scope="row">${label}</th><td>${count}</td><td>${formatCNY(net)}</td><td>${formatCNY(tax)}</td><td>${formatCNY(gross)}</td></tr>`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${title}</title>
<style>
@page{size:A4 portrait;margin:0}
*{box-sizing:border-box}
body{margin:0;color:#151619;background:#eee;font:10pt/1.45 "PingFang SC","Microsoft YaHei",sans-serif;font-variant-numeric:tabular-nums}
main{width:210mm;height:296mm;position:relative;background:#fff;margin:auto;padding:15mm 12mm 12mm ${margin + 5}mm;display:flex;flex-direction:column;gap:6mm}
aside{position:absolute;left:0;top:0;width:${margin}mm;height:100%;border-right:1px dashed #888;writing-mode:vertical-rl;text-align:center;letter-spacing:5mm;color:#777;padding-right:3mm}
header,.line,footer{display:flex;justify-content:space-between;align-items:baseline;gap:4mm}
header{border-bottom:1mm double #9b2b20;padding-bottom:3mm}
h1{margin:0;font-size:17pt;overflow-wrap:anywhere}time{white-space:nowrap}
p{margin:0;overflow-wrap:anywhere}
.party{display:grid;gap:2mm}
.total{border:1.5px solid #222;padding:4mm;display:grid;gap:2mm}
.total strong{font-size:16pt}.total b{color:#922319;font-size:12pt}
table{width:100%;border-collapse:collapse}
th,td{padding:2.5mm 1mm;border-bottom:1px solid #aaa;text-align:right}
th:first-child{text-align:left}thead,tfoot{border-block:1.5px solid #111;font-weight:bold}
small{font-size:9pt}
.paste{display:grid;place-items:center;flex:1;border:1px dashed #999;color:#666;letter-spacing:2mm}
footer{padding:5mm 0}footer span{flex:1;border-bottom:1px solid #666;padding-bottom:2mm}
@media print{body{background:#fff}main{break-inside:avoid}}
</style></head><body><main>
${margin >= 8 ? '<aside>装订线</aside>' : ''}
<header><h1>${title}</h1><time>制单日期　${date}</time></header>
<section class="party">
<p>报销单位　${escapeHtml(p.companyName)}</p>
<p>纳税人识别号　${escapeHtml(p.taxId)}</p>
<div class="line"><p>部门　${escapeHtml(p.department)}</p><p>报销人　${escapeHtml(p.claimantName)}</p></div>
</section>
<section class="total">
<div class="line"><strong>价税合计　${formatCNY(s.totalCents)}</strong><span>附件 ${s.attachmentCount} 张，其中发票 ${s.invoiceCount} 张</span></div>
<b>人民币大写　${s.uppercase}</b>
</section>
<table><thead><tr><th>费用分类</th><th>张数</th><th>不含税金额</th><th>税额</th><th>价税合计</th></tr></thead>
<tbody>${s.categories.map(c => row(c.label, c.count, c.netCents, c.taxCents, c.grossCents)).join('')}</tbody>
<tfoot>${row('合计', s.invoiceCount, s.netCents, s.taxCents, s.totalCents)}</tfoot></table>
${s.selectedBlockers ? `<small>已选票据中有 ${s.selectedBlockers} 张需要核对，请检查报销清单。</small>` : ''}
${s.hasEstimatedVat ? '<small>部分客票税额按票价估算，报销前请核对票面税额。</small>' : ''}
<div class="paste">票据粘贴处</div>
<footer><span>报销人</span><span>部门审批</span><span>财务审核</span></footer>
</main></body></html>`;
}
