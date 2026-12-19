// ============ 界面图标清单（真相源 · 勿手改）============
// v4.2.0 · F 档：全站禁用 emoji 作为图标 ⇒ 统一改用插画 PNG。
//
// 素材：assets/icons/ui/<key>.png（96×96 透明底，纸感轻 3D 插画风，与 v4.1.0 科目封面同族）。
// 接入：uiIcon(key, cls) 返回 <img> 标签；**路径为字面量** ⇒ scripts/build-single.js 在
//      打包手机单文件版时会把 assets/icons/ 下的路径换成 data URI（桌面端走外链，首屏零负担）。
//
// ⚠️ **为什么走外部路径而不是 data URI 常量**（与 COURSE_ICONS 的做法不同）：
//   COURSE_ICONS 是**运行时按 cid 查表**（源码里没有字面量路径）⇒ 只能内联；
//   而本清单的路径是**字面量** ⇒ 桌面端可外链。
//   ⚠️ v4.1.0 实测：把 165 KB 封面 base64 内联进 index.html ⇒ LCP 260ms→528ms（+102%）。
//   ⇒ 本清单 86 张共 729 KB，**绝不能内联进 index.html**（体积预算也只有 300 KB 余量）。
//
// ⚠️ **缺图即破图**：build-single.js 对 assets/icons/ 下的字面量路径同样做「缺图拒绝出包」。

// 图标语义清单：key → 素材文件名（不含扩展名）
const UI_ICON_KEYS = [
  // 顶栏 HUD
  "xp", "streak", "countdown", "calendar",
  // 底栏
  "map", "profile",
  // 功能芯片 / 入口
  "wrongbook", "newlearn", "exam", "drill", "stats", "cards", "keypoints", "plan",
  "review", "sprint", "filter", "discard", "import", "export", "rollback", "trash",
  "reset", "copy", "diag",
  // 个人页区块
  "cover", "risk", "heat", "flag", "report", "task", "trophy", "palette",
  "fontsize", "darkmode", "folder", "storage", "graduation",
  // 弹层 / 结算
  "celebrate", "thumbup", "strong", "book", "thinking", "crown", "home", "pencil",
  "crossmark", "checkmark", "question", "puzzle", "clock", "exit", "send", "print",
  // 背卡 / 答题
  "brain", "pin", "news", "trashcan2", "sad", "happy", "down", "sparkle",
  "calculator", "chalkboard", "edit", "key", "bell", "shield", "swap", "paperclip",
  "typeface", "globe", "vote", "scales", "sunrise", "moon", "diamond", "school",
  // 题型级
  "q-single", "q-multi", "q-cloze", "q-short", "q-essay", "q-review", "q-new", "q-mock"
];

// ============ 节点语义映射（知识树 / 年份树 徽标）============
// ⚠️ **章节级节点不逐个画插画**（≈63 个）—— 理由见 docs/plans/2026-11-28-v4.2-全站禁用emoji图标方案.md §4.2：
//   ① 章节语义由**节点标题文字**承担（标题就在徽标旁边）；
//   ② 逐个画 ⇒ 90+ 张素材 ⇒ 工期与体积双高，且风格一致性靠人工难保证；
//   ③ 收敛为「**科目色圆底 + 白色章节序号**」⇒ 零素材成本、零体积增量、风格天然统一。
// 题型级节点（单选/多选/填空/简答/论述/综合/真题/预测）用**题型插画**（q-* 共 8 张）。
const NODE_ICON_TYPE = {
  // 史纲（章节级 → 序号徽标；review 综合 → q-review）
  "opium-war": "seq", "taiping": "seq", "westernization": "seq", "wuxu": "seq",
  "xinhai": "seq", "mayfourth": "seq", "cpc-found": "seq", "anti-war": "seq",
  "liberation": "seq", "prc-found": "seq", "reform": "seq",
  // 马原
  "basic-problem": "seq", "materialism": "seq", "dialectics": "seq",
  "epistemology": "seq", "history-materialism": "seq", "commodity": "seq",
  "surplus": "seq", "accumulation": "seq", "monopoly": "seq", "socialism": "seq",
  // 习概
  "new-era": "seq", "new-thought": "seq", "five-in-one": "seq",
  "four-comprehensive": "seq", "military": "seq", "foreign": "seq",
  "party-building": "seq",
  // 考研政治
  "shi-zheng": "seq", "mao-zhong-te": "seq", "si-xiu-fazhi": "seq",
  "shi-gang": "seq", "ma-yuan": "seq",
  // 艺史（题型级 → q-*）
  "single-cn-art": "q-single", "single-western-art": "q-single",
  "single-aesthetics": "q-single",
  "cn-art-history-terms": "q-cloze", "western-art-history-terms": "q-cloze",
  "cn-western-aesthetics-terms": "q-cloze",
  "cn-art-history-essays": "q-short", "western-art-history-essays": "q-short",
  "cn-western-aesthetics-essays": "q-short",
  "cn-art-history-discussions": "q-essay", "western-art-history-discussions": "q-essay",
  "cn-western-aesthetics-discussions": "q-essay",
  "mock-bank": "q-mock",
  // 艺概
  "a504-single-c1": "q-single", "a504-single-c2": "q-single", "a504-single-c3": "q-single",
  "a504-single-c4": "q-single", "a504-single-c5": "q-single", "a504-single-c6": "q-single",
  "a504-single-c7": "q-single",
  "a504-multi": "q-multi", "a504-cloze": "q-cloze",
  "a504-short-c1": "q-short", "a504-short-c2": "q-short", "a504-short-c3": "q-short",
  "a504-short-c4": "q-short", "a504-short-c5": "q-short", "a504-short-c6": "q-short",
  "a504-short-c7": "q-short",
  "a504-essay": "q-essay",
  // 考研英语
  "reading-b": "q-multi", "translation": "q-essay", "writing": "q-essay",
  "cloze": "q-cloze", "vocab-grammar": "q-cloze", "long-sentence": "q-essay",
  "reading-a": "q-single",
  // 年份树
  "2026-10": "q-new", "2026-10-yuce": "q-mock", "2026-4": "q-new",
  "2025-考研": "q-new", "2026-考研": "q-new"
};

// 「综合章节练习 / 综合复习 / 综合练习」在多棵树里重名 ⇒ 单独登记（id 相同但语义一致）
const NODE_ICON_REVIEW = "q-review";
