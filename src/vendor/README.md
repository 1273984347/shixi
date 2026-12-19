# src/vendor —— 第三方库（内联进单文件产物）

> 真相源位置说明：`index.html` / `shixi-mobile.html` 是**构建产物**，真相源在 `src/`。
> 本目录的文件由 `src/manifest.json` 的 `js` 数组**按序原样拼接**进产物（不做打包、不做压缩）。

## gsap.min.js（GSAP 3.15.1）

| 项 | 值 |
|---|---|
| 版本 | 3.15.1（npm `latest`） |
| 来源 | npm 官方 tarball `gsap-3.15.1.tgz`（`npm pack gsap@3.15.1`） |
| 文件 | `package/dist/gsap.min.js` → 本目录 `gsap.min.js` |
| 体积 | 73,357 字节（71.6 KB，未压缩未 tree-shake） |
| tarball SHA512 | `eb7ca35911568f74113f550eb83f24722742732de7c5bd66311a701ebff1251bcf7e6f46b5639714061488bd2ba357e03eada7639dcb47ef7ca40832f41ba606` |
| npm integrity | `sha512-63yjWRFWj3QRP1UOuD8kcidCcy3nxb1mMRpwHr/xJRvPfm9GtWOXFAYUiL0ro1fgPq2nY53LR+98pAgy9BumBg==`（已与上行的 hex 双向核对一致） |
| 许可 | GSAP Standard "No Charge" License（Webflow，2025-04-30 起全量免费含商用；**非开源**，勿改品牌声明） |

### 为什么 vendor 而不是 npm 依赖

- 项目**零 npm 依赖**（`package.json` 无 dependencies），构建是**纯文本拼接**（`scripts/build-app.js`）。
  ⇒ 加 npm 依赖会引入"构建期从 node_modules 取文件"的第二步，破坏"src/ 自包含 ⇒ 产物可复现"的不变式。
- 手机版是**单独发给手机、浏览器打开即用**的产物（`shixi-mobile.html`）⇒ 库必须内联，
  外链 CDN 会被 CSP 的 `script-src` 拦、且断网即碎。

### 更新版本的操作（别手改本文件内容）

```bash
npm pack gsap@3.15.1 --pack-destination <tmp>
tar -xzf gsap-3.15.1.tgz -C <tmp> package/dist/gsap.min.js
# 校验 tarball 哈希与 registry integrity 一致后，再覆盖本目录 gsap.min.js
```

### 刻意**未**引入的 GSAP 插件（别盲目加）

| 插件 | 体积 | 为什么不引 |
|---|---|---|
| Draggable + InertiaPlugin | 43 KB | v3.98.0 背卡「左滑记得 / 右滑忘了」手势用**原生 Pointer Events + `gsap.quickTo`** 实现 ⇒ 零体积增量，且拖拽位移与「点击翻面」能在**同一事件流**里区分（Draggable 反而要把两套手势拆开）。拖拽惯性自算（位移阈值 + 速度阈值）。 |
| Flip | 15 KB | 本项目视图切换是 `innerHTML` 全量替换 ⇒ **跨视图不存在共享元素**，Flip 无处可用；视图转场用 core timeline 做入场即可。 |
| ScrollTrigger | 41 KB | 统计页简单 reveal 用 CSS `animation-timeline: view()` 就够；scrub/pin 暂无需求。 |
| SplitText / MorphSVG / DrawSVG | — | 本批无对应场景。 |

⚠️ 换版本必须同步更新：本表（版本/体积/哈希）、`src/manifest.json`（顺序不变）、
`CHANGELOG.md` 版本段、`src/js/23-motion.js` 顶部注释里的版本号。
