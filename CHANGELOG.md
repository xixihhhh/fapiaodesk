# Changelog

All notable changes to **FapiaoDesk (报销台)** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Global `Ctrl+V / Cmd+V` Clipboard Image Paste**: Paste WeChat / Alipay invoice QR screenshots or paper invoice photos directly anywhere on the workbench (safely ignored when typing in `<input>` / `<textarea>` / `<select>`), with dropzone hint and instant toast feedback.
- **Encrypted / Password-Protected PDF Support**: Catches `pdfjs-dist` `PasswordException` cleanly (`PdfPasswordError`), opens an inline local unlock modal (zero upload, password never saved or persisted), retries `getDocument({ data, password })`, and handles wrong passwords with inline retry feedback.
- **In-App WebView Guard Banner**: Detects WeChat, Xiaohongshu (XHS), QQ, Weibo, and Lark embedded WebViews (plus `?webview=1` verification flag), guiding users to tap `···` → "Open in Browser / 在浏览器打开" with 1-click Copy Link and dismiss button.
- **PWA `file_handlers` + `launchQueue` Integration**: Registered `application/pdf`, `.ofd`, `.xml`, and `image/*` handlers in `manifest.webmanifest` and wired `window.launchQueue?.setConsumer(...)` to import OS-launched invoices directly.
- **iPhone Safe-Area Support (`viewport-fit=cover`)**: Enabled notched iPhone safe-area insets for the mobile bottom tab bar and viewport layout.
- **Security Audit Workflow & Branded 404**: Added `.github/workflows/security.yml` (`npm ci && npm audit --audit-level=high`), enabled GitHub Vulnerability Alerts & Automated Security Fixes, and added branded `docs/404.html`.

### Security & Fixes
- Upgraded `vitest` to `^5.1.2`, `vite` to `^6.4.6`, and aligned `@types/react` / `@types/react-dom` to `^18.3.x`, resolving all `npm audit` vulnerabilities (0 total vulnerabilities).
- Removed the last remaining bare `npx` CLI reference from `.github/ISSUE_TEMPLATE/bug_report.yml`.

## [0.3.0] - 2026-12-26

### Added
- **Real CJK `pdfjs-dist` PDF Extraction**: Local bundled `pdf.worker.min.mjs` + GB/UniGB CJK CMaps (zero external CDN) with Y/X coordinate line clustering for real Chinese tax-bureau PDFs and DiDi/12306 itineraries.
- **Direct QR Screenshot & Paper Photo Scanner**: Native `BarcodeDetector` fast path with pure-JS `jsqr` multi-region + 2× downsampled fallback.
- **Live Zero-Upload Privacy Audit Popover**: `PerformanceObserver`-backed live proof of `0 B` uploaded and `0` external requests, plus Airplane Mode verification tip.
- **Automatic Browser Language Detection & 390px Mobile Bottom-Tab UX**: Priority `?lang` → `localStorage` → `navigator.language`, plus 4-tab thumb-friendly mobile navigation.

## [0.2.0] - 2026-12-26

### Added
- **Offline Installable PWA**: Cache-first Service Worker (`docs/sw.js`), Web App Manifest, icons, and cross-platform install modal.
- **Multi-Company Tax-ID Switcher**: Instant 1-click switching across multiple buyer entities with live compliance re-auditing.
- **QR Quick-Importer & Versioned JSON Backup/Restore**: Batch paste Chinese VAT / 数电票 QR strings and safely merge or replace archived claim ledgers & company profiles.
- **SEO & Discovery Assets**: Added `robots.txt`, `sitemap.xml`, `llms.txt`, social preview, and animated demo GIF.

## [0.1.0] - 2026-12-26

### Added
- Initial release of FapiaoDesk offline 数电票 (XML / OFD / PDF) & ride-hailing itinerary workbench and CLI: cross-month 20-digit duplicate-claim blocker, exact integer-cent DP budget matcher, lossless A4 2-up/4-up imposition PDF with 15mm binding margin, and 3-sheet Finance Excel (`.xlsx`) / UTF-8 BOM CSV export.
