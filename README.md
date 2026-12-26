<div align="center">

<img src="docs/assets/social-preview.png" alt="FapiaoDesk — 100% Local-First Chinese E-Invoice & Reimbursement Workbench" width="100%" />

# FapiaoDesk (报销台)

**100% Local-First Offline Chinese Digital Invoice (`数电票` XML / OFD / PDF) & Ride-Hailing Itinerary Reimbursement Workbench**

*Cross-Month 20-Digit Duplicate-Claim Blocker · Exact Integer-Cent DP Budget Matcher · DiDi/Amap Itinerary Auto-Pairing · Lossless A4 2-Up/4-Up Imposition & Finance Excel Export*

**Free, Zero-Upload, MIT-Licensed Alternative to WPS 发票助手 / 扫描全能王**

[![Live Offline Web Studio](https://img.shields.io/badge/Live_Offline_Studio-xixihhhh.github.io%2Ffapiaodesk-15803D?style=flat-square)](https://xixihhhh.github.io/fapiaodesk/)
[![CI](https://img.shields.io/github/actions/workflow/status/xixihhhh/fapiaodesk/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xixihhhh/fapiaodesk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xixihhhh/fapiaodesk?style=flat-square&color=C81E1E)](https://github.com/xixihhhh/fapiaodesk/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0C0C0E?style=flat-square)](LICENSE)

[**简体中文文档 (Chinese)**](README.zh-CN.md) · [**Launch Offline Web Studio →**](https://xixihhhh.github.io/fapiaodesk/) · [**CLI Quick Start**](#-cli-usage-npx-fapiaodesk)

</div>

---

## Why FapiaoDesk?

Monthly expense reimbursement in China means wrestling with dozens of **数电票** (`XML`, `OFD`, `PDF`) and **DiDi / Amap / 12306** itineraries — where commercial tools like WPS 发票助手 or CamScanner lock basic features behind subscriptions **and upload sensitive corporate tax IDs, travel routes, and salary-adjacent meal logs to cloud servers**.

**FapiaoDesk** runs **100% locally** in your browser RAM or Node.js terminal with **zero network uploads** and **zero floating-point rounding drift**:

| Capability | FapiaoDesk (Free · MIT) | Commercial Invoice Apps |
| :--- | :--- | :--- |
| **Privacy & Data Residency** | **100% Local Offline** (Zero cloud upload) | Cloud OCR / server storage |
| **数电票 XML + OFD (`GB/T 33190`) + PDF** | Pure-TS deterministic parsers (no AI hallucination) | Often paid / OFD paywalled |
| **Cross-Month 20-Digit Duplicate Blocker** | Local ledger cites exact past batch & claim date | Limited or subscription |
| **Company Tax ID Verification (抬头核验)** | Instant red-flag blocker on wrong/personal tax ID | Often missed until finance rejects |
| **Exact Budget Matcher (凑额器)** | `<2ms` Integer-Cent DP / Meet-in-the-Middle Top-3 | Manual calculator trial-and-error |
| **DiDi / Amap Itinerary Auto-Pairing** | Auto-binds by exact cent + keeps adjacent on A4 | Manual PDF merging |
| **Lossless A4 2-Up / 4-Up Imposition** | 15mm binding margin, cut lines, zero seal clipping | Clipped red seals / watermarked |
| **Finance Excel (`.xlsx`) & CSV Export** | 3-sheet `.xlsx` with `=SUM`/`=SUMIF` + text-safe 20-digit `#` | Scientific notation `2.51E+19` bugs |
| **Automation CLI (`npx fapiaodesk`)** | Full pipeline (`scan`, `match`, `export`, `ledger`) | None |

---

## Live Offline Web Studio

Open [**https://xixihhhh.github.io/fapiaodesk/**](https://xixihhhh.github.io/fapiaodesk/) directly in any modern browser — no account, no installation, no server upload.

- **Built-in 1-Click December Demo Batch**: Click **Load Dec Demo Batch** (or auto-loaded on first visit) to parse **16 genuine binary/text files** in RAM — 12 数电票 (`XML` / `OFD` / `PDF`), 2 DiDi/Amap itineraries, 1 cross-month duplicate invoice (already claimed in November), and 1 wrong buyer tax-ID invoice.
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

1. **Multi-Format Parsers (`src/engine/parsers.ts`)**
   - **STA 数电票 XML**: Extracts 20-digit `InvoiceNumber`, `IssueTime`, `SellerInformation`, `BuyerInformation`, `IssuItemInformation`, `TotalAmWithoutTax`, `TotalTaxAm`, `TotalTax-includedAmount`, and classifies into 6 finance categories (`dining`, `transport`, `lodging`, `office`, `telecom`, `other`). Supports UTF-8 BOM, GB18030/GBK, CDATA, XML entities, and legacy ERP tags.
   - **GB/T 33190-2016 OFD**: Pure-JS ZIP extraction (`fflate`) reading embedded `Attachs/*.xml`, `OFD.xml`/`Document.xml` `<ofd:CustomData>`, and page `<ofd:TextCode>` fallbacks.
   - **PDF Invoice & Itinerary Parser**: Decompresses `/FlateDecode` streams, decodes `ToUnicode` CMap (`beginbfchar`/`beginbfrange`) and UTF-16BE hex strings, and extracts structured routes & totals from **DiDi (滴滴出行)**, **Amap (高德打车)**, **Caocao**, and **12306** itineraries.
2. **Cross-Month Duplicate Blocker & Auditor (`src/engine/dedup.ts`)**
   - Keys every invoice by canonical 20-digit `EINV:<20-digit>` or legacy `LEGACY:<code>:<number>`.
   - Detects: **In-Batch Duplicates**, **Cross-Month Ledger Duplicates** (citing exact past batch & claim date), **Buyer Tax ID Mismatch**, **Consecutive-Number Split Suspects** (same seller & date within +1..3 invoice numbers), **Orphaned Itineraries**, **Pre-Tax + Tax Math Mismatches**, **Negative Red-Ink Credit Notes**, and **Stale Invoice Dates**.
3. **Dynamic Programming Budget Matcher (`src/engine/knapsack.ts`)**
   - Exact integer-cent **Meet-in-the-Middle** (`N ≤ 24`), **GCD-Compressed Exact DP** (`N ≤ 120`), and **Branch-and-Bound** solver returning the **Top-3 optimal invoice subsets** in `< 2ms`.
   - Supports **Maximize ≤ Cap** vs **Closest to Cap**, category filtering, and **Pinned Required Invoices** (`★`).
4. **DiDi / Train Itinerary Auto-Pairing (`src/engine/pairing.ts`)**
   - 1-to-1 optimal bipartite matching by exact cent amount + provider keyword affinity + date proximity. Paired itineraries never double-count into reimbursement totals and stay **adjacent on the same A4 sheet** during imposition.
5. **Lossless A4 Imposition & Finance Exports (`src/engine/imposition.ts`, `src/engine/export.ts`)**
   - Shared millimeter geometry between the live SVG preview and the pure-TS **multi-page PDF 1.4 writer** (Type0 CJK CIDFont `STSong-Light` + `UniGB-UCS2-H`, vector vermilion oval tax seal, 15mm binding margin with 3 punch holes, dashed scissor cut lines, and optional Page 1 Reimbursement Cover Sheet with PBOC Chinese Uppercase `人民币大写`).
   - Pure-JS **3-sheet OOXML `.xlsx`** (`报销明细`, `分类汇总`, `行程与审计`) with live `=SUM`, `=COUNTIF`, and `=SUMIF` formulas, styled currency cells (`¥#,##0.00`), and **explicit text storage for 20-digit invoice numbers** (preventing Excel's `2.51E+19` corruption) + UTF-8 BOM `.csv`.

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

# 3. Run exact DP budget matcher for a ¥1,500.00 quota cap (shows Top-3 optimal combos)
fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 4. Export 3-sheet Finance Excel (.xlsx), UTF-8 BOM CSV, and printable 2-Up A4 PDF
fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/dec-report.xlsx \
  --csv ./out/dec-report.csv \
  --pdf ./out/dec-a4-print.pdf

# 5. Archive cleared invoices into your local ledger so next month blocks duplicates automatically
fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025-12 Travel Claim"
fapiaodesk ledger list
```

---

## Programmatic TypeScript API

```ts
import {
  parseDocumentBytes,
  pairItineraries,
  auditBatch,
  matchBudget,
  exportFinanceXlsx,
  exportImposedA4Pdf,
  DEFAULT_COMPANY_PROFILE,
  DEFAULT_IMPOSITION_CONFIG,
} from 'fapiaodesk';

const { record } = parseDocumentBytes(xmlOrOfdOrPdfBytes, 'invoice.ofd');
const pairing = pairItineraries([record]);
const audit = auditBatch([record], {
  companyProfile: { ...DEFAULT_COMPANY_PROFILE, taxId: '91110108MA01FAPIAO' },
  historyLedger: [],
  pairing,
});

const best = matchBudget([record], {
  capCents: 150000, // ¥1,500.00 in exact integer cents
  mode: 'max-under',
  excludeDocIds: audit.blockerDocIds,
});

const xlsxBytes = exportFinanceXlsx({
  records: [record],
  companyProfile: DEFAULT_COMPANY_PROFILE,
  auditReport: audit,
  pairing,
});

const { pdfBytes } = exportImposedA4Pdf(
  { records: [record], companyProfile: DEFAULT_COMPANY_PROFILE, auditReport: audit, pairing },
  DEFAULT_IMPOSITION_CONFIG,
);
```

---

## Keyboard Shortcuts (Web Studio)

| Key | Action |
| :---: | :--- |
| `1` / `2` / `3` / `4` | Switch between Ledger, DP Matcher, A4 Imposition, and Claim History |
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
npm run build       # Builds dist/ (CLI + ESM lib) & docs/ (GitHub Pages Web Studio)
npm test            # Runs 52 Vitest unit & end-to-end tests
npm run dev         # Starts local Vite dev server
```

## License

[MIT](LICENSE) © 2026 xixihhhh
