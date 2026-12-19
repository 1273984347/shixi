# 第三方组件与许可声明（Third-Party Notices）

本项目（时习 / shixi）的**自有代码与自编示例内容**以根目录 [LICENSE](LICENSE) 的 MIT 许可发布；
下列第三方组件/字体仍受其各自许可约束，**MIT 许可不覆盖它们**，随仓库保留其原始声明与许可文本。

## 1. GSAP 3.15.1（动效库）

- **文件**：`src/vendor/gsap.min.js`（按序原样内联进单文件产物；版本 / 哈希 / 升级步骤见 `src/vendor/README.md`）
- **来源**：npm `gsap@3.15.1`（`dist/gsap.min.js`），未做修改
- **许可**：GSAP Standard "No Charge" License（Webflow；2025-04-30 起全量免费含商用，**非开源许可**）
- **义务**：保留文件头版权/品牌声明，不得修改品牌声明、不得将 GSAP 本身作为独立产品再分发/售卖。
- 详见 <https://gsap.com/standard-license> 与 `src/vendor/gsap.min.js` 文件头注释。

## 2. 得意黑 Smiley Sans

- **用途**：标题级 display 字体（经子集化后内联进 `src/styles/00-fonts.css`，族名 `zk-display`）
- **来源**：<https://github.com/atelier-anchor/smiley-sans>
- **许可**：SIL Open Font License 1.1（含 Reserved Font Name `<Smiley>` 与 `<得意黑>`；衍生字体不得沿用保留名——本项目已改族名）
- **许可文本**：`fonts/OFL-SmileySans.txt`

## 3. 资源圆体 Resource Han Rounded

- **用途**：界面正文字体（子集化后内联进 `src/styles/00-fonts.css`，族名 `zk-rounded`）
- **许可**：SIL Open Font License 1.1（含 `Source` 保留名字样）
- **许可文本**：`fonts/OFL-License.txt`

## 4. 示例数据与界面素材

- `sample/` 下的示例题、模板与讲义为**本项目自编**（非真实历年真题/教材），随代码以 MIT 许可发布。
- `assets/` 下的界面图标与插画为本项目自用素材；如用于其他项目请自行确认素材来源与使用的合规性。

> 说明：公开仓库**不包含**任何历年真题、教材原文或其派生整理资料。
