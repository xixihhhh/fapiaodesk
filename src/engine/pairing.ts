import { type InvoiceRecord, type PairedGroup, type PairingResult } from './types.js';
import { formatCNY } from './money.js';

function daysBetween(dateA: string, dateB: string): number {
  const tA = Date.parse(dateA);
  const tB = Date.parse(dateB);
  if (!Number.isFinite(tA) || !Number.isFinite(tB)) return 999;
  return Math.round((tA - tB) / 86_400_000);
}

/**
 * Automatically pairs ride-hailing / railway itineraries (滴滴 / 高德 / 曹操 / 12306)
 * with their corresponding transport invoices using:
 * 1) Exact integer-cent amount match (required!)
 * 2) Provider / seller keyword affinity (e.g. 滴滴出行 <-> 滴滴出行科技有限公司)
 * 3) Date proximity (invoice typically issued on or within 14 days after tripEndDate)
 *
 * Uses greedy highest-score 1-to-1 bipartite matching so each itinerary binds to at most one invoice.
 */
export function pairItineraries(records: readonly InvoiceRecord[]): PairingResult {
  const invoices = records.filter((r) => r.kind === 'invoice');
  const itineraries = records.filter((r) => r.kind === 'itinerary');

  interface CandidateEdge {
    invoice: InvoiceRecord;
    itinerary: InvoiceRecord;
    score: number;
    reasonZh: string;
    reasonEn: string;
  }

  const edges: CandidateEdge[] = [];

  for (const itin of itineraries) {
    const provider = itin.itinerary?.provider ?? 'other';
    const tripEnd = itin.itinerary?.tripEndDate ?? itin.issueDate;

    for (const inv of invoices) {
      // A train or airline receipt cannot substantiate a similarly priced ride.
      if (inv.travelTicket && (inv.travelTicket.kind !== 'rail' || provider !== '12306')) continue;
      // Exact cent match required for finance-grade itinerary binding
      if (inv.totalAmountCents !== itin.totalAmountCents || inv.totalAmountCents <= 0) {
        continue;
      }

      let score = 50; // Base score for exact cent match
      const reasonsZh: string[] = [`金额完全一致 (${formatCNY(inv.totalAmountCents)})`];
      const reasonsEn: string[] = [`Exact amount (${formatCNY(inv.totalAmountCents)})`];

      // Transport category affinity
      if (inv.category === 'transport') {
        score += 20;
      }

      // Provider name affinity
      const sellerLower = `${inv.sellerName} ${inv.itemSummary}`.toLowerCase();
      if (
        (provider === 'didi' && /滴滴|小桔|didi/.test(sellerLower)) ||
        (provider === 'amap' && /高德|出行|运输|客运/.test(sellerLower)) ||
        (provider === '12306' && /铁路|12306|客运/.test(sellerLower)) ||
        (provider === 'caocao' && /曹操|吉利/.test(sellerLower))
      ) {
        score += 25;
        reasonsZh.push('平台与销方匹配');
        reasonsEn.push('Provider matched');
      }

      // Date proximity: invoice issueDate is typically [tripEnd - 1d .. tripEnd + 30d]
      const deltaDays = daysBetween(inv.issueDate, tripEnd);
      if (deltaDays >= -1 && deltaDays <= 7) {
        score += 15;
        reasonsZh.push(`开票日期相近 (+${Math.max(0, deltaDays)}天)`);
        reasonsEn.push(`Date proximity (+${Math.max(0, deltaDays)}d)`);
      } else if (deltaDays > 7 && deltaDays <= 35) {
        score += 6;
        reasonsZh.push(`开票相隔 ${deltaDays} 天`);
        reasonsEn.push(`Issued +${deltaDays}d after trip`);
      } else if (deltaDays < -3 || deltaDays > 60) {
        score -= 20;
      }

      if (score >= 50) {
        edges.push({
          invoice: inv,
          itinerary: itin,
          score,
          reasonZh: reasonsZh.join(' · '),
          reasonEn: reasonsEn.join(' · '),
        });
      }
    }
  }

  // Sort by highest score descending, then closest date, then deterministic ID order
  edges.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.invoice.id.localeCompare(b.invoice.id);
  });

  const pairedInvoiceIds = new Set<string>();
  const pairedItineraryIds = new Set<string>();
  const invoiceToItinerary: Record<string, InvoiceRecord> = {};
  const itineraryToInvoice: Record<string, InvoiceRecord> = {};
  const edgeByInvoiceId = new Map<string, CandidateEdge>();

  for (const edge of edges) {
    if (pairedInvoiceIds.has(edge.invoice.id) || pairedItineraryIds.has(edge.itinerary.id)) {
      continue;
    }
    pairedInvoiceIds.add(edge.invoice.id);
    pairedItineraryIds.add(edge.itinerary.id);
    invoiceToItinerary[edge.invoice.id] = edge.itinerary;
    itineraryToInvoice[edge.itinerary.id] = edge.invoice;
    edgeByInvoiceId.set(edge.invoice.id, edge);
  }

  const groups: PairedGroup[] = invoices.map((inv) => {
    const edge = edgeByInvoiceId.get(inv.id);
    return {
      groupId: `grp-${inv.id}`,
      primary: inv,
      attachedItinerary: edge?.itinerary,
      matchScore: edge?.score ?? 0,
      matchReasonZh: edge?.reasonZh ?? '',
      matchReasonEn: edge?.reasonEn ?? '',
    };
  });

  const unmatchedItineraries = itineraries.filter((it) => !pairedItineraryIds.has(it.id));

  return {
    groups,
    pairedInvoiceIds,
    pairedItineraryIds,
    unmatchedItineraries,
    invoiceToItinerary,
    itineraryToInvoice,
  };
}
