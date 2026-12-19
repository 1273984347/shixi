/**
 * scripts/build-course-icons.js —— 课程图标内嵌为 data URI 常量（v3.110.0 · D 档）
 *
 * ⚠️ 为什么必须内嵌成 data URI（而不是留 assets/icons/*.jpg 路径）：
 *   ① build-single.js 只在**源码文本层**内联 `assets/banners/light/*.jpg` 这类**字面量**路径；
 *   ② 而课程图标是**运行时**插入 DOM 的（切科目就换图标）⇒ 源码里没有字面量 ⇒ 内联不到；
 *   ③ ⇒ 手机单文件版必然破图 ⇒ 故直接内联 base64（5 张共约 55 KB）。
 *
 * ⚠️ 为什么是**透明 PNG**而不是 JPG：
 *   图标是带奶白底的插画裁切 ⇒ 直接摆在深色 tab / 深色卡上会是一块白色小方块。
 *   实测过 CSS mix-blend-mode: screen 想让它融底，但该 app 的顶栏/卡片存在层叠上下文
 *   ⇒ 混合被隔离，白块依旧（filter 生效、blend 不生效，已实测四套滤镜对比）。
 *   ⇒ 根治办法在**素材层**：用专用背景移除工具抠成透明 PNG（主体与浅色细节完整保留）。
 *
 * 用法：node scripts/build-course-icons.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ICONS = [
  ['15043', 'shigang'],
  ['15044', 'mayuan'],
  ['15040', 'xigai'],
  // v4.1.0（E 档）：补齐考研两科 —— 此前 101 思政 / 201 英一**没有图标**，
  //   顶栏科目条 / 视图大标题 / 风险卡 三处是纯文字，与其余五科视觉不一致。
  ['101', 'sizheng'],
  ['808', 'yishit'],
  ['00504', 'yigai'],
  ['201', 'yingyu']
];

const lines = [];
lines.push('// ============ 课程插画图标（生成物 · 勿手改）============');
lines.push('// 由 scripts/build-course-icons.js 生成：assets/icons/zk-icon-*.png（透明底）→ data URI。');
lines.push('// 用途：顶栏科目条 / 视图大标题 / 风险卡 的课程标识（替代 emoji）。');
lines.push('// ⚠️ 内嵌成 data URI 的原因见脚本头注释：手机单文件版的内联只覆盖源码里的字面量路径，');
lines.push('//    而这些图标是运行时插入的 ⇒ 留路径必破图。');
lines.push('const COURSE_ICONS = {');
for (const [cid, key] of ICONS) {
  const p = path.join(ROOT, 'assets', 'icons', 'zk-icon-' + key + '.png');
  if (!fs.existsSync(p)) { console.error('missing: ' + p); process.exit(1); }
  const b64 = fs.readFileSync(p).toString('base64');
  lines.push('  "' + cid + '": "data:image/png;base64,' + b64 + '",');
}
lines.push('};');

const out = path.join(ROOT, 'src', 'data', 'course-icons.js');
fs.writeFileSync(out, lines.join('\n') + '\n', 'utf8');
console.log('course-icons.js 已生成：' + ICONS.length + ' 个图标，' + (fs.statSync(out).size / 1024).toFixed(1) + ' KB → ' + path.relative(ROOT, out));