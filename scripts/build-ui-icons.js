#!/usr/bin/env node
/**
 * scripts/build-ui-icons.js —— 界面图标路径表生成（v4.2.0 · F 档）
 *
 * 用途：扫 assets/icons/ui/*_opt.png ⇒ 生成 src/data/ui-icon-paths.js（语义 key → **字面量路径**）。
 * ⚠️ v4.3.0（P1-4）：应用引用的是**优化产物** `<key>_opt.png`（14px 可辨度后处理，边缘能量 +31%）；
 *   原始生成图在 `assets/icons/ui/_src/`（只读，勿改）⇒ 见 scripts/optimize-icons.py。
 *
 * ⚠️ **为什么路径必须是字面量**（本脚本存在的唯一理由）：
 *   scripts/build-single.js 靠**源码文本层的正则**把本地图片路径换成 data URI；
 *   若路径写成 "assets/icons/ui/" + key + ".png" 拼接式 ⇒ 源码里不是完整字面量
 *   ⇒ 正则匹配不到 ⇒ 手机单文件版保留相对路径 ⇒ **全站图标破图**（v4.1.0 踩过的同款坑）。
 *   ⇒ 逐个展开写字面量路径。
 *
 * ⚠️ **与 COURSE_ICONS 的做法差异**（别照抄那个）：
 *   COURSE_ICONS 是**运行时按 cid 查表**（源码无字面量路径）⇒ 只能内联成 data URI 常量；
 *   本表路径是字面量 ⇒ 桌面端可外链（首屏零负担）⇒ **禁 data URI 内联进 index.html**
 *   （v4.1.0 实测：165 KB 封面 base64 内联 ⇒ LCP 260ms→528ms，+102%）。
 *
 * 用法：node scripts/build-ui-icons.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ICON_DIR = path.join(ROOT, 'assets', 'icons', 'ui');
const OUT = path.join(ROOT, 'src', 'data', 'ui-icon-paths.js');

// 语义 key 清单（顺序 = UI_ICON_KEYS 的顺序，保证产物稳定可比对）
const KEYS = [
  "xp", "streak", "countdown", "calendar", "map", "profile",
  "wrongbook", "newlearn", "exam", "drill", "stats", "cards", "keypoints", "plan",
  "review", "sprint", "filter", "discard", "import", "export", "rollback", "trash",
  "reset", "copy", "diag",
  "cover", "risk", "heat", "flag", "report", "task", "trophy", "palette",
  "fontsize", "darkmode", "folder", "storage", "graduation",
  "celebrate", "thumbup", "strong", "book", "thinking", "crown", "home", "pencil",
  "crossmark", "checkmark", "question", "puzzle", "clock", "exit", "send", "print",
  "brain", "pin", "news", "trashcan2", "sad", "happy", "down", "sparkle",
  "calculator", "chalkboard", "edit", "key", "bell", "shield", "swap", "paperclip",
  "typeface", "globe", "vote", "scales", "sunrise", "moon", "diamond", "school",
  "q-single", "q-multi", "q-cloze", "q-short", "q-essay", "q-review", "q-new", "q-mock"
];

const missing = [];
for (const k of KEYS) {
  const p = path.join(ICON_DIR, k + '_opt.png');   // v4.3.0：读优化产物
  if (!fs.existsSync(p)) missing.push(k);
}
if (missing.length) {
  console.error('缺图标素材，拒绝生成（接入层会破图）: ' + missing.join(', '));
  process.exit(1);
}

// 反查：目录里有但清单里没有的（多出来的素材 ⇒ 可能是清理遗漏，提示但不阻断）
const onDisk = fs.readdirSync(ICON_DIR).filter(f => f.endsWith('.png')).map(f => f.replace(/\.png$/, ''))
  .filter(k => !k.endsWith('_opt'));   // v4.3.0：_opt 是产物；_src 是源图目录（不参与扫描）
const extra = onDisk.filter(k => !KEYS.includes(k));

const lines = [];
lines.push('// ============ 界面图标路径表（生成物 · 勿手改）============');
lines.push('// 由 scripts/build-ui-icons.js 生成：assets/icons/ui/*_opt.png → 语义 key 到**字面量路径**的映射。');
lines.push('//');
lines.push('// ⚠️ **为什么必须逐个写字面量路径**（而不是用 "assets/icons/ui/" + key + ".png" 拼）：');
lines.push('//   scripts/build-single.js 靠**源码文本层的正则**把本地图片换成 data URI；');
lines.push('//   拼接式路径在源码里不是完整字面量 ⇒ 正则匹配不到 ⇒ 手机单文件版保留相对路径 ⇒ **破图**。');
lines.push('//   ⇒ 这里刻意逐个展开，一行一个完整字面量路径（与 v4.1.0 科目封面「刻意逐科目展开」同款做法）。');
lines.push('//');
lines.push('// ⚠️ **桌面端不走这里**：桌面端 index.html 保留相对路径（外链）⇒ 首屏零负担');
lines.push('//   （v4.1.0 实测：165 KB 封面 base64 内联 ⇒ LCP 260ms→528ms，+102%）。');
lines.push('//   ⇒ 只有打包手机版时，build-single.js 才把本表里的路径换成 data URI。');
lines.push('const UI_ICON_PATHS = {');
for (const k of KEYS) {
  lines.push('  "' + k + '": "assets/icons/ui/' + k + '_opt.png",');   // v4.3.0：优化产物
}
lines.push('};');
lines.push('');

fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
console.log('ui-icon-paths.js 已生成：' + KEYS.length + ' 个图标路径 → ' + path.relative(ROOT, OUT));
if (extra.length) {
  console.log('⚠️ 目录里有清单外的素材（未接入，可清理）: ' + extra.join(', '));
}
