import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, ShieldCheck, X } from 'lucide-react';
import { STRINGS, type Lang } from '../i18n';

interface PdfPasswordModalProps {
  lang: Lang;
  fileName: string;
  queuePosition: number;
  queueTotal: number;
  errorMessage: string | null;
  submitting: boolean;
  onSubmit: (password: string) => void;
  onSkip: () => void;
}

export function PdfPasswordModal({
  lang,
  fileName,
  queuePosition,
  queueTotal,
  errorMessage,
  submitting,
  onSubmit,
  onSkip,
}: PdfPasswordModalProps) {
  const t = STRINGS[lang];
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Reset transient password whenever advancing to a new encrypted file
  useEffect(() => {
    setPassword('');
    setShowPassword(false);
  }, [fileName]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!password || submitting) return;
    onSubmit(password);
  };

  return (
    <div
      className="fd-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t.pdfPasswordTitle}
      data-testid="pdf-password-modal"
      onClick={onSkip}
    >
      <div
        className="fd-modal"
        style={{ maxWidth: 460 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <Lock size={15} style={{ color: 'var(--vermilion)' }} />
            <span>{t.pdfPasswordTitle}</span>
            {queueTotal > 1 && (
              <span className="fd-fmt-tag mono">
                {queuePosition}/{queueTotal}
              </span>
            )}
          </div>
          <button
            type="button"
            className="fd-btn fd-btn-ghost fd-btn-icon"
            onClick={onSkip}
            aria-label={t.modalCancel}
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="fd-modal-body">
            <div className="fd-pdf-lock-file mono" title={fileName}>
              <Lock size={12.5} style={{ flexShrink: 0, color: 'var(--ink-secondary)' }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {fileName}
              </span>
            </div>

            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
              {t.pdfPasswordDesc}
            </p>

            <div className="fd-field">
              <label htmlFor="fd-pdf-pw-input">{t.pdfPasswordInputLabel}</label>
              <div className="fd-pw-input-row">
                <input
                  id="fd-pdf-pw-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.pdfPasswordPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  disabled={submitting}
                  data-testid="pdf-password-input"
                />
                <button
                  type="button"
                  className="fd-btn fd-btn-icon"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </div>

            {errorMessage && (
              <div className="fd-inline-error" role="alert" data-testid="pdf-password-error">
                <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{errorMessage}</span>
              </div>
            )}

            <div className="fd-pw-privacy-note">
              <ShieldCheck size={13} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
              <span>{t.pdfPasswordPrivacyNote}</span>
            </div>
          </div>

          <div className="fd-modal-foot">
            <button
              type="button"
              className="fd-btn"
              onClick={onSkip}
              disabled={submitting}
            >
              {queueTotal > 1 ? t.pdfPasswordSkip : t.modalCancel}
            </button>
            <button
              type="submit"
              className="fd-btn fd-btn-primary"
              disabled={!password || submitting}
              data-testid="pdf-password-submit"
            >
              <Lock size={13} />
              <span>{submitting ? t.pdfPasswordUnlocking : t.pdfPasswordUnlockBtn}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
