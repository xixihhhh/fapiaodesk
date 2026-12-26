import {
  ALL_CATEGORIES,
  type InvoiceCategory,
  type InvoiceRecord,
} from './types.js';
import { yuanToCents } from './money.js';
import { classifyCategory } from './parsers.js';
import { normalizeTaxId } from './dedup.js';

/**
 * Official State Taxation Administration (国家税务总局) VAT & 数电票 QR invoice type codes.
 */
export const QR_INVOICE_TYPE_MAP: Record<
  string,
  { labelZh: string; labelEn: string; isShudianpiao: boolean }
> = {
  '01': { labelZh: '增值税专用发票', labelEn: 'VAT Special Invoice', isShudianpiao: false },
  '02': { labelZh: '货物运输业增值税专用发票', labelEn: 'Freight VAT Special', isShudianpiao: false },
  '03': { labelZh: '机动车销售统一发票', labelEn: 'Motor Vehicle Invoice', isShudianpiao: false },
  '04': { labelZh: '增值税普通发票', labelEn: 'VAT General Invoice', isShudianpiao: false },
  '08': { labelZh: '增值税电子专用发票', labelEn: 'Electronic VAT Special', isShudianpiao: false },
  '10': { labelZh: '增值税电子普通发票', labelEn: 'Electronic VAT General', isShudianpiao: false },
  '11': { labelZh: '增值税普通发票（卷票）', labelEn: 'VAT Roll Invoice', isShudianpiao: false },
  '14': { labelZh: '增值税电子普通发票（通行费）', labelEn: 'Electronic Toll Invoice', isShudianpiao: false },
  '15': { labelZh: '二手车销售统一发票', labelEn: 'Used Vehicle Invoice', isShudianpiao: false },
  '31': { labelZh: '电子发票（增值税专用发票）', labelEn: 'Digital VAT Special (数电专票)', isShudianpiao: true },
  '32': { labelZh: '电子发票（普通发票）', labelEn: 'Digital General Invoice (数电普票)', isShudianpiao: true },
  '81': { labelZh: '电子发票（增值税专用发票·数电）', labelEn: 'Digital VAT Special (81)', isShudianpiao: true },
  '82': { labelZh: '电子发票（普通发票·数电）', labelEn: 'Digital General Invoice (82)', isShudianpiao: true },
  '85': { labelZh: '纸质发票（增值税专用发票·数电）', labelEn: 'Paper Digital Special (85)', isShudianpiao: true },
  '86': { labelZh: '纸质发票（普通发票·数电）', labelEn: 'Paper Digital General (86)', isShudianpiao: true },
};

export const SAMPLE_QR_STRINGS = [
  '01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店有限公司 | 明细=*餐饮服务*商务接待餐费 | 税率=6%',
  '01,31,,25123100000086420911,620.00,20251221,,9E2F | 销方=上海希尔顿酒店管理有限公司 | 明细=*住宿服务*出差客房费 | 税率=6%',
  '01,10,011002300111,88451209,150.00,20251219,09876543211234567890,3B1D | 销方=北京首都机场高速通行费有限公司 | 明细=*通行费*高速过路费 | 税率=3%',
];

export interface QrParseDefaults {
  sellerName?: string;
  sellerTaxId?: string;
  buyerName?: string;
  buyerTaxId?: string;
  itemSummary?: string;
  taxRate?: string;
  category?: InvoiceCategory;
  /**
   * For legacy VAT QR codes (types 01/04/08/10), the official QR field 4 represents amount without tax.
   * When true (default), applying a taxRate adds VAT on top for legacy QR codes, while for 数电票 (31/32/20-digit)
   * field 4 represents 价税合计 (tax-included total) and tax is backed out cleanly.
   */
  legacyAmountIsPreTax?: boolean;
}

export interface QrParsedMeta {
  version: string;
  typeCode: string;
  typeLabel: string;
  isShudianpiao: boolean;
  checkCode?: string;
  crcHex?: string;
}

export interface QrParseItemResult {
  lineNumber: number;
  raw: string;
  ok: boolean;
  error?: string;
  warnings: string[];
  record?: InvoiceRecord;
  meta?: QrParsedMeta;
}

export interface QrBatchParseResult {
  items: QrParseItemResult[];
  records: InvoiceRecord[];
  successCount: number;
  errorCount: number;
}

let qrSeq = 0;
function makeQrId(): string {
  qrSeq += 1;
  return `qr-${Date.now().toString(36)}-${qrSeq.toString(36)}`;
}

/**
 * Strictly validate an 8-digit YYYYMMDD date against the Gregorian calendar (including leap years).
 */
export function normalizeAndValidateQrDate(raw: string): string | null {
  const clean = raw.trim();
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(clean);
  if (!match) return null;

  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);

  if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }

  return `${match[1]}-${match[2]}-${match[3]}`;
}

function parseTaxRateFraction(raw: string | undefined): { label?: string; fraction: number } {
  if (!raw) return { fraction: 0 };
  const s = raw.trim();
  if (!s || /免税|不征税/.test(s)) return { label: s || undefined, fraction: 0 };
  if (s.endsWith('%')) {
    const num = Number.parseFloat(s.slice(0, -1));
    if (!Number.isFinite(num) || num < 0 || num > 100) return { fraction: 0 };
    return { label: `${num}%`, fraction: num / 100 };
  }
  const num = Number.parseFloat(s);
  if (!Number.isFinite(num) || num < 0) return { fraction: 0 };
  if (num > 0 && num < 1) {
    return { label: `${Math.round(num * 10000) / 100}%`, fraction: num };
  }
  if (num <= 100) {
    return { label: `${num}%`, fraction: num / 100 };
  }
  return { fraction: 0 };
}

function parseCategoryAlias(raw: string | undefined): InvoiceCategory | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (ALL_CATEGORIES.includes(s as InvoiceCategory)) {
    return s as InvoiceCategory;
  }
  const zhMap: Record<string, InvoiceCategory> = {
    餐饮: 'dining',
    餐饮招待: 'dining',
    交通: 'transport',
    交通出行: 'transport',
    住宿: 'lodging',
    差旅住宿: 'lodging',
    办公: 'office',
    办公采购: 'office',
    通信: 'telecom',
    通信网络: 'telecom',
    其他: 'other',
  };
  return zhMap[raw.trim()];
}

interface InlineOverrides {
  sellerName?: string;
  sellerTaxId?: string;
  buyerName?: string;
  buyerTaxId?: string;
  itemSummary?: string;
  taxRate?: string;
  category?: InvoiceCategory;
  remark?: string;
}

function splitQrAndMetadata(rawLine: string): { qrPart: string; overrides: InlineOverrides } {
  const parts = rawLine.split(/\s*[|\t]\s*/);
  const qrPart = (parts[0] ?? '').trim();
  const overrides: InlineOverrides = {};

  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i]!.trim();
    if (!seg) continue;
    const eq = seg.search(/[=:：]/);
    if (eq <= 0) continue;
    const key = seg.slice(0, eq).trim().toLowerCase();
    const val = seg.slice(eq + 1).trim();
    if (!val) continue;

    if (['seller', 'sellername', '销方', '销售方', '商户'].includes(key)) {
      overrides.sellerName = val;
    } else if (['sellertaxid', '销方税号', '销售方税号'].includes(key)) {
      overrides.sellerTaxId = normalizeTaxId(val);
    } else if (['buyer', 'buyername', '购方', '购买方', '抬头'].includes(key)) {
      overrides.buyerName = val;
    } else if (['buyertaxid', 'taxid', '购方税号', '购买方税号', '税号'].includes(key)) {
      overrides.buyerTaxId = normalizeTaxId(val);
    } else if (['item', 'itemsummary', '明细', '项目', '名称'].includes(key)) {
      overrides.itemSummary = val;
    } else if (['taxrate', 'rate', '税率'].includes(key)) {
      overrides.taxRate = val;
    } else if (['category', 'cat', '分类'].includes(key)) {
      overrides.category = parseCategoryAlias(val);
    } else if (['remark', 'note', '备注'].includes(key)) {
      overrides.remark = val;
    }
  }

  return { qrPart, overrides };
}

/**
 * Parse a single official Chinese VAT / 数电票 QR string into a verified InvoiceRecord.
 *
 * Official format:
 *   01,<typeCode>,<invoiceCode>,<invoiceNumber>,<amount>,<YYYYMMDD>,<checkCode>,<crc>
 */
export function parseQrString(
  rawInput: string,
  defaults: QrParseDefaults = {},
  lineNumber = 1,
): QrParseItemResult {
  const raw = rawInput.trim();
  if (!raw) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: 'Empty QR string',
      warnings: [],
    };
  }

  const { qrPart, overrides } = splitQrAndMetadata(raw);
  // Normalize full-width Chinese commas into standard ASCII commas
  const normalizedQr = qrPart.replace(/，/g, ',');
  const fields = normalizedQr.split(',').map((f) => f.trim());

  // Strip a single trailing empty element produced by an optional trailing comma (e.g. "01,32,...,ABCD,")
  if (fields.length > 7 && fields[fields.length - 1] === '') {
    fields.pop();
  }

  if (fields.length < 6) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid QR field count (${fields.length}): expected at least 6 comma-separated fields starting with "01,"`,
      warnings: [],
    };
  }

  const version = fields[0] ?? '';
  if (version !== '01') {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Unsupported QR version "${version}" (expected "01")`,
      warnings: [],
    };
  }

  const typeCode = fields[1] ?? '';
  if (!/^\d{2}$/.test(typeCode)) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid invoice type code "${typeCode}" (expected 2 digits such as 31, 32, 01, 04, 10)`,
      warnings: [],
    };
  }

  const invoiceCode = (fields[2] ?? '').replace(/\s+/g, '');
  const invoiceNumber = (fields[3] ?? '').replace(/\s+/g, '');
  const amountRaw = fields[4] ?? '';
  const dateRaw = fields[5] ?? '';
  const checkCode = (fields[6] ?? '').replace(/\s+/g, '');
  const crcRaw = (fields[7] ?? '').replace(/\s+/g, '');

  const warnings: string[] = [];
  const typeInfo = QR_INVOICE_TYPE_MAP[typeCode];
  const is20Digit = /^\d{20}$/.test(invoiceNumber);
  const is8Digit = /^\d{8}$/.test(invoiceNumber);

  if (!is20Digit && !is8Digit) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid invoice number "${invoiceNumber}": expected 20-digit 数电票号 or 8-digit legacy number`,
      warnings,
    };
  }

  const isShudianpiao = is20Digit || Boolean(typeInfo?.isShudianpiao);

  if (is8Digit) {
    if (!/^\d{10}$/.test(invoiceCode) && !/^\d{12}$/.test(invoiceCode)) {
      return {
        lineNumber,
        raw,
        ok: false,
        error: `Legacy 8-digit invoice requires a 10-digit or 12-digit invoice code (got "${invoiceCode || 'empty'}")`,
        warnings,
      };
    }
  } else if (invoiceCode && !/^\d{10,12}$/.test(invoiceCode)) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid invoice code "${invoiceCode}" for 20-digit e-invoice (leave empty for 数电票)`,
      warnings,
    };
  }

  // Validate amount strictly (exact up to 2 decimals, non-zero)
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(amountRaw)) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid monetary amount "${amountRaw}" (expected decimal yuan with at most 2 decimal places)`,
      warnings,
    };
  }

  let parsedAmountCents: number;
  try {
    parsedAmountCents = yuanToCents(amountRaw);
  } catch {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Unable to convert amount "${amountRaw}" to exact integer cents`,
      warnings,
    };
  }

  if (parsedAmountCents === 0) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: 'Invoice amount cannot be ¥0.00',
      warnings,
    };
  }

  if (parsedAmountCents < 0) {
    warnings.push('Negative red-ink invoice amount detected (红字冲红票)');
  }

  // Validate calendar date YYYYMMDD -> YYYY-MM-DD
  const issueDate = normalizeAndValidateQrDate(dateRaw);
  if (!issueDate) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid issue date "${dateRaw}" (expected valid YYYYMMDD calendar date)`,
      warnings,
    };
  }

  // Validate optional checkCode (校验码) & 4-hex CRC
  if (checkCode && !/^\d{6,20}$/.test(checkCode)) {
    return {
      lineNumber,
      raw,
      ok: false,
      error: `Invalid check code "${checkCode}" (expected 6-20 numeric digits or empty)`,
      warnings,
    };
  }

  let crcHex: string | undefined;
  if (crcRaw) {
    if (!/^[0-9A-Fa-f]{4}$/.test(crcRaw)) {
      return {
        lineNumber,
        raw,
        ok: false,
        error: `Invalid CRC checksum "${crcRaw}" (expected 4 hexadecimal characters)`,
        warnings,
      };
    }
    crcHex = crcRaw.toUpperCase();
  }

  // Calculate exact integer-cent pre-tax / VAT / total breakdown
  const taxRateSpec = parseTaxRateFraction(overrides.taxRate ?? defaults.taxRate);
  let amountWithoutTaxCents: number;
  let taxAmountCents: number;
  let totalAmountCents: number;

  if (taxRateSpec.fraction > 0) {
    if (isShudianpiao || defaults.legacyAmountIsPreTax === false) {
      // 数电票 QR field 4 is 价税合计 (total tax-included)
      totalAmountCents = parsedAmountCents;
      amountWithoutTaxCents = Math.round(totalAmountCents / (1 + taxRateSpec.fraction));
      taxAmountCents = totalAmountCents - amountWithoutTaxCents;
    } else {
      // Legacy VAT QR field 4 is 不含税金额 (amount without tax)
      amountWithoutTaxCents = parsedAmountCents;
      taxAmountCents = Math.round(amountWithoutTaxCents * taxRateSpec.fraction);
      totalAmountCents = amountWithoutTaxCents + taxAmountCents;
    }
  } else {
    totalAmountCents = parsedAmountCents;
    amountWithoutTaxCents = parsedAmountCents;
    taxAmountCents = 0;
  }

  const typeLabel = typeInfo?.labelZh ?? `电子发票（票种 ${typeCode}）`;
  const sellerName =
    overrides.sellerName?.trim() ||
    defaults.sellerName?.trim() ||
    `二维码扫码录入 (${isShudianpiao ? '数电票' : '传统票'} #${invoiceNumber.slice(-6)})`;
  const sellerTaxId = normalizeTaxId(overrides.sellerTaxId ?? defaults.sellerTaxId);
  const buyerName = (overrides.buyerName ?? defaults.buyerName ?? '').trim();
  const buyerTaxId = normalizeTaxId(overrides.buyerTaxId ?? defaults.buyerTaxId);
  const itemSummary =
    overrides.itemSummary?.trim() ||
    defaults.itemSummary?.trim() ||
    (isShudianpiao ? '二维码快录数电票明细' : `二维码快录发票（代码 ${invoiceCode}）`);

  const category =
    overrides.category ??
    defaults.category ??
    classifyCategory(itemSummary, sellerName, typeLabel);

  const remarkParts: string[] = [];
  if (overrides.remark) remarkParts.push(overrides.remark);
  if (checkCode) remarkParts.push(`校验码:${checkCode}`);
  if (crcHex) remarkParts.push(`CRC:${crcHex}`);

  const record: InvoiceRecord = {
    id: makeQrId(),
    fileName: `QR_${invoiceNumber}.qr`,
    format: 'qr',
    kind: 'invoice',
    invoiceNumber,
    invoiceCode: invoiceCode || undefined,
    issueDate,
    sellerName,
    sellerTaxId,
    buyerName,
    buyerTaxId,
    amountWithoutTaxCents,
    taxAmountCents,
    totalAmountCents,
    taxRate: taxRateSpec.label,
    itemSummary,
    category,
    invoiceTypeLabel: typeLabel,
    remark: remarkParts.length > 0 ? remarkParts.join(' · ') : undefined,
    selected: true,
    verified: true,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
  };

  return {
    lineNumber,
    raw,
    ok: true,
    warnings,
    record,
    meta: {
      version,
      typeCode,
      typeLabel,
      isShudianpiao,
      checkCode: checkCode || undefined,
      crcHex,
    },
  };
}

/**
 * Parse a multi-line text block of Chinese invoice QR strings (one per line).
 * Ignores blank lines and lines starting with `#` or `//`.
 */
export function parseQrBatch(
  batchText: string,
  defaults: QrParseDefaults = {},
): QrBatchParseResult {
  const lines = batchText.split(/\r?\n/);
  const items: QrParseItemResult[] = [];
  const records: InvoiceRecord[] = [];
  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }
    const parsed = parseQrString(trimmed, defaults, i + 1);
    items.push(parsed);
    if (parsed.ok && parsed.record) {
      records.push(parsed.record);
      successCount += 1;
    } else {
      errorCount += 1;
    }
  }

  return {
    items,
    records,
    successCount,
    errorCount,
  };
}
