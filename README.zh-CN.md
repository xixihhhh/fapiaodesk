<div align="center">

<img src="docs/assets/demo.gif" alt="FapiaoDesk 报销台 v0.4.0 实机动态演示 — 一键打包财务交单 ZIP、企业报销风控规则引擎、真中文 PDF 解析、发票截图二维码扫描、跨月重报红牌拦截与 DP 精确凑额" width="100%" />

# FapiaoDesk 报销台

**100% 本地离线数电票（XML / OFD / 真中文 PDF / 发票截图二维码）与网约车行程单报销工作台**

*一键打包财务交单压缩包 (`.zip`) · 企业报销风控规则引擎 · `pdfjs-dist` 真中文 PDF 解析与加密 PDF 本地解锁 · 剪贴板 `Ctrl+V` 二维码截图快录 · 浏览器外部请求记录 · 20 位数电票跨月防重 · DP 精确凑额 · A4 无损拼版 & 财务 Excel 导出*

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

**FapiaoDesk v0.5.0（报销台）** 采用 **100% 纯本地确定性 TypeScript 引擎**（零网络上传、零外链 CDN、零大模型幻觉、全程整数「分」运算杜绝浮点误差），同时提供 **桌面 & 手机端自适应离线 PWA 工作台** 与 **零 404 CLI 批处理工具**。

### v0.5.0 铁路、航空客票和 A4 报销粘贴单

把 12306 铁路电子客票或航空运输电子客票行程单的 XML、XBRL 或可选中文字的 PDF 拖入工作台。首次导入会替换演示批次。展开「客票明细」，核对旅客、出行日期、车次或各航段、起讫站、票价和附加费。打印前在企业抬头中设置报销单位、税号、部门和报销人。

发票号码和客票号都参与批内查重和历史台账查重。退票、作废票会被拦截。凑额和三表 Excel 按整数分计算。[四份合成样本](tests/fixtures/travel)对应两张客票，合计 ¥1,234.56，大写为「壹仟贰佰叁拾肆元伍角陆分」。在源码目录运行以下命令即可复现。

```bash
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz \
  fapiaodesk export ./tests/fixtures/travel --cap 1234.56 \
  --claimant 陆小样 --department 产品组 --batch-date 2026-12-27 \
  --cover-html ./out/cover.html --cover-pdf ./out/cover.pdf \
  --xlsx ./out/report.xlsx --pdf ./out/packet.pdf --zip ./out/reimbursement.zip
```

在 A4 排版设置中可单独下载 PDF、离线 HTML 粘贴单，默认留出 15 毫米装订边。打包时，ZIP 包含 HTML 粘贴单、明细 Excel、首页附带封面的拼版 PDF 和已选原件。关闭封面开关或传入 `--no-cover` 可同时省略 HTML 和 PDF 首页。客票拼版用于汇总，原始文件要另行保留。浏览器仅在当前会话保留原文件，请在刷新前打包。

**报销前请核对原件。** 纯图片扫描件和未识别的排版可能需要手工补录。Excel 标明税额来源。缺少票面税额时，境内客票暂按铁路票价或航空票价加燃油附加费的 9/109 估算，四舍五入到分，不计民航发展基金和其他费用。请由财务确认票面税额及抵扣条件。可查阅[财政部电子凭证会计数据标准](https://kjs.mof.gov.cn/zt/kuaijixinxihuajianshe/dzpzkjsjbzshsd/sjbz/202505/t20250519_3964020.htm)和[税务部门公告](https://zhejiang.chinatax.gov.cn/art/2026/2/3/art_8409_84413.html)。

### v0.4.0 生产级新增能力

- **一键打包财务交单压缩包（`.zip`）**：纯本地打包直发人事 / 财务的标准压缩包，内含 `01_报销明细汇总.xlsx`（3 工作表含公式）、`02_A4省纸排版打印.pdf`（含封面汇总单与 15mm 装订边）以及 `03_原始发票凭证/`（全部已选原始发票与行程单自动规范重命名为 `YYYY-MM-DD_<类别>_¥<金额>_<销方简称>.<ext>`，UTF-8 无乱码且自动防重名）。Web 端一键点击（快捷键 `B`）或 CLI `fapiaodesk pack --zip` 直接生成。
- **企业报销风控规则引擎（`标准互联网 / 严格财务 / 自定义`）**：100% 纯本地运行并持久化在浏览器 `localStorage`，内置 4 大高频财务退单拦截规则：**跨年发票拦截**、**超期发票提醒（默认 180 / 90 天）**、**餐费·交通·住宿单笔与单日限额预警**、**个人抬头或缺失税号校验**；Web 端折叠规则栏即时联动台账红黄牌，CLI 支持 `--policy strict --target-year 2025` 自动化检查。
- **剪贴板 `Ctrl+V / Cmd+V` 截图粘贴 & 加密 PDF 本地解锁**：在工作台任意位置直接粘贴微信 / 支付宝发票二维码截图即可自动识别入账；遇到密码保护的 PDF 发票弹出纯本地内存解锁框（密码绝不上传或落盘）。
- **微信 / 小红书内置浏览器提示、PWA `file_handlers` 与 iPhone 安全区适配**：内置浏览器引导「在浏览器打开」、支持操作系统右键/双击文件直开、适配刘海屏 `viewport-fit=cover`。

### 核心能力一览

| 痛点场景 | FapiaoDesk v0.5.0 本地确定性方案 |
| :--- | :--- |
| **一键交财务/人事归档** | **一键打包 `.zip`**：自动整合可选的 `00_报销粘贴单.html` + `01_报销明细汇总.xlsx` + `02_A4省纸排版打印.pdf` + `03_原始发票凭证/` 规范重命名原件 |
| **企业差旅与税务合规规则** | **企业风控规则引擎（标准互联网 / 严格财务 / 自定义）**：跨年拦截 + 超期天数提醒 + 餐/交/住单笔与单日限额 + 个人抬头拦截 |
| **敏感税务文件隐私** | **100% 离线 PWA + 顶栏可查看浏览器记录的外部资源请求次数**，开飞行模式照常工作 |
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
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk --help

# 1. 在本地生成 16 份真实感 12 月报销包（真实 XML / OFD ZIP / FlateDecode PDF）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk demo ./dec-invoices

# 2. 扫描目录 + 开启企业严格财务风控规则 + 跨月查重（遇阻断返回退出码 2）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk scan ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --policy strict --target-year 2025 --reference-date 2025-12-26 \
  --fail-on-blocker

# 3. 一键打包财务交单压缩包 (.zip：含 Excel + A4 拼版 PDF + 自动重命名原始发票凭证目录)
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk pack ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --zip ./out/12月财务交单包.zip

# 4. 二维码串快录（支持单条字符串或每行一条的 .qr / .txt 文件）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk qr "01,32,,25121100000097531024,248.00,20251220,,A7C4 | 销方=北京大董烤鸭店 | 税率=6%" \
  --buyer-tax-id 91110108MA01FAPIAO

# 5. 动态规划精确凑额 ¥1,500.00（输出 Top-3 最优发票组合）
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk match ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500

# 6. 一键导出财务 3 表 Excel (.xlsx)、UTF-8 BOM CSV 与 A4 双联可打印 PDF
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk export ./dec-invoices \
  --ledger ./dec-invoices/seed-ledger.json \
  --buyer-tax-id 91110108MA01FAPIAO \
  --cap 1500 \
  --layout 2up \
  --binding-margin 15 \
  --xlsx ./out/12月报销汇总.xlsx \
  --csv ./out/12月报销明细.csv \
  --pdf ./out/12月A4拼版打印.pdf

# 7. 将合规已报销发票归档至本地防重库，下月自动拦截重复报销
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk scan ./dec-invoices --buyer-tax-id 91110108MA01FAPIAO --commit "2025年12月差旅报销"
npx -y --package https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz fapiaodesk ledger list

# 可选：从 GitHub Release 归档包全局安装
npm install -g https://github.com/xixihhhh/fapiaodesk/releases/download/v0.5.0/fapiaodesk-0.5.0.tgz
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
| `E` / `P` / `B` | 立即导出财务 `.xlsx` / 导出 A4 拼版 `.pdf` / 一键打包财务交单 `.zip` |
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
