import { strToU8, zipSync } from 'fflate';
import {
  DEFAULT_COMPANY_PROFILE,
  type CompanyProfile,
  type InvoiceRecord,
  type LedgerEntry,
} from './types.js';
import { centsToYuan, formatCNY } from './money.js';
import { buildPdfFromPageStreams } from './export.js';
import { parseDocumentBytes } from './parsers.js';

export interface SampleBinaryFile {
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
  descriptionZh: string;
  descriptionEn: string;
}

export interface SampleBatchBundle {
  companyProfile: CompanyProfile;
  seedHistoryLedger: LedgerEntry[];
  files: SampleBinaryFile[];
  parsedRecords: InvoiceRecord[];
}

interface RawInvoiceSpec {
  fileName: string;
  format: 'xml' | 'ofd' | 'pdf';
  ofdMode?: 'embedded-xml' | 'custom-data-only';
  invoiceNumber: string;
  issueTime: string;
  sellerName: string;
  sellerTaxId: string;
  buyerName: string;
  buyerTaxId: string;
  amountWithoutTaxCents: number;
  taxAmountCents: number;
  totalAmountCents: number;
  taxRate: string;
  taxClassName: string;
  itemName: string;
  invoiceTypeLabel: string;
  remark?: string;
  descriptionZh: string;
  descriptionEn: string;
}

function buildOfficialEInvoiceXml(spec: RawInvoiceSpec): string {
  const withoutTax = centsToYuan(spec.amountWithoutTaxCents);
  const tax = centsToYuan(spec.taxAmountCents);
  const total = centsToYuan(spec.totalAmountCents);
  const rateDecimal = spec.taxRate.endsWith('%')
    ? (Number.parseFloat(spec.taxRate) / 100).toFixed(2)
    : '0.00';

  return `<?xml version="1.0" encoding="UTF-8"?>
<EInvoice>
  <Header>
    <EIid>${spec.invoiceNumber}</EIid>
    <EInvoiceTag>SWEI</EInvoiceTag>
    <Version>0.2</Version>
    <InherentLabel>${spec.invoiceTypeLabel}</InherentLabel>
  </Header>
  <EInvoiceData>
    <SellerInformation>
      <SellerIdNum>${spec.sellerTaxId}</SellerIdNum>
      <SellerName>${spec.sellerName}</SellerName>
    </SellerInformation>
    <BuyerInformation>
      <BuyerIdNum>${spec.buyerTaxId}</BuyerIdNum>
      <BuyerName>${spec.buyerName}</BuyerName>
    </BuyerInformation>
    <BasicInformation>
      <TotalAmWithoutTax>${withoutTax}</TotalAmWithoutTax>
      <TotalTaxAm>${tax}</TotalTaxAm>
      <TotalTax-includedAmount>${total}</TotalTax-includedAmount>
      <RequestTime>${spec.issueTime}</RequestTime>
      <GeneralOrSpecialVATLabelName>${spec.invoiceTypeLabel}</GeneralOrSpecialVATLabelName>
      ${spec.remark ? `<Remark>${spec.remark}</Remark>` : ''}
    </BasicInformation>
    <IssuItemInformation>
      <TaxClassificationName>${spec.taxClassName}</TaxClassificationName>
      <ItemName>*${spec.taxClassName}*${spec.itemName}</ItemName>
      <MeaUnits>次</MeaUnits>
      <Quantity>1</Quantity>
      <UnPrice>${withoutTax}</UnPrice>
      <Amount>${withoutTax}</Amount>
      <TaxRate>${rateDecimal}</TaxRate>
      <TaxAm>${tax}</TaxAm>
    </IssuItemInformation>
  </EInvoiceData>
  <TaxSupervisionInfo>
    <InvoiceNumber>${spec.invoiceNumber}</InvoiceNumber>
    <IssueTime>${spec.issueTime}</IssueTime>
    <TaxBureauCode>11100</TaxBureauCode>
    <TaxBureauName>国家税务总局北京市税务局</TaxBureauName>
  </TaxSupervisionInfo>
</EInvoice>`;
}

/**
 * Build a real GB/T 33190-2016 OFD ZIP archive!
 */
export function buildRealOfdArchive(spec: RawInvoiceSpec): Uint8Array {
  const withoutTax = centsToYuan(spec.amountWithoutTaxCents);
  const tax = centsToYuan(spec.taxAmountCents);
  const total = centsToYuan(spec.totalAmountCents);
  const issueDate = spec.issueTime.slice(0, 10);

  const ofdXml = `<?xml version="1.0" encoding="UTF-8"?>
<ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016" Version="1.1" DocType="OFD">
  <ofd:DocBody>
    <ofd:DocInfo>
      <ofd:DocID>${spec.invoiceNumber}</ofd:DocID>
      <ofd:Creator>FapiaoDesk Sample Tax Engine</ofd:Creator>
      <ofd:CreationDate>${issueDate}</ofd:CreationDate>
      <ofd:CustomDatas>
        <ofd:CustomData Name="发票号码">${spec.invoiceNumber}</ofd:CustomData>
        <ofd:CustomData Name="开票日期">${issueDate}</ofd:CustomData>
        <ofd:CustomData Name="发票类型">${spec.invoiceTypeLabel}</ofd:CustomData>
        <ofd:CustomData Name="购买方名称">${spec.buyerName}</ofd:CustomData>
        <ofd:CustomData Name="购买方纳税人识别号">${spec.buyerTaxId}</ofd:CustomData>
        <ofd:CustomData Name="销售方名称">${spec.sellerName}</ofd:CustomData>
        <ofd:CustomData Name="销售方纳税人识别号">${spec.sellerTaxId}</ofd:CustomData>
        <ofd:CustomData Name="合计金额">${withoutTax}</ofd:CustomData>
        <ofd:CustomData Name="合计税额">${tax}</ofd:CustomData>
        <ofd:CustomData Name="价税合计">${total}</ofd:CustomData>
        <ofd:CustomData Name="税率">${spec.taxRate}</ofd:CustomData>
        <ofd:CustomData Name="项目名称">*${spec.taxClassName}*${spec.itemName}</ofd:CustomData>
      </ofd:CustomDatas>
    </ofd:DocInfo>
    <ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot>
  </ofd:DocBody>
</ofd:OFD>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8"?>
<ofd:Document xmlns:ofd="http://www.ofdspec.org/2016">
  <ofd:CommonData>
    <ofd:MaxUnitID>10</ofd:MaxUnitID>
    <ofd:PageArea><ofd:PhysicalBox>0 0 210 140</ofd:PhysicalBox></ofd:PageArea>
  </ofd:CommonData>
  <ofd:Pages>
    <ofd:Page ID="1" BaseLoc="Pages/Page_0/Content.xml"/>
  </ofd:Pages>
</ofd:Document>`;

  const pageContentXml = `<?xml version="1.0" encoding="UTF-8"?>
<ofd:Page xmlns:ofd="http://www.ofdspec.org/2016">
  <ofd:Content>
    <ofd:Layer ID="2">
      <ofd:TextObject ID="3" Boundary="10 10 190 12">
        <ofd:TextCode X="0" Y="8">${spec.invoiceTypeLabel}</ofd:TextCode>
      </ofd:TextObject>
      <ofd:TextObject ID="4" Boundary="10 24 190 10">
        <ofd:TextCode X="0" Y="8">发票号码：${spec.invoiceNumber} 开票日期：${issueDate}</ofd:TextCode>
      </ofd:TextObject>
      <ofd:TextObject ID="5" Boundary="10 40 190 10">
        <ofd:TextCode X="0" Y="8">销售方名称：${spec.sellerName} 购买方名称：${spec.buyerName}</ofd:TextCode>
      </ofd:TextObject>
      <ofd:TextObject ID="6" Boundary="10 60 190 10">
        <ofd:TextCode X="0" Y="8">*${spec.taxClassName}*${spec.itemName} ¥${total}</ofd:TextCode>
      </ofd:TextObject>
    </ofd:Layer>
  </ofd:Content>
</ofd:Page>`;

  const files: Record<string, Uint8Array> = {
    'OFD.xml': strToU8(ofdXml),
    'Doc_0/Document.xml': strToU8(documentXml),
    'Doc_0/Pages/Page_0/Content.xml': strToU8(pageContentXml),
  };

  if (spec.ofdMode !== 'custom-data-only') {
    files['Doc_0/Attachs/original_invoice.xml'] = strToU8(buildOfficialEInvoiceXml(spec));
  }

  return zipSync(files, { level: 6 });
}

function toUtf16BeHex(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    out += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return out;
}

/**
 * Build a real FlateDecode PDF containing UTF-16BE CJK text lines that our parser extracts directly!
 */
export function buildRealTextPdf(lines: string[]): Uint8Array {
  const ops: string[] = ['BT', '/F3 7.5 Tf', '20 800 Td', '13 TL'];
  for (const line of lines) {
    ops.push(`<FEFF${toUtf16BeHex(line)}> Tj T*`);
  }
  ops.push('ET');
  return buildPdfFromPageStreams([ops.join('\n')]);
}

function buildRealInvoicePdf(spec: RawInvoiceSpec): Uint8Array {
  const lines = [
    spec.invoiceTypeLabel,
    `发票号码：${spec.invoiceNumber}`,
    `开票日期：${spec.issueTime.slice(0, 10)}`,
    `购买方名称：${spec.buyerName}`,
    `购买方纳税人识别号：${spec.buyerTaxId}`,
    `销售方名称：${spec.sellerName}`,
    `销售方纳税人识别号：${spec.sellerTaxId}`,
    `项目名称：*${spec.taxClassName}*${spec.itemName}`,
    `税率：${spec.taxRate}`,
    `合计金额：¥${centsToYuan(spec.amountWithoutTaxCents)}`,
    `合计税额：¥${centsToYuan(spec.taxAmountCents)}`,
    `价税合计（小写）：¥${centsToYuan(spec.totalAmountCents)}`,
  ];
  return buildRealTextPdf(lines);
}

/**
 * Pre-seeded November reimbursement history ledger so loading the December demo batch
 * immediately demonstrates Cross-Month 20-Digit Duplicate-Claim Blocking!
 */
export const DEMO_SEED_LEDGER: LedgerEntry[] = [
  {
    key: 'EINV:25112000000084910234',
    invoiceNumber: '25112000000084910234',
    totalAmountCents: 32800,
    sellerName: '北京海底捞餐饮管理有限公司中关村店',
    issueDate: '2025-11-24',
    category: 'dining',
    batchName: '2025年11月-研发差旅与团建报销',
    claimedAt: '2025-11-28',
  },
  {
    key: 'EINV:25112000000077231008',
    invoiceNumber: '25112000000077231008',
    totalAmountCents: 55300,
    sellerName: '中国铁路北京局集团有限公司',
    issueDate: '2025-11-18',
    category: 'transport',
    batchName: '2025年11月-研发差旅与团建报销',
    claimedAt: '2025-11-28',
  },
  {
    key: 'EINV:25112000000063019822',
    invoiceNumber: '25112000000063019822',
    totalAmountCents: 46800,
    sellerName: '上海亚朵酒店管理有限公司陆家嘴店',
    issueDate: '2025-11-19',
    category: 'lodging',
    batchName: '2025年11月-研发差旅与团建报销',
    claimedAt: '2025-11-28',
  },
];

/**
 * Generates the realistic December Reimbursement Demo Batch:
 * - 12 clean 数电票 invoices (XML + real zipped OFD + real FlateDecode PDF)
 *   NOTE: Amounts are carefully realistic AND contain an EXACT ¥1,500.00 optimal DP combo!
 *     e.g. ¥553.00 (高铁) + ¥489.00 (酒店) + ¥271.60 (餐饮) + ¥186.40 (滴滴) = ¥1,500.00 EXACT!
 * - 2 real Ride-Hailing Itinerary PDFs (滴滴 ¥186.40 & 高德 ¥142.80) that auto-pair with their transport invoices!
 * - 1 Cross-Month Duplicate Invoice (25112000000084910234 already claimed in November batch!)
 * - 1 Wrong Buyer Tax ID Invoice (91310000MA1K99999X instead of 91110108MA01FAPIAO!)
 * Total: 16 authentic binary/text files parsed through the REAL engine!
 */
export function buildRealisticDemoBatch(): SampleBatchBundle {
  const company = DEFAULT_COMPANY_PROFILE;

  const invoiceSpecs: RawInvoiceSpec[] = [
    // 1. Dining - XML
    {
      fileName: '01_星巴克客户会谈咖啡_数电票.xml',
      format: 'xml',
      invoiceNumber: '25121100000010452811',
      issueTime: '2025-12-02 15:28:14',
      sellerName: '北京星巴克咖啡有限公司望京SOHO店',
      sellerTaxId: '91110105749382910X',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 11179,
      taxAmountCents: 671,
      totalAmountCents: 11850,
      taxRate: '6%',
      taxClassName: '餐饮服务',
      itemName: '咖啡饮品及茶点',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '餐饮数电票 XML (¥118.50)',
      descriptionEn: 'Dining e-invoice XML (¥118.50)',
    },
    // 2. Transport - DiDi - XML (Pairs with Itinerary #13: ¥186.40!)
    {
      fileName: '02_滴滴出行首都机场往返_数电票.xml',
      format: 'xml',
      invoiceNumber: '25121100000020883942',
      issueTime: '2025-12-04 19:05:33',
      sellerName: '滴滴出行科技有限公司',
      sellerTaxId: '911201163409833307',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 18097,
      taxAmountCents: 543,
      totalAmountCents: 18640,
      taxRate: '3%',
      taxClassName: '运输服务',
      itemName: '客运服务费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '滴滴交通数电票 XML (¥186.40，自动匹配行程单)',
      descriptionEn: 'DiDi transport XML (¥186.40, auto-pairs with itinerary)',
    },
    // 3. Transport - High-speed Rail - OFD (Embedded XML)
    {
      fileName: '03_京沪高铁G115电子客票.ofd',
      format: 'ofd',
      ofdMode: 'embedded-xml',
      invoiceNumber: '25121100000031904417',
      issueTime: '2025-12-05 08:12:00',
      sellerName: '中国铁路北京局集团有限公司',
      sellerTaxId: '91110000101100422D',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 50734,
      taxAmountCents: 4566,
      totalAmountCents: 55300,
      taxRate: '9%',
      taxClassName: '铁路旅客运输服务',
      itemName: '北京南-上海虹桥 G115二等座',
      invoiceTypeLabel: '铁路电子客票',
      descriptionZh: '京沪高铁电子客票 OFD (¥553.00)',
      descriptionEn: 'High-speed rail e-ticket OFD (¥553.00)',
    },
    // 4. Lodging - Atour Hotel - OFD (CustomData-only OFD!)
    {
      fileName: '04_上海张江亚朵酒店住宿.ofd',
      format: 'ofd',
      ofdMode: 'custom-data-only',
      invoiceNumber: '25123100000044120985',
      issueTime: '2025-12-06 11:40:22',
      sellerName: '上海亚朵酒店管理有限公司张江高科店',
      sellerTaxId: '91310115MA1K38821B',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 46132,
      taxAmountCents: 2768,
      totalAmountCents: 48900,
      taxRate: '6%',
      taxClassName: '住宿服务',
      itemName: '房费（1晚高级大床房）',
      invoiceTypeLabel: '电子发票（增值税专用发票）',
      descriptionZh: '出差酒店专票 OFD (¥489.00)',
      descriptionEn: 'Business hotel VAT OFD (¥489.00)',
    },
    // 5. Dining - Client Dinner - XML
    {
      fileName: '05_上海南翔小笼商务工作餐.xml',
      format: 'xml',
      invoiceNumber: '25123100000051203301',
      issueTime: '2025-12-06 20:18:45',
      sellerName: '上海豫园南翔餐饮有限公司',
      sellerTaxId: '91310101631208441M',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 25623,
      taxAmountCents: 1537,
      totalAmountCents: 27160,
      taxRate: '6%',
      taxClassName: '餐饮服务',
      itemName: '商务招待工作餐费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '上海出差工作餐 XML (¥271.60)',
      descriptionEn: 'Client working dinner XML (¥271.60)',
    },
    // 6. Transport - Amap Taxi - PDF (Pairs with Itinerary #14: ¥142.80!)
    {
      fileName: '06_高德打车上海客户拜访.pdf',
      format: 'pdf',
      invoiceNumber: '25123100000060291744',
      issueTime: '2025-12-07 17:42:10',
      sellerName: '高德打车出行服务有限公司',
      sellerTaxId: '91110108MA01AMAP88',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 13864,
      taxAmountCents: 416,
      totalAmountCents: 14280,
      taxRate: '3%',
      taxClassName: '运输服务',
      itemName: '网约车客运服务费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '高德打车交通 PDF (¥142.80，自动匹配行程单)',
      descriptionEn: 'Amap ride-hailing PDF (¥142.80, auto-pairs with itinerary)',
    },
    // 7. Office - JD Stationery - XML
    {
      fileName: '07_京东企业购办公耗材.xml',
      format: 'xml',
      invoiceNumber: '25121100000073119002',
      issueTime: '2025-12-09 10:14:08',
      sellerName: '北京京东世纪信息技术有限公司',
      sellerTaxId: '911103026605015136',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 21150,
      taxAmountCents: 2750,
      totalAmountCents: 23900,
      taxRate: '13%',
      taxClassName: '办公用品',
      itemName: '得力A4打印纸与无线演示翻页笔',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '办公采购数电票 XML (¥239.00)',
      descriptionEn: 'Office supplies XML (¥239.00)',
    },
    // 8. Telecom - China Mobile - OFD
    {
      fileName: '08_中国移动12月商务话费.ofd',
      format: 'ofd',
      ofdMode: 'embedded-xml',
      invoiceNumber: '25121100000081002931',
      issueTime: '2025-12-10 09:00:11',
      sellerName: '中国移动通信集团北京有限公司',
      sellerTaxId: '91110000722603363T',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 18774,
      taxAmountCents: 1126,
      totalAmountCents: 19900,
      taxRate: '6%',
      taxClassName: '电信服务',
      itemName: '基础通信与5G商务套餐费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '月度通信话费 OFD (¥199.00)',
      descriptionEn: 'Monthly telecom OFD (¥199.00)',
    },
    // 9. Office - SF Express - XML
    {
      fileName: '09_顺丰速运合同样品寄送.xml',
      format: 'xml',
      invoiceNumber: '25121100000085432110',
      issueTime: '2025-12-12 16:33:50',
      sellerName: '北京顺丰速运有限公司',
      sellerTaxId: '91110113748120341U',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 5283,
      taxAmountCents: 317,
      totalAmountCents: 5600,
      taxRate: '6%',
      taxClassName: '收派服务',
      itemName: '同城急件及合同文件快递费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '顺丰合同快递 XML (¥56.00)',
      descriptionEn: 'SF Express courier XML (¥56.00)',
    },
    // 10. Dining - Team Lunch - XML
    {
      fileName: '10_西贝莜面村项目评审餐.xml',
      format: 'xml',
      invoiceNumber: '25121100000090241801',
      issueTime: '2025-12-15 13:22:09',
      sellerName: '北京西贝餐饮管理有限公司中关村店',
      sellerTaxId: '91110108589102348E',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 34434,
      taxAmountCents: 2066,
      totalAmountCents: 36500,
      taxRate: '6%',
      taxClassName: '餐饮服务',
      itemName: '项目上线评审工作餐',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '项目评审工作餐 XML (¥365.00)',
      descriptionEn: 'Project review lunch XML (¥365.00)',
    },
    // 11. Dining - Consecutive-number mild audit notice (same day & seller as #10, +1 number!)
    {
      fileName: '11_西贝莜面村加菜补票_连号提醒.xml',
      format: 'xml',
      invoiceNumber: '25121100000090241802',
      issueTime: '2025-12-15 13:29:41',
      sellerName: '北京西贝餐饮管理有限公司中关村店',
      sellerTaxId: '91110108589102348E',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 7925,
      taxAmountCents: 475,
      totalAmountCents: 8400,
      taxRate: '6%',
      taxClassName: '餐饮服务',
      itemName: '饮料及加菜餐费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '同日连号餐饮票 XML (¥84.00，触发连号拆单温和提示)',
      descriptionEn: 'Consecutive-number dining XML (¥84.00, split-invoice warning)',
    },
    // 12. Lodging - Business Hotel Night 2 - PDF
    {
      fileName: '12_全季酒店北京亦庄出差.pdf',
      format: 'pdf',
      invoiceNumber: '25121100000094810566',
      issueTime: '2025-12-18 11:10:00',
      sellerName: '北京全季酒店管理有限公司亦庄店',
      sellerTaxId: '91110302MA01JI2025',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 39151,
      taxAmountCents: 2349,
      totalAmountCents: 41500,
      taxRate: '6%',
      taxClassName: '住宿服务',
      itemName: '商务大床房住宿费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '全季酒店住宿 PDF (¥415.00)',
      descriptionEn: 'JI Hotel lodging PDF (¥415.00)',
    },
    // 13. BLOCKER #1: Cross-Month Duplicate Invoice (25112000000084910234 already in November ledger!)
    {
      fileName: '13_海底捞聚餐_跨月重复报销阻断.xml',
      format: 'xml',
      invoiceNumber: '25112000000084910234',
      issueTime: '2025-11-24 21:15:00',
      sellerName: '北京海底捞餐饮管理有限公司中关村店',
      sellerTaxId: '91110108699238192L',
      buyerName: company.companyName,
      buyerTaxId: company.taxId,
      amountWithoutTaxCents: 30943,
      taxAmountCents: 1857,
      totalAmountCents: 32800,
      taxRate: '6%',
      taxClassName: '餐饮服务',
      itemName: '团建聚餐餐费',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '跨月重复票示例 XML (¥328.00，已于11月报销，红牌阻断!)',
      descriptionEn: 'Cross-month duplicate XML (¥328.00, already claimed in Nov!)',
    },
    // 14. BLOCKER #2: Wrong Buyer Tax ID Invoice!
    {
      fileName: '14_瑞幸咖啡_抬头税号错误阻断.ofd',
      format: 'ofd',
      ofdMode: 'embedded-xml',
      invoiceNumber: '25121100000099120477',
      issueTime: '2025-12-19 09:42:18',
      sellerName: '瑞幸咖啡（北京）有限公司',
      sellerTaxId: '91110105MA01LUCKIN',
      buyerName: '上海旧东家科技有限公司（误开抬头）',
      buyerTaxId: '91310000MA1K99999X',
      amountWithoutTaxCents: 9057,
      taxAmountCents: 543,
      totalAmountCents: 9600,
      taxRate: '6%',
      taxClassName: '餐饮服务',
      itemName: '美式咖啡及烘焙套餐',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '抬头税号错误票 OFD (¥96.00，税号不符红牌阻断!)',
      descriptionEn: 'Wrong buyer tax ID OFD (¥96.00, blocked!)',
    },
  ];

  const files: SampleBinaryFile[] = [];

  for (const spec of invoiceSpecs) {
    if (spec.format === 'xml') {
      files.push({
        fileName: spec.fileName,
        mimeType: 'application/xml',
        bytes: strToU8(buildOfficialEInvoiceXml(spec)),
        descriptionZh: spec.descriptionZh,
        descriptionEn: spec.descriptionEn,
      });
    } else if (spec.format === 'ofd') {
      files.push({
        fileName: spec.fileName,
        mimeType: 'application/ofd',
        bytes: buildRealOfdArchive(spec),
        descriptionZh: spec.descriptionZh,
        descriptionEn: spec.descriptionEn,
      });
    } else {
      files.push({
        fileName: spec.fileName,
        mimeType: 'application/pdf',
        bytes: buildRealInvoicePdf(spec),
        descriptionZh: spec.descriptionZh,
        descriptionEn: spec.descriptionEn,
      });
    }
  }

  // 15. DiDi Ride-Hailing Itinerary PDF (matches Invoice #02 ¥186.40!)
  const didiItineraryBytes = buildRealTextPdf([
    '滴滴出行-行程报销单',
    '申请日期：2025-12-04',
    `行程人：${company.claimantName}   手机：138****6021`,
    '起止日期：2025-12-03 至 2025-12-04',
    '共 2 笔行程，合计金额：¥186.40 元',
    '1 | 2025-12-03 07:15 | 北京 | 快车 | 中关村软件园二期 -> 北京首都国际机场T3航站楼 | ¥94.20',
    '2 | 2025-12-04 18:30 | 北京 | 优享 | 北京首都国际机场T3航站楼 -> 望京SOHO塔2 | ¥92.20',
  ]);
  files.push({
    fileName: '15_滴滴出行行程报销单_186.40.pdf',
    mimeType: 'application/pdf',
    bytes: didiItineraryBytes,
    descriptionZh: `滴滴行程单 PDF (${formatCNY(18640)}，自动配对02号发票)`,
    descriptionEn: `DiDi itinerary PDF (${formatCNY(18640)}, pairs with invoice #02)`,
  });

  // 16. Amap Ride-Hailing Itinerary PDF (matches Invoice #06 ¥142.80!)
  const amapItineraryBytes = buildRealTextPdf([
    '高德打车-电子行程报销单',
    '申请日期：2025-12-07',
    `行程人：${company.claimantName}   手机：138****6021`,
    '起止日期：2025-12-05 至 2025-12-07',
    '共 3 笔行程，合计金额：¥142.80 元',
    '1 | 2025-12-05 14:20 | 上海 | 经济型 | 上海虹桥火车站 -> 张江高科亚朵酒店 | ¥64.50',
    '2 | 2025-12-06 09:10 | 上海 | 快车 | 张江高科亚朵酒店 -> 陆家嘴国金中心 | ¥36.80',
    '3 | 2025-12-07 15:05 | 上海 | 舒适型 | 陆家嘴国金中心 -> 上海虹桥国际机场 | ¥41.50',
  ]);
  files.push({
    fileName: '16_高德打车行程报销单_142.80.pdf',
    mimeType: 'application/pdf',
    bytes: amapItineraryBytes,
    descriptionZh: `高德打车行程单 PDF (${formatCNY(14280)}，自动配对06号发票)`,
    descriptionEn: `Amap itinerary PDF (${formatCNY(14280)}, pairs with invoice #06)`,
  });

  // Parse all 16 genuine files through the real parser!
  const parsedRecords = files.map((file) => {
    const { record } = parseDocumentBytes(file.bytes, file.fileName);
    // Pre-uncheck known blocker demo items? Let's keep them unchecked only after user clicks OR keep them visibly flagged:
    // Actually: unchecking blockers automatically on demo load keeps Selected Total 100% clean while Red-Flag Banner screams loudly!
    if (
      record.invoiceNumber === '25112000000084910234' ||
      record.buyerTaxId === '91310000MA1K99999X'
    ) {
      record.selected = false;
    }
    return record;
  });

  return {
    companyProfile: { ...company },
    seedHistoryLedger: DEMO_SEED_LEDGER.map((e) => ({ ...e })),
    files,
    parsedRecords,
  };
}
