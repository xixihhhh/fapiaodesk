import { describe, expect, it } from 'vitest';
import {
  addCompanyProfile,
  createDefaultProfileStore,
  deleteCompanyProfile,
  getActiveProfile,
  isValidChineseTaxId,
  normalizeProfileStore,
  switchActiveProfile,
  updateCompanyProfile,
  validateChineseTaxId,
} from '../src/engine/profiles.js';
import {
  BACKUP_SCHEMA,
  BACKUP_VERSION,
  restoreBackup,
  serializeBackup,
  validateAndParseBackup,
} from '../src/engine/backup.js';
import { buildRealisticDemoBatch } from '../src/engine/samples.js';
import { auditBatch } from '../src/engine/dedup.js';
import { pairItineraries } from '../src/engine/pairing.js';
import { DEFAULT_COMPANY_PROFILE, type LedgerEntry } from '../src/engine/types.js';

describe('Multi-Company Buyer Tax-ID Profile Switcher', () => {
  it('validates 18-char Unified Social Credit Codes and legacy 15/20-char tax IDs', () => {
    expect(isValidChineseTaxId('91110108MA01FAPIAO')).toBe(true);
    expect(validateChineseTaxId(' 91310000ma1k99999x ').normalized).toBe('91310000MA1K99999X');
    expect(isValidChineseTaxId('110108123456789')).toBe(true); // 15-char legacy
    expect(isValidChineseTaxId('')).toBe(false);
    expect(isValidChineseTaxId('12345')).toBe(false);
    expect(isValidChineseTaxId('91110108MA01@#$%^&')).toBe(false);
  });

  it('supports CRUD operations (add, edit, switch, delete) and guards against deleting the last entity', () => {
    let store = createDefaultProfileStore();
    expect(store.profiles).toHaveLength(2);
    expect(getActiveProfile(store).id).toBe('profile-bj-hq');

    // Add a 3rd entity and activate it
    store = addCompanyProfile(store, {
      alias: '深圳研发中心',
      companyName: '深圳星河未来科技有限公司',
      taxId: '91440300ma5g88888u',
      defaultBudgetCents: 200000,
      setActive: true,
    });
    expect(store.profiles).toHaveLength(3);
    const sz = getActiveProfile(store);
    expect(sz.taxId).toBe('91440300MA5G88888U');
    expect(sz.defaultBudgetCents).toBe(200000);

    // Update the entity
    store = updateCompanyProfile(store, sz.id, {
      companyName: '深圳星河未来科技（集团）有限公司',
      defaultBudgetCents: 250000,
    });
    expect(getActiveProfile(store).companyName).toBe('深圳星河未来科技（集团）有限公司');
    expect(getActiveProfile(store).defaultBudgetCents).toBe(250000);

    // Delete active entity -> falls back safely to first remaining profile
    store = deleteCompanyProfile(store, sz.id);
    expect(store.profiles).toHaveLength(2);
    expect(store.activeProfileId).toBe('profile-bj-hq');

    // Delete 2nd entity -> 1 left, trying to delete last throws
    store = deleteCompanyProfile(store, 'profile-sh-sub');
    expect(store.profiles).toHaveLength(1);
    expect(() => deleteCompanyProfile(store, 'profile-bj-hq')).toThrow(/last remaining/i);
  });

  it('migrates legacy v0.1 single CompanyProfile cleanly into multi-profile store', () => {
    const legacy = {
      ...DEFAULT_COMPANY_PROFILE,
      companyName: '杭州迁移测试科技有限公司',
      taxId: '91330100MA2K77777W',
    };
    const migrated = normalizeProfileStore(null, legacy);
    expect(migrated.profiles.length).toBeGreaterThanOrEqual(2);
    expect(getActiveProfile(migrated).companyName).toBe('杭州迁移测试科技有限公司');
    expect(getActiveProfile(migrated).taxId).toBe('91330100MA2K77777W');
  });

  it('immediately flips buyer tax-ID compliance results across demo batch when switching active entity', () => {
    const demo = buildRealisticDemoBatch();
    const pairing = pairItineraries(demo.parsedRecords);
    const store = createDefaultProfileStore();

    // Under Beijing HQ (91110108MA01FAPIAO): only 1 invoice (#14) has wrong tax ID
    const bjAudit = auditBatch(demo.parsedRecords, {
      companyProfile: getActiveProfile(store),
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });
    expect(bjAudit.taxMismatchCount).toBe(1);

    // Switch to Shanghai subsidiary (91310000MA1K99999X): invoice #14 clears, 13 Beijing invoices flag!
    const shStore = switchActiveProfile(store, 'profile-sh-sub');
    const shAudit = auditBatch(demo.parsedRecords, {
      companyProfile: getActiveProfile(shStore),
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });
    expect(shAudit.taxMismatchCount).toBe(13);
    const luckinInv = demo.parsedRecords.find((r) => r.buyerTaxId === '91310000MA1K99999X')!;
    expect(shAudit.issuesByDocId[luckinInv.id]).toBeUndefined();
  });
});

describe('Claim History & Profiles JSON Export / Restore Backup', () => {
  const sampleLedger: LedgerEntry[] = [
    {
      key: 'EINV:25112000000084910234',
      invoiceNumber: '25112000000084910234',
      totalAmountCents: 32800,
      sellerName: '北京海底捞餐饮管理有限公司',
      issueDate: '2025-11-24',
      category: 'dining',
      batchName: '2025-11 报销',
      claimedAt: '2025-11-28',
    },
    {
      key: 'EINV:25121100000010452811',
      invoiceNumber: '25121100000010452811',
      totalAmountCents: 11850,
      sellerName: '北京星巴克咖啡有限公司',
      issueDate: '2025-12-02',
      category: 'dining',
      batchName: '2025-12 报销',
      claimedAt: '2025-12-20',
    },
  ];

  it('round-trips versioned v2 backup JSON preserving both ledger entries and multi-company profiles', () => {
    const profileStore = createDefaultProfileStore();
    const rawJson = serializeBackup({
      ledger: sampleLedger,
      profileStore,
      appVersion: '0.2.0',
      exportedAt: '2025-12-26T10:00:00.000Z',
    });

    const parsed = validateAndParseBackup(rawJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.sourceFormat).toBe('v2-full');
    expect(parsed.backup.schema).toBe(BACKUP_SCHEMA);
    expect(parsed.backup.version).toBe(BACKUP_VERSION);
    expect(parsed.backup.ledger).toHaveLength(2);
    expect(parsed.backup.profiles).toHaveLength(2);
    expect(parsed.backup.activeProfileId).toBe('profile-bj-hq');
  });

  it('merges backups duplicate-safely without duplicating existing invoice keys or tax-ID profiles', () => {
    const currentStore = createDefaultProfileStore();
    const currentLedger = [sampleLedger[0]!];

    const incomingStore = addCompanyProfile(currentStore, {
      alias: '成都分公司',
      companyName: '成都星河科技有限公司',
      taxId: '91510100MA6C12345N',
    });
    const backupJson = serializeBackup({
      ledger: sampleLedger, // 1 overlapping + 1 brand new!
      profileStore: incomingStore, // 2 overlapping + 1 brand new!
    });

    const parsed = validateAndParseBackup(backupJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = restoreBackup({
      currentLedger,
      currentProfileStore: currentStore,
      incoming: parsed.backup,
      mode: 'merge',
    });

    expect(result.ledger).toHaveLength(2);
    expect(result.addedLedgerCount).toBe(1);
    expect(result.skippedDuplicateLedgerCount).toBe(1);
    expect(result.profileStore.profiles).toHaveLength(3);
    expect(result.addedProfileCount).toBe(1);
    expect(result.updatedProfileCount).toBe(2);
  });

  it('replaces ledger and profiles completely in replace mode while deduplicating internal duplicates', () => {
    const currentStore = createDefaultProfileStore();
    const replacementStore = addCompanyProfile(
      deleteCompanyProfile(currentStore, 'profile-sh-sub'),
      {
        alias: '广州总部',
        companyName: '广州智造科技有限公司',
        taxId: '91440101MA5912345K',
        setActive: true,
      },
    );
    const dupLedger = [sampleLedger[1]!, sampleLedger[1]!];
    const backupJson = serializeBackup({
      ledger: dupLedger,
      profileStore: replacementStore,
    });
    const parsed = validateAndParseBackup(backupJson);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const result = restoreBackup({
      currentLedger: sampleLedger,
      currentProfileStore: currentStore,
      incoming: parsed.backup,
      mode: 'replace',
    });

    expect(result.ledger).toHaveLength(1);
    expect(result.skippedDuplicateLedgerCount).toBe(1);
    expect(result.profileStore.profiles).toHaveLength(2);
    expect(getActiveProfile(result.profileStore).taxId).toBe('91440101MA5912345K');
  });

  it('imports legacy v1 ledger JSON and bare array while preserving existing company profiles', () => {
    const currentStore = createDefaultProfileStore();
    const v1Json = JSON.stringify({
      version: 1,
      exportedAt: '2025-12-01T00:00:00Z',
      entries: [sampleLedger[1]!],
    });
    const parsedV1 = validateAndParseBackup(v1Json);
    expect(parsedV1.ok).toBe(true);
    if (!parsedV1.ok) return;
    expect(parsedV1.sourceFormat).toBe('v1-ledger');

    const replaced = restoreBackup({
      currentLedger: [sampleLedger[0]!],
      currentProfileStore: currentStore,
      incoming: parsedV1.backup,
      mode: 'replace',
    });
    expect(replaced.ledger).toHaveLength(1);
    expect(replaced.profileStore.profiles).toHaveLength(2); // Preserved safely!
    expect(replaced.warnings.length).toBeGreaterThan(0);

    const parsedBare = validateAndParseBackup(JSON.stringify(sampleLedger));
    expect(parsedBare.ok).toBe(true);
    if (parsedBare.ok) {
      expect(parsedBare.sourceFormat).toBe('raw-ledger-array');
      expect(parsedBare.backup.ledger).toHaveLength(2);
    }
  });

  it('rejects invalid JSON, malformed schema, unsupported future version, and corrupted entries', () => {
    expect(validateAndParseBackup('').ok).toBe(false);
    expect(validateAndParseBackup('{not valid json').ok).toBe(false);
    expect(validateAndParseBackup('12345').ok).toBe(false);
    expect(validateAndParseBackup('{"foo":"bar"}').ok).toBe(false);
    expect(
      validateAndParseBackup(
        JSON.stringify({ schema: 'other-app', version: 2, ledger: [] }),
      ).ok,
    ).toBe(false);
    expect(
      validateAndParseBackup(
        JSON.stringify({ schema: BACKUP_SCHEMA, version: 99, ledger: [] }),
      ).ok,
    ).toBe(false);
    // Floating-point totalAmountCents rejected
    expect(
      validateAndParseBackup(
        JSON.stringify({
          schema: BACKUP_SCHEMA,
          version: 2,
          ledger: [{ invoiceNumber: '25121100000010452811', totalAmountCents: 12.34 }],
        }),
      ).ok,
    ).toBe(false);
    // Missing profile taxId rejected
    expect(
      validateAndParseBackup(
        JSON.stringify({
          schema: BACKUP_SCHEMA,
          version: 2,
          ledger: [],
          profiles: [{ companyName: 'No Tax Co', taxId: '' }],
        }),
      ).ok,
    ).toBe(false);
  });
});
