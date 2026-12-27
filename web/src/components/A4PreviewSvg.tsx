import {
  CATEGORY_META,
  type AuditReport,
  type CompanyProfile,
  type ImpositionConfig,
  type ImpositionPlan,
  type ImpositionSheet,
  type ImpositionSlot,
  type InvoiceRecord,
} from '@engine/types';
import { reimbursementSummary } from '@engine/cover';
import { centsToChineseUppercase, formatCNY } from '@engine/money';
import { A4_HEIGHT_MM, A4_WIDTH_MM } from '@engine/imposition';

interface A4PreviewSvgProps {
  plan: ImpositionPlan;
  config: ImpositionConfig;
  companyProfile: CompanyProfile;
  auditReport: AuditReport;
  records: InvoiceRecord[];
  /** 0 = Cover Sheet (when includeCoverSheet=true), else 1-based sheet index */
  pageIndex: number;
  large?: boolean;
}

function trunc(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, Math.max(1, max - 1)) + '…';
}

function renderSlotSvg(slot: ImpositionSlot, compact: boolean) {
  const { outerBox, contentBox, document: doc } = slot;
  const x = contentBox.x;
  const y = contentBox.y;
  const w = contentBox.width;
  const h = contentBox.height;
  const isItinerary = doc.kind === 'itinerary';

  if (isItinerary) {
    const routes = doc.itinerary?.routes ?? [];
    const maxRoutes = compact ? 5 : 7;
    return (
      <g key={slot.slotIndex}>
        <rect
          x={outerBox.x}
          y={outerBox.y}
          width={outerBox.width}
          height={outerBox.height}
          fill="#FFFFFF"
          stroke="#DFDDD4"
          strokeWidth={0.35}
        />
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          fill="#FAFBFD"
          stroke="#1E3A5F"
          strokeWidth={0.55}
        />
        <text
          x={x + 3.5}
          y={y + (compact ? 6.5 : 8.5)}
          fontSize={compact ? 4.4 : 6.2}
          fontWeight={700}
          fill="#0C0C0E"
        >
          {`${doc.itinerary?.providerLabel ?? '出行'} · 电子行程报销单`}
        </text>
        <rect
          x={x + w - (compact ? 27 : 38)}
          y={y + (compact ? 2.5 : 3.5)}
          width={compact ? 24 : 34}
          height={compact ? 5.2 : 6.5}
          rx={1.2}
          fill="#F0FDF4"
          stroke="#15803D"
          strokeWidth={0.35}
        />
        <text
          x={x + w - (compact ? 15 : 21)}
          y={y + (compact ? 6.2 : 8.1)}
          textAnchor="middle"
          fontSize={compact ? 2.8 : 3.6}
          fontWeight={700}
          fill="#15803D"
        >
          已关联同页发票
        </text>
        <line
          x1={x + 3}
          y1={y + (compact ? 9.5 : 12.2)}
          x2={x + w - 3}
          y2={y + (compact ? 9.5 : 12.2)}
          stroke="#CBD5E1"
          strokeWidth={0.4}
        />
        <text
          x={x + 3.5}
          y={y + (compact ? 14 : 18)}
          fontSize={compact ? 3.2 : 4.2}
          fill="#52504A"
        >
          {`起止：${doc.itinerary?.tripStartDate ?? doc.issueDate} 至 ${doc.itinerary?.tripEndDate ?? doc.issueDate} · 共 ${doc.itinerary?.tripCount ?? 1} 笔 · 合计 ${formatCNY(doc.totalAmountCents)}`}
        </text>
        <rect
          x={x + 3}
          y={y + (compact ? 16.5 : 21.5)}
          width={w - 6}
          height={compact ? 5 : 6.5}
          fill="#EFECE4"
        />
        <text
          x={x + 4.5}
          y={y + (compact ? 20 : 26)}
          fontSize={compact ? 2.8 : 3.6}
          fontWeight={600}
          fill="#52504A"
        >
          日期
        </text>
        <text
          x={x + (compact ? 20 : 30)}
          y={y + (compact ? 20 : 26)}
          fontSize={compact ? 2.8 : 3.6}
          fontWeight={600}
          fill="#52504A"
        >
          起点 → 终点
        </text>
        <text
          x={x + w - 5}
          y={y + (compact ? 20 : 26)}
          textAnchor="end"
          fontSize={compact ? 2.8 : 3.6}
          fontWeight={600}
          fill="#52504A"
        >
          金额
        </text>

        {routes.slice(0, maxRoutes).map((rt, idx) => {
          const ry = y + (compact ? 26 : 34) + idx * (compact ? 6.5 : 9.2);
          return (
            <g key={rt.index}>
              <text x={x + 4.5} y={ry} fontSize={compact ? 2.7 : 3.5} fill="#52504A" fontFamily="monospace">
                {rt.date.slice(5)}
              </text>
              <text x={x + (compact ? 20 : 30)} y={ry} fontSize={compact ? 2.7 : 3.6} fill="#0C0C0E">
                {trunc(`${rt.from} → ${rt.to}`, compact ? 18 : 34)}
              </text>
              <text
                x={x + w - 5}
                y={ry}
                textAnchor="end"
                fontSize={compact ? 2.8 : 3.7}
                fontWeight={600}
                fill="#0C0C0E"
                fontFamily="monospace"
              >
                {formatCNY(rt.amountCents)}
              </text>
              <line
                x1={x + 3}
                y1={ry + 2}
                x2={x + w - 3}
                y2={ry + 2}
                stroke="#EAE8E0"
                strokeWidth={0.3}
              />
            </g>
          );
        })}

        <text
          x={x + 3.5}
          y={y + h - 3}
          fontSize={compact ? 2.5 : 3.3}
          fill="#7D7A70"
        >
          {`源文件：${trunc(doc.fileName, compact ? 24 : 46)}`}
        </text>
      </g>
    );
  }

  // Official Digital Invoice Voucher (数电票)
  const cx = x + w / 2;
  const sealCx = x + w - (compact ? 12.5 : 19.5);
  const sealCy = y + (compact ? 6.8 : 9.2);
  const partyY = y + (compact ? 18.5 : 24.5);
  const partyH = compact ? 16.5 : 22;
  const itemY = partyY + partyH + (compact ? 2 : 3.2);
  const itemH = compact ? 20.5 : 28;
  const totY = itemY + itemH + (compact ? 2 : 3.2);
  const totH = compact ? 9.5 : 12.5;

  return (
    <g key={slot.slotIndex}>
      {/* Outer Slot Boundary */}
      <rect
        x={outerBox.x}
        y={outerBox.y}
        width={outerBox.width}
        height={outerBox.height}
        fill="#FFFFFF"
        stroke="#DFDDD4"
        strokeWidth={0.35}
      />
      {/* Safe Content Box — protects electronic red seals */}
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill="#FFFFFF"
        stroke="#C81E1E"
        strokeWidth={0.55}
      />

      {/* Invoice Title + Double Vermilion Rule */}
      <text
        x={cx}
        y={y + (compact ? 7.2 : 10.2)}
        textAnchor="middle"
        fontSize={compact ? 4.8 : 6.8}
        fontWeight={700}
        fill="#C81E1E"
      >
        {doc.invoiceTypeLabel || '电子发票（普通发票）'}
      </text>
      <line
        x1={cx - (compact ? 18 : 28)}
        y1={y + (compact ? 8.8 : 12.2)}
        x2={cx + (compact ? 18 : 28)}
        y2={y + (compact ? 8.8 : 12.2)}
        stroke="#C81E1E"
        strokeWidth={0.65}
      />
      <line
        x1={cx - (compact ? 18 : 28)}
        y1={y + (compact ? 9.8 : 13.3)}
        x2={cx + (compact ? 18 : 28)}
        y2={y + (compact ? 9.8 : 13.3)}
        stroke="#C81E1E"
        strokeWidth={0.3}
      />

      {/* Official Tax Supervision Oval Seal — cleanly above date line, ZERO overlap & ZERO clipping! */}
      {!doc.travelTicket && <g opacity={0.92}>
        <ellipse
          cx={sealCx}
          cy={sealCy}
          rx={compact ? 6.5 : 9.8}
          ry={compact ? 3.8 : 5.4}
          fill="#FEF2F2"
          fillOpacity={0.35}
          stroke="#C81E1E"
          strokeWidth={0.65}
        />
        <ellipse
          cx={sealCx}
          cy={sealCy}
          rx={compact ? 5.6 : 8.6}
          ry={compact ? 3.1 : 4.5}
          fill="none"
          stroke="#C81E1E"
          strokeWidth={0.28}
        />
        <text
          x={sealCx}
          y={sealCy + (compact ? 0.9 : 1.2)}
          textAnchor="middle"
          fontSize={compact ? 2.2 : 3.0}
          fontWeight={700}
          fill="#C81E1E"
        >
          税务监制章
        </text>
      </g>}

      {/* Invoice Number & Date — clearly below title rule and oval seal */}
      <text x={x + 3} y={y + (compact ? 15.8 : 20.8)} fontSize={compact ? 2.7 : 3.6} fill="#52504A">
        发票号码：
      </text>
      <text
        x={x + (compact ? 16 : 21.5)}
        y={y + (compact ? 15.8 : 20.8)}
        fontSize={compact ? 2.8 : 3.8}
        fontWeight={700}
        fill="#0C0C0E"
        fontFamily="monospace"
      >
        {doc.invoiceNumber || '—'}
      </text>
      <text
        x={x + w - 3}
        y={y + (compact ? 15.8 : 20.8)}
        textAnchor="end"
        fontSize={compact ? 2.7 : 3.6}
        fill="#52504A"
      >
        {`开票日期：${doc.issueDate}`}
      </text>

      {/* Buyer & Seller Box */}
      <rect
        x={x + 2.8}
        y={partyY}
        width={w - 5.6}
        height={partyH}
        fill="#FFFFFF"
        stroke="#C81E1E"
        strokeWidth={0.35}
      />
      <line
        x1={cx}
        y1={partyY}
        x2={cx}
        y2={partyY + partyH}
        stroke="#C81E1E"
        strokeWidth={0.35}
      />
      <text x={x + 4.5} y={partyY + (compact ? 4.2 : 5.2)} fontSize={compact ? 2.5 : 3.2} fontWeight={700} fill="#C81E1E">
        购买方
      </text>
      <text x={x + 4.5} y={partyY + (compact ? 9.5 : 11.8)} fontSize={compact ? 2.9 : 4.0} fontWeight={600} fill="#0C0C0E">
        {trunc(doc.buyerName || '—', compact ? 13 : 22)}
      </text>
      <text x={x + 4.5} y={partyY + (compact ? 14.5 : 18.2)} fontSize={compact ? 2.5 : 3.3} fill="#52504A" fontFamily="monospace">
        {doc.buyerTaxId || '—'}
      </text>

      <text x={cx + 2.5} y={partyY + (compact ? 4.2 : 5.2)} fontSize={compact ? 2.5 : 3.2} fontWeight={700} fill="#C81E1E">
        销售方
      </text>
      <text x={cx + 2.5} y={partyY + (compact ? 9.5 : 11.8)} fontSize={compact ? 2.9 : 4.0} fontWeight={600} fill="#0C0C0E">
        {trunc(doc.sellerName, compact ? 13 : 22)}
      </text>
      <text x={cx + 2.5} y={partyY + (compact ? 14.5 : 18.2)} fontSize={compact ? 2.5 : 3.3} fill="#52504A" fontFamily="monospace">
        {doc.sellerTaxId || '—'}
      </text>

      {/* Line Item Box */}
      <rect
        x={x + 2.8}
        y={itemY}
        width={w - 5.6}
        height={itemH}
        fill="#FFFFFF"
        stroke="#DFDDD4"
        strokeWidth={0.35}
      />
      <rect x={x + 2.8} y={itemY} width={w - 5.6} height={compact ? 4.8 : 6.4} fill="#F5F3EC" />
      <text x={x + 4.5} y={itemY + (compact ? 3.5 : 4.6)} fontSize={compact ? 2.5 : 3.3} fill="#52504A">
        项目名称 / 分类
      </text>
      <text
        x={x + w - (compact ? 20 : 34)}
        y={itemY + (compact ? 3.5 : 4.6)}
        textAnchor="end"
        fontSize={compact ? 2.5 : 3.3}
        fill="#52504A"
      >
        不含税
      </text>
      <text x={x + w - 4.5} y={itemY + (compact ? 3.5 : 4.6)} textAnchor="end" fontSize={compact ? 2.5 : 3.3} fill="#52504A">
        税额
      </text>

      <text x={x + 4.5} y={itemY + (compact ? 10.5 : 14)} fontSize={compact ? 2.9 : 4.0} fontWeight={600} fill="#0C0C0E">
        {trunc(doc.travelTicket?.legs.map(l => [l.number, l.departure, l.arrival].join(' ')).join(' / ') || doc.itemSummary, compact ? 13 : 28)}
      </text>
      <text x={x + 4.5} y={itemY + (compact ? 16 : 21)} fontSize={compact ? 2.5 : 3.3} fill="#7D7A70">
        {doc.travelTicket ? trunc([doc.travelTicket.passengerName, doc.travelTicket.travelDate, doc.travelTicket.ticketNumber].join(' '), compact ? 24 : 46)
          : `${CATEGORY_META[doc.category].zh} · ${doc.format.toUpperCase()}${doc.taxRate ? ` · 税率 ${doc.taxRate}` : ''}`}
      </text>
      <text
        x={x + w - (compact ? 20 : 34)}
        y={itemY + (compact ? 11 : 14.5)}
        textAnchor="end"
        fontSize={compact ? 2.8 : 3.8}
        fill="#0C0C0E"
        fontFamily="monospace"
      >
        {formatCNY(doc.amountWithoutTaxCents)}
      </text>
      <text
        x={x + w - 4.5}
        y={itemY + (compact ? 11 : 14.5)}
        textAnchor="end"
        fontSize={compact ? 2.8 : 3.8}
        fill="#52504A"
        fontFamily="monospace"
      >
        {formatCNY(doc.taxAmountCents)}
      </text>

      {/* Grand Total Bar */}
      <rect
        x={x + 2.8}
        y={totY}
        width={w - 5.6}
        height={totH}
        fill="#FEF8F8"
        stroke="#C81E1E"
        strokeWidth={0.4}
      />
      <text
        x={x + 4.5}
        y={totY + (compact ? 6.2 : 8.2)}
        fontSize={compact ? 2.8 : 3.9}
        fill="#52504A"
      >
        {`价税合计：${trunc(centsToChineseUppercase(doc.totalAmountCents), compact ? 14 : 26)}`}
      </text>
      <text
        x={x + w - 4.5}
        y={totY + (compact ? 6.5 : 8.6)}
        textAnchor="end"
        fontSize={compact ? 4.0 : 5.8}
        fontWeight={700}
        fill="#0C0C0E"
        fontFamily="monospace"
      >
        {formatCNY(doc.totalAmountCents)}
      </text>

      {/* Footer Verification Tag */}
      <text
        x={x + 3.2}
        y={y + h - 2.6}
        fontSize={compact ? 2.4 : 3.2}
        fontWeight={slot.pairedPartnerId ? 600 : 400}
        fill={slot.pairedPartnerId ? '#15803D' : '#7D7A70'}
      >
        {doc.travelTicket ? `报销摘要，原件另附 · ${trunc(doc.fileName, compact ? 15 : 34)}` : slot.pairedPartnerId
          ? `✓ 已配对行程单（紧邻本页下方） · ${trunc(doc.fileName, compact ? 16 : 34)}`
          : `✓ 安全距 ${Math.round(contentBox.x - outerBox.x)}mm 防裁红章 · ${trunc(doc.fileName, compact ? 18 : 38)}`}
      </text>
    </g>
  );
}

function renderSheetSvg(sheet: ImpositionSheet, config: ImpositionConfig) {
  const compact = sheet.layout === '4up';
  const startX = Math.max(sheet.bindingStrip.width, config.outerMarginMm);

  return (
    <>
      {/* Paper Base */}
      <rect x={0} y={0} width={A4_WIDTH_MM} height={A4_HEIGHT_MM} fill="#FFFFFF" />

      {/* Left Binding Margin Strip */}
      {sheet.bindingStrip.width > 0 && (
        <g>
          <rect
            x={0}
            y={0}
            width={sheet.bindingStrip.width}
            height={A4_HEIGHT_MM}
            fill="#F5F3EC"
          />
          <line
            x1={sheet.bindingStrip.width}
            y1={0}
            x2={sheet.bindingStrip.width}
            y2={A4_HEIGHT_MM}
            stroke="#C9C6B9"
            strokeWidth={0.45}
            strokeDasharray="2.5 2"
          />
          {sheet.bindingHoles.map((hole, idx) => (
            <g key={idx}>
              <circle
                cx={hole.cx}
                cy={hole.cy}
                r={hole.r}
                fill="#FFFFFF"
                stroke="#858278"
                strokeWidth={0.5}
              />
              <circle cx={hole.cx} cy={hole.cy} r={0.6} fill="#C9C6B9" />
            </g>
          ))}
          {sheet.bindingStrip.width >= 10 && (
            <text
              x={sheet.bindingStrip.width / 2}
              y={A4_HEIGHT_MM / 2 - 32}
              textAnchor="middle"
              fontSize={3.0}
              fill="#858278"
              transform={`rotate(-90 ${sheet.bindingStrip.width / 2} ${A4_HEIGHT_MM / 2 - 32})`}
            >
              {`装订留白 ${config.bindingMarginMm}mm`}
            </text>
          )}
        </g>
      )}

      {/* Header & Footer */}
      {config.showHeaderFooter && (
        <g>
          <text
            x={startX}
            y={config.outerMarginMm + 4.5}
            fontSize={3.6}
            fontWeight={600}
            fill="#52504A"
          >
            {`${trunc(config.batchTitle, 28)} · ${config.layout === '4up' ? 'A4 四联' : 'A4 双联'}`}
          </text>
          <text
            x={A4_WIDTH_MM - config.outerMarginMm}
            y={config.outerMarginMm + 4.5}
            textAnchor="end"
            fontSize={3.6}
            fontWeight={700}
            fill="#0C0C0E"
            fontFamily="monospace"
          >
            {`Sheet ${sheet.sheetNumber}/${sheet.totalSheets} · ${formatCNY(sheet.sheetSubtotalCents)}`}
          </text>
          <text
            x={startX}
            y={A4_HEIGHT_MM - config.outerMarginMm + 1.5}
            fontSize={2.9}
            fill="#858278"
            fontFamily="monospace"
          >
            {`A4 210×297mm · Binding ${config.bindingMarginMm}mm · Seal Inset ${config.sealSafetyInsetMm}mm · FapiaoDesk`}
          </text>
        </g>
      )}

      {/* Dashed Scissor Cut Lines */}
      {sheet.cutLines.map((line, i) => (
        <g key={i}>
          <line
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke="#858278"
            strokeWidth={0.5}
            strokeDasharray="3.2 2.2"
          />
          {Math.abs(line.y1 - line.y2) < 0.2 && (
            <text
              x={line.x1 + 1}
              y={line.y1 - 1}
              fontSize={2.8}
              fill="#858278"
              fontFamily="monospace"
            >
              ✂ CUT LINE
            </text>
          )}
        </g>
      ))}

      {/* Voucher Slots */}
      {sheet.slots.map((slot) => renderSlotSvg(slot, compact))}
    </>
  );
}

function renderCoverSvg(
  plan: ImpositionPlan,
  config: ImpositionConfig,
  companyProfile: CompanyProfile,
  auditReport: AuditReport,
  records: InvoiceRecord[],
) {
  const margin = Math.max(18, config.bindingMarginMm + 4);
  const rightX = A4_WIDTH_MM - 14;
  const contentW = rightX - margin;
  const summary = reimbursementSummary(records, auditReport.blockerDocIds);

  return (
    <>
      <rect x={0} y={0} width={A4_WIDTH_MM} height={A4_HEIGHT_MM} fill="#FFFFFF" />
      {config.bindingMarginMm > 0 && (
        <g>
          <rect x={0} y={0} width={config.bindingMarginMm} height={A4_HEIGHT_MM} fill="#F5F3EC" />
          <line
            x1={config.bindingMarginMm}
            y1={0}
            x2={config.bindingMarginMm}
            y2={A4_HEIGHT_MM}
            stroke="#C9C6B9"
            strokeWidth={0.45}
            strokeDasharray="2.5 2"
          />
          {config.showBindingHoles && config.bindingMarginMm >= 8 &&
            [A4_HEIGHT_MM / 2 - 80, A4_HEIGHT_MM / 2, A4_HEIGHT_MM / 2 + 80].map((cy, idx) => (
              <circle
                key={idx}
                cx={config.bindingMarginMm / 2}
                cy={cy}
                r={2.6}
                fill="#FFFFFF"
                stroke="#858278"
                strokeWidth={0.5}
              />
            ))}
        </g>
      )}

      <text x={margin} y={28} fontSize={9} fontWeight={700} fill="#0C0C0E">
        {config.batchTitle || '费用报销汇总封面单'}
      </text>
      <text x={margin} y={34} fontSize={3.6} fill="#7D7A70" fontFamily="monospace">
        FAPIAODESK ARCHIVAL REIMBURSEMENT COVER SHEET
      </text>
      <line x1={margin} y1={37.5} x2={rightX} y2={37.5} stroke="#C81E1E" strokeWidth={0.9} />
      <line x1={margin} y1={39} x2={rightX} y2={39} stroke="#C81E1E" strokeWidth={0.35} />

      <rect x={margin} y={45} width={contentW} height={26} fill="#FAF9F5" stroke="#DFDDD4" strokeWidth={0.45} />
      <text x={margin + 4} y={53} fontSize={4.5} fontWeight={600} fill="#0C0C0E">
        {`报销单位：${companyProfile.companyName}`}
      </text>
      <text x={margin + 4} y={60} fontSize={4.0} fill="#52504A" fontFamily="monospace">
        {`纳税人识别号：${companyProfile.taxId || '—'}`}
      </text>
      <text x={margin + 4} y={67} fontSize={3.8} fill="#52504A">
        {`报销人：${companyProfile.claimantName}   部门：${companyProfile.department}   制单日期：${new Date().toISOString().slice(0, 10)}`}
      </text>

      <rect x={margin} y={77} width={contentW} height={25} fill="#FFFFFF" stroke="#0C0C0E" strokeWidth={0.65} />
      <text x={margin + 5} y={85} fontSize={3.8} fill="#7D7A70">
        本次报销总额（小写）
      </text>
      <text x={margin + 5} y={96} fontSize={9.2} fontWeight={700} fill="#0C0C0E" fontFamily="monospace">
        {formatCNY(plan.totalClaimCents)}
      </text>
      <text x={margin + 66} y={88} fontSize={4.8} fontWeight={700} fill="#C81E1E">
        {`大写：${centsToChineseUppercase(plan.totalClaimCents)}`}
      </text>
      <text x={margin + 66} y={96} fontSize={3.8} fill="#52504A">
        {`附件 ${summary.attachmentCount} 张，含发票 ${plan.totalInvoices} 张、配套行程单 ${plan.totalItineraries} 份`}
      </text>

      <text x={margin} y={115} fontSize={5} fontWeight={700} fill="#0C0C0E">
        一、费用分类明细汇总
      </text>
      <rect x={margin} y={119} width={contentW} height={8} fill="#141418" />
      <text x={margin + 4} y={124.4} fontSize={3.8} fontWeight={600} fill="#FFFFFF">
        费用类别
      </text>
      <text x={margin + 68} y={124.4} fontSize={3.8} fontWeight={600} fill="#FFFFFF">
        张数
      </text>
      <text x={margin + 119} y={124.4} fontSize={3.8} fontWeight={600} fill="#FFFFFF">税额</text>
      <text x={margin + 86} y={124.4} fontSize={3.8} fontWeight={600} fill="#FFFFFF">
        不含税金额
      </text>
      <text x={rightX - 4} y={124.4} textAnchor="end" fontSize={3.8} fontWeight={600} fill="#FFFFFF">
        价税合计
      </text>

      {summary.categories.map(({ key: cat, count, netCents: wSum, grossCents: tot, taxCents }, idx) => {
        const y = 127 + idx * 9;
        return (
          <g key={cat}>
            <rect
              x={margin}
              y={y}
              width={contentW}
              height={9}
              fill={count > 0 ? '#FFFFFF' : '#FAF9F5'}
              stroke="#EAE8E0"
              strokeWidth={0.35}
            />
            <text x={margin + 4} y={y + 6} fontSize={3.9} fill="#0C0C0E">
              {`${CATEGORY_META[cat].zh} (${CATEGORY_META[cat].shortEn})`}
            </text>
            <text x={margin + 70} y={y + 6} fontSize={3.9} fontFamily="monospace" fill="#0C0C0E">
              {count}
            </text>
            <text x={margin + 119} y={y + 6} fontSize={3.9} fontFamily="monospace" fill="#52504A">
              {formatCNY(taxCents)}
            </text>
            <text x={margin + 86} y={y + 6} fontSize={3.9} fontFamily="monospace" fill="#52504A">
              {formatCNY(wSum)}
            </text>
            <text
              x={rightX - 4}
              y={y + 6}
              textAnchor="end"
              fontSize={4.0}
              fontWeight={700}
              fontFamily="monospace"
              fill="#0C0C0E"
            >
              {formatCNY(tot)}
            </text>
          </g>
        );
      })}

      {/* Audit Box */}
      <rect
        x={margin}
        y={192}
        width={contentW}
        height={18}
        fill={summary.selectedBlockers === 0 ? '#F0FDF4' : '#FEF2F2'}
        stroke={summary.selectedBlockers === 0 ? '#15803D' : '#C81E1E'}
        strokeWidth={0.5}
      />
      <text
        x={margin + 5}
        y={200}
        fontSize={4.1}
        fontWeight={700}
        fill={summary.selectedBlockers === 0 ? '#15803D' : '#C81E1E'}
      >
        {summary.selectedBlockers === 0
          ? '已选票据未发现阻断项'
          : `已选票据中有 ${summary.selectedBlockers} 张需要核对，请检查报销清单。`}
      </text>
      <text x={margin + 5} y={206.5} fontSize={3.4} fill="#52504A">
        {summary.hasEstimatedVat ? '部分客票税额按票价估算，报销前请核对票面税额。' : '请核对票据原件、金额和附件张数。'}
      </text>

      <rect x={margin} y={218} width={contentW} height={35} fill="none" stroke="#C9C6B9" strokeDasharray="2 2" strokeWidth={0.35} />
      <text x={margin + contentW / 2} y={237} textAnchor="middle" fontSize={4} fill="#76746D">票据粘贴处</text>
      {/* Signature lines */}
      <line x1={margin} y1={260} x2={rightX} y2={260} stroke="#DFDDD4" strokeWidth={0.4} />
      <text x={margin} y={270} fontSize={4.0} fill="#52504A">
        报销人签字：_____________
      </text>
      <text x={margin + 60} y={270} fontSize={4.0} fill="#52504A">
        部门审批：_____________
      </text>
      <text x={margin + 120} y={270} fontSize={4.0} fill="#52504A">
        财务审核：_____________
      </text>
    </>
  );
}

export function A4PreviewSvg({
  plan,
  config,
  companyProfile,
  auditReport,
  records,
  pageIndex,
  large = false,
}: A4PreviewSvgProps) {
  const showCover = config.includeCoverSheet && pageIndex === 0;
  const sheetIdx = config.includeCoverSheet ? pageIndex - 1 : pageIndex;
  const sheet = plan.sheets[sheetIdx];

  return (
    <svg
      viewBox={`0 0 ${A4_WIDTH_MM} ${A4_HEIGHT_MM}`}
      className={large ? 'fd-a4-paper fd-a4-paper-lg' : 'fd-a4-paper'}
      role="img"
      aria-label="A4 Imposition Preview"
    >
      {showCover || !sheet
        ? renderCoverSvg(plan, config, companyProfile, auditReport, records)
        : renderSheetSvg(sheet, config)}
    </svg>
  );
}
