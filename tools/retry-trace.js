/** 复现：结算后点"重玩/再考一套"是否生效。用法：node tools/retry-trace.js */
const path = require('path');
const { openProbe } = require('./_probe');

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errors } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 600, url: url, label: "retry-trace" });

  // 场景1：知识点节点答完 → 点重玩
  await page.evaluate(() => {
    App.currentView = 'map'; App.currentTree = 'knowledge'; App.currentCourse = '15043';
    Store.data.user.dailyTasks.complete1 = { done: true, count: 9 };
    renderHeader(); renderMain();
    document.querySelector('.tree-node.unlocked').click();
  });
  let guard = 0;
  while (guard++ < 300) {
    const st = await page.evaluate(() => {
      if (!App.currentQuiz) return 'no-session';
      const q = App.currentQuiz;
      if (q.answered) { const nx = document.querySelector('#quiz-next'); if (nx) { nx.click(); return 'next'; } return 'waiting'; }
      const question = q.questions[q.index];
      q.selected = question.ans;
      document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
      document.querySelector('#quiz-submit').click();
      return 'submitted';
    });
    if (st === 'no-session') break;
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(600);
  const s1 = await page.evaluate(() => {
    const btn = document.querySelector('#modal-retry');
    if (!btn) return { modal: false };
    btn.click();
    return { modal: true, clicked: true, sessionAlive: !!App.currentQuiz, idx: App.currentQuiz ? App.currentQuiz.index : -1, inQuizView: !!document.querySelector('.quiz-view') };
  });
  console.log('场景1 知识点重玩:', JSON.stringify(s1));

  // 场景2：冲刺交卷 → 点"再考一套"
  await page.evaluate(() => { App.currentQuiz = null; App.currentView = 'map'; renderMain(); document.querySelector('[data-feat="exam"]').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.selected = q.questions[0].ans;
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
    document.querySelector('#exam-exit').click();
  });
  await page.waitForTimeout(500);
  const s2 = await page.evaluate(() => {
    const btn = document.querySelector('#modal-retry');
    if (!btn) return { modal: false };
    btn.click();
    return { clicked: true, sessionAlive: !!App.currentQuiz, mode: App.currentQuiz ? App.currentQuiz.mode : null, count: App.currentQuiz ? App.currentQuiz.questions.length : 0, inQuizView: !!document.querySelector('.quiz-view') };
  });
  console.log('场景2 冲刺再考:', JSON.stringify(s2));

  // 场景3：年份整卷交卷 → 点"再考一套"
  await page.evaluate(() => { App.currentQuiz = null; App.currentView = 'map'; App.currentTree = 'year'; App.yearExamMode = true; renderMain(); document.querySelector('.tree-node[data-node="2025-10"]').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => { document.querySelector('#exam-exit').click(); });
  await page.waitForTimeout(500);
  const s3 = await page.evaluate(() => {
    const btn = document.querySelector('#modal-retry');
    if (!btn) return { modal: false };
    btn.click();
    return { clicked: true, sessionAlive: !!App.currentQuiz, count: App.currentQuiz ? App.currentQuiz.questions.length : 0, inQuizView: !!document.querySelector('.quiz-view') };
  });
  console.log('场景3 整卷再考:', JSON.stringify(s3));

  console.log('页面错误:', errors.length ? '\n  ' + errors.join('\n  ') : '无');
  await browser.close();
})();
