import {
  CATEGORY_META,
  type AuditIssue,
  type AuditSeverity,
  type InvoiceCategory,
  type InvoiceRecord,
} from './types.js';
import { formatCNY } from './money.js';

export type PolicyPresetId = 'standard' | 'strict' | 'custom';
export type PolicyCappedCategory = 'dining' | 'transport' | 'lodging';

export interface CategoryCapRule {
  /** Max allowed amount per single invoice in integer cents (0 = unlimited) */
  singleItemCapCents: number;
  /** Max cumulative amount per calendar day for this category in integer cents (0 = unlimited) */
  dailyCapCents: number;
}

export interface ReimbursementPolicy {
  presetId: PolicyPresetId;
  /** 1. Cross-year invoice blocker / 跨年发票拦截 */
  crossYearEnabled: boolean;
  crossYearSeverity: Exclude<AuditSeverity, 'info'>;
  /** Target fiscal reimbursement year (0 = auto from referenceDate, or explicit e.g. 2025 / 2026) */
  targetYear: number;
  /** 2. Stale/expired invoice warning / 超期发票提醒 */
  staleDaysEnabled: boolean;
  maxInvoiceAgeDays: number;
  staleSeverity: Exclude<AuditSeverity, 'info'>;
  /** 3. Category single-item & daily cap check / 餐费·交通·住宿限额预警 */
  categoryCapsEnabled: boolean;
  categoryCapSeverity: Exclude<AuditSeverity, 'info'>;
  categoryCaps: Record<PolicyCappedCategory, CategoryCapRule>;
  /** 4. Missing or personal buyer tax-ID check / 个人抬头或缺失税号校验 */
  requireCorporateBuyerTaxId: boolean;
  personalBuyerSeverity: Exclude<AuditSeverity, 'info'>;
}

export const POLICY_CAPPED_CATEGORIES: readonly PolicyCappedCategory[] = [
  'dining',
  'transport',
  'lodging',
];

export const POLICY_PRESETS: Record<'standard' | 'strict', ReimbursementPolicy> = {
  standard: {
    presetId: 'standard',
    crossYearEnabled: true,
    crossYearSeverity: 'blocker',
    targetYear: 0,
    staleDaysEnabled: true,
    maxInvoiceAgeDays: 180,
    staleSeverity: 'warning',
    categoryCapsEnabled: true,
    categoryCapSeverity: 'warning',
    categoryCaps: {
      dining: { singleItemCapCents: 50000, dailyCapCents: 80000 }, // ¥500 single / ¥800 daily
      transport: { singleItemCapCents: 60000, dailyCapCents: 100000 }, // ¥600 single / ¥1,000 daily
      lodging: { singleItemCapCents: 70000, dailyCapCents: 70000 }, // ¥700 single / ¥700 daily
    },
    requireCorporateBuyerTaxId: true,
    personalBuyerSeverity: 'blocker',
  },
  strict: {
    presetId: 'strict',
    crossYearEnabled: true,
    crossYearSeverity: 'blocker',
    targetYear: 0,
    staleDaysEnabled: true,
    maxInvoiceAgeDays: 90,
    staleSeverity: 'warning',
    categoryCapsEnabled: true,
    categoryCapSeverity: 'warning',
    categoryCaps: {
      dining: { singleItemCapCents: 30000, dailyCapCents: 40000 }, // ¥300 single / ¥400 daily
      transport: { singleItemCapCents: 40000, dailyCapCents: 60000 }, // ¥400 single / ¥600 daily
      lodging: { singleItemCapCents: 50000, dailyCapCents: 50000 }, // ¥500 single / ¥500 daily
    },
    requireCorporateBuyerTaxId: true,
    personalBuyerSeverity: 'blocker',
  },
};

export const DEFAULT_REIMBURSEMENT_POLICY: ReimbursementPolicy = clonePolicy(
  POLICY_PRESETS.standard,
);

export function clonePolicy(policy: ReimbursementPolicy): ReimbursementPolicy {
  return {
    ...policy,
    categoryCaps: {
      dining: { ...policy.categoryCaps.dining },
      transport: { ...policy.categoryCaps.transport },
      lodging: { ...policy.categoryCaps.lodging },
    },
  };
}

export function applyPolicyPreset(
  presetId: 'standard' | 'strict',
  preserveTargetYear?: number,
): ReimbursementPolicy {
  const base = clonePolicy(POLICY_PRESETS[presetId]);
  if (preserveTargetYear !== undefined && Number.isInteger(preserveTargetYear) && preserveTargetYear >= 0) {
    base.targetYear = preserveTargetYear;
  }
  return base;
}

function clampNonNegativeInt(val: unknown, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.round(val));
}

function normalizeSeverity(
  val: unknown,
  fallback: Exclude<AuditSeverity, 'info'>,
): Exclude<AuditSeverity, 'info'> {
  return val === 'blocker' || val === 'warning' ? val : fallback;
}

/** Safely normalize a persisted policy object from localStorage or JSON config. */
export function normalizeReimbursementPolicy(raw: unknown): ReimbursementPolicy {
  const base = clonePolicy(POLICY_PRESETS.standard);
  if (!raw || typeof raw !== 'object') return base;

  const obj = raw as Partial<ReimbursementPolicy>;
  const presetId: PolicyPresetId =
    obj.presetId === 'standard' || obj.presetId === 'strict' || obj.presetId === 'custom'
      ? obj.presetId
      : 'custom';

  const fallback =
    presetId === 'strict' ? POLICY_PRESETS.strict : POLICY_PRESETS.standard;

  const rawCaps = (obj.categoryCaps ?? {}) as Partial<
    Record<PolicyCappedCategory, Partial<CategoryCapRule>>
  >;

  return {
    presetId,
    crossYearEnabled:
      typeof obj.crossYearEnabled === 'boolean'
        ? obj.crossYearEnabled
        : fallback.crossYearEnabled,
    crossYearSeverity: normalizeSeverity(obj.crossYearSeverity, fallback.crossYearSeverity),
    targetYear:
      typeof obj.targetYear === 'number' &&
      Number.isInteger(obj.targetYear) &&
      (obj.targetYear === 0 || (obj.targetYear >= 2000 && obj.targetYear <= 2100))
        ? obj.targetYear
        : fallback.targetYear,
    staleDaysEnabled:
      typeof obj.staleDaysEnabled === 'boolean'
        ? obj.staleDaysEnabled
        : fallback.staleDaysEnabled,
    maxInvoiceAgeDays: clampNonNegativeInt(obj.maxInvoiceAgeDays, fallback.maxInvoiceAgeDays),
    staleSeverity: normalizeSeverity(obj.staleSeverity, fallback.staleSeverity),
    categoryCapsEnabled:
      typeof obj.categoryCapsEnabled === 'boolean'
        ? obj.categoryCapsEnabled
        : fallback.categoryCapsEnabled,
    categoryCapSeverity: normalizeSeverity(
      obj.categoryCapSeverity,
      fallback.categoryCapSeverity,
    ),
    categoryCaps: {
      dining: {
        singleItemCapCents: clampNonNegativeInt(
          rawCaps.dining?.singleItemCapCents,
          fallback.categoryCaps.dining.singleItemCapCents,
        ),
        dailyCapCents: clampNonNegativeInt(
          rawCaps.dining?.dailyCapCents,
          fallback.categoryCaps.dining.dailyCapCents,
        ),
      },
      transport: {
        singleItemCapCents: clampNonNegativeInt(
          rawCaps.transport?.singleItemCapCents,
          fallback.categoryCaps.transport.singleItemCapCents,
        ),
        dailyCapCents: clampNonNegativeInt(
          rawCaps.transport?.dailyCapCents,
          fallback.categoryCaps.transport.dailyCapCents,
        ),
      },
      lodging: {
        singleItemCapCents: clampNonNegativeInt(
          rawCaps.lodging?.singleItemCapCents,
          fallback.categoryCaps.lodging.singleItemCapCents,
        ),
        dailyCapCents: clampNonNegativeInt(
          rawCaps.lodging?.dailyCapCents,
          fallback.categoryCaps.lodging.dailyCapCents,
        ),
      },
    },
    requireCorporateBuyerTaxId:
      typeof obj.requireCorporateBuyerTaxId === 'boolean'
        ? obj.requireCorporateBuyerTaxId
        : fallback.requireCorporateBuyerTaxId,
    personalBuyerSeverity: normalizeSeverity(
      obj.personalBuyerSeverity,
      fallback.personalBuyerSeverity,
    ),
  };
}

const PERSONAL_BUYER_EXACT_RE =
  /^(?:个人|本人|个人抬头|个人消费|自然人|普通个人|个人客户|personal|individual|self)$/i;
const CORPORATE_KEYWORD_RE =
  /(?:公司|企业|集团|中心|学院|大学|学校|医院|事务所|银行|研究院|研究所|科技|商贸|贸易|实业|有限|合伙|局|院|厅|社|协会|基金|工作室|经营部|店|inc\.?|ltd\.?|llc|corp\.?|co\.?)/i;

/** Detect whether a buyer name represents a personal (non-corporate) invoice title. */
export function isPersonalBuyerName(name: string | undefined): boolean {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return false;
  if (PERSONAL_BUYER_EXACT_RE.test(trimmed)) return true;
  if (trimmed.includes('个人抬头') || trimmed.startsWith('个人(') || trimmed.startsWith('个人（')) {
    return true;
  }
  return false;
}

/** Check whether a buyer tax ID matches standard 15/18/20-char Chinese corporate tax ID structure. */
export function isValidCorporateTaxId(taxId: string | undefined): boolean {
  const normalized = (taxId ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (!normalized) return false;
  return /^[0-9A-Z]{15,20}$/.test(normalized);
}

/** Determine if a buyer looks like a personal name lacking any corporate suffix when tax ID is empty. */
function looksLikeIndividualWithoutTaxId(buyerName: string | undefined): boolean {
  const trimmed = (buyerName ?? '').trim();
  if (!trimmed) return false;
  if (isPersonalBuyerName(trimmed)) return true;
  if (!CORPORATE_KEYWORD_RE.test(trimmed) && /^[\u4e00-\u9fa5]{2,4}$/.test(trimmed)) {
    return true;
  }
  return false;
}

export interface PolicyEvaluationOptions {
  /** Reference "today" date YYYY-MM-DD (used for stale days & auto targetYear) */
  referenceDate?: string;
  /** Starting issue ID sequence number */
  startSeq?: number;
}

export function resolveEffectiveTargetYear(
  policy: ReimbursementPolicy,
  referenceDate: string,
): number {
  if (policy.targetYear >= 2000 && policy.targetYear <= 2100) {
    return policy.targetYear;
  }
  const refYear = Number.parseInt(referenceDate.slice(0, 4), 10);
  if (Number.isFinite(refYear) && refYear >= 2000) return refYear;
  return new Date().getFullYear();
}

/**
 * Evaluate all 4 configurable Enterprise Reimbursement Policy rules against a batch of records:
 *   1. Cross-year invoice blocker (跨年发票拦截)
 *   2. Stale/expired invoice warning (超期发票提醒)
 *   3. Category single-item & daily cap check (餐费·交通·住宿限额预警)
 *   4. Missing/personal buyer tax-ID check (个人抬头或缺失税号校验)
 */
export function evaluateReimbursementPolicy(
  records: readonly InvoiceRecord[],
  policy: ReimbursementPolicy,
  options: PolicyEvaluationOptions = {},
): AuditIssue[] {
  const referenceDate = options.referenceDate ?? new Date().toISOString().slice(0, 10);
  const effectiveYear = resolveEffectiveTargetYear(policy, referenceDate);
  const refTs = Date.parse(referenceDate);

  let seq = options.startSeq ?? 0;
  const nextId = () => `pol-${++seq}`;
  const issues: AuditIssue[] = [];

  // Group invoices by (category, issueDate) for daily cumulative cap checks
  const dailyGroups = new Map<string, { category: PolicyCappedCategory; date: string; docs: InvoiceRecord[] }>();

  for (const doc of records) {
    if (doc.kind !== 'invoice') continue;

    // Rule 1: Cross-year invoice blocker / 跨年发票拦截
    if (policy.crossYearEnabled && doc.issueDate && /^\d{4}-\d{2}-\d{2}/.test(doc.issueDate)) {
      const invoiceYear = Number.parseInt(doc.issueDate.slice(0, 4), 10);
      if (Number.isFinite(invoiceYear) && invoiceYear !== effectiveYear) {
        issues.push({
          id: nextId(),
          code: 'CROSS_YEAR_INVOICE',
          severity: policy.crossYearSeverity,
          documentId: doc.id,
          titleZh: '跨年发票拦截',
          titleEn: 'Cross-Year Invoice Blocked',
          detailZh: `开票年度为 ${invoiceYear} 年（${doc.issueDate}），与目标报销年度 ${effectiveYear} 年不一致，跨年发票不可混报。`,
          detailEn: `Issued in ${invoiceYear} (${doc.issueDate}), outside target reimbursement year ${effectiveYear}.`,
        });
      }
    }

    // Rule 2: Stale / expired invoice warning / 超期发票提醒
    if (policy.staleDaysEnabled && policy.maxInvoiceAgeDays > 0 && doc.issueDate) {
      const docTs = Date.parse(doc.issueDate);
      if (Number.isFinite(refTs) && Number.isFinite(docTs)) {
        const ageDays = Math.floor((refTs - docTs) / 86_400_000);
        if (ageDays > policy.maxInvoiceAgeDays) {
          issues.push({
            id: nextId(),
            code: 'STALE_INVOICE_DATE',
            severity: policy.staleSeverity,
            documentId: doc.id,
            titleZh: '超期发票提醒',
            titleEn: 'Expired / Stale Invoice',
            detailZh: `开票日期 ${doc.issueDate} 距今已 ${ageDays} 天，超出企业设定的 ${policy.maxInvoiceAgeDays} 天报销有效期。`,
            detailEn: `Issued on ${doc.issueDate} (${ageDays} days ago), exceeding the ${policy.maxInvoiceAgeDays}-day policy window.`,
          });
        }
      }
    }

    // Rule 4: Missing / personal buyer tax-ID check / 个人抬头或缺失税号校验
    if (policy.requireCorporateBuyerTaxId) {
      const normalizedTax = (doc.buyerTaxId ?? '').replace(/[\s-]/g, '').toUpperCase();
      const personalName = isPersonalBuyerName(doc.buyerName);
      if (!normalizedTax) {
        const looksPersonal = looksLikeIndividualWithoutTaxId(doc.buyerName);
        issues.push({
          id: nextId(),
          code: 'PERSONAL_OR_MISSING_BUYER_TAX_ID',
          severity: policy.personalBuyerSeverity,
          documentId: doc.id,
          titleZh: looksPersonal ? '个人抬头禁止报销' : '缺失购买方税号',
          titleEn: looksPersonal ? 'Personal Buyer Title Blocked' : 'Missing Buyer Tax ID',
          detailZh: looksPersonal
            ? `购买方为个人抬头「${doc.buyerName}」且未填写企业纳税人识别号，财务无法入账抵扣。`
            : `购买方税号为空（抬头「${doc.buyerName || '未填写'}」），需填写 18 位企业统一社会信用代码。`,
          detailEn: looksPersonal
            ? `Personal buyer title "${doc.buyerName}" with no corporate tax ID cannot be reimbursed.`
            : `Buyer tax ID is missing (buyer: "${doc.buyerName || 'empty'}"). Corporate tax ID is required.`,
        });
      } else if (personalName) {
        issues.push({
          id: nextId(),
          code: 'PERSONAL_OR_MISSING_BUYER_TAX_ID',
          severity: policy.personalBuyerSeverity,
          documentId: doc.id,
          titleZh: '个人抬头校验不通过',
          titleEn: 'Personal Buyer Name Detected',
          detailZh: `购买方抬头显示为「${doc.buyerName}」，非企业抬头，请重新开具公司抬头发票。`,
          detailEn: `Buyer name "${doc.buyerName}" indicates a personal invoice rather than a corporate entity.`,
        });
      } else if (!isValidCorporateTaxId(normalizedTax)) {
        issues.push({
          id: nextId(),
          code: 'PERSONAL_OR_MISSING_BUYER_TAX_ID',
          severity: policy.personalBuyerSeverity,
          documentId: doc.id,
          titleZh: '购买方税号格式异常',
          titleEn: 'Malformed Corporate Tax ID',
          detailZh: `票面购买方税号「${normalizedTax}」不符合 15~20 位企业税号格式，请核对重开。`,
          detailEn: `Buyer tax ID "${normalizedTax}" is not a valid 15–20 character corporate tax identifier.`,
        });
      }
    }

    // Rule 3A: Single-item category cap check / 单笔限额预警
    if (
      policy.categoryCapsEnabled &&
      doc.totalAmountCents > 0 &&
      isPolicyCappedCategory(doc.category)
    ) {
      const cap = policy.categoryCaps[doc.category];
      const catMeta = CATEGORY_META[doc.category];
      if (cap.singleItemCapCents > 0 && doc.totalAmountCents > cap.singleItemCapCents) {
        issues.push({
          id: nextId(),
          code: 'CATEGORY_SINGLE_CAP_EXCEEDED',
          severity: policy.categoryCapSeverity,
          documentId: doc.id,
          titleZh: `${catMeta.shortZh}单笔超限预警`,
          titleEn: `${catMeta.shortEn} Single-Item Cap Exceeded`,
          detailZh: `单张${catMeta.shortZh}发票金额 ${formatCNY(doc.totalAmountCents)}，超出单笔限额 ${formatCNY(cap.singleItemCapCents)}。`,
          detailEn: `${catMeta.en} invoice ${formatCNY(doc.totalAmountCents)} exceeds single-item cap of ${formatCNY(cap.singleItemCapCents)}.`,
        });
      }

      if (cap.dailyCapCents > 0 && doc.issueDate && /^\d{4}-\d{2}-\d{2}/.test(doc.issueDate)) {
        const dayKey = `${doc.category}|${doc.issueDate.slice(0, 10)}`;
        const entry = dailyGroups.get(dayKey) ?? {
          category: doc.category,
          date: doc.issueDate.slice(0, 10),
          docs: [],
        };
        entry.docs.push(doc);
        dailyGroups.set(dayKey, entry);
      }
    }
  }

  // Rule 3B: Daily cumulative category cap check / 单日累计限额预警
  if (policy.categoryCapsEnabled) {
    for (const group of dailyGroups.values()) {
      const cap = policy.categoryCaps[group.category];
      if (cap.dailyCapCents <= 0) continue;
      const dailyTotal = group.docs.reduce((sum, d) => sum + d.totalAmountCents, 0);
      if (dailyTotal <= cap.dailyCapCents) continue;

      // Avoid redundant identical warning if a single invoice already triggered singleItemCap === dailyCap
      if (
        group.docs.length === 1 &&
        cap.singleItemCapCents > 0 &&
        cap.singleItemCapCents === cap.dailyCapCents &&
        group.docs[0]!.totalAmountCents > cap.singleItemCapCents
      ) {
        continue;
      }

      const catMeta = CATEGORY_META[group.category];
      // Attach to the last invoice in the day group (referencing the first when multi-invoice)
      const targetDoc = group.docs[group.docs.length - 1]!;
      const relatedDoc = group.docs.length > 1 ? group.docs[0] : undefined;
      issues.push({
        id: nextId(),
        code: 'CATEGORY_DAILY_CAP_EXCEEDED',
        severity: policy.categoryCapSeverity,
        documentId: targetDoc.id,
        relatedDocumentId: relatedDoc?.id,
        titleZh: `${catMeta.shortZh}单日超限预警`,
        titleEn: `${catMeta.shortEn} Daily Cap Exceeded`,
        detailZh: `${group.date} ${catMeta.shortZh}当日累计 ${formatCNY(dailyTotal)}（共 ${group.docs.length} 张），超出单日限额 ${formatCNY(cap.dailyCapCents)}。`,
        detailEn: `${group.date} ${catMeta.en} daily total ${formatCNY(dailyTotal)} (${group.docs.length} invoice(s)) exceeds daily cap of ${formatCNY(cap.dailyCapCents)}.`,
      });
    }
  }

  return issues;
}

function isPolicyCappedCategory(cat: InvoiceCategory): cat is PolicyCappedCategory {
  return cat === 'dining' || cat === 'transport' || cat === 'lodging';
}
