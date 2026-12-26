export interface PrivacyResourceEntry {
  name: string;
  initiatorType?: string;
  transferSize?: number;
  encodedBodySize?: number;
}

export interface PrivacyAuditSummary {
  uploadedBytes: number;
  externalRequests: number;
  externalUrls: string[];
  localAssetRequests: number;
  totalInspectedEntries: number;
}

/**
 * Determine whether a resource URL belongs strictly to the local origin or in-memory
 * browser schemes (`blob:`, `data:`, `about:`, `file:`).
 */
export function isLocalOrSameOriginUrl(urlStr: string, currentOrigin: string): boolean {
  const trimmed = urlStr.trim();
  if (!trimmed) return true;
  if (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('about:') ||
    trimmed.startsWith('file:') ||
    trimmed.startsWith('chrome-extension:')
  ) {
    return true;
  }

  try {
    const base =
      currentOrigin && currentOrigin !== 'null' ? currentOrigin : 'http://localhost';
    const parsed = new URL(trimmed, base);
    if (
      parsed.protocol === 'blob:' ||
      parsed.protocol === 'data:' ||
      parsed.protocol === 'file:'
    ) {
      return true;
    }
    if (!currentOrigin || currentOrigin === 'null') {
      return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    }
    return parsed.origin === currentOrigin;
  } catch {
    return true;
  }
}

/**
 * Summarize `PerformanceResourceTiming` entries into a deterministic Zero-Upload Privacy Audit.
 * - Counts any external-origin HTTP(S) requests
 * - Reports uploaded bytes (outbound external / beacon / upload traffic)
 * - Counts same-origin / Service Worker cached local asset loads
 */
export function summarizePrivacyAudit(
  entries: readonly PrivacyResourceEntry[],
  currentOrigin: string,
  appUploadedBytes = 0,
): PrivacyAuditSummary {
  const externalUrls: string[] = [];
  let externalRequests = 0;
  let localAssetRequests = 0;
  let externalBytes = 0;

  for (const entry of entries) {
    if (!entry.name) continue;
    if (isLocalOrSameOriginUrl(entry.name, currentOrigin)) {
      localAssetRequests += 1;
    } else {
      externalRequests += 1;
      externalUrls.push(entry.name);
      const size = Math.max(0, Number(entry.transferSize ?? entry.encodedBodySize ?? 0));
      externalBytes += Number.isFinite(size) ? size : 0;
    }
  }

  return {
    uploadedBytes: Math.max(0, appUploadedBytes) + externalBytes,
    externalRequests,
    externalUrls,
    localAssetRequests,
    totalInspectedEntries: entries.length,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
