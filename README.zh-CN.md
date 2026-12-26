<div align="center">

<img src="docs/assets/social-preview.png" alt="FapiaoDesk 报销台 — 100% 本地离线数电票报销工作台" width="100%" />

# FapiaoDesk 报销台

**100% 本地离线数电票（XML / OFD / PDF）与网约车行程单报销工作台**

*20 位数电票跨月防重 · 抬头税号自动核验 · 整数分动态规划精确凑额 · 滴滴/高德行程自动配对 · A4 无损双联/四联拼版打印 & 财务 Excel 一键导出*

**免费、开源（MIT）、零云端上传的 WPS 发票助手 / 扫描全能王本地替代方案**

[![在线离线工作台](https://img.shields.io/badge/立即使用_在线离线版-xixihhhh.github.io%2Ffapiaodesk-15803D?style=flat-square)](https://xixihhhh.github.io/fapiaodesk/)
[![CI](https://img.shields.io/github/actions/workflow/status/xixihhhh/fapiaodesk/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/xixihhhh/fapiaodesk/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/xixihhhh/fapiaodesk?style=flat-square&color=C81E1E)](https://github.com/xixihhhh/fapiaodesk/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-0C0C0E?style=flat-square)](LICENSE)

[**English Documentation**](README.md) · [**直接打开本地离线 Web 工作台 →**](https://xixihhhh.github.io/fapiaodesk/) · [**命令行批量用法**](#-命令行用法-npx-fapiaodesk)

</div>

---

## 为什么做 FapiaoDesk（报销台）？

每个月整理报销时，我们常常要面对几十张 **全电/数电票（XML / OFD / PDF）** 和 **滴滴 / 高德 / 12306 行程单**：
- 市面商用工具（WPS 发票助手、扫描全能王等）把 **OFD 解析、A4 拼版去水印、跨月查重、Excel 导出** 锁在年费会员里；
- 更让人不安的是，公司税号、差旅路线、消费商户和报销明细全都要上传到第三方云端服务器；
- 用 Excel 手工凑 `¥1,500` 差旅/餐补额度算到眼花，20 位数电票号一打开还会变成 `2.5112E+19` 科学计数法！

**FapiaoDesk（报销台）** 采用 **100% 纯本地确定性 TypeScript 引擎**（零网络上传、零大模型幻觉、全程整数「分」运算杜绝浮点误差），同时提供 **打开即用的离线 Web 工作台** 与 **可自动化批处理的 CLI 工具**。

### 核心能力一览

| 痛点场景 | FapiaoDesk 本地确定性方案 |
| :--- | :--- |
| **敏感税务文件隐私** | **100% 浏览器内存 / 本机终端离线解析**，零文件上传、零埋点 |
| **数电票 XML / OFD / PDF 解析** | 原生解析国税标准 `EInvoice` XML、`GB/T 33190-2016` OFD ZIP 压缩包与 `FlateDecode`/CMap PDF |
| **跨月重复报销红牌阻断** | 基于精确 **20 位数电票号** 持久化本地防重台账，重复导入立即红牌拦截并指明**曾于哪个历史批次、哪天报销过** |
| **抬头税号核验 & 连号预警** | 一键核对 18 位统一社会信用代码（拦截个人抬头 / 旧公司错抬头），自动检测同日同销方连号拆单风险 |
| **动态规划精确凑额器** | `< 2ms` 整数分折半搜索 / 动态规划求解，支持「≤额度最大化」与「最接近额度」、按分类筛选、星标锁定必选票，给出 **Top-3 最优组合** |
| **滴滴 / 高德行程单自动配对** | 按精确到「分」的金额 + 平台与日期邻近度自动绑定对应交通发票，金额**绝不重复计入总额**，A4 拼版时**强制同页紧邻排布** |
| **A4 无损双联 / 四联拼版打印** | 交互式所见即所得 A4 预览：支持 **15mm 左侧装订留白与三孔定位、虚线裁剪线、红章防裁安全内距**，导出含「人民币大写封面汇总单」的多页可打印 PDF |
| **财务级 Excel (`.xlsx`) & CSV** | 纯 JS 生成 3 工作表 OOXML `.xlsx`（`报销明细` / `分类汇总` / `行程与审计`），内置真实 `=SUM` / `=SUMIF` / `=COUNTIF` 公式，**20 位票号强制文本存储绝不变科学计数法** |

---

## 实机界面预览

打开 [**https://xixihhhh.github.io/fapiaodesk/**](https://xixihhhh.github.io/fapiaodesk/) 即可直接体验！内置 **「加载 12 月真实感报销包」**（16 份真实构造的 XML / OFD / PDF 文件：12 张合规数电票 + 2 份滴滴/高德行程单 + 1 张跨月重复票 + 1 张错税号票），2 秒跑通全流程。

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

# 3. 动态规划精确凑额 ¥1,500.00（输出 Top-3 最优发票组合）
fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 4. 一键导出财务 3 表 Excel (.xlsx)、UTF-8 BOM CSV 与 A4 双联可打印 PDF
fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/12月报销汇总.xlsx \
  --csv ./out/12月报销明细.csv \
  --pdf ./out/12月A4拼版打印.pdf

# 5. 将合规已报销发票归档至本地防重库，下月自动拦截重复报销
fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025年12月差旅报销"
fapiaodesk ledger list
```

---

## 桌面端快捷键（Web 工作台）

| 按键 | 功能 |
| :---: | :--- |
| `1` / `2` / `3` / `4` | 切换「台账与查重 / DP 凑额器 / A4 拼版 / 跨月防重库」 |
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
npm run build       # 构建 dist/ (CLI + 库) 与 docs/ (GitHub Pages 静态离线版)
npm test            # 运行 52 项 Vitest 核心引擎与 CLI 端到端测试
npm run dev         # 启动本地开发预览服务器
```

## 开源协议

基于 [MIT](LICENSE) 协议开源 © 2026 xixihhhh
