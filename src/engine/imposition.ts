import { blockedTravel } from './travel-tickets.js';
import {
  type CircleMm,
  type ImpositionConfig,
  type ImpositionPlan,
  type ImpositionSheet,
  type ImpositionSlot,
  type InvoiceRecord,
  type LineSegmentMm,
  type PairingResult,
} from './types.js';
import { pairItineraries } from './pairing.js';

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const MM_TO_PT = 72 / 25.4;

export function mmToPt(mm: number): number {
  return mm * MM_TO_PT;
}

interface OrderedVoucher {
  document: InvoiceRecord;
  pairedPartnerId?: string;
  isPairedCompanion: boolean;
}

/**
 * Deterministic Lossless A4 (210×297mm) 2-Up & 4-Up Imposition Layout Planner.
 * Shared geometry between WYSIWYG SVG Preview and Multi-Page Printable PDF Export!
 *
 * Guarantees:
 * - Configurable left binding hole margin (default 15mm) so stapling/punching never clips content
 * - Configurable inner seal safety inset (default 3mm) so electronic red tax seals never clip
 * - Dashed scissor cut lines between slots
 * - Paired invoice + ride-hailing itinerary kept adjacent on the SAME A4 sheet when keepPairedAdjacent = true!
 */
export function buildImpositionPlan(
  records: readonly InvoiceRecord[],
  config: ImpositionConfig,
  pairing?: PairingResult,
): ImpositionPlan {
  const selectedDocs = records.filter((r) => r.selected && !blockedTravel(r));
  const pairResult = pairing ?? pairItineraries(selectedDocs);

  // Order vouchers: paired invoice immediately followed by its paired itinerary!
  const ordered: OrderedVoucher[] = [];
  const emittedItineraryIds = new Set<string>();

  const selectedInvoices = selectedDocs.filter((r) => r.kind === 'invoice');
  const selectedItineraries = selectedDocs.filter((r) => r.kind === 'itinerary');

  for (const inv of selectedInvoices) {
    const partner = pairResult.invoiceToItinerary[inv.id];
    const hasSelectedPartner =
      config.keepPairedAdjacent && partner && selectedDocs.some((d) => d.id === partner.id);

    ordered.push({
      document: inv,
      pairedPartnerId: hasSelectedPartner ? partner.id : undefined,
      isPairedCompanion: false,
    });

    if (hasSelectedPartner && partner) {
      ordered.push({
        document: partner,
        pairedPartnerId: inv.id,
        isPairedCompanion: true,
      });
      emittedItineraryIds.add(partner.id);
    }
  }

  // Append any remaining selected itineraries (either unpaired or keepPairedAdjacent=false)
  for (const itin of selectedItineraries) {
    if (!emittedItineraryIds.has(itin.id)) {
      const partnerInv = pairResult.itineraryToInvoice[itin.id];
      ordered.push({
        document: itin,
        pairedPartnerId: partnerInv?.id,
        isPairedCompanion: Boolean(partnerInv),
      });
    }
  }

  const slotsPerSheet = config.layout === '4up' ? 4 : 2;
  const rows = 2;
  const cols = config.layout === '4up' ? 2 : 1;

  // Smart sheet packing: if keepPairedAdjacent is true and placing a paired primary
  // on the last slot of a sheet would split it from its companion itinerary, advance to next sheet!
  const pagesBuckets: OrderedVoucher[][] = [];
  let currentBucket: OrderedVoucher[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i]!;
    const nextItem = ordered[i + 1];
    const isStartOfPair =
      config.keepPairedAdjacent &&
      !item.isPairedCompanion &&
      item.pairedPartnerId !== undefined &&
      nextItem?.document.id === item.pairedPartnerId;

    if (isStartOfPair && currentBucket.length === slotsPerSheet - 1) {
      // Flush current sheet so the pair stays together on the next A4 sheet!
      pagesBuckets.push(currentBucket);
      currentBucket = [];
    }

    currentBucket.push(item);
    if (currentBucket.length === slotsPerSheet) {
      pagesBuckets.push(currentBucket);
      currentBucket = [];
    }
  }
  if (currentBucket.length > 0) {
    pagesBuckets.push(currentBucket);
  }

  const headerBandMm = config.showHeaderFooter ? 9 : 0;
  const footerBandMm = config.showHeaderFooter ? 7 : 0;

  const bindingMargin = Math.max(0, Math.min(30, config.bindingMarginMm));
  const outerMargin = Math.max(4, Math.min(20, config.outerMarginMm));
  const gutter = Math.max(2, Math.min(16, config.gutterMm));
  const inset = Math.max(1, Math.min(8, config.sealSafetyInsetMm));

  const printableX = Math.max(bindingMargin, outerMargin);
  const printableY = outerMargin + headerBandMm;
  const printableW = A4_WIDTH_MM - printableX - outerMargin;
  const printableH = A4_HEIGHT_MM - printableY - outerMargin - footerBandMm;

  const cellW = (printableW - gutter * (cols - 1)) / cols;
  const cellH = (printableH - gutter * (rows - 1)) / rows;

  // Left 3-hole binding punch marks (standard Chinese finance ledger spacing)
  const holeX = Math.max(4.5, bindingMargin / 2);
  const bindingHoles: CircleMm[] =
    config.showBindingHoles && bindingMargin >= 8
      ? [
          { cx: holeX, cy: A4_HEIGHT_MM / 2 - 80, r: 2.6 },
          { cx: holeX, cy: A4_HEIGHT_MM / 2, r: 2.6 },
          { cx: holeX, cy: A4_HEIGHT_MM / 2 + 80, r: 2.6 },
        ]
      : [];

  // Dashed scissor cut lines between slots
  const cutLines: LineSegmentMm[] = [];
  if (config.showCutLines) {
    // Horizontal center cut line between row 0 and row 1
    const midY = printableY + cellH + gutter / 2;
    cutLines.push({
      x1: printableX - 2,
      y1: midY,
      x2: A4_WIDTH_MM - outerMargin + 2,
      y2: midY,
    });
    // Vertical center cut line for 4-up
    if (cols === 2) {
      const midX = printableX + cellW + gutter / 2;
      cutLines.push({
        x1: midX,
        y1: printableY - 2,
        x2: midX,
        y2: printableY + printableH + 2,
      });
    }
  }

  const totalSheets = pagesBuckets.length;
  const sheets: ImpositionSheet[] = pagesBuckets.map((bucket, sheetIdx) => {
    const slots: ImpositionSlot[] = bucket.map((voucher, idx) => {
      const row = Math.floor(idx / cols);
      const col = idx % cols;
      const x = printableX + col * (cellW + gutter);
      const y = printableY + row * (cellH + gutter);

      return {
        slotIndex: idx,
        row,
        col,
        outerBox: { x, y, width: cellW, height: cellH },
        contentBox: {
          x: x + inset,
          y: y + inset,
          width: Math.max(20, cellW - inset * 2),
          height: Math.max(20, cellH - inset * 2),
        },
        document: voucher.document,
        pairedPartnerId: voucher.pairedPartnerId,
        isPairedCompanion: voucher.isPairedCompanion,
      };
    });

    // Only sum invoice amounts (never double-count itineraries!)
    const sheetSubtotalCents = slots.reduce(
      (sum, slot) =>
        slot.document.kind === 'invoice' ? sum + slot.document.totalAmountCents : sum,
      0,
    );

    return {
      sheetNumber: sheetIdx + 1,
      totalSheets,
      layout: config.layout,
      pageWidthMm: A4_WIDTH_MM,
      pageHeightMm: A4_HEIGHT_MM,
      bindingStrip: { x: 0, y: 0, width: bindingMargin, height: A4_HEIGHT_MM },
      bindingHoles,
      cutLines,
      slots,
      sheetSubtotalCents,
    };
  });

  const totalClaimCents = selectedInvoices.reduce((acc, inv) => acc + inv.totalAmountCents, 0);

  return {
    config,
    sheets,
    totalVouchers: ordered.length,
    totalInvoices: selectedInvoices.length,
    totalItineraries: selectedItineraries.length,
    totalClaimCents,
  };
}
