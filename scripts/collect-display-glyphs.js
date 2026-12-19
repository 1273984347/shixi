/**
 * scripts/collect-display-glyphs.js —— 收集 display 字体的实际字符集（v3.106.0）
 *
 * 做法：Playwright 打开构建产物 index.html → 遍历所有 `.zk-display` 元素 →
 *       收集它们的 textContent 的字符 ⇒ 写入 src/styles/display-glyphs.json。
 *
 * ⚠️ 为什么必须**渲染后**收集：display 的使用点是动态的（科目名/标题随状态变），
 *   静态扫源码会漏（插值展开后的运行时文本）或虚胖（把注释/正文全收进来）。
 *   实测：静态估算 240 字 / 151 KB vs 渲染实测 **50 字 / 18 KB**。
 * ⚠️ 改了 `.zk-display` 使用点后**必须重跑**本脚本（门禁靠源码指纹判红）。
 * ⚠️ 指纹算法见共用模块 scripts/display-glyph-hash.js（与门禁必须同实现）。
 */
const fs = require('fs');
const path = require('path');
const { displaySrcHash, ROOT } = require('./display-glyph-hash');

const OUT = path.join(ROOT, 'src', 'styles', 'display-glyphs.json');

(async () => {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 860 } });
  const url = 'file:///' + path.join(ROOT, 'index.html').split(path.sep).join('/');
  await page.goto(url);
  await page.waitForTimeout(800);

  const texts = await page.evaluate(() => {
    const out = [];
    const push = (t) => { if (t && t.trim()) out.push(t.trim()); };
    const views = [
      () => { App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain(); },
      () => { App.currentView = 'map'; App.currentTree = 'year'; renderMain(); },
      () => { App.currentView = 'profile'; renderMain(); },
      () => { App.currentView = 'stats'; renderMain(); },
      () => { App.currentView = 'cards'; App.cardSession = null; renderMain(); },
      () => { App.currentView = 'keypoints'; renderMain(); },
      () => { App.currentView = 'onepager'; renderMain(); }
    ];
    for (const v of views) {
      try { v(); } catch (e) { /* 某些视图在无数据时可能抛错，忽略 */ }
      document.querySelectorAll('.zk-display').forEach(el => push(el.textContent));
    }
    // ⚠️ **遍历所有科目**：视图大标题含动态插值（${course.emoji} ${course.name}）
    //   ⇒ 只采当前科目会漏掉其它科目的用字（如「马原」「习概」）⇒ 切科目时 fallback。
    try {
      const ids = (typeof COURSE_ORDER !== 'undefined') ? COURSE_ORDER : Object.keys(BANK || {});
      for (const cid of ids) {
        try {
          App.currentCourse = cid;
          App.currentView = 'map'; App.currentTree = 'knowledge';
          renderHeader(); renderMain();
        } catch (e) { /* 个别科目可能无数据 */ }
        document.querySelectorAll('.zk-display').forEach(el => push(el.textContent));
      }
      App.currentCourse = ids[0];
    } catch (e) { /* 无科目表则跳过 */ }
    return out;
  });

  const glyphs = new Set();
  for (const t of texts) for (const ch of t) glyphs.add(ch);
  const list = Array.from(glyphs).filter(c => c !== '\n' && c !== '\r' && c !== '\t').sort();
  const fp = displaySrcHash();
  fs.writeFileSync(OUT, JSON.stringify({ source: 'rendered', srcHash: fp.hash, srcFiles: fp.files, elements: texts, count: list.length, glyphs: list }, null, 1), 'utf8');
  console.log('[display-glyphs] 收集 ' + texts.length + ' 处 display 文本 ⇒ ' + list.length + ' 个字符 → ' + path.relative(ROOT, OUT));
  console.log('[display-glyphs] 源码指纹覆盖 ' + fp.files.length + ' 个文件（含 .zk-display 的 src/js + 模板）');
  if (!texts.length) { console.error('⚠️ 未收集到任何 .zk-display 元素 ⇒ 是否还没给使用点加该类？'); }
  await browser.close();
})();