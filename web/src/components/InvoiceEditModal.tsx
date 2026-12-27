import { useState } from 'react';
import { X, Trash2 } from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  type CompanyProfile,
  type InvoiceCategory,
  type InvoiceRecord,
} from '@engine/types';
import { centsToYuan, parseMoneyLoose } from '@engine/money';
import { STRINGS, type Lang } from '../i18n';

interface InvoiceEditModalProps {
  lang: Lang;
  record: InvoiceRecord | null;
  companyProfile: CompanyProfile;
  onSave: (record: InvoiceRecord) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

export function InvoiceEditModal({
  lang,
  record,
  companyProfile,
  onSave,
  onDelete,
  onClose,
}: InvoiceEditModalProps) {
  const t = STRINGS[lang];
  const isNew = record === null;

  const [invoiceNumber, setInvoiceNumber] = useState(record?.invoiceNumber ?? '');
  const [issueDate, setIssueDate] = useState(
    record?.issueDate ?? new Date().toISOString().slice(0, 10),
  );
  const [sellerName, setSellerName] = useState(record?.sellerName ?? '');
  const [sellerTaxId, setSellerTaxId] = useState(record?.sellerTaxId ?? '');
  const [buyerName, setBuyerName] = useState(record?.buyerName ?? companyProfile.companyName);
  const [buyerTaxId, setBuyerTaxId] = useState(record?.buyerTaxId ?? companyProfile.taxId);
  const [itemSummary, setItemSummary] = useState(record?.itemSummary ?? '*餐饮服务*工作餐费');
  const [category, setCategory] = useState<InvoiceCategory>(record?.category ?? 'dining');
  const [withoutTaxStr, setWithoutTaxStr] = useState(
    record ? centsToYuan(record.amountWithoutTaxCents) : '100.00',
  );
  const [taxStr, setTaxStr] = useState(record ? centsToYuan(record.taxAmountCents) : '6.00');
  const [totalStr, setTotalStr] = useState(record ? centsToYuan(record.totalAmountCents) : '106.00');
  const [verified, setVerified] = useState(record?.verified ?? true);

  const syncTotal = (nextWithout: string, nextTax: string) => {
    const w = parseMoneyLoose(nextWithout);
    const tx = parseMoneyLoose(nextTax);
    if (w !== null && tx !== null) {
      setTotalStr(centsToYuan(w + tx));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const wCents = parseMoneyLoose(withoutTaxStr) ?? 0;
    const tCents = parseMoneyLoose(taxStr) ?? 0;
    const totCents = parseMoneyLoose(totalStr) ?? wCents + tCents;

    const updated: InvoiceRecord = record
      ? {
          ...record,
          invoiceNumber: invoiceNumber.trim(),
          issueDate: issueDate.trim(),
          sellerName: sellerName.trim() || '手工补录销方',
          sellerTaxId: sellerTaxId.trim().toUpperCase(),
          buyerName: buyerName.trim(),
          buyerTaxId: buyerTaxId.trim().toUpperCase(),
          itemSummary: itemSummary.trim() || '手工补录费用',
          category,
          amountWithoutTaxCents: wCents,
          taxAmountCents: tCents,
          totalAmountCents: totCents,
          verified,
        }
      : {
          id: `manual-${Date.now().toString(36)}`,
          fileName: `手工补录_${invoiceNumber.trim() || Date.now()}.manual`,
          format: 'manual',
          kind: 'invoice',
          invoiceNumber: invoiceNumber.trim() || `251200000000${Math.floor(10000000 + Math.random() * 89999999)}`,
          issueDate: issueDate.trim(),
          sellerName: sellerName.trim() || '手工补录商户',
          sellerTaxId: sellerTaxId.trim().toUpperCase(),
          buyerName: buyerName.trim(),
          buyerTaxId: buyerTaxId.trim().toUpperCase(),
          itemSummary: itemSummary.trim() || '手工补录费用',
          category,
          amountWithoutTaxCents: wCents,
          taxAmountCents: tCents,
          totalAmountCents: totCents,
          invoiceTypeLabel: '手工录入票据',
          selected: true,
          verified,
        };

    if (record?.travelTicket && tCents !== record.taxAmountCents) {
      updated.travelTicket = {
        ...record.travelTicket,
        deductibleVatCents: record.travelTicket.status === 'valid' ? tCents : 0,
        vatSource: 'manual',
      };
    }
    onSave(updated);
  };

  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div className="fd-modal" onClick={(e) => e.stopPropagation()}>
        <div className="fd-modal-head">
          <div className="fd-card-title">{t.modalEditTitle}</div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="fd-modal-body">
            <div className="fd-form-grid">
              <div className="fd-field">
                <label>{lang === 'zh' ? '发票号码或客票号' : 'Invoice or ticket #'}</label>
                <input
                  className="mono"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="25121100000012345678"
                />
              </div>
              <div className="fd-field">
                <label>{lang === 'zh' ? '开票日期' : 'Issue Date'}</label>
                <input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                />
              </div>
            </div>

            <div className="fd-form-grid">
              <div className="fd-field">
                <label>{lang === 'zh' ? '销售方名称' : 'Seller Name'}</label>
                <input
                  value={sellerName}
                  onChange={(e) => setSellerName(e.target.value)}
                  placeholder={lang === 'zh' ? '例：北京星巴克咖啡有限公司' : 'e.g. Starbucks Beijing'}
                  required
                />
              </div>
              <div className="fd-field">
                <label>{lang === 'zh' ? '销售方税号' : 'Seller Tax ID'}</label>
                <input
                  className="mono"
                  value={sellerTaxId}
                  onChange={(e) => setSellerTaxId(e.target.value)}
                />
              </div>
            </div>

            <div className="fd-form-grid">
              <div className="fd-field">
                <label>{lang === 'zh' ? '购买方抬头' : 'Buyer Name'}</label>
                <input value={buyerName} onChange={(e) => setBuyerName(e.target.value)} />
              </div>
              <div className="fd-field">
                <label>{lang === 'zh' ? '购买方税号' : 'Buyer Tax ID'}</label>
                <input
                  className="mono"
                  value={buyerTaxId}
                  onChange={(e) => setBuyerTaxId(e.target.value)}
                />
              </div>
            </div>

            <div className="fd-form-grid">
              <div className="fd-field">
                <label>{lang === 'zh' ? '项目明细' : 'Line Item Summary'}</label>
                <input value={itemSummary} onChange={(e) => setItemSummary(e.target.value)} />
              </div>
              <div className="fd-field">
                <label>{lang === 'zh' ? '费用分类' : 'Category'}</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as InvoiceCategory)}
                >
                  {ALL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {lang === 'zh' ? CATEGORY_META[c].zh : CATEGORY_META[c].en}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
              <div className="fd-field">
                <label>{lang === 'zh' ? '不含税金额 (元)' : 'Pre-Tax (CNY)'}</label>
                <input
                  className="mono"
                  value={withoutTaxStr}
                  onChange={(e) => {
                    setWithoutTaxStr(e.target.value);
                    syncTotal(e.target.value, taxStr);
                  }}
                />
              </div>
              <div className="fd-field">
                <label>{lang === 'zh' ? '税额 (元)' : 'VAT Tax (CNY)'}</label>
                <input
                  className="mono"
                  value={taxStr}
                  onChange={(e) => {
                    setTaxStr(e.target.value);
                    syncTotal(withoutTaxStr, e.target.value);
                  }}
                />
              </div>
              <div className="fd-field">
                <label>{lang === 'zh' ? '价税合计 (元)' : 'Total (CNY)'}</label>
                <input
                  className="mono"
                  style={{ fontWeight: 700 }}
                  value={totalStr}
                  onChange={(e) => setTotalStr(e.target.value)}
                />
              </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
              <input
                type="checkbox"
                className="fd-checkbox"
                checked={verified}
                onChange={(e) => setVerified(e.target.checked)}
              />
              {lang === 'zh' ? '标记为已人工核验无误' : 'Mark as manually verified'}
            </label>
          </div>

          <div className="fd-modal-foot">
            <div>
              {!isNew && onDelete && record && (
                <button
                  type="button"
                  className="fd-btn"
                  style={{ color: 'var(--vermilion)', borderColor: 'var(--vermilion-border)' }}
                  onClick={() => onDelete(record.id)}
                >
                  <Trash2 size={13} />
                  {t.modalDelete}
                </button>
              )}
            </div>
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
