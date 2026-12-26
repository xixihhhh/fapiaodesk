<div align="center">

<img src="docs/assets/demo.gif" alt="FapiaoDesk 报销台 v0.2.0 实机动态演示 — 跨月重报红牌拦截、多公司抬头税号一键切换、二维码快录、DP 精确凑额与 A4 双联拼版" width="100%" />

# FapiaoDesk 报销台

**100% 本地离线数电票（XML / OFD / PDF / 二维码快录）与网约车行程单报销工作台**

*可安装离线桌面 PWA · 多公司抬头税号一键切换 · 国税二维码扫码快录 · 20 位数电票跨月防重 · 整数分动态规划精确凑额 · A4 无损拼版打印 & 财务 Excel 一键导出*

**免费、开源（MIT）、零云端上传的 WPS 发票助手 / 扫描全能王本地替代方案**

[![立即使用_离线PWA版](https://img.shields.io/badge/立即使用_离线PWA工作台-xixihhhh.github.io%2Ffapiaodesk-15803D?style=flat-square)](https://xixihhhh.github.io/fapiaodesk/)
[![CI](https://img.shields.io/github/actions/workflow/status/xixihhhh/fapiaodesk/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xixihhhh/fapiaodesk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xixihhhh/fapiaodesk?style=flat-square&color=C81E1E)](https://github.com/xixihhhh/fapiaodesk/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0C0C0E?style=flat-square)](LICENSE)

[**English Documentation**](README.md) · [**直接打开本地离线 PWA 工作台 →**](https://xixihhhh.github.io/fapiaodesk/) · [**命令行批量用法**](#-命令行用法-npx-fapiaodesk)

</div>

---

## 为什么做 FapiaoDesk（报销台）？

每个月整理报销时，我们常常要面对几十张 **全电/数电票（XML / OFD / PDF / 扫码枪二维码串）** 和 **滴滴 / 高德 / 12306 行程单**：
- 市面商用工具（WPS 发票助手、扫描全能王等）把 **OFD 解析、A4 拼版去水印、跨月查重、Excel 导出** 锁在年费会员里；
- 更让人不安的是，公司税号、差旅路线、消费商户和报销明细全都要上传到第三方云端服务器；
- 多主体集团员工/自由顾问经常要在总公司、子公司税号之间来回切抬头，用 Excel 手工凑 `¥1,500` 额度算到眼花，20 位数电票号一打开还会变成 `2.5112E+19` 科学计数法！

**FapiaoDesk v0.2.0（报销台）** 采用 **100% 纯本地确定性 TypeScript 引擎**（零网络上传、零大模型幻觉、全程整数「分」运算杜绝浮点误差），同时提供 **可离线安装的桌面 PWA 工作台** 与 **可自动化批处理的 CLI 工具**。

### v0.2.0 生产级新增能力

- **真离线可安装桌面应用 (PWA)**：内置专属矢量图标（`192×192` / `512×512`）、`manifest.webmanifest`、版本化 Cache-First Service Worker (`sw.js`)，以及顶栏一键 **「安装离线桌面版」** 按钮，彻底断网也能打开处理报销。
- **多公司抬头税号一键切换器**：本地持久化保存多个报销主体（公司名称 + 18 位统一社会信用代码 + 可选默认报销额度），顶栏一键切换后**立即重算全批发票抬头合规结果**。
- **国税发票二维码串 / 扫码枪快录**：支持批量粘贴多条国税增值税与数电票二维码串（`01,32,,<20位票号>,<金额>,<YYYYMMDD>,,<CRC>` 及传统 10/12 位代码 + 8 位票号），严格校验公历日期、金额与 4 位十六进制 CRC，支持 `| 销方=... | 税率=6%` 行内元数据，导入后直接进入查重、DP 凑额与导出全流程（CLI 同步支持 `fapiaodesk qr`）。
- **防重历史库与多公司抬头 JSON 备份恢复**：一键导出版本化 `fapiaodesk-backup` v2 JSON 完整备份，换机恢复时支持严格结构校验及 **「安全合并（自动去重）」/「完全覆盖替换」** 两种模式，并向下兼容 v0.1 历史台账文件。

### 核心能力一览

| 痛点场景 | FapiaoDesk v0.2.0 本地确定性方案 |
| :--- | :--- |
| **敏感税务文件隐私** | **100% 离线 PWA / 本机终端内存解析**，断网可用，零文件上传、零埋点 |
| **数电票 XML / OFD / PDF / 二维码** | 原生解析国税 `EInvoice` XML、`GB/T 33190-2016` OFD ZIP、`FlateDecode`/CMap PDF 及国税标准二维码串 |
| **多公司抬头税号核验** | 保存多套总/子公司税号，顶栏一键切换即时重跑全批合规核验，自动拦截个人抬头 / 错抬头 |
| **跨月重复报销红牌阻断** | 基于精确 **20 位数电票号** 持久化本地防重台账，重投立即红牌拦截并指明历史批次；支持 JSON 备份/合并恢复 |
| **动态规划精确凑额器** | `< 2ms` 整数分折半搜索 / 动态规划求解，支持「≤额度最大化」与「最接近额度」、按分类筛选、星标锁定必选票，给出 **Top-3 最优组合** |
| **滴滴 / 高德行程单自动配对** | 按精确到「分」的金额 + 平台与日期邻近度自动绑定对应交通发票，金额**绝不重复计入总额**，A4 拼版时**强制同页紧邻排布** |
| **A4 无损双联 / 四联拼版打印** | 交互式所见即所得 A4 预览：支持 **15mm 左侧装订留白与三孔定位、虚线裁剪线、红章防裁安全内距**，导出含「人民币大写封面汇总单」的多页可打印 PDF |
| **财务级 Excel (`.xlsx`) & CSV** | 纯 JS 生成 3 工作表 OOXML `.xlsx`（`报销明细` / `分类汇总` / `行程与审计`），内置真实 `=SUM` / `=SUMIF` / `=COUNTIF` 公式，**20 位票号强制文本存储绝不变科学计数法** |

---

## 实机界面预览

打开 [**https://xixihhhh.github.io/fapiaodesk/**](https://xixihhhh.github.io/fapiaodesk/) 即可直接体验（点击右上角 **「安装离线桌面版」** 即可装入系统程序坞/开始菜单）。内置 **「12月报销包」**（16 份真实构造的 XML / OFD / PDF 文件：12 张合规数电票 + 2 份滴滴/高德行程单 + 1 张跨月重复票 + 1 张错税号票），2 秒跑通全流程。

### 综合工作台：跨月重报红牌阻断 + 精确 ¥1,500 DP 凑额 + A4 实时预览
<img src="docs/assets/workbench-light.png" alt="FapiaoDesk 暖雪花石纸面工作台" width="100%" />

### A4 无损双联 / 四联拼版打印工作室（15mm 装订边 · 虚线裁剪 · 行程单紧邻同页）
<img src="docs/assets/imposition-studio.png" alt="FapiaoDesk A4 拼版工作室" width="100%" />

### 曜石黑深色主题 & 完整英文双语界面（一键应用 Top-1 精确凑额组合）
<img src="docs/assets/workbench-dark-en.png" alt="FapiaoDesk 曜石黑深色模式与英文界面" width="100%" />

---

## 命令行用法 (`npx fapiaodesk`)

需 **Node.js >= 20**，适合月度批量归档、自动化脚本与财务流水线：

```bash
# 全局安装或直接通过 npx 运行
npm install -g fapiaodesk

# 1. 在本地生成 16 份真实感 12 月报销包（真实 XML / OFD ZIP / FlateDecode PDF）
fapiaodesk demo ./dec-invoices

# 2. 扫描目录、跨月查重、核验企业税号（CI 中可加 --fail-on-blocker 遇阻断返回退出码 2）
fapiaodesk scan ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --fail-on-blocker

# 3. 二维码串快录（支持单条字符串或每行一条的 .qr / .txt 文件）
fapiaodesk qr "01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店 | 税率=6%" \
  --buyer-tax-id 91110108MA01FAPIAO

# 4. 动态规划精确凑额 ¥1,500.00（输出 Top-3 最优发票组合）
fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 5. 一键导出财务 3 表 Excel (.xlsx)、UTF-8 BOM CSV 与 A4 双联可打印 PDF
fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/12月报销汇总.xlsx \
  --csv ./out/12月报销明细.csv \
  --pdf ./out/12月A4拼版打印.pdf

# 6. 将合规已报销发票归档至本地防重库，下月自动拦截重复报销
fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025年12月差旅报销"
fapiaodesk ledger list
```

---

## 桌面端快捷键（Web 工作台）

| 按键 | 功能 |
| :---: | :--- |
| `1` / `2` / `3` / `4` | 切换「台账与查重 / DP 凑额器 / A4 拼版 / 跨月防重库与备份」 |
| `Q` | 打开国税发票二维码串 / 扫码枪快录面板 |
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
npm run build       # 构建 dist/ (CLI + 库) 与 docs/ (离线 PWA 静态版 + sw.js)
npm test            # 运行 68 项 Vitest 核心引擎与 CLI 端到端测试
npm run dev         # 启动本地开发预览服务器
```

## 开源协议

基于 [MIT](LICENSE) 协议开源 © 2026 xixihhhh
