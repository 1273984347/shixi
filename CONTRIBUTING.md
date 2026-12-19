# 贡献指南（Contributing）

欢迎 issue 与 pull request。提交前请确认下面几件事。

## 开始之前

1. 阅读 [DEVELOPMENT.md](DEVELOPMENT.md)，装好依赖（Node ≥ 20、Playwright chromium；Python/Pillow 可选）。
2. 跑一遍 `npm test`，确认改动前基线是绿的。
3. 涉及界面/交互改动时，尽量同时补/改对应回归断言（见 `tests/`）；涉及构建产物时不要手改生成物。

## 提交约定

- **不要手改生成物**：`index.html`、`shixi-mobile.html`、`parsed_bank.json`、`bank-ext.js`、
  `templates-book.js`、`src/data/lecture-cards.js`、`src/data/course-icons.js`、`src/data/ui-icon-paths.js`、
  `packages/shixi-core/index.js` 等都由脚本生成。改 `src/` 或 `sample/` 后跑 `npm run build`。
- **改动后必跑**：`npm test`（回归套件 + 门禁）与 `node scripts/check-generated.js`；若改了数据源，请一并提交重建后的产物。
- **提交信息**：建议使用简短的类型前缀（`feat:` / `fix:` / `docs:` / `test:` / `chore:`），正文说明「改了什么、为什么、怎么验证的」。
- **一次 PR 聚焦一件事**：避免把无关重构与功能混在同一个 PR 里，方便审阅与回滚。

## 内容与版权

- 公开仓库只接受**自编或已获授权**的示例内容；请勿提交历年真题原文、教材原文或未获授权的资料整理。
- 新增示例题请放在 `sample/` 下，并保持现有 Markdown 格式与 frontmatter 约定（参考 `sample/` 现有文件）。

## 许可证

提交贡献即表示你同意以 [LICENSE](LICENSE) 中的 MIT 许可发布你的代码与自编内容。
第三方组件与字体许可见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
