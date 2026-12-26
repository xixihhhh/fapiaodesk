import { describe, expect, it } from 'vitest';
import { strToU8, zlibSync } from 'fflate';
import {
  classifyCategory,
  extractTextFromPdfBytes,
  normalizeDate,
  parseDocumentBytes,
  parseInvoiceOfd,
  parseInvoiceXml,
  parsePdfDocument,
} from '../src/engine/parsers.js';
import { buildPdfFromPageStreams } from '../src/engine/export.js';
import { buildRealOfdArchive, buildRealTextPdf } from '../src/engine/samples.js';

describe('multi-format 数电票 XML / OFD / PDF & itinerary parsers', () => {
  it('parses official STA 数电票 XML with exact 20-digit number, tax IDs & integer cents', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<EInvoice>
  <Header><EIid>25121100000012345678</EIid><InherentLabel>电子发票（普通发票）</InherentLabel></Header>
  <EInvoiceData>
    <SellerInformation>
      <SellerIdNum>91110105749382910x</SellerIdNum>
      <SellerName>北京星巴克咖啡有限公司 &amp; 烘焙工坊</SellerName>
    </SellerInformation>
    <BuyerInformation>
      <BuyerIdNum>91110108MA01FAPIAO</BuyerIdNum>
      <BuyerName><![CDATA[北京星河智造科技有限公司]]></BuyerName>
    </BuyerInformation>
    <BasicInformation>
      <TotalAmWithoutTax>111.79</TotalAmWithoutTax>
      <TotalTaxAm>6.71</TotalTaxAm>
      <TotalTax-includedAmount>118.50</TotalTax-includedAmount>
      <RequestTime>2025-12-02 15:28:14</RequestTime>
    </BasicInformation>
    <IssuItemInformation>
      <TaxClassificationName>餐饮服务</TaxClassificationName>
      <ItemName>拿铁与茶点</ItemName>
      <Amount>111.79</Amount>
      <TaxRate>0.06</TaxRate>
      <TaxAm>6.71</TaxAm>
    </IssuItemInformation>
  </EInvoiceData>
  <TaxSupervisionInfo>
    <InvoiceNumber>25121100000012345678</InvoiceNumber>
    <IssueTime>2025-12-02 15:28:14</IssueTime>
  </TaxSupervisionInfo>
</EInvoice>`;

    const { record, warnings } = parseInvoiceXml(xml, 'coffee.xml');
    expect(warnings).toHaveLength(0);
    expect(record.format).toBe('xml');
    expect(record.invoiceNumber).toBe('25121100000012345678');
    expect(record.issueDate).toBe('2025-12-02');
    expect(record.sellerName).toBe('北京星巴克咖啡有限公司 & 烘焙工坊');
    expect(record.sellerTaxId).toBe('91110105749382910X');
    expect(record.buyerName).toBe('北京星河智造科技有限公司');
    expect(record.buyerTaxId).toBe('91110108MA01FAPIAO');
    expect(record.amountWithoutTaxCents).toBe(11179);
    expect(record.taxAmountCents).toBe(671);
    expect(record.totalAmountCents).toBe(11850);
    expect(record.taxRate).toBe('6%');
    expect(record.category).toBe('dining');
    expect(record.lineItems).toHaveLength(1);
  });

  it('handles UTF-8 BOM, multi-item XML, and legacy ERP XML aliases', () => {
    const raw = `\uFEFF<Invoice>
      <Fpdm>011002300111</Fpdm>
      <Fphm>87654321</Fphm>
      <Kprq>20251210</Kprq>
      <XsfMc>中国移动通信集团北京有限公司</XsfMc>
      <XsfNsrsbh>91110000722603363T</XsfNsrsbh>
      <GmfMc>北京星河智造科技有限公司</GmfMc>
      <GmfNsrsbh>91110108MA01FAPIAO</GmfNsrsbh>
      <Item><Spmc>*电信服务*5G月租</Spmc><Je>100.00</Je><Se>6.00</Se><Slv>6%</Slv></Item>
      <Item><Spmc>*电信服务*国际漫游</Spmc><Je>87.74</Je><Se>5.26</Se><Slv>6%</Slv></Item>
    </Invoice>`;
    const { record } = parseInvoiceXml(strToU8(raw), 'legacy.xml');
    expect(record.invoiceCode).toBe('011002300111');
    expect(record.invoiceNumber).toBe('87654321');
    expect(record.issueDate).toBe('2025-12-10');
    expect(record.amountWithoutTaxCents).toBe(18774);
    expect(record.taxAmountCents).toBe(1126);
    expect(record.totalAmountCents).toBe(19900);
    expect(record.category).toBe('telecom');
    expect(record.lineItems).toHaveLength(2);
  });

  it('parses real zipped GB/T 33190-2016 OFD with embedded XML attachment', () => {
    const ofdBytes = buildRealOfdArchive({
      fileName: 'rail.ofd',
      format: 'ofd',
      ofdMode: 'embedded-xml',
      invoiceNumber: '25121100000031904417',
      issueTime: '2025-12-05 08:12:00',
      sellerName: '中国铁路北京局集团有限公司',
      sellerTaxId: '91110000101100422D',
      buyerName: '北京星河智造科技有限公司',
      buyerTaxId: '91110108MA01FAPIAO',
      amountWithoutTaxCents: 50734,
      taxAmountCents: 4566,
      totalAmountCents: 55300,
      taxRate: '9%',
      taxClassName: '铁路旅客运输服务',
      itemName: '北京南-上海虹桥 G115二等座',
      invoiceTypeLabel: '铁路电子客票',
      descriptionZh: '',
      descriptionEn: '',
    });

    const { record, detectedFormat } = parseInvoiceOfd(ofdBytes, 'rail.ofd');
    expect(detectedFormat).toBe('ofd');
    expect(record.format).toBe('ofd');
    expect(record.invoiceNumber).toBe('25121100000031904417');
    expect(record.totalAmountCents).toBe(55300);
    expect(record.category).toBe('transport');
  });

  it('parses real zipped OFD using CustomDatas & Page Content.xml when no embedded XML exists', () => {
    const ofdBytes = buildRealOfdArchive({
      fileName: 'hotel.ofd',
      format: 'ofd',
      ofdMode: 'custom-data-only',
      invoiceNumber: '25123100000044120985',
      issueTime: '2025-12-06 11:40:22',
      sellerName: '上海亚朵酒店管理有限公司张江高科店',
      sellerTaxId: '91310115MA1K38821B',
      buyerName: '北京星河智造科技有限公司',
      buyerTaxId: '91110108MA01FAPIAO',
      amountWithoutTaxCents: 46132,
      taxAmountCents: 2768,
      totalAmountCents: 48900,
      taxRate: '6%',
      taxClassName: '住宿服务',
      itemName: '高级大床房',
      invoiceTypeLabel: '电子发票（增值税专用发票）',
      descriptionZh: '',
      descriptionEn: '',
    });

    const { record } = parseInvoiceOfd(ofdBytes, 'hotel.ofd');
    expect(record.invoiceNumber).toBe('25123100000044120985');
    expect(record.buyerTaxId).toBe('91110108MA01FAPIAO');
    expect(record.sellerTaxId).toBe('91310115MA1K38821B');
    expect(record.amountWithoutTaxCents).toBe(46132);
    expect(record.taxAmountCents).toBe(2768);
    expect(record.totalAmountCents).toBe(48900);
    expect(record.category).toBe('lodging');
  });

  it('decompresses FlateDecode PDF streams and parses Chinese invoice fields', () => {
    const pdfBytes = buildRealTextPdf([
      '电子发票（普通发票）',
      '发票号码：25123100000060291744',
      '开票日期：2025年12月07日',
      '购买方名称：北京星河智造科技有限公司',
      '购买方纳税人识别号：91110108MA01FAPIAO',
      '销售方名称：高德打车出行服务有限公司',
      '销售方纳税人识别号：91110108MA01AMAP88',
      '项目名称：*运输服务*网约车客运服务费',
      '合计金额：¥138.64',
      '合计税额：¥4.16',
      '价税合计（小写）：¥142.80',
    ]);

    const { record } = parsePdfDocument(pdfBytes, 'amap-inv.pdf');
    expect(record.kind).toBe('invoice');
    expect(record.invoiceNumber).toBe('25123100000060291744');
    expect(record.issueDate).toBe('2025-12-07');
    expect(record.buyerTaxId).toBe('91110108MA01FAPIAO');
    expect(record.totalAmountCents).toBe(14280);
    expect(record.category).toBe('transport');
  });

  it('decodes ToUnicode CMap bfchar & bfrange streams inside PDFs', () => {
    const cmap = `begincmap
2 beginbfchar
<0001> <53D1>
<0002> <7968>
endbfchar
1 beginbfrange
<0010> <0012> <0031>
endbfrange
endcmap`;
    const content = `BT /F1 12 Tf <00010002001000110012> Tj ET`;
    const cmapZ = zlibSync(strToU8(cmap));
    const contentZ = zlibSync(strToU8(content));
    const rawPdf = new Uint8Array([
      ...strToU8('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n'),
      ...cmapZ,
      ...strToU8('\nendstream\nendobj\n2 0 obj\n<< /Filter /FlateDecode >>\nstream\n'),
      ...contentZ,
      ...strToU8('\nendstream\nendobj\n%%EOF'),
    ]);

    const text = extractTextFromPdfBytes(rawPdf);
    expect(text).toContain('发票123');
  });

  it('parses DiDi ride-hailing itinerary PDF with routes, date range, and exact total', () => {
    const itinPdf = buildRealTextPdf([
      '滴滴出行-行程报销单',
      '行程人：林致远   手机：138****6021',
      '起止日期：2025-12-03 至 2025-12-04',
      '共 2 笔行程，合计金额：¥186.40 元',
      '1 | 2025-12-03 07:15 | 北京 | 快车 | 中关村软件园二期 -> 北京首都国际机场T3航站楼 | ¥94.20',
      '2 | 2025-12-04 18:30 | 北京 | 优享 | 北京首都国际机场T3航站楼 -> 望京SOHO塔2 | ¥92.20',
    ]);

    const { record } = parsePdfDocument(itinPdf, 'didi-itinerary.pdf');
    expect(record.kind).toBe('itinerary');
    expect(record.totalAmountCents).toBe(18640);
    expect(record.itinerary?.provider).toBe('didi');
    expect(record.itinerary?.tripCount).toBe(2);
    expect(record.itinerary?.tripStartDate).toBe('2025-12-03');
    expect(record.itinerary?.tripEndDate).toBe('2025-12-04');
    expect(record.itinerary?.routes).toHaveLength(2);
    expect(record.itinerary?.routes[0]?.amountCents).toBe(9420);
    expect(record.itinerary?.routes[1]?.to).toBe('望京SOHO塔2');
  });

  it('auto-detects file format by binary magic bytes even if filename lacks extension', () => {
    const ofdBytes = buildRealOfdArchive({
      fileName: 'mystery',
      format: 'ofd',
      invoiceNumber: '25121100000011112222',
      issueTime: '2025-12-01',
      sellerName: '北京京东世纪信息技术有限公司',
      sellerTaxId: '911103026605015136',
      buyerName: '北京星河智造科技有限公司',
      buyerTaxId: '91110108MA01FAPIAO',
      amountWithoutTaxCents: 10000,
      taxAmountCents: 1300,
      totalAmountCents: 11300,
      taxRate: '13%',
      taxClassName: '办公用品',
      itemName: '打印纸',
      invoiceTypeLabel: '电子发票（普通发票）',
      descriptionZh: '',
      descriptionEn: '',
    });

    const res = parseDocumentBytes(ofdBytes, 'unknown_upload.bin');
    expect(res.detectedFormat).toBe('ofd');
    expect(res.record.totalAmountCents).toBe(11300);

    const pdf = buildPdfFromPageStreams(['BT /F1 10 Tf (Invoice) Tj ET']);
    expect(parseDocumentBytes(pdf, 'no_ext').detectedFormat).toBe('pdf');
  });

  it('classifies all 6 expense categories accurately', () => {
    expect(classifyCategory('*餐饮服务*工作餐', '海底捞')).toBe('dining');
    expect(classifyCategory('*运输服务*客运服务费', '滴滴出行')).toBe('transport');
    expect(classifyCategory('*住宿服务*房费', '亚朵酒店')).toBe('lodging');
    expect(classifyCategory('*办公用品*打印纸', '京东企业购')).toBe('office');
    expect(classifyCategory('*电信服务*话费', '中国移动')).toBe('telecom');
    expect(classifyCategory('*其他服务*杂项', '测试有限公司')).toBe('other');
  });

  it('normalizes Chinese & compact date strings cleanly', () => {
    expect(normalizeDate('2025年12月8日')).toBe('2025-12-08');
    expect(normalizeDate('20251208')).toBe('2025-12-08');
    expect(normalizeDate('2025/1/9 14:20:00')).toBe('2025-01-09');
  });

  it('throws clear error on unsupported garbage bytes', () => {
    expect(() => parseDocumentBytes(strToU8('not an invoice at all'), 'notes.txt')).toThrow(
      /Unsupported invoice format/,
    );
  });
});
