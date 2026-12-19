/** 复现：答完题后的结算与返回路径（7 种入口全走一遍）。用法：node tools/return-trace.js */
const path = require('path');
const { openProbe } = require('./_probe');

(async () => {

  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errors } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 600, url: url, label: "return-trace" });

  const results = [];

  // 通用：把当前会话一路答完（全选正确答案），返回 {modal出现, 首页按钮, 点击后落点}
  async function finishAndReturn(tag, viewAfter) {
    let guard = 0;
    while (guard++ < 300) {
      const st = await page.evaluate(() => {
        if (!App.currentQuiz) return 'no-session';
        const q = App.currentQuiz;
        if (q.answered) {
          const nx = document.querySelector('#quiz-next');
          if (nx) { nx.click(); return 'next'; }
          return 'waiting';
        }
        const question = q.questions[q.index];
        if (!question.ans) { q.selected = 'A'; }
        else q.selected = question.ans;
        document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
        const sub = document.querySelector('#quiz-submit');
        if (!sub) return 'no-submit';
        sub.click();
        return 'submitted';
      });
      if (st === 'no-session') break;
      await page.waitForTimeout(120);
    }
    await page.waitForTimeout(600); // 等结算弹层
    const st = await page.evaluate(() => ({
      modal: !!document.querySelector('.modal-overlay'),
      homeBtn: !!document.querySelector('#modal-home'),
      title: (document.querySelector('.modal-title') || {}).textContent || '(无弹层)',
      canSeeContent: document.querySelector('#app-main').innerHTML.length > 100
    }));
    // 点返回
    const landed = await page.evaluate(() => {
      const b = document.querySelector('#modal-home');
      if (!b) return '(无返回按钮)';
      b.click();
      return App.currentView + ' | ' + (document.querySelector('.view-title') ? document.querySelector('.view-title').textContent : document.querySelector('.quiz-view') ? '仍在答题页' : '(空)');
    });
    results.push({ tag, modal: st.modal, homeBtn: st.homeBtn, title: st.title, landed, errsSoFar: errors.length });
    await page.waitForTimeout(200);
  }

  // 1. 常规入口：地图 → 知识点节点
  await page.evaluate(() => {
    App.currentView = 'map'; App.currentTree = 'knowledge'; App.currentCourse = '15043';
    Store.data.user.dailyTasks.complete1 = { done: true, count: 9 }; // 防奖励干扰
    renderHeader(); renderMain();
    document.querySelector('.tree-node.unlocked').click();
  });
  await finishAndReturn('1.地图→知识点（练完最后一句反馈）');

  // 2. 学情面板入口 → 点弱项重练
  await page.evaluate(() => {
    App.currentView = 'stats'; renderMain();
    document.querySelector('.stats-row').click();
  });
  await finishAndReturn('2.学情面板→重练');

  // 3. 错题本入口
  await page.evaluate(() => {
    // 造一道错题
    Store.addWrong('15044', { stem: '复现测试错题', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'B', hint: '' });
    App.currentCourse = '15044'; App.currentView = 'map'; renderMain();
    document.querySelector('[data-feat="wrong"]').click();
  });
  await finishAndReturn('3.错题重刷');

  // 4. 冲刺模式（手动交卷提前结束）
  await page.evaluate(() => {
    App.currentCourse = '15044'; App.currentView = 'map'; renderMain();
    document.querySelector('[data-feat="exam"]').click();
  });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.selected = q.questions[0].ans;
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
    document.querySelector('#exam-exit').click();
  });
  await page.waitForTimeout(500);
  results.push(await page.evaluate(() => ({
    tag: '4.冲刺提前交卷',
    modal: !!document.querySelector('.modal-overlay'),
    homeBtn: !!document.querySelector('#modal-home')
  })));
  await page.evaluate(() => { const b = document.querySelector('#modal-home'); if (b) b.click(); });
  await page.waitForTimeout(150);

  // 5. 年份整卷模式（提前交卷）
  await page.evaluate(() => {
    App.currentCourse = '15043'; App.currentView = 'map'; App.currentTree = 'year'; App.yearExamMode = true; renderMain();
    document.querySelector('.tree-node[data-node="2025-10"]').click();
  });
  await page.waitForTimeout(150);
  await page.evaluate(() => { document.querySelector('#exam-exit').click(); });
  await page.waitForTimeout(500);
  results.push(await page.evaluate(() => ({
    tag: '5.年份整卷提前交卷',
    modal: !!document.querySelector('.modal-overlay'),
    homeBtn: !!document.querySelector('#modal-home')
  })));
  await page.evaluate(() => { const b = document.querySelector('#modal-home'); if (b) b.click(); });

  // 6. 主观题自评
  await page.evaluate(() => {
    App.yearExamMode = false; App.currentTree = 'knowledge';
    App.currentView = 'map'; renderMain();
    const btn = document.querySelector('[data-essay]');
    if (btn) btn.click(); else { const n = document.querySelector('.tree-node.unlocked'); n.click(); startEssay('review'); }
  });
  await page.waitForTimeout(200);
  const essay = await page.evaluate(() => {
    const hasBack = !!document.querySelector('#eval-back');
    if (hasBack) document.querySelector('#eval-back').click();
    return { hasBack, after: App.currentView + ' | ' + (document.querySelector('.view-title') ? document.querySelector('.view-title').textContent : '(?)') };
  });
  results.push({ tag: '6.主观题自评', ...essay });

  // 7. 背卡收尾页（构造只剩一张卡并记完）
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentView = 'cards';
    App.cardSession = { queue: [], total: 5, flipped: false, ok: 5, forgot: 0 };  // 直接置为收尾态
    renderMain();
    const home = document.querySelector('#cards-home');
    if (home) home.click();
  });
  await page.waitForTimeout(150);
  results.push(await page.evaluate(() => ({
    tag: '7.背卡收尾→返回首页',
    landed: App.currentView + ' | ' + (document.querySelector('.view-title') ? document.querySelector('.view-title').textContent : '(?)')
  })));

  console.log('=== 结算与返回路径复现 ===');
  results.forEach(r => console.log(JSON.stringify(r)));
  console.log('页面错误:', errors.length ? '\n  ' + errors.join('\n  ') : '无');
  await browser.close();
})();
