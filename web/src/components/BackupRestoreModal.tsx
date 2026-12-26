import { useMemo, useRef, useState } from 'react';
import { X, Upload, CheckCircle2, AlertCircle, ShieldCheck } from 'lucide-react';
import {
  validateAndParseBackup,
  type BackupRestoreMode,
  type FapiaoDeskBackup,
} from '@engine/backup';
import { STRINGS, type Lang } from '../i18n';

interface BackupRestoreModalProps {
  lang: Lang;
  currentLedgerCount: number;
  currentProfileCount: number;
  onRestore: (backup: FapiaoDeskBackup, mode: BackupRestoreMode) => void;
  onClose: () => void;
}

export function BackupRestoreModal({
  lang,
  currentLedgerCount,
  currentProfileCount,
  onRestore,
  onClose,
}: BackupRestoreModalProps) {
  const t = STRINGS[lang];
  const [rawJson, setRawJson] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [mode, setMode] = useState<BackupRestoreMode>('merge');
  const fileRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => {
    if (!rawJson.trim()) return null;
    return validateAndParseBackup(rawJson);
  }, [rawJson]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFileName(f.name);
    setRawJson(await f.text());
    e.target.value = '';
  };

  const handleConfirm = () => {
    if (!parsed || !parsed.ok) return;
    onRestore(parsed.backup, mode);
    onClose();
  };

  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div
        className="fd-modal"
        style={{ maxWidth: 580 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <ShieldCheck size={15} />
            {t.backupRestoreTitle}
          </div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(e) => void handleFileChange(e)}
        />

        <div className="fd-modal-body">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span className="fd-card-sub">
              {lang === 'zh'
                ? '选择 FapiaoDesk v2 完整备份（防重库 + 多公司抬头）或 v1 历史台账 JSON，亦可直接粘贴内容。'
                : 'Select a FapiaoDesk v2 full backup (claim history + company profiles) or legacy v1 ledger JSON.'}
            </span>
            <button
              type="button"
              className="fd-btn fd-btn-primary fd-btn-sm"
              style={{ flexShrink: 0 }}
              onClick={() => fileRef.current?.click()}
            >
              <Upload size={12.5} />
              {lang === 'zh' ? '选择 JSON 文件' : 'Choose JSON File'}
            </button>
          </div>

          {fileName && (
            <div className="fd-card-sub mono" style={{ fontSize: 11.5 }}>
              {lang === 'zh' ? '已载入文件：' : 'Loaded file: '}
              <strong>{fileName}</strong>
            </div>
          )}

          <textarea
            className="fd-textarea mono"
            rows={5}
            placeholder={
              lang === 'zh'
                ? '在此粘贴备份 JSON 内容，或点击右上角按钮选择 .json 备份文件...'
                : 'Paste backup JSON here, or choose a .json backup file above...'
            }
            value={rawJson}
            onChange={(e) => {
              setRawJson(e.target.value);
              setFileName(null);
            }}
          />

          {/* Validation status */}
          {parsed && !parsed.ok && (
            <div className="fd-inline-error">
              <AlertCircle size={14} />
              <span>
                {lang === 'zh' ? '备份校验失败：' : 'Validation failed: '}
                {parsed.error}
              </span>
            </div>
          )}

          {parsed && parsed.ok && (
            <div className="fd-backup-summary">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--emerald)', fontWeight: 700, fontSize: 12.5 }}>
                <CheckCircle2 size={14} />
                {lang === 'zh' ? '备份结构校验通过' : 'Backup Validated Successfully'}
                <span className="fd-fmt-tag mono" style={{ marginLeft: 'auto' }}>
                  {parsed.sourceFormat === 'v2-full' ? 'v2 FULL' : 'v1 LEGACY'}
                </span>
              </div>
              <div className="fd-backup-stats mono">
                <span>
                  {lang === 'zh' ? '历史防重记录：' : 'Claimed invoices: '}
                  <strong>{parsed.backup.ledger.length}</strong>
                </span>
                <span>
                  {lang === 'zh' ? '企业抬头配置：' : 'Company profiles: '}
                  <strong>{parsed.backup.profiles.length}</strong>
                </span>
                <span>
                  {lang === 'zh' ? '导出时间：' : 'Exported: '}
                  {parsed.backup.exportedAt.slice(0, 10)}
                </span>
              </div>
              {parsed.warnings.map((w, i) => (
                <div key={i} className="fd-cell-warn">
                  ▲ {w}
                </div>
              ))}
            </div>
          )}

          {/* Restore Mode Toggle */}
          <div className="fd-restore-modes">
            <button
              type="button"
              className={`fd-mode-card ${mode === 'merge' ? 'active' : ''}`}
              onClick={() => setMode('merge')}
            >
              <div className="fd-mode-card-title">
                {lang === 'zh' ? '安全合并（推荐 · 自动去重）' : 'Safe Merge (Duplicate-Safe)'}
              </div>
              <div className="fd-card-sub">
                {lang === 'zh'
                  ? `保留当前 ${currentLedgerCount} 条记录与 ${currentProfileCount} 个抬头，仅合并新增项`
                  : `Keep existing ${currentLedgerCount} claims & ${currentProfileCount} profiles; add new unique items`}
              </div>
            </button>
            <button
              type="button"
              className={`fd-mode-card ${mode === 'replace' ? 'active danger' : ''}`}
              onClick={() => setMode('replace')}
            >
              <div className="fd-mode-card-title">
                {lang === 'zh' ? '完全覆盖替换' : 'Full Replace'}
              </div>
              <div className="fd-card-sub">
                {lang === 'zh'
                  ? '用备份内容替换当前防重库与企业抬头（适合换机恢复）'
                  : 'Replace local ledger & profiles with backup (ideal for device migration)'}
              </div>
            </button>
          </div>
        </div>

        <div className="fd-modal-foot">
          <span className="fd-card-sub">
            {lang === 'zh' ? '100% 本地解析，备份文件绝不上传云端' : 'Validated 100% locally in browser RAM'}
          </span>
          <div style={{ display: 'flex', gap: 7 }}>
            <button type="button" className="fd-btn" onClick={onClose}>
              {t.modalCancel}
            </button>
            <button
              type="button"
              className={`fd-btn ${mode === 'replace' ? 'fd-btn-vermilion' : 'fd-btn-primary'}`}
              disabled={!parsed || !parsed.ok}
              onClick={handleConfirm}
            >
              {mode === 'merge' ? t.backupConfirmMerge : t.backupConfirmReplace}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
