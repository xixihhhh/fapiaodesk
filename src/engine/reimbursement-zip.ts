import { blockedTravel } from './travel-tickets.js';
import { exportCoverHtml } from './cover.js';
import { strToU8, zipSync, type Zippable } from 'fflate';
import {
  CATEGORY_META,
  DEFAULT_IMPOSITION_CONFIG,
  type ImpositionConfig,
  type InvoiceRecord,
} from './types.js';
import { centsToYuan } from './money.js';
import { pairItineraries } from './pairing.js';
import {
  exportFinanceXlsx,
  exportImposedA4Pdf,
  type ExportContext,
} from './export.js';

export interface OriginalVoucherSource {
  bytes: Uint8Array;
  /** File extension without leading dot (e.g. 'xml', 'ofd', 'pdf', 'png') */
  ext?: string;
}

export interface ReimbursementZipOptions extends ExportContext {
  impositionConfig?: ImpositionConfig;
  /** Original uploaded file bytes keyed by InvoiceRecord.id */
  originalFilesById?:
    | ReadonlyMap<string, OriginalVoucherSource>
    | Record<string, OriginalVoucherSource>;
  /** Include only selected invoices & itineraries (default: true) */
  selectedOnly?: boolean;
  /** Folder name inside the ZIP for renamed original vouchers (default: '03_原始发票凭证') */
  vouchersDir?: string;
}

export interface ReimbursementZipEntryMeta {
  zipPath: string;
  kind: 'xlsx' | 'pdf' | 'voucher' | 'cover';
  recordId?: string;
  bytes: number;
  synthesized?: boolean;
}

export interface ReimbursementZipResult {
  zipBytes: Uint8Array;
  entries: ReimbursementZipEntryMeta[];
  voucherCount: number;
  pdfPageCount: number;
  totalClaimCents: number;
}

export const ZIP_COVER_FILENAME = '00_报销粘贴单.html';
export const ZIP_XLSX_FILENAME = '01_报销明细汇总.xlsx';
export const ZIP_PDF_FILENAME = '02_A4省纸排版打印.pdf';
export const ZIP_VOUCHERS_DIR = '03_原始发票凭证';

const ALREADY_COMPRESSED_EXTS = new Set(['pdf', 'ofd', 'png', 'jpg', 'jpeg', 'webp', 'zip']);

/**
 * Produce a clean, human-readable seller short name safe for macOS / Windows / Linux filenames.
 */
export function shortenSellerName(rawName: string | undefined, maxChars = 12): string {
  const cleaned = (rawName ?? '')
    .trim()
    .replace(/[（(][^）)]{1,10}[）)]/g, '')
    .replace(
      /(?:餐饮管理有限公司|酒店管理有限公司|出行科技有限公司|出行服务有限公司|世纪信息技术有限公司|通信集团北京有限公司|通信集团有限公司|信息技术有限公司|管理有限公司|科技有限公司|服务有限公司|股份有限公司|有限责任公司|集团有限公司|有限公司)/gu,
      '',
    )
    .replace(/(?:集团|分公司)$/u, '')
    .replace(/[\x00-\x1f/\\:*?"<>|]+/g, '_')
    .replace(/\s+/g, '')
    .replace(/^_+|_+$/g, '');

  const fallback = (rawName ?? '')
    .trim()
    .replace(/[\x00-\x1f/\\:*?"<>|]+/g, '_')
    .replace(/\s+/g, '')
    .replace(/^_+|_+$/g, '');

  const base = cleaned || fallback || '未命名销方';
  const chars = Array.from(base);
  return chars.length > maxChars ? chars.slice(0, maxChars).join('') : base;
}

/** Resolve safe lowercase file extension (without leading dot) for a voucher record. */
export function resolveVoucherExt(
  record: Pick<InvoiceRecord, 'fileName' | 'format'>,
  explicitExt?: string,
): string {
  const fromExplicit = (explicitExt ?? '')
    .replace(/^\./, '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();
  if (fromExplicit) return fromExplicit;

  const dotIdx = record.fileName.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < record.fileName.length - 1) {
    const fromName = record.fileName
      .slice(dotIdx + 1)
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase();
    if (fromName) return fromName;
  }

  if (record.format === 'xml' || record.format === 'ofd' || record.format === 'pdf') {
    return record.format;
  }
  return 'pdf';
}

/**
 * Format a standardized Finance Reimbursement voucher filename:
 *   YYYY-MM-DD_<类别>_¥<金额>_<销方简称>.<ext>
 * Automatically sanitizes illegal filesystem chars & deduplicates collisions (_2, _3, ...).
 */
export function formatVoucherFilename(
  record: Pick<InvoiceRecord, 'issueDate' | 'category' | 'kind' | 'totalAmountCents' | 'sellerName' | 'fileName' | 'format'>,
  ext: string,
  usedLower?: Set<string>,
): string {
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(record.issueDate)
    ? record.issueDate.slice(0, 10)
    : '0000-00-00';
  const categoryPart =
    record.kind === 'itinerary'
      ? '行程单'
      : (CATEGORY_META[record.category]?.shortZh ?? '其他');
  const amountPart = centsToYuan(record.totalAmountCents);
  const sellerPart = shortenSellerName(record.sellerName);
  const safeExt = ext.replace(/^\./, '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'pdf';

  const stem = `${datePart}_${categoryPart}_¥${amountPart}_${sellerPart}`;
  let candidate = `${stem}.${safeExt}`;

  if (usedLower) {
    let suffix = 2;
    while (usedLower.has(candidate.toLowerCase())) {
      candidate = `${stem}_${suffix}.${safeExt}`;
      suffix += 1;
    }
    usedLower.add(candidate.toLowerCase());
  }

  return candidate;
}

function lookupOriginalSource(
  map: ReimbursementZipOptions['originalFilesById'],
  id: string,
): OriginalVoucherSource | undefined {
  if (!map) return undefined;
  if (map instanceof Map) return map.get(id);
  return (map as Record<string, OriginalVoucherSource>)[id];
}

/**
 * 1-Click Pure-Local Finance Reimbursement Bundle (.zip) Builder.
 *
 * Archive structure ready to hand directly to HR / Finance:
 *   01_报销明细汇总.xlsx
 *   02_A4省纸排版打印.pdf
 *   03_原始发票凭证/
 *     YYYY-MM-DD_<类别>_¥<金额>_<销方简称>.<ext>
 */
export function buildReimbursementZip(
  options: ReimbursementZipOptions,
): ReimbursementZipResult {
  const selectedOnly = options.selectedOnly ?? true;
  const vouchersDir = (options.vouchersDir ?? ZIP_VOUCHERS_DIR).replace(/^\/+|\/+$/g, '');
  const pairing = options.pairing ?? pairItineraries(options.records);
  const impConfig: ImpositionConfig = {
    ...DEFAULT_IMPOSITION_CONFIG,
    ...(options.impositionConfig ?? {}),
    batchTitle: options.batchTitle ?? options.impositionConfig?.batchTitle ?? DEFAULT_IMPOSITION_CONFIG.batchTitle,
  };

  const exportCtx: ExportContext = {
    records: options.records,
    companyProfile: options.companyProfile,
    auditReport: options.auditReport,
    pairing,
    batchTitle: impConfig.batchTitle,
    generatedDate: options.generatedDate,
  };

  // 1. 01_报销明细汇总.xlsx
  const xlsxBytes = exportFinanceXlsx(exportCtx);

  // 2. 02_A4省纸排版打印.pdf
  const { pdfBytes, pageCount: pdfPageCount } = exportImposedA4Pdf(exportCtx, impConfig);

  const zipFiles: Zippable = {
    [ZIP_XLSX_FILENAME]: [xlsxBytes, { level: 0 }], // .xlsx is already ZIP-compressed
    [ZIP_PDF_FILENAME]: [pdfBytes, { level: 0 }], // PDF streams are already FlateDecode-compressed
  };

  const entries: ReimbursementZipEntryMeta[] = [
    { zipPath: ZIP_XLSX_FILENAME, kind: 'xlsx', bytes: xlsxBytes.length },
    { zipPath: ZIP_PDF_FILENAME, kind: 'pdf', bytes: pdfBytes.length },
  ];

  if (impConfig.includeCoverSheet) {
    const cover = strToU8(exportCoverHtml(exportCtx, impConfig.bindingMarginMm));
    zipFiles[ZIP_COVER_FILENAME] = [cover, { level: 6 }];
    entries.unshift({ zipPath: ZIP_COVER_FILENAME, kind: 'cover', bytes: cover.length });
  }

  // 3. 03_原始发票凭证/YYYY-MM-DD_<类别>_¥<金额>_<销方简称>.<ext>
  const targetRecords = selectedOnly
    ? options.records.filter((r) => r.selected && !blockedTravel(r))
    : [...options.records];

  // Order deterministically by date, then invoices before itineraries, then filename
  const sortedVouchers = [...targetRecords].sort((a, b) => {
    const d = a.issueDate.localeCompare(b.issueDate);
    if (d !== 0) return d;
    if (a.kind !== b.kind) return a.kind === 'invoice' ? -1 : 1;
    return a.fileName.localeCompare(b.fileName);
  });

  const usedLower = new Set<string>();
  let voucherCount = 0;

  for (const rec of sortedVouchers) {
    const orig = lookupOriginalSource(options.originalFilesById, rec.id);
    let fileBytes: Uint8Array;
    let ext: string;
    let synthesized = false;

    if (orig && orig.bytes.length > 0) {
      fileBytes = orig.bytes;
      ext = resolveVoucherExt(rec, orig.ext);
    } else {
      // Fallback: generate a clean standalone archival PDF voucher for manual/QR-only entries
      const singlePdf = exportImposedA4Pdf(
        {
          ...exportCtx,
          records: [{ ...rec, selected: true }],
        },
        {
          ...impConfig,
          includeCoverSheet: false,
          layout: '2up',
        },
      );
      fileBytes = singlePdf.pdfBytes;
      ext = 'pdf';
      synthesized = true;
    }

    const baseName = formatVoucherFilename(rec, ext, usedLower);
    const zipPath = `${vouchersDir}/${baseName}`;
    const level = ALREADY_COMPRESSED_EXTS.has(ext) ? 0 : 6;
    zipFiles[zipPath] = [fileBytes, { level }];

    entries.push({
      zipPath,
      kind: 'voucher',
      recordId: rec.id,
      bytes: fileBytes.length,
      synthesized,
    });
    voucherCount += 1;
  }

  const zipBytes = zipSync(zipFiles, { level: 6 });

  const totalClaimCents = targetRecords
    .filter((r) => r.kind === 'invoice')
    .reduce((sum, r) => sum + r.totalAmountCents, 0);

  return {
    zipBytes,
    entries,
    voucherCount,
    pdfPageCount,
    totalClaimCents,
  };
}
