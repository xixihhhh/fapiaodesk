export const IN_APP_WEBVIEW_RE = /MicroMessenger|XiaoHongShu|xhs|QQ\/|Weibo|Lark/i;

export type InAppWebViewKind =
  | 'wechat'
  | 'xhs'
  | 'qq'
  | 'weibo'
  | 'lark'
  | 'generic'
  | null;

export interface WebViewDetectionResult {
  isInApp: boolean;
  forcedByQuery: boolean;
  appKind: InAppWebViewKind;
}

/**
 * Detect WeChat / Xiaohongshu / QQ / Weibo / Lark embedded WebViews (which often intercept
 * local Blob exports or PWA installs) plus `?webview=1` verification flag.
 */
export function detectInAppWebView(
  userAgent?: string,
  search?: string,
): WebViewDetectionResult {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const query =
    search ?? (typeof window !== 'undefined' ? window.location.search : '');

  const forcedByQuery = new URLSearchParams(query).get('webview') === '1';
  const matchedUa = IN_APP_WEBVIEW_RE.test(ua);

  if (!matchedUa && !forcedByQuery) {
    return { isInApp: false, forcedByQuery: false, appKind: null };
  }

  let appKind: InAppWebViewKind = 'generic';
  if (/MicroMessenger/i.test(ua)) appKind = 'wechat';
  else if (/XiaoHongShu|xhs/i.test(ua)) appKind = 'xhs';
  else if (/QQ\//i.test(ua)) appKind = 'qq';
  else if (/Weibo/i.test(ua)) appKind = 'weibo';
  else if (/Lark/i.test(ua)) appKind = 'lark';

  return { isInApp: true, forcedByQuery, appKind };
}

export interface EditableTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

/**
 * Return true when keyboard/paste focus is inside a text input, textarea, select, or contentEditable.
 */
export function isEditableEventTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as EditableTargetLike;
  if (el.isContentEditable) return true;
  const tag = (el.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export interface ClipboardItemLike {
  kind?: string;
  type: string;
  getAsFile: () => File | null;
}

export interface ClipboardDataLike {
  items?: ArrayLike<ClipboardItemLike> | Iterable<ClipboardItemLike>;
  files?: ArrayLike<File> | Iterable<File>;
}

/**
 * Extract pasted image File(s) from a browser `paste` event clipboardData payload.
 * Guarantees each pasted image carries a recognizable image extension so QR image scanning runs cleanly.
 */
export function extractClipboardImageFiles(
  clipboardData: ClipboardDataLike | null | undefined,
): File[] {
  if (!clipboardData) return [];

  const collected: File[] = [];
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);

  const normalizePastedFile = (file: File, index: number): File => {
    const extFromMime =
      file.type === 'image/jpeg' || file.type === 'image/jpg'
        ? 'jpg'
        : file.type === 'image/webp'
          ? 'webp'
          : 'png';
    if (file.name && /\.(?:png|jpe?g|webp)$/i.test(file.name)) {
      return file;
    }
    const fallbackName = `clipboard-invoice-${stamp}-${index + 1}.${extFromMime}`;
    try {
      return new File([file], fallbackName, {
        type: file.type || `image/${extFromMime === 'jpg' ? 'jpeg' : extFromMime}`,
      });
    } catch {
      return file;
    }
  };

  if (clipboardData.items) {
    const items = Array.from(clipboardData.items);
    for (const item of items) {
      if (item && typeof item.type === 'string' && item.type.toLowerCase().startsWith('image/')) {
        const file = item.getAsFile();
        if (file) collected.push(normalizePastedFile(file, collected.length));
      }
    }
  }

  if (collected.length === 0 && clipboardData.files) {
    const files = Array.from(clipboardData.files);
    for (const file of files) {
      if (file && file.type.toLowerCase().startsWith('image/')) {
        collected.push(normalizePastedFile(file, collected.length));
      }
    }
  }

  return collected;
}

export interface LaunchFileHandleLike {
  kind?: string;
  getFile: () => Promise<File>;
}

export interface LaunchParamsLike {
  files?: ReadonlyArray<LaunchFileHandleLike>;
}

export interface LaunchQueueLike {
  setConsumer: (
    consumer: (launchParams: LaunchParamsLike) => void | Promise<void>,
  ) => void;
}

/**
 * Extract valid File objects from PWA `window.launchQueue` LaunchParams.
 */
export async function extractLaunchQueueFiles(
  launchParams: LaunchParamsLike | null | undefined,
): Promise<File[]> {
  if (!launchParams?.files || launchParams.files.length === 0) return [];
  const resolved = await Promise.all(
    launchParams.files.map(async (handle) => {
      if (!handle || typeof handle.getFile !== 'function') return null;
      try {
        return await handle.getFile();
      } catch {
        return null;
      }
    }),
  );
  return resolved.filter((f): f is File => f !== null);
}
