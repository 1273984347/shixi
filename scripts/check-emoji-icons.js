#!/usr/bin/env node
/**
 * scripts/check-emoji-icons.js —— 「界面上不得出现 emoji 作为图标」门禁（v4.2.0 · F 档）
 *
 * 为什么要有这道闸门（用户 2026-11-28 明令「本项目禁止出现 emoji 表情作为图标」）：
 *   规则只写在文档里 ⇒ 下一个改 UI 的人随手写个 emoji 图标 ⇒ 没人发现 ⇒ 规则名存实亡。
 *   ⇒ 必须有机器能判红的物理闸门（AGENTS.md 铁律 4⑦ 的同一思路：进清单才可靠）。
 *
 * 判据口径：**DOM 实测**，不是源码 grep。
 *   · 打开产物（index.html，file://）⇒ 遍历 9 个视图 + 6 个弹层/会话场景
 *   ⇒ 收集**文本节点**里的 emoji ⇒ 命中即判红。
 *   · ⚠️ **为什么不用源码 grep**：源码里的 emoji 分三类 ——
 *       ① 界面图标位（要禁）② 源码注释里的标记符号 ⚠️📌（不是界面图标，不算违规）
 *       ③ 题干/解析/提示语里的 emoji（属**内容**，不算违规）
 *     grep 无法区分这三类 ⇒ 必然误报（源码里有 541 处非注释行 emoji，真图标位只有其中一部分）。
 *     DOM 实测只判「渲染进界面」的 ⇒ 口径精确。
 *
 * ⚠️ **fail closed**：Playwright/Chromium 不可用 ⇒ **判红**（不是跳过）。
 *   静默跳过 = 假绿（本门禁形同虚设）；本仓两条 CI job 都装了 chromium，装不上说明环境坏了。
 *
 * ⚠️ **不比对 git HEAD**：判据源是「界面零 emoji」这条**不变量**（不是构建产物）
 *   ⇒ 提交前/提交后都成立，不会出现「产物入库型门禁提交前必红」的坑（AGENTS 铁律）。
 *
 * 用法：node scripts/check-emoji-icons.js     退出码 0 = PASS，1 = 有 emoji 图标位
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TARGET = path.join(ROOT, 'index.html');

// v4.5.0 盲区补判据：**该出图标的位输出了 key 文本**（v4.2.1 实锤 3 处：漏走 uiIcon() ⇒
//   icon 语义 key 被当正文渲染，DOM 里出现裸的 "trophy"/"news" 等英文词；emoji 扫描抓不到它）。
// 判据：文本节点里出现**空白定界的独立语义 key** ⇒ 判红。两种缺陷形态都覆盖：
//   ① 整个文本节点恰为 key（`${icon}` 独占一个元素）② `${icon} 中文` 混在同一文本节点（模板常见形态）。
//   ⚠️ 不做无边界子串匹配 —— 英语题干/选项里存在普通英文单词（map/book/key…），会误伤题库正文；
//     本门禁 14 个场景渲染内容均为中文或合成选项 ⇒ 空白定界口径零误伤面（大小写敏感：
//     个人页的 "Lv.1 · 0 XP" 里的大写 XP ≠ key "xp"，不误报）。
const UI_KEYS = (() => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'data', 'ui-icons.js'), 'utf8');
  const m = src.match(/const UI_ICON_KEYS = \[([\s\S]*?)\];/);
  const keys = (m ? m[1] : '').match(/"([a-z0-9-]+)"/g);
  return keys ? keys.map(s => s.replace(/"/g, '')) : [];
})();
if (!UI_KEYS.length) {
  console.error('✗ 无法从 src/data/ui-icons.js 提取 UI_ICON_KEYS ⇒ 门禁判红（fail closed）');
  process.exit(1);
}
const KEY_RE = new RegExp('(^|\\s)(' + UI_KEYS.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')(\\s|$)');

// emoji 判定区间（Extended_Pictographic 主要范围 + 变体选择符 + 国旗区）
const EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{20E3}\u{1F1E6}-\u{1F1FF}]/u;

// 明确**不算**的：纯几何/箭头/勾叉（✓ ✗ ✕ ← ▾ 等是符号不是 emoji 图标）
const NOT_EMOJI_RE = /[\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}]/u;

const SCENES = [
  ['首屏-地图', () => { App.currentCourse = '15043'; App.currentView = 'map'; App.currentTree = 'knowledge'; renderHeader(); renderMain(); }],
  ['地图-年份树', () => { App.currentTree = 'year'; renderMain(); }],
  ['个人页', () => { App.currentView = 'profile'; renderMain(); }],
  ['答题页', () => { App.currentView = 'map'; renderMain(); App.currentNode = { course: '15043', type: 'knowledge', id: 'review' }; startQuiz(); }],
  ['考点速记', () => { App.currentQuiz = null; App.currentView = 'keypoints'; renderMain(); }],
  ['答题模板', () => { App.currentView = 'templates'; renderMain(); }],
  ['背卡', () => { App.currentView = 'cards'; renderMain(); }],
  ['统计页', () => { App.currentView = 'stats'; renderMain(); }],
  ['今日计划', () => { App.currentView = 'plan'; renderMain(); }],
  ['判分反馈', () => {
    // ⚠️ **必须先进答题页**（前面的场景会把 App.currentQuiz 清掉 ⇒ 直接读会拿到 null）
    App.currentView = 'map'; App.currentTree = 'knowledge'; renderHeader(); renderMain();
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' }; startQuiz();
    const q = App.currentQuiz; const question = q.questions[0];
    q.selected = question.ans;
    document.querySelector('.quiz-option[data-ans="' + question.ans + '"]').click();
    document.querySelector('#quiz-submit').click();
  }],
  ['结算弹层', () => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    const qs = [
      { stem: '末题A', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A' },
      { stem: '末题B', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B' }
    ];
    App.currentQuiz = { questions: qs, index: 1, correct: 1, unscored: 0, combo: 1, answered: false, selected: null, answers: [], mode: 'normal', deadline: 0 };
    renderQuiz();
    const question = App.currentQuiz.questions[1]; App.currentQuiz.selected = 'B';
    document.querySelector('.quiz-option[data-ans="B"]').click();
    document.querySelector('#quiz-submit').click();
  }],
  ['导入真题弹层', () => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    App.currentQuiz = null; App.currentView = 'profile'; renderMain();
  }],
  ['背卡会话', () => {
    App.currentView = 'map'; renderMain();
    App.currentNode = { course: '15043', type: 'cards', id: 'auto' }; startQuiz();
  }],
  ['空态-错题本', () => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    App.currentQuiz = null; Store.data.wrongBook['15043'] = {}; Store.save();
    App.currentView = 'map'; renderMain();
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' }; startQuiz();
  }]
];

(async () => {
  if (!require('fs').existsSync(TARGET)) {
    console.error('✗ 产物不存在：' + path.relative(ROOT, TARGET) + ' ⇒ 先跑 node scripts/build-app.js');
    process.exit(1);
  }
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    // ⚠️ fail closed：环境坏 ⇒ 判红（不是静默跳过）
    console.error('✗ Playwright/Chromium 不可用 ⇒ 门禁判红（fail closed，不静默跳过）');
    console.error('    ' + String(e.message).split('\n')[0]);
    process.exit(1);
  }

  const page = await browser.newPage({ viewport: { width: 420, height: 860 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  const url = 'file:///' + TARGET.split(path.sep).join('/');
  await page.goto(url);
  await page.waitForTimeout(800);

  const findings = [];
  for (const [name, fn] of SCENES) {
    try {
      await page.evaluate(fn);
    } catch (e) {
      findings.push({ scene: name, cls: '(场景执行失败)', emoji: '-', ctx: String(e.message).slice(0, 100) });
      continue;
    }
    await page.waitForTimeout(280);
    const hits = await page.evaluate(() => {
      const RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{20E3}\u{1F1E6}-\u{1F1FF}]/u;
      const SKIP = /[\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}]/u;
      const res = [];
      const seen = new Set();
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const t = n.nodeValue || '';
        const m = t.match(RE);
        if (!m) continue;
        if (SKIP.test(m[0])) continue;
        const el = n.parentElement;
        if (!el) continue;
        const cls = (typeof el.className === 'string' ? el.className : '') || el.tagName;
        // ⚠️ 第三方库源码（GSAP 的版权横幅）不是本项目的界面图标 ⇒ 排除
        if (cls === 'SCRIPT' || cls === 'STYLE') continue;
        const sig = cls + '|' + m[0];
        if (seen.has(sig)) continue;
        seen.add(sig);
        res.push({ cls: cls.slice(0, 46), emoji: m[0], ctx: (el.textContent || '').trim().slice(0, 50) });
      }
      return res;
    });
    for (const h of hits) findings.push(Object.assign({ scene: name }, h));
    // v4.5.0 盲区补判据：图标位输出 key 文本（裸 key = 漏走 uiIcon()）
    const keyHits = await page.evaluate((reSrc) => {
      const re = new RegExp(reSrc);
      const res = [];
      const seen = new Set();
      const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = w.nextNode())) {
        const t = (n.nodeValue || '').trim();
        if (!t) continue;
        const m = t.match(re);
        if (!m) continue;
        const el = n.parentElement;
        if (!el || el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
        const cls = (typeof el.className === 'string' ? el.className : '') || el.tagName;
        const key = m[2];
        const sig = cls + '|' + key;
        if (seen.has(sig)) continue;
        seen.add(sig);
        res.push({ cls: String(cls).slice(0, 46), key, ctx: (el.textContent || '').trim().slice(0, 50) });
      }
      return res;
    }, KEY_RE.source);
    for (const h of keyHits) findings.push(Object.assign({ scene: name, emoji: '(key文本)' }, h));
  }
  await browser.close();

  if (errors.length) {
    console.error('✗ 页面有运行时错误（图标改造可能引入了崩溃）:');
    errors.slice(0, 5).forEach(e => console.error('    ' + e));
    process.exit(1);
  }
  if (findings.length) {
    const keyFindings = findings.filter(f => f.emoji === '(key文本)');
    const emojiFindings = findings.filter(f => f.emoji !== '(key文本)');
    if (emojiFindings.length) {
      console.error('✗ 界面上仍有 emoji 作为图标（' + emojiFindings.length + ' 处）:');
      emojiFindings.forEach(f => console.error('    [' + f.scene + '] ' + f.emoji + ' · .' + f.cls + ' · "' + f.ctx + '"'));
      console.error('    ⇒ 改用插画图标（assets/icons/ui/*.png，走 uiIcon()）或 SVG；');
      console.error('      ⚠️ 注释里的 ⚠️📌 标记符号与题干正文里的 emoji **不算违规**（不渲染进界面）。');
    }
    if (keyFindings.length) {
      console.error('✗ 图标位输出了 key 文本（漏走 uiIcon() ⇒ 语义 key 被当正文渲染，' + keyFindings.length + ' 处）:');
      keyFindings.forEach(f => console.error('    [' + f.scene + '] "' + f.key + '" · .' + f.cls + ' · "' + f.ctx + '"'));
      console.error('    ⇒ 该图标位必须产出 <img>（走 uiIcon(key)）——v4.2.1 背卡列表同款缺陷。');
    }
    process.exit(1);
  }
  console.log('✓ emoji 图标门禁：' + SCENES.length + ' 个场景渲染后零 emoji 图标位、零图标 key 误当正文（' + UI_KEYS.length + ' 个语义 key 空白定界扫描）');
  process.exit(0);
})();
