/**
 * 用户视角流程追踪：完整走一遍答题流程，每步截图 + 断言节奏问题
 * 专门检验：等待时长、答错收口（不扣血/进错题本）、会话守卫（v3.21.0 底栏）、退出路径、控制台错误
 * 生命值系统已按用户裁决移除（v3.21 前旧版探针测"连错强制结算"已过时，2026-09-10 重写对齐现语义）。
 * 用法：node tools/flow-trace.js   （在项目根目录运行）
 */
const path = require('path');
const { openProbe } = require('./_probe');

(async () => {
  const shots = path.join(__dirname, '..', 'flow-shots');
  require('fs').mkdirSync(shots, { recursive: true });

  const { browser, page, errors } = await openProbe({ pageOpts: { viewport: { width: 420, height: 820 } }, settleMs: 600, label: "flow-trace" });
  await page.screenshot({ path: `${shots}/01-map.png` });

  const trace = [];
  const mark = (ok) => ok ? '✓' : '✗';

  // 1. 进入知识点答题
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${shots}/02-quiz.png` });

  // 2. 提交答案 → 测"下一题按钮出现要等多久"（轮询检测）
  const t0 = Date.now();
  await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[0];
    q.selected = question.ans;   // 答对
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  let nextDelay = -1;
  while (Date.now() - t0 < 3000) {
    if (await page.$('#quiz-next')) { nextDelay = Date.now() - t0; break; }
    await page.waitForTimeout(30);
  }
  trace.push({ step: `答对后下一题按钮出现耗时(ms)（期望 ≤100 即时）`, value: `${nextDelay} ${mark(nextDelay >= 0 && nextDelay <= 100)}` });
  await page.screenshot({ path: `${shots}/03-feedback.png` });

  // 3. 下一题是否真的前进
  // ⚠️ v3.48.1：原读 `.progress-text` —— 该元素**只在模考模式渲染**（exam/full），
  //    普通答题模式（mode='normal'）里不存在 ⇒ querySelector 返回 null ⇒ 崩。
  //    改读**题干**（.quiz-stem，普通模式必有），并与上一题的题干对比 ⇒ 更贴近
  //    「下一题是否真的前进」这个断言意图。
  const stemBefore = await page.evaluate(() => (document.querySelector('.quiz-stem') || {}).textContent || '');
  await page.click('#quiz-next');
  await page.waitForTimeout(150);
  const stemAfter = await page.evaluate(() => (document.querySelector('.quiz-stem') || {}).textContent || '');
  trace.push({ step: '点击下一题后题干是否已前进', value: `${stemBefore} → ${stemAfter} ${mark(!!stemAfter && stemAfter !== stemBefore)}` });

  // 4. 答错 → 不扣血（生命值已移除）+ 收进错题本
  const wrongSeed = await page.evaluate(() => {
    const cid = '15043';
    const fp = Store._qFp(App.currentQuiz.questions[App.currentQuiz.index].stem);
    return { hearts: Store.data.user.hearts, wrongTimesBefore: Store.wrongTimesOf(cid, App.currentQuiz.questions[App.currentQuiz.index]), fp };
  });
  await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[q.index];
    const wrong = ['A','B','C','D'].find(l => l !== question.ans);
    q.selected = wrong;
    document.querySelector(`.quiz-option[data-ans="${wrong}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(200);
  const afterWrong = await page.evaluate((seed) => ({
    hearts: Store.data.user.hearts,
    wrongTimes: Store.wrongTimesOf('15043', App.currentQuiz.questions[App.currentQuiz.index])
  }), wrongSeed);
  trace.push({
    step: '答错后扣血/错题收口（期望 不扣血✓ 且错次+1✓）',
    value: `血量 ${wrongSeed.hearts}→${afterWrong.hearts} ${mark(afterWrong.hearts === wrongSeed.hearts)} · 错次 ${wrongSeed.wrongTimesBefore}→${afterWrong.wrongTimes} ${mark(afterWrong.wrongTimes === wrongSeed.wrongTimesBefore + 1)}`
  });

  // 5. 连错 6 次 → 不强制结算（生命清零中断已随生命值系统移除）
  let keptGoing = false;
  for (let i = 0; i < 6; i++) {
    const st = await page.evaluate(() => {
      if (!App.currentQuiz) return 'session-over';
      const q = App.currentQuiz;
      if (q.answered) {
        const nx = document.querySelector('#quiz-next');
        if (nx) { nx.click(); return 'next'; }
        return 'waiting';
      }
      const question = q.questions[q.index];
      const wrong = ['A','B','C','D'].find(l => l !== question.ans);
      q.selected = wrong;
      const btn = document.querySelector(`.quiz-option[data-ans="${wrong}"]`);
      if (!btn) return 'no-btn';
      btn.click();
      document.querySelector('#quiz-submit').click();
      return 'answered-wrong';
    });
    await page.waitForTimeout(400);
    if (st === 'session-over') {
      trace.push({ step: `连续答错第 ${i + 1} 次后`, value: '✗ 会话被强制结算（不应发生：生命值系统已移除）' });
      break;
    }
    if (i === 5) keptGoing = true;
  }
  if (keptGoing) trace.push({ step: '连续答错 6 次后', value: '✓ 会话仍在继续（不强制中断）' });
  await page.screenshot({ path: `${shots}/04-after-wrongs.png` });

  // 6. 会话守卫（v3.21.0）：会话中底栏隐藏；程序化点 Tab 无效（视图不动、会话保留）
  const guard = await page.evaluate(() => {
    if (!App.currentQuiz) return { skipped: true };
    const tabbarHidden = getComputedStyle(document.getElementById('app-tabbar')).display === 'none';
    const before = document.querySelector('#app-main').innerHTML.length;
    document.querySelector('.tab-item[data-view="profile"]').click();
    const viewKept = !!App.currentQuiz && document.querySelector('#app-main').innerHTML.length === before;
    return { skipped: false, tabbarHidden, viewKept };
  });
  trace.push({
    step: '答题中途点「我的」标签（期望 底栏已隐藏✓ 点击无效✓）',
    value: guard.skipped ? '会话已自然结束（节点题量少），跳过' 
      : `底栏隐藏 ${mark(guard.tabbarHidden)} · 视图不动 ${mark(guard.viewKept)}`
  });

  // 7. 答题视图有没有退出按钮 + 退出是否生效
  // ⚠️ v3.48.1：v3.29.0 D5 起，练习模式退出**不再用原生 confirm**，而是弹**挽留层**（quit-guard：
  //    「💪 继续努力」大按钮 / 「🚪 退出」文字链）。原探针点完 #quiz-exit 就断言 currentQuiz 已空
  //    ⇒ 在挽留层语义下**必然误报**（按钮在、但会话没退，那本来就是挽留层的设计）。
  //    修正：点退出后若出现挽留层，再点「🚪 退出」（#quit-leave）才真正离开。
  const exitOk = await page.evaluate(() => {
    if (!App.currentQuiz) return { skipped: true };
    const btn = document.querySelector('#quiz-exit');
    if (!btn) return { btn: false };
    btn.click();
    const guard = document.querySelector('#quit-guard');
    if (guard) {
      const leave = guard.querySelector('#quit-leave');
      if (leave) leave.click();
    }
    return {
      btn: true, guard: !!guard,
      exited: !App.currentQuiz,
      backToMap: !!document.querySelector('.tree-container')
    };
  });
  trace.push({
    step: '答题视图退出按钮+退出生效（期望 有按钮✓ 退出回地图✓）',
    value: exitOk.skipped ? '跳过（会话已结束）'
      : exitOk.btn ? `挽留层 ${mark(!!exitOk.guard)} · 退出 ${mark(exitOk.exited)} · 回地图 ${mark(exitOk.backToMap)}`
      : '✗ 无退出按钮（逃生口缺失）'
  });

  // 8. 头部生命值 UI（应已随生命值系统移除）
  const heartsUi = await page.evaluate(() => document.querySelector('.stats-bar .hearts') !== null);
  trace.push({ step: '头部生命值显示存在（期望 false 已移除）', value: `${heartsUi} ${mark(!heartsUi)}` });

  console.log('=== 流程追踪 ===');
  trace.forEach(t => console.log(`  ${t.step}: ${t.value}`));
  console.log('\n控制台错误:', errors.length ? errors.join('\n  ') : '无');
  await browser.close();
})();
