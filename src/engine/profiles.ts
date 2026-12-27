import { DEFAULT_COMPANY_PROFILE, type CompanyProfile, type InvoiceRecord } from './types.js';
import { normalizeTaxId } from './dedup.js';

export interface SavedCompanyProfile extends CompanyProfile {
  id: string;
  /** Short switcher badge label (e.g. "北京总部", "上海子公司") */
  alias?: string;
  /** Optional default reimbursement allowance cap in integer cents (分) */
  defaultBudgetCents?: number;
  updatedAt?: string;
}

export interface ProfileStoreState {
  activeProfileId: string;
  profiles: SavedCompanyProfile[];
}

export interface TaxIdValidationResult {
  valid: boolean;
  normalized: string;
  length: number;
  isUnifiedCreditCode: boolean;
  reason?: string;
}

/**
 * Standard 18-char Unified Social Credit Code (统一社会信用代码) excludes I, O, Z, S, V.
 * Legacy 15-char / 20-char tax IDs are also recognized as fallback valid formats.
 */
const USCC_REGEX = /^[0-9A-HJ-NPQRTUWXY]{18}$/;
const RELAXED_TAX_ID_REGEX = /^[0-9A-Z]{15,20}$/;

/**
 * Validate and normalize a Chinese corporate Tax ID (纳税人识别号 / 18位统一社会信用代码).
 */
export function validateChineseTaxId(raw: string | undefined): TaxIdValidationResult {
  const normalized = normalizeTaxId(raw);
  const length = normalized.length;

  if (!normalized) {
    return {
      valid: false,
      normalized: '',
      length: 0,
      isUnifiedCreditCode: false,
      reason: 'Tax ID is empty',
    };
  }

  if (USCC_REGEX.test(normalized)) {
    return {
      valid: true,
      normalized,
      length,
      isUnifiedCreditCode: true,
    };
  }

  if ((length === 15 || length === 18 || length === 20) && RELAXED_TAX_ID_REGEX.test(normalized)) {
    return {
      valid: true,
      normalized,
      length,
      isUnifiedCreditCode: length === 18,
    };
  }

  return {
    valid: false,
    normalized,
    length,
    isUnifiedCreditCode: false,
    reason: `Expected 18-char Unified Social Credit Code (or 15/20-char tax ID), got ${length} chars`,
  };
}

export function isValidChineseTaxId(raw: string | undefined): boolean {
  return validateChineseTaxId(raw).valid;
}

/**
 * Pre-populated multi-entity profiles demonstrating instant switching between HQ & subsidiary tax IDs.
 * Notice the second entity's tax ID (91310000MA1K99999X) matches demo invoice #14 so switching entities
 * immediately flips compliance audit statuses in real time!
 */
export const DEFAULT_SAVED_PROFILES: SavedCompanyProfile[] = [
  {
    ...DEFAULT_COMPANY_PROFILE,
    id: 'profile-bj-hq',
    alias: '北京主主体',
    defaultBudgetCents: 150000,
    updatedAt: '2025-12-01',
  },
  {
    id: 'profile-sh-sub',
    alias: '上海子公司',
    companyName: '上海星河云创科技有限公司',
    taxId: '91310000MA1K99999X',
    claimantName: '林致远',
    department: '华东解决方案部',
    strictTaxIdCheck: true,
    strictBuyerNameCheck: false,
    maxInvoiceAgeDays: 180,
    defaultBudgetCents: 100000,
    updatedAt: '2025-12-01',
  },
];

let profileSeq = 0;

function makeProfileId(): string {
  profileSeq += 1;
  return `profile-${Date.now().toString(36)}-${profileSeq.toString(36)}`;
}

function sanitizeProfile(
  input: Partial<SavedCompanyProfile>,
  fallbackId?: string,
): SavedCompanyProfile {
  const companyName = (input.companyName ?? '').trim() || DEFAULT_COMPANY_PROFILE.companyName;
  const taxId = normalizeTaxId(input.taxId);
  const alias = input.alias?.trim() || undefined;
  const rawBudget = input.defaultBudgetCents;
  const defaultBudgetCents =
    typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0
      ? Math.round(rawBudget)
      : undefined;

  return {
    id: (input.id ?? '').trim() || fallbackId || makeProfileId(),
    alias,
    companyName,
    taxId,
    claimantName: (input.claimantName ?? DEFAULT_COMPANY_PROFILE.claimantName).trim(),
    department: (input.department ?? DEFAULT_COMPANY_PROFILE.department).trim(),
    strictTaxIdCheck:
      typeof input.strictTaxIdCheck === 'boolean'
        ? input.strictTaxIdCheck
        : DEFAULT_COMPANY_PROFILE.strictTaxIdCheck,
    strictBuyerNameCheck:
      typeof input.strictBuyerNameCheck === 'boolean'
        ? input.strictBuyerNameCheck
        : DEFAULT_COMPANY_PROFILE.strictBuyerNameCheck,
    maxInvoiceAgeDays:
      typeof input.maxInvoiceAgeDays === 'number' &&
      Number.isFinite(input.maxInvoiceAgeDays) &&
      input.maxInvoiceAgeDays >= 0
        ? Math.round(input.maxInvoiceAgeDays)
        : DEFAULT_COMPANY_PROFILE.maxInvoiceAgeDays,
    defaultBudgetCents,
    updatedAt: input.updatedAt ?? new Date().toISOString().slice(0, 10),
  };
}

export function createDefaultProfileStore(primary?: CompanyProfile): ProfileStoreState {
  const defaults = DEFAULT_SAVED_PROFILES.map((p) => ({ ...p }));
  if (primary) {
    defaults[0] = sanitizeProfile(
      {
        ...defaults[0],
        ...primary,
        id: defaults[0]!.id,
      },
      defaults[0]!.id,
    );
  }
  return {
    activeProfileId: defaults[0]!.id,
    profiles: defaults,
  };
}

export function getActiveProfile(store: ProfileStoreState): SavedCompanyProfile {
  const found = store.profiles.find((p) => p.id === store.activeProfileId);
  if (found) return found;
  if (store.profiles.length > 0) return store.profiles[0]!;
  return { ...DEFAULT_SAVED_PROFILES[0]! };
}

/** Keep the seeded demo identity off real expense reports without changing saved profiles. */
export function profileForBatch(store: ProfileStoreState, records: readonly InvoiceRecord[]): SavedCompanyProfile {
  const active = getActiveProfile(store);
  const demo = DEFAULT_SAVED_PROFILES[0]!;
  const first = records.find(r => !r.example && r.kind === 'invoice' && r.format !== 'manual');
  if (!first || active.id !== demo.id || active.companyName !== demo.companyName || active.taxId !== demo.taxId
    || active.claimantName !== demo.claimantName || active.department !== demo.department) return active;
  const buyer = records.find(r => r.kind === 'invoice' && !r.example && r.buyerTaxId) ?? first;
  return {
    ...active, alias: undefined, companyName: buyer.buyerName, taxId: buyer.buyerTaxId,
    claimantName: '', department: '',
  };
}

export interface AddProfileInput {
  id?: string;
  alias?: string;
  companyName: string;
  taxId: string;
  claimantName?: string;
  department?: string;
  strictTaxIdCheck?: boolean;
  strictBuyerNameCheck?: boolean;
  maxInvoiceAgeDays?: number;
  defaultBudgetCents?: number;
  setActive?: boolean;
}

export function addCompanyProfile(
  store: ProfileStoreState,
  input: AddProfileInput,
): ProfileStoreState {
  const trimmedName = input.companyName.trim();
  if (!trimmedName) {
    throw new Error('Company name is required');
  }
  const normalizedTax = normalizeTaxId(input.taxId);
  if (!normalizedTax) {
    throw new Error('Company Tax ID is required');
  }

  let id = input.id?.trim() || makeProfileId();
  while (store.profiles.some((p) => p.id === id)) {
    id = makeProfileId();
  }

  const nextProfile = sanitizeProfile(
    {
      ...input,
      id,
      companyName: trimmedName,
      taxId: normalizedTax,
      updatedAt: new Date().toISOString().slice(0, 10),
    },
    id,
  );

  return {
    activeProfileId: input.setActive ? nextProfile.id : store.activeProfileId,
    profiles: [...store.profiles, nextProfile],
  };
}

export function updateCompanyProfile(
  store: ProfileStoreState,
  id: string,
  patch: Partial<Omit<SavedCompanyProfile, 'id'>>,
): ProfileStoreState {
  const idx = store.profiles.findIndex((p) => p.id === id);
  if (idx < 0) {
    throw new Error(`Company profile not found: ${id}`);
  }
  const existing = store.profiles[idx]!;
  const mergedName = (patch.companyName ?? existing.companyName).trim();
  if (!mergedName) {
    throw new Error('Company name cannot be empty');
  }

  const updated = sanitizeProfile(
    {
      ...existing,
      ...patch,
      id: existing.id,
      companyName: mergedName,
      updatedAt: new Date().toISOString().slice(0, 10),
    },
    existing.id,
  );

  const nextProfiles = store.profiles.map((p) => (p.id === id ? updated : p));
  return {
    activeProfileId: store.activeProfileId,
    profiles: nextProfiles,
  };
}

export function deleteCompanyProfile(store: ProfileStoreState, id: string): ProfileStoreState {
  if (store.profiles.length <= 1) {
    throw new Error('Cannot delete the last remaining company profile');
  }
  const nextProfiles = store.profiles.filter((p) => p.id !== id);
  if (nextProfiles.length === store.profiles.length) {
    return store;
  }
  const activeStillExists = nextProfiles.some((p) => p.id === store.activeProfileId);
  return {
    activeProfileId: activeStillExists ? store.activeProfileId : nextProfiles[0]!.id,
    profiles: nextProfiles,
  };
}

export function switchActiveProfile(store: ProfileStoreState, id: string): ProfileStoreState {
  if (!store.profiles.some((p) => p.id === id)) {
    throw new Error(`Cannot switch to unknown profile: ${id}`);
  }
  if (store.activeProfileId === id) return store;
  return {
    activeProfileId: id,
    profiles: store.profiles,
  };
}

/**
 * Safely normalize persisted storage data into a valid ProfileStoreState.
 * Seamlessly migrates v0.1 single CompanyProfile objects into multi-entity storage.
 */
export function normalizeProfileStore(
  raw: unknown,
  legacySingleProfile?: CompanyProfile | null,
): ProfileStoreState {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as { activeProfileId?: unknown; profiles?: unknown };
    if (Array.isArray(obj.profiles) && obj.profiles.length > 0) {
      const seenIds = new Set<string>();
      const cleaned: SavedCompanyProfile[] = [];
      for (const item of obj.profiles) {
        if (!item || typeof item !== 'object') continue;
        const p = sanitizeProfile(item as Partial<SavedCompanyProfile>);
        if (seenIds.has(p.id)) continue;
        seenIds.add(p.id);
        cleaned.push(p);
      }
      if (cleaned.length > 0) {
        const activeId =
          typeof obj.activeProfileId === 'string' && seenIds.has(obj.activeProfileId)
            ? obj.activeProfileId
            : cleaned[0]!.id;
        return {
          activeProfileId: activeId,
          profiles: cleaned,
        };
      }
    }
  }

  // Fallback / v0.1 migration
  return createDefaultProfileStore(legacySingleProfile ?? undefined);
}
