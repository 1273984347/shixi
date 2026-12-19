/** UI 验收截图（诊断工具，非测试套件）。用法：node tools/ui-shots.js（在项目根目录运行） */
const path = require('path');
const { openProbe } = require('./_probe');

const SHOTS = path.join(__dirname, '..', 'flow-shots');

(async () => {
  const { browser, page, errs } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 600, autoDialog: false, label: "ui-shots" });
  await page.screenshot({ path: path.join(SHOTS, 'v2-01-map.png') });

  await page.evaluate(() => { App.currentCourse = '15043'; App.currentNode = { course: '15043', type: 'knowledge', id: 'review' }; startQuiz(); });
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOTS, 'v2-02-quiz.png') });

  await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[0];
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(SHOTS, 'v2-03-feedback.png') });

  await page.evaluate(() => { App.currentQuiz = null; App.currentView = 'stats'; renderMain(); });
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(SHOTS, 'v2-04-stats.png') });

  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await page.waitForTimeout(120);
  await page.screenshot({ path: path.join(SHOTS, 'v2-05-profile.png') });

  console.log('截图完成, 页面错误:', errs.length ? errs.join(';') : '无');
  await browser.close();
})();
