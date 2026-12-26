import { useState } from 'react';
import { X, Building2 } from 'lucide-react';
import { type CompanyProfile } from '@engine/types';
import { STRINGS, type Lang } from '../i18n';

interface CompanyProfileModalProps {
  lang: Lang;
  profile: CompanyProfile;
  onSave: (next: CompanyProfile) => void;
  onClose: () => void;
}

export function CompanyProfileModal({
  lang,
  profile,
  onSave,
  onClose,
}: CompanyProfileModalProps) {
  const t = STRINGS[lang];
  const [draft, setDraft] = useState<CompanyProfile>({ ...profile });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      ...draft,
      taxId: draft.taxId.trim().toUpperCase(),
      companyName: draft.companyName.trim(),
    });
  };

  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div className="fd-modal" onClick={(e) => e.stopPropagation()}>
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <Building2 size={15} />
            {t.profileTitle}
          </div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="fd-modal-body">
            <div className="fd-field">
              <label>{t.profileCompany}</label>
              <input
                value={draft.companyName}
                onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
              />
            </div>
            <div className="fd-field">
              <label>{t.profileTaxId}</label>
              <input
                className="mono"
                value={draft.taxId}
                onChange={(e) => setDraft({ ...draft, taxId: e.target.value })}
              />
            </div>

            <div className="fd-form-grid">
              <div className="fd-field">
                <label>{t.profileClaimant}</label>
                <input
                  value={draft.claimantName}
                  onChange={(e) => setDraft({ ...draft, claimantName: e.target.value })}
                />
              </div>
              <div className="fd-field">
                <label>{t.profileDept}</label>
                <input
                  value={draft.department}
                  onChange={(e) => setDraft({ ...draft, department: e.target.value })}
                />
              </div>
            </div>

            <div className="fd-field">
              <label>{t.profileMaxAge}</label>
              <input
                type="number"
                min={0}
                max={730}
                value={draft.maxInvoiceAgeDays}
                onChange={(e) =>
                  setDraft({ ...draft, maxInvoiceAgeDays: Number.parseInt(e.target.value, 10) || 0 })
                }
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={draft.strictTaxIdCheck}
                onChange={(e) => setDraft({ ...draft, strictTaxIdCheck: e.target.checked })}
              />
              {t.profileStrictTax}
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={draft.strictBuyerNameCheck}
                onChange={(e) => setDraft({ ...draft, strictBuyerNameCheck: e.target.checked })}
              />
              {t.profileStrictName}
            </label>
          </div>

          <div className="fd-modal-foot">
            <span className="fd-card-sub">
              {lang === 'zh' ? '配置仅保存在本机浏览器 localStorage' : 'Stored locally in browser only'}
            </span>
            <div style={{ display: 'flex', gap: 7 }}>
              <button type="button" className="fd-btn" onClick={onClose}>
                {t.modalCancel}
              </button>
              <button type="submit" className="fd-btn fd-btn-primary">
                {t.modalSave}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
