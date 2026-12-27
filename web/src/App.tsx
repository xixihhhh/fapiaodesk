import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Keyboard,
  Languages,
  Layers,
  Link2,
  MonitorDown,
  Moon,
  Package,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Scissors,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  DEFAULT_IMPOSITION_CONFIG,
  type BudgetMatchMode,
  type CompanyProfile,
  type ImpositionConfig,
  type InvoiceCategory,
  type InvoiceRecord,
  type LedgerEntry,
} from '@engine/types';
import { centsToChineseUppercase, centsToYuan, formatCNY, yuanToCents } from '@engine/money';
import { parseDocumentBytesAsync } from '@engine/parsers';
import { isPdfPasswordError } from '@engine/pdf-errors';
import { isSupportedImageFile, scanInvoiceQrFromImageFile } from '@engine/qr-image';
import { summarizePrivacyAudit, type PrivacyResourceEntry } from '@engine/privacy-audit';
import { pairItineraries } from '@engine/pairing';
import {
  auditBatch,
  createLedgerEntriesFromBatch,
  mergeLedgerEntries,
} from '@engine/dedup';
import { matchBudget } from '@engine/knapsack';
import { buildImpositionPlan } from '@engine/imposition';
import { exportCoverHtml } from '@engine/cover';
import { blockedTravel } from '@engine/travel-tickets';
import { exportCoverPdf, exportFinanceCsv, exportFinanceXlsx, exportImposedA4Pdf } from '@engine/export';
import {
  normalizeReimbursementPolicy,
  type ReimbursementPolicy,
} from '@engine/policy';
import {
  buildReimbursementZip,
  type OriginalVoucherSource,
} from '@engine/reimbursement-zip';
import { buildRealisticDemoBatch } from '@engine/samples';
import {
  getActiveProfile,
  profileForBatch,
  normalizeProfileStore,
  switchActiveProfile,
  type ProfileStoreState,
} from '@engine/profiles';
import {
  restoreBackup,
  serializeBackup,
  type BackupRestoreMode,
  type FapiaoDeskBackup,
} from '@engine/backup';
import { LogoMark } from './components/LogoMark';
import { A4PreviewSvg } from './components/A4PreviewSvg';
import { InvoiceEditModal } from './components/InvoiceEditModal';
import { CompanyProfileModal } from './components/CompanyProfileModal';
import { QrImportModal } from './components/QrImportModal';
import { BackupRestoreModal } from './components/BackupRestoreModal';
import { InstallGuideModal } from './components/InstallGuideModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { PrivacyAuditPopover } from './components/PrivacyAuditPopover';
import { WebViewGuardBanner } from './components/WebViewGuardBanner';
import { PdfPasswordModal } from './components/PdfPasswordModal';
import { PolicyEngineBar } from './components/PolicyEngineBar';
import {
  detectInAppWebView,
  extractClipboardImageFiles,
  extractLaunchQueueFiles,
  isEditableEventTarget,
  type LaunchQueueLike,
} from './utils/platform';
import { detectInitialLang, STRINGS, type Lang } from './i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PendingEncryptedPdf {
  fileName: string;
  bytes: Uint8Array;
  errorMessage: string | null;
}

type ActiveTab = 'ledger' | 'matcher' | 'imposition' | 'history';
type FilterMode = 'all' | InvoiceCategory | 'itinerary' | 'issues';

const STORAGE_KEYS = {
  records: 'fapiaodesk_v1_records',
  ledger: 'fapiaodesk_v1_ledger',
  profile: 'fapiaodesk_v1_profile',
  profileStore: 'fapiaodesk_v2_profiles',
  imposition: 'fapiaodesk_v1_imposition',
  policy: 'fapiaodesk_v4_policy',
  theme: 'fapiaodesk_v1_theme',
  lang: 'fapiaodesk_v1_lang',
  cap: 'fapiaodesk_v1_cap_cents',
};

function safeLoadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function downloadBlob(bytes: Uint8Array, fileName: string, mime: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function initState() {
  const savedRecords = safeLoadJson<InvoiceRecord[]>(STORAGE_KEYS.records);
  const savedLedger = safeLoadJson<LedgerEntry[]>(STORAGE_KEYS.ledger);
  const savedProfileStore = safeLoadJson<ProfileStoreState>(STORAGE_KEYS.profileStore);
  const legacyProfile = safeLoadJson<CompanyProfile>(STORAGE_KEYS.profile);

  const profileStore = normalizeProfileStore(savedProfileStore, legacyProfile);
  const demo = buildRealisticDemoBatch();

  // Map built-in demo file bytes by fileName so Finance ZIP always bundles real XML/OFD/PDF originals
  const demoBytesByFileName = new Map<string, OriginalVoucherSource>();
  for (const f of demo.files) {
    const ext = f.fileName.includes('.') ? f.fileName.slice(f.fileName.lastIndexOf('.') + 1) : '';
    demoBytesByFileName.set(f.fileName, { bytes: f.bytes, ext });
  }

  const initialOriginalFiles = new Map<string, OriginalVoucherSource>();
  if (savedRecords && savedRecords.length > 0) {
    for (const r of savedRecords) {
      const match = r.example && demoBytesByFileName.get(r.fileName);
      if (match) initialOriginalFiles.set(r.id, match);
    }
    return {
      records: savedRecords,
      ledger: savedLedger ?? [],
      profileStore,
      initialOriginalFiles,
    };
  }

  for (const r of demo.parsedRecords) {
    const match = demoBytesByFileName.get(r.fileName);
    if (match) initialOriginalFiles.set(r.id, match);
  }
  return {
    records: demo.parsedRecords.map(r => ({ ...r, example: true })),
    ledger: savedLedger && savedLedger.length > 0 ? savedLedger : demo.seedHistoryLedger,
    profileStore,
    initialOriginalFiles,
  };
}

export default function App() {
  const initial = useMemo(() => initState(), []);
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);

  const [lang, setLang] = useState<Lang>(() => detectInitialLang());
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const q = urlParams.get('theme');
    if (q === 'dark' || q === 'light') return q;
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const q = urlParams.get('tab');
    if (q === 'ledger' || q === 'matcher' || q === 'imposition' || q === 'history') return q;
    return 'ledger';
  });

  const [records, setRecords] = useState<InvoiceRecord[]>(initial.records);
  const [historyLedger, setHistoryLedger] = useState<LedgerEntry[]>(initial.ledger);
  const [profileStore, setProfileStore] = useState<ProfileStoreState>(initial.profileStore);
  const companyProfile = useMemo(() => profileForBatch(profileStore, records), [profileStore, records]);
  const [policy, setPolicy] = useState<ReimbursementPolicy>(() =>
    normalizeReimbursementPolicy(safeLoadJson<ReimbursementPolicy>(STORAGE_KEYS.policy)),
  );
  const [impConfig, setImpConfig] = useState<ImpositionConfig>(() => {
    const saved = safeLoadJson<ImpositionConfig>(STORAGE_KEYS.imposition);
    return saved ? { ...DEFAULT_IMPOSITION_CONFIG, ...saved } : DEFAULT_IMPOSITION_CONFIG;
  });
  const originalFilesRef = useRef<Map<string, OriginalVoucherSource>>(initial.initialOriginalFiles);

  // Ledger filtering
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [dragging, setDragging] = useState(false);

  // DP Budget Matcher state
  const [capCents, setCapCents] = useState<number>(() => {
    const saved = Number(localStorage.getItem(STORAGE_KEYS.cap));
    return Number.isFinite(saved) && saved > 0 ? saved : 150000; // Default ¥1,500.00!
  });
  const [capInput, setCapInput] = useState<string>(() => centsToYuan(capCents));
  const [dpMode, setDpMode] = useState<BudgetMatchMode>('max-under');
  const [dpCategories, setDpCategories] = useState<InvoiceCategory[]>([]);
  const [appliedRank, setAppliedRank] = useState<number | null>(null);

  // A4 Preview page index (default to Sheet 1 — shows real 2-up invoice + paired itinerary!)
  const [previewPageIndex, setPreviewPageIndex] = useState<number>(1);

  // History Ledger search
  const [historySearch, setHistorySearch] = useState('');

  // PWA install prompt & SW readiness
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone)
    );
  });
  const [swReady, setSwReady] = useState(false);

  // Modals, Popovers & Toast
  const [editingRecord, setEditingRecord] = useState<InvoiceRecord | null | 'new'>(null);
  const [showPrivacyPopover, setShowPrivacyPopover] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [perfEntries, setPerfEntries] = useState<PrivacyResourceEntry[]>([]);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showBackupRestoreModal, setShowBackupRestoreModal] = useState(false);
  const [showInstallGuideModal, setShowInstallGuideModal] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [pendingEncryptedPdfs, setPendingEncryptedPdfs] = useState<PendingEncryptedPdf[]>([]);
  const [unlockingPdf, setUnlockingPdf] = useState(false);
  const webviewInfo = useMemo(() => detectInAppWebView(), []);
  const [webviewDismissed, setWebviewDismissed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const privacyMenuRef = useRef<HTMLDivElement>(null);
  const toastTimer = useRef<number | null>(null);

  const t = STRINGS[lang];

  const toggleLang = useCallback(() => {
    setLang((prev) => {
      const next: Lang = prev === 'zh' ? 'en' : 'zh';
      try {
        localStorage.setItem(STORAGE_KEYS.lang, next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  // Theme & persistence effects
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  // Observe resource requests without inferring upload byte counts
  useEffect(() => {
    const mapEntry = (raw: PerformanceEntry): PrivacyResourceEntry => {
      const res = raw as PerformanceResourceTiming;
      return {
        name: res.name,
        initiatorType: res.initiatorType,
        transferSize: res.transferSize,
        encodedBodySize: res.encodedBodySize,
      };
    };

    const existing =
      typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function'
        ? performance.getEntriesByType('resource').map(mapEntry)
        : [];
    setPerfEntries(existing);

    let observer: PerformanceObserver | null = null;
    if (typeof PerformanceObserver !== 'undefined') {
      try {
        observer = new PerformanceObserver((list) => {
          const added = list.getEntries().map(mapEntry);
          if (added.length > 0) {
            setPerfEntries((prev) => [...prev, ...added]);
          }
        });
        observer.observe({ entryTypes: ['resource'] });
      } catch {
        observer = null;
      }
    }

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      observer?.disconnect();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Close privacy popover on outside click
  useEffect(() => {
    if (!showPrivacyPopover) return;
    const onDocClick = (e: MouseEvent) => {
      if (privacyMenuRef.current && !privacyMenuRef.current.contains(e.target as Node)) {
        setShowPrivacyPopover(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showPrivacyPopover]);

  const privacyAudit = useMemo(
    () =>
      summarizePrivacyAudit(
        perfEntries,
        typeof window !== 'undefined' ? window.location.origin : '',
      ),
    [perfEntries],
  );

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.records, JSON.stringify(records));
  }, [records]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.ledger, JSON.stringify(historyLedger));
  }, [historyLedger]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.profileStore, JSON.stringify(profileStore));
    localStorage.setItem(STORAGE_KEYS.profile, JSON.stringify(getActiveProfile(profileStore)));
  }, [profileStore]);

  // Listen for PWA beforeinstallprompt, appinstalled, and SW ready state
  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandalonePwa(true);
      showToast(
        lang === 'zh'
          ? 'FapiaoDesk 离线桌面版已安装完成'
          : 'FapiaoDesk offline app installed successfully',
      );
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then(() => setSwReady(true))
        .catch(() => {});
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [lang, showToast]);

  // Close profile dropdown on outside click
  useEffect(() => {
    if (!showProfileMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setShowProfileMenu(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showProfileMenu]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.imposition, JSON.stringify(impConfig));
  }, [impConfig]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.policy, JSON.stringify(policy));
  }, [policy]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.cap, String(capCents));
  }, [capCents]);

  // Core deterministic engine pipelines (memoized)
  const today = new Date().toISOString().slice(0, 10);
  const referenceDate = records.length && records.every(r => r.example) ? '2025-12-26' : today;
  const pairing = useMemo(() => pairItineraries(records), [records]);

  const auditReport = useMemo(
    () =>
      auditBatch(records, {
        companyProfile,
        historyLedger,
        pairing,
        policy,
        referenceDate,
      }),
    [records, companyProfile, historyLedger, pairing, policy, referenceDate],
  );

  const pinnedIds = useMemo(
    () => new Set(records.filter((r) => r.kind === 'invoice' && r.pinned).map((r) => r.id)),
    [records],
  );

  const dpResult = useMemo(
    () =>
      matchBudget(records, {
        capCents,
        mode: dpMode,
        categories: dpCategories.length > 0 ? dpCategories : undefined,
        excludeDocIds: auditReport.blockerDocIds,
        pinnedDocIds: pinnedIds,
        maxResults: 3,
      }),
    [records, capCents, dpMode, dpCategories, auditReport.blockerDocIds, pinnedIds],
  );

  const impositionPlan = useMemo(
    () => buildImpositionPlan(records, impConfig, pairing),
    [records, impConfig, pairing],
  );

  const totalPreviewPages =
    impositionPlan.sheets.length + (impConfig.includeCoverSheet ? 1 : 0);

  // Clamp previewPageIndex safely
  const safePageIndex = useMemo(() => {
    if (totalPreviewPages <= 0) return 0;
    if (previewPageIndex >= totalPreviewPages) return totalPreviewPages - 1;
    if (previewPageIndex < 0) return 0;
    return previewPageIndex;
  }, [previewPageIndex, totalPreviewPages]);

  // Filtered table rows — surface Compliance Blockers at top so red-flagged invoices are impossible to miss!
  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matched = records.filter((r) => {
      if (filterMode === 'itinerary' && r.kind !== 'itinerary') return false;
      if (filterMode === 'issues') {
        const docIssues = auditReport.issuesByDocId[r.id];
        if (!docIssues || docIssues.length === 0) return false;
      } else if (
        filterMode !== 'all' &&
        filterMode !== 'itinerary' &&
        (r.kind !== 'invoice' || r.category !== filterMode)
      ) {
        return false;
      }

      if (!q) return true;
      return (
        r.invoiceNumber.toLowerCase().includes(q) ||
        r.sellerName.toLowerCase().includes(q) ||
        r.buyerName.toLowerCase().includes(q) ||
        r.itemSummary.toLowerCase().includes(q) ||
        r.travelTicket?.ticketNumber.toLowerCase().includes(q) ||
        r.fileName.toLowerCase().includes(q)
      );
    });
    return matched.sort((a, b) => {
      const aBlock = auditReport.blockerDocIds.has(a.id) ? 0 : 1;
      const bBlock = auditReport.blockerDocIds.has(b.id) ? 0 : 1;
      return aBlock - bBlock;
    });
  }, [records, filterMode, searchQuery, auditReport.issuesByDocId, auditReport.blockerDocIds]);

  const activeSelectedIds = useMemo(
    () => new Set(records.filter((r) => r.kind === 'invoice' && r.selected).map((r) => r.id)),
    [records],
  );

  // Actions
  const handleSwitchProfile = useCallback(
    (profileId: string) => {
      const nextStore = switchActiveProfile(profileStore, profileId);
      const nextActive = getActiveProfile(nextStore);
      setProfileStore(nextStore);
      setShowProfileMenu(false);
      if (nextActive.defaultBudgetCents && nextActive.defaultBudgetCents > 0) {
        setCapCents(nextActive.defaultBudgetCents);
        setCapInput(centsToYuan(nextActive.defaultBudgetCents));
      }
      setAppliedRank(null);
      showToast(
        lang === 'zh'
          ? `已切换企业抬头至「${nextActive.alias ?? nextActive.companyName}」(${nextActive.taxId})，全批合规已重算`
          : `Switched entity to "${nextActive.alias ?? nextActive.companyName}" (${nextActive.taxId}) & re-audited`,
      );
    },
    [lang, profileStore, showToast],
  );

  const handleInstallOfflineClick = useCallback(async () => {
    if (deferredInstallPrompt) {
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setDeferredInstallPrompt(null);
        }
        return;
      } catch {
        // Fall through to guide modal
      }
    }
    setShowInstallGuideModal(true);
  }, [deferredInstallPrompt]);

  const handleQrImportRecords = useCallback(
    (imported: InvoiceRecord[]) => {
      if (imported.length === 0) return;
      setRecords((prev) => {
        const next = [...prev.filter(r => !r.example), ...imported];
        const nextPairing = pairItineraries(next);
        const nextAudit = auditBatch(next, {
          companyProfile: profileForBatch(profileStore, next),
          historyLedger,
          pairing: nextPairing,
          policy,
          referenceDate: today,
        });
        return next.map((r) =>
          imported.some((p) => p.id === r.id) && nextAudit.blockerDocIds.has(r.id)
            ? { ...r, selected: false }
            : r,
        );
      });
      setAppliedRank(null);
      showToast(
        lang === 'zh'
          ? `已通过二维码快录导入 ${imported.length} 张发票并完成防重与税号核验`
          : `Imported ${imported.length} invoice(s) via QR quick-scan & re-audited`,
      );
    },
    [profileStore, historyLedger, lang, showToast, policy, today],
  );

  const handleExportFullBackup = useCallback(() => {
    const json = serializeBackup({
      ledger: historyLedger,
      profileStore,
      appVersion: '0.5.0',
    });
    downloadBlob(
      new TextEncoder().encode(json),
      `fapiaodesk-backup-${new Date().toISOString().slice(0, 10)}.json`,
      'application/json',
    );
    showToast(
      lang === 'zh'
        ? `已导出完整 JSON 备份（${historyLedger.length} 条防重记录 + ${profileStore.profiles.length} 个企业抬头）`
        : `Exported backup JSON (${historyLedger.length} claims + ${profileStore.profiles.length} profiles)`,
    );
  }, [historyLedger, lang, profileStore, showToast]);

  const handleRestoreBackup = useCallback(
    (incoming: FapiaoDeskBackup, mode: BackupRestoreMode) => {
      const result = restoreBackup({
        currentLedger: historyLedger,
        currentProfileStore: profileStore,
        incoming,
        mode,
      });
      setHistoryLedger(result.ledger);
      setProfileStore(result.profileStore);
      showToast(
        lang === 'zh'
          ? mode === 'merge'
            ? `已安全合并 ${result.addedLedgerCount} 条防重记录（跳过 ${result.skippedDuplicateLedgerCount} 条重复）与 ${result.addedProfileCount} 个新抬头`
            : `已覆盖恢复 ${result.ledger.length} 条防重记录与 ${result.profileStore.profiles.length} 个企业抬头`
          : mode === 'merge'
            ? `Merged ${result.addedLedgerCount} claim(s) (${result.skippedDuplicateLedgerCount} duplicate skipped) & ${result.addedProfileCount} new profile(s)`
            : `Replaced with ${result.ledger.length} claim(s) & ${result.profileStore.profiles.length} profile(s)`,
      );
    },
    [historyLedger, lang, profileStore, showToast],
  );

  const handleLoadDemo = useCallback(() => {
    const demo = buildRealisticDemoBatch();
    const byName = new Map<string, OriginalVoucherSource>();
    for (const f of demo.files) {
      const ext = f.fileName.includes('.') ? f.fileName.slice(f.fileName.lastIndexOf('.') + 1) : '';
      byName.set(f.fileName, { bytes: f.bytes, ext });
    }
    const nextOrig = new Map<string, OriginalVoucherSource>();
    for (const r of demo.parsedRecords) {
      const match = byName.get(r.fileName);
      if (match) nextOrig.set(r.id, match);
    }
    originalFilesRef.current = nextOrig;
    setRecords(demo.parsedRecords.map(r => ({ ...r, example: true })));
    setHistoryLedger((prev) => mergeLedgerEntries(prev, demo.seedHistoryLedger));
    setProfileStore((prev) => {
      const bj = prev.profiles.find((p) => p.taxId === demo.companyProfile.taxId);
      if (bj) return switchActiveProfile(prev, bj.id);
      return normalizeProfileStore(null, demo.companyProfile);
    });
    setCapCents(150000);
    setCapInput('1500.00');
    setDpCategories([]);
    setAppliedRank(null);
    setFilterMode('all');
    setPreviewPageIndex(2); // Sheet 2 has DiDi invoice + paired DiDi itinerary right together!
    showToast(t.demoLoadedToast);
  }, [showToast, t.demoLoadedToast]);

  const appendParsedRecords = useCallback(
    (parsed: InvoiceRecord[]) => {
      if (parsed.length === 0) return;
      setRecords((prev) => {
        // Preserve the original claim as the first occurrence on a second import.
        const next = [...prev.filter(r => !r.example), ...parsed];
        const nextPairing = pairItineraries(next);
        const nextAudit = auditBatch(next, {
          companyProfile: profileForBatch(profileStore, next),
          historyLedger,
          pairing: nextPairing,
          policy,
          referenceDate: today,
        });
        return next.map((r) =>
          (parsed.some((p) => p.id === r.id) && nextAudit.blockerDocIds.has(r.id))
            || nextAudit.issuesByDocId[r.id]?.some(issue => issue.code === 'TRAVEL_TICKET_CANCELLED')
            ? { ...r, selected: false }
            : r,
        );
      });
      setAppliedRank(null);
      setPreviewPageIndex(0);
    },
    [profileStore, historyLedger, policy, today],
  );

  const handleImportFiles = useCallback(
    async (fileList: FileList | File[], opts?: { source?: 'paste' | 'launch' | 'drop' }) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      const parsed: InvoiceRecord[] = [];
      const failed: string[] = [];
      const encryptedQueue: PendingEncryptedPdf[] = [];
      let qrImageCount = 0;

      for (const file of files) {
        try {
          if (isSupportedImageFile(file.name, file.type)) {
            const qrRes = await scanInvoiceQrFromImageFile(file, file.name, {
              buyerName: companyProfile.companyName,
              buyerTaxId: companyProfile.taxId,
            });
            if (qrRes.ok && qrRes.record) {
              const rawBytes = new Uint8Array(await file.arrayBuffer());
              const ext = file.name.includes('.')
                ? file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()
                : 'png';
              originalFilesRef.current.set(qrRes.record.id, { bytes: rawBytes, ext });
              parsed.push(qrRes.record);
              qrImageCount += 1;
            } else {
              failed.push(file.name);
            }
          } else {
            const buf = await file.arrayBuffer();
            const bytes = new Uint8Array(buf);
            try {
              const { record } = await parseDocumentBytesAsync(bytes, file.name);
              const ext = file.name.includes('.')
                ? file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()
                : record.format;
              originalFilesRef.current.set(record.id, { bytes, ext });
              parsed.push(record);
            } catch (err) {
              if (isPdfPasswordError(err)) {
                encryptedQueue.push({
                  fileName: file.name,
                  bytes,
                  errorMessage: null,
                });
              } else {
                failed.push(file.name);
              }
            }
          }
        } catch {
          failed.push(file.name);
        }
      }

      if (encryptedQueue.length > 0) {
        setPendingEncryptedPdfs((prev) => [...prev, ...encryptedQueue]);
      }

      if (parsed.length > 0) {
        appendParsedRecords(parsed);
        if (opts?.source === 'paste' && qrImageCount > 0) {
          showToast(t.pasteDecodedToast.replace('{n}', String(qrImageCount)));
        } else {
          const qrNote =
            qrImageCount > 0
              ? lang === 'zh'
                ? `（含 ${qrImageCount} 张截图二维码识别）`
                : ` (${qrImageCount} from QR image)`
              : '';
          showToast(
            `${t.importedToast} ${parsed.length} ${t.filesUnit}${qrNote}${
              failed.length > 0 ? ` · ${failed.length} skipped` : ''
            }`,
          );
        }
      } else if (failed.length > 0 && encryptedQueue.length === 0) {
        if (opts?.source === 'paste') {
          showToast(t.pasteNoQrToast);
        } else {
          showToast(
            lang === 'zh'
              ? `未能识别文件：${failed.join(', ')}（支持 .xml / .xbrl / .ofd / .pdf 或清晰的发票二维码截图 PNG/JPG/WebP）`
              : `Could not parse: ${failed.join(', ')} (expected .xml / .xbrl / .ofd / .pdf or clear invoice QR PNG/JPG/WebP)`,
          );
        }
      }
    },
    [
      appendParsedRecords,
      companyProfile.companyName,
      companyProfile.taxId,
      lang,
      showToast,
      t.filesUnit,
      t.importedToast,
      t.pasteDecodedToast,
      t.pasteNoQrToast,
    ],
  );

  const handleUnlockEncryptedPdf = useCallback(
    async (password: string) => {
      const current = pendingEncryptedPdfs[0];
      if (!current) return;
      setUnlockingPdf(true);
      try {
        const { record } = await parseDocumentBytesAsync(current.bytes, current.fileName, {
          password,
        });
        originalFilesRef.current.set(record.id, { bytes: current.bytes, ext: 'pdf' });
        appendParsedRecords([record]);
        setPendingEncryptedPdfs((prev) => prev.slice(1));
        showToast(t.pdfUnlockedToast.replace('{name}', current.fileName));
      } catch (err) {
        if (isPdfPasswordError(err)) {
          setPendingEncryptedPdfs((prev) =>
            prev.map((item, idx) =>
              idx === 0 ? { ...item, errorMessage: t.pdfPasswordWrongError } : item,
            ),
          );
        } else {
          setPendingEncryptedPdfs((prev) => prev.slice(1));
          showToast(
            lang === 'zh'
              ? `未能解析 PDF：${current.fileName}`
              : `Failed to parse PDF: ${current.fileName}`,
          );
        }
      } finally {
        setUnlockingPdf(false);
      }
    },
    [
      appendParsedRecords,
      lang,
      pendingEncryptedPdfs,
      showToast,
      t.pdfPasswordWrongError,
      t.pdfUnlockedToast,
    ],
  );

  const importFilesRef = useRef(handleImportFiles);
  importFilesRef.current = handleImportFiles;

  // Global Ctrl+V / Cmd+V Clipboard Image Paste (ignores input/textarea/select focus)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableEventTarget(e.target)) return;
      const images = extractClipboardImageFiles(e.clipboardData);
      if (images.length === 0) return;
      e.preventDefault();
      void importFilesRef.current(images, { source: 'paste' });
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  // PWA File Handling API (window.launchQueue): open OS-launched XML / OFD / PDF / QR images
  useEffect(() => {
    const launchQueue = (window as Window & { launchQueue?: LaunchQueueLike }).launchQueue;
    if (!launchQueue || typeof launchQueue.setConsumer !== 'function') return;

    launchQueue.setConsumer((launchParams) => {
      void extractLaunchQueueFiles(launchParams).then((files) => {
        if (files.length > 0) {
          void importFilesRef.current(files, { source: 'launch' });
        }
      });
    });
  }, []);

  const handleApplyCombo = useCallback(
    (invoiceIds: string[], rank: number) => {
      const picked = new Set(invoiceIds);
      setRecords((prev) =>
        prev.map((r) => {
          if (r.kind === 'invoice') {
            return { ...r, selected: picked.has(r.id) };
          }
          const partnerInv = pairing.itineraryToInvoice[r.id];
          return { ...r, selected: Boolean(partnerInv && picked.has(partnerInv.id)) };
        }),
      );
      setAppliedRank(rank);
      setPreviewPageIndex(impConfig.includeCoverSheet ? 1 : 0);
      showToast(
        lang === 'zh'
          ? `已应用方案 #${rank}（共 ${invoiceIds.length} 张发票，配套行程单已同步勾选）`
          : `Applied Combo #${rank} (${invoiceIds.length} invoices + paired itineraries selected)`,
      );
    },
    [impConfig.includeCoverSheet, lang, pairing.itineraryToInvoice, showToast],
  );

  const handleUncheckBlockers = useCallback(() => {
    setRecords((prev) =>
      prev.map((r) => (auditReport.blockerDocIds.has(r.id) ? { ...r, selected: false } : r)),
    );
    showToast(
      lang === 'zh'
        ? `已取消勾选全部 ${auditReport.blockerDocIds.size} 张风控阻断票`
        : `Unchecked all ${auditReport.blockerDocIds.size} blocked invoices`,
    );
  }, [auditReport.blockerDocIds, lang, showToast]);

  const handleSelectAllClear = useCallback(() => {
    setRecords((prev) =>
      prev.map((r) => ({
        ...r,
        selected: !auditReport.blockerDocIds.has(r.id),
      })),
    );
    setAppliedRank(null);
  }, [auditReport.blockerDocIds]);

  const handleExportFinanceZip = useCallback(() => {
    const selectedCount = records.filter((r) => r.selected).length;
    if (selectedCount === 0) {
      showToast(
        lang === 'zh'
          ? '请先勾选至少一张待报销发票再打包'
          : 'Select at least one invoice before creating the Finance ZIP bundle',
      );
      return;
    }
    const bundle = buildReimbursementZip({
      records,
      companyProfile,
      auditReport,
      pairing,
      impositionConfig: impConfig,
      originalFilesById: originalFilesRef.current,
      batchTitle: impConfig.batchTitle,
    });
    const fname = `FapiaoDesk_财务交单包_${new Date().toISOString().slice(0, 10)}.zip`;
    downloadBlob(bundle.zipBytes, fname, 'application/zip');
    showToast(
      lang === 'zh'
        ? `已打包财务交单包 .zip（Excel + ${bundle.pdfPageCount}页 A4 PDF + ${bundle.voucherCount} 份重命名原件）`
        : `Packed Finance Bundle .zip (Excel + ${bundle.pdfPageCount}p A4 PDF + ${bundle.voucherCount} renamed originals)`,
    );
  }, [auditReport, companyProfile, impConfig, lang, pairing, records, showToast]);

  const handleExportXlsx = useCallback(() => {
    const bytes = exportFinanceXlsx({
      records,
      companyProfile,
      auditReport,
      pairing,
      batchTitle: impConfig.batchTitle,
    });
    downloadBlob(
      bytes,
      `FapiaoDesk_报销汇总_${new Date().toISOString().slice(0, 10)}.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    showToast(lang === 'zh' ? '已导出财务 3 表 Excel (.xlsx，含 SUM/SUMIF 公式)' : 'Exported 3-sheet Finance Excel (.xlsx)');
  }, [auditReport, companyProfile, impConfig.batchTitle, lang, pairing, records, showToast]);

  const handleCover = (format: 'html' | 'pdf') => {
    const ctx = { records, companyProfile, auditReport, pairing, batchTitle: impConfig.batchTitle };
    const bytes = format === 'pdf' ? exportCoverPdf(ctx, impConfig)
      : new TextEncoder().encode(exportCoverHtml(ctx, impConfig.bindingMarginMm));
    downloadBlob(bytes, 'FapiaoDesk_报销粘贴单.' + format, format === 'pdf' ? 'application/pdf' : 'text/html;charset=utf-8');
  };

  const handleExportPdf = useCallback(() => {
    const { pdfBytes, pageCount } = exportImposedA4Pdf(
      {
        records,
        companyProfile,
        auditReport,
        pairing,
        batchTitle: impConfig.batchTitle,
      },
      impConfig,
    );
    downloadBlob(
      pdfBytes,
      `FapiaoDesk_A4拼版_${impConfig.layout}_${new Date().toISOString().slice(0, 10)}.pdf`,
      'application/pdf',
    );
    showToast(
      lang === 'zh'
        ? `已导出可打印 A4 PDF（共 ${pageCount} 页 · ${impConfig.layout.toUpperCase()}）`
        : `Exported printable A4 PDF (${pageCount} pages · ${impConfig.layout.toUpperCase()})`,
    );
  }, [auditReport, companyProfile, impConfig, lang, pairing, records, showToast]);

  const handleExportCsv = useCallback(() => {
    const bytes = exportFinanceCsv({
      records,
      companyProfile,
      auditReport,
      pairing,
      batchTitle: impConfig.batchTitle,
    });
    downloadBlob(
      bytes,
      `FapiaoDesk_报销明细_${new Date().toISOString().slice(0, 10)}.csv`,
      'text/csv;charset=utf-8',
    );
    showToast(lang === 'zh' ? '已导出 Excel 兼容 UTF-8 BOM CSV' : 'Exported Excel-safe UTF-8 BOM CSV');
  }, [auditReport, companyProfile, impConfig.batchTitle, lang, pairing, records, showToast]);

  const handleCommitBatchToLedger = useCallback(() => {
    const cleanSelected = records.filter(
      (r) => r.kind === 'invoice' && r.selected && !auditReport.blockerDocIds.has(r.id),
    );
    if (cleanSelected.length === 0) {
      showToast(lang === 'zh' ? '没有可归档的已选合规发票' : 'No cleared selected invoices to archive');
      return;
    }
    const entries = createLedgerEntriesFromBatch(
      cleanSelected,
      impConfig.batchTitle || `报销批次 ${new Date().toISOString().slice(0, 10)}`,
    );
    setHistoryLedger((prev) => mergeLedgerEntries(prev, entries));
    showToast(t.committedToast);
  }, [auditReport.blockerDocIds, impConfig.batchTitle, lang, records, showToast, t.committedToast]);

  // Global desktop keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        setEditingRecord(null);
        setShowPrivacyPopover(false);
        setShowProfileMenu(false);
        setShowProfileModal(false);
        setShowQrModal(false);
        setShowBackupRestoreModal(false);
        setShowInstallGuideModal(false);
        setShowShortcutsModal(false);
        setPendingEncryptedPdfs((prev) => prev.slice(1));
        return;
      }
      if (e.key === '?') {
        e.preventDefault();
        setShowShortcutsModal((v) => !v);
      } else if (e.key === '1') {
        setActiveTab('ledger');
      } else if (e.key === '2') {
        setActiveTab('matcher');
      } else if (e.key === '3') {
        setActiveTab('imposition');
      } else if (e.key === '4') {
        setActiveTab('history');
      } else if (e.key.toLowerCase() === 'q') {
        setShowQrModal(true);
      } else if (e.key.toLowerCase() === 'd') {
        handleLoadDemo();
      } else if (e.key.toLowerCase() === 'm') {
        const top = dpResult.solutions[0];
        if (top) handleApplyCombo(top.invoiceIds, top.rank);
      } else if (e.key.toLowerCase() === 'n') {
        setEditingRecord('new');
      } else if (e.key.toLowerCase() === 'e') {
        handleExportXlsx();
      } else if (e.key.toLowerCase() === 'p') {
        handleExportPdf();
      } else if (e.key.toLowerCase() === 'b') {
        handleExportFinanceZip();
      } else if (e.key.toLowerCase() === 't') {
        setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
      } else if (e.key.toLowerCase() === 'l') {
        toggleLang();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    dpResult.solutions,
    handleApplyCombo,
    handleExportFinanceZip,
    handleExportPdf,
    handleExportXlsx,
    handleLoadDemo,
    toggleLang,
  ]);

  // Budget progress metrics
  const quotaPct = capCents > 0 ? Math.min(130, (auditReport.selectedTotalCents / capCents) * 100) : 0;
  const quotaDiffCents = auditReport.selectedTotalCents - capCents;

  // Blocker issues for red-flag banner
  const blockerIssues = useMemo(
    () => auditReport.issues.filter((i) => i.severity === 'blocker'),
    [auditReport.issues],
  );

  // Choose default A4 preview sheet showing paired DiDi invoice + itinerary when available on mount
  useEffect(() => {
    const pairedSheetIdx = impositionPlan.sheets.findIndex((sh) =>
      sh.slots.some((sl) => sl.document.kind === 'itinerary'),
    );
    if (pairedSheetIdx >= 0) {
      setPreviewPageIndex(pairedSheetIdx + (impConfig.includeCoverSheet ? 1 : 0));
    }
    // Only adjust once when demo loads initially
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return historyLedger;
    return historyLedger.filter(
      (e) =>
        e.invoiceNumber.toLowerCase().includes(q) ||
        e.batchName.toLowerCase().includes(q) ||
        e.sellerName.toLowerCase().includes(q),
    );
  }, [historyLedger, historySearch]);

  const totalItinerariesCount = records.filter((r) => r.kind === 'itinerary').length;

  const pageLabel = (idx: number) => {
    if (impConfig.includeCoverSheet && idx === 0) return t.impCoverPage;
    const sheetNo = impConfig.includeCoverSheet ? idx : idx + 1;
    return `${t.impSheetLabel} ${sheetNo}/${Math.max(1, impositionPlan.sheets.length)}`;
  };

  return (
    <div
      className="fd-app"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragging) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length > 0) {
          void handleImportFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".xml,.xbrl,.ofd,.pdf,image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) void handleImportFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* In-App WebView Guard Banner (WeChat / XHS / QQ / Weibo / Lark) */}
      {webviewInfo.isInApp && !webviewDismissed && (
        <WebViewGuardBanner
          lang={lang}
          appKind={webviewInfo.appKind}
          onDismiss={() => setWebviewDismissed(true)}
          onCopied={() => showToast(t.webviewCopiedToast)}
        />
      )}

      {/* ====================================================================
       * Top Archival Utility Bar
       * ==================================================================== */}
      <header className="fd-topbar">
        <div className="fd-brand">
          <LogoMark size={26} />
          <div className="fd-brand-title">
            <span className="fd-brand-name">{t.brandName}</span>
            <span className="fd-brand-sub fd-hide-mobile">{t.brandSub}</span>
          </div>
          <div className="fd-privacy-wrap" ref={privacyMenuRef}>
            <button
              type="button"
              className={`fd-offline-pill ${showPrivacyPopover ? 'active' : ''}`}
              data-testid="privacy-audit-btn"
              aria-expanded={showPrivacyPopover}
              aria-haspopup="dialog"
              onClick={() => {
                setShowProfileMenu(false);
                setShowPrivacyPopover((v) => !v);
              }}
            >
              <span className="fd-offline-dot" />
              <span className="fd-offline-pill-full">{t.offlinePill}</span>
              <span className="fd-offline-pill-compact">{t.offlinePillCompact}</span>
            </button>
            {showPrivacyPopover && (
              <PrivacyAuditPopover
                lang={lang}
                audit={privacyAudit}
                swReady={swReady}
                isOnline={isOnline}
                onClose={() => setShowPrivacyPopover(false)}
              />
            )}
          </div>
        </div>

        <nav className="fd-nav" aria-label="Workspace Tabs">
          <button
            type="button"
            className={`fd-nav-btn ${activeTab === 'ledger' ? 'active' : ''}`}
            onClick={() => setActiveTab('ledger')}
          >
            <FileText size={13.5} />
            {t.tabLedger}
            <span className={`fd-nav-badge mono ${auditReport.blockerCount > 0 ? 'danger' : ''}`}>
              {records.length}
            </span>
          </button>
          <button
            type="button"
            className={`fd-nav-btn ${activeTab === 'matcher' ? 'active' : ''}`}
            onClick={() => setActiveTab('matcher')}
          >
            <Calculator size={13.5} />
            {t.tabMatcher}
          </button>
          <button
            type="button"
            className={`fd-nav-btn ${activeTab === 'imposition' ? 'active' : ''}`}
            onClick={() => setActiveTab('imposition')}
          >
            <Layers size={13.5} />
            {t.tabImposition}
            <span className="fd-nav-badge mono">{impositionPlan.sheets.length}</span>
          </button>
          <button
            type="button"
            className={`fd-nav-btn ${activeTab === 'history' ? 'active' : ''}`}
            onClick={() => setActiveTab('history')}
          >
            <History size={13.5} />
            {t.tabHistory}
            <span className="fd-nav-badge mono">{historyLedger.length}</span>
          </button>
        </nav>

        <div className="fd-topbar-actions">
          {/* 1-Click Multi-Company Buyer Tax-ID Profile Switcher */}
          <div className="fd-profile-switcher" ref={profileMenuRef}>
            <button
              type="button"
              className="fd-btn fd-profile-trigger"
              data-testid="profile-switcher-btn"
              onClick={() => setShowProfileMenu((v) => !v)}
              title={`${companyProfile.companyName} (${companyProfile.taxId})`}
            >
              <Building2 size={13} style={{ flexShrink: 0 }} />
              <span className="fd-profile-trigger-label">
                {companyProfile.alias || companyProfile.companyName || (lang === 'zh' ? '设置抬头' : 'Set buyer')}
              </span>
              <ChevronDown size={11.5} style={{ flexShrink: 0, opacity: 0.7 }} />
            </button>

            {showProfileMenu && (
              <div className="fd-profile-menu" role="menu">
                <div className="fd-profile-menu-head">
                  <span>
                    {lang === 'zh' ? '一键切换公司抬头与税号' : 'Switch Buyer Tax-ID Entity'}
                  </span>
                  <span className="mono">{profileStore.profiles.length}</span>
                </div>
                <div className="fd-profile-menu-list">
                  {profileStore.profiles.map((p) => {
                    const isActive = p.id === profileStore.activeProfileId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitem"
                        className={`fd-profile-option ${isActive ? 'active' : ''}`}
                        onClick={() => handleSwitchProfile(p.id)}
                      >
                        <div className="fd-profile-option-top">
                          <span>{p.alias ? `${p.alias} · ${p.companyName}` : p.companyName}</span>
                          {isActive && (
                            <Check size={12.5} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
                          )}
                        </div>
                        <div className="fd-profile-option-meta mono">
                          <span>{p.taxId}</span>
                          {p.defaultBudgetCents && (
                            <span>{formatCNY(p.defaultBudgetCents)}</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="fd-profile-menu-foot">
                  <button
                    type="button"
                    className="fd-btn fd-btn-sm"
                    style={{ width: '100%' }}
                    onClick={() => {
                      setShowProfileMenu(false);
                      setShowProfileModal(true);
                    }}
                  >
                    <Settings2 size={12} />
                    {t.manageProfiles}
                  </button>
                </div>
              </div>
            )}
          </div>

          <button type="button" className="fd-btn fd-hide-mobile" onClick={handleLoadDemo}>
            <Sparkles size={13} />
            {t.loadDemo}
          </button>
          <button
            type="button"
            className="fd-btn fd-btn-primary"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={13} />
            <span className="fd-import-label">{t.importFiles}</span>
          </button>
          {!isStandalonePwa && (
            <button
              type="button"
              className="fd-btn fd-hide-mobile"
              data-testid="install-pwa-btn"
              onClick={() => void handleInstallOfflineClick()}
              title={t.installGuideTitle}
            >
              <MonitorDown size={13} />
              {t.installOfflineApp}
            </button>
          )}
          <button
            type="button"
            className="fd-btn fd-btn-icon fd-hide-mobile"
            onClick={() => setShowShortcutsModal(true)}
            title={t.shortcuts}
            aria-label={t.shortcuts}
          >
            <Keyboard size={14} />
          </button>
          <button
            type="button"
            className="fd-btn fd-btn-icon"
            onClick={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
            title={theme === 'light' ? 'Obsidian Dark' : 'Alabaster Light'}
            aria-label="Toggle Theme"
          >
            {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
          </button>
          <button
            type="button"
            className="fd-btn fd-btn-sm fd-lang-btn"
            data-testid="lang-toggle-btn"
            onClick={toggleLang}
          >
            <Languages size={13} className="fd-hide-mobile" />
            {lang === 'zh' ? 'EN' : '中文'}
          </button>
        </div>
      </header>

      {/* ====================================================================
       * Executive KPI Ledger Ribbon
       * ==================================================================== */}
      <section className="fd-kpi-strip" aria-label="Reimbursement Summary">
        <div className="fd-kpi-cell">
          <div className="fd-kpi-label">
            <span>{t.kpiSelected}</span>
            <span className="mono">
              {auditReport.selectedInvoiceCount} {t.invoiceCountSuffix} · {auditReport.selectedItineraryCount}{' '}
              {t.itineraryCountSuffix}
            </span>
          </div>
          <div className="fd-kpi-value-row">
            <span className="fd-kpi-figure mono">{formatCNY(auditReport.selectedTotalCents)}</span>
            <span className="fd-kpi-sub" title={centsToChineseUppercase(auditReport.selectedTotalCents)}>
              {t.uppercasePrefix}：{centsToChineseUppercase(auditReport.selectedTotalCents)}
            </span>
          </div>
          <div className="fd-kpi-sub mono">
            {t.preTax} {formatCNY(auditReport.selectedWithoutTaxCents)} · {t.taxAmt}{' '}
            {formatCNY(auditReport.selectedTaxCents)}
          </div>
        </div>

        <div className="fd-kpi-cell">
          <div className="fd-kpi-label">
            <span>{t.kpiBlockers}</span>
            {auditReport.blockerCount > 0 && (
              <button
                type="button"
                className="fd-btn fd-btn-sm"
                style={{
                  height: 20,
                  padding: '0 6px',
                  fontSize: 10.5,
                  color: 'var(--vermilion)',
                  borderColor: 'var(--vermilion-border)',
                }}
                onClick={() => {
                  setActiveTab('ledger');
                  setFilterMode((m) => (m === 'issues' ? 'all' : 'issues'));
                }}
              >
                {filterMode === 'issues' ? t.bannerShowAll : t.blockerAction}
              </button>
            )}
          </div>
          <div className="fd-kpi-value-row">
            <span
              className={`fd-kpi-figure mono ${auditReport.blockerCount > 0 ? 'danger' : 'ok'}`}
            >
              {auditReport.blockerCount > 0
                ? `${auditReport.blockerCount} ${lang === 'zh' ? '项阻断' : 'Blocked'}`
                : t.blockerClean}
            </span>
            {auditReport.warningCount > 0 && (
              <span className="fd-status-tag warning">
                {auditReport.warningCount} {lang === 'zh' ? '预警' : 'Warn'}
              </span>
            )}
          </div>
          <div className="fd-kpi-sub">
            {auditReport.blockerCount > 0
              ? lang === 'zh'
                ? `${auditReport.duplicateCount} 条重复 · ${auditReport.taxMismatchCount} 抬头税号不符 (${formatCNY(auditReport.blockedTotalCents)} 已拦截)`
                : `${auditReport.duplicateCount} duplicate · ${auditReport.taxMismatchCount} tax-ID mismatch (${formatCNY(auditReport.blockedTotalCents)} held)`
              : companyProfile !== getActiveProfile(profileStore)
                ? (lang === 'zh' ? '已从票据读取抬头，请核对' : 'Check buyer details read from the invoice')
              : lang === 'zh'
                ? `税号 ${companyProfile.taxId} 全部核验一致`
                : `All verified against ${companyProfile.taxId}`}
          </div>
        </div>

        <div className="fd-kpi-cell">
          <div className="fd-kpi-label">
            <span>{t.kpiBudget}</span>
            <span className="mono">
              {lang === 'zh' ? '额度' : 'Cap'} {formatCNY(capCents)}
            </span>
          </div>
          <div className="fd-kpi-value-row">
            <span className="fd-kpi-figure mono">
              {capCents > 0 ? `${Math.round((auditReport.selectedTotalCents / capCents) * 1000) / 10}%` : '—'}
            </span>
            <span
              className="fd-kpi-sub mono"
              style={{
                color:
                  quotaDiffCents === 0
                    ? 'var(--emerald)'
                    : quotaDiffCents > 0
                      ? 'var(--vermilion)'
                      : 'var(--ink-secondary)',
                fontWeight: quotaDiffCents === 0 ? 700 : 500,
              }}
            >
              {quotaDiffCents === 0
                ? `★ ${t.dpExactHit}`
                : quotaDiffCents < 0
                  ? `${t.dpUnused} ${formatCNY(Math.abs(quotaDiffCents))}`
                  : `${t.dpOverspend} ${formatCNY(quotaDiffCents)}`}
            </span>
          </div>
          <div className="fd-progress-track">
            <div
              className={`fd-progress-fill ${quotaDiffCents > 0 ? 'over' : ''}`}
              style={{ width: `${Math.min(100, quotaPct)}%` }}
            />
          </div>
        </div>

        <div className="fd-kpi-cell">
          <div className="fd-kpi-label">
            <span>{t.kpiImposition}</span>
            <span className="mono">
              {impConfig.layout.toUpperCase()} · {impConfig.bindingMarginMm}mm
            </span>
          </div>
          <div className="fd-kpi-value-row fd-kpi-export-row">
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, whiteSpace: 'nowrap', minWidth: 0 }}>
              <span className="fd-kpi-figure mono" style={{ whiteSpace: 'nowrap' }}>
                {impositionPlan.sheets.length}{' '}
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>{t.sheetsUnit}</span>
              </span>
              <span className="fd-kpi-sub" style={{ whiteSpace: 'nowrap' }}>
                {t.pairedLabel} {pairing.pairedItineraryIds.size}/{totalItinerariesCount}
              </span>
            </div>
            <div className="fd-kpi-quick-btns">
              <button
                type="button"
                className="fd-btn fd-btn-sm fd-btn-emerald"
                data-testid="kpi-export-zip-btn"
                onClick={handleExportFinanceZip}
                title={t.exportZip}
              >
                <Package size={12} />
                ZIP
              </button>
              <button type="button" className="fd-btn fd-btn-sm" onClick={handleExportXlsx}>
                <FileSpreadsheet size={12} />
                .xlsx
              </button>
              <button type="button" className="fd-btn fd-btn-sm fd-btn-primary" onClick={handleExportPdf}>
                <Printer size={12} />
                PDF
              </button>
            </div>
          </div>
          <div className="fd-kpi-sub">
            {lang === 'zh'
              ? `${impConfig.includeCoverSheet ? '含封面单' : '不含封面单'}共 ${totalPreviewPages} 页 · 行程单自动紧邻排布`
              : `${totalPreviewPages} pages ${impConfig.includeCoverSheet ? 'with' : 'without'} cover · paired itineraries adjacent`}
          </div>
        </div>
      </section>

      {/* ====================================================================
       * Main Workspace Content
       * ==================================================================== */}
      <main className="fd-main">
        {/* TAB 1: SPLIT WORKBENCH (LEDGER + DP MATCHER + LIVE A4 PREVIEW) */}
        {activeTab === 'ledger' && (
          <div className="fd-split-grid">
            {/* LEFT COLUMN: RED-FLAG AUDIT BANNER + INVOICE LEDGER TABLE */}
            <div>
              {blockerIssues.length > 0 && (
                <div className="fd-alert-banner" role="alert">
                  <div className="fd-alert-left">
                    <ShieldAlert size={18} className="fd-alert-icon" />
                    <div className="fd-alert-list">
                      {blockerIssues.slice(0, 3).map((iss) => (
                        <div key={iss.id} className="fd-alert-item">
                          <strong>
                            [{lang === 'zh' ? iss.titleZh : iss.titleEn}]
                          </strong>{' '}
                          {lang === 'zh' ? iss.detailZh : iss.detailEn}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="fd-alert-actions">
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm"
                      onClick={() => setFilterMode((m) => (m === 'issues' ? 'all' : 'issues'))}
                    >
                      {filterMode === 'issues' ? t.bannerShowAll : t.bannerInspect}
                    </button>
                    {records.some((r) => r.selected && auditReport.blockerDocIds.has(r.id)) && (
                      <button
                        type="button"
                        className="fd-btn fd-btn-sm fd-btn-vermilion"
                        onClick={handleUncheckBlockers}
                      >
                        {t.uncheckBlockers}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Enterprise Reimbursement Policy Engine Bar (标准互联网 / 严格财务 / 自定义) */}
              <PolicyEngineBar
                lang={lang}
                policy={policy}
                auditReport={auditReport}
                referenceDate={referenceDate}
                onChangePolicy={(nextPolicy) => {
                  setPolicy(nextPolicy);
                  setAppliedRank(null);
                }}
              />

              <div className="fd-card">
                {/* Dropzone strip */}
                <div
                  className={`fd-dropzone-bar ${dragging ? 'dragging' : ''}`}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                    <Upload size={13.5} />
                    {t.dropHint}
                  </span>
                  <span className="mono fd-dropzone-formats" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                    XML · OFD · PDF · Ctrl/⌘+V QR
                  </span>
                </div>

                {/* Filter + Search + Actions Toolbar */}
                <div className="fd-toolbar">
                  <div className="fd-filter-pills">
                    <button
                      type="button"
                      className={`fd-pill ${filterMode === 'all' ? 'active' : ''}`}
                      onClick={() => setFilterMode('all')}
                    >
                      {t.filterAll} ({records.length})
                    </button>
                    {ALL_CATEGORIES.filter((c) =>
                      records.some((r) => r.kind === 'invoice' && r.category === c),
                    ).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`fd-pill ${filterMode === cat ? 'active' : ''}`}
                        onClick={() => setFilterMode(cat)}
                      >
                        {lang === 'zh' ? CATEGORY_META[cat].shortZh : CATEGORY_META[cat].shortEn}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`fd-pill ${filterMode === 'itinerary' ? 'active' : ''}`}
                      onClick={() => setFilterMode('itinerary')}
                    >
                      {t.filterItinerary} ({totalItinerariesCount})
                    </button>
                    <button
                      type="button"
                      className={`fd-pill ${
                        filterMode === 'issues' ? 'danger-active' : ''
                      }`}
                      style={
                        filterMode !== 'issues' && auditReport.issues.length > 0
                          ? { color: 'var(--vermilion)', borderColor: 'var(--vermilion-border)' }
                          : undefined
                      }
                      onClick={() => setFilterMode('issues')}
                    >
                      {t.filterIssues} ({auditReport.issues.length})
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <div className="fd-search-box">
                      <Search size={13} />
                      <input
                        className="fd-input fd-search-input"
                        placeholder={t.searchPlaceholder}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm"
                      onClick={handleSelectAllClear}
                    >
                      {t.selectAllClear}
                    </button>
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm"
                      data-testid="qr-import-btn"
                      onClick={() => setShowQrModal(true)}
                    >
                      <QrCode size={12.5} />
                      {t.qrQuickImport}
                    </button>
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm"
                      onClick={() => setEditingRecord('new')}
                    >
                      <Plus size={12.5} />
                      {t.addManual}
                    </button>
                    {records.length > 0 && (
                      <button
                        type="button"
                        className="fd-btn fd-btn-sm fd-btn-ghost"
                        onClick={() => {
                          setRecords([]);
                          setAppliedRank(null);
                        }}
                      >
                        {t.clearBatch}
                      </button>
                    )}
                  </div>
                </div>

                {/* Dense Archival Ledger Table */}
                {records.length === 0 ? (
                  <div style={{ padding: '48px 24px', textAlign: 'center' }}>
                    <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
                      {t.emptyTitle}
                    </div>
                    <div style={{ color: 'var(--ink-secondary)', maxWidth: 440, margin: '0 auto 16px' }}>
                      {t.emptyDesc}
                    </div>
                    <div style={{ display: 'inline-flex', gap: 8 }}>
                      <button type="button" className="fd-btn fd-btn-primary" onClick={handleLoadDemo}>
                        <Sparkles size={13.5} />
                        {t.loadDemo}
                      </button>
                      <button
                        type="button"
                        className="fd-btn"
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <Upload size={13.5} />
                        {t.importFiles}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="fd-table-wrap">
                    <table className="fd-table">
                      <thead>
                        <tr>
                          <th style={{ width: 32 }}>
                            <input
                              type="checkbox"
                              className="fd-checkbox"
                              checked={
                                records.length > 0 &&
                                records
                                  .filter((r) => !auditReport.blockerDocIds.has(r.id))
                                  .every((r) => r.selected)
                              }
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setRecords((prev) =>
                                  prev.map((r) => ({
                                    ...r,
                                    selected: checked && !auditReport.blockerDocIds.has(r.id),
                                  })),
                                );
                                setAppliedRank(null);
                              }}
                              aria-label="Toggle All Cleared"
                            />
                          </th>
                          <th style={{ width: 76 }}>{t.colStatus}</th>
                          <th style={{ width: 46 }}>{t.colFormat}</th>
                          <th style={{ width: 175 }}>{t.colNumber}</th>
                          <th>{t.colSeller}</th>
                          <th style={{ width: 64 }}>{t.colCategory}</th>
                          <th style={{ width: 100, textAlign: 'right' }}>{t.colAmount}</th>
                          <th style={{ width: 64, textAlign: 'right' }}>{t.colActions}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRecords.map((rec) => {
                          const docIssues = auditReport.issuesByDocId[rec.id] ?? [];
                          const hasBlocker = docIssues.some((i) => i.severity === 'blocker');
                          const hasWarning = docIssues.some((i) => i.severity === 'warning');
                          const pairedItin =
                            rec.kind === 'invoice' ? pairing.invoiceToItinerary[rec.id] : undefined;
                          const pairedInv =
                            rec.kind === 'itinerary' ? pairing.itineraryToInvoice[rec.id] : undefined;

                          const rowClasses = [
                            hasBlocker ? 'row-blocked' : '',
                            !rec.selected ? 'row-unselected' : '',
                            rec.selected && appliedRank !== null && rec.kind === 'invoice'
                              ? 'row-matched'
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' ');

                          return (
                            <tr key={rec.id} className={rowClasses}>
                              <td>
                                <input
                                  type="checkbox"
                                  className="fd-checkbox"
                                  checked={rec.selected}
                                  disabled={blockedTravel(rec) || (Boolean(rec.travelTicket) && docIssues.some(issue => issue.code.startsWith('DUPLICATE_') || issue.code === 'TRAVEL_TICKET_CANCELLED'))}
                                  onChange={(e) => {
                                    const nextChecked = e.target.checked;
                                    setRecords((prev) =>
                                      prev.map((item) =>
                                        item.id === rec.id
                                          ? { ...item, selected: nextChecked }
                                          : item,
                                      ),
                                    );
                                    setAppliedRank(null);
                                  }}
                                />
                              </td>
                              <td>
                                {hasBlocker ? (
                                  <span className="fd-status-tag blocked">
                                    <ShieldAlert size={11} />
                                    {t.statusBlocked}
                                  </span>
                                ) : hasWarning ? (
                                  <span className="fd-status-tag warning">
                                    <AlertTriangle size={11} />
                                    {t.statusWarn}
                                  </span>
                                ) : rec.kind === 'itinerary' ? (
                                  <span className="fd-status-tag itinerary">
                                    <Link2 size={11} />
                                    {t.statusItinerary}
                                  </span>
                                ) : (
                                  <span className="fd-status-tag cleared">
                                    <ShieldCheck size={11} />
                                    {t.statusCleared}
                                  </span>
                                )}
                              </td>
                              <td>
                                <span className="fd-fmt-tag mono">
                                  {rec.format.toUpperCase()}
                                </span>
                              </td>
                              <td>
                                <div className="mono" style={{ fontSize: 11.5, fontWeight: 600 }}>
                                  {rec.invoiceNumber || '—'}
                                </div>
                                <div className="fd-cell-sub mono">
                                  {rec.issueDate}
                                  {rec.verified && (
                                    <span style={{ color: 'var(--emerald)', marginLeft: 5 }}>
                                      ✓ {t.verifiedMark}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <div className="fd-cell-primary">
                                  {rec.sellerName}
                                  {pairedItin && (
                                    <span className="fd-pair-tag">
                                      <Link2 size={10} />
                                      {t.pairedBadge}
                                    </span>
                                  )}
                                  {pairedInv && (
                                    <span className="fd-pair-tag">
                                      <Link2 size={10} />
                                      {t.pairedWithInv} #{pairedInv.invoiceNumber.slice(-6)}
                                    </span>
                                  )}
                                </div>
                                <div className="fd-cell-sub">{rec.itemSummary}</div>
                                {rec.travelTicket && (
                                  <details className="fd-ticket">
                                    <summary>{lang === 'zh' ? '客票明细' : 'Ticket details'}</summary>
                                    <div>{rec.travelTicket.passengerName} · {rec.travelTicket.ticketNumber}</div>
                                    {rec.travelTicket.legs.map((leg, i) => (
                                      <div key={i}>{leg.date} {leg.time} · {leg.number} · {leg.departure} → {leg.arrival}</div>
                                    ))}
                                    <div>{lang === 'zh' ? '票价' : 'Fare'} {formatCNY(rec.travelTicket.fareCents)}</div>
                                    {rec.travelTicket.kind === 'flight' && <div>
                                      {lang === 'zh' ? '燃油附加费' : 'Fuel'} {formatCNY(rec.travelTicket.fuelSurchargeCents)} ·{' '}
                                      {lang === 'zh' ? '民航发展基金' : 'Airport fee'} {formatCNY(rec.travelTicket.airportFeeCents)}
                                    </div>}
                                    <div>{rec.travelTicket.vatSource === 'estimated'
                                      ? (lang === 'zh' ? '估算税额，请核对' : 'Estimated VAT, verify with ticket')
                                      : rec.travelTicket.vatSource === 'unavailable' ? (lang === 'zh' ? '税额待核对' : 'Check VAT')
                                        : rec.travelTicket.vatSource === 'manual' ? (lang === 'zh' ? '手工核对' : 'Manually entered VAT')
                                          : (lang === 'zh' ? '票面税额' : 'VAT on ticket')} {formatCNY(rec.taxAmountCents)}</div>
                                  </details>
                                )}
                                {docIssues.map((iss) => (
                                  <div
                                    key={iss.id}
                                    className={
                                      iss.severity === 'blocker' ? 'fd-cell-issue' : 'fd-cell-warn'
                                    }
                                  >
                                    {iss.severity === 'blocker' ? '✖ ' : '▲ '}
                                    {lang === 'zh' ? iss.detailZh : iss.detailEn}
                                  </div>
                                ))}
                              </td>
                              <td>
                                <span
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--ink-secondary)',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {lang === 'zh'
                                    ? CATEGORY_META[rec.category].shortZh
                                    : CATEGORY_META[rec.category].shortEn}
                                </span>
                              </td>
                              <td className="fd-amount-cell mono">
                                <span
                                  style={{
                                    color: hasBlocker
                                      ? 'var(--vermilion)'
                                      : rec.kind === 'itinerary'
                                        ? 'var(--ink-secondary)'
                                        : 'var(--ink)',
                                    textDecoration: hasBlocker ? 'line-through' : 'none',
                                  }}
                                >
                                  {formatCNY(rec.totalAmountCents)}
                                </span>
                                {rec.kind === 'itinerary' && (
                                  <div className="fd-cell-sub" style={{ fontWeight: 400 }}>
                                    {lang === 'zh' ? '不重复计入' : 'companion'}
                                  </div>
                                )}
                              </td>
                              <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                {rec.kind === 'invoice' && !hasBlocker && (
                                  <button
                                    type="button"
                                    className="fd-btn fd-btn-ghost fd-btn-icon"
                                    style={{
                                      width: 24,
                                      height: 24,
                                      color: rec.pinned ? 'var(--amber)' : 'var(--ink-muted)',
                                    }}
                                    title={t.dpPinnedHint}
                                    onClick={() =>
                                      setRecords((prev) =>
                                        prev.map((item) =>
                                          item.id === rec.id
                                            ? { ...item, pinned: !item.pinned }
                                            : item,
                                        ),
                                      )
                                    }
                                  >
                                    <Star size={12.5} fill={rec.pinned ? 'currentColor' : 'none'} />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="fd-btn fd-btn-ghost fd-btn-icon"
                                  style={{ width: 24, height: 24 }}
                                  title={lang === 'zh' ? '编辑/核对字段' : 'Edit & verify'}
                                  onClick={() => setEditingRecord(rec)}
                                >
                                  <Pencil size={12.5} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* RIGHT COLUMN: DP BUDGET MATCHER + LIVE WYSIWYG A4 PREVIEW */}
            <div className="fd-right-stack">
              {/* CARD 1: DP BUDGET MATCHER */}
              <div className="fd-card">
                <div className="fd-card-head">
                  <div>
                    <div className="fd-card-title">
                      <Calculator size={14} />
                      {t.dpTitle}
                    </div>
                    <div className="fd-card-sub">
                      {t.dpSub} · {t.solvedIn}{' '}
                      <span className="mono">{dpResult.elapsedMs.toFixed(2)}ms</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 3 }}>
                    <button
                      type="button"
                      className={`fd-pill ${dpMode === 'max-under' ? 'active' : ''}`}
                      onClick={() => setDpMode('max-under')}
                    >
                      {t.dpModeUnder}
                    </button>
                    <button
                      type="button"
                      className={`fd-pill ${dpMode === 'closest' ? 'active' : ''}`}
                      onClick={() => setDpMode('closest')}
                    >
                      {t.dpModeClosest}
                    </button>
                  </div>
                </div>

                <div className="fd-dp-body">
                  <div className="fd-dp-cap-row">
                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-secondary)' }}>
                      {t.dpCapLabel}
                    </span>
                    <div className="fd-cap-input-wrap">
                      <span>¥</span>
                      <input
                        className="fd-cap-input mono"
                        value={capInput}
                        onChange={(e) => {
                          setCapInput(e.target.value);
                          try {
                            const c = yuanToCents(e.target.value);
                            if (c >= 0 && c <= 10_000_000) setCapCents(c);
                          } catch {
                            // Ignore mid-typing incomplete input
                          }
                        }}
                        onBlur={() => setCapInput(centsToYuan(capCents))}
                      />
                    </div>
                  </div>

                  <input
                    type="range"
                    className="fd-range"
                    min={20000}
                    max={350000}
                    step={5000}
                    value={Math.min(350000, Math.max(20000, capCents))}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setCapCents(next);
                      setCapInput(centsToYuan(next));
                    }}
                    aria-label={t.dpCapLabel}
                  />

                  <div className="fd-presets">
                    <div className="fd-preset-group">
                      {[50000, 100000, 150000, 200000, 250000].map((val) => (
                        <button
                          key={val}
                          type="button"
                          className={`fd-pill mono ${capCents === val ? 'active' : ''}`}
                          onClick={() => {
                            setCapCents(val);
                            setCapInput(centsToYuan(val));
                          }}
                        >
                          ¥{(val / 100).toLocaleString()}
                        </button>
                      ))}
                    </div>
                    {pinnedIds.size > 0 && (
                      <span className="fd-status-tag warning">
                        ★ {pinnedIds.size} {t.pinnedCountLabel}
                      </span>
                    )}
                  </div>

                  {/* Top 3 DP Solutions */}
                  <div className="fd-combo-list">
                    {dpResult.solutions.length === 0 ? (
                      <div className="fd-card-sub" style={{ padding: '6px 0' }}>
                        {t.dpNoMatch}
                      </div>
                    ) : (
                      dpResult.solutions.map((sol) => {
                        const isCurrentlySelected =
                          sol.invoiceIds.length === activeSelectedIds.size &&
                          sol.invoiceIds.every((id) => activeSelectedIds.has(id));
                        return (
                          <div
                            key={sol.rank}
                            className={`fd-combo-row ${sol.exactMatch ? 'exact' : ''}`}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                              <span className="fd-combo-rank mono">#{sol.rank}</span>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                                  <span className="mono" style={{ fontWeight: 700, fontSize: 14 }}>
                                    {formatCNY(sol.totalCents)}
                                  </span>
                                  {sol.exactMatch ? (
                                    <span className="fd-status-tag cleared">
                                      ★ {t.dpExactHit}
                                    </span>
                                  ) : (
                                    <span className="fd-card-sub mono">
                                      {sol.diffCents < 0
                                        ? `${t.dpUnused} ${formatCNY(Math.abs(sol.diffCents))}`
                                        : `${t.dpOverspend} ${formatCNY(sol.diffCents)}`}
                                    </span>
                                  )}
                                </div>
                                <div className="fd-cell-sub">
                                  {sol.itemCount} {t.invoiceCountSuffix} · {sol.utilizationPct.toFixed(1)}% ·{' '}
                                  {sol.invoiceIds
                                    .slice(0, 3)
                                    .map((id) => {
                                      const doc = records.find((r) => r.id === id);
                                      return doc
                                        ? lang === 'zh'
                                          ? CATEGORY_META[doc.category].shortZh
                                          : CATEGORY_META[doc.category].shortEn
                                        : '';
                                    })
                                    .join('+')}
                                  {sol.invoiceIds.length > 3 ? '…' : ''}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              className={`fd-btn fd-btn-sm ${
                                isCurrentlySelected
                                  ? 'fd-btn-emerald'
                                  : sol.rank === 1
                                    ? 'fd-btn-primary'
                                    : ''
                              }`}
                              onClick={() => handleApplyCombo(sol.invoiceIds, sol.rank)}
                            >
                              {isCurrentlySelected ? <Check size={12} /> : null}
                              {isCurrentlySelected ? t.dpApplied : t.dpApply}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* CARD 2: LIVE WYSIWYG A4 IMPOSITION PREVIEW + EXPORTS */}
              <div className="fd-card">
                <div className="fd-card-head">
                  <div>
                    <div className="fd-card-title">
                      <Layers size={14} />
                      {t.impTitle}
                    </div>
                    <div className="fd-card-sub">
                      {pageLabel(safePageIndex)} · {impConfig.layout.toUpperCase()} ·{' '}
                      {impConfig.bindingMarginMm}mm {lang === 'zh' ? '装订边' : 'binding'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className="fd-btn fd-btn-icon fd-btn-sm"
                      disabled={safePageIndex <= 0}
                      onClick={() => setPreviewPageIndex((p) => Math.max(0, p - 1))}
                      aria-label={t.impPrev}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <span className="mono" style={{ fontSize: 11.5, padding: '0 4px' }}>
                      {safePageIndex + 1}/{Math.max(1, totalPreviewPages)}
                    </span>
                    <button
                      type="button"
                      className="fd-btn fd-btn-icon fd-btn-sm"
                      disabled={safePageIndex >= totalPreviewPages - 1}
                      onClick={() =>
                        setPreviewPageIndex((p) => Math.min(totalPreviewPages - 1, p + 1))
                      }
                      aria-label={t.impNext}
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>

                <div className="fd-imp-controls">
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className={`fd-pill ${impConfig.layout === '2up' ? 'active' : ''}`}
                      onClick={() => setImpConfig((c) => ({ ...c, layout: '2up' }))}
                    >
                      {t.imp2Up}
                    </button>
                    <button
                      type="button"
                      className={`fd-pill ${impConfig.layout === '4up' ? 'active' : ''}`}
                      onClick={() => setImpConfig((c) => ({ ...c, layout: '4up' }))}
                    >
                      {t.imp4Up}
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      type="button"
                      className={`fd-toggle-chip ${impConfig.showCutLines ? 'on' : ''}`}
                      onClick={() =>
                        setImpConfig((c) => ({ ...c, showCutLines: !c.showCutLines }))
                      }
                    >
                      <Scissors size={11} />
                      {t.impCutLines}
                    </button>
                    <button
                      type="button"
                      className={`fd-toggle-chip ${impConfig.bindingMarginMm > 0 ? 'on' : ''}`}
                      onClick={() =>
                        setImpConfig((c) => ({
                          ...c,
                          bindingMarginMm: c.bindingMarginMm > 0 ? 0 : 15,
                        }))
                      }
                    >
                      {t.impBinding}
                    </button>
                  </div>
                </div>

                <div className="fd-a4-stage">
                  <A4PreviewSvg
                    plan={impositionPlan}
                    config={impConfig}
                    companyProfile={companyProfile}
                    auditReport={auditReport}
                    records={records}
                    pageIndex={safePageIndex}
                  />
                </div>

                <div className="fd-export-bar">
                  <button
                    type="button"
                    className="fd-btn fd-btn-emerald fd-export-zip-hero"
                    data-testid="export-finance-zip-btn"
                    onClick={handleExportFinanceZip}
                  >
                    <Package size={14} />
                    {t.exportZip}
                  </button>
                  <button type="button" className="fd-btn fd-btn-primary" onClick={handleExportPdf}>
                    <Printer size={13.5} />
                    {t.exportPdf}
                  </button>
                  <button type="button" className="fd-btn" onClick={handleExportXlsx}>
                    <FileSpreadsheet size={13.5} />
                    {t.exportXlsx}
                  </button>
                  <button type="button" className="fd-btn" onClick={handleExportCsv}>
                    <Download size={13.5} />
                    {t.exportCsv}
                  </button>
                  <button
                    type="button"
                    className="fd-btn"
                    style={{ color: 'var(--emerald)', borderColor: 'var(--emerald-border)' }}
                    onClick={handleCommitBatchToLedger}
                  >
                    <Archive size={13.5} />
                    {t.commitBatch}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DEDICATED DP BUDGET MATCHER STUDIO */}
        {activeTab === 'matcher' && (
          <div className="fd-matcher-grid">
            <div className="fd-card">
              <div className="fd-card-head">
                <div className="fd-card-title">
                  <Calculator size={15} />
                  {t.dpTitle}
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-setting-label">
                  <span>{t.dpCapLabel}</span>
                  <span className="mono">{formatCNY(capCents)}</span>
                </div>
                <div className="fd-cap-input-wrap" style={{ width: '100%' }}>
                  <span>¥</span>
                  <input
                    className="fd-cap-input mono"
                    style={{ width: '100%' }}
                    value={capInput}
                    onChange={(e) => {
                      setCapInput(e.target.value);
                      try {
                        const c = yuanToCents(e.target.value);
                        if (c >= 0 && c <= 10_000_000) setCapCents(c);
                      } catch {
                        // ignore
                      }
                    }}
                    onBlur={() => setCapInput(centsToYuan(capCents))}
                  />
                </div>
                <input
                  type="range"
                  className="fd-range"
                  min={10000}
                  max={500000}
                  step={5000}
                  value={Math.min(500000, Math.max(10000, capCents))}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setCapCents(next);
                    setCapInput(centsToYuan(next));
                  }}
                />
                <div className="fd-preset-group">
                  {[50000, 100000, 150000, 200000, 300000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className={`fd-pill mono ${capCents === v ? 'active' : ''}`}
                      onClick={() => {
                        setCapCents(v);
                        setCapInput(centsToYuan(v));
                      }}
                    >
                      ¥{(v / 100).toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-setting-label">
                  <span>{lang === 'zh' ? '优化策略' : 'Optimization Strategy'}</span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`fd-btn fd-btn-sm ${dpMode === 'max-under' ? 'fd-btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setDpMode('max-under')}
                  >
                    {t.dpModeUnder}
                  </button>
                  <button
                    type="button"
                    className={`fd-btn fd-btn-sm ${dpMode === 'closest' ? 'fd-btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setDpMode('closest')}
                  >
                    {t.dpModeClosest}
                  </button>
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-setting-label">
                  <span>{t.categoryFilterLabel}</span>
                  {dpCategories.length > 0 && (
                    <button
                      type="button"
                      className="fd-btn fd-btn-ghost fd-btn-sm"
                      style={{ height: 20, padding: '0 4px' }}
                      onClick={() => setDpCategories([])}
                    >
                      {t.allCategories}
                    </button>
                  )}
                </div>
                <div className="fd-filter-pills">
                  {ALL_CATEGORIES.map((cat) => {
                    const active = dpCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        className={`fd-pill ${active ? 'active' : ''}`}
                        onClick={() =>
                          setDpCategories((prev) =>
                            prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
                          )
                        }
                      >
                        {lang === 'zh' ? CATEGORY_META[cat].zh : CATEGORY_META[cat].en}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-setting-label">
                  <span>{lang === 'zh' ? '当前已选分类分布' : 'Selected Category Breakdown'}</span>
                </div>
                <div className="fd-cat-bars">
                  {ALL_CATEGORIES.map((cat) => {
                    const catCents = auditReport.categoryTotalsCents[cat];
                    const pct =
                      auditReport.selectedTotalCents > 0
                        ? (catCents / auditReport.selectedTotalCents) * 100
                        : 0;
                    return (
                      <div key={cat} className="fd-cat-bar-row">
                        <span style={{ color: 'var(--ink-secondary)' }}>
                          {lang === 'zh' ? CATEGORY_META[cat].shortZh : CATEGORY_META[cat].shortEn}
                        </span>
                        <div className="fd-progress-track" style={{ marginTop: 0, height: 7 }}>
                          <div className="fd-progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="mono" style={{ textAlign: 'right', fontWeight: 600 }}>
                          {formatCNY(catCents)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="fd-card">
                <div className="fd-card-head">
                  <div className="fd-card-title">
                    {lang === 'zh' ? 'Top-3 数学最优发票组合' : 'Top-3 Optimal Invoice Combinations'}
                  </div>
                  <span className="fd-card-sub mono">
                    {dpResult.candidateCount} {lang === 'zh' ? '张合规候选票' : 'eligible'} ·{' '}
                    {dpResult.algorithmUsed} · {dpResult.elapsedMs.toFixed(2)}ms
                  </span>
                </div>
                <div
                  style={{
                    padding: 14,
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                    gap: 12,
                  }}
                >
                  {dpResult.solutions.length === 0 ? (
                    <div className="fd-card-sub">{t.dpNoMatch}</div>
                  ) : (
                    dpResult.solutions.map((sol) => (
                      <div
                        key={sol.rank}
                        className="fd-card"
                        style={{
                          borderColor: sol.exactMatch ? 'var(--emerald-border)' : 'var(--hairline)',
                        }}
                      >
                        <div
                          className="fd-card-head"
                          style={{
                            background: sol.exactMatch
                              ? 'var(--emerald-soft)'
                              : 'var(--surface-subtle)',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                            <span className="fd-combo-rank mono">#{sol.rank}</span>
                            <span className="mono" style={{ fontSize: 16, fontWeight: 700 }}>
                              {formatCNY(sol.totalCents)}
                            </span>
                          </div>
                          {sol.exactMatch ? (
                            <span className="fd-status-tag cleared">★ {t.dpExactHit}</span>
                          ) : (
                            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                              {sol.diffCents < 0
                                ? `-${formatCNY(Math.abs(sol.diffCents))}`
                                : `+${formatCNY(sol.diffCents)}`}
                            </span>
                          )}
                        </div>
                        <div style={{ padding: 11, display: 'flex', flexDirection: 'column', gap: 6 }}>
                          {sol.invoiceIds.map((id) => {
                            const inv = records.find((r) => r.id === id);
                            if (!inv) return null;
                            return (
                              <div
                                key={id}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  fontSize: 12,
                                  paddingBottom: 5,
                                  borderBottom: '1px solid var(--hairline-inner)',
                                }}
                              >
                                <span
                                  style={{
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  {inv.sellerName}
                                </span>
                                <span className="mono" style={{ fontWeight: 600, flexShrink: 0 }}>
                                  {formatCNY(inv.totalAmountCents)}
                                </span>
                              </div>
                            );
                          })}
                          <button
                            type="button"
                            className="fd-btn fd-btn-primary"
                            style={{ marginTop: 6, width: '100%' }}
                            onClick={() => {
                              handleApplyCombo(sol.invoiceIds, sol.rank);
                              setActiveTab('imposition');
                            }}
                          >
                            <CheckCircle2 size={13.5} />
                            {lang === 'zh' ? '应用组合并进入 A4 拼版' : 'Apply & Open A4 Imposition'}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: FULL A4 IMPOSITION & PRINT STUDIO */}
        {activeTab === 'imposition' && (
          <div className="fd-print-grid">
            <div className="fd-card fd-print-controls-hide">
              <div className="fd-card-head">
                <div className="fd-card-title">
                  <Layers size={15} />
                  {t.tabImposition}
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-field">
                  <label>{t.batchTitleLabel}</label>
                  <input
                    value={impConfig.batchTitle}
                    onChange={(e) => setImpConfig((c) => ({ ...c, batchTitle: e.target.value }))}
                  />
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-setting-label">
                  <span>{lang === 'zh' ? '拼版密度' : 'Imposition Grid'}</span>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className={`fd-btn ${impConfig.layout === '2up' ? 'fd-btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setImpConfig((c) => ({ ...c, layout: '2up' }))}
                  >
                    {t.imp2Up}
                  </button>
                  <button
                    type="button"
                    className={`fd-btn ${impConfig.layout === '4up' ? 'fd-btn-primary' : ''}`}
                    style={{ flex: 1 }}
                    onClick={() => setImpConfig((c) => ({ ...c, layout: '4up' }))}
                  >
                    {t.imp4Up}
                  </button>
                </div>
              </div>

              <div className="fd-setting-group">
                <div className="fd-setting-label">
                  <span>{t.bindingMarginSlider}</span>
                  <span className="mono">{impConfig.bindingMarginMm} mm</span>
                </div>
                <input
                  type="range"
                  className="fd-range"
                  min={0}
                  max={25}
                  step={1}
                  value={impConfig.bindingMarginMm}
                  onChange={(e) =>
                    setImpConfig((c) => ({ ...c, bindingMarginMm: Number(e.target.value) }))
                  }
                />

                <div className="fd-setting-label">
                  <span>{t.gutterSlider}</span>
                  <span className="mono">{impConfig.gutterMm} mm</span>
                </div>
                <input
                  type="range"
                  className="fd-range"
                  min={2}
                  max={14}
                  step={1}
                  value={impConfig.gutterMm}
                  onChange={(e) =>
                    setImpConfig((c) => ({ ...c, gutterMm: Number(e.target.value) }))
                  }
                />

                <div className="fd-setting-label">
                  <span>{t.sealInsetSlider}</span>
                  <span className="mono">{impConfig.sealSafetyInsetMm} mm</span>
                </div>
                <input
                  type="range"
                  className="fd-range"
                  min={1}
                  max={7}
                  step={1}
                  value={impConfig.sealSafetyInsetMm}
                  onChange={(e) =>
                    setImpConfig((c) => ({ ...c, sealSafetyInsetMm: Number(e.target.value) }))
                  }
                />
              </div>

              <div className="fd-setting-group" style={{ gap: 9 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    className="fd-checkbox"
                    checked={impConfig.showCutLines}
                    onChange={(e) =>
                      setImpConfig((c) => ({ ...c, showCutLines: e.target.checked }))
                    }
                  />
                  {t.impCutLines}
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    className="fd-checkbox"
                    checked={impConfig.showBindingHoles}
                    onChange={(e) =>
                      setImpConfig((c) => ({ ...c, showBindingHoles: e.target.checked }))
                    }
                  />
                  {lang === 'zh' ? '显示左侧三孔装订定位孔' : 'Show 3-hole punch marks'}
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    className="fd-checkbox"
                    checked={impConfig.keepPairedAdjacent}
                    onChange={(e) =>
                      setImpConfig((c) => ({ ...c, keepPairedAdjacent: e.target.checked }))
                    }
                  />
                  {t.impPairedAdjacent}
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    className="fd-checkbox"
                    checked={impConfig.includeCoverSheet}
                    onChange={(e) => {
                      const includeCoverSheet = e.target.checked;
                      setImpConfig((c) => ({ ...c, includeCoverSheet }));
                      setPreviewPageIndex(0);
                    }}
                  />
                  {t.impCover}
                </label>
                <div className="fd-cover-download">
                  <button type="button" className="fd-btn" data-testid="cover-pdf" onClick={() => handleCover('pdf')}>
                    {lang === 'zh' ? '粘贴单 PDF' : 'Cover PDF'}
                  </button>
                  <button type="button" className="fd-btn" data-testid="cover-html" onClick={() => handleCover('html')}>
                    {lang === 'zh' ? '粘贴单 HTML' : 'Cover HTML'}
                  </button>
                </div>
              </div>

              <div className="fd-setting-group" style={{ borderBottom: 'none' }}>
                <button
                  type="button"
                  className="fd-btn fd-btn-emerald"
                  onClick={handleExportFinanceZip}
                >
                  <Package size={14} />
                  {t.exportZip}
                </button>
                <button type="button" className="fd-btn fd-btn-primary" onClick={handleExportPdf}>
                  <Download size={14} />
                  {t.exportPdf} ({totalPreviewPages}p)
                </button>
                <button type="button" className="fd-btn" onClick={handleExportXlsx}>
                  <FileSpreadsheet size={14} />
                  {t.exportXlsx}
                </button>
                <button type="button" className="fd-btn" onClick={() => window.print()}>
                  <Printer size={14} />
                  {t.printNow}
                </button>
              </div>
            </div>

            <div className="fd-card">
              <div className="fd-sheet-strip fd-print-controls-hide">
                {Array.from({ length: Math.max(1, totalPreviewPages) }).map((_, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`fd-pill mono ${safePageIndex === idx ? 'active' : ''}`}
                    onClick={() => setPreviewPageIndex(idx)}
                  >
                    {pageLabel(idx)}
                  </button>
                ))}
              </div>
              <div className="fd-a4-stage" style={{ padding: 22 }}>
                <A4PreviewSvg
                  plan={impositionPlan}
                  config={impConfig}
                  companyProfile={companyProfile}
                  auditReport={auditReport}
                  records={records}
                  pageIndex={safePageIndex}
                  large
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: CROSS-MONTH HISTORY LEDGER */}
        {activeTab === 'history' && (
          <div className="fd-card">
            <div className="fd-card-head">
              <div>
                <div className="fd-card-title">
                  <History size={15} />
                  {t.historyTitle}
                </div>
                <div className="fd-card-sub">{t.historyDesc}</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="fd-btn fd-btn-emerald"
                  onClick={handleCommitBatchToLedger}
                >
                  <Archive size={13} />
                  {t.commitBatch}
                </button>
                <button
                  type="button"
                  className="fd-btn"
                  data-testid="backup-restore-btn"
                  onClick={() => setShowBackupRestoreModal(true)}
                >
                  <Upload size={13} />
                  {t.historyImport}
                </button>
                <button
                  type="button"
                  className="fd-btn"
                  data-testid="backup-export-btn"
                  onClick={handleExportFullBackup}
                >
                  <Download size={13} />
                  {t.historyExport}
                </button>
                {historyLedger.length > 0 && (
                  <button
                    type="button"
                    className="fd-btn"
                    style={{ color: 'var(--vermilion)' }}
                    onClick={() => {
                      setHistoryLedger([]);
                      showToast(lang === 'zh' ? '已清空本地防重历史库' : 'Cleared local history ledger');
                    }}
                  >
                    <Trash2 size={13} />
                    {t.historyClear}
                  </button>
                )}
              </div>
            </div>

            <div className="fd-toolbar">
              <div className="fd-search-box fd-search-box-wide">
                <Search size={13} />
                <input
                  className="fd-input fd-search-input fd-search-input-wide"
                  placeholder={t.historySearch}
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                />
              </div>
              <span className="fd-card-sub mono">
                {filteredHistory.length} / {historyLedger.length}{' '}
                {lang === 'zh' ? '条已归档票号' : 'archived invoices'}
              </span>
            </div>

            {filteredHistory.length === 0 ? (
              <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-secondary)' }}>
                {t.historyEmpty}
              </div>
            ) : (
              <div className="fd-table-wrap">
                <table className="fd-table">
                  <thead>
                    <tr>
                      <th>20-Digit Invoice #</th>
                      <th>{t.colSeller}</th>
                      <th>{t.colCategory}</th>
                      <th>{t.historyBatchCol}</th>
                      <th>{t.historyDateCol}</th>
                      <th style={{ textAlign: 'right' }}>{t.colAmount}</th>
                      <th style={{ textAlign: 'right' }}>{t.colActions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.map((entry) => (
                      <tr key={entry.key}>
                        <td className="mono" style={{ fontWeight: 600 }}>
                          {entry.invoiceNumber}
                        </td>
                        <td>
                          <div className="fd-cell-primary">{entry.sellerName}</div>
                          <div className="fd-cell-sub mono">{entry.issueDate}</div>
                        </td>
                        <td>
                          {lang === 'zh'
                            ? CATEGORY_META[entry.category]?.zh ?? entry.category
                            : CATEGORY_META[entry.category]?.en ?? entry.category}
                        </td>
                        <td>
                          <span className="fd-status-tag cleared">{entry.batchName}</span>
                        </td>
                        <td className="mono">{entry.claimedAt}</td>
                        <td className="fd-amount-cell mono">
                          {formatCNY(entry.totalAmountCents)}
                        </td>
                        <td style={{ textAlign: 'right' }}>
                          <button
                            type="button"
                            className="fd-btn fd-btn-ghost fd-btn-sm"
                            onClick={() =>
                              setHistoryLedger((prev) => prev.filter((e) => e.key !== entry.key))
                            }
                          >
                            {t.historyRemove}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (390px 1-hand access) */}
      <nav
        className="fd-mobile-bottom-nav"
        aria-label="Mobile Navigation"
        data-testid="mobile-bottom-nav"
      >
        <button
          type="button"
          className={`fd-mobile-nav-btn ${activeTab === 'ledger' ? 'active' : ''}`}
          onClick={() => setActiveTab('ledger')}
        >
          <span className="fd-mobile-nav-icon-wrap">
            <FileText size={17} />
            {auditReport.blockerCount > 0 ? (
              <span className="fd-mobile-nav-badge danger mono">{auditReport.blockerCount}</span>
            ) : (
              <span className="fd-mobile-nav-badge mono">{records.length}</span>
            )}
          </span>
          <span>{t.mobileTabLedger}</span>
        </button>
        <button
          type="button"
          className={`fd-mobile-nav-btn ${activeTab === 'matcher' ? 'active' : ''}`}
          onClick={() => setActiveTab('matcher')}
        >
          <span className="fd-mobile-nav-icon-wrap">
            <Calculator size={17} />
          </span>
          <span>{t.mobileTabMatcher}</span>
        </button>
        <button
          type="button"
          className={`fd-mobile-nav-btn ${activeTab === 'imposition' ? 'active' : ''}`}
          onClick={() => setActiveTab('imposition')}
        >
          <span className="fd-mobile-nav-icon-wrap">
            <Layers size={17} />
            <span className="fd-mobile-nav-badge mono">{impositionPlan.sheets.length}</span>
          </span>
          <span>{t.mobileTabImposition}</span>
        </button>
        <button
          type="button"
          className={`fd-mobile-nav-btn ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          <span className="fd-mobile-nav-icon-wrap">
            <History size={17} />
            <span className="fd-mobile-nav-badge mono">{historyLedger.length}</span>
          </span>
          <span>{t.mobileTabHistory}</span>
        </button>
      </nav>

      {/* Modals */}
      {editingRecord !== null && (
        <InvoiceEditModal
          lang={lang}
          record={editingRecord === 'new' ? null : editingRecord}
          companyProfile={companyProfile}
          onSave={(saved) => {
            setRecords((prev) => {
              const exists = prev.some((r) => r.id === saved.id);
              return exists
                ? prev.map((r) => (r.id === saved.id ? saved : r))
                : [saved, ...prev.filter(r => !r.example)];
            });
            setEditingRecord(null);
            showToast(lang === 'zh' ? '已保存票据并重新执行合规审计' : 'Saved & re-audited');
          }}
          onDelete={(id) => {
            setRecords((prev) => prev.filter((r) => r.id !== id));
            setEditingRecord(null);
          }}
          onClose={() => setEditingRecord(null)}
        />
      )}

      {showProfileModal && (
        <CompanyProfileModal
          lang={lang}
          profileStore={profileStore}
          onUpdateStore={(nextStore, applyBudgetCents) => {
            setProfileStore(nextStore);
            const active = getActiveProfile(nextStore);
            if (applyBudgetCents && applyBudgetCents > 0) {
              setCapCents(applyBudgetCents);
              setCapInput(centsToYuan(applyBudgetCents));
            }
            showToast(
              lang === 'zh'
                ? `已生效抬头「${active.alias ?? active.companyName}」(${active.taxId}) 并重新核验全批票据`
                : `Active entity "${active.alias ?? active.companyName}" (${active.taxId}) — re-audited`,
            );
          }}
          onClose={() => setShowProfileModal(false)}
        />
      )}

      {showQrModal && (
        <QrImportModal
          lang={lang}
          companyProfile={companyProfile}
          onImport={handleQrImportRecords}
          onClose={() => setShowQrModal(false)}
        />
      )}

      {showBackupRestoreModal && (
        <BackupRestoreModal
          lang={lang}
          currentLedgerCount={historyLedger.length}
          currentProfileCount={profileStore.profiles.length}
          onRestore={handleRestoreBackup}
          onClose={() => setShowBackupRestoreModal(false)}
        />
      )}

      {showInstallGuideModal && (
        <InstallGuideModal
          lang={lang}
          swReady={swReady}
          onClose={() => setShowInstallGuideModal(false)}
        />
      )}

      {showShortcutsModal && (
        <ShortcutsModal lang={lang} onClose={() => setShowShortcutsModal(false)} />
      )}

      {pendingEncryptedPdfs.length > 0 && pendingEncryptedPdfs[0] && (
        <PdfPasswordModal
          lang={lang}
          fileName={pendingEncryptedPdfs[0].fileName}
          queuePosition={1}
          queueTotal={pendingEncryptedPdfs.length}
          errorMessage={pendingEncryptedPdfs[0].errorMessage}
          submitting={unlockingPdf}
          onSubmit={(pw) => void handleUnlockEncryptedPdf(pw)}
          onSkip={() => setPendingEncryptedPdfs((prev) => prev.slice(1))}
        />
      )}

      {toast && (
        <div className="fd-toast" role="status">
          <CheckCircle2 size={14} />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
