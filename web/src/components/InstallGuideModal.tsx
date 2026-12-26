import { X, MonitorDown, CheckCircle2, Terminal } from 'lucide-react';
import { STRINGS, type Lang } from '../i18n';

interface InstallGuideModalProps {
  lang: Lang;
  swReady: boolean;
  onClose: () => void;
}

export function InstallGuideModal({ lang, swReady, onClose }: InstallGuideModalProps) {
  const t = STRINGS[lang];
  return (
    <div className="fd-modal-backdrop" onClick={onClose}>
      <div className="fd-modal" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
        <div className="fd-modal-head">
          <div className="fd-card-title">
            <MonitorDown size={15} />
            {t.installGuideTitle}
          </div>
          <button type="button" className="fd-btn fd-btn-ghost fd-btn-icon" onClick={onClose}>
            <X size={15} />
          </button>
        </div>

        <div className="fd-modal-body">
          <div className="fd-backup-summary" style={{ gap: 4 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--emerald)', fontWeight: 700, fontSize: 12.5 }}>
              <CheckCircle2 size={14} />
              {swReady
                ? lang === 'zh'
                  ? '离线 Service Worker 缓存已就绪 — 断网也可打开使用'
                  : 'Offline Service Worker cache ready — works completely offline'
                : lang === 'zh'
                  ? '纯静态本地 PWA — 零服务端依赖、零云端上传'
                  : 'Pure local-first PWA — zero server dependencies or uploads'}
            </div>
            <div className="fd-card-sub">
              {lang === 'zh'
                ? '将 FapiaoDesk 安装为独立桌面应用后，可像原生软件一样从启动台/桌面一键打开，完全离线处理报销发票。'
                : 'Install FapiaoDesk as a standalone desktop app for one-click offline access from your Dock, Start Menu, or Home Screen.'}
            </div>
          </div>

          <div className="fd-install-steps">
            <div className="fd-install-step">
              <strong>Chrome / Edge (macOS · Windows · Linux)</strong>
              <p>
                {lang === 'zh'
                  ? '点击浏览器地址栏右侧的「安装」图标（或菜单 → 投放、保存和分享 → 将页面安装为应用），即可安装到桌面离线使用。'
                  : 'Click the Install icon in the right side of the address bar (or Menu → Cast, save, and share → Install page as app).'}
              </p>
            </div>
            <div className="fd-install-step">
              <strong>Safari (macOS · iOS / iPadOS)</strong>
              <p>
                {lang === 'zh'
                  ? '点击顶部菜单「文件 → 添加到程序坞」(macOS)，或点击「分享 → 添加到主屏幕」(iOS)。'
                  : 'Choose File → Add to Dock (macOS), or tap Share → Add to Home Screen (iOS/iPadOS).'}
              </p>
            </div>
            <div className="fd-install-step">
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Terminal size={12.5} />
                {lang === 'zh' ? '命令行离线批处理 (Node.js >= 20)' : 'Local CLI Batch Mode (Node.js >= 20)'}
              </strong>
              <code className="fd-code-pill mono" style={{ wordBreak: 'break-all' }}>
                npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.4.0/fapiaodesk-0.4.0.tgz fapiaodesk pack ./invoices --cap 1500 --zip bundle.zip
              </code>
            </div>
          </div>
        </div>

        <div className="fd-modal-foot">
          <span className="fd-card-sub">FapiaoDesk v0.4.0 · MIT</span>
          <button type="button" className="fd-btn fd-btn-primary" onClick={onClose}>
            {lang === 'zh' ? '知道了' : 'Got it'}
          </button>
        </div>
      </div>
    </div>
  );
}
