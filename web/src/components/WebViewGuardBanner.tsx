import { useState } from 'react';
import { Check, Compass, Copy, X } from 'lucide-react';
import { STRINGS, type Lang } from '../i18n';
import type { InAppWebViewKind } from '../utils/platform';

interface WebViewGuardBannerProps {
  lang: Lang;
  appKind: InAppWebViewKind;
  onDismiss: () => void;
  onCopied?: () => void;
}

async function copyUrlToClipboard(): Promise<boolean> {
  const url = window.location.href;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      return true;
    }
  } catch {
    // Fall back for restrictive in-app WebViews
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = url;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function WebViewGuardBanner({
  lang,
  appKind,
  onDismiss,
  onCopied,
}: WebViewGuardBannerProps) {
  const t = STRINGS[lang];
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyUrlToClipboard();
    if (ok) {
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <div
      className="fd-webview-banner"
      role="region"
      aria-label={t.webviewGuardTitle}
      data-testid="webview-guard-banner"
      data-webview-kind={appKind ?? 'generic'}
    >
      <div className="fd-webview-content">
        <span className="fd-webview-badge">
          <Compass size={12} />
          <span>{t.webviewGuardTitle}</span>
        </span>
        <span className="fd-webview-text">{t.webviewGuardMessage}</span>
      </div>

      <div className="fd-webview-actions">
        <button
          type="button"
          className={`fd-btn fd-btn-sm fd-webview-copy ${copied ? 'copied' : ''}`}
          onClick={() => void handleCopy()}
          data-testid="webview-copy-link-btn"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? t.webviewCopied : t.webviewCopyLink}</span>
        </button>
        <button
          type="button"
          className="fd-btn fd-btn-ghost fd-btn-icon fd-webview-dismiss"
          onClick={onDismiss}
          aria-label={lang === 'zh' ? '关闭提示' : 'Dismiss'}
          title={lang === 'zh' ? '关闭提示' : 'Dismiss'}
          data-testid="webview-dismiss-btn"
        >
          <X size={13} />
        </button>
      </div>
    </div>
  );
}
