<div align="center">

<img src="docs/assets/demo.gif" alt="FapiaoDesk v0.4.0 Live Demo — 1-Click Finance ZIP Bundle, Enterprise Policy Engine, Real CJK PDF Extraction, Invoice Screenshot QR Scanner, Cross-Month Duplicate Blocker, DP Budget Matcher & A4 Imposition" width="100%" />

# FapiaoDesk (报销台)

**100% Local-First Offline Chinese Digital Invoice (`数电票` XML / OFD / PDF / Screenshot QR) & Ride-Hailing Itinerary Reimbursement Workbench**

*1-Click Finance Reimbursement Bundle (`.zip`) · Enterprise Reimbursement Policy Engine · Real CJK PDF Extraction (`pdfjs-dist`) & Encrypted PDF Unlock · Clipboard `Ctrl+V` QR Scanner · Browser network activity · Cross-Month 20-Digit Duplicate Blocker · Exact DP Budget Matcher · Lossless A4 Imposition & Finance Excel Export*

**Free, Zero-Upload, MIT-Licensed Alternative to WPS 发票助手 / 扫描全能王**

[![Live Offline PWA Studio](https://img.shields.io/badge/Live_Offline_PWA-xixihhhh.github.io%2Ffapiaodesk-15803D?style=flat-square)](https://xixihhhh.github.io/fapiaodesk/)
[![CI](https://img.shields.io/github/actions/workflow/status/xixihhhh/fapiaodesk/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xixihhhh/fapiaodesk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xixihhhh/fapiaodesk?style=flat-square&color=C81E1E)](https://github.com/xixihhhh/fapiaodesk/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0C0C0E?style=flat-square)](LICENSE)

[**简体中文文档 (Chinese)**](README.zh-CN.md) · [**Launch Offline PWA Studio →**](https://xixihhhh.github.io/fapiaodesk/) · [**CLI Quick Start**](#cli-usage-zero-404-npx)

</div>

---

## Why FapiaoDesk?

Monthly expense reimbursement in China means wrestling with dozens of **数电票** (`XML`, `OFD`, compressed CIDFont `PDF`, and WeChat **invoice screenshots / QR photos**) plus **DiDi / Amap / 12306** itineraries — where commercial tools like WPS 发票助手 or CamScanner lock basic features behind subscriptions **and upload sensitive corporate tax IDs, travel routes, and expense logs to cloud servers**.

**FapiaoDesk v0.5.0** runs **100% locally** as an **Installable Offline PWA (Desktop & Mobile)** or **Node.js CLI** with **zero network uploads** and **zero floating-point rounding drift**:

| Capability | FapiaoDesk v0.5.0 (Free · MIT) | Commercial Invoice Apps |
| :--- | :--- | :--- |
| **1-Click Finance Bundle (`.zip`)** | Single ZIP with optional `00_报销粘贴单.html` + `01_报销明细汇总.xlsx` + `02_A4省纸排版打印.pdf` + `03_原始发票凭证/` cleanly renamed | Manual zipping & renaming |
| **Enterprise Policy Engine** | Presets (`Standard / Strict / Custom`): cross-year blocker, stale days, dining/transport/lodging caps, tax-ID gate | Enterprise-only / SaaS |
| **Browser network activity** | Observed external resource count | Cloud OCR / server storage |
| **Real CJK PDF (`pdfjs-dist`) + XML + OFD** | Bundled local worker + Chinese GB CMaps (0 CDN) + STA XML & GB/T 33190 OFD | Often paid / OFD paywalled |
| **Direct Invoice Screenshot QR Scanner** | Drop PNG/JPG/WebP WeChat invoice screenshot → local `BarcodeDetector` + `jsqr` | Cloud QR / OCR upload |
| **Auto Browser Language & 390px Mobile UX** | `?lang` → `localStorage` → `navigator.language` + 1-hand bottom-tab mobile nav | Desktop-only or paywalled app |
| **Multi-Company Tax-ID Switcher** | Save multiple corporate entities & 1-click switch with instant re-audit | Single entity / manual edits |
| **Cross-Month 20-Digit Duplicate Blocker** | Local ledger cites exact past batch & date + v2 JSON Backup/Restore | Limited or subscription |
| **Exact Budget Matcher (凑额器)** | `<2ms` Integer-Cent DP / Meet-in-the-Middle Top-3 optimal combos | Manual calculator trial-and-error |
| **DiDi / Amap Itinerary Auto-Pairing** | Auto-binds by exact cent + keeps adjacent on same A4 sheet | Manual PDF merging |
| **Lossless A4 2-Up / 4-Up Imposition** | 15mm binding margin, cut lines, zero red-seal clipping | Clipped red seals / watermarked |
| **Finance Excel (`.xlsx`) & CSV Export** | 3-sheet `.xlsx` with `=SUM`/`=SUMIF` + text-safe 20-digit `#` | Scientific notation `2.51E+19` bugs |
| **Zero-404 Automation CLI** | Run directly from GitHub Release tarball (`scan`, `qr`, `match`, `export`, `ledger`) | None |

---

## Rail tickets, air travel and printable covers in v0.5.0

Import 12306 railway e-tickets and civil aviation electronic itineraries in XML/XBRL or searchable PDF. Open **Ticket details** to check the passenger, travel dates, route, train or flight numbers, fare and fees. The first import replaces the example batch. Set your buyer, department and claimant in the company profile before printing.

The same invoice or ticket number is checked against this batch and the archived ledger. Refunded and void tickets are blocked. The budget matcher and the three-sheet workbook use integer cents. The [four synthetic files](tests/fixtures/travel) represent two trips worth **¥1,234.56**. Run this example from a checkout.

```bash
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz \
  fapiaodesk export ./tests/fixtures/travel --cap 1234.56 \
  --claimant 陆小样 --department 产品组 --batch-date 2026-12-27 \
  --cover-html ./out/cover.html --cover-pdf ./out/cover.pdf \
  --xlsx ./out/report.xlsx --pdf ./out/packet.pdf --zip ./out/reimbursement.zip
```

In A4 settings, export a separate PDF or offline HTML sheet with a 15 mm binding margin. The default ZIP includes the HTML, a cover as the first page of the imposed PDF, Excel and the selected originals. Deselect the cover or pass `--no-cover` to omit both cover copies. The travel print layout is a summary. Keep the original vouchers and create the ZIP in the same browser session for the original bytes.

**Review before submitting.** This parser reads text, so image-only scans and unfamiliar layouts can require manual entry. The workbook records the source of VAT. If VAT is missing, the domestic estimate uses 9/109 of rail fare or flight fare plus fuel, rounded once to cents. It excludes the airport fund and other fees. Confirm the printed VAT and eligibility with finance. See the [electronic voucher data standards](https://kjs.mof.gov.cn/zt/kuaijixinxihuajianshe/dzpzkjsjbzshsd/sjbz/202505/t20250519_3964020.htm) and [tax authority guidance](https://zhejiang.chinatax.gov.cn/art/2026/2/3/art_8409_84413.html).

## What's New in v0.4.0

- **1-Click "Finance Reimbursement Bundle (`.zip`)" (`src/engine/reimbursement-zip.ts`)**: Generate a single HR/Finance-ready `.zip` archive in browser RAM or CLI (`fapiaodesk pack --zip ...`) containing `01_报销明细汇总.xlsx`, `02_A4省纸排版打印.pdf`, and `03_原始发票凭证/` with every selected original invoice/itinerary auto-renamed to `YYYY-MM-DD_<类别>_¥<金额>_<销方简称>.<ext>` (UTF-8 sanitized & deduplicated).
- **Enterprise Reimbursement Policy Engine (`src/engine/policy.ts`)**: Configurable pure-local compliance rules with 3 presets (**Standard / Strict Finance / Custom**, persisted locally in `localStorage`) checking **cross-year invoices**, **stale/expired age limits (90/180 days)**, **dining · transport · lodging single-item & daily caps**, and **missing or personal buyer tax IDs** — integrated into both the Web Studio risk panel and CLI (`--policy strict`).
- **Global `Ctrl+V / Cmd+V` QR Screenshot Paste & Encrypted PDF Local Unlock**: Paste WeChat/Alipay invoice QR screenshots anywhere on the workbench, and unlock password-protected PDF invoices locally in RAM via inline unlock modal (passwords never leave memory or persist).
- **In-App WebView Guard, PWA `file_handlers` & Safe-Area Support**: Guides WeChat/XHS/QQ/Weibo/Lark WebView users to open in system browser, accepts OS-launched `.pdf/.ofd/.xml` files via `window.launchQueue`, and supports notched mobile safe areas (`viewport-fit=cover`).

---

## Live Offline PWA Studio

Open [**https://xixihhhh.github.io/fapiaodesk/**](https://xixihhhh.github.io/fapiaodesk/) directly in any desktop or mobile browser (or click **Install Offline App** to install locally) — no account, no server upload.

- **Built-in 1-Click December Demo Batch**: Auto-loaded on first visit, parsing **16 genuine binary/text files** in RAM — 12 数电票 (`XML` / `OFD` / `PDF`), 2 DiDi/Amap itineraries, 1 cross-month duplicate invoice (already claimed in November), and 1 wrong buyer tax-ID invoice.
- **Auto-Detected Bilingual 简体中文 / English UI** + **Warm Alabaster Paper / Archival Obsidian Dark Mode**.

### Workbench: Cross-Month Duplicate Blocker, DP Budget Matcher & Live A4 Preview
<img src="docs/assets/workbench-light.png" alt="FapiaoDesk Archival Alabaster Light Studio" width="100%" />

### Lossless A4 Imposition Studio (Paired DiDi Invoice + Itinerary, 15mm Binding Margin & Cut Lines)
<img src="docs/assets/imposition-studio.png" alt="FapiaoDesk A4 2-Up Imposition Studio" width="100%" />

### Obsidian Dark Mode + English UI (Exact ¥1,500.00 DP Combo Applied)
<img src="docs/assets/workbench-dark-en.png" alt="FapiaoDesk Obsidian Dark Mode English UI" width="100%" />

---

## Core Deterministic Engine (`src/engine/`)

Zero LLM guesswork, zero `0.1 + 0.2 = 0.30000000000000004` bugs — every monetary figure is stored strictly as integer **cents (`分`)**:

1. **Multi-Format Parsers (`src/engine/parsers.ts`, `src/engine/pdf-text.ts`, `src/engine/qr-parser.ts`, `src/engine/qr-image.ts`)**
   - **STA 数电票 XML**: Extracts 20-digit `InvoiceNumber`, `IssueTime`, `SellerInformation`, `BuyerInformation`, `IssuItemInformation`, `TotalAmWithoutTax`, `TotalTaxAm`, `TotalTax-includedAmount`, and classifies into 6 finance categories (`dining`, `transport`, `lodging`, `office`, `telecom`, `other`).
   - **GB/T 33190-2016 OFD**: Pure-JS ZIP extraction (`fflate`) reading embedded `Attachs/*.xml`, `OFD.xml`/`Document.xml` `<ofd:CustomData>`, and page `<ofd:TextCode>` fallbacks.
   - **Real CJK PDF Extractor (`pdfjs-dist`)**: Extracts positioned text runs (`str`, `transform`), clusters by Y-coordinate into clean multi-column reading lines using locally bundled worker & GB CMaps (zero CDN), with automatic fallback to pure-TS `/FlateDecode` + `ToUnicode` CMap decoding.
   - **Invoice Screenshot / Photo QR Decoder (`jsqr` + `BarcodeDetector`)**: Scans PNG/JPEG/WebP invoice images in RAM (full frame + STA top-left QR quadrant + 2x downsampled photo pass) and parses official Chinese invoice QR payloads (`01,<type>,<code>,<number>,<amount>,<YYYYMMDD>,<checkCode>,<crc>`).
2. **Browser network activity, Multi-Company Profiles & Backup (`src/engine/privacy-audit.ts`, `src/engine/profiles.ts`, `src/engine/backup.ts`)**
   - The network panel counts cross-origin resources observed by the browser. It cannot measure upload bytes. Files are processed locally.
   - Full CRUD & 18-char Unified Social Credit Code validation for multiple corporate buyer entities with instant re-audit on switch, plus versioned `fapiaodesk-backup` v2 JSON export & merge/replace restore.
3. **Cross-Month Duplicate Blocker & Auditor (`src/engine/dedup.ts`)**
   - Keys every invoice by canonical 20-digit `EINV:<20-digit>` or legacy `LEGACY:<code>:<number>`.
   - Detects in-batch & cross-month duplicates, buyer tax-ID mismatches, consecutive-number split suspects, orphaned itineraries, pre-tax + VAT math mismatches, red-ink credit notes, and stale dates.
4. **Dynamic Programming Budget Matcher (`src/engine/knapsack.ts`)**
   - Exact integer-cent **Meet-in-the-Middle** (`N ≤ 24`), **GCD-Compressed Exact DP** (`N ≤ 120`), and **Branch-and-Bound** solver returning the **Top-3 optimal invoice subsets** in `< 2ms`.
5. **DiDi / Train Itinerary Auto-Pairing, Lossless A4 Imposition & Excel Export (`src/engine/pairing.ts`, `src/engine/imposition.ts`, `src/engine/export.ts`)**
   - 1-to-1 optimal bipartite matching without double-counting totals; paired itineraries stay adjacent on the same A4 sheet.
   - Shared millimeter geometry between the live SVG preview and pure-TS multi-page PDF 1.4 writer + 3-sheet OOXML `.xlsx` (`=SUM`, `=COUNTIF`, `=SUMIF`, text-safe 20-digit invoice numbers) + UTF-8 BOM `.csv`.

---

## CLI Usage (Zero-404 `npx`)

Requires **Node.js >= 20**. Run directly from the verified GitHub Release tarball (zero npm registry 404s):

```bash
# Run --help directly without installing anything globally
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk --help

# 1. Generate the realistic 16-file December demo batch on disk
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk demo ./dec-invoices

# 2. Scan folder (XML/OFD/real CJK PDF/.qr), run Enterprise Policy Engine & block duplicates (exit 2 on blockers)
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk scan ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --policy strict --target-year 2025 --reference-date 2025-12-26 \
  --fail-on-blocker

# 3. 1-Click Finance Reimbursement Bundle (.zip: Excel + A4 PDF + renamed original vouchers!)
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk pack ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --zip ./out/finance-reimbursement-bundle.zip

# 4. Quick-import official Chinese invoice QR strings (inline or from a .qr/.txt file)
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk qr "01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店 | 税率=6%" \
  --buyer-tax-id 91110108MA01FAPIAO

# 5. Run exact DP budget matcher for a ¥1,500.00 quota cap (shows Top-3 optimal combos)
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 6. Export 3-sheet Finance Excel (.xlsx), UTF-8 BOM CSV, and printable 2-Up A4 PDF
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/dec-report.xlsx \
  --csv ./out/dec-report.csv \
  --pdf ./out/dec-a4-print.pdf

# 7. Archive cleared invoices & inspect the local cross-month ledger
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025-12 Travel Claim"
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk ledger list

# Optional: install globally straight from the release tarball
npm install -g https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz
```

---

## Programmatic TypeScript API

```ts
import {
  parseDocumentBytesAsync,
  scanInvoiceQrFromRgba,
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

const { record } = await parseDocumentBytesAsync(pdfOrXmlOrOfdBytes, 'invoice.pdf');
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
| `Q` | Open Chinese Invoice QR-String & Screenshot Importer |
| `D` | Load realistic 16-file December demo batch |
| `M` | Apply `#1` optimal DP budget combination |
| `N` | Open Manual Invoice Entry modal |
| `E` / `P` / `B` | Export Finance `.xlsx` / Export A4 Imposed `.pdf` / Export 1-Click Finance Bundle `.zip` |
| `T` / `L` | Toggle Alabaster Light / Obsidian Dark · Toggle 简体中文 / English |
| `?` | Open Keyboard Shortcuts overlay |

---

## Local Development & Verification

```bash
git clone https://github.com/xixihhhh/fapiaodesk.git
cd fapiaodesk
npm ci
npm run typecheck   # Strict TypeScript check across engine, CLI & Web Studio
npm run build       # Builds dist/ (CLI + ESM lib) & docs/ (Offline PWA + local pdfjs worker/cmaps + sw.js)
npm test            # Runs Vitest unit & end-to-end test suite
npm run dev         # Starts local Vite dev server
```

## License

[MIT](LICENSE) © 2026 xixihhhh
