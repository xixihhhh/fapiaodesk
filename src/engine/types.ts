export type InvoiceCategory =
  | 'dining'
  | 'transport'
  | 'lodging'
  | 'office'
  | 'telecom'
  | 'other';

export type DocumentKind = 'invoice' | 'itinerary';

export type SourceFormat = 'xml' | 'ofd' | 'pdf' | 'qr' | 'manual';

export type AuditSeverity = 'blocker' | 'warning' | 'info';

export type AuditIssueCode =
  | 'DUPLICATE_IN_BATCH'
  | 'DUPLICATE_IN_LEDGER'
  | 'BUYER_TAX_ID_MISMATCH'
  | 'BUYER_NAME_MISMATCH'
  | 'CONSECUTIVE_SPLIT_SUSPECT'
  | 'ORPHANED_ITINERARY'
  | 'AMOUNT_MATH_MISMATCH'
  | 'NEGATIVE_RED_INVOICE'
  | 'INVALID_INVOICE_NUMBER'
  | 'TRAVEL_TICKET_CANCELLED'
  | 'TRAVEL_TICKET_INCOMPLETE'
  | 'TRAVEL_VAT_REVIEW'
  | 'STALE_INVOICE_DATE'
  | 'CROSS_YEAR_INVOICE'
  | 'CATEGORY_SINGLE_CAP_EXCEEDED'
  | 'CATEGORY_DAILY_CAP_EXCEEDED'
  | 'PERSONAL_OR_MISSING_BUYER_TAX_ID';

export interface ItineraryRouteItem {
  index: number;
  date: string;
  time?: string;
  city?: string;
  serviceType?: string;
  from: string;
  to: string;
  distanceKm?: number;
  amountCents: number;
}

export interface ItineraryDetails {
  provider: 'didi' | 'amap' | '12306' | 'caocao' | 'other';
  providerLabel: string;
  passengerName?: string;
  phoneMasked?: string;
  tripCount: number;
  tripStartDate: string;
  tripEndDate: string;
  city?: string;
  routes: ItineraryRouteItem[];
}

export interface InvoiceLineItem {
  name: string;
  spec?: string;
  unit?: string;
  quantity?: number;
  unitPriceCents?: number;
  amountWithoutTaxCents: number;
  taxRate?: string;
  taxAmountCents: number;
}

export interface TravelLeg {
  number: string;
  departure: string;
  arrival: string;
  date: string;
  time?: string;
}

export interface TravelTicket {
  kind: 'rail' | 'flight';
  ticketNumber: string;
  passengerName: string;
  travelDate: string;
  trainNumber?: string;
  flightNumber?: string;
  departureStation: string;
  arrivalStation: string;
  legs: TravelLeg[];
  fareCents: number;
  fuelSurchargeCents: number;
  airportFeeCents: number;
  otherTaxesCents: number;
  deductibleVatCents: number;
  vatSource: 'stated' | 'estimated' | 'manual' | 'unavailable';
  status: 'valid' | 'voided' | 'refunded';
}

export interface InvoiceRecord {
  id: string;
  fileName: string;
  format: SourceFormat;
  kind: DocumentKind;
  /** 20-digit 数电票号 or 8-digit legacy invoice number (or itinerary sheet code) */
  invoiceNumber: string;
  /** Legacy 10/12-digit invoice code (发票代码), empty for pure 数电票 */
  invoiceCode?: string;
  /** YYYY-MM-DD */
  issueDate: string;
  /** Full timestamp if available */
  issueTime?: string;
  sellerName: string;
  sellerTaxId: string;
  buyerName: string;
  buyerTaxId: string;
  /** Exact integer cents (分) — zero IEEE-754 float drift */
  amountWithoutTaxCents: number;
  taxAmountCents: number;
  totalAmountCents: number;
  taxRate?: string;
  itemSummary: string;
  lineItems?: InvoiceLineItem[];
  category: InvoiceCategory;
  invoiceTypeLabel?: string;
  remark?: string;
  itinerary?: ItineraryDetails;
  travelTicket?: TravelTicket;
  /** Welcome data is replaced when actual documents are imported. */
  example?: boolean;
  /** Included in active reimbursement submission */
  selected: boolean;
  /** Manually reviewed / confirmed by user */
  verified: boolean;
  /** Pinned in DP budget matcher (must be included) */
  pinned?: boolean;
  parseWarnings?: string[];
}

export interface LedgerEntry {
  key: string;
  travelTicketKey?: string;
  invoiceNumber: string;
  invoiceCode?: string;
  totalAmountCents: number;
  sellerName: string;
  issueDate: string;
  category: InvoiceCategory;
  batchName: string;
  claimedAt: string;
}

export interface CompanyProfile {
  companyName: string;
  taxId: string;
  claimantName: string;
  department: string;
  strictTaxIdCheck: boolean;
  strictBuyerNameCheck: boolean;
  maxInvoiceAgeDays: number;
}

export interface AuditIssue {
  id: string;
  code: AuditIssueCode;
  severity: AuditSeverity;
  documentId: string;
  relatedDocumentId?: string;
  pastClaim?: {
    batchName: string;
    claimedAt: string;
  };
  titleZh: string;
  titleEn: string;
  detailZh: string;
  detailEn: string;
}

export interface PairedGroup {
  groupId: string;
  primary: InvoiceRecord;
  attachedItinerary?: InvoiceRecord;
  matchScore: number;
  matchReasonZh: string;
  matchReasonEn: string;
}

export interface PairingResult {
  groups: PairedGroup[];
  pairedInvoiceIds: Set<string>;
  pairedItineraryIds: Set<string>;
  unmatchedItineraries: InvoiceRecord[];
  invoiceToItinerary: Record<string, InvoiceRecord>;
  itineraryToInvoice: Record<string, InvoiceRecord>;
}

export interface AuditReport {
  issues: AuditIssue[];
  issuesByDocId: Record<string, AuditIssue[]>;
  blockerDocIds: Set<string>;
  warningDocIds: Set<string>;
  blockerCount: number;
  warningCount: number;
  infoCount: number;
  clearCount: number;
  duplicateCount: number;
  taxMismatchCount: number;
  policyViolationCount: number;
  selectedInvoiceCount: number;
  selectedItineraryCount: number;
  selectedTotalCents: number;
  selectedWithoutTaxCents: number;
  selectedTaxCents: number;
  blockedTotalCents: number;
  categoryTotalsCents: Record<InvoiceCategory, number>;
  categoryCounts: Record<InvoiceCategory, number>;
}

export type BudgetMatchMode = 'max-under' | 'closest';

export interface BudgetMatchOptions {
  capCents: number;
  mode: BudgetMatchMode;
  categories?: InvoiceCategory[];
  excludeDocIds?: Set<string>;
  pinnedDocIds?: Set<string>;
  maxResults?: number;
  /** Maximum overspend tolerated in 'closest' mode (default 15% of cap or ¥150) */
  overspendToleranceCents?: number;
}

export interface BudgetMatchSolution {
  rank: number;
  invoiceIds: string[];
  totalCents: number;
  /** totalCents - capCents (negative = unused quota, 0 = exact hit, positive = overspend) */
  diffCents: number;
  utilizationPct: number;
  exactMatch: boolean;
  itemCount: number;
}

export interface BudgetMatchResult {
  capCents: number;
  mode: BudgetMatchMode;
  candidateCount: number;
  pinnedCount: number;
  solutions: BudgetMatchSolution[];
  elapsedMs: number;
  algorithmUsed: 'meet-in-the-middle' | 'dp-exact' | 'branch-and-bound';
}

export type ImpositionLayout = '2up' | '4up';

export interface ImpositionConfig {
  layout: ImpositionLayout;
  /** Left binding punch margin in mm (default 15mm) */
  bindingMarginMm: number;
  /** Top/Right/Bottom outer margin in mm (default 8mm) */
  outerMarginMm: number;
  /** Gutter between vouchers in mm (default 6mm) */
  gutterMm: number;
  /** Inner safety inset protecting electronic red seals from edge clipping (default 3mm) */
  sealSafetyInsetMm: number;
  showCutLines: boolean;
  showBindingHoles: boolean;
  showHeaderFooter: boolean;
  keepPairedAdjacent: boolean;
  includeCoverSheet: boolean;
  batchTitle: string;
}

export interface RectMm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LineSegmentMm {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface CircleMm {
  cx: number;
  cy: number;
  r: number;
}

export interface ImpositionSlot {
  slotIndex: number;
  row: number;
  col: number;
  /** Outer cell box (between cut lines) in mm from top-left of A4 */
  outerBox: RectMm;
  /** Safe printable content box after seal safety inset in mm */
  contentBox: RectMm;
  document: InvoiceRecord;
  pairedPartnerId?: string;
  isPairedCompanion: boolean;
}

export interface ImpositionSheet {
  sheetNumber: number;
  totalSheets: number;
  layout: ImpositionLayout;
  pageWidthMm: number;
  pageHeightMm: number;
  bindingStrip: RectMm;
  bindingHoles: CircleMm[];
  cutLines: LineSegmentMm[];
  slots: ImpositionSlot[];
  sheetSubtotalCents: number;
}

export interface ImpositionPlan {
  config: ImpositionConfig;
  sheets: ImpositionSheet[];
  totalVouchers: number;
  totalInvoices: number;
  totalItineraries: number;
  totalClaimCents: number;
}

export const ALL_CATEGORIES: InvoiceCategory[] = [
  'dining',
  'transport',
  'lodging',
  'office',
  'telecom',
  'other',
];

export const CATEGORY_META: Record<
  InvoiceCategory,
  { zh: string; en: string; shortZh: string; shortEn: string }
> = {
  dining: { zh: '餐饮招待', en: 'Dining', shortZh: '餐饮', shortEn: 'Dining' },
  transport: { zh: '交通出行', en: 'Transport', shortZh: '交通', shortEn: 'Transit' },
  lodging: { zh: '差旅住宿', en: 'Lodging', shortZh: '住宿', shortEn: 'Hotel' },
  office: { zh: '办公采购', en: 'Office', shortZh: '办公', shortEn: 'Office' },
  telecom: { zh: '通信网络', en: 'Telecom', shortZh: '通信', shortEn: 'Telecom' },
  other: { zh: '其他费用', en: 'Other', shortZh: '其他', shortEn: 'Other' },
};

export const DEFAULT_COMPANY_PROFILE: CompanyProfile = {
  companyName: '北京星河智造科技有限公司',
  taxId: '91110108MA01FAPIAO',
  claimantName: '林致远',
  department: '产品研发中心',
  strictTaxIdCheck: true,
  strictBuyerNameCheck: false,
  maxInvoiceAgeDays: 180,
};

export const DEFAULT_IMPOSITION_CONFIG: ImpositionConfig = {
  layout: '2up',
  bindingMarginMm: 15,
  outerMarginMm: 8,
  gutterMm: 6,
  sealSafetyInsetMm: 3,
  showCutLines: true,
  showBindingHoles: true,
  showHeaderFooter: true,
  keepPairedAdjacent: true,
  includeCoverSheet: true,
  batchTitle: '费用报销粘贴单',
};
