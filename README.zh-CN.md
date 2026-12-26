<div align="center">

<img src="docs/assets/demo.gif" alt="FapiaoDesk 报销台 v0.3.0 实机动态演示 — 真中文 PDF 解析、发票截图二维码扫描、实时零上传隐私审计、跨月重报红牌拦截、DP 精确凑额与 A4 双联拼版" width="100%" />

# FapiaoDesk 报销台

**100% 本地离线数电票（XML / OFD / 真中文 PDF / 发票截图二维码）与网约车行程单报销工作台**

*`pdfjs-dist` 真中文 PDF 解析 · 微信发票截图二维码本地扫描 · 实时零上传隐私审计弹窗 · 390px 手机端单手底栏导航 · 多公司抬头一键切换 · 20 位数电票跨月防重 · DP 精确凑额 · A4 无损拼版 & 财务 Excel 导出*

**免费、开源（MIT）、零云端上传的 WPS 发票助手 / 扫描全能王本地替代方案**

[![立即使用_离线PWA版](https://img.shields.io/badge/立即使用_离线PWA工作台-xixihhhh.github.io%2Ffapiaodesk-15803D?style=flat-square)](https://xixihhhh.github.io/fapiaodesk/)
[![CI](https://img.shields.io/github/actions/workflow/status/xixihhhh/fapiaodesk/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xixihhhh/fapiaodesk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xixihhhh/fapiaodesk?style=flat-square&color=C81E1E)](https://github.com/xixihhhh/fapiaodesk/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0C0C0E?style=flat-square)](LICENSE)

[**English Documentation**](README.md) · [**直接打开本地离线 PWA 工作台 →**](https://xixihhhh.github.io/fapiaodesk/) · [**零 404 命令行批量用法**](#-命令行用法零-404-npx)

</div>

---

## 为什么做 FapiaoDesk（报销台）？

每个月整理报销时，我们常常要面对几十张 **全电/数电票（XML / OFD / 税务局压缩 CIDFont PDF / 微信发票截图二维码）** 和 **滴滴 / 高德 / 12306 行程单**：
- 市面商用工具（WPS 发票助手、扫描全能王等）把 **OFD 解析、A4 拼版去水印、跨月查重、Excel 导出** 锁在年费会员里；
- 更让人不安的是，公司税号、差旅路线、消费商户和报销明细全都要上传到第三方云端服务器；
- 多主体集团员工/自由顾问经常要在总公司、子公司税号之间来回切抬头，用 Excel 手工凑 `¥1,500` 额度算到眼花，20 位数电票号一打开还会变成 `2.5112E+19` 科学计数法！

**FapiaoDesk v0.3.0（报销台）** 采用 **100% 纯本地确定性 TypeScript 引擎**（零网络上传、零外链 CDN、零大模型幻觉、全程整数「分」运算杜绝浮点误差），同时提供 **桌面 & 手机端自适应离线 PWA 工作台** 与 **零 404 CLI 批处理工具**。

### v0.3.0 生产级新增能力

- **真中文 PDF 坐标解析（`pdfjs-dist` 全本地离线打包）**：内置 `pdfjs-dist` 与全本地打包的 Worker 及中文 GB CMap（零外链 CDN，同步写入 `sw.js` 离线缓存），提取真实文字与坐标矩阵（`str` / `transform`），按 Y 坐标聚类还原多栏阅读行，在浏览器与 Node CLI 双端可靠解析税务局压缩 CIDFont 数电票 PDF 与滴滴 / 12306 行程单。
- **微信发票截图 / 纸质发票照片直接扫码入账（`jsqr` + `BarcodeDetector`）**：拖放区与导入框原生支持 `PNG / JPEG / WebP` 图片；丢入微信发票截图或拍照纸质票，在浏览器内存自动调用原生 `BarcodeDetector` 与纯 JS `jsqr`（自动扫描左上角国税二维码区域），直接解码官方发票二维码串并进入台账、跨月查重与税号合规审计。
- **可点击「100% 本地离线 · 零上传」实时隐私审计弹窗**：点击顶栏绿色隐私徽章即可展开由 `PerformanceObserver` 驱动的细线审计弹窗，实时展示 `Uploaded Bytes: 0 B · External Requests: 0` 及飞行模式断网验真提示。
- **浏览器语言自动识别**：严格按 `URL ?lang=zh|en` → `localStorage` → `navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en'` 自动适配中英文界面。
- **390px 手机端单手底栏导航与响应式布局**：新增底部四标签固定导航（`台账 / 凑单 / A4 拼版 / 防重库`）、紧凑 2×2 KPI 带与零横向溢出排版，手机端单手即可流畅查重、凑单与导出。
- **零 404 GitHub Release `npx` 命令**：文档与离线安装引导内的所有 CLI 命令均直指官方 Release 归档包，开箱即跑不报 404。

### 核心能力一览

| 痛点场景 | FapiaoDesk v0.3.0 本地确定性方案 |
| :--- | :--- |
| **敏感税务文件隐私** | **100% 离线 PWA + 顶栏可点实时 `PerformanceObserver` 零上传审计弹窗**，开飞行模式照常工作 |
| **真中文 PDF / XML / OFD / 截图二维码** | `pdfjs-dist` 本地解析压缩 CIDFont 中文 PDF + `jsqr` 识别发票截图二维码 + 国税 XML & OFD ZIP |
| **多公司抬头税号核验** | 保存多套总/子公司税号，顶栏一键切换即时重跑全批合规核验，自动拦截个人抬头 / 错抬头 |
| **跨月重复报销红牌阻断** | 基于精确 **20 位数电票号** 持久化本地防重台账，重投立即红牌拦截并指明历史批次；支持 JSON 备份/合并恢复 |
| **动态规划精确凑额器** | `< 2ms` 整数分折半搜索 / 动态规划求解，支持「≤额度最大化」与「最接近额度」、按分类筛选、星标锁定必选票，给出 **Top-3 最优组合** |
| **滴滴 / 高德行程单自动配对** | 按精确到「分」的金额 + 平台与日期邻近度自动绑定对应交通发票，金额**绝不重复计入总额**，A4 拼版时**强制同页紧邻排布** |
| **A4 无损双联 / 四联拼版打印** | 交互式所见即所得 A4 预览：支持 **15mm 左侧装订留白与三孔定位、虚线裁剪线、红章防裁安全内距**，导出含「人民币大写封面汇总单」的多页可打印 PDF |
| **财务级 Excel (`.xlsx`) & CSV** | 纯 JS 生成 3 工作表 OOXML `.xlsx`（`报销明细` / `分类汇总` / `行程与审计`），内置真实 `=SUM` / `=SUMIF` / `=COUNTIF` 公式，**20 位票号强制文本存储绝不变科学计数法** |

---

## 实机界面预览

打开 [**https://xixihhhh.github.io/fapiaodesk/**](https://xixihhhh.github.io/fapiaodesk/) 即可直接体验（桌面端与 390px 手机端均原生适配）。内置 **「12月报销包」**（16 份真实构造的 XML / OFD / PDF 文件：12 张合规数电票 + 2 份滴滴/高德行程单 + 1 张跨月重复票 + 1 张错税号票），2 秒跑通全流程。

### 综合工作台：跨月重报红牌阻断 + 精确 ¥1,500 DP 凑额 + A4 实时预览
<img src="docs/assets/workbench-light.png" alt="FapiaoDesk 暖雪花石纸面工作台" width="100%" />

### A4 无损双联 / 四联拼版打印工作室（15mm 装订边 · 虚线裁剪 · 行程单紧邻同页）
<img src="docs/assets/imposition-studio.png" alt="FapiaoDesk A4 拼版工作室" width="100%" />

### 曜石黑深色主题 & 完整英文双语界面（一键应用 Top-1 精确凑额组合）
<img src="docs/assets/workbench-dark-en.png" alt="FapiaoDesk 曜石黑深色模式与英文界面" width="100%" />

---

## 命令行用法（零 404 `npx`）

需 **Node.js >= 20**，直接通过 GitHub Release 归档包运行（无需发布 npm 即可 100% 运行）：

```bash
# 查看帮助（免全局安装）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk --help

# 1. 在本地生成 16 份真实感 12 月报销包（真实 XML / OFD ZIP / FlateDecode PDF）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk demo ./dec-invoices

# 2. 扫描目录（含 pdfjs-dist 真中文 PDF）、跨月查重、核验企业税号（CI 遇阻断返回退出码 2）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk scan ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --fail-on-blocker

# 3. 二维码串快录（支持单条字符串或每行一条的 .qr / .txt 文件）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk qr "01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店 | 税率=6%" \
  --buyer-tax-id 91110108MA01FAPIAO

# 4. 动态规划精确凑额 ¥1,500.00（输出 Top-3 最优发票组合）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 5. 一键导出财务 3 表 Excel (.xlsx)、UTF-8 BOM CSV 与 A4 双联可打印 PDF
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/12月报销汇总.xlsx \
  --csv ./out/12月报销明细.csv \
  --pdf ./out/12月A4拼版打印.pdf

# 6. 将合规已报销发票归档至本地防重库，下月自动拦截重复报销
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025年12月差旅报销"
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz fapiaodesk ledger list

# 可选：从 GitHub Release 归档包全局安装
npm install -g https://github.com/xixihhhh/fapiaodesk/releases/download/v0.3.0/fapiaodesk-0.3.0.tgz
```

---

## 桌面端快捷键（Web 工作台）

| 按键 | 功能 |
| :---: | :--- |
| `1` / `2` / `3` / `4` | 切换「台账与查重 / DP 凑额器 / A4 拼版 / 跨月防重库与备份」 |
| `Q` | 打开国税发票二维码串 / 截图拍照快录面板 |
| `D` | 一键加载 12 月真实感报销包（16 份真实文件） |
| `M` | 一键应用当前 `#1` 最优 DP 凑额组合 |
| `N` | 手工补录纸质或电子发票 |
| `E` / `P` | 立即导出财务 `.xlsx` / 立即导出 A4 拼版 `.pdf` |
| `T` / `L` | 切换暖雪花石浅色与曜石黑深色 · 切换中英文界面 |
| `?` | 打开快捷键速查面板 |

---

## 本地开发与验证

```bash
git clone https://github.com/xixihhhh/fapiaodesk.git
cd fapiaodesk
npm ci
npm run typecheck   # 全仓库严格 TypeScript 类型检查
npm run build       # 构建 dist/ (CLI + 库) 与 docs/ (离线 PWA + 本地 pdfjs worker/cmaps + sw.js)
npm test            # 运行全部 Vitest 核心引擎与 CLI 端到端测试
npm run dev         # 启动本地开发预览服务器
```

## 开源协议

基于 [MIT](LICENSE) 协议开源 © 2026 xixihhhh
