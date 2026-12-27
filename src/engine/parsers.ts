import { unzipSync, unzlibSync, inflateSync } from 'fflate';
import {
  type InvoiceCategory,
  type InvoiceLineItem,
  type InvoiceRecord,
  type ItineraryDetails,
  type ItineraryRouteItem,
  type SourceFormat,
} from './types.js';
import { parseTravelTicket } from './travel-tickets.js';
import { parseMoneyLoose, sumCents, yuanToCents } from './money.js';
import { PdfPasswordError, isPdfPasswordError } from './pdf-errors.js';

export interface ParseResult {
  record: InvoiceRecord;
  warnings: string[];
  detectedFormat: SourceFormat;
}

let idCounter = 0;
function makeDocId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

/**
 * Decode XML entity escapes & strip CDATA wrappers.
 */
export function decodeXmlEntities(raw: string): string {
  const withoutCdata = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return withoutCdata
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&amp;/g, '&')
    .trim();
}

/**
 * Decode bytes to UTF-8 text (or GB18030/GBK if declared in XML header).
 */
export function decodeTextSmart(bytes: Uint8Array): string {
  // Check UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  // Check UTF-16LE / UTF-16BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }

  const headAscii = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(256, bytes.length)));
  if (/encoding=["'](?:gbk|gb2312|gb18030)["']/i.test(headAscii)) {
    try {
      return new TextDecoder('gb18030').decode(bytes);
    } catch {
      // Fall back to utf-8 if runtime lacks gb18030
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Namespace-tolerant single tag text extractor for XML.
 */
function extractTag(xml: string, tagNames: string[]): string | undefined {
  for (const name of tagNames) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(
      `<(?:[A-Za-z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${escaped}>`,
      'i',
    );
    const m = regex.exec(xml);
    if (m && m[1] !== undefined) {
      const value = decodeXmlEntities(m[1]);
      if (value !== '') return value;
    }
  }
  return undefined;
}

/**
 * Extract all matching blocks for repeating XML tags (e.g. IssuItemInformation).
 */
function extractBlocks(xml: string, tagNames: string[]): string[] {
  const results: string[] = [];
  for (const name of tagNames) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(
      `<(?:[A-Za-z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${escaped}>`,
      'gi',
    );
    let m: RegExpExecArray | null;
    while ((m = regex.exec(xml)) !== null) {
      if (m[1] !== undefined) results.push(m[1]);
    }
    if (results.length > 0) return results;
  }
  return results;
}

/**
 * Normalize various Chinese date strings ("2025年12月08日", "20251208", "2025/12/08 14:22:09") to YYYY-MM-DD.
 */
export function normalizeDate(raw: string | undefined): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const s = raw.trim();
  const iso = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(s);
  if (iso) {
    const y = iso[1]!;
    const mo = iso[2]!.padStart(2, '0');
    const d = iso[3]!.padStart(2, '0');
    return `${y}-${mo}-${d}`;
  }
  const compact = /^(\d{4})(\d{2})(\d{2})/.exec(s);
  if (compact) {
    return `${compact[1]}-${compact[2]}-${compact[3]}`;
  }
  return s.slice(0, 10);
}

/**
 * Classify expense category deterministically from tax classification label, item description, and seller name.
 */
export function classifyCategory(
  itemSummary: string,
  sellerName: string,
  invoiceTypeLabel = '',
): InvoiceCategory {
  const combined = `${itemSummary} ${sellerName} ${invoiceTypeLabel}`.toLowerCase();

  // Transport (交通)
  if (
    /运输服务|旅客运输|客运服务|铁路|高铁|动车|航空|机票|滴滴|高德|曹操|首汽|神州专车|网约车|出租车|打车|地铁|公交|通行费|高速|停车|加油|成品油|中石化|中石油|出行|didi|12306|airline|airways/.test(
      combined,
    )
  ) {
    return 'transport';
  }

  // Lodging (住宿)
  if (
    /住宿服务|酒店|宾馆|旅馆|民宿|客栈|亚朵|全季|汉庭|如家|希尔顿|万豪|洲际|华住|维也纳|桔子|hotel|inn|resort/.test(
      combined,
    )
  ) {
    return 'lodging';
  }

  // Telecom (通信) — check before dining so "5G套餐费" never matches "餐费"!
  if (
    /电信服务|通信服务|移动通信|宽带|话费|流量|中国移动|中国联通|中国电信|广电|阿里云|腾讯云|云服务|短信|telecom/.test(
      combined,
    )
  ) {
    return 'telecom';
  }

  // Dining (餐饮)
  if (
    /餐饮服务|饮食服务|(?<!套)餐费|餐饮|咖啡|奶茶|星巴克|瑞幸|海底捞|麦当劳|肯德基|美团|饿了么|饭店|酒家|烧烤|火锅|食堂|烘焙|茶饮|美食|restaurant|coffee|cafe/.test(
      combined,
    )
  ) {
    return 'dining';
  }

  // Office (办公)
  if (
    /办公用品|文具|打印|复印|耗材|纸制品|电脑|键盘|鼠标|显示器|数码|电子产品|京东|得力|晨光|图书|软件|技术服务|信息技术|快递|物流|顺丰|邮寄|office|stationery/.test(
      combined,
    )
  ) {
    return 'office';
  }

  return 'other';
}

/**
 * Parse official Chinese digital invoice XML (数电票 XML).
 * Supports STA EInvoice standard (Header/EInvoiceData/BasicInformation/SellerInformation/BuyerInformation/IssuItemInformation/TaxSupervisionInfo)
 * as well as common ERP/legacy XML tags.
 */
export function parseInvoiceXml(xmlInput: string | Uint8Array, fileName = 'invoice.xml'): ParseResult {
  const xml = typeof xmlInput === 'string' ? xmlInput : decodeTextSmart(xmlInput);
  const warnings: string[] = [];

  const travel = parseTravelTicket(xml, 'xml', decodeXmlEntities);
  if (travel) {
    return {
      record: { ...travel, id: makeDocId('xml'), fileName, format: 'xml' },
      warnings: travel.parseWarnings ?? [], detectedFormat: 'xml',
    };
  }
  const headerBlock = extractTag(xml, ['Header', 'EInvoiceHeader']) ?? xml;
  const taxSupBlock = extractTag(xml, ['TaxSupervisionInfo', 'TaxSupervision']) ?? xml;
  const basicBlock = extractTag(xml, ['BasicInformation', 'BasicInfo']) ?? xml;
  const sellerBlock = extractTag(xml, ['SellerInformation', 'SellerInfo', 'Xsf']) ?? xml;
  const buyerBlock = extractTag(xml, ['BuyerInformation', 'BuyerInfo', 'Gmf']) ?? xml;

  // Invoice number (20-digit 数电票号 preferred)
  const invoiceNumber =
    extractTag(taxSupBlock, ['InvoiceNumber', 'InvoiceNum', 'Fphm']) ??
    extractTag(headerBlock, ['InvoiceNumber', 'InvoiceNum', 'Fphm']) ??
    extractTag(basicBlock, ['InvoiceNumber', 'InvoiceNum', 'Fphm']) ??
    extractTag(xml, ['InvoiceNumber', 'InvoiceNum', 'Fphm']) ??
    '';

  const invoiceCode =
    extractTag(taxSupBlock, ['InvoiceCode', 'Fpdm']) ??
    extractTag(headerBlock, ['InvoiceCode', 'Fpdm']) ??
    extractTag(basicBlock, ['InvoiceCode', 'Fpdm']);

  const rawIssueTime =
    extractTag(taxSupBlock, ['IssueTime', 'IssueDate', 'Kprq']) ??
    extractTag(basicBlock, ['IssueTime', 'RequestTime', 'IssueDate', 'Kprq']) ??
    extractTag(headerBlock, ['IssueTime', 'IssueDate', 'Kprq']) ??
    extractTag(xml, ['IssueTime', 'IssueDate', 'Kprq']);

  const issueDate = normalizeDate(rawIssueTime);

  const sellerName =
    extractTag(sellerBlock, ['SellerName', 'Name', 'XsfMc', 'Mc']) ??
    extractTag(xml, ['SellerName', 'XsfMc']) ??
    '未知销售方';

  const sellerTaxId = (
    extractTag(sellerBlock, ['SellerIdNum', 'TaxId', 'IdNum', 'XsfNsrsbh', 'Nsrsbh']) ??
    extractTag(xml, ['SellerIdNum', 'XsfNsrsbh']) ??
    ''
  ).toUpperCase();

  const buyerName =
    extractTag(buyerBlock, ['BuyerName', 'Name', 'GmfMc', 'Mc']) ??
    extractTag(xml, ['BuyerName', 'GmfMc']) ??
    '';

  const buyerTaxId = (
    extractTag(buyerBlock, ['BuyerIdNum', 'TaxId', 'IdNum', 'GmfNsrsbh', 'Nsrsbh']) ??
    extractTag(xml, ['BuyerIdNum', 'GmfNsrsbh']) ??
    ''
  ).toUpperCase();

  // Parse line items
  const itemBlocks = extractBlocks(xml, ['IssuItemInformation', 'ItemInformation', 'FpxxMx', 'Item']);
  const lineItems: InvoiceLineItem[] = [];
  for (const blk of itemBlocks) {
    const itemName =
      extractTag(blk, ['ItemName', 'GoodsName', 'Spmc', 'Xmmc']) ??
      extractTag(blk, ['TaxClassificationName', 'Spbm']) ??
      '';
    const taxClass = extractTag(blk, ['TaxClassificationName']);
    const fullName =
      taxClass && itemName && !itemName.includes('*')
        ? `*${taxClass}*${itemName}`
        : itemName || (taxClass ? `*${taxClass}*` : '');
    const amtStr = extractTag(blk, ['Amount', 'Am', 'Je', 'AmountWithoutTax']);
    const taxStr = extractTag(blk, ['TaxAm', 'TaxAmount', 'Se']);
    const rateStr = extractTag(blk, ['TaxRate', 'Slv']);
    const qtyStr = extractTag(blk, ['Quantity', 'Num', 'Sl']);
    const unitPriceStr = extractTag(blk, ['UnPrice', 'UnitPrice', 'Dj']);
    const spec = extractTag(blk, ['SpecMod', 'Spec', 'Ggxh']);
    const unit = extractTag(blk, ['MeaUnits', 'Unit', 'Dw']);

    if (fullName || amtStr) {
      lineItems.push({
        name: fullName || '商品/服务明细',
        spec,
        unit,
        quantity: qtyStr ? Number.parseFloat(qtyStr) : undefined,
        unitPriceCents: unitPriceStr ? (parseMoneyLoose(unitPriceStr) ?? undefined) : undefined,
        amountWithoutTaxCents: amtStr ? (parseMoneyLoose(amtStr) ?? 0) : 0,
        taxRate: formatTaxRate(rateStr),
        taxAmountCents: taxStr ? (parseMoneyLoose(taxStr) ?? 0) : 0,
      });
    }
  }

  // Totals (exact integer cents)
  const rawTotalWithoutTax =
    extractTag(basicBlock, ['TotalAmWithoutTax', 'TotalAmountWithoutTax', 'Hjje']) ??
    extractTag(xml, ['TotalAmWithoutTax', 'TotalAmountWithoutTax', 'Hjje']);
  const rawTotalTax =
    extractTag(basicBlock, ['TotalTaxAm', 'TotalTaxAmount', 'Hjse']) ??
    extractTag(xml, ['TotalTaxAm', 'TotalTaxAmount', 'Hjse']);
  const rawTotalIncluded =
    extractTag(basicBlock, ['TotalTax-includedAmount', 'TotalTaxIncludedAmount', 'Jshj', 'TotalAmount']) ??
    extractTag(xml, ['TotalTax-includedAmount', 'TotalTaxIncludedAmount', 'Jshj']);

  let amountWithoutTaxCents = parseMoneyLoose(rawTotalWithoutTax) ?? 0;
  let taxAmountCents = parseMoneyLoose(rawTotalTax) ?? 0;
  let totalAmountCents = parseMoneyLoose(rawTotalIncluded) ?? 0;

  if (amountWithoutTaxCents === 0 && lineItems.length > 0) {
    amountWithoutTaxCents = sumCents(lineItems.map((it) => it.amountWithoutTaxCents));
  }
  if (taxAmountCents === 0 && lineItems.length > 0) {
    taxAmountCents = sumCents(lineItems.map((it) => it.taxAmountCents));
  }
  if (totalAmountCents === 0 && (amountWithoutTaxCents !== 0 || taxAmountCents !== 0)) {
    totalAmountCents = amountWithoutTaxCents + taxAmountCents;
  } else if (totalAmountCents !== 0 && amountWithoutTaxCents === 0 && taxAmountCents === 0) {
    amountWithoutTaxCents = totalAmountCents;
  }

  const invoiceTypeLabel =
    extractTag(headerBlock, ['InherentLabel', 'EInvoiceTypeName', 'InvoiceType', 'FplxMc']) ??
    extractTag(basicBlock, ['GeneralOrSpecialVATLabelName', 'InvoiceTypeName', 'LabelName']) ??
    extractTag(xml, ['GeneralOrSpecialVATLabelName', 'EInvoiceTypeName']) ??
    '电子发票（普通发票）';

  const remark = extractTag(basicBlock, ['Remark', 'Bz']) ?? extractTag(xml, ['Remark', 'Bz']);
  const itemSummary =
    lineItems.length > 0
      ? lineItems.map((l) => l.name).join('；')
      : extractTag(xml, ['ItemName', 'GoodsName', 'Xmmc']) ?? '电子发票明细';

  const taxRate =
    lineItems.find((l) => l.taxRate)?.taxRate ??
    formatTaxRate(extractTag(xml, ['TaxRate', 'Slv']));

  if (!invoiceNumber) {
    warnings.push('未能从 XML 提取发票号码');
  }
  if (totalAmountCents === 0) {
    warnings.push('未能从 XML 提取非零价税合计金额');
  }

  const category = classifyCategory(itemSummary, sellerName, invoiceTypeLabel);

  const record: InvoiceRecord = {
    id: makeDocId('xml'),
    fileName,
    format: 'xml',
    kind: 'invoice',
    invoiceNumber: invoiceNumber.replace(/\s+/g, ''),
    invoiceCode: invoiceCode?.replace(/\s+/g, '') || undefined,
    issueDate,
    issueTime: rawIssueTime,
    sellerName,
    sellerTaxId,
    buyerName,
    buyerTaxId,
    amountWithoutTaxCents,
    taxAmountCents,
    totalAmountCents,
    taxRate,
    itemSummary,
    lineItems: lineItems.length > 0 ? lineItems : undefined,
    category,
    invoiceTypeLabel,
    remark,
    selected: true,
    verified: false,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
  };

  return { record, warnings, detectedFormat: 'xml' };
}

function formatTaxRate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  if (s.includes('%') || /免税|不征税/.test(s)) return s;
  const n = Number.parseFloat(s);
  if (!Number.isFinite(n)) return s;
  if (n > 0 && n < 1) {
    return `${Math.round(n * 10000) / 100}%`;
  }
  return `${n}%`;
}

/**
 * Parse OFD (GB/T 33190-2016) e-invoice archive via pure-JS ZIP extraction (`fflate`).
 * Reads:
 * 1) Embedded original invoice XML attachment (e.g. Doc_0/Attachs/original_invoice.xml)
 * 2) OFD.xml & Doc_0/Document.xml <ofd:CustomData Name="..."> metadata
 * 3) Page Content.xml <ofd:TextCode> text fallback
 */
export function parseInvoiceOfd(bytes: Uint8Array, fileName = 'invoice.ofd'): ParseResult {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch (err) {
    throw new Error(`Invalid OFD ZIP archive (${fileName}): ${(err as Error).message}`);
  }

  const warnings: string[] = [];
  const fileNames = Object.keys(entries);

  // 1) Look for embedded e-invoice XML inside Attachs/ or Attachments
  const embeddedInvoiceXmlKey = fileNames.find(
    (k) =>
      /\.xml$/i.test(k) &&
      (/attach|invoice|einvoice|original_invoice|fapiao/i.test(k) ||
        (k.toLowerCase().includes('attach') && !k.toLowerCase().endsWith('attachments.xml'))),
  );

  let embeddedRecord: InvoiceRecord | null = null;
  if (embeddedInvoiceXmlKey && entries[embeddedInvoiceXmlKey]) {
    const embeddedText = decodeTextSmart(entries[embeddedInvoiceXmlKey]!);
    if (/<(?:[A-Za-z0-9_-]+:)?(?:EInvoice|InvoiceNumber|TotalTax-includedAmount|SellerInformation)/i.test(embeddedText)) {
      const parsed = parseInvoiceXml(embeddedText, fileName);
      embeddedRecord = {
        ...parsed.record,
        id: makeDocId('ofd'),
        format: 'ofd',
        fileName,
      };
    }
  }

  // 2) Extract CustomData key-value pairs from OFD.xml and Document.xml
  const customData: Record<string, string> = {};
  for (const key of fileNames) {
    if (/(?:^|\/)(?:OFD|Document)\.xml$/i.test(key) && entries[key]) {
      const xml = decodeTextSmart(entries[key]!);
      const customRegex =
        /<(?:[A-Za-z0-9_-]+:)?CustomData\b[^>]*\bName=["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?CustomData>/gi;
      let m: RegExpExecArray | null;
      while ((m = customRegex.exec(xml)) !== null) {
        const name = decodeXmlEntities(m[1] ?? '');
        const value = decodeXmlEntities(m[2] ?? '');
        if (name && value) customData[name] = value;
      }
    }
  }

  // 3) Extract TextCode runs from Page Content.xml files
  const pageTexts: string[] = [];
  const pageKeys = fileNames
    .filter((k) => /Pages\/Page_\d+\/Content\.xml$/i.test(k))
    .sort();
  for (const key of pageKeys) {
    const contentXml = decodeTextSmart(entries[key]!);
    const tcRegex = /<(?:[A-Za-z0-9_-]+:)?TextCode\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?TextCode>/gi;
    let m: RegExpExecArray | null;
    while ((m = tcRegex.exec(contentXml)) !== null) {
      const text = decodeXmlEntities(m[1] ?? '');
      if (text) pageTexts.push(text);
    }
  }
  const combinedPageText = pageTexts.join('\n');

  const getCustom = (keys: string[]): string | undefined => {
    for (const k of keys) {
      if (customData[k]) return customData[k];
      // Case-insensitive lookup
      const foundKey = Object.keys(customData).find((ck) => ck.toLowerCase() === k.toLowerCase());
      if (foundKey && customData[foundKey]) return customData[foundKey];
    }
    return undefined;
  };

  // Merge embedded XML record (highest fidelity) with CustomDatas & TextCode fallbacks
  if (embeddedRecord && embeddedRecord.invoiceNumber && embeddedRecord.totalAmountCents !== 0) {
    // Supplement missing fields from CustomData if needed
    if (!embeddedRecord.buyerTaxId) {
      embeddedRecord.buyerTaxId = (
        getCustom(['购买方纳税人识别号', 'BuyerTaxID', 'BuyerIdNum', 'GmfNsrsbh']) ?? ''
      ).toUpperCase();
    }
    if (!embeddedRecord.sellerTaxId) {
      embeddedRecord.sellerTaxId = (
        getCustom(['销售方纳税人识别号', 'SellerTaxID', 'SellerIdNum', 'XsfNsrsbh']) ?? ''
      ).toUpperCase();
    }
    return { record: embeddedRecord, warnings, detectedFormat: 'ofd' };
  }

  const invoiceNumber =
    getCustom(['发票号码', 'InvoiceNo', 'InvoiceNumber', 'Fphm']) ??
    extractInvoiceNumberFromText(combinedPageText) ??
    '';

  const invoiceCode = getCustom(['发票代码', 'InvoiceCode', 'Fpdm']);

  const rawDate =
    getCustom(['开票日期', 'IssueDate', 'IssueTime', 'Kprq']) ??
    extractDateFromText(combinedPageText);
  const issueDate = normalizeDate(rawDate);

  const sellerName =
    getCustom(['销售方名称', 'SellerName', 'XsfMc']) ??
    extractLabeledField(combinedPageText, ['销售方名称', '销方名称', '名\\s*称']) ??
    '未知销售方';

  const sellerTaxId = (
    getCustom(['销售方纳税人识别号', '销售方税号', 'SellerTaxID', 'SellerIdNum']) ??
    extractTaxIdsFromText(combinedPageText)[1] ??
    ''
  ).toUpperCase();

  const buyerName =
    getCustom(['购买方名称', 'BuyerName', 'GmfMc']) ??
    extractLabeledField(combinedPageText, ['购买方名称', '购方名称']) ??
    '';

  const buyerTaxId = (
    getCustom(['购买方纳税人识别号', '购买方税号', 'BuyerTaxID', 'BuyerIdNum']) ??
    extractTaxIdsFromText(combinedPageText)[0] ??
    ''
  ).toUpperCase();

  const amountWithoutTaxCents =
    parseMoneyLoose(getCustom(['合计金额', '不含税金额', 'TotalAmWithoutTax', 'Amount'])) ?? 0;
  const taxAmountCents =
    parseMoneyLoose(getCustom(['合计税额', '税额', 'TotalTaxAm', 'TaxAmount'])) ?? 0;
  let totalAmountCents =
    parseMoneyLoose(
      getCustom(['价税合计', '价税合计（小写）', 'TotalTax-includedAmount', 'TotalAmount']),
    ) ?? 0;

  if (totalAmountCents === 0 && (amountWithoutTaxCents !== 0 || taxAmountCents !== 0)) {
    totalAmountCents = amountWithoutTaxCents + taxAmountCents;
  }
  if (totalAmountCents === 0) {
    const textTotal = extractLargestMoneyFromText(combinedPageText);
    if (textTotal !== null) totalAmountCents = textTotal;
  }

  const finalWithoutTax =
    amountWithoutTaxCents !== 0 ? amountWithoutTaxCents : totalAmountCents - taxAmountCents;

  const itemSummary =
    getCustom(['项目名称', '货物或应税劳务名称', 'ItemName', 'GoodsName']) ??
    extractStarItemFromText(combinedPageText) ??
    'OFD 电子发票明细';

  const invoiceTypeLabel =
    getCustom(['发票类型', 'InvoiceType', '票种']) ?? '电子发票（OFD）';

  if (!invoiceNumber) warnings.push('OFD 中未找到发票号码');
  if (totalAmountCents === 0) warnings.push('OFD 中未找到非零金额');

  const record: InvoiceRecord = {
    id: makeDocId('ofd'),
    fileName,
    format: 'ofd',
    kind: 'invoice',
    invoiceNumber: invoiceNumber.replace(/\s+/g, ''),
    invoiceCode: invoiceCode?.replace(/\s+/g, '') || undefined,
    issueDate,
    issueTime: rawDate,
    sellerName,
    sellerTaxId,
    buyerName,
    buyerTaxId,
    amountWithoutTaxCents: finalWithoutTax,
    taxAmountCents,
    totalAmountCents,
    taxRate: formatTaxRate(getCustom(['税率', 'TaxRate'])),
    itemSummary,
    category: classifyCategory(itemSummary, sellerName, invoiceTypeLabel),
    invoiceTypeLabel,
    remark: getCustom(['备注', 'Remark']),
    selected: true,
    verified: false,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
  };

  return { record, warnings, detectedFormat: 'ofd' };
}

/**
 * Pure-TS PDF text extractor:
 * - Extracts uncompressed & /FlateDecode streams (using fflate unzlibSync / inflateSync)
 * - Parses ToUnicode CMap mappings (beginbfchar / beginbfrange) for CJK PDFs
 * - Decodes UTF-16BE BOM hex strings (<FEFF...>), standard hex strings, and literal strings (...)
 */
export function extractTextFromPdfBytes(bytes: Uint8Array): string {
  const latin1 = new TextDecoder('latin1').decode(bytes);
  const streams: string[] = [];
  const cmapTable = new Map<string, string>();

  // Locate every "stream ... endstream" block along with its preceding dictionary
  const streamRegex = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(latin1)) !== null) {
    const dict = match[1] ?? '';
    const dataStart = match.index + match[0].length;
    const endIdx = latin1.indexOf('endstream', dataStart);
    if (endIdx < 0) break;

    let rawEnd = endIdx;
    if (rawEnd > dataStart && bytes[rawEnd - 1] === 0x0a) rawEnd -= 1;
    if (rawEnd > dataStart && bytes[rawEnd - 1] === 0x0d) rawEnd -= 1;

    const rawSlice = bytes.subarray(dataStart, rawEnd);
    let decodedBytes: Uint8Array = rawSlice;

    if (/\/FlateDecode\b/.test(dict)) {
      try {
        decodedBytes = unzlibSync(rawSlice);
      } catch {
        try {
          decodedBytes = inflateSync(rawSlice);
        } catch {
          // Skip non-standard or corrupted compressed stream
          continue;
        }
      }
    }

    const streamStr = new TextDecoder('latin1').decode(decodedBytes);

    // Check if this stream is a ToUnicode CMap
    if (streamStr.includes('begincmap') || streamStr.includes('beginbfchar') || streamStr.includes('beginbfrange')) {
      parseCMapInto(streamStr, cmapTable);
    } else if (
      streamStr.includes('BT') ||
      streamStr.includes('Tj') ||
      streamStr.includes('TJ') ||
      streamStr.includes('FAPIAODESK_META')
    ) {
      streams.push(streamStr);
    }
  }

  // Also capture any UTF-8 metadata comment / PDF Info strings if embedded
  const extractedLines: string[] = [];

  for (const s of streams) {
    // Extract TJ arrays: [ (text) -20 <FEFF...> ] TJ
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let m: RegExpExecArray | null;
    while ((m = tjArrayRegex.exec(s)) !== null) {
      const inner = m[1] ?? '';
      const piece = decodePdfTextTokens(inner, cmapTable);
      if (piece.trim()) extractedLines.push(piece);
    }

    // Extract single Tj / ' / " strings outside arrays: (text) Tj or <hex> Tj
    const singleRegex = /(\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>)\s*(?:Tj|'|")/g;
    while ((m = singleRegex.exec(s)) !== null) {
      const token = m[1] ?? '';
      const piece = decodeSinglePdfToken(token, cmapTable);
      if (piece.trim()) extractedLines.push(piece);
    }
  }

  // Fallback: if PDF has raw UTF-8 text embedded (e.g. simple text/comment PDF)
  if (extractedLines.length === 0) {
    const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const printable = utf8
      .split(/[\r\n]+/)
      .filter((line) => /[\u4e00-\u9fa5]|¥|\d{20}|滴滴|高德|发票/.test(line));
    extractedLines.push(...printable);
  }

  return extractedLines.join('\n');
}

function parseCMapInto(cmapText: string, table: Map<string, string>): void {
  // beginbfchar ... endbfchar
  const bfCharBlocks = cmapText.match(/beginbfchar[\s\S]*?endbfchar/g) ?? [];
  for (const block of bfCharBlocks) {
    const pairRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let m: RegExpExecArray | null;
    while ((m = pairRegex.exec(block)) !== null) {
      const src = (m[1] ?? '').toUpperCase();
      const dst = decodeUtf16BeHex(m[2] ?? '');
      if (src && dst) table.set(src, dst);
    }
  }

  // beginbfrange ... endbfrange
  const bfRangeBlocks = cmapText.match(/beginbfrange[\s\S]*?endbfrange/g) ?? [];
  for (const block of bfRangeBlocks) {
    const rangeRegex = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let m: RegExpExecArray | null;
    while ((m = rangeRegex.exec(block)) !== null) {
      const start = Number.parseInt(m[1] ?? '0', 16);
      const end = Number.parseInt(m[2] ?? '0', 16);
      const dstStart = Number.parseInt(m[3] ?? '0', 16);
      const width = (m[1] ?? '').length;
      if (end - start > 4096) continue;
      for (let code = start; code <= end; code++) {
        const key = code.toString(16).toUpperCase().padStart(width, '0');
        const unicodeVal = dstStart + (code - start);
        table.set(key, String.fromCodePoint(unicodeVal));
      }
    }
  }
}

function decodePdfTextTokens(arrayBody: string, cmapTable: Map<string, string>): string {
  const tokenRegex = /(\((?:\\.|[^\\()])*\)|<[0-9A-Fa-f\s]+>)/g;
  let out = '';
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(arrayBody)) !== null) {
    out += decodeSinglePdfToken(m[1] ?? '', cmapTable);
  }
  return out;
}

function decodeSinglePdfToken(token: string, cmapTable: Map<string, string>): string {
  if (token.startsWith('<') && token.endsWith('>')) {
    const hex = token.slice(1, -1).replace(/\s+/g, '').toUpperCase();
    if (!hex) return '';
    // UTF-16BE BOM
    if (hex.startsWith('FEFF')) {
      return decodeUtf16BeHex(hex.slice(4));
    }
    // Try CMap lookup (4-hex-digit CIDs or 2-hex-digit)
    if (cmapTable.size > 0 && hex.length % 4 === 0) {
      let mapped = '';
      let hits = 0;
      for (let i = 0; i < hex.length; i += 4) {
        const chunk = hex.slice(i, i + 4);
        const ch = cmapTable.get(chunk);
        if (ch !== undefined) {
          mapped += ch;
          hits += 1;
        }
      }
      if (hits > 0) return mapped;
    }
    // Direct UTF-16BE heuristic (common for UniGB-UCS2-H CID strings!)
    if (hex.length % 4 === 0) {
      const candidate = decodeUtf16BeHex(hex);
      if (/[\u4e00-\u9fa5\u0020-\u007e]/.test(candidate)) {
        return candidate;
      }
    }
    // Fall back to ASCII bytes
    const bytes = new Uint8Array(Math.floor(hex.length / 2));
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }

  if (token.startsWith('(') && token.endsWith(')')) {
    const body = token.slice(1, -1);
    const bytes: number[] = [];
    for (let i = 0; i < body.length; i++) {
      const ch = body[i]!;
      if (ch === '\\' && i + 1 < body.length) {
        const next = body[i + 1]!;
        if (next === 'n') {
          bytes.push(0x0a);
          i += 1;
        } else if (next === 'r') {
          bytes.push(0x0d);
          i += 1;
        } else if (next === 't') {
          bytes.push(0x09);
          i += 1;
        } else if (/[0-7]/.test(next)) {
          const oct = body.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
          bytes.push(Number.parseInt(oct, 8));
          i += oct.length;
        } else {
          bytes.push(next.charCodeAt(0));
          i += 1;
        }
      } else {
        bytes.push(ch.charCodeAt(0) & 0xff);
      }
    }
    const arr = new Uint8Array(bytes);
    if (arr.length >= 2 && arr[0] === 0xfe && arr[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(arr.subarray(2));
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(arr);
  }

  return '';
}

function decodeUtf16BeHex(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const codeUnit = Number.parseInt(clean.slice(i, i + 4), 16);
    if (codeUnit > 0) out += String.fromCharCode(codeUnit);
  }
  return out;
}

/**
 * Parse PDF invoice OR ride-hailing/railway itinerary (滴滴 / 高德 / 曹操 / 12306).
 */
export function parsePdfDocument(bytes: Uint8Array, fileName = 'document.pdf'): ParseResult {
  const text = extractTextFromPdfBytes(bytes);
  return parsePdfText(text, fileName);
}

/**
 * Parse extracted PDF text into a structured InvoiceRecord (invoice or itinerary).
 */
export function parsePdfText(text: string, fileName = 'document.pdf'): ParseResult {
  const warnings: string[] = [];
  const normalizedText = text.replace(/\r\n/g, '\n');

  // Flight e-receipts contain 行程单 but are themselves reimbursable invoices.
  const travel = parseTravelTicket(normalizedText, 'pdf', decodeXmlEntities);
  if (travel) {
    return {
      record: { ...travel, id: makeDocId('pdf'), fileName, format: 'pdf' },
      warnings: travel.parseWarnings ?? [], detectedFormat: 'pdf',
    };
  }

  const isItinerary =
    /行程报销单|行程单|滴滴出行-行程|高德打车.*行程|曹操出行.*行程|打车行程明细|共\s*\d+\s*笔行程|起止日期/.test(
      normalizedText,
    ) && !/电子发票（(?:普通|增值税专用)发票）/.test(normalizedText);

  if (isItinerary) {
    return parseItineraryText(normalizedText, fileName, warnings);
  }

  // Standard PDF Invoice extraction
  const invoiceNumber = extractInvoiceNumberFromText(normalizedText) ?? '';
  const codeMatch = /发\s*票\s*代\s*码[：:\s]*(\d{10,12})/.exec(normalizedText);
  const invoiceCode = codeMatch?.[1];
  const rawDate = extractDateFromText(normalizedText);
  const issueDate = normalizeDate(rawDate);

  const taxIds = extractTaxIdsFromText(normalizedText);
  const buyerTaxId =
    extractLabeledField(normalizedText, ['购买方纳税人识别号', '购买方税号', '购方税号'])?.match(
      /[0-9A-Z]{15,20}/,
    )?.[0] ??
    taxIds[0] ??
    '';
  const sellerTaxId =
    extractLabeledField(normalizedText, ['销售方纳税人识别号', '销售方税号', '销方税号'])?.match(
      /[0-9A-Z]{15,20}/,
    )?.[0] ??
    taxIds[1] ??
    '';

  const genericNames = extractAllPartyNamesFromText(normalizedText);
  const buyerName =
    extractLabeledField(normalizedText, ['购买方名称', '购方名称']) ??
    genericNames[0] ??
    '';
  const sellerName =
    extractLabeledField(normalizedText, ['销售方名称', '销方名称']) ??
    genericNames[1] ??
    'PDF 电子发票销售方';

  const withoutTaxStr = extractLabeledMoney(normalizedText, ['合\\s*计\\s*金\\s*额', '不含税金额']);
  const taxStr = extractLabeledMoney(normalizedText, ['合\\s*计\\s*税\\s*额', '税\\s*额']);
  const totalStr = extractLabeledMoney(normalizedText, [
    '价\\s*税\\s*合\\s*计\\s*[（(]\\s*小\\s*写\\s*[）)]',
    '[（(]\\s*小\\s*写\\s*[）)]',
    '价\\s*税\\s*合\\s*计',
    '小\\s*写',
  ]);

  let amountWithoutTaxCents = withoutTaxStr !== null ? withoutTaxStr : 0;
  let taxAmountCents = taxStr !== null ? taxStr : 0;
  let totalAmountCents = totalStr !== null ? totalStr : 0;

  if (totalAmountCents === 0 && (amountWithoutTaxCents !== 0 || taxAmountCents !== 0)) {
    totalAmountCents = amountWithoutTaxCents + taxAmountCents;
  }
  if (totalAmountCents === 0) {
    const largest = extractLargestMoneyFromText(normalizedText);
    if (largest !== null) totalAmountCents = largest;
  }
  if (amountWithoutTaxCents === 0 && totalAmountCents !== 0) {
    amountWithoutTaxCents = totalAmountCents - taxAmountCents;
  }

  const itemSummary =
    extractStarItemFromText(normalizedText) ??
    extractLabeledField(normalizedText, ['项目名称', '货物名称']) ??
    'PDF 电子发票';

  const invoiceTypeLabel = /增值税专用发票/.test(normalizedText)
    ? '电子发票（增值税专用发票）'
    : /铁路电子客票|12306/.test(normalizedText)
      ? '铁路电子客票'
      : '电子发票（普通发票）';

  if (!invoiceNumber) warnings.push('PDF 中未识别到标准发票号码，请核对');
  if (totalAmountCents === 0) warnings.push('PDF 中未识别到非零金额，请手动核对');

  const record: InvoiceRecord = {
    id: makeDocId('pdf'),
    fileName,
    format: 'pdf',
    kind: 'invoice',
    invoiceNumber,
    invoiceCode,
    issueDate,
    issueTime: rawDate,
    sellerName,
    sellerTaxId: sellerTaxId.toUpperCase(),
    buyerName,
    buyerTaxId: buyerTaxId.toUpperCase(),
    amountWithoutTaxCents,
    taxAmountCents,
    totalAmountCents,
    taxRate: extractTaxRateFromText(normalizedText),
    itemSummary,
    category: classifyCategory(itemSummary, sellerName, invoiceTypeLabel),
    invoiceTypeLabel,
    selected: true,
    verified: false,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
  };

  return { record, warnings, detectedFormat: 'pdf' };
}

function parseItineraryText(text: string, fileName: string, warnings: string[]): ParseResult {
  let provider: ItineraryDetails['provider'] = 'other';
  let providerLabel = '出行行程报销单';
  if (/滴滴|didi/i.test(text)) {
    provider = 'didi';
    providerLabel = '滴滴出行';
  } else if (/高德|amap/i.test(text)) {
    provider = 'amap';
    providerLabel = '高德打车';
  } else if (/12306|铁路|中国铁路/.test(text)) {
    provider = '12306';
    providerLabel = '铁路12306';
  } else if (/曹操/.test(text)) {
    provider = 'caocao';
    providerLabel = '曹操出行';
  }

  const passengerName = extractLabeledField(text, ['行程人', '乘车人', '申请人', '姓名']);
  const phoneMasked = /1\d{2}\*{4}\d{4}/.exec(text)?.[0];

  // Date range e.g. 2025-12-03 至 2025-12-08
  const rangeMatch =
    /(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\s*(?:至|~|—|-|to)\s*(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})/.exec(text);
  const singleDate = extractDateFromText(text);
  const tripStartDate = normalizeDate(rangeMatch?.[1] ?? singleDate);
  const tripEndDate = normalizeDate(rangeMatch?.[2] ?? rangeMatch?.[1] ?? singleDate);

  // Extract individual trip rows:
  // Pattern: "1 | 2025-12-03 08:42 | 北京 | 快车 | 中关村软件园 -> 北京首都国际机场T3 | ¥88.50"
  // Or space-separated lines containing a date, arrow -> / → / 至, and amount
  const routes: ItineraryRouteItem[] = [];
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    const tripMatch =
      /(?:^(\d+)\s*[|｜\s]+)?(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})(?:\s+(\d{2}:\d{2}))?[\s|｜]+(?:([^\s|｜]+)\s*[|｜]\s*)?(?:(快车|特惠快车|礼橙专车|优享|专车|出租车|高铁|动车|经济型|舒适型)\s*[|｜\s]+)?(.+?)\s*(?:->|→|—>|至)\s*(.+?)\s*[|｜\s]+(?:[¥￥]?\s*(\d+(?:\.\d{1,2})?))\s*元?$/.exec(
        line,
      );
    if (tripMatch) {
      const amt = parseMoneyLoose(tripMatch[8]);
      if (amt !== null && amt > 0) {
        routes.push({
          index: routes.length + 1,
          date: normalizeDate(tripMatch[2]),
          time: tripMatch[3],
          city: tripMatch[4],
          serviceType: tripMatch[5] ?? '网约车',
          from: (tripMatch[6] ?? '').replace(/[|｜]+$/g, '').trim(),
          to: (tripMatch[7] ?? '').replace(/[|｜]+$/g, '').trim(),
          amountCents: amt,
        });
      }
    }
  }

  // Total amount
  const explicitTotal =
    extractLabeledMoney(text, ['合计金额', '行程合计', '合计', '总计']) ??
    (/共\s*\d+\s*笔行程[，,\s]*(?:合计|共计)?\s*[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/.exec(text)?.[1]
      ? yuanToCents(
          /共\s*\d+\s*笔行程[，,\s]*(?:合计|共计)?\s*[¥￥]?\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)/.exec(
            text,
          )![1]!,
        )
      : null);

  const routesSum = sumCents(routes.map((r) => r.amountCents));
  const totalAmountCents = explicitTotal ?? (routesSum > 0 ? routesSum : (extractLargestMoneyFromText(text) ?? 0));

  const countMatch = /共\s*(\d+)\s*笔行程/.exec(text);
  const tripCount = countMatch ? Number.parseInt(countMatch[1]!, 10) : Math.max(routes.length, 1);

  const sheetNo =
    extractLabeledField(text, ['行程单号', '单号']) ??
    `ITIN-${provider.toUpperCase()}-${tripEndDate.replace(/-/g, '')}-${totalAmountCents}`;

  const city = routes[0]?.city ?? extractLabeledField(text, ['城市']) ?? '北京';

  if (totalAmountCents === 0) {
    warnings.push('未能从行程单提取合计金额');
  }

  const itinerary: ItineraryDetails = {
    provider,
    providerLabel,
    passengerName,
    phoneMasked,
    tripCount,
    tripStartDate,
    tripEndDate,
    city,
    routes,
  };

  const record: InvoiceRecord = {
    id: makeDocId('itin'),
    fileName,
    format: 'pdf',
    kind: 'itinerary',
    invoiceNumber: sheetNo,
    issueDate: tripEndDate,
    sellerName: `${providerLabel}行程报销单`,
    sellerTaxId: '',
    buyerName: passengerName ?? '',
    buyerTaxId: '',
    amountWithoutTaxCents: totalAmountCents,
    taxAmountCents: 0,
    totalAmountCents,
    itemSummary: `${providerLabel}行程单（${tripStartDate} 至 ${tripEndDate} · 共 ${tripCount} 笔）`,
    category: 'transport',
    invoiceTypeLabel: `${providerLabel}电子行程单`,
    itinerary,
    selected: true,
    verified: false,
    parseWarnings: warnings.length > 0 ? warnings : undefined,
  };

  return { record, warnings, detectedFormat: 'pdf' };
}

function extractInvoiceNumberFromText(text: string): string | undefined {
  // Prefer explicit labeled 20-digit 数电票号 (tolerant of CJK label letter-spacing)
  const labeled20 = /发\s*票\s*号\s*码[：:\s]*(\d{20})/.exec(text);
  if (labeled20) return labeled20[1];
  // Any standalone 20-digit 数电票号 (typically starts with 2 digits year e.g. 23/24/25/26)
  const bare20 = /\b(2[0-9]\d{18})\b/.exec(text);
  if (bare20) return bare20[1];
  // Legacy 8-digit invoice number
  const labeled8 = /发\s*票\s*号\s*码[：:\s]*(\d{8})/.exec(text);
  if (labeled8) return labeled8[1];
  return undefined;
}

function extractDateFromText(text: string): string | undefined {
  const labeled =
    /(?:开\s*票\s*日\s*期|申\s*请\s*日\s*期|乘\s*车\s*日\s*期)[：:\s]*(\d{4}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}\s*日?)/.exec(
      text,
    );
  if (labeled) return labeled[1]?.replace(/\s+/g, '');
  const anyDate = /(\d{4}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}\s*日?)/.exec(text);
  return anyDate?.[1]?.replace(/\s+/g, '');
}

/**
 * Extract buyer & seller names from standard two-column STA 数电票 PDFs where both
 * columns share the label "名 称：" on the same horizontal reading line.
 */
function extractAllPartyNamesFromText(text: string): string[] {
  const names: string[] = [];
  const regex = /(?:^|[\s|｜])名\s*称[：:\s]+([^\n|｜]{2,64}?)(?=\s{2,}|\s+名\s*称[：:]|$)/gm;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const val = (m[1] ?? '').trim();
    if (val && !/^(?:项目|货物|应税)/.test(val) && !names.includes(val)) {
      names.push(val);
    }
  }
  return names;
}

function extractTaxIdsFromText(text: string): string[] {
  const unique: string[] = [];
  const push = (id: string) => {
    const norm = id.toUpperCase();
    if (norm && !unique.includes(norm)) unique.push(norm);
  };

  // First prefer explicitly labeled tax IDs in left-to-right reading order (buyer then seller)
  const labeledRegex =
    /(?:统一社会信用代码\s*[/／]?\s*纳税人识别号|统一社会信用代码|纳税人识别号|税号)[：:\s]*([0-9A-Za-z]{15,20})/g;
  let m: RegExpExecArray | null;
  while ((m = labeledRegex.exec(text)) !== null) {
    if (m[1]) push(m[1]);
  }

  // Fallback: standalone 18-char Unified Social Credit Codes (91/92/93/99...)
  const bareMatches = text.match(/\b9[1239][0-9A-Z]{16}\b/g) ?? [];
  for (const id of bareMatches) {
    push(id);
  }
  return unique;
}

function extractLabeledField(text: string, labels: string[]): string | undefined {
  for (const label of labels) {
    const regex = new RegExp(`(?:${label})[：:\\s]+([^\\n|｜]{2,64})`, 'i');
    const m = regex.exec(text);
    if (m && m[1]) {
      const cleaned = m[1].trim().replace(/\s{2,}.*$/, '');
      if (cleaned) return cleaned;
    }
  }
  return undefined;
}

function extractLabeledMoney(text: string, labels: string[]): number | null {
  for (const label of labels) {
    const regex = new RegExp(
      `(?:${label})[：:\\s]*[¥￥]?\\s*([+-]?\\d+(?:,\\d{3})*(?:\\.\\d{1,2})?)`,
      'i',
    );
    const m = regex.exec(text);
    if (m && m[1]) {
      const cents = parseMoneyLoose(m[1]);
      if (cents !== null) return cents;
    }
  }
  return null;
}

function extractLargestMoneyFromText(text: string): number | null {
  const regex = /[¥￥]\s*(\d+(?:,\d{3})*\.\d{2})/g;
  let best: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const cents = parseMoneyLoose(m[1]);
    if (cents !== null && (best === null || cents > best)) {
      best = cents;
    }
  }
  return best;
}

function extractStarItemFromText(text: string): string | undefined {
  const m = /(\*[^*\n]{2,20}\*[^\n]{1,40})/.exec(text);
  return m?.[1]?.trim();
}

function extractTaxRateFromText(text: string): string | undefined {
  const m = /税率[：:\s]*(\d{1,2}%|免税|不征税)/.exec(text);
  return m?.[1];
}

/**
 * Auto-detect format by magic bytes first, then file extension, and parse!
 */
export function parseDocumentBytes(bytes: Uint8Array, fileName: string): ParseResult {
  const lower = fileName.toLowerCase();

  // Magic byte checks
  const isZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;
  const isPdf =
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d; // -

  if (isZip || lower.endsWith('.ofd')) {
    return parseInvoiceOfd(bytes, fileName);
  }
  if (isPdf || lower.endsWith('.pdf')) {
    return parsePdfDocument(bytes, fileName);
  }

  const text = decodeTextSmart(bytes);
  if (lower.endsWith('.xml') || text.trimStart().startsWith('<')) {
    return parseInvoiceXml(text, fileName);
  }

  throw new Error(`Unsupported invoice format for "${fileName}". Expected .xml, .ofd, or .pdf.`);
}

/**
 * Async PDF parser backed by real `pdfjs-dist` CJK positioned text extraction
 * (falling back gracefully to the lightweight FlateDecode/ToUnicode extractor).
 * Re-throws `PdfPasswordError` when the PDF is encrypted and requires a password.
 */
export async function parsePdfDocumentAsync(
  bytes: Uint8Array,
  fileName = 'document.pdf',
  options?: {
    password?: string;
    cMapUrl?: string;
    workerSrc?: string;
    yTolerance?: number;
  },
): Promise<ParseResult> {
  const { extractPdfTextWithPdfJs } = await import('./pdf-text.js');
  try {
    const extracted = await extractPdfTextWithPdfJs(bytes, options);
    return parsePdfText(extracted.text, fileName);
  } catch (err) {
    if (isPdfPasswordError(err)) {
      throw new PdfPasswordError(err.code, err.message, fileName);
    }
    throw err;
  }
}

/**
 * Async auto-detect parser that uses real `pdfjs-dist` for PDFs (including compressed
 * CIDFont Chinese tax-bureau invoices & DiDi/12306 itineraries) and synchronous parsers
 * for XML & OFD.
 */
export async function parseDocumentBytesAsync(
  bytes: Uint8Array,
  fileName: string,
  options?: {
    password?: string;
    cMapUrl?: string;
    workerSrc?: string;
    yTolerance?: number;
  },
): Promise<ParseResult> {
  const lower = fileName.toLowerCase();

  const isZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;
  const isPdf =
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;

  if (isZip || lower.endsWith('.ofd')) {
    return parseInvoiceOfd(bytes, fileName);
  }
  if (isPdf || lower.endsWith('.pdf')) {
    return parsePdfDocumentAsync(bytes, fileName, options);
  }

  const text = decodeTextSmart(bytes);
  if (lower.endsWith('.xml') || text.trimStart().startsWith('<')) {
    return parseInvoiceXml(text, fileName);
  }

  throw new Error(`Unsupported invoice format for "${fileName}". Expected .xml, .ofd, or .pdf.`);
}
