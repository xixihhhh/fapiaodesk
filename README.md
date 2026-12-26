<div align="center">

<img src="docs/assets/demo.gif" alt="FapiaoDesk v0.2.0 Live Demo — Cross-Month Duplicate Blocker, Multi-Company Tax-ID Switcher, QR Quick-Import, Exact DP Budget Matcher & A4 Imposition" width="100%" />

# FapiaoDesk (报销台)

**100% Local-First Offline Chinese Digital Invoice (`数电票` XML / OFD / PDF / QR) & Ride-Hailing Itinerary Reimbursement Workbench**

*Installable Offline PWA · Multi-Company Tax-ID Switcher · Invoice QR Quick-Importer · Cross-Month 20-Digit Duplicate-Claim Blocker · Exact Integer-Cent DP Budget Matcher · Lossless A4 Imposition & Finance Excel Export*

**Free, Zero-Upload, MIT-Licensed Alternative to WPS 发票助手 / 扫描全能王**

[![Live Offline PWA Studio](https://img.shields.io/badge/Live_Offline_PWA-xixihhhh.github.io%2Ffapiaodesk-15803D?style=flat-square)](https://xixihhhh.github.io/fapiaodesk/)
[![CI](https://img.shields.io/github/actions/workflow/status/xixihhhh/fapiaodesk/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xixihhhh/fapiaodesk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xixihhhh/fapiaodesk?style=flat-square&color=C81E1E)](https://github.com/xixihhhh/fapiaodesk/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0C0C0E?style=flat-square)](LICENSE)

[**简体中文文档 (Chinese)**](README.zh-CN.md) · [**Launch Offline PWA Studio →**](https://xixihhhh.github.io/fapiaodesk/) · [**CLI Quick Start**](#-cli-usage-npx-fapiaodesk)

</div>

---

## Why FapiaoDesk?

Monthly expense reimbursement in China means wrestling with dozens of **数电票** (`XML`, `OFD`, `PDF`, and scanned **QR strings**) plus **DiDi / Amap / 12306** itineraries — where commercial tools like WPS 发票助手 or CamScanner lock basic features behind subscriptions **and upload sensitive corporate tax IDs, travel routes, and expense logs to cloud servers**.

**FapiaoDesk v0.2.0** runs **100% locally** as an **Installable Offline Desktop PWA** or **Node.js CLI** with **zero network uploads** and **zero floating-point rounding drift**:

| Capability | FapiaoDesk v0.2.0 (Free · MIT) | Commercial Invoice Apps |
| :--- | :--- | :--- |
| **Privacy & Offline PWA** | **100% Local Offline PWA** (Cache-first Service Worker, zero upload) | Cloud OCR / server storage |
| **数电票 XML + OFD (`GB/T 33190`) + PDF + QR** | Pure-TS deterministic parsers + barcode scanner QR quick-importer | Often paid / OFD paywalled |
| **Multi-Company Tax-ID Switcher** | Save multiple corporate entities & 1-click switch with instant re-audit | Single entity / manual edits |
| **Cross-Month 20-Digit Duplicate Blocker** | Local ledger cites exact past batch & date + v2 JSON Backup/Restore | Limited or subscription |
| **Exact Budget Matcher (凑额器)** | `<2ms` Integer-Cent DP / Meet-in-the-Middle Top-3 optimal combos | Manual calculator trial-and-error |
| **DiDi / Amap Itinerary Auto-Pairing** | Auto-binds by exact cent + keeps adjacent on same A4 sheet | Manual PDF merging |
| **Lossless A4 2-Up / 4-Up Imposition** | 15mm binding margin, cut lines, zero red-seal clipping | Clipped red seals / watermarked |
| **Finance Excel (`.xlsx`) & CSV Export** | 3-sheet `.xlsx` with `=SUM`/`=SUMIF` + text-safe 20-digit `#` | Scientific notation `2.51E+19` bugs |
| **Automation CLI (`npx fapiaodesk`)** | Full pipeline (`scan`, `qr`, `match`, `export`, `ledger`) | None |

---

## What's New in v0.2.0

- **True Offline Installable Desktop PWA**: Bespoke icons (`192x192` / `512x512`), `manifest.webmanifest`, versioned cache-first Service Worker (`sw.js`), and a 1-click **Install Offline App** header button — works completely disconnected from the internet.
- **Multi-Company Buyer Tax-ID Profile Switcher**: Save, add, edit, delete, and 1-click switch between HQ, subsidiary, or client company tax IDs (`18-char Unified Social Credit Code` + optional default budget cap). Switching entities immediately re-runs buyer compliance audits across all loaded invoices.
- **Chinese Invoice QR-String / Quick-Scan Importer**: Paste one or dozens of official Chinese VAT / 数电票 QR strings (`01,32,,<20-digit>,<amount>,<YYYYMMDD>,,<crc>` or legacy 10/12-digit code + 8-digit number) from any barcode scanner or WeChat scan, with strict Gregorian date validation, 4-hex CRC validation, optional inline metadata (`| 销方=... | 税率=6%`), and full CLI `fapiaodesk qr` support.
- **Claim History & Profiles JSON Backup / Restore**: Export a versioned `fapiaodesk-backup` v2 JSON snapshot (claim ledger + all saved company profiles) and restore on any device with strict schema validation and **Duplicate-Safe Merge** or **Full Replace** modes (backward-compatible with v0.1 ledger exports).

---

## Live Offline PWA Studio

Open [**https://xixihhhh.github.io/fapiaodesk/**](https://xixihhhh.github.io/fapiaodesk/) directly in any modern browser (or click **Install Offline App** to install locally) — no account, no server upload.

- **Built-in 1-Click December Demo Batch**: Auto-loaded on first visit, parsing **16 genuine binary/text files** in RAM — 12 数电票 (`XML` / `OFD` / `PDF`), 2 DiDi/Amap itineraries, 1 cross-month duplicate invoice (already claimed in November), and 1 wrong buyer tax-ID invoice.
- **Bilingual 简体中文 (Default) / English UI** + **Warm Alabaster Paper / Archival Obsidian Dark Mode**.

### Workbench: Cross-Month Duplicate Blocker, DP Budget Matcher & Live A4 Preview
<img src="docs/assets/workbench-light.png" alt="FapiaoDesk Archival Alabaster Light Studio" width="100%" />

### Lossless A4 Imposition Studio (Paired DiDi Invoice + Itinerary, 15mm Binding Margin & Cut Lines)
<img src="docs/assets/imposition-studio.png" alt="FapiaoDesk A4 2-Up Imposition Studio" width="100%" />

### Obsidian Dark Mode + English UI (Exact ¥1,500.00 DP Combo Applied)
<img src="docs/assets/workbench-dark-en.png" alt="FapiaoDesk Obsidian Dark Mode English UI" width="100%" />

---

## Core Deterministic Engine (`src/engine/`)

Zero LLM guesswork, zero `0.1 + 0.2 = 0.30000000000000004` bugs — every monetary figure is stored strictly as integer **cents (`分`)**:

1. **Multi-Format Parsers (`src/engine/parsers.ts`, `src/engine/qr-parser.ts`)**
   - **STA 数电票 XML**: Extracts 20-digit `InvoiceNumber`, `IssueTime`, `SellerInformation`, `BuyerInformation`, `IssuItemInformation`, `TotalAmWithoutTax`, `TotalTaxAm`, `TotalTax-includedAmount`, and classifies into 6 finance categories (`dining`, `transport`, `lodging`, `office`, `telecom`, `other`). Supports UTF-8 BOM, GB18030/GBK, CDATA, XML entities, and legacy ERP tags.
   - **GB/T 33190-2016 OFD**: Pure-JS ZIP extraction (`fflate`) reading embedded `Attachs/*.xml`, `OFD.xml`/`Document.xml` `<ofd:CustomData>`, and page `<ofd:TextCode>` fallbacks.
   - **PDF Invoice & Itinerary Parser**: Decompresses `/FlateDecode` streams, decodes `ToUnicode` CMap (`beginbfchar`/`beginbfrange`) and UTF-16BE hex strings, and extracts structured routes & totals from **DiDi (滴滴出行)**, **Amap (高德打车)**, **Caocao**, and **12306** itineraries.
   - **Chinese VAT / 数电票 QR Parser**: Validates `01,<type>,<code>,<number>,<amount>,<YYYYMMDD>,<checkCode>,<crc>` across 20-digit 数电票 and legacy 10/12+8 invoices, multi-line batch paste, leap-year calendar validation, exact cent tax breakdown, and 4-hex CRC checks.
2. **Multi-Company Profiles & Backup (`src/engine/profiles.ts`, `src/engine/backup.ts`)**
   - Full CRUD & 18-char Unified Social Credit Code validation for multiple corporate buyer entities with instant re-audit on switch.
   - Versioned `fapiaodesk-backup` v2 serializer, strict validator, and duplicate-safe merge/replace restorer (backward-compatible with v1 ledgers).
3. **Cross-Month Duplicate Blocker & Auditor (`src/engine/dedup.ts`)**
   - Keys every invoice by canonical 20-digit `EINV:<20-digit>` or legacy `LEGACY:<code>:<number>`.
   - Detects: **In-Batch Duplicates**, **Cross-Month Ledger Duplicates** (citing exact past batch & claim date), **Buyer Tax ID Mismatch**, **Consecutive-Number Split Suspects**, **Orphaned Itineraries**, **Pre-Tax + Tax Math Mismatches**, **Negative Red-Ink Credit Notes**, and **Stale Invoice Dates**.
4. **Dynamic Programming Budget Matcher (`src/engine/knapsack.ts`)**
   - Exact integer-cent **Meet-in-the-Middle** (`N ≤ 24`), **GCD-Compressed Exact DP** (`N ≤ 120`), and **Branch-and-Bound** solver returning the **Top-3 optimal invoice subsets** in `< 2ms`.
5. **DiDi / Train Itinerary Auto-Pairing & Lossless A4 Imposition (`src/engine/pairing.ts`, `src/engine/imposition.ts`, `src/engine/export.ts`)**
   - 1-to-1 optimal bipartite matching without double-counting totals; paired itineraries stay adjacent on the same A4 sheet.
   - Shared millimeter geometry between the live SVG preview and the pure-TS **multi-page PDF 1.4 writer** (Type0 CJK CIDFont `STSong-Light` + `UniGB-UCS2-H`, vector vermilion oval seal, 15mm binding margin with 3 punch holes, dashed cut lines, and optional Page 1 Cover Sheet with PBOC Chinese Uppercase `人民币大写`).
   - Pure-JS **3-sheet OOXML `.xlsx`** (`报销明细`, `分类汇总`, `行程与审计`) with live `=SUM`, `=COUNTIF`, and `=SUMIF` formulas, explicit string storage for 20-digit invoice numbers, plus UTF-8 BOM `.csv`.

---

## CLI Usage (`npx fapiaodesk`)

Requires **Node.js >= 20**.

```bash
# Install globally or run directly via npx / local build
npm install -g fapiaodesk

# 1. Generate the realistic 16-file December demo batch on disk
fapiaodesk demo ./dec-invoices

# 2. Scan folder, verify company tax ID, block cross-month duplicates (exit code 2 on blockers in CI)
fapiaodesk scan ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --fail-on-blocker

# 3. Quick-import official Chinese invoice QR strings (inline or from a .qr/.txt file)
fapiaodesk qr "01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店 | 税率=6%" \
  --buyer-tax-id 91110108MA01FAPIAO

# 4. Run exact DP budget matcher for a ¥1,500.00 quota cap (shows Top-3 optimal combos)
fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 5. Export 3-sheet Finance Excel (.xlsx), UTF-8 BOM CSV, and printable 2-Up A4 PDF
fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/dec-report.xlsx \
  --csv ./out/dec-report.csv \
  --pdf ./out/dec-a4-print.pdf

# 6. Archive cleared invoices & import/export ledger backups
fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025-12 Travel Claim"
fapiaodesk ledger list
```

---

## Programmatic TypeScript API

```ts
import {
  parseDocumentBytes,
  parseQrBatch,
  pairItineraries,
  auditBatch,
  matchBudget,
  createDefaultProfileStore,
  switchActiveProfile,
  getActiveProfile,
  serializeBackup,
  validateAndParseBackup,
  restoreBackup,
  exportFinanceXlsx,
  exportImposedA4Pdf,
  DEFAULT_IMPOSITION_CONFIG,
} from 'fapiaodesk';

const store = switchActiveProfile(createDefaultProfileStore(), 'profile-bj-hq');
const companyProfile = getActiveProfile(store);

const { record } = parseDocumentBytes(xmlOrOfdOrPdfBytes, 'invoice.ofd');
const qr = parseQrBatch('01,32,,25121100000097531024,248.00,20251220,,A7C4', {
  buyerName: companyProfile.companyName,
  buyerTaxId: companyProfile.taxId,
  taxRate: '6%',
});
const records = [record, ...qr.records];

const pairing = pairItineraries(records);
const audit = auditBatch(records, { companyProfile, historyLedger: [], pairing });
const best = matchBudget(records, {
  capCents: 150000, // ¥1,500.00 in exact integer cents
  mode: 'max-under',
  excludeDocIds: audit.blockerDocIds,
});

const backupJson = serializeBackup({ ledger: [], profileStore: store });
const parsed = validateAndParseBackup(backupJson);
if (parsed.ok) {
  restoreBackup({ currentLedger: [], currentProfileStore: store, incoming: parsed.backup, mode: 'merge' });
}

const xlsxBytes = exportFinanceXlsx({ records, companyProfile, auditReport: audit, pairing });
const { pdfBytes } = exportImposedA4Pdf(
  { records, companyProfile, auditReport: audit, pairing },
  DEFAULT_IMPOSITION_CONFIG,
);
```

---

## Keyboard Shortcuts (Web Studio)

| Key | Action |
| :---: | :--- |
| `1` / `2` / `3` / `4` | Switch between Ledger, DP Matcher, A4 Imposition, and Claim History & Backup |
| `Q` | Open Chinese Invoice QR-String Quick Importer |
| `D` | Load realistic 16-file December demo batch |
| `M` | Apply `#1` optimal DP budget combination |
| `N` | Open Manual Invoice Entry modal |
| `E` / `P` | Export Finance `.xlsx` / Export A4 Imposed `.pdf` |
| `T` / `L` | Toggle Alabaster Light / Obsidian Dark · Toggle 简体中文 / English |
| `?` | Open Keyboard Shortcuts overlay |

---

## Local Development & Verification

```bash
git clone https://github.com/xixihhhh/fapiaodesk.git
cd fapiaodesk
npm ci
npm run typecheck   # Strict TypeScript check across engine, CLI & Web Studio
npm run build       # Builds dist/ (CLI + ESM lib) & docs/ (Offline PWA Web Studio + sw.js)
npm test            # Runs 68 Vitest unit & end-to-end tests
npm run dev         # Starts local Vite dev server
```

## License

[MIT](LICENSE) © 2026 xixihhhh
