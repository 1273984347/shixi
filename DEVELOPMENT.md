# 开发指南（Development）

## 环境要求

- **Node.js ≥ 20**（版本见 `.nvmrc`）
- **Playwright chromium**（仅跑浏览器回归套件需要）：
  ```bash
  npm install
  npx playwright install chromium
  ```
- **Python 3 + Pillow（可选）**：只用于 `scripts/optimize-icons.py` / `scripts/optimize-materials.py` 重新生成素材轻量层。
  未安装时 `npm run build` 会自动跳过这两步并打印提示（优化产物已入库且脚本幂等，不影响构建结果）。
  需要时安装：`python3 -m pip install Pillow`（或用环境变量 `SHIXI_PYTHON` 指定解释器，如 `SHIXI_PYTHON="py -3"`）。
- **fontTools 等字体构建依赖（可选）**：仅重跑 `scripts/build-fonts.py` 时需要；原始字体文件不随仓库分发，
  请按 `fonts/OFL-*.txt` 与 `src/styles/00-fonts.css` 头部说明准备源字体。

## 数据根（`sample/` 与自定义题库）

构建与测试读取的数据目录由 `lib/paths.js` 的 `DATA_ROOT` 决定，规则（确定性）：

1. 环境变量 `SHIXI_DATA_ROOT`（相对仓库根或绝对路径）优先；
2. 否则仓库根存在 `资料/` 目录时使用 `资料/`；
3. 否则使用公开最小示例目录 `sample/`。

公开仓库只带 `sample/`（自编演示题）。接入自己的题库时，让目录结构与 `sample/` 一致即可：

```
<你的数据根>/
  已接入题库/<课程目录>/...        # 真题 / 补充题库 / 教材整理 等
  资料仓/<课程目录>/...           # 资料型科目与讲义
  项目文档/模拟题库/...           # 可选（md 模拟题库）
```

科目注册表（课程代码 / 目录名 / 体系）的唯一真相源是 `lib/paths.js` 的 `COURSE_REGISTRY`。

## 常用命令

```bash
npm run build            # 全量重建：题库 → 模板 → 图标/素材 → 讲义卡 → index.html → core → 手机版
npm test                 # 回归套件 + 门禁（数量以 package.json 的 scripts.test 为准）
npm run test:smoke       # 单套直调：smoke / flow / feature / adversarial / parse 等
node scripts/check-generated.js   # 生成物门禁（比对 git HEAD；提交后跑才有效）
npm run ab:check         # A/B 逐字对照（改渲染路径后应 14/14 一致）
node scripts/check-perf-budget.js # 性能预算与基线守卫
node scripts/check-rust-gate.js c # 语言栈决策门：方案 C 健康检查（b1/b2/all 判 Rust 局部触发条件，见 docs/reports/2026-12-25-Rust重写可行性调研报告.md §6）
node scripts/test-rust-gate.js    # 决策门通用自测（T1–T6，独立于 npm test）
node scripts/test-rust-gate-b1.js # B1 启动条件专项自测（沙箱 10 项 + 可选慢正样本）
node scripts/test-rust-gate-b2.js # B2 启动条件专项自测（沙箱 11 项，含 ELIGIBLE 正样本）
node scripts/check-rust-gate.js a # 方案 A 结构性决策门（判据源 data/constraints.json + A7 字节余量）
node scripts/test-rust-gate-a.js  # 方案 A 结构性决策门专项自测（沙箱 12 项）
```

构建链顺序（`package.json` 的 `build` 脚本）：
`build:bank → build:templates → build:icons → build:optimize-icons（可选）→ build:optimize-materials（可选）
→ build:ui-icons → build:lecture-cards → build:app → build:core → build:mobile`。

## 生成物（不要手改）

以下文件由脚本生成并入库，改动真相源后重跑 `npm run build`：

- `parsed_bank.json`、`bank-ext.js`、`templates-book.js`
- `src/data/lecture-cards.js`、`src/data/course-icons.js`、`src/data/ui-icon-paths.js`
- `src/styles/00-fonts-charset.json`、`src/styles/00-fonts-display-charset.json`、`src/styles/display-glyphs.json`
- `index.html`、`shixi-mobile.html`、`packages/shixi-core/index.js`

`node scripts/check-generated.js` 会逐项比对工作区与 `git HEAD`，并做「src/ 现构建结果 vs 入库产物」的
反向自证；改了源码/数据却没重建会被判红。

## 测试与样例模式说明

- 测试读取的数据与构建同一数据根（公开仓为 `sample/`，本地若有 `资料/` 则为 `资料/`）。
- 依赖「完整题库规模 / 年份卷 / 特定科目」的套件在最小样例模式（`DATA_ROOT === 'sample'`）下会显式
  SKIP 并打印原因：`feature-test`、`adversarial-test`、`lecture-test`、`lecture-single-test`、
  `lecture00504-test`、`exam-paper-test`、`question-type-cloze-test`；其余套件在样例模式下仍实际运行。
- 公开快照不含内部任务清单/变更日志时，`scripts/check-todos.js` 与 `scripts/check-generated.js`
  的版本段闸门会自动跳过并打印提示（本地开发若需要这些闸门，请保留自己的任务清单与更新日志）。

## 维护者：导出公开快照

公开仓是私有开发仓的过滤快照（不含 `资料/`、内部工作文档与真实题库产物）。维护者在私有仓提交后执行：

```bash
# 同步进已有的公开仓本地克隆（保留其历史并提交）
node scripts/export-public.js --out <public-clone-dir> --commit --msg "release: ..."
# 或导出到新目录（含初始提交）
node scripts/export-public.js --out <new-dir>
```

脚本流程：检查工作区干净 → 按白名单复制跟踪文件 → 用 `sample/` 重建 demo 产物 → 临时 git 提交并跑
`check-generated.js`（不通过即中止）→ 同步到目标克隆。发布时在公开仓打 tag 并创建 Release（附 demo 单文件 `shixi-mobile.html`）。

一键发布公开仓（导出同步 + 推送 main + 打 tag + Release 附 demo 单文件；自动读取 `Store.VERSION`）：

```bash
node scripts/release-public.js --clone <public-clone-dir> --dry-run   # 先看计划
node scripts/release-public.js --clone <public-clone-dir> --msg "release: vX.Y.Z …"
```

更新 README 截图（需先导出公开快照，避免截到私有真实题库内容）：

```bash
node scripts/export-public.js --out <public-snapshot-dir>
node scripts/capture-screenshots.js --base <public-snapshot-dir> --out assets/screenshots
```

## 界面与产物约束

- `index.html` 必须是**单文件**：CSS/JS/字体/GSAP 全部内联、无外部请求、`file://` 双击可用。
- 运行时零依赖（`node_modules/` 只用于测试与构建）。
- 界面上不使用 emoji 作为图标（`scripts/check-emoji-icons.js` 门禁）。
- `data/constraints.json` 的 `singleFileOffline` 是方案 A（全量 Rust 重写）结构性判据源；当前为 `true`，改为 `false` 须附书面产品决策记录（见 `docs/reports/2026-12-25-Rust重写可行性调研报告.md` §十一）。
