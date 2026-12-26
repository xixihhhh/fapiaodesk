import { useState } from 'react';
import { ChevronDown, ChevronUp, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import {
  CATEGORY_META,
  type AuditReport,
} from '@engine/types';
import {
  POLICY_CAPPED_CATEGORIES,
  applyPolicyPreset,
  resolveEffectiveTargetYear,
  type PolicyCappedCategory,
  type ReimbursementPolicy,
} from '@engine/policy';
import { centsToYuan } from '@engine/money';
import type { Lang } from '../i18n';

interface PolicyEngineBarProps {
  lang: Lang;
  policy: ReimbursementPolicy;
  auditReport: AuditReport;
  referenceDate: string;
  onChangePolicy: (next: ReimbursementPolicy) => void;
}

export function PolicyEngineBar({
  lang,
  policy,
  auditReport,
  referenceDate,
  onChangePolicy,
}: PolicyEngineBarProps) {
  const [expanded, setExpanded] = useState(false);

  const effectiveYear = resolveEffectiveTargetYear(policy, referenceDate);

  const policyIssues = auditReport.issues.filter(
    (i) =>
      i.code === 'CROSS_YEAR_INVOICE' ||
      i.code === 'STALE_INVOICE_DATE' ||
      i.code === 'CATEGORY_SINGLE_CAP_EXCEEDED' ||
      i.code === 'CATEGORY_DAILY_CAP_EXCEEDED' ||
      i.code === 'PERSONAL_OR_MISSING_BUYER_TAX_ID',
  );
  const policyBlockers = policyIssues.filter((i) => i.severity === 'blocker').length;
  const policyWarnings = policyIssues.filter((i) => i.severity === 'warning').length;

  const updateCustom = (patch: Partial<ReimbursementPolicy>) => {
    onChangePolicy({
      ...policy,
      ...patch,
      presetId: 'custom',
    });
  };

  const updateCap = (
    cat: PolicyCappedCategory,
    field: 'singleItemCapCents' | 'dailyCapCents',
    rawYuan: string,
  ) => {
    const parsed = Number.parseFloat(rawYuan);
    const cents = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 0;
    onChangePolicy({
      ...policy,
      presetId: 'custom',
      categoryCaps: {
        ...policy.categoryCaps,
        [cat]: {
          ...policy.categoryCaps[cat],
          [field]: cents,
        },
      },
    });
  };

  return (
    <section
      className="fd-card fd-policy-card"
      aria-label={lang === 'zh' ? '企业报销风控规则引擎' : 'Enterprise Reimbursement Policy Engine'}
      data-testid="policy-engine-panel"
    >
      <div className="fd-policy-bar">
        <div className="fd-policy-left">
          <div className="fd-policy-title">
            <ShieldCheck size={14} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
            <span>{lang === 'zh' ? '企业风控规则引擎' : 'Policy Engine'}</span>
          </div>

          <div className="fd-policy-presets" role="group" aria-label="Policy Presets">
            <button
              type="button"
              className={`fd-pill ${policy.presetId === 'standard' ? 'active' : ''}`}
              data-testid="policy-preset-standard"
              onClick={() => onChangePolicy(applyPolicyPreset('standard', policy.targetYear))}
            >
              {lang === 'zh' ? '标准互联网' : 'Standard'}
            </button>
            <button
              type="button"
              className={`fd-pill ${policy.presetId === 'strict' ? 'active' : ''}`}
              data-testid="policy-preset-strict"
              onClick={() => onChangePolicy(applyPolicyPreset('strict', policy.targetYear))}
            >
              {lang === 'zh' ? '严格财务' : 'Strict Finance'}
            </button>
            <button
              type="button"
              className={`fd-pill ${policy.presetId === 'custom' ? 'active' : ''}`}
              data-testid="policy-preset-custom"
              onClick={() => {
                if (policy.presetId !== 'custom') {
                  onChangePolicy({ ...policy, presetId: 'custom' });
                }
                setExpanded(true);
              }}
            >
              {lang === 'zh' ? '自定义' : 'Custom'}
            </button>
          </div>
        </div>

        <div className="fd-policy-right">
          <div className="fd-policy-summary-chips">
            {policy.crossYearEnabled && (
              <span className="fd-policy-chip mono">
                {lang === 'zh' ? `跨年≠${effectiveYear}` : `Year≠${effectiveYear}`}
              </span>
            )}
            {policy.staleDaysEnabled && (
              <span className="fd-policy-chip mono">
                {lang === 'zh' ? `≤${policy.maxInvoiceAgeDays}天` : `≤${policy.maxInvoiceAgeDays}d`}
              </span>
            )}
            {policy.categoryCapsEnabled && (
              <span className="fd-policy-chip mono">
                {lang === 'zh'
                  ? `餐¥${Math.round(policy.categoryCaps.dining.singleItemCapCents / 100)} · 交¥${Math.round(policy.categoryCaps.transport.singleItemCapCents / 100)} · 住¥${Math.round(policy.categoryCaps.lodging.singleItemCapCents / 100)}`
                  : `Din ¥${Math.round(policy.categoryCaps.dining.singleItemCapCents / 100)} · Trn ¥${Math.round(policy.categoryCaps.transport.singleItemCapCents / 100)} · Htl ¥${Math.round(policy.categoryCaps.lodging.singleItemCapCents / 100)}`}
              </span>
            )}
            {policyBlockers > 0 ? (
              <span className="fd-status-tag blocked mono" data-testid="policy-violation-badge">
                {policyBlockers} {lang === 'zh' ? '阻断' : 'Blk'}
              </span>
            ) : policyWarnings > 0 ? (
              <span className="fd-status-tag warning mono" data-testid="policy-violation-badge">
                {policyWarnings} {lang === 'zh' ? '超限/提醒' : 'Warn'}
              </span>
            ) : (
              <span className="fd-status-tag cleared" data-testid="policy-violation-badge">
                {lang === 'zh' ? '规则全过' : 'All Pass'}
              </span>
            )}
          </div>

          <button
            type="button"
            className="fd-btn fd-btn-sm"
            data-testid="policy-expand-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <SlidersHorizontal size={12} />
            <span>{lang === 'zh' ? '规则配置' : 'Rules'}</span>
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="fd-policy-grid" data-testid="policy-config-drawer">
          {/* Rule 1: Cross-Year Blocker */}
          <div className="fd-policy-rule-box">
            <label className="fd-policy-rule-head">
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={policy.crossYearEnabled}
                onChange={(e) => updateCustom({ crossYearEnabled: e.target.checked })}
              />
              <span>{lang === 'zh' ? '1. 跨年发票拦截' : '1. Cross-Year Blocker'}</span>
            </label>
            <div className="fd-policy-rule-controls">
              <span className="fd-cell-sub">
                {lang === 'zh' ? '目标报销年度' : 'Target Year'}
              </span>
              <select
                className="fd-input mono"
                style={{ height: 26, padding: '0 6px', fontSize: 11.5 }}
                value={policy.targetYear}
                data-testid="policy-target-year-select"
                onChange={(e) => updateCustom({ targetYear: Number(e.target.value) })}
              >
                <option value={0}>
                  {lang === 'zh' ? `自动 (${effectiveYear})` : `Auto (${effectiveYear})`}
                </option>
                <option value={2026}>2026</option>
                <option value={2025}>2025</option>
                <option value={2024}>2024</option>
              </select>
            </div>
          </div>

          {/* Rule 2: Stale / Expired Invoice Warning */}
          <div className="fd-policy-rule-box">
            <label className="fd-policy-rule-head">
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={policy.staleDaysEnabled}
                onChange={(e) => updateCustom({ staleDaysEnabled: e.target.checked })}
              />
              <span>{lang === 'zh' ? '2. 超期发票提醒' : '2. Stale Invoice Alert'}</span>
            </label>
            <div className="fd-policy-rule-controls">
              <span className="fd-cell-sub">
                {lang === 'zh' ? '最大有效天数' : 'Max Age (days)'}
              </span>
              <input
                type="number"
                className="fd-input mono"
                style={{ width: 76, height: 26, textAlign: 'right' }}
                min={1}
                max={730}
                value={policy.maxInvoiceAgeDays}
                data-testid="policy-stale-days-input"
                onChange={(e) =>
                  updateCustom({
                    maxInvoiceAgeDays: Math.max(1, Number.parseInt(e.target.value, 10) || 90),
                  })
                }
              />
            </div>
          </div>

          {/* Rule 4: Corporate Buyer Tax-ID Gate */}
          <div className="fd-policy-rule-box">
            <label className="fd-policy-rule-head">
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={policy.requireCorporateBuyerTaxId}
                onChange={(e) =>
                  updateCustom({ requireCorporateBuyerTaxId: e.target.checked })
                }
              />
              <span>
                {lang === 'zh' ? '4. 个人抬头 / 缺失税号校验' : '4. Corporate Tax-ID Check'}
              </span>
            </label>
            <div className="fd-policy-rule-controls">
              <span className="fd-cell-sub">
                {lang === 'zh' ? '命中处理级别' : 'Severity'}
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className={`fd-pill ${policy.personalBuyerSeverity === 'blocker' ? 'danger-active' : ''}`}
                  onClick={() => updateCustom({ personalBuyerSeverity: 'blocker' })}
                >
                  {lang === 'zh' ? '阻断' : 'Block'}
                </button>
                <button
                  type="button"
                  className={`fd-pill ${policy.personalBuyerSeverity === 'warning' ? 'active' : ''}`}
                  onClick={() => updateCustom({ personalBuyerSeverity: 'warning' })}
                >
                  {lang === 'zh' ? '预警' : 'Warn'}
                </button>
              </div>
            </div>
          </div>

          {/* Rule 3: Category Single-Item & Daily Cap Matrix */}
          <div className="fd-policy-rule-box fd-policy-caps-box">
            <label className="fd-policy-rule-head">
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={policy.categoryCapsEnabled}
                onChange={(e) => updateCustom({ categoryCapsEnabled: e.target.checked })}
              />
              <span>
                {lang === 'zh'
                  ? '3. 餐费 · 交通 · 住宿 单笔与单日限额 (CNY)'
                  : '3. Dining · Transport · Lodging Single & Daily Caps (CNY)'}
              </span>
            </label>
            <div className="fd-policy-caps-grid">
              {POLICY_CAPPED_CATEGORIES.map((cat) => (
                <div key={cat} className="fd-policy-cap-row">
                  <span className="fd-policy-cap-name">
                    {lang === 'zh' ? CATEGORY_META[cat].shortZh : CATEGORY_META[cat].shortEn}
                  </span>
                  <label className="fd-policy-cap-input">
                    <span>{lang === 'zh' ? '单笔' : '1×'}</span>
                    <input
                      type="number"
                      className="fd-input mono"
                      min={0}
                      step={50}
                      value={Number(centsToYuan(policy.categoryCaps[cat].singleItemCapCents))}
                      onChange={(e) => updateCap(cat, 'singleItemCapCents', e.target.value)}
                    />
                  </label>
                  <label className="fd-policy-cap-input">
                    <span>{lang === 'zh' ? '单日' : 'Day'}</span>
                    <input
                      type="number"
                      className="fd-input mono"
                      min={0}
                      step={50}
                      value={Number(centsToYuan(policy.categoryCaps[cat].dailyCapCents))}
                      onChange={(e) => updateCap(cat, 'dailyCapCents', e.target.value)}
                    />
                  </label>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
