/**
 * 对抗断言 · 域③：视图与日期族（W1–W12 倒计时/续答/到期全清/拼字/热图/扫荡/一页纸/
 * 骨架卡组/日期健壮性/热图档位/永久错次/动态配额 + W73–W75 主观配额阶段/年份卷主观/整卷背主观）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持。
 * ⚠️ 本域多个检查依赖前序域残留现算期望值（W12 配额等），域间顺序不可调换。
 */
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // ---- W. 倒计时 / 断点续答 / 背卡SRS / 拼字模式 ----
  // W1 倒计时（与 examDaysLeft 现算值比对：原 40~70 硬窗口随日期推进必然跌破，2026-09-15 凌晨实锤）
  // v3.41.0 修（原断言只认「距考 N 天」单一形态）：考期一过（2026-10-24 已过、当前 2026-10-25）
  //   头部按设计改显「🎉 考试顺利」⇒ 正则匹配失败 ⇒ 断言必然红，且极易被误判成"新改动引入的回归"。
  //   改为按 examDaysLeft 符号分支覆盖三种形态：考期前「距考 N 天」/ 当天「今天考试」/ 考后「考试顺利」；
  //   再临时把考期推到未来补测「距考 N 天」分支（断言后立刻还原，不污染后续用例）——
  //   否则考后状态下该分支将永远失去覆盖。
  const w1raw = await page.evaluate(() => {
    const read = () => {
      const el = document.querySelector('.exam-countdown');
      return el ? el.textContent.trim() : '';
    };
    App.currentQuiz = null;
    renderHeader();
    const d = examDaysLeft(new Date());
    const txt = read();
    const realOk = d > 0
      ? (() => { const m = txt.match(/距考 (\d+) 天/); return !!m && +m[1] === d; })()
      : d === 0 ? txt.indexOf('今天考试') >= 0 : txt.indexOf('考试顺利') >= 0;
    if (!realOk) return { ok: false, reason: 'real:' + txt + ' days:' + d };
    // 补测「距考 N 天」分支：临时把考期推到未来，finally 立即还原
    const prev = window.EXAM_DAY;
    try {
      window.EXAM_DAY = [new Date().getFullYear() + 1, 1, 15];
      renderHeader();
      const d2 = examDaysLeft(new Date());
      const m2 = read().match(/距考 (\d+) 天/);
      if (!m2 || +m2[1] !== d2) return { ok: false, reason: 'future:' + read() + ' days:' + d2 };
    } finally {
      window.EXAM_DAY = prev;
      renderHeader();
    }
    return { ok: true };
  });
  if (w1raw.ok !== true) console.log('W1 raw:', w1raw);
  checks.W1_countdown = w1raw.ok === true;

  // W2 断点续答
  const w2diag = await page.evaluate(() => {
    Store.data.savedSession = null; Store.save();
    App.currentView = 'map'; App.currentTree = 'knowledge'; App.currentCourse = '15043';
    renderMain();
    return {
      view: App.currentView, quiz: !!App.currentQuiz,
      mainLen: document.querySelector('#app-main').innerHTML.length,
      mainHead: document.querySelector('#app-main').innerHTML.slice(0, 80),
      unlocked: document.querySelectorAll('.tree-node.unlocked').length
    };
  });
  console.log('W2 诊断:', JSON.stringify(w2diag));
  const w2diag2 = await page.evaluate(() => ({
    view: App.currentView, quiz: !!App.currentQuiz,
    mainLen: document.querySelector('#app-main').innerHTML.length,
    mainHead: document.querySelector('#app-main').innerHTML.slice(0, 80),
    unlocked: document.querySelectorAll('.tree-node.unlocked').length
  }));
  console.log('W2 诊断2:', JSON.stringify(w2diag2));
  if (!w2diag2.unlocked) {
    console.log('W2 放弃（地图未渲染）');
    await browser.close();
    process.exit(1);
  }
  const clickRes = await page.evaluate(() => {
    const n = document.querySelector('.tree-node.unlocked');
    if (!n) return { nullNode: true, head: document.querySelector('#app-main').innerHTML.slice(0, 80) };
    try { n.click(); return { nullNode: false, ok: true, quiz: !!App.currentQuiz }; }
    catch (e) { return { nullNode: false, ok: false, err: e.message, at: (e.stack || '').split('\n').slice(0, 3).join(' | ') }; }
  });
  console.log('W2 点击结果:', JSON.stringify(clickRes));
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => {
      const q = App.currentQuiz;
      const question = q.questions[q.index];
      q.selected = question.ans;
      document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
      document.querySelector('#quiz-submit').click();
    });
    await page.waitForTimeout(120);
    await page.evaluate(() => {
      const nx = document.querySelector('#quiz-next');
      if (nx) nx.click();                    // 即时下一题（答完不再有 1200ms 空等）
    });
    await page.waitForTimeout(120);
  }
  await page.evaluate(() => document.querySelector('#quiz-exit').click());   // 中途退出 → 挽留弹层（v3.29.0 D5）
  await page.evaluate(() => { const l = document.querySelector('#quit-leave'); if (l) l.click(); });   // 弹层「退出」→ goHome
  await page.waitForTimeout(200);
  checks.W2_resumeSaved = await page.evaluate(() => {
    const s = Store.data.savedSession;
    return !!s && s.v === 2 && s.index === 2 && s.items.length > 2;
  });
  await page.evaluate(() => {
    renderMain();
    document.querySelector('[data-feat="resume"]').click();   // 点继续
  });
  await page.waitForTimeout(200);
  checks.W2_resumeWorks = await page.evaluate(() =>
    App.currentQuiz && App.currentQuiz.index === 2 && !!document.querySelector('.quiz-view'));
  await page.evaluate(() => { Store.clearResumeSession(); App.currentQuiz = null; });

  // W3 背卡 SRS 到期语义
  await page.evaluate(() => {
    App.currentCourse = '15040';
    Store.data.cardSRS = {}; Store.save();
    App.currentView = 'cards'; App.cardSession = null; App.cardMode = 'flip'; renderMain();
    document.querySelector('.deck-row[data-deck="special"]').click();
  });
  await page.waitForTimeout(150);
  checks.W3_dueAll = await page.evaluate(() => App.cardSession.queue.length === SPECIAL_CARDS['15040'].cards.length);
  await page.evaluate(() => {
    const card = App.cardSession.queue[0];
    document.querySelector('#card-box').click();
    document.querySelector('#card-ok').click();     // 记得 → box1，明天到期
  });
  checks.W3_srsBox = await page.evaluate(() => {
    const entries = Object.entries(Store.data.cardSRS);
    return entries.length === 1 && entries[0][1].box === 1 && entries[0][1].due > Date.now();
  });

  // W4 拼字模式：按正确顺序点字块 → 自动判对前进
  await page.evaluate(() => {
    App.cardSession = null;
    App.currentCourse = '15040';
    App.cardMode = 'spell';
    Store.data.cardSRS = {}; Store.save();
    renderCards();
    document.querySelector('.deck-row[data-deck="special"]').click();
  });
  await page.waitForTimeout(150);
  checks.W4_spell = await page.evaluate(() => {
    if (!document.querySelector('.spell-tiles')) return false;
    const sp = App.cardSession.spell;
    // 干扰字必须存在（字块数 > 答案词块数），且词块集合覆盖全部答案 token
    if (!(sp.tiles.length > sp.tokens.length)) return false;
    const tileTexts = sp.tiles.slice();
    if (!sp.tokens.every(t => tileTexts.includes(t))) return false;
    // 字块顺序不得与答案顺序一致（乱序才构成练习）
    if (sp.tiles.slice(0, sp.tokens.length).join("") === sp.tokens.join("")) return false;
    // 依次点击正确顺序的字块（干扰字留在库里不点）
    for (let step = 0; step < sp.tokens.length; step++) {
      const need = sp.tokens[step];
      const tile = [...document.querySelectorAll('.spell-tile')].find(b => b.textContent === need);
      if (!tile) return false;
      tile.click();
    }
    return App.cardSession.ok === 1 && App.cardSession.queue.length === SPECIAL_CARDS['15040'].cards.length - 1;
  });

  // ---- W5. 贡献图（每日练习热度）----
  checks.W5_heatmap = await page.evaluate(() => {
    // 埋点：recordCorrect/recordWrong 必须写入当日 dailyLog
    Store.data.dailyLog = {};
    Store.recordCorrect(); Store.recordCorrect(); Store.recordWrong();
    const t = Store._today();
    const e = Store.data.dailyLog[t];
    if (!e || e.n !== 3 || e.c !== 2) return false;
    // 渲染：造多档数据后个人页应出现五档网格 + 今日描边 + 未来格隐藏
    const pad = n => String(n).padStart(2, '0');
    const dk = off => { const d = new Date(); d.setDate(d.getDate() - off); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
    Store.data.dailyLog[dk(1)] = { n: 15, c: 12 };   // lv-2
    Store.data.dailyLog[dk(2)] = { n: 45, c: 40 };   // lv-4
    Store.data.dailyLog[dk(3)] = { n: 8, c: 5 };     // lv-1
    App.currentView = 'profile';
    renderMain();
    const grid = document.querySelector('.heat-grid');
    if (!grid) return false;
    const cells = grid.querySelectorAll('.heat-cell').length;
    const lvCount = grid.querySelectorAll('.lv-1, .lv-2, .lv-3, .lv-4').length;
    const todayCell = grid.querySelector('.heat-cell.today');
    // 网格按周日开周：周六当天一周恰好走完，未来格为 0 是正确行为；其余六天必有未来格
    const isSaturday = new Date().getDay() === 6;
    const futureOk = isSaturday
      ? grid.querySelectorAll('.heat-cell.future').length === 0
      : grid.querySelectorAll('.heat-cell.future').length > 0;
    return cells === 18 * 7 && lvCount >= 4 && !!todayCell && futureOk;
  });

  // ---- W6. 考前总扫荡：毕业题标记保留 + 扫荡模式 + 学情面板入口 ----
  checks.W6_sweep = await page.evaluate(() => {
    // 本检查前提"距考>14天"（见下方注释）——T-14 起毕业回流让日常错题重刷多出毕业题，断言必红——远考期注入
    const bakD = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
    App.currentCourse = '15043';
    Store.data.wrongBook['15043'] = {};
    Store.data.nodeStats['15043'] = {};
    const now = Date.now();
    const mk = (stem, extra) => ({ stem, opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', wrongTimes: 1, box: 0, due: now - 1000, ...extra });
    Store.data.wrongBook['15043'][Store._qFp('扫荡在册题（）')] = mk('扫荡在册题（）');
    // v3.35.0：毕业满 30 天重入日常排期——种子取 5 天前，验证"未满 30 天不回流"语义不变
    Store.data.wrongBook['15043'][Store._qFp('扫荡毕业题（）')] = mk('扫荡毕业题（）', { box: 5, graduated: true, graduatedAt: new Date(now - 5 * 86400000).toISOString(), due: 0 });
    Store.save();
    // 日常错题重刷只含在册题（毕业题不回流：未满 30 天且距考 > 14 天）
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    const dailyOnly = App.currentQuiz && App.currentQuiz.questions.length === 1;
    App.currentQuiz = null;
    // 总扫荡：在册 + 毕业都进，且标记 sweep 模式
    App.currentNode = { course: '15043', type: 'sweep', id: 'all' };
    startQuiz();
    const sweepOk = App.currentQuiz && App.currentQuiz.questions.length === 2 && App.currentQuiz.mode === 'sweep';
    const q = App.currentQuiz;
    const gradQ = q.questions.find(x => x.stem.indexOf('扫荡毕业题') >= 0);
    if (!gradQ) return false;
    q.index = q.questions.indexOf(gradQ);
    renderQuiz();
    q.selected = gradQ.ans;
    document.querySelector('.quiz-option[data-ans="' + gradQ.ans + '"]').click();
    document.querySelector('#quiz-submit').click();
    const e = Store.data.wrongBook['15043'][Store._qFp(gradQ.stem)];
    const stillGrad = e && e.graduated === true;
    App.currentQuiz = null;
    App.currentView = 'stats';
    renderMain();
    const banner = !!document.querySelector('#sweep-start');
    return !!(dailyOnly && sweepOk && stillGrad && banner);
    } finally { if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD; }
  });

  // ---- W7. 考前一页纸：入口 + 考点组数 + 主观骨架数 + 打印按钮 ----
  checks.W7_onepager = await page.evaluate(() => {
    App.currentView = 'keypoints';
    renderMain();
    const btn = document.querySelector('#onepager-btn');
    // v3.46.0：原为 `return W74DBG("btn", false)`——W74DBG 全仓从未定义（v3.23.0 引入时只调用未实现），
    // 真出 bug 时会抛 ReferenceError 让整套件崩溃在最需要干净报错的地方。改为直接返回 false。
    if (!btn) return false;
    btn.click();
    const page = document.querySelector('.onepager');
    const groups = document.querySelectorAll('.op-group').length;
    const essays = document.querySelectorAll('.op-essay').length;
    const needG = (KEY_POINTS['15043'] || { groups: [] }).groups.length;
    const needE = (ESSAY_BANK['15043'] || []).length;
    return !!page && groups === needG && essays === needE && needE > 0 && !!document.querySelector('#op-print');
  });

  // ---- W8. 主观骨架牌组：第 4 牌组 + 独立 SRS 命名空间 + 强制翻面 ----
  checks.W8_essayDeck = await page.evaluate(() => {
    App.currentView = 'cards';
    App.cardSession = null;
    renderMain();
    const rows = document.querySelectorAll('.deck-row');
    const essayRow = document.querySelector('.deck-row[data-deck="essay"]');
    // v3.84.0：牌组数改为**现算**（与 buildCardDecks 同源）——硬编码 4 会在新增牌组
    //   （如 v3.84.0 的 4 个「讲义卡 · <课程>」）时假红 ⇒ 断言与实现各看一个口径。
    const needDecks = (typeof buildCardDecks !== 'undefined') ? buildCardDecks('15043').length : 4;
    if (rows.length !== needDecks || !essayRow) return false;
    essayRow.click();
    const s = App.cardSession;
    const essayN = (ESSAY_BANK['15043'] || []).length;
    const nsOk = s && s.ns === '15043/essay' && s.mode === 'flip' && s.queue.length === essayN;
    document.querySelector('#card-box').click();
    document.querySelector('#card-ok').click();
    const front = (ESSAY_BANK['15043'] || [])[0];
    const st = Store.cardState('15043/essay', front.stem);
    const leaked = Store.cardState('15043', front.stem);
    return !!(nsOk && st && st.box === 1 && !leaked);
  });

  // ---- W9. 日期健壮性：注入 now 验证跨年/月末/考试边界 ----
  checks.W9_dates = await page.evaluate(() => {
    // v3.46.0：期望值改为**从 EXAM_DAY 常量现算**（原先写死 2026-10-24 系日期——
    // 考期一改，W9/W12/W73 会集体翻红且被误判为"新改动引入的回归"）。
    const ED = (typeof window !== "undefined" && window.EXAM_DAY) || EXAM_DAY;
    const D = (offDays) => new Date(ED[0], ED[1] - 1, ED[2] - offDays).getTime();   // 人类月份，offDays=距考天数
    // 距考天数与回流边界
    const days = { d15: examDaysLeft(D(15)), d14: examDaysLeft(D(14)), d0: examDaysLeft(D(0)), dm1: examDaysLeft(D(-1)) };
    if (!(days.d15 === 15 && days.d14 === 14 && days.d0 === 0 && days.dm1 === -1)) return false;
    const near = { before: examNear(D(15)), on14: examNear(D(14)), onExam: examNear(D(0)), after: examNear(D(-1)) };
    if (!(near.before === false && near.on14 === true && near.onExam === true && near.after === false)) return false;
    // 跨年窗口：次年 1-05 → 标签带两年份、126 格、future 数 = 距本周六天数
    const ny = ED[0] + 1;
    document.body.insertAdjacentHTML('beforeend', renderContribution(new Date(ny, 0, 5).getTime()));
    const probe = document.body.lastElementChild;
    const span = probe.querySelector('.heat-meta span').textContent;
    const cells = probe.querySelectorAll('.heat-grid .heat-cell').length;   // 不含图例小格
    const futureN = +probe.dataset.future;
    const expectFuture = 6 - new Date(ny, 0, 5).getDay();
    const okSpan = span.includes(ED[0] + '年') && span.includes(ny + '年');
    const okCells = cells === 126;
    const okFuture = futureN === expectFuture;
    probe.remove();
    // 月末滚动：次年 2-28（非闰年二月末）渲染不炸
    document.body.insertAdjacentHTML('beforeend', renderContribution(new Date(ny, 1, 28).getTime()));
    const probe2 = document.body.lastElementChild;
    const okFeb = probe2.querySelectorAll('.heat-grid .heat-cell').length === 126;
    probe2.remove();
    // dailyLog 键与 _today() 对齐：today 格应读到当日记录
    Store.data.dailyLog[Store._today()] = { n: 5, c: 4 };
    Store.save();
    App.currentView = 'profile';
    renderMain();
    const todayCell = document.querySelector('.heat-grid .heat-cell.today');
    const aligned = !!todayCell && todayCell.title.indexOf('题') >= 0;
    return okSpan && okCells && okFuture && okFeb && aligned;
  });
  // ---- W10. 热度档位边界：锚点=一组 30-40 题，70+ 才满格 ----
  checks.W10_levels = await page.evaluate(() => {
    const got = [0, 1, 14, 15, 34, 35, 69, 70, 200].map(heatLevel);
    return JSON.stringify(got) === JSON.stringify([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
  // ---- W11. 永久错次：累积、毕业回炉不丢、反馈文案、顽固榜 ----
  checks.W11_wrongTimes = await page.evaluate(() => {
    App.currentCourse = '15043';
    Store.data.wrongBook['15043'] = {};
    Store.data.nodeStats['15043'] = {};
    Store.save();
    const q = { stem: '顽固题累计错次验证（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' };
    const n1 = Store.addWrong('15043', q);
    Store.addWrong('15043', q);
    const n3 = Store.addWrong('15043', q);
    if (!(n1 === 1 && n3 === 3)) return false;
    // 按记忆曲线答对至毕业，再错：回炉且次数续接（v3.35.0 门控 + v3.55.0 FSRS——
    // 每次答对前回拨 due 与 lastReview 一个稳定性周期，稳定性沿官方曲线爬到 ≥21 毕业，上限 25 轮）
    const fp = Store._qFp(q.stem);
    for (let i = 0; i < 25; i++) {
      const ee = Store.data.wrongBook['15043'][fp];
      if (ee.graduated) break;
      ee.due = Date.now() - 1000;
      ee.lastReview = Date.now() - Math.max(1, ee.stability || 1) * 86400000;
      Store.save();
      Store.srsCorrect('15043', q);
    }
    const wasGraduated = Store.data.wrongBook['15043'][fp].graduated === true;
    const n4 = Store.addWrong('15043', q);
    const e = Store.data.wrongBook['15043'][fp];
    if (!(wasGraduated && n4 === 4 && e.wrongTimes === 4 && !e.graduated)) return false;
    // 反馈文案：错次行 + 老错题翻案行（v3.17.0 起渲染时查 Store，不再吃题库对象上的缓存字段；
    // 此时该题 wrongBooks.wrongTimes=4：错答→累计第 4 次，答对→曾做错 4 次）
    // v3.29.0：renderFeedback 返回 {cls,icon,title,sub,note,body,...}，拼接后断言（note 承载错次行）
    const fbTxt = (fb) => [fb.title, fb.sub, fb.note, fb.body].join('');
    const fbWrong = fbTxt(renderFeedback(q, 'B'));
    const fbRight = fbTxt(renderFeedback(q, 'A'));
    if (!(fbWrong.indexOf('累计第 <b>4</b> 次') >= 0 && fbRight.indexOf('做错 <b>4</b> 次') >= 0)) return false;
    // 学情面板顽固榜
    App.currentView = 'stats';
    renderMain();
    const head = document.querySelector('.stubborn-head');
    const row = document.querySelector('.stubborn-row');
    return !!head && head.textContent.indexOf('累计做错 4 次') >= 0 && !!row && row.textContent.indexOf('错 4 次') >= 0;
  });
  // ---- W12. 动态配额：注入 now，距考越近目标越高；配额卡与任务文案联动 ----
  checks.W12_quota = await page.evaluate(() => {
    // v3.46.0：日期与期望值全部从**考期常量现算**——取源优先级与 examDaysLeft 逐字同源，
    // 否则测试会与实现各看一个考期、期望值永远对不上（或恰好对上、掩盖了真实不一致）。
    const ED = (typeof window !== "undefined" && window.EXAM_DAY)
      || (Store.data && Store.data.user && Store.data.user.examDay) || EXAM_DAY;
    const D = (offDays) => new Date(ED[0], ED[1] - 1, ED[2] - offDays).getTime();
    const qFar = dailyQuota(D(61));                     // 距考 61 天
    const qNear = dailyQuota(D(14));                    // 距考 14 天
    if (!(qFar.days === 61 && qNear.days === 14)) return false;
    // 题库总量从 BANK/ESSAY_BANK 现算，不硬编码（题库会增长）
    // v3.82.0：配额基数 = **激活考期的科目集合**（与 dailyQuota 同源）——
    //   此前用全量 COURSE_ORDER，而实现已按激活考期算 ⇒ 两边各看一个口径 ⇒ 恒对不上。
    const qCourses = (Store.activeTrackCourses && Store.activeTrackCourses()) || COURSE_ORDER;
    const totalMC = qCourses.reduce((acc, cid) => acc + Object.values(BANK[cid]?.knowledge || {}).flat().length, 0);
    const totalEssay = qCourses.reduce((acc, cid) => acc + (ESSAY_BANK[cid] || []).length, 0);
    if (!(qFar.mc === Math.min(60, Math.max(10, Math.ceil(totalMC / qFar.days))) && qNear.mc > qFar.mc)) return false;
    if (!(qNear.essay === Math.min(6, Math.max(1, Math.ceil(totalEssay / qNear.days))) && qNear.essay > qFar.essay)) return false;
    // v3.63.0 I1：dailyQuota/配额卡有两形态（W1 教训：按符号分支断言 + 推考期补测被跳过分支）。
    // UI 半段先推 EXAM_DAY 到未来 30 天测考前形态，同一 evaluate 内读完全部后还原+重渲（不污染后续用例）。
    const hadOwn = Object.prototype.hasOwnProperty.call(window, 'EXAM_DAY');
    const edBase = (typeof window !== "undefined" && window.EXAM_DAY)
      || (Store.data && Store.data.user && Store.data.user.examDay) || EXAM_DAY;
    const readProfile = () => {
      App.currentView = 'profile';
      renderMain();
      const card = document.querySelector('.quota-card');
      return {
        card: !!card,
        text: card ? card.textContent : '',
        tasks: [...document.querySelectorAll('.task-text')].map(x => x.textContent).join('|')
      };
    };
    const t = new Date(Date.now() + 30 * 86400e3);
    window.EXAM_DAY = [t.getFullYear(), t.getMonth() + 1, t.getDate()];   // 人类月份
    const pre = readProfile();
    if (hadOwn) { window.EXAM_DAY = edBase; } else { delete window.EXAM_DAY; }
    const preOk = pre.card && pre.text.indexOf('距考') >= 0
      && /答对\d+道单选题/.test(pre.tasks) && /完成\d+道主观/.test(pre.tasks);
    const real = readProfile();                                           // 真实时钟形态
    const qNow = dailyQuota();
    const realOk = qNow.postExam === true
      ? (real.card && real.text.indexOf('考后休整') >= 0 && real.text.indexOf('距考') < 0
        && /考后休整 · 单选无配额要求/.test(real.tasks) && /考后休整 · 主观无配额要求/.test(real.tasks))
      : (real.card && real.text.indexOf('距考') >= 0
        && /答对\d+道单选题/.test(real.tasks) && /完成\d+道主观/.test(real.tasks));
    return preOk && realOk;
  });

  // ---- W73. 主观配额阶段上限：题库翻倍后远段自然值顶满，上限分阶段 4/5/6 恢复距考阶梯 ----
  checks.W73_quotaStageCaps = await page.evaluate(() => {
    // v3.46.0：三档日期从考期常量现算（原先写死 2026-08-24 / 09-24 / 10-10）
    const ED = (typeof window !== "undefined" && window.EXAM_DAY)
      || (Store.data && Store.data.user && Store.data.user.examDay) || EXAM_DAY;
    const D = (offDays) => new Date(ED[0], ED[1] - 1, ED[2] - offDays).getTime();
    const qFar61 = dailyQuota(D(61));    // T-61 远段
    const qMid30 = dailyQuota(D(30));    // T-30 中段
    const qNear14 = dailyQuota(D(14));   // T-14 近段
    const totalEssay = COURSE_ORDER.reduce((acc, cid) => acc + (ESSAY_BANK[cid] || []).length, 0);
    // 上限 4/5/6 是产品常量钉死；前提校验 totalEssay > 5*远段天数（ceil(total/远段天数)≥6，
    // 远段自然值确实越限、上限真在截断），断言不被缩库架空的
    if (totalEssay <= 5 * qFar61.days) return false;
    return qFar61.essay === 4 && qMid30.essay === 5 && qNear14.essay === 6
      && qFar61.essay < qMid30.essay && qMid30.essay < qNear14.essay;
  }) === true;

  // ---- W74. 年份卷主观题入口：YEAR_ESSAY_EXT 结构 + 会话启动 + 统一出口清干净 ----
  // 返回 true 或 "失败条件名,…"（checks 打印直接可读）
  const w74raw = await page.evaluate(() => {
    const bad = [];
    const YE = window.YEAR_ESSAY_EXT;
    if (!YE) bad.push("no-YEAR_ESSAY_EXT");
    const n44 = YE?.["15044"]?.["2025-10"] || [];
    if (n44.length !== 8) bad.push("n44len=" + n44.length);
    if (n44.filter(e => e.type === "essay").length !== 3) bad.push("essayN=" + n44.filter(e => e.type === "essay").length);
    if (!n44.every(e => e.stem && e.answer && e.answer.replace(/\s/g, "").length >= 10)) bad.push("content");
    if (!(YE?.["15043"]?.["2024-10"] || []).length) bad.push("43-2024-10-empty");
    if (YE?.["15040"]?.advanced) bad.push("40-advanced-present");
    // 先归零会话残留：此前阶段可能留下 quiz/eval/背卡会话，renderMain 会渲染那些视图而非地图
    App.currentCourse = "15044";
    goHome();
    App.currentTree = "year";
    renderMain();
    const btn = document.querySelector('.tree-node[data-node="2025-10"] .essay-btn[data-essyear="2025-10"]');
    if (!btn) { bad.push("no-btn"); return bad.join(","); }
    btn.click();
    if (App.currentQuiz) bad.push("quiz-triggered");
    if (!App.currentEval || App.currentEvalList?.length !== 8) bad.push("evalList=" + (App.currentEvalList?.length ?? "null"));
    if (!document.querySelector(".eval-view")) bad.push("no-eval-view");
    if (getComputedStyle(document.querySelector("#app-tabbar")).display !== "none") bad.push("tabbar-visible");
    if (!document.querySelector("#eval-next-q")) bad.push("no-next-q");
    const stem0 = App.currentEval ? App.currentEval.stem : null;
    if (document.querySelector("#eval-next-q")) {
      document.querySelector("#eval-next-q").click();
      if (!App.currentEval || App.currentEval.stem === stem0) bad.push("no-cycle");
    }
    goHome();
    if (App.currentEval) bad.push("eval-residue");
    if (App.currentEvalList) bad.push("evalList-residue");
    if (App.currentEvalIdx !== 0) bad.push("idx-residue");
    if (getComputedStyle(document.querySelector("#app-tabbar")).display === "none") bad.push("tabbar-still-hidden");
    return bad.length ? bad.join(",") : true;
  });
  console.log("W74 raw:", w74raw);
  checks.W74_yearEssays = w74raw === true;

  // ---- W75. 整卷模考结算页"背本卷主观题"入口：驱动整卷 → 弹层按钮 → 自评会话 → 出口干净 ----
  const w75raw = await page.evaluate(() => {
    const bad = [];
    try {
      App.currentCourse = '15040';
      App.currentNode = { course: '15040', type: 'full', id: 'all' };
      startQuiz();
      const q = App.currentQuiz;
      if (!q || q.mode !== 'full' || !q.essayPack || q.essayPack.length !== 7) { bad.push('no-mock'); return bad.join(','); }
      for (let i = 0; i < q.questions.length; i++) { q.selected = q.questions[i].ans; submitAnswer(); }
      for (let i = 0; i < q.essayPack.length; i++) {
        const item = q.essayPack[q.essayIndex];
        item.revealed = true;
        item.selfScore = item.essay.type === 'essay' ? 8 : 5;
        if (q.essayIndex < q.essayPack.length - 1) q.essayIndex++;
        else finishFullExam();
      }
      const btn = document.querySelector('#modal-essay');
      if (!btn) { bad.push('no-btn'); return bad.join(','); }
      if (!/7 道/.test(btn.textContent)) bad.push('label=' + btn.textContent);
      const packStems = q.essayPack.map(x => x.essay.stem);   // 闭包外最后引用 q，先抄题干
      btn.click();
      if (document.querySelector('.modal-overlay')) bad.push('modal-still-there');
      const list = App.currentEvalList || [];
      if (list.length !== 7) bad.push('list=' + list.length);
      if (list.filter(e => e.type === 'essay').length !== 2) bad.push('essayN');
      if (JSON.stringify(list.map(e => e.stem)) !== JSON.stringify(packStems)) bad.push('order-mismatch');
      if (!document.querySelector('.eval-view')) bad.push('no-view');
      if (getComputedStyle(document.querySelector('#app-tabbar')).display !== 'none') bad.push('tabbar-visible');
      if (!document.querySelector('#eval-next-q')) bad.push('no-next-q');
      goHome();
      if (App.currentEval || App.currentEvalList) bad.push('residue');
      return bad.length ? bad.join(',') : true;
    } catch (e) { return 'throw:' + e.message; }
    finally {
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
      App.currentQuiz = null;
      App.currentNode = null;
      goHome();
      Store.data.examLog = (Store.data.examLog || []).filter(e => e.type !== '全真');   // 清理合成成绩
      Store.save();
    }
  });
  console.log("W75 raw:", w75raw);
  checks.W75_fullExamEssayEntry = w75raw === true;

};
