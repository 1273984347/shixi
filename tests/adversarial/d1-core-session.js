/**
 * 对抗断言 · 域①：基础会话与 SRS 梯度（A 错题重刷答错 / B 空错题本 / C+D 冲刺交卷与免扣血 /
 * E 选项乱序全库 / F 年份整卷原卷 / G 导出导入 / H 最弱优先 / S 遗忘曲线梯度）。
 * v3.59.0（R2）自 adversarial-test.js **连续块**拆出，执行序严格保持（块间零变量共享，
 * 共享态只经 ctx：browser/page/checks/errors/APP_URL）。
 */
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // ---- A. 错题重刷中答错 ----
  await page.evaluate(() => {
    App.currentCourse = '15043';
    Store.data.wrongBook['15043'] = {};
    Store.save();
    // 先造一道错题
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[0];
    q.selected = ['A','B','C','D'].find(l => l !== question.ans);
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(1400); // 等普通模式结算（末题）
  await page.evaluate(() => document.querySelectorAll('.modal-overlay').forEach(m => m.remove()));
  checks.A_wrongTimes = await page.evaluate(() => {
    const book = Store.getWrongList('15043');
    return book.length === 1 && book[0].wrongTimes === 1;
  });
  await page.evaluate(() => {
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[0];
    q.selected = ['A','B','C','D'].find(l => l !== question.ans);  // 重刷时又答错
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(1400);
  checks.A_staysInBook = await page.evaluate(() => {
    const book = Store.getWrongList('15043');
    return book.length === 1 && book[0].wrongTimes === 2;   // 答错不移出，次数+1
  });
  await page.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    App.currentQuiz = null;
    Store.data.wrongBook['15043'] = {};
    Store.save();
    renderMain();
  });

  // ---- B. 空错题本 guard ----
  checks.B_emptyGuard = await page.evaluate(() => {
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    return App.currentQuiz === null;   // 未进入答题
  });

  // ---- C+D. 冲刺模式提前交卷、不扣血 ----
  // 预置"通关1个节点"任务已完成，排除交卷触发 +1 心奖励的干扰，才能断言"不扣血"
  const hearts0 = await page.evaluate(() => {
    App.currentCourse = '15044';
    Store.data.wrongBook['15044'] = {};
    Store.data.user.dailyTasks.complete1 = { done: true, count: 1 };
    Store.save();
    App.currentView = 'map';
    renderMain();
    document.querySelector('.feature-chip[data-feat="exam"]').click();
    return Store.data.user.hearts;
  });
  await page.waitForTimeout(200);
  // 答 3 题后提前交卷
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const q = App.currentQuiz;
      q.selected = 'A';
      document.querySelector('.quiz-option[data-ans="A"]').click();
      document.querySelector('#quiz-submit').click();
    });
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => document.querySelector('#exam-exit').click());
  await page.waitForTimeout(400);
  const exam = await page.evaluate(() => {
    const answered = 3;
    return {
      modalTitle: (document.querySelector('.modal-title') || {}).textContent || '',
      quizClosed: !App.currentQuiz,
      timerStopped: !App.examTimer,
      wrongFromAnswered: Object.keys(Store.data.wrongBook['15044']).length,
      hearts: Store.data.user.hearts,
      answered
    };
  });
  checks.C_earlySubmit = exam.modalTitle.includes('冲刺') && exam.quizClosed;
  checks.C_timerStopped = exam.timerStopped;
  checks.D_noHeartLoss = exam.hearts === hearts0;
  checks.C_wrongOnlyFromAnswered = exam.wrongFromAnswered <= 3;  // 只判已答的题

  // ---- E. 选项乱序全库校验 ----
  await page.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    App.currentQuiz = null;
  });
  checks.E_shuffle = await page.evaluate(() => {
    let n = 0, bad = 0;
    // ⚠️ v3.96.0：选项数 4 ⇒ **4~8**、字母表 A–D ⇒ **A–H** ——
    //   v3.94.0 把导入卷放开到「5~8 选项 + A~H 答案」时这条判据没同步 ⇒
    //   v3.96.0 给 808 接入 60 道单选（含 1 道 5 选项、答案 E）后当场判红。
    //   ⇒ 判据改为按**实际选项数**与**实际字母表**推导，不再写死 4 / ABCD。
    const LETTERS = 'ABCDEFGH';
    for (const cid of Object.keys(BANK)) {
      for (const qs of Object.values(BANK[cid]?.knowledge || {})) {
        for (const q of qs) {
          const s = shuffleOptions(q);
          n++;
          const k = q.opts.length;                                    // 本题选项数（4~8）
          const body = o => String(o).replace(/^[A-H]\s*[\.、．]\s*/, '').trim();
          const newLetters = s.opts.map(o => o[0]);
          const newTexts = s.opts.map(body);
          const oldTexts = q.opts.map(body);
          if (new Set(newLetters).size !== k) bad++;                                   // 字母唯一
          if (oldTexts.slice().sort().join('|') !== newTexts.slice().sort().join('|')) bad++;  // 内容多重集不变
          if (s.ans && newLetters.indexOf(s.ans) < 0) bad++;                          // 答案字母合法
          oldTexts.forEach((t, i) => {                                                // 锚定项仍在末位区
            if (/以上/.test(t) && newLetters.indexOf(LETTERS[i]) !== k - 1) bad++;
          });
          if (oldTexts.every(t => /^[\d.,%％]+$/.test(t.trim()))) {                   // 数字项升序
            for (let i = 1; i < k; i++) if (parseFloat(newTexts[i - 1]) > parseFloat(newTexts[i])) bad++;
          }
          if (q.ans && /^[A-H]$/.test(q.ans)) {                                       // 正确项内容不变
            const oc = body(q.opts[LETTERS.indexOf(q.ans)]);
            const nc = body(s.opts[LETTERS.indexOf(s.ans)]);
            if (oc !== nc) bad++;
          }
        }
      }
    }
    return { n, bad, ok: bad === 0 && n >= 600 };
  });

  // ---- F. 年份整卷模式：真题原卷 + 限时 + 不扣血 ----
  const yearInfo = await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentView = 'map';
    App.currentTree = 'year';
    Store.data.user.hearts = Store.data.user.maxHearts;
    Store.save();
    renderMap();
    const ext = window.YEAR_BANK_EXT['15043']['2025-10'];
    document.querySelector('[data-feat="yeartoggle"]').click();   // 开整卷
    renderMap();
    document.querySelector('.tree-node[data-node="2025-10"]').click();
    return { extCount: ext.length, extStems: ext.map(q => q.stem).sort() };
  });
  await page.waitForTimeout(300);
  checks.F_yearExam = await page.evaluate((info) => {
    const q = App.currentQuiz;
    if (!q || q.mode !== 'exam') return false;
    if (q.questions.length !== info.extCount) return false;
    const stems = q.questions.map(x => x.stem).sort();
    if (stems.join('|') !== info.extStems.join('|')) return false;   // 原卷题目一致且未乱序
    return !!document.querySelector('#exam-timer');
  }, yearInfo);
  // 答 1 题后提前交卷，验证不扣血 + 节点进度已记
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.selected = 'A';
    document.querySelector('.quiz-option[data-ans="A"]').click();
    document.querySelector('#quiz-submit').click();
    document.querySelector('#exam-exit').click();
  });
  await page.waitForTimeout(400);
  checks.F_yearNoHeartLoss = await page.evaluate(() =>
    Store.data.user.hearts === Store.data.user.maxHearts && !App.currentQuiz);
  await page.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    // 关闭整卷模式，恢复默认态
    App.yearExamMode = false;
    App.currentTree = 'knowledge';
  });

  // ---- G. 进度导出/导入 ----
  const xpBefore = await page.evaluate(() => {
    App.currentView = 'profile';
    renderMain();
    return Store.data.user.xp;
  });
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(() => document.querySelector('#export-progress-btn').click())
  ]);
  const dlPath = await download.path();
  checks.G_export = !!dlPath;
  await page.evaluate(() => Store.addXp(37));   // 弄脏进度
  const xpDirty = await page.evaluate(() => Store.data.user.xp);
  await page.setInputFiles('#progress-file', dlPath);
  await page.waitForTimeout(500);
  checks.G_import = await page.evaluate((xp) => Store.data.user.xp === xp, xpBefore);
  checks.G_importChangedBack = xpDirty !== xpBefore;   // 确认导入前确实被改过

  // ---- H. 错题本最弱优先 ----
  checks.H_weakFirst = await page.evaluate(() => {
    Store.data.wrongBook['15040'] = {
      fpA: { stem: '甲题：错误一次的题目', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', wrongTimes: 1 },
      fpB: { stem: '乙题：错误三次的题目', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'B', hint: '', wrongTimes: 3 }
    };
    Store.save();
    App.currentCourse = '15040';
    App.currentNode = { course: '15040', type: 'wrong', id: 'all' };
    startQuiz();
    const ok = App.currentQuiz.questions[0].stem.startsWith('乙题');
    App.currentQuiz = null;
    // 自清理（v3.35.1 review）：种子无 due 字段 = 恒到期，不清会污染后续全科到期账断言
    Store.data.wrongBook['15040'] = {}; Store.save();
    return ok;
  });

  // ---- S. SRS 遗忘曲线梯度 ----
  checks.S_ladder = await page.evaluate(() => {
    // T-14 起 examNear 毕业回流把 wrongCount 顶回 1，"毕业即出日常账"断言必红（日期脆弱，W20/W13 同族）——远考期注入恢复全年确定性
    const bakD = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
      Store.data.wrongBook['15043'] = {};
      Store.save();
      const q = { stem: 'SRS测试题：梯级验证（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' };
      const fp = Store._qFp(q.stem);
      Store.addWrong('15043', q);
      const e0 = Store.data.wrongBook['15043'][fp];
      const wrongStartsAtZero = e0.box === 0 && e0.due > Date.now();       // 答错 = 0 级，明天再见
      // v3.35.0 到期门控 + v3.55.0 FSRS：只有到期后的答对才升级，且 FSRS 稳定性只在真实间隔下
      // 增长（elapsed=0 ⇒ R=1 ⇒ 增长因子 0）——每次答对前把 due 与 lastReview 一并回拨一个
      // 稳定性周期（elapsed≈interval ⇒ R≈0.9）。毕业判据 = 稳定性 ≥ 21（替代旧"第 6 次答对"）。
      const dueIt = () => { const e = Store.data.wrongBook['15043'][fp];
        e.due = Date.now() - 1000;
        e.lastReview = Date.now() - Math.max(1, e.stability || 1) * 86400000;
        Store.save(); };
      dueIt(); Store.srsCorrect('15043', q);                               // 到期答对 → box1
      const up1 = Store.data.wrongBook['15043'][fp].box === 1;
      let graduatedInCap = false;
      for (let i = 0; i < 25; i++) {                                       // 沿 FSRS 曲线爬到毕业（lapse 卡 ~13 轮）
        dueIt();
        if (Store.srsCorrect('15043', q).graduated) { graduatedInCap = (i < 24); break; }
      }
      const keptAsGraduated = (() => {                                     // 毕业 = 标记保留、出日常排期（刚毕业不满 30 天）
        const e = Store.data.wrongBook['15043'][fp];
        return !!e && e.graduated === true && !Store.wrongCount('15043');
      })();
      Store.addWrong('15043', q); dueIt(); Store.srsCorrect('15043', q); dueIt(); Store.srsCorrect('15043', q);
      const box2 = Store.data.wrongBook['15043'][fp].box === 2;
      Store.addWrong('15043', q);                                          // 中途答错 → 回到 0 级
      const resetOk = Store.data.wrongBook['15043'][fp].box === 0;
      Store.data.wrongBook['15043'] = {}; Store.save();
      return wrongStartsAtZero && up1 && graduatedInCap && keptAsGraduated && box2 && resetOk;
    } finally { if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD; }
  });

};
