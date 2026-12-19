/** 压力巡检（诊断工具，非测试套件）：窄视口+大字号+最坏样本，量几何 */
const path = require('path');
const fs = require('fs');
const { openProbe } = require('./_probe');

const dir = path.join(__dirname, '..', 'tmpe', 'probe');
fs.mkdirSync(dir, { recursive: true });
const bank = require(path.join(__dirname, '..', 'parsed_bank.json'));
let all = [];
for (const cid of Object.keys(bank.single)) all = all.concat(bank.single[cid]);
const longestHint = [...all].sort((a, b) => (b.hint || '').length - (a.hint || '').length)[0];
const longestOpt = [...all].sort((a, b) => Math.max(...b.opts.map(o => o.length)) - Math.max(...a.opts.map(o => o.length)))[0];
const parenStem = all.filter(q => /[（(]\s*[）)]\s*$/.test((q.stem || '').trim()) && (q.stem || '').length > 40)
  .sort((a, b) => (b.stem || '').length - (a.stem || '').length)[0];

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errs } = await openProbe({ pageOpts: { viewport: { width: 360, height: 740 } }, settleMs: 600, autoDialog: false, url: url, label: "probe-stress" });
  const shot = (name) => page.screenshot({ path: path.join(dir, name + '.png') });
  const out = {};

  // 大字号档
  await page.evaluate(() => { applyFontScale(1.3); });

  const injectQuiz = (q) => page.evaluate((question) => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    const filler = { stem: '占位第二题', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '', diff: '' };
    App.currentQuiz = { questions: [question, filler], index: 0, correct: 0, unscored: 0, combo: 1, answered: false, selected: null, answers: [], mode: 'normal', deadline: 0 };
    // v3.48.1：去掉 renderMain()——「先设 currentQuiz 再 renderMain」会撞上
    // index.html renderMain() 的**半会话自愈**（v3.41.0）：它看到 currentQuiz 已赋值但 DOM 里
    // 还没有 .quiz-view，就判定为「残状态」并把 currentQuiz 清成 null ⇒ 随后的 renderQuiz() 崩。
    // 应用的 startQuiz() 走的正是「直接 renderQuiz()」这条路 ⇒ 探针照抄即可。
    App.currentView = 'quiz'; renderHeader(); renderQuiz();
  }, q);

  // 1 最长解析 + 答错 → 反馈条几何
  await injectQuiz({ stem: longestHint.stem, opts: longestHint.opts, ans: longestHint.ans, hint: longestHint.hint, diff: '' });
  await page.waitForTimeout(150);
  const wrongLetter = longestHint.opts.map(o => o[0]).find(l => l !== longestHint.ans);
  await page.evaluate((w) => { document.querySelector(`.quiz-option[data-ans="${w}"]`).click(); document.querySelector('#quiz-submit').click(); }, wrongLetter);
  await page.waitForTimeout(200);
  out.longHintFooter = await page.evaluate(() => {
    const btn = document.querySelector('.quiz-footer .btn-primary');
    const hint = document.querySelector('.fb-hint');
    const foot = document.querySelector('.quiz-footer');
    const vr = { w: innerWidth, h: innerHeight };
    const b = btn.getBoundingClientRect();
    const fullyVisible = b.top >= 0 && b.bottom <= vr.h && b.left >= 0 && b.right <= vr.w;
    return { fullyVisible, btnRect: { t: Math.round(b.top), b: Math.round(b.bottom) }, hintScroll: hint.scrollHeight, hintClient: hint.clientHeight, scrolls: hint.scrollHeight > hint.clientHeight, vh: vr.h };
  });
  await shot('S1-longhint-wrong-fz13');

  // 2 最长选项题
  await page.evaluate(() => { document.querySelectorAll('.modal-overlay').forEach(m => m.remove()); });
  await injectQuiz({ stem: longestOpt.stem, opts: longestOpt.opts, ans: longestOpt.ans, hint: longestOpt.hint || '', diff: '' });
  await page.waitForTimeout(150);
  out.longOpt = await page.evaluate(() => {
    const opts = [...document.querySelectorAll('.quiz-option')];
    return opts.map(o => { const r = o.getBoundingClientRect(); return Math.round(r.height); });
  });
  await shot('S2-longopt-fz13');

  // 3 空括号长题干：默认排版 vs line-break:strict
  await injectQuiz({ stem: parenStem.stem, opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '', diff: '' });
  await page.waitForTimeout(150);
  const stemText = parenStem.stem;
  out.parenStem = await page.evaluate(() => {
    const el = document.querySelector('.quiz-stem');
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight);
    return { before: { h: Math.round(el.getBoundingClientRect().height), lines: Math.round(el.getBoundingClientRect().height / lh) }, text: el.textContent.slice(-4) };
  });
  await page.addStyleTag({ content: '.quiz-stem { line-break: strict; }' });
  await page.waitForTimeout(100);
  out.parenStem.after = await page.evaluate(() => {
    const el = document.querySelector('.quiz-stem');
    const cs = getComputedStyle(el);
    const lh = parseFloat(cs.lineHeight);
    return { h: Math.round(el.getBoundingClientRect().height), lines: Math.round(el.getBoundingClientRect().height / lh) };
  });
  await shot('S3-paren-stem-strict-fz13');

  out.stemSample = stemText.slice(-12);
  console.log(JSON.stringify(out, null, 2));
  console.log('页面错误:', errs.length ? errs.join(';') : '无');
  await browser.close();
})();
