# 时习（shixi）

**简体中文** | [English](README.en.md)

> 学而时习之，不亦说乎。

**时习** 是一个单文件、离线可用的刷题 / 练习应用：打开一个 HTML 文件就能开始学。
自带间隔重复（FSRS）排期、知识树解锁、整卷模考、错题本、背卡、学习报告与进度导入导出。

- **单文件、零运行时依赖**：`index.html` 双击即用（CSS/JS/字体/GSAP 全部内联，无外部请求）。
- **手机版**：`shixi-mobile.html` 把题库与图片一并内联成一个文件，传到手机浏览器直接打开。
- **公开仓库范围**：代码 + 构建工具链 + **最小示例数据**（`sample/`，自编演示题，非真实真题）。
  真实题库 / 教材资料因版权原因不随公开仓发布。
- **在线演示**：<https://1273984347.github.io/shixi/> （GitHub Pages，用 `sample/` 示例数据运行）

## 功能

- **学**：知识树 / 年份树、整卷模考（按科目卷面结构组卷、限时判分）、背卡牌组（要点卡 / 讲义卡 / 时政卡等）。
- **测**：知识点练习（断点续答）、考前冲刺、多选 / 匹配 / 填空 / 主观题等多种题型。
- **补**：错题本与复习排期（FSRS 遗忘曲线，稳定性达标毕业）、考前总扫荡、学情面板（掌握热力 / 弱项）。
- **进度**：练习热力图、每日配额、考试倒计时、多考期管理、周报 / 月报 / 年报、进度备份导入导出。

> 公开仓库里的 `index.html` / `shixi-mobile.html` 是用 `sample/` 自编示例数据构建的演示版本
> （覆盖 15043 / 15044 / 15040 / 101 / 201 与 808·00504 讲义卡，含单选 / 多选 / 匹配 / 完形 / 主观题），
> 用于验证构建链与体验交互；接入自己的题库方式见 [DEVELOPMENT.md](DEVELOPMENT.md)。

## 界面预览

| 首页（学习地图 · 今日计划） | 答题与即时反馈 |
|---|---|
| ![首页](assets/screenshots/home-desktop.png) | ![答题反馈](assets/screenshots/quiz-feedback.png) |

| 手机首页 | 手机答题 |
|---|---|
| ![手机首页](assets/screenshots/mobile-home.png) | ![手机答题](assets/screenshots/mobile-quiz.png) |

## 快速开始

```bash
# 方式一：直接用已随仓库入库的演示产物
#   浏览器打开 index.html（桌面），或把 shixi-mobile.html 发到手机打开

# 方式二：本地重新构建 / 开发
npm install
npx playwright install chromium   # 仅测试需要
npm run build                     # 用 sample/ 重建全部生成物
npm test                          # 回归套件 + 门禁
```

## 目录结构

| 路径 | 说明 |
|---|---|
| `src/` | 应用源码（HTML 模板、CSS、JS、数据、字体样式、vendor） |
| `scripts/` | 构建与打包脚本（拼接 `index.html`、内联手机版、图标/字体/素材处理等） |
| `lib/` | 题库管线模块（路径真相源、解析器、去重、频次等） |
| `tests/`、`tools/` | 回归套件与诊断/探针工具 |
| `sample/` | 公开最小示例数据（自编，非真题） |
| `assets/`、`fonts/` | 界面素材与字体许可文本 |
| `packages/shixi-core/` | 从内核段抽取的 FSRS/时钟纯函数包（生成物，Node 侧可 require） |
| `data/` | 节点定义源与科目规则表 |

## 文档

- [DEVELOPMENT.md](DEVELOPMENT.md) —— 开发环境、数据根、构建与测试命令、可选 Python 依赖
- [CONTRIBUTING.md](CONTRIBUTING.md) —— 参与贡献的约定
- [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) —— 第三方组件与字体许可
- [LICENSE](LICENSE) —— MIT（仅覆盖项目自有代码与自编内容）

## 免责声明

- 本项目为个人开源项目，**与任何考试主管部门、院校、出版社或商业培训机构无关**。
- 界面交互风格参考了游戏化学习产品的设计思路，但与本项目不存在隶属或合作关系。
- 仓库自带 `sample/` 为自编示例数据，不代表任何真实考试内容；公开仓库不包含历年真题与教材原文。
