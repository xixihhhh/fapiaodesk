import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_IMPOSITION_CONFIG,
  type BudgetMatchMode,
  type CompanyProfile,
  type ImpositionConfig,
  type InvoiceCategory,
  type InvoiceRecord,
  type LedgerEntry,
} from './engine/types.js';
import { centsToChineseUppercase, formatCNY, yuanToCents } from './engine/money.js';
import { parseDocumentBytes, parseDocumentBytesAsync } from './engine/parsers.js';
import { pairItineraries } from './engine/pairing.js';
import {
  auditBatch,
  createLedgerEntriesFromBatch,
  mergeLedgerEntries,
} from './engine/dedup.js';
import { matchBudget } from './engine/knapsack.js';
import { exportCoverHtml } from './engine/cover.js';
import { exportCoverPdf, exportFinanceCsv, exportFinanceXlsx, exportImposedA4Pdf } from './engine/export.js';
import {
  applyPolicyPreset,
  type ReimbursementPolicy,
} from './engine/policy.js';
import {
  buildReimbursementZip,
  type OriginalVoucherSource,
} from './engine/reimbursement-zip.js';
import { buildRealisticDemoBatch } from './engine/samples.js';
import { parseQrBatch } from './engine/qr-parser.js';
import { validateAndParseBackup } from './engine/backup.js';

const VERSION = '0.5.0';
const SUPPORTED_EXTS = new Set(['.xml', '.xbrl', '.ofd', '.pdf', '.qr']);

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg.startsWith('-') && arg.length === 2) {
      const key = arg.slice(1);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }

  const command = positionals.shift() ?? '';
  return { command, positionals, flags };
}

function useAnsi(flags: Record<string, string | boolean>): boolean {
  if (flags['no-color'] || process.env['NO_COLOR']) return false;
  return Boolean(process.stdout.isTTY);
}

function makeStyler(color: boolean) {
  const wrap = (code: string) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    bold: wrap('1'),
    dim: wrap('2'),
    red: wrap('31'),
    green: wrap('32'),
    yellow: wrap('33'),
    cyan: wrap('36'),
  };
}

function defaultLedgerPath(): string {
  return path.join(os.homedir(), '.fapiaodesk', 'ledger.json');
}

function loadLedger(ledgerPath: string): LedgerEntry[] {
  if (!fs.existsSync(ledgerPath)) return [];
  try {
    const rawText = fs.readFileSync(ledgerPath, 'utf-8');
    const validated = validateAndParseBackup(rawText);
    if (validated.ok) return validated.backup.ledger;
    const raw = JSON.parse(rawText) as unknown;
    if (Array.isArray(raw)) return raw as LedgerEntry[];
    if (raw && typeof raw === 'object' && Array.isArray((raw as { entries?: unknown }).entries)) {
      return (raw as { entries: LedgerEntry[] }).entries;
    }
    return [];
  } catch {
    return [];
  }
}

function saveLedger(ledgerPath: string, entries: LedgerEntry[]): void {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.writeFileSync(
    ledgerPath,
    JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), entries }, null, 2),
    'utf-8',
  );
}

function collectInvoiceFiles(targets: string[]): string[] {
  const files: string[] = [];
  const walk = (target: string) => {
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Path not found: ${target}`);
    }
    const stat = fs.statSync(resolved);
    if (stat.isDirectory()) {
      const children = fs.readdirSync(resolved).sort();
      for (const child of children) {
        if (child.startsWith('.')) continue;
        walk(path.join(resolved, child));
      }
    } else if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (SUPPORTED_EXTS.has(ext)) {
        files.push(resolved);
      }
    }
  };
  for (const t of targets) walk(t);
  return files;
}

function loadRecordsFromPaths(targets: string[]): {
  records: InvoiceRecord[];
  originalFilesById: Map<string, OriginalVoucherSource>;
  errors: Array<{ file: string; error: string }>;
} {
  const files = collectInvoiceFiles(targets);
  const records: InvoiceRecord[] = [];
  const originalFilesById = new Map<string, OriginalVoucherSource>();
  const errors: Array<{ file: string; error: string }> = [];

  for (const f of files) {
    try {
      if (path.extname(f).toLowerCase() === '.qr') {
        const text = fs.readFileSync(f, 'utf-8');
        const qrRes = parseQrBatch(text);
        records.push(...qrRes.records);
        for (const item of qrRes.items) {
          if (!item.ok) {
            errors.push({ file: `${f}:${item.lineNumber}`, error: item.error ?? 'Invalid QR string' });
          }
        }
      } else {
        const bytes = new Uint8Array(fs.readFileSync(f));
        const { record } = parseDocumentBytes(bytes, path.basename(f));
        records.push(record);
        originalFilesById.set(record.id, {
          bytes,
          ext: path.extname(f).replace(/^\./, '').toLowerCase(),
        });
      }
    } catch (err) {
      errors.push({ file: f, error: (err as Error).message });
    }
  }
  return { records, originalFilesById, errors };
}

async function loadRecordsFromPathsAsync(targets: string[]): Promise<{
  records: InvoiceRecord[];
  originalFilesById: Map<string, OriginalVoucherSource>;
  errors: Array<{ file: string; error: string }>;
}> {
  const files = collectInvoiceFiles(targets);
  const records: InvoiceRecord[] = [];
  const originalFilesById = new Map<string, OriginalVoucherSource>();
  const errors: Array<{ file: string; error: string }> = [];

  for (const f of files) {
    try {
      if (path.extname(f).toLowerCase() === '.qr') {
        const text = fs.readFileSync(f, 'utf-8');
        const qrRes = parseQrBatch(text);
        records.push(...qrRes.records);
        for (const item of qrRes.items) {
          if (!item.ok) {
            errors.push({ file: `${f}:${item.lineNumber}`, error: item.error ?? 'Invalid QR string' });
          }
        }
      } else {
        const bytes = new Uint8Array(fs.readFileSync(f));
        const { record } = await parseDocumentBytesAsync(bytes, path.basename(f));
        records.push(record);
        originalFilesById.set(record.id, {
          bytes,
          ext: path.extname(f).replace(/^\./, '').toLowerCase(),
        });
      }
    } catch (err) {
      errors.push({ file: f, error: (err as Error).message });
    }
  }
  return { records, originalFilesById, errors };
}

function buildPolicyFromFlags(flags: Record<string, string | boolean>): ReimbursementPolicy | undefined {
  const hasPolicyFlag =
    typeof flags['policy'] === 'string' ||
    typeof flags['target-year'] === 'string' ||
    typeof flags['max-age-days'] === 'string' ||
    typeof flags['dining-cap'] === 'string' ||
    typeof flags['transport-cap'] === 'string' ||
    typeof flags['lodging-cap'] === 'string';

  if (!hasPolicyFlag) return undefined;

  const presetRaw = typeof flags['policy'] === 'string' ? flags['policy'].toLowerCase() : 'standard';
  const presetId: 'standard' | 'strict' = presetRaw === 'strict' ? 'strict' : 'standard';
  const policy = applyPolicyPreset(presetId);
  let customized = false;

  if (typeof flags['target-year'] === 'string') {
    const yr = Number.parseInt(flags['target-year'], 10);
    if (Number.isInteger(yr) && yr >= 2000 && yr <= 2100) {
      policy.targetYear = yr;
    }
  }
  if (typeof flags['max-age-days'] === 'string') {
    const days = Number.parseInt(flags['max-age-days'], 10);
    if (Number.isFinite(days) && days >= 0) {
      policy.maxInvoiceAgeDays = days;
      policy.staleDaysEnabled = days > 0;
      customized = true;
    }
  }
  if (typeof flags['dining-cap'] === 'string') {
    const c = yuanToCents(flags['dining-cap']);
    policy.categoryCaps.dining.singleItemCapCents = c;
    customized = true;
  }
  if (typeof flags['transport-cap'] === 'string') {
    const c = yuanToCents(flags['transport-cap']);
    policy.categoryCaps.transport.singleItemCapCents = c;
    customized = true;
  }
  if (typeof flags['lodging-cap'] === 'string') {
    const c = yuanToCents(flags['lodging-cap']);
    policy.categoryCaps.lodging.singleItemCapCents = c;
    customized = true;
  }
  if (customized) {
    policy.presetId = 'custom';
  }
  return policy;
}

function parseCategoryFilter(raw: string | boolean | undefined): InvoiceCategory[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const zhMap: Record<string, InvoiceCategory> = {
    餐饮: 'dining',
    交通: 'transport',
    住宿: 'lodging',
    办公: 'office',
    通信: 'telecom',
    其他: 'other',
  };
  const out: InvoiceCategory[] = [];
  for (const token of raw.split(/[,，\s]+/).filter(Boolean)) {
    const lower = token.toLowerCase();
    if (ALL_CATEGORIES.includes(lower as InvoiceCategory)) {
      out.push(lower as InvoiceCategory);
    } else if (zhMap[token]) {
      out.push(zhMap[token]!);
    }
  }
  return out.length > 0 ? out : undefined;
}

function buildProfileFromFlags(flags: Record<string, string | boolean>): CompanyProfile {
  const taxId = typeof flags['buyer-tax-id'] === 'string' ? flags['buyer-tax-id'] : '';
  const companyName = typeof flags['buyer-name'] === 'string' ? flags['buyer-name'] : '';
  return {
    ...DEFAULT_COMPANY_PROFILE,
    companyName: companyName || DEFAULT_COMPANY_PROFILE.companyName,
    taxId: taxId || '',
    strictTaxIdCheck: Boolean(taxId),
    strictBuyerNameCheck: Boolean(companyName),
    claimantName: typeof flags['claimant'] === 'string' ? flags['claimant'] : DEFAULT_COMPANY_PROFILE.claimantName,
    department: typeof flags['department'] === 'string' ? flags['department'] : DEFAULT_COMPANY_PROFILE.department,
  };
}

function printHelp(): void {
  console.log(`FapiaoDesk (报销台) v${VERSION} — 100% Local-First Offline Chinese E-Invoice Workbench

Usage:
  fapiaodesk scan <dir-or-files...> [options]     Parse XML/XBRL/OFD/PDF/.qr, block duplicates, run policy audit
  fapiaodesk qr <qr-string-or-file> [options]     Parse official Chinese VAT / 数电票 QR strings & audit
  fapiaodesk match <dir-or-files...> --cap <yuan> Exact DP budget matcher (top-3 optimal invoice combos)
  fapiaodesk export <dir-or-files...> [options]   Export Finance .xlsx, UTF-8 BOM .csv, A4 .pdf, or .zip
  fapiaodesk pack <dir-or-files...> --zip <file>  1-click Finance Reimbursement Bundle (.zip for HR/Finance)
  fapiaodesk ledger <list|clear|import|export>    Inspect or manage local cross-month claimed invoice ledger
  fapiaodesk demo <out-dir>                       Generate realistic 16-file December demo batch on disk

Common Options:
  --ledger <path>          Path to local history ledger JSON (default: ~/.fapiaodesk/ledger.json)
  --buyer-tax-id <taxId>   Verify every invoice buyer tax ID against your company tax ID
  --buyer-name <name>      Verify invoice buyer company name
  --policy <preset>        Enable Enterprise Policy Engine: standard | strict
  --target-year <YYYY>     Target fiscal year for cross-year invoice blocking
  --max-age-days <N>       Stale/expired invoice threshold in days (e.g. 90 or 180)
  --dining-cap <yuan>      Single-item dining allowance cap in CNY
  --transport-cap <yuan>   Single-item transport allowance cap in CNY
  --lodging-cap <yuan>     Single-item lodging allowance cap in CNY
  --reference-date <date>  Reference date (YYYY-MM-DD) for deterministic policy checks
  --json                   Machine-readable JSON output
  --no-color               Disable ANSI colors

Scan Options:
  --commit <batch-name>    Archive cleared invoices into the local ledger to block future re-claims
  --fail-on-blocker        Exit with code 2 if duplicate or tax-ID blockers are found

Match Options:
  --cap <yuan>             Target reimbursement allowance in CNY (e.g. 1500 or 1500.00)
  --mode <mode>            max-under (default, <= cap) | closest (minimize |total - cap|)
  --categories <list>      Filter categories (dining,transport,lodging,office,telecom,other or 餐饮,交通)
  --top <n>                Number of candidate combos to display (default: 3)
  --include-flagged        Include invoices that triggered audit blockers

Export & Pack Options:
  --zip <file>             Write 1-click Finance Reimbursement Bundle (.zip: Excel + A4 PDF + renamed originals)
  --xlsx <file>            Write multi-sheet Finance Excel workbook (.xlsx with SUM/SUMIF formulas)
  --csv <file>             Write Excel-safe UTF-8 BOM CSV (.csv)
  --pdf <file>             Write multi-page printable A4 imposition PDF (.pdf)
  --layout <2up|4up>       A4 imposition layout (default: 2up)
  --binding-margin <mm>    Left binding hole margin in mm (default: 15)
  --no-cut-lines           Disable dashed scissor cut lines
  --cover-html <file>      Write a self-contained printable A4 reimbursement cover
  --cover-pdf <file>       Write a one-page A4 cover with signature lines
  --batch-date <date>      Cover date (YYYY-MM-DD)
  --claimant <name>        Claimant name on the cover
  --department <name>      Department on the cover
  --no-cover               Omit the cover from imposed PDF and ZIP
  --title <text>           Batch title printed on Cover Sheet & Excel header
  --cap <yuan>             Optional: export only the #1 DP-matched subset for this allowance cap
`);
}

function cmdDemo(args: ParsedArgs): number {
  const outDir = path.resolve(args.positionals[0] ?? './fapiaodesk-demo');
  fs.mkdirSync(outDir, { recursive: true });
  const bundle = buildRealisticDemoBatch();

  for (const file of bundle.files) {
    fs.writeFileSync(path.join(outDir, file.fileName), file.bytes);
  }
  const ledgerFile = path.join(outDir, 'seed-ledger.json');
  saveLedger(ledgerFile, bundle.seedHistoryLedger);

  if (args.flags['json']) {
    console.log(
      JSON.stringify(
        {
          outDir,
          fileCount: bundle.files.length,
          seedLedgerPath: ledgerFile,
          companyTaxId: bundle.companyProfile.taxId,
          files: bundle.files.map((f) => f.fileName),
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(`✓ Generated ${bundle.files.length} realistic demo files in ${outDir}`);
  console.log(`  Seed November Ledger: ${ledgerFile} (${bundle.seedHistoryLedger.length} past invoices)`);
  console.log(`  Company Tax ID:       ${bundle.companyProfile.taxId} (${bundle.companyProfile.companyName})`);
  console.log(`\nTry running:`);
  console.log(`  fapiaodesk scan "${outDir}" --ledger "${ledgerFile}" --buyer-tax-id ${bundle.companyProfile.taxId}`);
  console.log(`  fapiaodesk match "${outDir}" --ledger "${ledgerFile}" --buyer-tax-id ${bundle.companyProfile.taxId} --cap 1500`);
  console.log(`  fapiaodesk export "${outDir}" --ledger "${ledgerFile}" --buyer-tax-id ${bundle.companyProfile.taxId} --xlsx report.xlsx --pdf print-a4.pdf`);
  return 0;
}

function cmdScan(
  args: ParsedArgs,
  preloaded?: {
    records: InvoiceRecord[];
    originalFilesById?: Map<string, OriginalVoucherSource>;
    errors: Array<{ file: string; error: string }>;
  },
): number {
  if (args.positionals.length === 0) {
    console.error('Error: Please provide at least one file or directory to scan.');
    return 1;
  }

  const s = makeStyler(useAnsi(args.flags));
  const ledgerPath =
    typeof args.flags['ledger'] === 'string' ? path.resolve(args.flags['ledger']) : defaultLedgerPath();
  const ledger = loadLedger(ledgerPath);
  const profile = buildProfileFromFlags(args.flags);
  const policy = buildPolicyFromFlags(args.flags);
  const referenceDate =
    typeof args.flags['reference-date'] === 'string' ? args.flags['reference-date'] : undefined;

  const { records, errors } = preloaded ?? loadRecordsFromPaths(args.positionals);
  const pairing = pairItineraries(records);
  const audit = auditBatch(records, {
    companyProfile: profile,
    historyLedger: ledger,
    pairing,
    policy,
    referenceDate,
  });

  // Uncheck blocked invoices for clean totals
  for (const r of records) {
    if (audit.blockerDocIds.has(r.id)) {
      r.selected = false;
    }
  }
  const cleanAudit = auditBatch(records, {
    companyProfile: profile,
    historyLedger: ledger,
    pairing,
    policy,
    referenceDate,
  });

  let committedCount = 0;
  if (typeof args.flags['commit'] === 'string' && args.flags['commit'].trim()) {
    const newEntries = createLedgerEntriesFromBatch(records, args.flags['commit'].trim());
    const merged = mergeLedgerEntries(ledger, newEntries);
    saveLedger(ledgerPath, merged);
    committedCount = newEntries.length;
  }

  if (args.flags['json']) {
    console.log(
      JSON.stringify(
        {
          fileCount: records.length,
          parseErrors: errors,
          summary: {
            selectedInvoices: cleanAudit.selectedInvoiceCount,
            selectedItineraries: cleanAudit.selectedItineraryCount,
            selectedTotalCents: cleanAudit.selectedTotalCents,
            selectedTotalFormatted: formatCNY(cleanAudit.selectedTotalCents),
            chineseUppercase: centsToChineseUppercase(cleanAudit.selectedTotalCents),
            blockers: cleanAudit.blockerCount,
            warnings: cleanAudit.warningCount,
            policyViolations: cleanAudit.policyViolationCount,
            policyPreset: policy?.presetId ?? null,
            pairedItineraries: pairing.pairedItineraryIds.size,
            committedCount,
          },
          issues: cleanAudit.issues,
          records,
        },
        null,
        2,
      ),
    );
    return args.flags['fail-on-blocker'] && cleanAudit.blockerCount > 0 ? 2 : 0;
  }

  console.log(s.bold(`\nFapiaoDesk Audit Report — ${records.length} documents parsed`));
  console.log(s.dim(`Ledger: ${ledgerPath} (${ledger.length} past entries)`));
  console.log('─'.repeat(94));

  for (const r of records) {
    const docIssues = cleanAudit.issuesByDocId[r.id] ?? [];
    const hasBlocker = docIssues.some((i) => i.severity === 'blocker');
    const hasWarning = docIssues.some((i) => i.severity === 'warning');
    const badge = hasBlocker
      ? s.red('[BLOCKER]')
      : hasWarning
        ? s.yellow('[WARN]   ')
        : r.kind === 'itinerary'
          ? s.cyan('[ITIN]   ')
          : s.green('[OK]     ');

    const fmt = r.format.toUpperCase().padEnd(3);
    const cat = CATEGORY_META[r.category].shortZh;
    const amt = formatCNY(r.totalAmountCents).padStart(11);
    const partner =
      r.kind === 'invoice' && pairing.invoiceToItinerary[r.id]
        ? s.cyan(' +行程单')
        : r.kind === 'itinerary' && pairing.itineraryToInvoice[r.id]
          ? s.green(' ✓已配对')
          : '';
    const numStr = (r.invoiceNumber || '—').slice(0, 20).padEnd(20);
    console.log(`${badge} ${fmt}  ${numStr}  ${r.issueDate}  ${cat}  ${amt}  ${r.sellerName}${partner}`);
    for (const iss of docIssues) {
      const icon = iss.severity === 'blocker' ? s.red('  ✖') : s.yellow('  ▲');
      console.log(`${icon} ${iss.titleZh}: ${iss.detailZh}`);
    }
  }

  console.log('─'.repeat(94));
  console.log(
    `${s.bold('Cleared Total:')} ${s.bold(formatCNY(cleanAudit.selectedTotalCents))} (${centsToChineseUppercase(cleanAudit.selectedTotalCents)}) · ${cleanAudit.selectedInvoiceCount} invoices + ${cleanAudit.selectedItineraryCount} itineraries`,
  );
  console.log(
    `Blockers: ${cleanAudit.blockerCount > 0 ? s.red(String(cleanAudit.blockerCount)) : s.green('0')}  |  Warnings: ${cleanAudit.warningCount > 0 ? s.yellow(String(cleanAudit.warningCount)) : s.green('0')}  |  Policy Alerts: ${cleanAudit.policyViolationCount}  |  Paired Itineraries: ${pairing.pairedItineraryIds.size}/${records.filter((r) => r.kind === 'itinerary').length}`,
  );
  if (committedCount > 0) {
    console.log(s.green(`✓ Committed ${committedCount} cleared invoices to ${ledgerPath}`));
  }
  if (errors.length > 0) {
    console.log(s.red(`Parse errors (${errors.length}):`));
    for (const e of errors) console.log(`  - ${e.file}: ${e.error}`);
  }

  return args.flags['fail-on-blocker'] && cleanAudit.blockerCount > 0 ? 2 : 0;
}

function cmdMatch(
  args: ParsedArgs,
  preloaded?: {
    records: InvoiceRecord[];
    originalFilesById?: Map<string, OriginalVoucherSource>;
    errors: Array<{ file: string; error: string }>;
  },
): number {
  if (args.positionals.length === 0) {
    console.error('Error: Please provide at least one file or directory.');
    return 1;
  }
  const capRaw = args.flags['cap'];
  if (typeof capRaw !== 'string') {
    console.error('Error: Please specify --cap <yuan>, e.g. --cap 1500');
    return 1;
  }

  const s = makeStyler(useAnsi(args.flags));
  const capCents = yuanToCents(capRaw);
  const mode: BudgetMatchMode = args.flags['mode'] === 'closest' ? 'closest' : 'max-under';
  const top = typeof args.flags['top'] === 'string' ? Number.parseInt(args.flags['top'], 10) || 3 : 3;
  const categories = parseCategoryFilter(args.flags['categories']);

  const ledgerPath =
    typeof args.flags['ledger'] === 'string' ? path.resolve(args.flags['ledger']) : defaultLedgerPath();
  const ledger = loadLedger(ledgerPath);
  const profile = buildProfileFromFlags(args.flags);

  const { records } = preloaded ?? loadRecordsFromPaths(args.positionals);
  const pairing = pairItineraries(records);
  const audit = auditBatch(records, { companyProfile: profile, historyLedger: ledger, pairing });

  const excludeDocIds = args.flags['include-flagged'] ? new Set<string>() : audit.blockerDocIds;
  const result = matchBudget(records, {
    capCents,
    mode,
    categories,
    excludeDocIds,
    maxResults: top,
  });

  if (args.flags['json']) {
    console.log(
      JSON.stringify(
        {
          ...result,
          solutions: result.solutions.map((sol) => ({
            ...sol,
            totalFormatted: formatCNY(sol.totalCents),
            diffFormatted: formatCNY(sol.diffCents, { showPlus: true }),
            invoices: sol.invoiceIds
              .map((id) => records.find((r) => r.id === id))
              .filter(Boolean)
              .map((r) => ({
                fileName: r!.fileName,
                invoiceNumber: r!.invoiceNumber,
                sellerName: r!.sellerName,
                totalAmountCents: r!.totalAmountCents,
              })),
          })),
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(
    s.bold(
      `\nFapiaoDesk DP Budget Matcher — Cap ${formatCNY(capCents)} (${mode}, ${result.candidateCount} eligible invoices, solved in ${result.elapsedMs}ms via ${result.algorithmUsed})`,
    ),
  );
  if (result.solutions.length === 0) {
    console.log(s.yellow('No feasible invoice combination found under this cap.'));
    return 0;
  }

  for (const sol of result.solutions) {
    const tag = sol.exactMatch
      ? s.green('★ EXACT MATCH')
      : sol.diffCents <= 0
        ? s.cyan(`unused ${formatCNY(Math.abs(sol.diffCents))}`)
        : s.yellow(`over ${formatCNY(sol.diffCents)}`);
    console.log(
      `\n${s.bold(`#${sol.rank}`)}  ${s.bold(formatCNY(sol.totalCents))}  (${sol.utilizationPct.toFixed(2)}%)  [${tag}]  — ${sol.itemCount} invoices:`,
    );
    for (const id of sol.invoiceIds) {
      const inv = records.find((r) => r.id === id);
      if (!inv) continue;
      console.log(
        `    • ${formatCNY(inv.totalAmountCents).padStart(10)}  ${CATEGORY_META[inv.category].shortZh}  ${inv.issueDate}  ${inv.sellerName} (${inv.invoiceNumber})`,
      );
    }
  }
  return 0;
}

function cmdExport(
  args: ParsedArgs,
  preloaded?: {
    records: InvoiceRecord[];
    originalFilesById: Map<string, OriginalVoucherSource>;
    errors: Array<{ file: string; error: string }>;
  },
): number {
  if (args.positionals.length === 0) {
    console.error('Error: Please provide at least one file or directory.');
    return 1;
  }
  const xlsxOut = typeof args.flags['xlsx'] === 'string' ? path.resolve(args.flags['xlsx']) : null;
  const csvOut = typeof args.flags['csv'] === 'string' ? path.resolve(args.flags['csv']) : null;
  const pdfOut = typeof args.flags['pdf'] === 'string' ? path.resolve(args.flags['pdf']) : null;
  const htmlOut = typeof args.flags['cover-html'] === 'string' ? path.resolve(args.flags['cover-html']) : null;
  const coverOut = typeof args.flags['cover-pdf'] === 'string' ? path.resolve(args.flags['cover-pdf']) : null;
  const zipOut = typeof args.flags['zip'] === 'string' ? path.resolve(args.flags['zip']) : null;

  if (!xlsxOut && !csvOut && !pdfOut && !zipOut && !htmlOut && !coverOut) {
    console.error(
      'Error: Specify at least one output: --zip <file>, --xlsx <file>, --csv <file>, --cover-html <file>, --cover-pdf <file>, or --pdf <file>.',
    );
    return 1;
  }

  const ledgerPath =
    typeof args.flags['ledger'] === 'string' ? path.resolve(args.flags['ledger']) : defaultLedgerPath();
  const ledger = loadLedger(ledgerPath);
  const profile = buildProfileFromFlags(args.flags);
  const policy = buildPolicyFromFlags(args.flags);
  const referenceDate =
    typeof args.flags['reference-date'] === 'string' ? args.flags['reference-date'] : undefined;

  const { records, originalFilesById } = preloaded ?? loadRecordsFromPaths(args.positionals);
  const pairing = pairItineraries(records);
  const initialAudit = auditBatch(records, {
    companyProfile: profile,
    historyLedger: ledger,
    pairing,
    policy,
    referenceDate,
  });

  // Exclude blockers by default
  if (!args.flags['include-flagged']) {
    for (const r of records) {
      if (initialAudit.blockerDocIds.has(r.id)) {
        r.selected = false;
      }
    }
  }

  // Optional DP budget filter right before export!
  if (typeof args.flags['cap'] === 'string') {
    const capCents = yuanToCents(args.flags['cap']);
    const matchRes = matchBudget(records, {
      capCents,
      mode: args.flags['mode'] === 'closest' ? 'closest' : 'max-under',
      excludeDocIds: initialAudit.blockerDocIds,
      maxResults: 1,
    });
    const topSol = matchRes.solutions[0];
    if (!topSol?.invoiceIds.length) {
      console.error('No eligible invoice combination for this budget. No files were written.');
      return 1;
    }
    const picked = new Set(topSol.invoiceIds);
    for (const r of records) {
      if (r.kind === 'invoice') {
        r.selected = picked.has(r.id);
      } else {
        const partnerInv = pairing.itineraryToInvoice[r.id];
        r.selected = Boolean(partnerInv && picked.has(partnerInv.id));
      }
    }
  }

  const finalAudit = auditBatch(records, {
    companyProfile: profile,
    historyLedger: ledger,
    pairing,
    policy,
    referenceDate,
  });
  const batchTitle =
    typeof args.flags['title'] === 'string'
      ? args.flags['title']
      : DEFAULT_IMPOSITION_CONFIG.batchTitle;

  const impConfig: ImpositionConfig = {
    ...DEFAULT_IMPOSITION_CONFIG,
    layout: args.flags['layout'] === '4up' ? '4up' : '2up',
    bindingMarginMm:
      typeof args.flags['binding-margin'] === 'string'
        ? Number.parseFloat(args.flags['binding-margin']) || 15
        : 15,
    showCutLines: !args.flags['no-cut-lines'],
    includeCoverSheet: !args.flags['no-cover'],
    batchTitle,
  };

  const buyers = records.filter(r => r.selected && r.kind === 'invoice');
  const uniqueBuyer = new Set(buyers.map(r => r.buyerName + '|' + r.buyerTaxId)).size === 1 ? buyers[0] : undefined;
  const exportCtx = {
    records,
    companyProfile: {
      ...profile,
      companyName: typeof args.flags['buyer-name'] === 'string' ? profile.companyName : uniqueBuyer?.buyerName ?? '',
      taxId: profile.taxId || uniqueBuyer?.buyerTaxId || '',
      claimantName: typeof args.flags['claimant'] === 'string' ? profile.claimantName : '',
      department: typeof args.flags['department'] === 'string' ? profile.department : '',
    },
    generatedDate: typeof args.flags['batch-date'] === 'string' ? args.flags['batch-date'] : undefined,
    auditReport: finalAudit,
    pairing,
    batchTitle,
  };

  const outputs: Record<
    string,
    { path: string; bytes: number; pages?: number; entries?: string[] }
  > = {};

  if (htmlOut) {
    fs.mkdirSync(path.dirname(htmlOut), { recursive: true });
    const html = exportCoverHtml(exportCtx, impConfig.bindingMarginMm);
    fs.writeFileSync(htmlOut, html, 'utf8');
    outputs['coverHtml'] = { path: htmlOut, bytes: Buffer.byteLength(html) };
  }

  if (coverOut) {
    fs.mkdirSync(path.dirname(coverOut), { recursive: true });
    const bytes = exportCoverPdf(exportCtx, impConfig);
    fs.writeFileSync(coverOut, bytes);
    outputs['coverPdf'] = { path: coverOut, bytes: bytes.length, pages: 1 };
  }

  if (xlsxOut) {
    fs.mkdirSync(path.dirname(xlsxOut), { recursive: true });
    const bytes = exportFinanceXlsx(exportCtx);
    fs.writeFileSync(xlsxOut, bytes);
    outputs['xlsx'] = { path: xlsxOut, bytes: bytes.length };
  }

  if (csvOut) {
    fs.mkdirSync(path.dirname(csvOut), { recursive: true });
    const bytes = exportFinanceCsv(exportCtx);
    fs.writeFileSync(csvOut, bytes);
    outputs['csv'] = { path: csvOut, bytes: bytes.length };
  }

  if (pdfOut) {
    fs.mkdirSync(path.dirname(pdfOut), { recursive: true });
    const { pdfBytes, pageCount } = exportImposedA4Pdf(exportCtx, impConfig);
    fs.writeFileSync(pdfOut, pdfBytes);
    outputs['pdf'] = { path: pdfOut, bytes: pdfBytes.length, pages: pageCount };
  }

  if (zipOut) {
    fs.mkdirSync(path.dirname(zipOut), { recursive: true });
    const bundle = buildReimbursementZip({
      ...exportCtx,
      impositionConfig: impConfig,
      originalFilesById,
    });
    fs.writeFileSync(zipOut, bundle.zipBytes);
    outputs['zip'] = {
      path: zipOut,
      bytes: bundle.zipBytes.length,
      pages: bundle.pdfPageCount,
      entries: bundle.entries.map((e) => e.zipPath),
    };
  }

  if (args.flags['json']) {
    console.log(
      JSON.stringify(
        {
          selectedInvoices: finalAudit.selectedInvoiceCount,
          selectedItineraries: finalAudit.selectedItineraryCount,
          selectedTotalCents: finalAudit.selectedTotalCents,
          selectedTotalFormatted: formatCNY(finalAudit.selectedTotalCents),
          outputs,
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log(
    `✓ Exported ${finalAudit.selectedInvoiceCount} invoices (${formatCNY(finalAudit.selectedTotalCents)}):`,
  );
  for (const [kind, info] of Object.entries(outputs)) {
    const extra =
      kind === 'zip' && info.entries
        ? `, ${info.entries.length} files (${info.pages} A4 pages)`
        : info.pages
          ? `, ${info.pages} A4 pages`
          : '';
    console.log(`  • ${kind.toUpperCase()}: ${info.path} (${info.bytes.toLocaleString()} bytes${extra})`);
  }
  return 0;
}

function cmdPack(
  args: ParsedArgs,
  preloaded?: {
    records: InvoiceRecord[];
    originalFilesById: Map<string, OriginalVoucherSource>;
    errors: Array<{ file: string; error: string }>;
  },
): number {
  if (args.positionals.length === 0) {
    console.error('Error: Please provide at least one invoice file or directory to pack.');
    return 1;
  }
  if (typeof args.flags['zip'] !== 'string') {
    const fallbackOut =
      typeof args.flags['out'] === 'string'
        ? args.flags['out']
        : typeof args.flags['o'] === 'string'
          ? args.flags['o']
          : './fapiaodesk-reimbursement-bundle.zip';
    args.flags['zip'] = fallbackOut;
  }
  return cmdExport(args, preloaded);
}

function cmdLedger(args: ParsedArgs): number {
  const sub = args.positionals[0] ?? 'list';
  const ledgerPath =
    typeof args.flags['ledger'] === 'string' ? path.resolve(args.flags['ledger']) : defaultLedgerPath();

  if (sub === 'list') {
    const entries = loadLedger(ledgerPath);
    if (args.flags['json']) {
      console.log(JSON.stringify({ ledgerPath, count: entries.length, entries }, null, 2));
      return 0;
    }
    console.log(`Ledger: ${ledgerPath} (${entries.length} claimed invoices)`);
    for (const e of entries) {
      console.log(
        `  ${e.invoiceNumber.padEnd(20)}  ${e.claimedAt}  ${formatCNY(e.totalAmountCents).padStart(10)}  [${e.batchName}]  ${e.sellerName}`,
      );
    }
    return 0;
  }

  if (sub === 'clear') {
    saveLedger(ledgerPath, []);
    console.log(`✓ Cleared ledger at ${ledgerPath}`);
    return 0;
  }

  if (sub === 'import') {
    const src = args.positionals[1];
    if (!src) {
      console.error('Usage: fapiaodesk ledger import <json-file> [--ledger <path>]');
      return 1;
    }
    const existing = loadLedger(ledgerPath);
    const incoming = loadLedger(path.resolve(src));
    const merged = mergeLedgerEntries(existing, incoming);
    saveLedger(ledgerPath, merged);
    console.log(`✓ Merged ${incoming.length} entries -> ${merged.length} total in ${ledgerPath}`);
    return 0;
  }

  if (sub === 'export') {
    const dst = args.positionals[1];
    if (!dst) {
      console.error('Usage: fapiaodesk ledger export <out-file> [--ledger <path>]');
      return 1;
    }
    const entries = loadLedger(ledgerPath);
    saveLedger(path.resolve(dst), entries);
    console.log(`✓ Exported ${entries.length} ledger entries to ${dst}`);
    return 0;
  }

  console.error(`Unknown ledger subcommand: ${sub}. Use list | clear | import | export.`);
  return 1;
}

function cmdQr(args: ParsedArgs): number {
  if (args.positionals.length === 0) {
    console.error('Error: Provide a Chinese invoice QR string or path to a .qr/.txt file.');
    return 1;
  }

  const s = makeStyler(useAnsi(args.flags));
  const ledgerPath =
    typeof args.flags['ledger'] === 'string' ? path.resolve(args.flags['ledger']) : defaultLedgerPath();
  const ledger = loadLedger(ledgerPath);
  const profile = buildProfileFromFlags(args.flags);

  const rawChunks: string[] = [];
  for (const input of args.positionals) {
    const resolved = path.resolve(input);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      rawChunks.push(fs.readFileSync(resolved, 'utf-8'));
    } else {
      rawChunks.push(input);
    }
  }

  const batch = parseQrBatch(rawChunks.join('\n'), {
    buyerName: profile.companyName,
    buyerTaxId: profile.taxId,
    taxRate: typeof args.flags['tax-rate'] === 'string' ? args.flags['tax-rate'] : undefined,
    sellerName: typeof args.flags['seller'] === 'string' ? args.flags['seller'] : undefined,
  });

  const audit = auditBatch(batch.records, {
    companyProfile: profile,
    historyLedger: ledger,
  });

  for (const r of batch.records) {
    if (audit.blockerDocIds.has(r.id)) r.selected = false;
  }
  const cleanAudit = auditBatch(batch.records, {
    companyProfile: profile,
    historyLedger: ledger,
  });

  let committedCount = 0;
  if (typeof args.flags['commit'] === 'string' && args.flags['commit'].trim()) {
    const entries = createLedgerEntriesFromBatch(batch.records, args.flags['commit'].trim());
    saveLedger(ledgerPath, mergeLedgerEntries(ledger, entries));
    committedCount = entries.length;
  }

  if (args.flags['json']) {
    console.log(
      JSON.stringify(
        {
          successCount: batch.successCount,
          errorCount: batch.errorCount,
          errors: batch.items
            .filter((i) => !i.ok)
            .map((i) => ({ lineNumber: i.lineNumber, raw: i.raw, error: i.error })),
          summary: {
            selectedInvoices: cleanAudit.selectedInvoiceCount,
            selectedTotalCents: cleanAudit.selectedTotalCents,
            selectedTotalFormatted: formatCNY(cleanAudit.selectedTotalCents),
            blockers: cleanAudit.blockerCount,
            warnings: cleanAudit.warningCount,
            committedCount,
          },
          issues: cleanAudit.issues,
          records: batch.records,
        },
        null,
        2,
      ),
    );
    return batch.errorCount > 0 && batch.successCount === 0
      ? 1
      : args.flags['fail-on-blocker'] && cleanAudit.blockerCount > 0
        ? 2
        : 0;
  }

  console.log(
    s.bold(
      `\nFapiaoDesk QR Importer — ${batch.successCount} parsed, ${batch.errorCount} failed`,
    ),
  );
  for (const item of batch.items) {
    if (!item.ok || !item.record) {
      console.log(s.red(`  [ERR L${item.lineNumber}] ${item.error}`));
      continue;
    }
    const r = item.record;
    const issues = cleanAudit.issuesByDocId[r.id] ?? [];
    const blocked = issues.some((i) => i.severity === 'blocker');
    const tag = blocked ? s.red('[BLOCKER]') : s.green('[QR OK]  ');
    console.log(
      `  ${tag} ${r.invoiceNumber.padEnd(20)}  ${r.issueDate}  ${formatCNY(r.totalAmountCents).padStart(10)}  ${r.sellerName}`,
    );
    for (const iss of issues) {
      console.log(`    ${iss.severity === 'blocker' ? s.red('✖') : s.yellow('▲')} ${iss.titleZh}: ${iss.detailZh}`);
    }
  }
  if (committedCount > 0) {
    console.log(s.green(`✓ Committed ${committedCount} QR invoices to ${ledgerPath}`));
  }

  return batch.errorCount > 0 && batch.successCount === 0
    ? 1
    : args.flags['fail-on-blocker'] && cleanAudit.blockerCount > 0
      ? 2
      : 0;
}

export function runCli(argv: string[]): number {
  const args = parseArgv(argv);
  if (args.flags['version'] || args.flags['v']) {
    console.log(VERSION);
    return 0;
  }
  if (!args.command || args.command === 'help' || args.flags['help'] || args.flags['h']) {
    printHelp();
    return 0;
  }

  try {
    switch (args.command) {
      case 'demo':
        return cmdDemo(args);
      case 'scan':
        return cmdScan(args);
      case 'qr':
        return cmdQr(args);
      case 'match':
        return cmdMatch(args);
      case 'export':
        return cmdExport(args);
      case 'pack':
        return cmdPack(args);
      case 'ledger':
        return cmdLedger(args);
      default:
        console.error(`Unknown command: ${args.command}`);
        printHelp();
        return 1;
    }
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 1;
  }
}

export async function runCliAsync(argv: string[]): Promise<number> {
  const args = parseArgv(argv);
  if (args.flags['version'] || args.flags['v']) {
    console.log(VERSION);
    return 0;
  }
  if (!args.command || args.command === 'help' || args.flags['help'] || args.flags['h']) {
    printHelp();
    return 0;
  }

  try {
    switch (args.command) {
      case 'demo':
        return cmdDemo(args);
      case 'scan': {
        if (args.positionals.length === 0) return cmdScan(args);
        const preloaded = await loadRecordsFromPathsAsync(args.positionals);
        return cmdScan(args, preloaded);
      }
      case 'qr':
        return cmdQr(args);
      case 'match': {
        if (args.positionals.length === 0 || typeof args.flags['cap'] !== 'string') {
          return cmdMatch(args);
        }
        const preloaded = await loadRecordsFromPathsAsync(args.positionals);
        return cmdMatch(args, preloaded);
      }
      case 'export': {
        if (args.positionals.length === 0) return cmdExport(args);
        const hasOut =
          typeof args.flags['xlsx'] === 'string' ||
          typeof args.flags['csv'] === 'string' ||
          typeof args.flags['pdf'] === 'string' ||
          typeof args.flags['cover-html'] === 'string' ||
          typeof args.flags['cover-pdf'] === 'string' ||
          typeof args.flags['zip'] === 'string';
        if (!hasOut) return cmdExport(args);
        const preloaded = await loadRecordsFromPathsAsync(args.positionals);
        return cmdExport(args, preloaded);
      }
      case 'pack': {
        if (args.positionals.length === 0) return cmdPack(args);
        const preloaded = await loadRecordsFromPathsAsync(args.positionals);
        return cmdPack(args, preloaded);
      }
      case 'ledger':
        return cmdLedger(args);
      default:
        console.error(`Unknown command: ${args.command}`);
        printHelp();
        return 1;
    }
  } catch (err) {
    console.error(`Error: ${(err as Error).message}`);
    return 1;
  }
}

// Run only when invoked directly as CLI binary (never when imported in tests)
function isDirectExecution(): boolean {
  if (typeof process === 'undefined' || !process.argv[1]) return false;
  try {
    const argvPath = fs.realpathSync(path.resolve(process.argv[1]));
    const selfPath = fs.realpathSync(fileURLToPath(import.meta.url));
    return argvPath === selfPath;
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  runCliAsync(process.argv.slice(2))
    .then((exitCode) => process.exit(exitCode))
    .catch((err) => {
      console.error(`Error: ${(err as Error).message}`);
      process.exit(1);
    });
}
