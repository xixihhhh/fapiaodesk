# Security Policy

## Local-First Privacy Architecture

**FapiaoDesk** is designed from first principles to protect sensitive financial, tax, and travel records:

- **Zero Cloud Uploads**: All XML, OFD, and PDF invoice parsing, duplicate auditing, dynamic-programming budget matching, A4 imposition, and `.xlsx` / `.pdf` export run **100% locally** inside browser RAM or local Node.js CLI.
- **Zero Telemetry / Zero Analytics**: No external beacons, tracking scripts, or third-party API calls are included in either the Web Studio (`docs/`) or CLI (`dist/cli.js`).
- **Local-Only Persistence**: Cross-month duplicate ledgers are stored exclusively in browser `localStorage` (web) or `~/.fapiaodesk/ledger.json` (CLI).

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `0.1.x` | Yes       |

## Reporting a Vulnerability

If you discover a security vulnerability (for example, XML/OFD/PDF parser ReDoS, ZIP bomb handling, or XSS in Web Studio), please **do not** open a public issue.

Instead, report it privately via [GitHub Security Advisories](https://github.com/xixihhhh/fapiaodesk/security/advisories/new). Please include:

1. Affected component (`src/engine/*`, `src/cli.ts`, or `web/src/*`)
2. Minimal sanitized reproduction payload (with real personal/company tax IDs redacted)
3. Expected vs. actual behavior

We will acknowledge receipt within 72 hours and coordinate a fix before public disclosure.
