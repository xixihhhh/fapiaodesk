import { blockedTravel } from './travel-tickets.js';
import {
  ALL_CATEGORIES,
  type AuditIssue,
  type AuditReport,
  type CompanyProfile,
  type InvoiceCategory,
  type InvoiceRecord,
  type LedgerEntry,
  type PairingResult,
} from './types.js';
import { formatCNY } from './money.js';
import { pairItineraries } from './pairing.js';
import {
  evaluateReimbursementPolicy,
  isPersonalBuyerName,
  isValidCorporateTaxId,
  type ReimbursementPolicy,
} from './policy.js';

/**
 * Canonical deduplication key:
 * - 20-digit 数电票号: EINV:<20-digit>
 * - Legacy invoice with code + number: LEGACY:<code>:<number>
 * - Fallback 8+ digit number: INV:<number>
 * - Itinerary: ITIN:<provider>:<startDate>:<endDate>:<cents>:<tripCount>
 */
export function getCanonicalInvoiceKey(record: Pick<InvoiceRecord, 'kind' | 'invoiceNumber' | 'invoiceCode' | 'totalAmountCents' | 'itinerary' | 'issueDate'>): string {
  if (record.kind === 'itinerary') {
    const p = record.itinerary?.provider ?? 'other';
    const start = record.itinerary?.tripStartDate ?? record.issueDate;
    const end = record.itinerary?.tripEndDate ?? record.issueDate;
    const cnt = record.itinerary?.tripCount ?? 1;
    return `ITIN:${p}:${start}:${end}:${record.totalAmountCents}:${cnt}`;
  }

  const num = record.invoiceNumber.replace(/\s+/g, '');
  const code = record.invoiceCode?.replace(/\s+/g, '') ?? '';

  if (/^\d{20}$/.test(num)) {
    return `EINV:${num}`;
  }
  if (code && num) {
    return `LEGACY:${code}:${num}`;
  }
  if (num) {
    return `INV:${num}`;
  }
  return `ANON:${record.issueDate}:${record.totalAmountCents}`;
}

function ticketKey(record: InvoiceRecord): string | undefined {
  const ticket = record.travelTicket;
  if (!ticket?.ticketNumber) return;
  return ticket.kind + ':' + ticket.ticketNumber.replace(/[\s-]/g, '').toUpperCase();
}

export function normalizeTaxId(raw: string | undefined): string {
  return (raw ?? '').replace(/[\s-]/g, '').toUpperCase();
}

export function normalizeCompanyName(raw: string | undefined): string {
  return (raw ?? '')
    .trim()
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, '');
}

/**
 * Create LedgerEntry snapshots from selected valid invoices when archiving a claim batch.
 */
export function createLedgerEntriesFromBatch(
  records: readonly InvoiceRecord[],
  batchName: string,
  claimedAt = new Date().toISOString().slice(0, 10),
): LedgerEntry[] {
  const entries: LedgerEntry[] = [];
  const seen = new Set<string>();

  for (const r of records) {
    if (r.kind !== 'invoice' || !r.selected || blockedTravel(r)) continue;
    const key = getCanonicalInvoiceKey(r);
    const ticket = ticketKey(r);
    if (seen.has(key) || (ticket && seen.has(ticket))) continue;
    seen.add(key);
    if (ticket) seen.add(ticket);
    entries.push({
      key,
      travelTicketKey: ticket,
      invoiceNumber: r.invoiceNumber,
      invoiceCode: r.invoiceCode,
      totalAmountCents: r.totalAmountCents,
      sellerName: r.sellerName,
      issueDate: r.issueDate,
      category: r.category,
      batchName,
      claimedAt,
    });
  }

  return entries;
}

/**
 * Merge new ledger entries into existing local history without duplicating existing keys.
 */
export function mergeLedgerEntries(
  existing: readonly LedgerEntry[],
  incoming: readonly LedgerEntry[],
): LedgerEntry[] {
  const map = new Map<string, LedgerEntry>();
  for (const e of existing) {
    map.set(e.key, e);
  }
  for (const e of incoming) {
    if (!map.has(e.key)) {
      map.set(e.key, e);
    }
  }
  return Array.from(map.values()).sort((a, b) => b.claimedAt.localeCompare(a.claimedAt));
}

export interface AuditOptions {
  companyProfile: CompanyProfile;
  historyLedger: readonly LedgerEntry[];
  pairing?: PairingResult;
  /** Reference "today" date YYYY-MM-DD for deterministic stale-invoice & cross-year checks */
  referenceDate?: string;
  /** Optional Enterprise Reimbursement Policy Engine configuration */
  policy?: ReimbursementPolicy;
}

/**
 * Comprehensive Cross-Month Duplicate-Claim Blocker & Finance Compliance Auditor.
 */
export function auditBatch(
  records: readonly InvoiceRecord[],
  options: AuditOptions,
): AuditReport {
  const { companyProfile, historyLedger } = options;
  const pairing = options.pairing ?? pairItineraries(records);
  const referenceDate = options.referenceDate ?? new Date().toISOString().slice(0, 10);

  const issues: AuditIssue[] = [];
  const issuesByDocId: Record<string, AuditIssue[]> = {};
  const addIssue = (issue: AuditIssue): void => {
    issues.push(issue);
    if (!issuesByDocId[issue.documentId]) {
      issuesByDocId[issue.documentId] = [];
    }
    issuesByDocId[issue.documentId]!.push(issue);
  };

  let seq = 0;
  const nextId = () => `aud-${++seq}`;

  // Build lookup map of past claimed ledger entries
  const ledgerByKey = new Map<string, LedgerEntry>();
  const ledgerByNumber = new Map<string, LedgerEntry>();
  const priorTickets = new Map<string, LedgerEntry>();
  for (const entry of historyLedger) {
    ledgerByKey.set(entry.key, entry);
    if (entry.travelTicketKey) priorTickets.set(entry.travelTicketKey, entry);
    if (entry.invoiceNumber) {
      ledgerByNumber.set(entry.invoiceNumber.replace(/\s+/g, ''), entry);
    }
  }

  // Track duplicates within current batch
  const firstSeenByKey = new Map<string, InvoiceRecord>();
  const byTicket = new Map<string, InvoiceRecord>();
  // A refund may arrive after the sale in the same batch. The import order must
  // not determine whether the original is offered for reimbursement.
  const cancelledKeys = new Set<string>();
  for (const r of records) {
    if (!r.travelTicket || r.travelTicket.status === 'valid') continue;
    if (r.invoiceNumber) cancelledKeys.add(getCanonicalInvoiceKey(r));
    const ticket = ticketKey(r);
    if (ticket) cancelledKeys.add(ticket);
  }

  const expectedTaxId = normalizeTaxId(companyProfile.taxId);
  const expectedBuyerName = normalizeCompanyName(companyProfile.companyName);

  for (const doc of records) {
    const key = getCanonicalInvoiceKey(doc);

    // 1. In-batch duplicate detection (exact 20-digit or legacy code+number)
    const ticket = ticketKey(doc);
    const first = firstSeenByKey.get(key) ?? (ticket ? byTicket.get(ticket) : undefined);
    if (first && (doc.kind === 'invoice' || doc.invoiceNumber)) {
      addIssue({
        id: nextId(),
        code: 'DUPLICATE_IN_BATCH',
        severity: 'blocker',
        documentId: doc.id,
        relatedDocumentId: first.id,
        titleZh: '当前批次重复发票',
        titleEn: 'Duplicate Invoice in Current Batch',
        detailZh: `票号 ${doc.invoiceNumber} 与当前批次中的「${first.fileName}」完全重复，已自动阻断防重报。`,
        detailEn: `Invoice #${doc.invoiceNumber} duplicates "${first.fileName}" in the current batch.`,
      });
    } else {
      firstSeenByKey.set(key, doc);
      if (ticket) byTicket.set(ticket, doc);
    }

    if (doc.kind === 'invoice') {
      const cancelled = !!doc.travelTicket && (doc.travelTicket.status !== 'valid'
        || cancelledKeys.has(key) || !!ticket && cancelledKeys.has(ticket));
      if (cancelled || blockedTravel(doc)) {
        addIssue({
          id: nextId(), documentId: doc.id, severity: 'blocker',
          code: cancelled ? 'TRAVEL_TICKET_CANCELLED' : 'TRAVEL_TICKET_INCOMPLETE',
          titleZh: cancelled ? '客票已退票或作废' : '客票信息不完整',
          titleEn: cancelled ? 'Refunded or void ticket' : 'Incomplete ticket',
          detailZh: cancelled ? '该票不计入报销，请核对原件。' : '请核对票号及含税总额后再报销。',
          detailEn: cancelled ? 'This ticket is excluded from the claim.' : 'Check the ticket number and total before claiming.',
        });
      }

      if (doc.travelTicket && !cancelled && !blockedTravel(doc) && ['estimated', 'unavailable'].includes(doc.travelTicket.vatSource)) {
        addIssue({
          id: nextId(), documentId: doc.id, severity: 'warning', code: 'TRAVEL_VAT_REVIEW',
          titleZh: '请核对客票税额', titleEn: 'Verify ticket VAT',
          detailZh: doc.travelTicket.vatSource === 'estimated'
            ? '未读到票面税额，当前为估算值，报销前请核对。' : '未读到票面税额，请核对原件。',
          detailEn: 'VAT was not printed or could not be read. Verify any estimate against the original.',
        });
      }

      // 2. Cross-month / historical ledger duplicate detection
      const past =
        ledgerByKey.get(key) ?? (ticket ? priorTickets.get(ticket) : undefined) ??
        (doc.invoiceNumber ? ledgerByNumber.get(doc.invoiceNumber.replace(/\s+/g, '')) : undefined);
      if (past) {
        addIssue({
          id: nextId(),
          code: 'DUPLICATE_IN_LEDGER',
          severity: 'blocker',
          documentId: doc.id,
          pastClaim: {
            batchName: past.batchName,
            claimedAt: past.claimedAt,
          },
          titleZh: '跨月历史重复报销',
          titleEn: 'Already Claimed in Past Batch',
          detailZh: `数电票号 ${doc.invoiceNumber} 已于「${past.batchName}」（${past.claimedAt}）报销过，严禁重复提交！`,
          detailEn: `Invoice #${doc.invoiceNumber} was already claimed in "${past.batchName}" on ${past.claimedAt}.`,
        });
      }

      // 3. Buyer Tax ID verification (抬头税号核验)
      // When policy.requireCorporateBuyerTaxId is active, policy.ts handles empty/personal/malformed tax IDs cleanly;
      // dedup.ts still verifies non-empty corporate tax IDs against companyProfile.taxId.
      const docTaxId = normalizeTaxId(doc.buyerTaxId);
      const policyHandlesMissingOrPersonal = Boolean(options.policy?.requireCorporateBuyerTaxId);
      if (companyProfile.strictTaxIdCheck && expectedTaxId) {
        if (!docTaxId) {
          if (!policyHandlesMissingOrPersonal) {
            addIssue({
              id: nextId(),
              code: 'BUYER_TAX_ID_MISMATCH',
              severity: 'blocker',
              documentId: doc.id,
              titleZh: '缺少购买方税号',
              titleEn: 'Missing Buyer Tax ID',
              detailZh: `该发票购买方税号为空（可能为个人抬头「${doc.buyerName || '未知'}」），本司要求税号为 ${expectedTaxId}。`,
              detailEn: `Buyer Tax ID is missing (buyer: "${doc.buyerName || 'Unknown'}"). Expected ${expectedTaxId}.`,
            });
          }
        } else if (
          docTaxId !== expectedTaxId &&
          (!policyHandlesMissingOrPersonal ||
            (isValidCorporateTaxId(docTaxId) && !isPersonalBuyerName(doc.buyerName)))
        ) {
          addIssue({
            id: nextId(),
            code: 'BUYER_TAX_ID_MISMATCH',
            severity: 'blocker',
            documentId: doc.id,
            titleZh: '抬头税号不符',
            titleEn: 'Buyer Tax ID Mismatch',
            detailZh: `票面税号 ${docTaxId}（${doc.buyerName || '未填抬头'}）与本司税号 ${expectedTaxId} 不一致，财务将退单！`,
            detailEn: `Invoice tax ID ${docTaxId} (${doc.buyerName || 'N/A'}) does not match company tax ID ${expectedTaxId}.`,
          });
        }
      }

      // 4. Optional strict Buyer Name verification
      if (companyProfile.strictBuyerNameCheck && expectedBuyerName) {
        const docBuyer = normalizeCompanyName(doc.buyerName);
        if (docBuyer && docBuyer !== expectedBuyerName) {
          addIssue({
            id: nextId(),
            code: 'BUYER_NAME_MISMATCH',
            severity: 'warning',
            documentId: doc.id,
            titleZh: '购买方名称不一致',
            titleEn: 'Buyer Company Name Mismatch',
            detailZh: `票面抬头「${doc.buyerName}」与设定公司名「${companyProfile.companyName}」不完全一致。`,
            detailEn: `Buyer name "${doc.buyerName}" differs from "${companyProfile.companyName}".`,
          });
        }
      }

      // 5. Invoice number format validation
      const cleanNum = doc.invoiceNumber.replace(/\s+/g, '');
      if (!/^\d{20}$/.test(cleanNum) && !/^\d{8}$/.test(cleanNum) &&
          !(doc.travelTicket?.kind === 'flight' && /^\d{13}$/.test(cleanNum))) {
        addIssue({
          id: nextId(),
          code: 'INVALID_INVOICE_NUMBER',
          severity: 'warning',
          documentId: doc.id,
          titleZh: '发票号码格式异常',
          titleEn: 'Non-Standard Invoice Number',
          detailZh: `当前票号「${doc.invoiceNumber || '空'}」不是标准的 20 位全电票号或 8 位传统票号，请人工核对。`,
          detailEn: `Number "${doc.invoiceNumber || 'empty'}" is neither a 20-digit e-invoice nor 8-digit legacy number.`,
        });
      }

      // 6. Exact integer-cent tax math verification (Pre-Tax + Tax === Total)
      if (doc.amountWithoutTaxCents + doc.taxAmountCents !== doc.totalAmountCents) {
        const expected = doc.amountWithoutTaxCents + doc.taxAmountCents;
        addIssue({
          id: nextId(),
          code: 'AMOUNT_MATH_MISMATCH',
          severity: 'warning',
          documentId: doc.id,
          titleZh: '价税合计勾稽异常',
          titleEn: 'Pre-Tax + Tax Math Mismatch',
          detailZh: `不含税金额 (${formatCNY(doc.amountWithoutTaxCents)}) + 税额 (${formatCNY(doc.taxAmountCents)}) = ${formatCNY(expected)}，与价税合计 ${formatCNY(doc.totalAmountCents)} 存在偏差。`,
          detailEn: `Pre-tax (${formatCNY(doc.amountWithoutTaxCents)}) + tax (${formatCNY(doc.taxAmountCents)}) = ${formatCNY(expected)}, differs from total ${formatCNY(doc.totalAmountCents)}.`,
        });
      }

      // 7. Negative red-ink invoice notice (红字发票)
      if (doc.totalAmountCents < 0) {
        addIssue({
          id: nextId(),
          code: 'NEGATIVE_RED_INVOICE',
          severity: 'warning',
          documentId: doc.id,
          titleZh: '红字冲红发票',
          titleEn: 'Negative Red-Ink Credit Note',
          detailZh: `该票金额为负数 (${formatCNY(doc.totalAmountCents)})，属于红字冲红发票，请确认是否需与原蓝字票抵扣。`,
          detailEn: `Negative total (${formatCNY(doc.totalAmountCents)}) indicates a red-ink credit note.`,
        });
      }

      // 8. Stale invoice date check (delegated to Enterprise Policy Engine when policy is supplied)
      if (!options.policy && companyProfile.maxInvoiceAgeDays > 0 && doc.issueDate) {
        const refTs = Date.parse(referenceDate);
        const docTs = Date.parse(doc.issueDate);
        if (Number.isFinite(refTs) && Number.isFinite(docTs)) {
          const ageDays = Math.floor((refTs - docTs) / 86_400_000);
          if (ageDays > companyProfile.maxInvoiceAgeDays) {
            addIssue({
              id: nextId(),
              code: 'STALE_INVOICE_DATE',
              severity: 'info',
              documentId: doc.id,
              titleZh: '跨期超龄发票提醒',
              titleEn: 'Stale Invoice Age Warning',
              detailZh: `开票日期 ${doc.issueDate} 距今已 ${ageDays} 天（超过设定的 ${companyProfile.maxInvoiceAgeDays} 天报销有效期）。`,
              detailEn: `Issued on ${doc.issueDate} (${ageDays} days ago), exceeding the ${companyProfile.maxInvoiceAgeDays}-day policy.`,
            });
          }
        }
      }
    } else if (doc.kind === 'itinerary') {
      // 9. Orphaned itinerary without a matching transport invoice
      if (!pairing.pairedItineraryIds.has(doc.id)) {
        addIssue({
          id: nextId(),
          code: 'ORPHANED_ITINERARY',
          severity: 'warning',
          documentId: doc.id,
          titleZh: '孤立行程单（未匹配发票）',
          titleEn: 'Orphaned Itinerary Without Invoice',
          detailZh: `${doc.sellerName}（${formatCNY(doc.totalAmountCents)}）在当前批次中未找到金额一致的交通发票，财务通常要求行程单与发票成对提交。`,
          detailEn: `No transport invoice matches ${formatCNY(doc.totalAmountCents)} for this itinerary.`,
        });
      }
    }
  }

  // 10. Consecutive-number split anomaly detection (same seller + same issueDate + consecutive 20-digit invoice numbers!)
  const invoicesBySellerAndDate = new Map<string, InvoiceRecord[]>();
  for (const doc of records) {
    if (doc.kind !== 'invoice') continue;
    if (!/^\d{8,20}$/.test(doc.invoiceNumber)) continue;
    const sellerKey = `${normalizeTaxId(doc.sellerTaxId) || normalizeCompanyName(doc.sellerName)}|${doc.issueDate}`;
    const list = invoicesBySellerAndDate.get(sellerKey) ?? [];
    list.push(doc);
    invoicesBySellerAndDate.set(sellerKey, list);
  }

  for (const group of invoicesBySellerAndDate.values()) {
    if (group.length < 2) continue;
    // Sort by BigInt invoice number
    const sorted = [...group].sort((a, b) => {
      const ba = BigInt(a.invoiceNumber);
      const bb = BigInt(b.invoiceNumber);
      return ba < bb ? -1 : ba > bb ? 1 : 0;
    });
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1]!;
      const curr = sorted[i]!;
      const diff = BigInt(curr.invoiceNumber) - BigInt(prev.invoiceNumber);
      if (diff >= 1n && diff <= 3n) {
        addIssue({
          id: nextId(),
          code: 'CONSECUTIVE_SPLIT_SUSPECT',
          severity: 'warning',
          documentId: curr.id,
          relatedDocumentId: prev.id,
          titleZh: '疑似连号拆分发票',
          titleEn: 'Consecutive-Number Split Anomaly',
          detailZh: `与同日同销方「${prev.sellerName}」的票号 ${prev.invoiceNumber} 仅相差 ${diff.toString()} 号（${formatCNY(prev.totalAmountCents)} + ${formatCNY(curr.totalAmountCents)}），财务审计可能关注拆单风险。`,
          detailEn: `Invoice number is only +${diff.toString()} from ${prev.invoiceNumber} issued same day by ${prev.sellerName} — potential split-invoice audit trigger.`,
        });
      }
    }
  }

  // 11. Enterprise Reimbursement Policy Engine rules (cross-year, stale, category caps, personal/missing tax ID)
  if (options.policy) {
    const policyIssues = evaluateReimbursementPolicy(records, options.policy, {
      referenceDate,
      startSeq: seq,
    });
    for (const pIssue of policyIssues) {
      addIssue(pIssue);
    }
  }

  // Aggregate counters & financials (NOTE: itineraries never double-count into reimbursement totals!)
  const blockerDocIds = new Set<string>();
  const warningDocIds = new Set<string>();
  let blockerCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  let duplicateCount = 0;
  let taxMismatchCount = 0;
  let policyViolationCount = 0;

  for (const issue of issues) {
    if (issue.severity === 'blocker') {
      blockerCount += 1;
      blockerDocIds.add(issue.documentId);
    } else if (issue.severity === 'warning') {
      warningCount += 1;
      warningDocIds.add(issue.documentId);
    } else {
      infoCount += 1;
    }
    if (issue.code === 'DUPLICATE_IN_BATCH' || issue.code === 'DUPLICATE_IN_LEDGER') {
      duplicateCount += 1;
    }
    if (
      issue.code === 'BUYER_TAX_ID_MISMATCH' ||
      issue.code === 'PERSONAL_OR_MISSING_BUYER_TAX_ID'
    ) {
      taxMismatchCount += 1;
    }
    if (
      issue.code === 'CROSS_YEAR_INVOICE' ||
      issue.code === 'STALE_INVOICE_DATE' ||
      issue.code === 'CATEGORY_SINGLE_CAP_EXCEEDED' ||
      issue.code === 'CATEGORY_DAILY_CAP_EXCEEDED' ||
      issue.code === 'PERSONAL_OR_MISSING_BUYER_TAX_ID'
    ) {
      policyViolationCount += 1;
    }
  }

  const categoryTotalsCents: Record<InvoiceCategory, number> = {
    dining: 0,
    transport: 0,
    lodging: 0,
    office: 0,
    telecom: 0,
    other: 0,
  };
  const categoryCounts: Record<InvoiceCategory, number> = {
    dining: 0,
    transport: 0,
    lodging: 0,
    office: 0,
    telecom: 0,
    other: 0,
  };

  let clearCount = 0;
  let selectedInvoiceCount = 0;
  let selectedItineraryCount = 0;
  let selectedTotalCents = 0;
  let selectedWithoutTaxCents = 0;
  let selectedTaxCents = 0;
  let blockedTotalCents = 0;

  for (const doc of records) {
    const hasBlocker = blockerDocIds.has(doc.id);
    const hasWarning = warningDocIds.has(doc.id);
    if (!hasBlocker && !hasWarning) {
      clearCount += 1;
    }
    if (doc.kind === 'invoice') {
      if (hasBlocker) {
        blockedTotalCents += doc.totalAmountCents;
      }
      if (doc.selected && !blockedTravel(doc)) {
        selectedInvoiceCount += 1;
        selectedTotalCents += doc.totalAmountCents;
        selectedWithoutTaxCents += doc.amountWithoutTaxCents;
        selectedTaxCents += doc.taxAmountCents;
        const cat = ALL_CATEGORIES.includes(doc.category) ? doc.category : 'other';
        categoryTotalsCents[cat] += doc.totalAmountCents;
        categoryCounts[cat] += 1;
      }
    } else if (doc.selected) {
      selectedItineraryCount += 1;
    }
  }

  return {
    issues,
    issuesByDocId,
    blockerDocIds,
    warningDocIds,
    blockerCount,
    warningCount,
    infoCount,
    clearCount,
    duplicateCount,
    taxMismatchCount,
    policyViolationCount,
    selectedInvoiceCount,
    selectedItineraryCount,
    selectedTotalCents,
    selectedWithoutTaxCents,
    selectedTaxCents,
    blockedTotalCents,
    categoryTotalsCents,
    categoryCounts,
  };
}
