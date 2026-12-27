import {
  ALL_CATEGORIES,
  DEFAULT_COMPANY_PROFILE,
  type InvoiceCategory,
  type LedgerEntry,
} from './types.js';
import { getCanonicalInvoiceKey, mergeLedgerEntries, normalizeTaxId } from './dedup.js';
import { type ProfileStoreState, type SavedCompanyProfile } from './profiles.js';

export const BACKUP_SCHEMA = 'fapiaodesk-backup' as const;
export const BACKUP_VERSION = 2 as const;

export interface FapiaoDeskBackup {
  schema: typeof BACKUP_SCHEMA;
  version: typeof BACKUP_VERSION;
  appVersion: string;
  exportedAt: string;
  ledger: LedgerEntry[];
  profiles: SavedCompanyProfile[];
  activeProfileId: string;
}

export type BackupRestoreMode = 'merge' | 'replace';

export type BackupParseResult =
  | {
      ok: true;
      sourceFormat: 'v2-full' | 'v1-ledger' | 'raw-ledger-array';
      backup: FapiaoDeskBackup;
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
    };

export interface BackupRestoreResult {
  mode: BackupRestoreMode;
  ledger: LedgerEntry[];
  addedLedgerCount: number;
  skippedDuplicateLedgerCount: number;
  profileStore: ProfileStoreState;
  addedProfileCount: number;
  updatedProfileCount: number;
  warnings: string[];
}

export interface SerializeBackupParams {
  ledger: readonly LedgerEntry[];
  profileStore: ProfileStoreState;
  appVersion?: string;
  exportedAt?: string;
}

/**
 * Serialize claim history ledger AND multi-company buyer profiles into a versioned JSON backup.
 */
export function serializeBackup(params: SerializeBackupParams): string {
  const payload: FapiaoDeskBackup = {
    schema: BACKUP_SCHEMA,
    version: BACKUP_VERSION,
    appVersion: params.appVersion ?? '0.5.0',
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    ledger: params.ledger.map((e) => ({ ...e })),
    profiles: params.profileStore.profiles.map((p) => ({ ...p })),
    activeProfileId: params.profileStore.activeProfileId,
  };
  return JSON.stringify(payload, null, 2);
}

function validateLedgerEntry(raw: unknown, index: number): { ok: true; entry: LedgerEntry } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `Ledger entry #${index + 1} is not an object` };
  }
  const obj = raw as Record<string, unknown>;
  const invoiceNumber =
    typeof obj['invoiceNumber'] === 'string' ? obj['invoiceNumber'].replace(/\s+/g, '') : '';
  const invoiceCode =
    typeof obj['invoiceCode'] === 'string' && obj['invoiceCode'].trim()
      ? obj['invoiceCode'].replace(/\s+/g, '')
      : undefined;
  const totalAmountCents = obj['totalAmountCents'];
  if (
    typeof totalAmountCents !== 'number' ||
    !Number.isFinite(totalAmountCents) ||
    !Number.isInteger(totalAmountCents)
  ) {
    return {
      ok: false,
      error: `Ledger entry #${index + 1} has invalid integer totalAmountCents`,
    };
  }
  const sellerName = typeof obj['sellerName'] === 'string' ? obj['sellerName'].trim() : '';
  const issueDate =
    typeof obj['issueDate'] === 'string' && obj['issueDate'].trim()
      ? obj['issueDate'].trim()
      : new Date().toISOString().slice(0, 10);
  const batchName =
    typeof obj['batchName'] === 'string' && obj['batchName'].trim()
      ? obj['batchName'].trim()
      : 'Imported Batch';
  const claimedAt =
    typeof obj['claimedAt'] === 'string' && obj['claimedAt'].trim()
      ? obj['claimedAt'].trim()
      : new Date().toISOString().slice(0, 10);

  const rawKey = typeof obj['key'] === 'string' ? obj['key'].trim() : '';
  if (!rawKey && !invoiceNumber) {
    return {
      ok: false,
      error: `Ledger entry #${index + 1} is missing both key and invoiceNumber`,
    };
  }

  const key =
    rawKey ||
    getCanonicalInvoiceKey({
      kind: 'invoice',
      invoiceNumber,
      invoiceCode,
      totalAmountCents,
      issueDate,
    });

  const rawCat = typeof obj['category'] === 'string' ? obj['category'] : 'other';
  const category: InvoiceCategory = ALL_CATEGORIES.includes(rawCat as InvoiceCategory)
    ? (rawCat as InvoiceCategory)
    : 'other';

  return {
    ok: true,
    entry: {
      key,
      ...(typeof obj['travelTicketKey'] === 'string' && /^(rail|flight):[A-Z0-9]+$/.test(obj['travelTicketKey'])
        ? { travelTicketKey: obj['travelTicketKey'] } : {}),
      invoiceNumber,
      invoiceCode,
      totalAmountCents,
      sellerName: sellerName || '未知销售方',
      issueDate,
      category,
      batchName,
      claimedAt,
    },
  };
}

function validateSavedProfile(
  raw: unknown,
  index: number,
): { ok: true; profile: SavedCompanyProfile } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: `Company profile #${index + 1} is not an object` };
  }
  const obj = raw as Record<string, unknown>;
  const companyName = typeof obj['companyName'] === 'string' ? obj['companyName'].trim() : '';
  if (!companyName) {
    return { ok: false, error: `Company profile #${index + 1} is missing companyName` };
  }
  const taxId = typeof obj['taxId'] === 'string' ? normalizeTaxId(obj['taxId']) : '';
  if (!taxId) {
    return { ok: false, error: `Company profile #${index + 1} ("${companyName}") is missing taxId` };
  }
  const id =
    typeof obj['id'] === 'string' && obj['id'].trim()
      ? obj['id'].trim()
      : `profile-imported-${index + 1}`;
  const alias =
    typeof obj['alias'] === 'string' && obj['alias'].trim() ? obj['alias'].trim() : undefined;
  const rawBudget = obj['defaultBudgetCents'];
  const defaultBudgetCents =
    typeof rawBudget === 'number' && Number.isFinite(rawBudget) && rawBudget > 0
      ? Math.round(rawBudget)
      : undefined;

  return {
    ok: true,
    profile: {
      id,
      alias,
      companyName,
      taxId,
      claimantName:
        typeof obj['claimantName'] === 'string'
          ? obj['claimantName'].trim()
          : DEFAULT_COMPANY_PROFILE.claimantName,
      department:
        typeof obj['department'] === 'string'
          ? obj['department'].trim()
          : DEFAULT_COMPANY_PROFILE.department,
      strictTaxIdCheck:
        typeof obj['strictTaxIdCheck'] === 'boolean'
          ? obj['strictTaxIdCheck']
          : DEFAULT_COMPANY_PROFILE.strictTaxIdCheck,
      strictBuyerNameCheck:
        typeof obj['strictBuyerNameCheck'] === 'boolean'
          ? obj['strictBuyerNameCheck']
          : DEFAULT_COMPANY_PROFILE.strictBuyerNameCheck,
      maxInvoiceAgeDays:
        typeof obj['maxInvoiceAgeDays'] === 'number' &&
        Number.isFinite(obj['maxInvoiceAgeDays']) &&
        obj['maxInvoiceAgeDays'] >= 0
          ? Math.round(obj['maxInvoiceAgeDays'])
          : DEFAULT_COMPANY_PROFILE.maxInvoiceAgeDays,
      defaultBudgetCents,
      updatedAt:
        typeof obj['updatedAt'] === 'string' && obj['updatedAt'].trim()
          ? obj['updatedAt'].trim()
          : new Date().toISOString().slice(0, 10),
    },
  };
}

/**
 * Validate and parse a JSON backup string.
 * Accepts:
 * - v2 full backup ({ schema: 'fapiaodesk-backup', version: 2, ledger, profiles, activeProfileId })
 * - v1 legacy ledger backup ({ version: 1, entries: [...] })
 * - Bare LedgerEntry[] array
 */
export function validateAndParseBackup(rawText: string): BackupParseResult {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: 'Backup JSON is empty' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return { ok: false, error: `Invalid JSON syntax: ${(err as Error).message}` };
  }

  const warnings: string[] = [];

  // Case 1: Bare LedgerEntry[] array
  if (Array.isArray(parsed)) {
    const ledger: LedgerEntry[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const res = validateLedgerEntry(parsed[i], i);
      if (!res.ok) return { ok: false, error: res.error };
      ledger.push(res.entry);
    }
    warnings.push('Legacy ledger-only array detected; existing company profiles will be preserved.');
    return {
      ok: true,
      sourceFormat: 'raw-ledger-array',
      backup: {
        schema: BACKUP_SCHEMA,
        version: BACKUP_VERSION,
        appVersion: '0.1.0',
        exportedAt: new Date().toISOString(),
        ledger,
        profiles: [],
        activeProfileId: '',
      },
      warnings,
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup root must be a JSON object or ledger array' };
  }

  const obj = parsed as Record<string, unknown>;

  // Case 2: v2 full backup
  if (obj['schema'] === BACKUP_SCHEMA || Array.isArray(obj['ledger'])) {
    if (obj['schema'] !== undefined && obj['schema'] !== BACKUP_SCHEMA) {
      return {
        ok: false,
        error: `Unsupported backup schema "${String(obj['schema'])}"`,
      };
    }
    if (obj['version'] !== undefined && typeof obj['version'] === 'number' && obj['version'] > BACKUP_VERSION) {
      return {
        ok: false,
        error: `Backup version v${obj['version']} is newer than supported v${BACKUP_VERSION}`,
      };
    }
    if (!Array.isArray(obj['ledger'])) {
      return { ok: false, error: 'Backup is missing a valid "ledger" array' };
    }

    const ledger: LedgerEntry[] = [];
    for (let i = 0; i < obj['ledger'].length; i++) {
      const res = validateLedgerEntry(obj['ledger'][i], i);
      if (!res.ok) return { ok: false, error: res.error };
      ledger.push(res.entry);
    }

    const profiles: SavedCompanyProfile[] = [];
    if (obj['profiles'] !== undefined) {
      if (!Array.isArray(obj['profiles'])) {
        return { ok: false, error: 'Backup field "profiles" must be an array' };
      }
      for (let i = 0; i < obj['profiles'].length; i++) {
        const res = validateSavedProfile(obj['profiles'][i], i);
        if (!res.ok) return { ok: false, error: res.error };
        profiles.push(res.profile);
      }
    }

    const activeProfileId =
      typeof obj['activeProfileId'] === 'string' &&
      profiles.some((p) => p.id === obj['activeProfileId'])
        ? obj['activeProfileId']
        : (profiles[0]?.id ?? '');

    return {
      ok: true,
      sourceFormat: 'v2-full',
      backup: {
        schema: BACKUP_SCHEMA,
        version: BACKUP_VERSION,
        appVersion: typeof obj['appVersion'] === 'string' ? obj['appVersion'] : '0.3.0',
        exportedAt:
          typeof obj['exportedAt'] === 'string' ? obj['exportedAt'] : new Date().toISOString(),
        ledger,
        profiles,
        activeProfileId,
      },
      warnings,
    };
  }

  // Case 3: v1 ledger-only object ({ version: 1, entries: [...] })
  if (Array.isArray(obj['entries'])) {
    const ledger: LedgerEntry[] = [];
    for (let i = 0; i < obj['entries'].length; i++) {
      const res = validateLedgerEntry(obj['entries'][i], i);
      if (!res.ok) return { ok: false, error: res.error };
      ledger.push(res.entry);
    }
    warnings.push('Legacy v1 ledger backup detected; existing company profiles will be preserved.');
    return {
      ok: true,
      sourceFormat: 'v1-ledger',
      backup: {
        schema: BACKUP_SCHEMA,
        version: BACKUP_VERSION,
        appVersion: '0.1.0',
        exportedAt:
          typeof obj['exportedAt'] === 'string'
            ? obj['exportedAt']
            : typeof obj['updatedAt'] === 'string'
              ? obj['updatedAt']
              : new Date().toISOString(),
        ledger,
        profiles: [],
        activeProfileId: '',
      },
      warnings,
    };
  }

  return {
    ok: false,
    error: 'Unrecognized backup format: expected FapiaoDesk v2 backup ("ledger") or v1 ledger ("entries")',
  };
}

export interface RestoreBackupParams {
  currentLedger: readonly LedgerEntry[];
  currentProfileStore: ProfileStoreState;
  incoming: FapiaoDeskBackup;
  mode: BackupRestoreMode;
}

/**
 * Apply a validated FapiaoDesk backup in either duplicate-safe 'merge' mode or full 'replace' mode.
 */
export function restoreBackup(params: RestoreBackupParams): BackupRestoreResult {
  const { currentLedger, currentProfileStore, incoming, mode } = params;
  const warnings: string[] = [];

  // 1. Ledger restore
  let nextLedger: LedgerEntry[];
  let addedLedgerCount = 0;
  let skippedDuplicateLedgerCount = 0;

  if (mode === 'replace') {
    // Deduplicate incoming entries internally while preserving order
    const seen = new Set<string>();
    const deduped: LedgerEntry[] = [];
    for (const e of incoming.ledger) {
      if (seen.has(e.key)) {
        skippedDuplicateLedgerCount += 1;
        continue;
      }
      seen.add(e.key);
      deduped.push({ ...e });
    }
    nextLedger = deduped.sort((a, b) => b.claimedAt.localeCompare(a.claimedAt));
    addedLedgerCount = nextLedger.length;
  } else {
    const existingKeys = new Set(currentLedger.map((e) => e.key));
    const uniqueIncoming: LedgerEntry[] = [];
    const seenIncoming = new Set<string>();

    for (const e of incoming.ledger) {
      if (existingKeys.has(e.key) || seenIncoming.has(e.key)) {
        skippedDuplicateLedgerCount += 1;
      } else {
        seenIncoming.add(e.key);
        uniqueIncoming.push(e);
      }
    }
    addedLedgerCount = uniqueIncoming.length;
    nextLedger = mergeLedgerEntries(currentLedger, uniqueIncoming);
  }

  // 2. Company profiles restore
  let nextProfileStore: ProfileStoreState = currentProfileStore;
  let addedProfileCount = 0;
  let updatedProfileCount = 0;

  if (incoming.profiles.length === 0) {
    if (mode === 'replace') {
      warnings.push('Backup contained no company profiles; kept existing company profiles intact.');
    }
  } else if (mode === 'replace') {
    const dedupProfiles: SavedCompanyProfile[] = [];
    const seenIds = new Set<string>();
    for (const p of incoming.profiles) {
      if (seenIds.has(p.id)) continue;
      seenIds.add(p.id);
      dedupProfiles.push({ ...p });
    }
    const activeId = seenIds.has(incoming.activeProfileId)
      ? incoming.activeProfileId
      : dedupProfiles[0]!.id;
    nextProfileStore = {
      activeProfileId: activeId,
      profiles: dedupProfiles,
    };
    addedProfileCount = dedupProfiles.length;
  } else {
    // Duplicate-safe profile merge by ID or normalized Tax ID
    const mergedProfiles = currentProfileStore.profiles.map((p) => ({ ...p }));
    for (const inc of incoming.profiles) {
      const incTax = normalizeTaxId(inc.taxId);
      const matchIdx = mergedProfiles.findIndex(
        (existing) =>
          existing.id === inc.id || (incTax && normalizeTaxId(existing.taxId) === incTax),
      );
      if (matchIdx >= 0) {
        const existing = mergedProfiles[matchIdx]!;
        // Keep existing ID so activeProfileId references stay stable
        mergedProfiles[matchIdx] = {
          ...existing,
          ...inc,
          id: existing.id,
        };
        updatedProfileCount += 1;
      } else {
        let nextId = inc.id;
        while (mergedProfiles.some((p) => p.id === nextId)) {
          nextId = `${inc.id}-copy`;
        }
        mergedProfiles.push({ ...inc, id: nextId });
        addedProfileCount += 1;
      }
    }
    nextProfileStore = {
      activeProfileId: currentProfileStore.activeProfileId,
      profiles: mergedProfiles,
    };
  }

  return {
    mode,
    ledger: nextLedger,
    addedLedgerCount,
    skippedDuplicateLedgerCount,
    profileStore: nextProfileStore,
    addedProfileCount,
    updatedProfileCount,
    warnings,
  };
}
