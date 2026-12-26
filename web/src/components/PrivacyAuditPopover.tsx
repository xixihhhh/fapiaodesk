import { Plane, ShieldCheck, WifiOff, X } from 'lucide-react';
import { formatBytesCompact, type PrivacyAuditSummary } from '@engine/privacy-audit';
import { STRINGS, type Lang } from '../i18n';

interface PrivacyAuditPopoverProps {
  lang: Lang;
  audit: PrivacyAuditSummary;
  swReady: boolean;
  isOnline: boolean;
  onClose: () => void;
}

export function PrivacyAuditPopover({
  lang,
  audit,
  swReady,
  isOnline,
  onClose,
}: PrivacyAuditPopoverProps) {
  const t = STRINGS[lang];
  const isClean = audit.uploadedBytes === 0 && audit.externalRequests === 0;

  return (
    <div
      className="fd-privacy-popover"
      role="dialog"
      aria-label={t.privacyAuditTitle}
      data-testid="privacy-audit-popover"
    >
      <div className="fd-privacy-pop-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <ShieldCheck size={14} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
          <span>{t.privacyAuditTitle}</span>
        </div>
        <button
          type="button"
          className="fd-btn fd-btn-ghost fd-btn-icon"
          style={{ width: 22, height: 22 }}
          onClick={onClose}
          aria-label="Close"
        >
          <X size={13} />
        </button>
      </div>

      <div className="fd-privacy-pop-body">
        <div className={`fd-privacy-headline mono ${isClean ? 'clean' : 'warn'}`}>
          <span>Uploaded Bytes: {formatBytesCompact(audit.uploadedBytes)}</span>
          <span aria-hidden="true">·</span>
          <span>External Requests: {audit.externalRequests}</span>
        </div>

        <div className="fd-privacy-metrics">
          <div className="fd-privacy-metric-cell">
            <span className="fd-privacy-metric-label">
              {lang === 'zh' ? '已上传字节' : 'Uploaded Bytes'}
            </span>
            <span className="fd-privacy-metric-val mono">
              {formatBytesCompact(audit.uploadedBytes)}
            </span>
          </div>
          <div className="fd-privacy-metric-cell">
            <span className="fd-privacy-metric-label">
              {lang === 'zh' ? '外部网络请求' : 'External Requests'}
            </span>
            <span className="fd-privacy-metric-val mono">{audit.externalRequests}</span>
          </div>
          <div className="fd-privacy-metric-cell">
            <span className="fd-privacy-metric-label">
              {lang === 'zh' ? '同源本地资源' : 'Same-Origin Assets'}
            </span>
            <span className="fd-privacy-metric-val mono">{audit.localAssetRequests}</span>
          </div>
          <div className="fd-privacy-metric-cell">
            <span className="fd-privacy-metric-label">
              {lang === 'zh' ? '离线引擎状态' : 'Offline Cache'}
            </span>
            <span className="fd-privacy-metric-val mono">
              {!isOnline
                ? lang === 'zh'
                  ? '离线运行中'
                  : 'Offline OK'
                : swReady
                  ? lang === 'zh'
                    ? 'SW 已就绪'
                    : 'SW Ready'
                  : lang === 'zh'
                    ? '纯本地 RAM'
                    : 'Local RAM'}
            </span>
          </div>
        </div>

        <div className="fd-privacy-tip">
          <div className="fd-privacy-tip-title">
            {isOnline ? <Plane size={12.5} /> : <WifiOff size={12.5} />}
            <span>{t.privacyAirplaneTipTitle}</span>
          </div>
          <p>{t.privacyAirplaneTipBody}</p>
        </div>

        <div className="fd-privacy-foot mono">
          <span>{t.privacyObserverTag}</span>
          <span>
            {audit.totalInspectedEntries} {lang === 'zh' ? '条记录' : 'entries'}
          </span>
        </div>
      </div>
    </div>
  );
}
