# Contributing to FapiaoDesk

Thank you for helping make local-first Chinese e-invoice & reimbursement tooling better for everyone!

## Development Setup

Requirements: **Node.js >= 20** and **npm >= 10**.

```bash
git clone https://github.com/xixihhhh/fapiaodesk.git
cd fapiaodesk
npm ci
npm run typecheck
npm run build
npm test
```

Run the Web Studio locally with hot reload:

```bash
npm run dev
```

## Architecture Overview

- `src/engine/` — 100% pure TypeScript deterministic engine shared by Web & CLI (zero Node `fs` imports):
  - `money.ts`: Exact integer-cent (`分`) math + PBOC Chinese uppercase converter (`人民币大写`)
  - `parsers.ts`: STA 数电票 XML, GB/T 33190-2016 OFD ZIP, and FlateDecode/CMap PDF + itinerary parsers
  - `pairing.ts`: DiDi / Amap / 12306 ride-hailing itinerary auto-pairing
  - `dedup.ts`: Cross-month 20-digit duplicate blocker & buyer tax-ID / split-invoice compliance auditor
  - `knapsack.ts`: Exact integer-cent Meet-in-the-Middle / DP / Branch-and-Bound budget matcher
  - `imposition.ts`: Lossless A4 2-Up / 4-Up layout planner with binding margin & red-seal safety inset
  - `export.ts`: Pure-JS multi-sheet OOXML `.xlsx`, UTF-8 BOM `.csv`, and multi-page CJK A4 `.pdf`
- `src/cli.ts` — Full-featured Node CLI (`scan`, `match`, `export`, `ledger`, `demo`)
- `web/` — Local-First React + Vite Web Studio built into `docs/` for GitHub Pages
- `tests/` — Vitest unit & integration test suite

## Contribution Rules

1. **Zero Floating-Point Money**: Always represent currency in integer cents (`分`). Never use floating-point addition on yuan amounts.
2. **Real Sample Data — Never Real PII**: Never commit real personal/company invoices, real taxpayer IDs, or phone numbers in tests or fixtures.
3. **Bilingual Parity**: Any user-facing label in `web/src/i18n.ts` must provide both `zh` (简体中文) and `en` (English).
4. **Tests Required**: Every parser fix, audit rule, or export change must include a Vitest test and pass `npm run typecheck && npm run build && npm test`.
