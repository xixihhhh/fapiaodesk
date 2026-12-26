import { X, Keyboard } from 'lucide-react';
import { STRINGS, type Lang } from '../i18n';

interface ShortcutsModalProps {
  lang: Lang;
  onClose: () => void;
}

const ITEMS = [
  { key: '1', zh: '切换至「台账与查重」综合工作台', en: 'Switch to Ledger & Dedup Workbench' },
  { key: '2', zh: '切换至「DP 凑额器」全屏工作室', en: 'Switch to DP Budget Matcher Studio' },
  { key: '3', zh: '切换至「A4 无损拼版」打印工作室', en: 'Switch to A4 Imposition Studio' },
  { key: '4', zh: '切换至「跨月防重库」历史台账与备份', en: 'Switch to Cross-Month History & Backup' },
  { key: 'Ctrl / ⌘ + V', zh: '直接粘贴微信 / 支付宝发票二维码截图并本地识别', en: 'Paste invoice QR screenshot directly from clipboard' },
  { key: 'Q', zh: '打开二维码快录 / 扫码批量导入面板', en: 'Open Chinese Invoice QR Quick-Import' },
  { key: 'D', zh: '加载 12 月真实感报销包 (16 份文件)', en: 'Load December Realistic Demo Batch' },
  { key: 'M', zh: '一键应用当前最优 DP 凑额组合 (#1)', en: 'Apply Top #1 DP Budget Match' },
  { key: 'N', zh: '手工补录一张发票', en: 'Add Manual Invoice Entry' },
  { key: 'E', zh: '立即导出财务多表 Excel (.xlsx)', en: 'Export Finance Excel (.xlsx)' },
  { key: 'P', zh: '立即导出 A4 拼版 PDF (.pdf)', en: 'Export A4 Imposed PDF (.pdf)' },
  { key: 'B', zh: '一键打包财务交单压缩包 (.zip)', en: 'Export 1-Click Finance Bundle (.zip)' },
  { key: 'T', zh: '切换暖雪花石 / 曜石黑主题', en: 'Toggle Alabaster / Obsidian Theme' },
  { key: 'L', zh: '切换 简体中文 / English 界面', en: 'Toggle 简体中文 / English UI' },
  { key: '?', zh: '打开 / 关闭快捷键面板', en: 'Open / Close Shortcuts Modal' },
];

export function ShortcutsModal({ lang, onClose }: ShortcutsModalProps) {
  const t = STRINGS[lang];
  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div className="fd-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <Keyboard size={15} />
            {t.shortcutsTitle}
          </div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>
        <div className="fd-modal-body" style={{ gap: 6 }}>
          {ITEMS.map((item) => (
            <div
              key={item.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '5px 2px',
                borderBottom: '1px solid var(--hairline-inner)',
              }}
            >
              <span style={{ fontSize: 12.5 }}>{lang === 'zh' ? item.zh : item.en}</span>
              <kbd className="fd-kbd">{item.key}</kbd>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
