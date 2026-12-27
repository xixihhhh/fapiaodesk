import { parseMoneyLoose } from './money.js';
import type { InvoiceRecord, TravelLeg, TravelTicket } from './types.js';

type Fields = Map<string, string[]>;
type ParsedTravel = Omit<InvoiceRecord, 'id' | 'fileName' | 'format'>;

function put(fields: Fields, key: string, value: string) {
  const name = key.toLowerCase();
  const item = value.trim();
  if (!item) return;
  const values = fields.get(name) ?? [];
  values.push(item);
  fields.set(name, values);
}

function read(fields: Fields, ...aliases: string[]): string {
  for (const key of aliases) {
    const value = fields.get(key.toLowerCase())?.[0];
    if (value) return value;
  }
  return '';
}

// Read leaf values only. Namespaces and XBRL attributes do not change field names.
function xmlFields(xml: string, decode: (value: string) => string): Fields {
  const result: Fields = new Map();
  const leaf = /<(?:[\w.-]+:)?([\w.\-\u3400-\u9fff]+)(?:\s[^<>]*)?>([^<>]*|<!\[CDATA\[[\s\S]*?\]\]>)<\/(?:[\w.-]+:)?\1\s*>/gi;
  for (const match of xml.matchAll(leaf)) put(result, match[1]!, decode(match[2]!));
  return result;
}

const labels = [
  '发票号码', '发票号', '票据号码', '电子发票号码', '电子客票号码', '电子客票号', '客票号', '票号',
  '购买方名称', '购买方', '购买方纳税人识别号', '购买方税号', '统一社会信用代码', '纳税人识别号',
  '销售方名称', '销售方税号', '开票方', '开票日期', '填开日期', '填开时间', '开具日期', '开票时间',
  '旅客姓名', '乘车人姓名', '乘机人姓名', '乘客姓名', '乘机人', '乘车人', '旅客', '姓名', '身份证件号码', '证件号码', '有效身份证件号码', '证件号',
  '出发站', '发站', '始发站', '到达站', '终到站', '到站', '出发地', '目的地', '到达地', '出发机场', '到达机场',
  '车次', '航班号', '航班', '乘车日期', '乘车时间', '开车时间', '出发日期', '出发时间', '航班日期', '起飞时间', '航段', '日期', '时间',
  '票价', '基本票价', '燃油附加费', '燃油费', '民航发展基金', '机场建设费', '机建费', '其他税费', '其他税', '税费',
  '增值税税额', '增值税额', '税额', '税率', '价税合计', '合计金额', '总金额', '总价', '合计',
  '票据状态', '发票状态', '行程单状态', '客票状态', '开具状态', '业务类型', '备注', '席别', '座位号', '承运人',
].sort((a, b) => b.length - a.length);

function pdfFields(text: string): Fields {
  const result: Fields = new Map();
  const keys = labels.map(label => label.split('').join('[ \\t]*')).join('|');
  const pattern = new RegExp('(' + keys + ')(?:[ \\t]*[:：][ \\t]*|[ \\t]+|(?=\\n))', 'g');
  // Map a table only when every header has a corresponding value.
  // Partial rows must not shift values into the wrong columns.
  const rows = text.split('\n');
  for (let i = 0; i < rows.length - 1; i++) {
    const headers = rows[i]!.trim().split(/[\s|]+/);
    if (headers.length < 2 || !headers.every(key => labels.includes(key))) continue;
    for (let j = i + 1; j < rows.length; j++) {
      const row = rows[j]!.trim().split(/[\s|]+/);
      if (row.length !== headers.length || row.some(x => labels.includes(x) || /[:：]$/.test(x))) break;
      headers.forEach((key, index) => put(result, key, row[index]!));
      rows[j] = '';
    }
    rows[i] = '';
  }
  text = rows.join('\n');
  const matches = [...text.matchAll(pattern)];
  for (const [i, match] of matches.entries()) {
    const raw = text.slice(match.index! + match[0].length, matches[i + 1]?.index).trim();
    const value = raw.split(/\n|\||；/)[0]?.trim() ?? '';
    put(result, match[1]!.replace(/\s/g, ''), value);
  }
  return result;
}

function dateOf(raw: string): string {
  const m = /(20\d{2})[-/.年]?(\d{1,2})[-/.月]?(\d{1,2})/.exec(raw.replace(/\s+/g, ''));
  if (!m) return '';
  const y = Number(m[1]), month = Number(m[2]), d = Number(m[3]);
  if (month < 1 || month > 12 || d < 1 || d > new Date(Date.UTC(y, month, 0)).getUTCDate()) return '';
  return `${y}-${m[2]!.padStart(2, '0')}-${m[3]!.padStart(2, '0')}`;
}

function money(raw: string) {
  const match = /[+-]?\s*\d[\d,，]*(?:\.\d+)?/.exec(raw.replace(/[¥￥]/g, ''));
  const cents = parseMoneyLoose(match?.[0]);
  return cents !== null && Number.isSafeInteger(cents) ? cents : undefined;
}

/** 9/109 of the tax-inclusive base with one half-up rounding in integer cents. */
export function estimateTravelVatCents(inclusiveCents: number): number {
  if (!Number.isSafeInteger(inclusiveCents)) throw new RangeError('Expected integer cents.');
  return inclusiveCents <= 0 ? 0 : Number((BigInt(inclusiveCents) * 9n + 54n) / 109n);
}

const legAliases = {
  train: ['TrainNumber', 'TrainNo', 'TrainCode', 'PassengerTrainNo', 'TrainNum', 'Train', 'CheCi', '车次'],
  flight: ['FlightNumber', 'FlightNo', 'Flight', 'FlightCode', 'FlightNum', '航班号', '航班'],
  from: ['DepartureStation', 'DepartureStationName', 'StartStation', 'StartStationName', 'FromStation', 'OriginStation', 'FromStationName', 'DepartureAirport', 'DepartureAirportName', 'DepartureCity', 'FromCity', 'Origin', 'Departure', 'From', '出发站', '始发站', '发站', '出发地', '出发机场'],
  to: ['DestinationStation', 'ArrivalStation', 'ArrivalStationName', 'EndStation', 'EndStationName', 'ToStation', 'ToStationName', 'DestinationStationName', 'DestinationAirport', 'ArrivalAirport', 'ArrivalAirportName', 'ArrivalCity', 'ToCity', 'Destination', 'Arrival', 'To', '到达站', '终到站', '到站', '目的地', '到达地', '到达机场'],
  date: ['TravelDate', 'CarrierDate', 'DepartureDate', 'RideDate', 'BoardDate', 'BoardingTime', 'TrainDate', 'FlightDate', 'BoardingDate', 'DepartureDateTime', '乘车日期', '出发日期', '航班日期', '乘车时间', '开车时间', '起飞时间', '日期'],
  time: ['DepartureTime', 'DepartureDateTime', 'BoardingTime', '开车时间', '乘车时间', '出发时间', '起飞时间', '时间'],
};

function readLegs(fields: Fields, text: string, rail: boolean): TravelLeg[] {
  const values = (keys: string[]) => keys.map(k => fields.get(k.toLowerCase())).find(a => a?.length) ?? [];
  const numbers = values(rail ? legAliases.train : legAliases.flight);
  const origins = values(legAliases.from), destinations = values(legAliases.to);
  const dates = values(legAliases.date), times = values(legAliases.time);
  const carrier = values(['Carrier', 'AirlineCode', '承运人']);
  const legs: TravelLeg[] = [];
  const code = rail ? /\b([GDCZTKYSL]?\d{1,5})\b/i : /\b([A-Z0-9]{2}\d{3,4}[A-Z]?)\b/i;
  for (let i = 0; i < Math.max(numbers.length, origins.length, destinations.length); i++) {
    let number = (numbers[i] ?? '').replace(/\s/g, '').toUpperCase();
    if (!rail && /^\d+$/.test(number) && carrier[i]) number = carrier[i] + number;
    legs.push({
      number: code.exec(number)?.[1] ?? number,
      departure: origins[i] ?? '', arrival: destinations[i] ?? '',
      date: dateOf(dates[i] ?? dates[0] ?? ''),
      time: /\d{1,2}:\d{2}/.exec(times[i] ?? dates[i] ?? '')?.[0],
    });
  }
  if (!legs.length) {
    for (const line of text.split('\n')) {
      // Common rail PDF row: 北京南站 G123 上海虹桥站
      const trip = /([\u4e00-\u9fff]{2,10}站?)\s+([GDCZTKYSL]\d{1,5})\s+([\u4e00-\u9fff]{2,10}站?)/.exec(line);
      const route = /([\u4e00-\u9fffA-Z]{2,14})\s*(?:→|至|—|-|~)\s*([\u4e00-\u9fffA-Z]{2,14})/.exec(line);
      const flight = /(?:^|\s)([A-Z0-9]{2}\d{3,4})(?=\s|$)/.exec(line);
      if (rail && trip) {
        legs.push({ number: trip[2]!, departure: trip[1]!, arrival: trip[3]!, date: dateOf(dates[0] || '') });
      } else if (route && (rail || flight)) {
        const number = rail ? /[GDCZTKYSL]\d{1,5}/i.exec(line)?.[0] : flight?.[1];
        if (number) legs.push({ number, departure: route[1]!, arrival: route[2]!, date: dateOf(line) || dateOf(dates[0] || '') });
      }
    }
  }
  if (rail && legs[0] && !legs[0].date) {
    const onboard = text.split('\n').find(line => /\d{1,2}:\d{2}.*开|乘车日期/.test(line));
    if (onboard) legs[0].date = dateOf(onboard);
  }
  return legs;
}

export function parseTravelTicket(
  source: string, format: 'xml' | 'pdf', decode: (text: string) => string,
): ParsedTravel | undefined {
  const xml = format === 'xml';
  const text = xml ? source.replace(/<!--[\s\S]*?-->/g, '') : source.normalize('NFKC').replace(/[\uFEFF\u200b]/g, '');
  const compact = text.replace(/\s/g, '');
  const rail = /铁路电子客票|铁路客运电子客票|ElectronicInvoiceRailwayETicket|Railway(?:Electronic|E)?Ticket|<[^>]*\bTrain(?:Number|No|Code)>/i.test(compact)
    || (/12306/.test(compact) && /车次|乘车人|电子客票号/.test(compact));
  const air = /航空运输电子客票|航空电子客票|电子客票行程单|航空运输客票|ElectronicInvoiceAirTransportReceipt|Air(?:line|Transport)?(?:Electronic|E)?Ticket|Flight(?:Number|No|Leg)|航空行程单/i.test(compact)
    || (/航班号?/.test(compact) && /燃油附加费|民航发展基金|机建费/.test(compact));
  if (!rail && !air) return;
  const fields = xml ? xmlFields(text, decode) : pdfFields(text);
  // A generic VAT invoice can mention a rail ticket in its line items.
  if (xml && fields.has('itemname') && !read(fields, ...legAliases.train, ...legAliases.flight, 'Fare', 'ETicketNumber', 'TicketNumber')) return;
  const field = (...names: string[]) => read(fields, ...names);
  const rawNumber = field('ElectronicInvoiceRailwayETicketNumber', 'ElectronicInvoiceAirTransportReceiptNumber',
    'InvoiceNumber', 'InvoiceNo', 'InvoiceNum', 'Fphm', '电子发票号码', '发票号码', '发票号', '票据号码').replace(/\s/g, '');
  const number = xml ? rawNumber : /(?:^|\D)(\d{20})(?!\d)/.exec(rawNumber || text)?.[1] || rawNumber;
  const ticketNumber = field('ETicketNumber', 'ETicketNo', 'TicketNumber', 'TicketNo', 'AirTicketNumber',
    '电子客票号码', '电子客票号', '客票号', '票号').replace(/[\s-]/g, '');
  const invoiceNumber = number || ticketNumber;
  const passengerName = field('PassengerName', 'TravelerName', 'TravellerName', 'Passenger', 'PassengerFullName',
    '乘车人姓名', '乘机人姓名', '旅客姓名', '乘客姓名', '乘车人', '乘机人', '姓名', '旅客', 'Name')
    || (!xml && rail ? /(?:^|\n)\s*[0-9Xx*]{12,18}\s+([\u3400-\u9fff·]{2,16})(?=\s|$)/.exec(text)?.[1] ?? '' : '');
  const segments = xml && !rail ? [...text.matchAll(/<(?:[\w.-]+:)?(DetailInformationOfAirTicketTuple|FlightLeg|Leg|FlightSegment|Segment|AirSegment|航段)(?:\s[^<>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?\1\s*>/gi)] : [];
  const segmented = segments.flatMap(match => readLegs(xmlFields(match[2]!, decode), '', false));
  const legs = segmented.length ? segmented : readLegs(fields, xml ? text.replace(/<[^>]*>/g, '\n') : text, rail);
  const travelDate = legs[0]?.date || dateOf(field(...legAliases.date));
  const issueTime = field('IssueTime', 'IssueDate', 'DateOfIssue', 'RequestTime', 'Kprq', '开票日期', '填开日期', '填开时间', '开具日期', '开票时间');
  const issueDate = dateOf(issueTime) || travelDate;
  const amount = (...names: string[]) => money(field(...names));
  const total = amount('TotalTax-includedAmount', 'TotalTaxIncludedAmount', 'TotalAmount', 'TotalFare', 'Total', 'Jshj', '价税合计', '总金额', '总价', '合计', '合计金额');
  const fuel = rail ? 0 : amount('FuelSurcharge', 'FuelSurchargeAmount', 'FuelFee', 'FuelTax', '燃油附加费', '燃油费') ?? 0;
  const airport = rail ? 0 : amount('CivilAviationDevelopmentFund', 'AirportConstructionFund', 'AirportConstructionFee', 'AirportFee', 'AirportTax', '民航发展基金', '机场建设费', '机建费') ?? 0;
  const other = rail ? 0 : amount('OtherTaxes', 'OtherTax', '其他税费', '其他税') ?? 0;
  const baseFare = amount('Fare', 'BaseFare', 'TicketFare', 'FareAmount', 'TicketAmount', 'TicketPrice', 'RailwayFare', 'Price', '票价', '基本票价');
  const fare = baseFare ?? Math.max(0, (total ?? 0) - fuel - airport - other);
  const totalAmountCents = total ?? (fare + fuel + airport + other);
  const stated = amount('VatTaxAmount', 'TaxAmount', 'TotalTaxAm', 'TotalTaxAmount', 'TaxAm', 'VatAmount', 'VAT', 'Hjse', '增值税税额', '增值税额', '税额');
  const state = field('IssuingStatus', 'InvoiceStatus', 'TicketStatus', 'TravelStatus', 'Status', '票据状态', '发票状态', '行程单状态', '客票状态', '开具状态');
  const business = field('TypeOfBusiness', 'BusinessType', '业务类型');
  const red = /^(true|1|是|Y)$/i.test(field('WhetherInvoiceIsRedInvoice', 'IsRedInvoice', 'IsVoided', 'IsVoid', 'VoidFlag'));
  const status: TravelTicket['status'] =
    red || totalAmountCents < 0 || /作废|冲红|红字|void|cancel/i.test(state) || (!xml && (/已作废|作废发票|已冲红/.test(compact) || /^\s*(作废|冲红|红字)\s*$/m.test(text))) ? 'voided'
    : /^(?:已)?(?:退票(?!费)|退款|退还|refund)/i.test(state) || /^(退|已退票|退票)$/.test(business)
      || /^(true|1|是|Y)$/i.test(field('Refunded', 'IsRefunded', 'RefundFlag')) || (!xml && (/已退票|已退款/.test(compact) || /^\s*(退票|退款)\s*$/m.test(text))) ? 'refunded' : 'valid';

  // Prefer the actual invoice VAT. Only estimate when a domestic ticket has no stated tax.
  const international = /国际|international/i.test(field('MarkingOfDomesticOrInternational', 'FlightType')) || (!xml && /国际航班/.test(compact));
  const vatSource = stated !== undefined ? 'stated' : international || !fare ? 'unavailable' : 'estimated';
  const taxAmountCents = stated ?? (vatSource === 'estimated' ? estimateTravelVatCents(fare + fuel) : 0);
  const warnings: string[] = [];
  if (!invoiceNumber) warnings.push('未找到发票号或客票号，请核对原件。');
  if (!issueDate) warnings.push('未找到开票或出行日期。');
  if (!passengerName || !legs[0]?.number || !legs[0].departure || !legs[0].arrival) warnings.push('请核对旅客姓名与行程。');
  if (status !== 'valid') warnings.push(status === 'refunded' ? '客票已退票。' : '客票已作废或冲红。');
  if (vatSource === 'estimated') warnings.push('未提取到票面税额，当前为估算值，请核对原件。');

  const travelTicket: TravelTicket = {
    kind: rail ? 'rail' : 'flight', ticketNumber, passengerName, travelDate, legs,
    trainNumber: rail ? legs[0]?.number : undefined, flightNumber: rail ? undefined : legs[0]?.number,
    departureStation: legs[0]?.departure ?? '', arrivalStation: legs.at(-1)?.arrival ?? '',
    fareCents: fare, fuelSurchargeCents: fuel, airportFeeCents: airport, otherTaxesCents: other,
    deductibleVatCents: status === 'valid' ? taxAmountCents : 0, vatSource, status,
  };
  const invoiceTypeLabel = rail ? '铁路电子客票' : '航空运输电子客票行程单';
  const route = legs.map(l => [l.number, l.departure, l.arrival].filter(Boolean).join(' ')).join(' / ');
  return {
    kind: 'invoice', category: 'transport', invoiceNumber, invoiceTypeLabel, issueDate, issueTime,
    buyerName: field('NameOfPurchaser', 'BuyerName', 'GmfMc', '购买方名称', '购买方'),
    buyerTaxId: field('UnifiedSocialCreditCodeOfPurchaser', 'BuyerIdNum', 'BuyerTaxId', 'GmfNsrsbh', '购买方纳税人识别号', '购买方税号', '统一社会信用代码', '纳税人识别号').replace(/\s/g, '').toUpperCase(),
    sellerName: field('NameOfSeller', 'SellerName', 'XsfMc', 'IssueParty', '销售方名称', '开票方', '承运人') || (rail ? '铁路 12306' : '航空运输'),
    sellerTaxId: field('UnifiedSocialCreditCodeOfSeller', 'SellerIdNum', 'SellerTaxId', 'XsfNsrsbh', '销售方税号').replace(/\s/g, '').toUpperCase(),
    amountWithoutTaxCents: totalAmountCents - taxAmountCents, totalAmountCents, taxAmountCents,
    taxRate: field('VatRate', 'TaxRate', '税率') === '0.09' || vatSource === 'estimated' ? '9%' : field('VatRate', 'TaxRate', '税率'),
    itemSummary: [invoiceTypeLabel, route, passengerName, travelDate].filter(Boolean).join(' · '),
    travelTicket, selected: status === 'valid' && !!invoiceNumber && totalAmountCents > 0,
    verified: false, parseWarnings: warnings.length ? warnings : undefined,
  };
}

export function blockedTravel(record: InvoiceRecord): boolean {
  return !!record.travelTicket && (record.travelTicket.status !== 'valid' || !record.invoiceNumber || record.totalAmountCents <= 0);
}
