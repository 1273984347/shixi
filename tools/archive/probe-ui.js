/** UI 巡检探针（诊断工具，非测试套件）：覆盖 tmpe-shots 未覆盖的视图与可疑点 */
const path = require('path');
const fs = require('fs');
const { openProbe } = require('./_probe');

const dir = path.join(__dirname, '..', 'tmpe', 'probe');
fs.mkdirSync(dir, { recursive: true });

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errs } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 600, autoDialog: false, url: url, label: "probe-ui" });
  const shot = (name) => page.screenshot({ path: path.join(dir, name + '.png') });
  const out = {};

  // A 答错反馈（fb-wrong）
  await page.evaluate(() => { App.currentCourse = '15043'; App.currentNode = { course: '15043', type: 'knowledge', id: 'review' }; startQuiz(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz; const question = q.questions[0];
    const wrong = question.opts.map(o => o[0]).find(l => l !== question.ans);
    q.selected = wrong;
    document.querySelector(`.quiz-option[data-ans="${wrong}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(150);
  out.wrongFooterClass = await page.evaluate(() => document.querySelector('.quiz-footer').className);
  await shot('A-wrong-feedback');

  // B 结算星星（等足动画）
  await page.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    const qs = [
      { stem: '末题A', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A' },
      { stem: '末题B', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B' }
    ];
    App.currentQuiz = { questions: qs, index: 0, correct: 0, unscored: 0, combo: 1, answered: false, selected: null, answers: [], mode: 'normal', deadline: 0 };
    renderQuiz();
    document.querySelector('.quiz-option[data-ans="A"]').click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => { const n = document.querySelector('#quiz-next'); if (n) n.click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => { document.querySelector('.quiz-option[data-ans="B"]').click(); document.querySelector('#quiz-submit').click(); });
  await page.waitForTimeout(1500);
  out.stars = await page.evaluate(() => {
    const box = document.querySelector('.modal-stars');
    if (!box) return 'no .modal-stars';
    return [...box.querySelectorAll('.star')].map(s => s.className.includes('empty') ? 'empty' : 'gold').join(',');
  });
  await shot('B-result-stars');

  // C 知识树主观题自评（data-essay）
  await page.evaluate(() => { document.querySelectorAll('.modal-overlay').forEach(m => m.remove()); App.currentQuiz = null; App.currentView = 'map'; App.currentTree = 'knowledge'; renderHeader(); renderMain(); });
  await page.waitForTimeout(120);
  out.essayBtnCount = await page.evaluate(() => document.querySelectorAll('[data-essay]').length);
  await page.evaluate(() => { const btn = document.querySelector('[data-essay]'); btn && btn.click(); });
  await page.waitForTimeout(200);
  out.evalView = await page.evaluate(() => (document.querySelector('#essay-eval, .eval-view, .essay-eval') || document.querySelector('#app-main')).className || 'n/a');
  await shot('C-essay-eval');

  // D 今日计划弹层
  await page.evaluate(() => { renderTodayPlan ? renderTodayPlan() : null; });
  await page.waitForTimeout(200);
  await shot('D-today-plan');
  await page.evaluate(() => { document.querySelectorAll('.modal-overlay').forEach(m => m.remove()); });

  // E 快刷
  await page.evaluate(() => { App.currentView = 'map'; App.currentQuiz = null; App.currentCourse = '15043'; App.currentNode = { course: '15043', type: 'drill', id: 'drill' }; renderHeader(); renderMain(); startQuiz(); });
  await page.waitForTimeout(300);
  out.drillActive = await page.evaluate(() => !!(App.currentQuiz && App.currentQuiz.mode === 'drill'));
  await shot('E-drill');

  // F 题干"（）"拆行测量
  await page.evaluate(() => { App.currentQuiz = null; App.currentNode = { course: '15043', type: 'knowledge', id: 'review' }; startQuiz(); });
  await page.waitForTimeout(150);
  out.stemLines = await page.evaluate(() => {
    const el = document.querySelector('.quiz-stem') || document.querySelector('#quiz-stem');
    if (!el) return 'no stem el';
    const cs = getComputedStyle(el);
    return { lh: cs.lineHeight, h: el.getBoundingClientRect().height, text: el.textContent.slice(-6), lineBreak: cs.lineBreak, wordBreak: cs.wordBreak };
  });

  console.log(JSON.stringify(out, null, 2));
  console.log('页面错误:', errs.length ? errs.join(';') : '无');
  await browser.close();
})();
