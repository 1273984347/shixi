/**
 * 流程测试：模拟一次完整答题会话（异步等待下一题按钮渲染），
 * 验证 submitAnswer 对无答案题的提前返回不会卡住流转，且统计口径正确。
 * 用例: Q1(B✓) Q2(无答案) Q3(A✓) Q4(无答案) Q5(C✗ 答案D)
 * 期望: 答对 2/3 = 67%，不计分 2（生命值系统已移除，答错不扣血）
 * 用法: node tests/flow-test.js   （在项目根目录运行）
 */
const { launchApp } = require('./common');

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 1000 });

  const plan = [
    { stem: 'Q1', ans: 'B', pick: 'B' },
    { stem: 'Q2(无答案)', ans: null, pick: 'A' },
    { stem: 'Q3', ans: 'A', pick: 'A' },
    { stem: 'Q4(无答案)', ans: null, pick: 'C' },
    { stem: 'Q5', ans: 'D', pick: 'C' }
  ];

  await page.evaluate((plan) => {
    const qs = plan.map(p => ({
      stem: p.stem, opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: p.ans
    }));
    App.currentCourse = '15044';
    App.currentNode = { type: 'knowledge', id: 'dialectics' };
    window.__plan = plan;
    window.__hearts0 = Store.data.user.hearts;
    App.currentQuiz = { questions: qs, index: 0, correct: 0, unscored: 0, combo: 0, answered: false, selected: null };
    window.__q = App.currentQuiz;   // 末题会触发结算并把 currentQuiz 置空，先留引用
  }, plan);

  const rows = [];
  for (let i = 0; i < plan.length; i++) {
    const step = await page.evaluate((i) => {
      const q = App.currentQuiz;
      q.index = i; q.answered = false; q.selected = null;
      renderQuiz();
      const pick = window.__plan[i].pick;
      const btn = document.querySelector(`.quiz-option[data-ans="${pick}"]`);
      if (btn) btn.click();
      const submit = document.querySelector('#quiz-submit');
      if (submit) submit.click();
      window.__heartsAfterLast = Store.data.user.hearts;
      return { heartsAfterSubmit: Store.data.user.hearts };
    }, i);
    // #quiz-next 随题内联渲染、即时出现（旧注释"1200ms 延迟才挂"已失真，v3.58.0 修正：
    // 5×1400ms 死等 ≈7s 纯浪费）——只在非末题等按钮出现；末题走 350ms 延时结算，无按钮，
    // 固定等 600ms 给结算定时器留窗口（等待它反而烧满超时）。
    if (i < plan.length - 1) await page.waitForSelector('#quiz-next', { timeout: 3000 });
    else await page.waitForTimeout(600);
    const st = await page.evaluate(() => ({
      hasNext: !!document.querySelector('#quiz-next'),
      pendingBadge: !!document.querySelector('.quiz-noans'),
      pendingFeedback: !!document.querySelector('.quiz-footer.fb-pending'),   // v3.29.0 反馈进驻底部槽位
      correct: window.__q.correct,
      unscored: window.__q.unscored,
      heartsNow: Store.data.user.hearts
    }));
    rows.push({ stem: plan[i].stem, ...step, ...st });
  }

  await page.evaluate(() => {
    window.__plan = null;
  });

  const final = await page.evaluate(() => {
    const q = window.__q;
    const total = q.questions.length;
    const scored = Math.max(1, total - (q.unscored || 0));
    return {
      correct: q.correct, unscored: q.unscored, scored,
      accuracy: Math.round((q.correct / scored) * 100),
      // 用提交瞬间的值：结算弹层会触发每日重置把生命回满（既有行为）
      heartsLost: window.__hearts0 - window.__heartsAfterLast
    };
  });

  console.log('逐题结果:');
  rows.forEach((r, i) => console.log('  ' + r.stem.padEnd(14)
    + ' 下一题按钮=' + (r.hasNext ? '有' : '无')
    + ' | 待补答案标记=' + (r.pendingBadge ? '有' : '无')
    + ' | 中性反馈=' + (r.pendingFeedback ? '有' : '无')
    + ' | 累计答对=' + r.correct + ' 不计分=' + r.unscored));
  console.log('\n最终: 答对 ' + final.correct + '/' + final.scored
    + ' 正确率 ' + final.accuracy + '% 不计分题 ' + final.unscored);
  console.log('生命值损失: ' + final.heartsLost);

  await browser.close();

  const ok = errors.length === 0
    && rows.slice(0, 4).every(r => r.hasNext)   // 前 4 题有"下一题"，末题走结算
    && !rows[4].hasNext
    && rows[1].pendingBadge && rows[1].pendingFeedback
    && rows[3].pendingBadge && rows[3].pendingFeedback
    && !rows[0].pendingBadge && !rows[2].pendingBadge && !rows[4].pendingBadge
    && final.correct === 2 && final.unscored === 2 && final.accuracy === 67
    && final.heartsLost === 0;   // 生命值已移除：答错不扣血
  console.log('\n运行时错误: ' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
  console.log('流程测试: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
})();
