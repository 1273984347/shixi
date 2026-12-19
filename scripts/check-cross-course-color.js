/**
 * scripts/check-cross-course-color.js —— 「跨科目容器不得内联主题色」静态门禁（v3.115.0 · T-01）
 *
 * 为什么要有这道闸门：
 *   --theme-primary 是**用户主题偏好色**（个人页「主题切换」），不是当前科目色，但**观感相同**——
 *   用户选「史纲暗红」后，跨科目的报告卡/配额卡若内联它，整卡变暗红 ⇒ 读作「史纲的专属报告」⇒ 误导。
 *   本门禁只管 **inline style**（最容易随手写、也最难 review 的地方）：
 *   src/js 的代码行里出现 var(--theme-primary*) 且不在白名单 ⇒ 判红。
 *
 * ⚠ 边界（诚实声明）：
 *   · **只扫 inline style**，CSS 规则里的 --theme-primary 由「跨科目容器用固定信息色」的约定 + 人工 review 保障；
 *   · 注释行一律跳过（行内提到该变量名不算使用）；
 *   · 白名单是**显式列举**的，新增使用点必须先想清楚「这是单科内容还是跨科目聚合」。
 *
 * 用法：node scripts/check-cross-course-color.js     退出码 0 = PASS
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const JS_DIR = path.join(ROOT, 'src', 'js');

// 白名单：单科内容 / 瞬时交互反馈 —— 它们用主题色是**语义正确**的
const WHITELIST = [
  { file: '12-view-map.js', has: 'App.yearExamMode',
    why: '年份考试模式按钮的激活态（当前科目视图内，主题色=用户选的主题，语义正确）' },
  { file: '18-profile-views.js', has: 'drop.style.borderColor',
    why: '拖拽悬停的瞬时边框反馈（交互瞬时态，不承载科目归属）' }
];

let failed = 0;
const fail = (m) => { console.error('✗ ' + m); failed++; };

const files = fs.readdirSync(JS_DIR).filter(f => f.endsWith('.js'));
for (const f of files) {
  const lines = fs.readFileSync(path.join(JS_DIR, f), 'utf8').split(/\r?\n/);
  let inHtmlComment = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    // HTML 注释块（JS 里的 <!-- -->）：块内所有行都算注释
    if (inHtmlComment) {
      if (t.includes('-->')) inHtmlComment = false;
      continue;
    }
    if (t.startsWith('<!--') && !t.includes('-->')) { inHtmlComment = true; continue; }
    if (t.startsWith('<!--')) continue;
    // 普通注释行
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) continue;
    if (!raw.includes('var(--theme-primary')) continue;
    const ok = WHITELIST.some(w => w.file === f && raw.includes(w.has));
    if (!ok) {
      fail(f + ':' + (i + 1) + ' 内联了 var(--theme-primary*)：' + t.slice(0, 96));
      fail('    ⇒ 若这是**跨科目聚合器**（报告卡 / 配额卡 / 聚合列表）⇒ 着色会撒谎：'
        + '该色是**用户主题偏好**，选某科主题时整块会被染成那个科目的色。改用固定信息色 --theme-accent-deep。');
      fail('    ⇒ 若确实是**单科内容**，请在本文件 WHITELIST 里显式登记并写明理由。');
    }
  }
}

if (failed) {
  console.error('\n跨科目着色门禁: FAIL');
  process.exit(1);
}
console.log('跨科目着色门禁: PASS（src/js 无未登记的内联 var(--theme-primary*)）');