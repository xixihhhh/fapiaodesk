import { useMemo, useRef, useState } from 'react';
import { X, QrCode, Sparkles, CheckCircle2, AlertCircle, ImagePlus } from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  type CompanyProfile,
  type InvoiceCategory,
  type InvoiceRecord,
} from '@engine/types';
import { formatCNY } from '@engine/money';
import { parseQrBatch, SAMPLE_QR_STRINGS } from '@engine/qr-parser';
import { scanInvoiceQrFromImageFile } from '@engine/qr-image';
import { STRINGS, type Lang } from '../i18n';

interface QrImportModalProps {
  lang: Lang;
  companyProfile: CompanyProfile;
  onImport: (records: InvoiceRecord[]) => void;
  onClose: () => void;
}

export function QrImportModal({
  lang,
  companyProfile,
  onImport,
  onClose,
}: QrImportModalProps) {
  const t = STRINGS[lang];
  const [rawText, setRawText] = useState('');
  const [inheritBuyer, setInheritBuyer] = useState(true);
  const [defaultSeller, setDefaultSeller] = useState('');
  const [defaultTaxRate, setDefaultTaxRate] = useState('6%');
  const [defaultCategory, setDefaultCategory] = useState<InvoiceCategory | ''>('');
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);

  const batch = useMemo(
    () =>
      parseQrBatch(rawText, {
        buyerName: inheritBuyer ? companyProfile.companyName : '',
        buyerTaxId: inheritBuyer ? companyProfile.taxId : '',
        sellerName: defaultSeller.trim() || undefined,
        taxRate: defaultTaxRate || undefined,
        category: defaultCategory || undefined,
      }),
    [rawText, inheritBuyer, companyProfile.companyName, companyProfile.taxId, defaultSeller, defaultTaxRate, defaultCategory],
  );

  const handleInsertSample = () => {
    setRawText(SAMPLE_QR_STRINGS.join('\n'));
    setScanStatus(null);
  };

  const handleScanImages = async (files: FileList) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;
    const decodedLines: string[] = [];
    const failedNames: string[] = [];

    for (const f of arr) {
      const res = await scanInvoiceQrFromImageFile(f, f.name, {
        buyerName: inheritBuyer ? companyProfile.companyName : '',
        buyerTaxId: inheritBuyer ? companyProfile.taxId : '',
      });
      if (res.ok && res.qrText) {
        decodedLines.push(res.qrText);
      } else {
        failedNames.push(f.name);
      }
    }

    if (decodedLines.length > 0) {
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${decodedLines.join('\n')}` : decodedLines.join('\n')));
      setScanStatus(
        lang === 'zh'
          ? `已从截图识别 ${decodedLines.length} 条国税二维码${failedNames.length > 0 ? `（${failedNames.length} 张未检出）` : ''}`
          : `Decoded ${decodedLines.length} invoice QR(s) from image${failedNames.length > 0 ? ` (${failedNames.length} not detected)` : ''}`,
      );
    } else {
      setScanStatus(
        lang === 'zh'
          ? `未在图片中识别到有效发票二维码：${failedNames.join(', ')}`
          : `No valid Chinese invoice QR detected in: ${failedNames.join(', ')}`,
      );
    }
  };

  const handleConfirm = () => {
    if (batch.records.length === 0) return;
    onImport(batch.records);
    onClose();
  };

  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div
        className="fd-modal"
        style={{ maxWidth: 680 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <QrCode size={15} />
            {t.qrModalTitle}
          </div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="fd-modal-body">
          <input
            ref={imgInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              if (e.target.files) void handleScanImages(e.target.files);
              e.target.value = '';
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <span className="fd-card-sub">
              {lang === 'zh'
                ? '粘贴国税发票二维码串，或直接上传微信发票截图 / 纸质发票照片本地识别二维码'
                : 'Paste Chinese VAT / 数电票 QR strings, or pick an invoice screenshot / photo to scan locally in RAM'}
            </span>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                className="fd-btn fd-btn-sm"
                onClick={() => imgInputRef.current?.click()}
              >
                <ImagePlus size={12} />
                {t.qrUploadImage}
              </button>
              <button
                type="button"
                className="fd-btn fd-btn-sm"
                onClick={handleInsertSample}
              >
                <Sparkles size={12} />
                {t.qrInsertSample}
              </button>
            </div>
          </div>

          {scanStatus && (
            <div className="fd-card-sub" style={{ color: 'var(--emerald)', fontWeight: 600 }}>
              {scanStatus}
            </div>
          )}

          <textarea
            className="fd-textarea mono"
            rows={6}
            placeholder={
              '01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店 | 税率=6%\n01,10,011002300111,88451209,150.00,20251219,09876543211234567890,3B1D'
            }
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            autoFocus
          />

          <div className="fd-form-grid" style={{ gridTemplateColumns: '1.3fr 0.8fr 0.9fr' }}>
            <div className="fd-field">
              <label>{lang === 'zh' ? '默认销方名称（可选）' : 'Default Seller (Optional)'}</label>
              <input
                placeholder={lang === 'zh' ? '行内未指定 | 销方=... 时生效' : 'Fallback if not specified inline'}
                value={defaultSeller}
                onChange={(e) => setDefaultSeller(e.target.value)}
              />
            </div>
            <div className="fd-field">
              <label>{lang === 'zh' ? '默认税率' : 'Default Tax Rate'}</label>
              <select value={defaultTaxRate} onChange={(e) => setDefaultTaxRate(e.target.value)}>
                <option value="">{lang === 'zh' ? '不拆税 (0%)' : 'No VAT split'}</option>
                <option value="3%">3%</option>
                <option value="6%">6%</option>
                <option value="9%">9%</option>
                <option value="13%">13%</option>
              </select>
            </div>
            <div className="fd-field">
              <label>{lang === 'zh' ? '默认分类（可选）' : 'Category (Optional)'}</label>
              <select
                value={defaultCategory}
                onChange={(e) => setDefaultCategory(e.target.value as InvoiceCategory | '')}
              >
                <option value="">{lang === 'zh' ? '自动智能识别' : 'Auto-classify'}</option>
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {lang === 'zh' ? CATEGORY_META[cat].zh : CATEGORY_META[cat].en}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <input
              type="checkbox"
              className="fd-checkbox"
              checked={inheritBuyer}
              onChange={(e) => setInheritBuyer(e.target.checked)}
            />
            {lang === 'zh'
              ? `自动绑定当前企业抬头：${companyProfile.companyName} (${companyProfile.taxId})`
              : `Assign active buyer profile: ${companyProfile.companyName} (${companyProfile.taxId})`}
          </label>

          {/* Live deterministic preview */}
          {batch.items.length > 0 && (
            <div className="fd-qr-preview">
              <div className="fd-qr-preview-head">
                <span style={{ fontWeight: 700, fontSize: 12 }}>
                  {lang === 'zh' ? '实时解析与校验预览' : 'Live Validation Preview'}
                </span>
                <span className="mono" style={{ fontSize: 11.5 }}>
                  <span style={{ color: 'var(--emerald)', fontWeight: 600 }}>
                    ✓ {batch.successCount} {lang === 'zh' ? '有效' : 'valid'}
                  </span>
                  {batch.errorCount > 0 && (
                    <span style={{ color: 'var(--vermilion)', fontWeight: 600, marginLeft: 10 }}>
                      ✖ {batch.errorCount} {lang === 'zh' ? '格式错误' : 'invalid'}
                    </span>
                  )}
                </span>
              </div>

              <div className="fd-qr-preview-list">
                {batch.items.map((item) => (
                  <div
                    key={item.lineNumber}
                    className={`fd-qr-row ${item.ok ? 'ok' : 'err'}`}
                  >
                    {item.ok && item.record ? (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                          <CheckCircle2 size={13} style={{ color: 'var(--emerald)', flexShrink: 0 }} />
                          <span className="mono" style={{ fontWeight: 600, fontSize: 11.5 }}>
                            {item.record.invoiceNumber}
                          </span>
                          <span className="fd-fmt-tag mono">
                            {item.meta?.isShudianpiao ? '数电' : `代码:${item.record.invoiceCode?.slice(-4)}`}
                          </span>
                          <span className="fd-card-sub mono">{item.record.issueDate}</span>
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                              fontSize: 11.5,
                            }}
                          >
                            {item.record.sellerName}
                          </span>
                        </div>
                        <span className="mono" style={{ fontWeight: 700, flexShrink: 0 }}>
                          {formatCNY(item.record.totalAmountCents)}
                        </span>
                      </>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--vermilion)' }}>
                        <AlertCircle size={13} style={{ flexShrink: 0 }} />
                        <span className="mono" style={{ fontSize: 11.5 }}>
                          L{item.lineNumber}: {item.error}
                        </span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="fd-modal-foot">
          <span className="fd-card-sub">
            {lang === 'zh'
              ? '导入后自动进入 20 位防重、税号核验、DP 凑额与 A4 拼版流程'
              : 'Imported invoices immediately flow into Dedup, Tax-ID check, DP Matcher & Export'}
          </span>
          <div style={{ display: 'flex', gap: 7 }}>
            <button type="button" className="fd-btn" onClick={onClose}>
              {t.modalCancel}
            </button>
            <button
              type="button"
              className="fd-btn fd-btn-primary"
              disabled={batch.successCount === 0}
              onClick={handleConfirm}
            >
              {lang === 'zh'
                ? `导入 ${batch.successCount} 张发票`
                : `Import ${batch.successCount} Invoice(s)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
