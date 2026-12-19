/**
 * 全屏截图：tmpe/before（改造前基线）与 tmpe/after（改造后验收）
 * 用法：node tools/tmpe-shots.js before|after   （在项目根目录运行）
 */
const path = require('path');
const fs = require('fs');
const { openProbe } = require('./_probe');

const phase = process.argv[2] || 'before';
const dir = path.join(__dirname, '..', 'tmpe', phase);
fs.mkdirSync(dir, { recursive: true });

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errors } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 600, autoDialog: false, url: url, label: "tmpe-shots" });
  const shot = async (name) => { await page.screenshot({ path: path.join(dir, name + '.png'), fullPage: name.endsWith('-long') }); };

  // 1 地图
  await page.evaluate(() => { App.currentCourse = '15043'; App.currentView = 'map'; App.currentTree = 'knowledge'; renderHeader(); renderMain(); });
  await page.waitForTimeout(120); await shot('01-map-knowledge');

  // 2 年份树 + 整卷开关
  await page.evaluate(() => { App.currentTree = 'year'; renderMain(); });
  await page.waitForTimeout(120); await shot('02-map-year');

  // 3 答题页
  await page.evaluate(() => { App.currentNode = { course: '15043', type: 'knowledge', id: 'review' }; startQuiz(); });
  await page.waitForTimeout(150); await shot('03-quiz');

  // 4 答对反馈
  await page.evaluate(() => {
    const q = App.currentQuiz; const question = q.questions[0];
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(120); await shot('04-quiz-feedback');

  // 5 结算弹层（借 flow-test 的注入法快速到达末题）
  await page.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    const qs = [
      { stem: '末题A', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A' },
      { stem: '末题B', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B' }
    ];
    App.currentQuiz = { questions: qs, index: 0, correct: 1, unscored: 0, combo: 1, answered: false, selected: null, answers: [], mode: 'normal', deadline: 0 };
  });
  await page.evaluate(() => { const q = App.currentQuiz; q.index = 1; renderQuiz();
    const question = q.questions[1]; q.selected = 'B';
    document.querySelector(`.quiz-option[data-ans="B"]`).click();
    document.querySelector('#quiz-submit').click(); });
  await page.waitForTimeout(600); await shot('05-result-modal');

  // 6 错题本空状态
  await page.evaluate(() => { document.querySelectorAll('.modal-overlay').forEach(m => m.remove()); App.currentQuiz = null;
    Store.data.wrongBook['15043'] = {}; Store.save();
    App.currentView = 'map'; renderMain(); });
  await page.evaluate(() => { App.currentNode = { course: '15043', type: 'wrong', id: 'all' }; startQuiz(); });
  await page.waitForTimeout(150); await shot('06-wrongbook-empty');

  // 7 学情面板
  await page.evaluate(() => { App.currentQuiz = null; App.currentView = 'stats'; renderMain(); });
  await page.waitForTimeout(120); await shot('07-stats');

  // 8 背卡牌组
  await page.evaluate(() => { App.currentView = 'cards'; App.cardSession = null; renderMain(); });
  await page.waitForTimeout(120); await shot('08-cards-decks');

  // 9 背卡翻面
  await page.evaluate(() => { document.querySelector('.deck-row[data-deck="special"]').click();
    document.querySelector('#card-box').click(); });
  await page.waitForTimeout(120); await shot('09-card-back');

  // 10 拼字模式
  await page.evaluate(() => { App.cardSession = null; App.cardMode = 'spell'; renderCards();
    document.querySelector('.deck-row[data-deck="special"]').click(); });
  await page.waitForTimeout(120); await shot('10-spell');

  // 11 高频考点
  await page.evaluate(() => { App.cardSession = null; App.currentView = 'keypoints'; renderMain(); });
  await page.waitForTimeout(120); await shot('11-keypoints');

  // 12 个人页
  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await page.waitForTimeout(120); await shot('12-profile');

  // 12b 个人页备份区块（v3.52.0）：考季归档按钮在 sec-import 深处，非 fullPage 视口够不着——
  // 滚动定位后单拍。考后（examDaysLeft<0）按钮渲染；改前基线应无此按钮
  await page.evaluate(() => { App.currentView = 'profile'; renderMain();
    document.getElementById('sec-import')?.scrollIntoView({ block: 'start' }); });
  await page.waitForTimeout(150); await shot('12b-profile-import');

  // 13 主观题自评
  await page.evaluate(() => { App.currentView = 'map'; renderMain();
    const btn = document.querySelector('[data-essay]'); if (btn) btn.click(); });
  await page.waitForTimeout(150); await shot('13-eval');

  console.log('截图完成 →', dir, '| 页面错误:', errors.length ? errors.join(';') : '无');
  await browser.close();
})();
