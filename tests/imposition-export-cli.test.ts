import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { unzipSync, unzlibSync } from 'fflate';
import { DEFAULT_IMPOSITION_CONFIG } from '../src/engine/types.js';
import { buildRealisticDemoBatch } from '../src/engine/samples.js';
import { auditBatch } from '../src/engine/dedup.js';
import { pairItineraries } from '../src/engine/pairing.js';
import { buildImpositionPlan } from '../src/engine/imposition.js';
import { exportFinanceCsv, exportFinanceXlsx, exportImposedA4Pdf } from '../src/engine/export.js';
import { runCli } from '../src/cli.js';

describe('A4 imposition, Excel OOXML, PDF export, realistic demo batch & CLI smoke', () => {
  it('parses all 16 realistic demo files with 2 blockers, 2 paired itineraries, and clean totals', () => {
    const demo = buildRealisticDemoBatch();
    expect(demo.files).toHaveLength(16);
    expect(demo.parsedRecords).toHaveLength(16);

    const pairing = pairItineraries(demo.parsedRecords);
    expect(pairing.pairedItineraryIds.size).toBe(2);
    expect(pairing.unmatchedItineraries).toHaveLength(0);

    const audit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });

    expect(audit.blockerCount).toBe(2);
    expect(audit.duplicateCount).toBe(1);
    expect(audit.taxMismatchCount).toBe(1);
    expect(audit.selectedInvoiceCount).toBe(12);
    expect(audit.selectedItineraryCount).toBe(2);
    // Exact sum of the 12 clean December invoices:
    // 118.50 + 186.40 + 553.00 + 489.00 + 271.60 + 142.80 + 239.00 + 199.00 + 56.00 + 365.00 + 84.00 + 415.00 = 3119.30
    expect(audit.selectedTotalCents).toBe(311930);
  });

  it('builds lossless A4 2-up and 4-up imposition keeping paired itineraries adjacent & red seals safe', () => {
    const demo = buildRealisticDemoBatch();
    const pairing = pairItineraries(demo.parsedRecords);

    const plan2Up = buildImpositionPlan(demo.parsedRecords, DEFAULT_IMPOSITION_CONFIG, pairing);
    expect(plan2Up.totalInvoices).toBe(12);
    expect(plan2Up.totalItineraries).toBe(2);
    expect(plan2Up.totalVouchers).toBe(14);
    expect(plan2Up.sheets.length).toBeGreaterThanOrEqual(7);

    // Every sheet must keep binding margin & seal safety inset strictly inside A4 bounds
    for (const sheet of plan2Up.sheets) {
      expect(sheet.bindingStrip.width).toBe(15);
      expect(sheet.bindingHoles).toHaveLength(3);
      expect(sheet.cutLines.length).toBeGreaterThan(0);

      for (const slot of sheet.slots) {
        expect(slot.outerBox.x).toBeGreaterThanOrEqual(15);
        expect(slot.contentBox.x).toBe(slot.outerBox.x + 3);
        expect(slot.contentBox.width).toBe(slot.outerBox.width - 6);
        expect(slot.outerBox.x + slot.outerBox.width).toBeLessThanOrEqual(210);
        expect(slot.outerBox.y + slot.outerBox.height).toBeLessThanOrEqual(297);
      }
    }

    // Verify paired DiDi invoice and its itinerary land on the EXACT SAME A4 sheet!
    const didiInv = demo.parsedRecords.find((r) => r.invoiceNumber === '25121100000020883942')!;
    const didiItin = pairing.invoiceToItinerary[didiInv.id]!;
    const sheetContainingDidi = plan2Up.sheets.find((sh) =>
      sh.slots.some((sl) => sl.document.id === didiInv.id),
    );
    expect(sheetContainingDidi?.slots.some((sl) => sl.document.id === didiItin.id)).toBe(true);

    // Verify 4-up has both horizontal and vertical cut lines
    const plan4Up = buildImpositionPlan(
      demo.parsedRecords,
      { ...DEFAULT_IMPOSITION_CONFIG, layout: '4up' },
      pairing,
    );
    expect(plan4Up.sheets[0]?.cutLines).toHaveLength(2);
    expect(plan4Up.sheets.length).toBeLessThan(plan2Up.sheets.length);
  });

  it('exports valid 3-sheet Finance OOXML .xlsx with real SUM/SUMIF formulas and text-safe 20-digit invoice numbers', () => {
    const demo = buildRealisticDemoBatch();
    const pairing = pairItineraries(demo.parsedRecords);
    const audit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });

    const xlsxBytes = exportFinanceXlsx({
      records: demo.parsedRecords,
      companyProfile: demo.companyProfile,
      auditReport: audit,
      pairing,
      batchTitle: '2025年12月报销台账',
    });

    // Unzip OOXML package to verify internal XML integrity
    const entries = unzipSync(xlsxBytes);
    expect(entries['[Content_Types].xml']).toBeDefined();
    expect(entries['xl/workbook.xml']).toBeDefined();
    expect(entries['xl/styles.xml']).toBeDefined();
    expect(entries['xl/sharedStrings.xml']).toBeDefined();
    expect(entries['xl/worksheets/sheet1.xml']).toBeDefined();
    expect(entries['xl/worksheets/sheet2.xml']).toBeDefined();
    expect(entries['xl/worksheets/sheet3.xml']).toBeDefined();

    const wbXml = new TextDecoder().decode(entries['xl/workbook.xml']);
    expect(wbXml).toContain('报销明细');
    expect(wbXml).toContain('分类汇总');
    expect(wbXml).toContain('行程与审计');

    const sstXml = new TextDecoder().decode(entries['xl/sharedStrings.xml']);
    // 20-digit 数电票 numbers stored safely as shared strings!
    expect(sstXml).toContain('25121100000010452811');
    expect(sstXml).toContain('25121100000020883942');

    const sheet1Xml = new TextDecoder().decode(entries['xl/worksheets/sheet1.xml']);
    expect(sheet1Xml).toContain('<f>SUM(M2:M13)</f>');
    expect(sheet1Xml).toContain('<v>3119.3</v>');

    const sheet2Xml = new TextDecoder().decode(entries['xl/worksheets/sheet2.xml']);
    expect(sheet2Xml).toContain('COUNTIF(');
    expect(sheet2Xml).toContain('SUMIF(');
  });

  it('exports Excel-safe UTF-8 BOM CSV preserving 20-digit invoice numbers', () => {
    const demo = buildRealisticDemoBatch();
    const pairing = pairItineraries(demo.parsedRecords);
    const audit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });

    const csvBytes = exportFinanceCsv({
      records: demo.parsedRecords,
      companyProfile: demo.companyProfile,
      auditReport: audit,
      pairing,
    });
    // UTF-8 BOM
    expect(csvBytes[0]).toBe(0xef);
    expect(csvBytes[1]).toBe(0xbb);
    expect(csvBytes[2]).toBe(0xbf);

    const text = new TextDecoder().decode(csvBytes.subarray(3));
    expect(text).toContain('"=""25121100000010452811"""');
    expect(text).toContain('通信网络,中国移动通信集团北京有限公司');
    expect(text).toContain('3119.30');
    expect(text).toContain('叁仟壹佰壹拾玖元叁角整');
  });

  it('exports valid multi-page A4 PDF 1.4 with CJK CIDFont, xref table & FlateDecode streams', () => {
    const demo = buildRealisticDemoBatch();
    const pairing = pairItineraries(demo.parsedRecords);
    const audit = auditBatch(demo.parsedRecords, {
      companyProfile: demo.companyProfile,
      historyLedger: demo.seedHistoryLedger,
      pairing,
      referenceDate: '2025-12-26',
    });

    const { pdfBytes, plan, pageCount } = exportImposedA4Pdf(
      {
        records: demo.parsedRecords,
        companyProfile: demo.companyProfile,
        auditReport: audit,
        pairing,
        batchTitle: DEFAULT_IMPOSITION_CONFIG.batchTitle,
      },
      DEFAULT_IMPOSITION_CONFIG,
    );

    expect(pageCount).toBe(plan.sheets.length + 1); // Cover + imposition sheets
    const latin1 = new TextDecoder('latin1').decode(pdfBytes);
    expect(latin1.startsWith('%PDF-1.4\n')).toBe(true);
    expect(latin1).toContain('/Count ' + pageCount);
    expect(latin1).toContain('/STSong-Light');
    expect(latin1).toContain('/UniGB-UCS2-H');
    expect(latin1).toContain('xref\n');
    expect(latin1.trimEnd().endsWith('%%EOF')).toBe(true);

    // Decompress first FlateDecode stream (Cover sheet) to confirm valid zlib content
    const m = /\/FlateDecode >>\nstream\n/.exec(latin1);
    expect(m).not.toBeNull();
    const start = m!.index + m![0].length;
    const end = latin1.indexOf('\nendstream', start);
    const inflated = new TextDecoder('latin1').decode(unzlibSync(pdfBytes.subarray(start, end)));
    expect(inflated).toContain('FAPIAODESK ARCHIVAL REIMBURSEMENT COVER SHEET');
  });

  it('runs full CLI end-to-end workflow (demo -> scan -> match -> export -> ledger)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fapiaodesk-cli-test-'));
    try {
      const demoDir = path.join(tmpDir, 'invoices');
      const ledgerPath = path.join(demoDir, 'seed-ledger.json');
      const xlsxPath = path.join(tmpDir, 'out.xlsx');
      const csvPath = path.join(tmpDir, 'out.csv');
      const pdfPath = path.join(tmpDir, 'out.pdf');

      const origLog = console.log;
      const captured: string[] = [];
      console.log = (msg?: unknown) => captured.push(String(msg ?? ''));

      try {
        expect(runCli(['demo', demoDir, '--json'])).toBe(0);
        const demoOut = JSON.parse(captured.pop()!) as { fileCount: number };
        expect(demoOut.fileCount).toBe(16);

        // Scan with --fail-on-blocker should exit 2 because demo has 2 blockers!
        expect(
          runCli([
            'scan',
            demoDir,
            '--ledger',
            ledgerPath,
            '--buyer-tax-id',
            '91110108MA01FAPIAO',
            '--fail-on-blocker',
            '--json',
          ]),
        ).toBe(2);
        const scanOut = JSON.parse(captured.pop()!) as {
          summary: { blockers: number; selectedTotalCents: number; pairedItineraries: number };
        };
        expect(scanOut.summary.blockers).toBe(2);
        expect(scanOut.summary.selectedTotalCents).toBe(311930);
        expect(scanOut.summary.pairedItineraries).toBe(2);

        // Match ¥1,500 exact
        expect(
          runCli([
            'match',
            demoDir,
            '--ledger',
            ledgerPath,
            '--buyer-tax-id',
            '91110108MA01FAPIAO',
            '--cap',
            '1500',
            '--json',
          ]),
        ).toBe(0);
        const matchOut = JSON.parse(captured.pop()!) as {
          solutions: Array<{ totalCents: number; exactMatch: boolean }>;
        };
        expect(matchOut.solutions[0]?.totalCents).toBe(150000);
        expect(matchOut.solutions[0]?.exactMatch).toBe(true);

        // Export .xlsx + .csv + .pdf with --cap 1500
        expect(
          runCli([
            'export',
            demoDir,
            '--ledger',
            ledgerPath,
            '--buyer-tax-id',
            '91110108MA01FAPIAO',
            '--cap',
            '1500',
            '--xlsx',
            xlsxPath,
            '--csv',
            csvPath,
            '--pdf',
            pdfPath,
            '--json',
          ]),
        ).toBe(0);
        const exportOut = JSON.parse(captured.pop()!) as {
          selectedTotalCents: number;
          outputs: { pdf: { pages: number } };
        };
        expect(exportOut.selectedTotalCents).toBe(150000);
        expect(fs.statSync(xlsxPath).size).toBeGreaterThan(2000);
        expect(fs.statSync(csvPath).size).toBeGreaterThan(200);
        expect(fs.statSync(pdfPath).size).toBeGreaterThan(2000);
        expect(exportOut.outputs.pdf.pages).toBeGreaterThanOrEqual(2);

        // Commit batch into ledger and verify count grows
        expect(
          runCli([
            'scan',
            demoDir,
            '--ledger',
            ledgerPath,
            '--buyer-tax-id',
            '91110108MA01FAPIAO',
            '--commit',
            '2025年12月测试归档',
            '--json',
          ]),
        ).toBe(0);
        captured.pop();

        expect(runCli(['ledger', 'list', '--ledger', ledgerPath, '--json'])).toBe(0);
        const ledgerOut = JSON.parse(captured.pop()!) as { count: number };
        expect(ledgerOut.count).toBe(15); // 3 Nov + 12 Dec cleared!
      } finally {
        console.log = origLog;
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
