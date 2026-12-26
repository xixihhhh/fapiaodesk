import { useState } from 'react';
import { X, Building2, Plus, Trash2, Check, AlertCircle } from 'lucide-react';
import {
  addCompanyProfile,
  deleteCompanyProfile,
  switchActiveProfile,
  updateCompanyProfile,
  validateChineseTaxId,
  type ProfileStoreState,
  type SavedCompanyProfile,
} from '@engine/profiles';
import { centsToYuan, formatCNY, yuanToCents } from '@engine/money';
import { DEFAULT_COMPANY_PROFILE } from '@engine/types';
import { STRINGS, type Lang } from '../i18n';

interface CompanyProfileModalProps {
  lang: Lang;
  profileStore: ProfileStoreState;
  onUpdateStore: (next: ProfileStoreState, applyBudgetCents?: number) => void;
  onClose: () => void;
}

interface DraftState {
  mode: 'edit' | 'new';
  editingId: string | null;
  alias: string;
  companyName: string;
  taxId: string;
  claimantName: string;
  department: string;
  defaultBudgetYuan: string;
  strictTaxIdCheck: boolean;
  strictBuyerNameCheck: boolean;
  maxInvoiceAgeDays: number;
}

function profileToDraft(p: SavedCompanyProfile): DraftState {
  return {
    mode: 'edit',
    editingId: p.id,
    alias: p.alias ?? '',
    companyName: p.companyName,
    taxId: p.taxId,
    claimantName: p.claimantName,
    department: p.department,
    defaultBudgetYuan: p.defaultBudgetCents ? centsToYuan(p.defaultBudgetCents) : '',
    strictTaxIdCheck: p.strictTaxIdCheck,
    strictBuyerNameCheck: p.strictBuyerNameCheck,
    maxInvoiceAgeDays: p.maxInvoiceAgeDays,
  };
}

function emptyDraft(): DraftState {
  return {
    mode: 'new',
    editingId: null,
    alias: '',
    companyName: '',
    taxId: '',
    claimantName: DEFAULT_COMPANY_PROFILE.claimantName,
    department: DEFAULT_COMPANY_PROFILE.department,
    defaultBudgetYuan: '1500.00',
    strictTaxIdCheck: true,
    strictBuyerNameCheck: false,
    maxInvoiceAgeDays: 180,
  };
}

export function CompanyProfileModal({
  lang,
  profileStore,
  onUpdateStore,
  onClose,
}: CompanyProfileModalProps) {
  const t = STRINGS[lang];
  const activeProfile =
    profileStore.profiles.find((p) => p.id === profileStore.activeProfileId) ??
    profileStore.profiles[0]!;

  const [draft, setDraft] = useState<DraftState>(() => profileToDraft(activeProfile));
  const [formError, setFormError] = useState<string | null>(null);

  const taxValidation = validateChineseTaxId(draft.taxId);

  const handleSelectProfile = (p: SavedCompanyProfile) => {
    setDraft(profileToDraft(p));
    setFormError(null);
  };

  const handleQuickSwitch = (p: SavedCompanyProfile) => {
    const nextStore = switchActiveProfile(profileStore, p.id);
    onUpdateStore(nextStore, p.defaultBudgetCents);
    setDraft(profileToDraft(p));
    setFormError(null);
  };

  const handleDelete = (id: string) => {
    if (profileStore.profiles.length <= 1) return;
    const nextStore = deleteCompanyProfile(profileStore, id);
    onUpdateStore(nextStore);
    const nextActive =
      nextStore.profiles.find((p) => p.id === nextStore.activeProfileId) ?? nextStore.profiles[0]!;
    setDraft(profileToDraft(nextActive));
    setFormError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const companyName = draft.companyName.trim();
    const taxId = draft.taxId.trim().toUpperCase();

    if (!companyName) {
      setFormError(lang === 'zh' ? '请填写购买方公司名称' : 'Company name is required');
      return;
    }
    if (!taxId) {
      setFormError(lang === 'zh' ? '请填写纳税人识别号' : 'Company Tax ID is required');
      return;
    }

    let defaultBudgetCents: number | undefined;
    if (draft.defaultBudgetYuan.trim()) {
      try {
        const parsed = yuanToCents(draft.defaultBudgetYuan.trim());
        if (parsed > 0) defaultBudgetCents = parsed;
      } catch {
        setFormError(
          lang === 'zh' ? '默认报销额度格式无效，请输入有效金额' : 'Invalid default budget amount',
        );
        return;
      }
    }

    try {
      if (draft.mode === 'new') {
        const nextStore = addCompanyProfile(profileStore, {
          alias: draft.alias.trim() || undefined,
          companyName,
          taxId,
          claimantName: draft.claimantName.trim(),
          department: draft.department.trim(),
          defaultBudgetCents,
          strictTaxIdCheck: draft.strictTaxIdCheck,
          strictBuyerNameCheck: draft.strictBuyerNameCheck,
          maxInvoiceAgeDays: draft.maxInvoiceAgeDays,
          setActive: true,
        });
        onUpdateStore(nextStore, defaultBudgetCents);
        const added = nextStore.profiles[nextStore.profiles.length - 1]!;
        setDraft(profileToDraft(added));
        setFormError(null);
      } else if (draft.editingId) {
        const updatedStore = updateCompanyProfile(profileStore, draft.editingId, {
          alias: draft.alias.trim() || undefined,
          companyName,
          taxId,
          claimantName: draft.claimantName.trim(),
          department: draft.department.trim(),
          defaultBudgetCents,
          strictTaxIdCheck: draft.strictTaxIdCheck,
          strictBuyerNameCheck: draft.strictBuyerNameCheck,
          maxInvoiceAgeDays: draft.maxInvoiceAgeDays,
        });
        const switchedStore = switchActiveProfile(updatedStore, draft.editingId);
        onUpdateStore(switchedStore, defaultBudgetCents);
        setFormError(null);
        onClose();
      }
    } catch (err) {
      setFormError((err as Error).message);
    }
  };

  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div
        className="fd-modal"
        style={{ maxWidth: 760 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <Building2 size={15} />
            {t.profileTitle}
          </div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="fd-profile-manager-grid">
          {/* Left rail: Saved company entities */}
          <div className="fd-profile-list-col">
            <div className="fd-profile-list-head">
              <span className="fd-card-sub" style={{ fontWeight: 600 }}>
                {lang === 'zh'
                  ? `已保存企业抬头 (${profileStore.profiles.length})`
                  : `Saved Entities (${profileStore.profiles.length})`}
              </span>
              <button
                type="button"
                className="fd-btn fd-btn-sm fd-btn-primary"
                onClick={() => {
                  setDraft(emptyDraft());
                  setFormError(null);
                }}
              >
                <Plus size={12} />
                {t.profileAddNew}
              </button>
            </div>

            <div className="fd-profile-items">
              {profileStore.profiles.map((p) => {
                const isActive = p.id === profileStore.activeProfileId;
                const isEditing = draft.mode === 'edit' && draft.editingId === p.id;
                return (
                  <div
                    key={p.id}
                    className={`fd-profile-item ${isEditing ? 'editing' : ''} ${isActive ? 'active' : ''}`}
                    onClick={() => handleSelectProfile(p)}
                  >
                    <div className="fd-profile-item-top">
                      <span className="fd-profile-item-name">
                        {p.alias ? `${p.alias} · ` : ''}
                        {p.companyName}
                      </span>
                      {isActive && (
                        <span className="fd-status-tag cleared" style={{ fontSize: 10 }}>
                          <Check size={10} />
                          {lang === 'zh' ? '当前' : 'Active'}
                        </span>
                      )}
                    </div>
                    <div className="mono fd-profile-item-tax">{p.taxId}</div>
                    <div className="fd-profile-item-foot">
                      <span className="fd-card-sub mono">
                        {p.defaultBudgetCents
                          ? `${lang === 'zh' ? '默认额度' : 'Cap'} ${formatCNY(p.defaultBudgetCents)}`
                          : lang === 'zh'
                            ? '无默认额度'
                            : 'No default cap'}
                      </span>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {!isActive && (
                          <button
                            type="button"
                            className="fd-btn fd-btn-sm"
                            style={{ height: 22, padding: '0 6px', fontSize: 10.5 }}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleQuickSwitch(p);
                            }}
                          >
                            {t.profileSwitchBtn}
                          </button>
                        )}
                        {profileStore.profiles.length > 1 && (
                          <button
                            type="button"
                            className="fd-btn fd-btn-ghost fd-btn-icon"
                            style={{ width: 22, height: 22, color: 'var(--vermilion)' }}
                            title={t.modalDelete}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(p.id);
                            }}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right column: Edit / Create form */}
          <form onSubmit={handleSubmit} className="fd-profile-form-col">
            <div className="fd-modal-body">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 700, fontSize: 13 }}>
                  {draft.mode === 'new'
                    ? lang === 'zh'
                      ? '新增企业报销主体'
                      : 'Add New Company Entity'
                    : lang === 'zh'
                      ? '编辑抬头与合规审计规则'
                      : 'Edit Entity & Compliance Rules'}
                </span>
                {draft.mode === 'new' && (
                  <span className="fd-status-tag itinerary" style={{ fontSize: 10.5 }}>
                    {lang === 'zh' ? '保存后自动切换' : 'Activates on Save'}
                  </span>
                )}
              </div>

              {formError && (
                <div className="fd-inline-error">
                  <AlertCircle size={13.5} />
                  <span>{formError}</span>
                </div>
              )}

              <div className="fd-form-grid">
                <div className="fd-field">
                  <label>{t.profileAlias}</label>
                  <input
                    placeholder={lang === 'zh' ? '例如：北京总部 / 上海子公司' : 'e.g. Beijing HQ'}
                    value={draft.alias}
                    onChange={(e) => setDraft({ ...draft, alias: e.target.value })}
                  />
                </div>
                <div className="fd-field">
                  <label>{t.profileDefaultBudget}</label>
                  <input
                    className="mono"
                    placeholder="1500.00"
                    value={draft.defaultBudgetYuan}
                    onChange={(e) => setDraft({ ...draft, defaultBudgetYuan: e.target.value })}
                  />
                </div>
              </div>

              <div className="fd-field">
                <label>{t.profileCompany}</label>
                <input
                  value={draft.companyName}
                  placeholder={lang === 'zh' ? '北京星河智造科技有限公司' : 'Company Legal Name'}
                  onChange={(e) => setDraft({ ...draft, companyName: e.target.value })}
                />
              </div>

              <div className="fd-field">
                <label style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{t.profileTaxId}</span>
                  {draft.taxId.trim() && (
                    <span
                      className="mono"
                      style={{
                        color: taxValidation.valid ? 'var(--emerald)' : 'var(--amber)',
                        fontWeight: 600,
                      }}
                    >
                      {taxValidation.valid
                        ? `✓ ${taxValidation.length} ${lang === 'zh' ? '位规范税号' : 'chars OK'}`
                        : `${taxValidation.length}/18 ${lang === 'zh' ? '位' : 'chars'}`}
                    </span>
                  )}
                </label>
                <input
                  className="mono"
                  placeholder="91110108MA01FAPIAO"
                  value={draft.taxId}
                  onChange={(e) => setDraft({ ...draft, taxId: e.target.value.toUpperCase() })}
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
                    setDraft({
                      ...draft,
                      maxInvoiceAgeDays: Number.parseInt(e.target.value, 10) || 0,
                    })
                  }
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <input
                  type="checkbox"
                  className="fd-checkbox"
                  checked={draft.strictTaxIdCheck}
                  onChange={(e) => setDraft({ ...draft, strictTaxIdCheck: e.target.checked })}
                />
                {t.profileStrictTax}
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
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
                {lang === 'zh'
                  ? '切换主体将立即重跑全批发票抬头合规核验'
                  : 'Switching entity immediately re-audits all invoices'}
              </span>
              <div style={{ display: 'flex', gap: 7 }}>
                <button type="button" className="fd-btn" onClick={onClose}>
                  {t.modalCancel}
                </button>
                <button type="submit" className="fd-btn fd-btn-primary">
                  {draft.mode === 'new' ? t.profileCreateAndSwitch : t.modalSave}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
