/**
 * 对抗断言 · 域②：SRS 三缺口与面板（W95–W98 到期门控/毕业重入/复习排期/全科口径 +
 * T 学情面板 + U 错题本 chip + V 背卡模块）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持。
 */
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // ==== W95–W98（v3.35.0：SRS 三缺口——到期门控 / 毕业重入 / 复习排期 / 全科混合口径）====

  // W95：到期门控——未到期答对不升级（间隔没拉开不算数），到期后答对才升级
  checks.W95_dueGate = await page.evaluate(() => {
    Store.data.wrongBook['15043'] = {}; Store.save();
    const q = { stem: 'W95门控题：未到期答对不升级（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' };
    const fp = Store._qFp(q.stem);
    Store.addWrong('15043', q);
    const r1 = Store.srsCorrect('15043', q);
    const e1 = Store.data.wrongBook['15043'][fp];
    const gated = r1.early === true && e1.box === 0 && e1.due > Date.now();   // 未到期 → 原地不动
    e1.due = Date.now() - 1000; Store.save();                                  // 回拨模拟隔天到期
    const r2 = Store.srsCorrect('15043', q);
    const upAfterDue = !r2.early && Store.data.wrongBook['15043'][fp].box === 1;
    Store.data.wrongBook['15043'] = {}; Store.save();
    return gated && upAfterDue;
  }) === true;

  // W96：毕业重入——毕业满 30 天自动回流日常排期与到期账，再答对刷新毕业时间推下一轮
  checks.W96_gradReentry = await page.evaluate(() => {
    // 同 S_ladder：examNear(≤14天) 时毕业题全员回流，"未满30天不重入"语义断言必红——远考期注入
    const bakD = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
      Store.data.wrongBook['15043'] = {}; Store.save();
      const mk = (stem, daysAgo) => {
        const fp = Store._qFp(stem);
        Store.data.wrongBook['15043'][fp] = {
          stem, opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '',
          wrongTimes: 1, box: 5, graduated: true, due: 0,
          graduatedAt: new Date(Date.now() - daysAgo * 86400000).toISOString()
        };
        return fp;
      };
      const oldFp = mk('W96毕业已久题（）', 31);     // 满 30 天 → 应重入
      const newFp = mk('W96刚毕业题（）', 5);        // 未满 → 不重入
      const noTsFp = mk('W96无时间戳毕业题（）', 31);
      delete Store.data.wrongBook['15043'][noTsFp].graduatedAt;   // 存量老档：保持仅考前回流
      Store.save();
      const active = Store.activeWrongList('15043').map(e => Store._qFp(e.stem));
      const reentered = active.indexOf(oldFp) >= 0 && active.indexOf(newFp) < 0 && active.indexOf(noTsFp) < 0;
      const countedDue = Store.dueWrongCount('15043') === 1;      // 重入题 due=0 即到期，计入到期账
      const inDueAll = Store.dueAllQuestions().some(x => Store._qFp(x.stem) === oldFp);
      // 重入后答对 → 刷新毕业时间 → 退出日常排期
      const q = Store.data.wrongBook['15043'][oldFp];
      Store.srsCorrect('15043', q);
      const refreshed = Store.data.wrongBook['15043'][oldFp].graduatedAt > new Date(Date.now() - 60000).toISOString()
        && Store.activeWrongList('15043').indexOf(q) < 0;
      Store.data.wrongBook['15043'] = {}; Store.save();
      return reentered && countedDue && inDueAll && refreshed;
    } finally { if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD; }
  }) === true;

  // W97：复习排期闭环——首次答对入排期 → 未到期不升级 → 到期升级 → 答错迁入错题本；消毒白名单兜底
  const w97raw = await page.evaluate(() => {
    Store.data.wrongBook['15043'] = {}; Store.data.reviewSched['15043'] = {}; Store.save();
    const q = { stem: 'W97复习排期题：一次答对也排期（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B', hint: '' };
    const fp = Store._qFp(q.stem);
    const enrolled = Store.srsResolveCorrect('15043', q) === undefined;   // 首答分流 enroll，无返回值
    const e1 = Store.data.reviewSched['15043'][fp];
    const seededOk = enrolled && !!e1 && e1.box === 1 && e1.okTimes === 1 && e1.due > Date.now();
    Store.srsResolveCorrect('15043', q);                                  // 未到期再答对 → 不升级
    const gatedOk = Store.data.reviewSched['15043'][fp].box === 1;
    const e = Store.data.reviewSched['15043'][fp]; e.due = Date.now() - 1000; Store.save();
    Store.srsResolveCorrect('15043', q);                                  // 到期答对 → box2
    const upOk = Store.data.reviewSched['15043'][fp].box === 2 && Store.data.reviewSched['15043'][fp].okTimes === 2;
    Store.addWrong('15043', q);                                           // 答错 → 迁入错题本，排期让位
    const migratedOk = !Store.data.reviewSched['15043'][fp]
      && !!Store.data.wrongBook['15043'][fp]
      && Store.data.wrongBook['15043'][fp].wrongTimes === 1;
    // 消毒：垃圾条目丢弃，合法条目字段强转保留；ans 数组强转为字母串；与错题本同指纹的排期条目让位
    Store.data.reviewSched['15043'] = {
      bad: { stem: '坏题', opts: ['A. 唯一'], ans: 'X', box: 9, due: 'x' },
      good: { stem: '好题（)', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'C', box: 7, due: 123, okTimes: 0, graduated: true, graduatedAt: '2026-09-01T00:00:00Z' },
      arrAns: { stem: '数组答案题（）', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: ['A'], box: 1, due: 0, okTimes: 1 }
    };
    const dupFp = Store._qFp('与错题本同指纹题（）');   // 互斥按指纹键判：条目必须以真实指纹为键
    Store.data.reviewSched['15043'][dupFp] = { stem: '与错题本同指纹题（）', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', box: 1, due: 0, okTimes: 1 };
    Store.data.wrongBook['15043'][dupFp] = {
      stem: '与错题本同指纹题（）', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', wrongTimes: 1
    };
    Store._sanitizeImported();
    const sanOk = !Store.data.reviewSched['15043'].bad
      && Store.data.reviewSched['15043'].good
      && Store.data.reviewSched['15043'].good.box === 5
      && Store.data.reviewSched['15043'].good.okTimes === 1
      && Store.data.reviewSched['15043'].arrAns
      && Store.data.reviewSched['15043'].arrAns.ans === 'A'
      && !Store.data.reviewSched['15043'][dupFp];
    const all97 = seededOk && gatedOk && upOk && migratedOk && sanOk;
    const after97 = JSON.parse(JSON.stringify(Store.data.reviewSched['15043']));
    Store.data.wrongBook['15043'] = {}; Store.data.reviewSched['15043'] = {}; Store.save();
    if (!all97) return 'dbg:' + JSON.stringify({ seededOk, gatedOk, upOk, migratedOk, sanOk, after: after97 });
    return true;
  });
  if (w97raw !== true) console.log('W97 raw:', w97raw);
  checks.W97_reviewSched = w97raw === true;

  // W98：全科混合口径——due-all 队列 = 到期错题 + 到期复习题，计数与完成条件同源
  const w98raw = await page.evaluate(() => {
    Store.data.wrongBook['15043'] = {}; Store.data.reviewSched['15043'] = {}; Store.save();
    Store.data.wrongBook['15043'][Store._qFp('W98到期错题（）')] = {
      stem: 'W98到期错题（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '',
      wrongTimes: 1, box: 0, due: Date.now() - 1000
    };
    Store.data.reviewSched['15043'][Store._qFp('W98到期复习题（）')] = {
      stem: 'W98到期复习题（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B', hint: '',
      box: 2, due: Date.now() - 1000, okTimes: 2, firstOkAt: Date.now()
    };
    Store.save();
    const stems = Store.dueAllQuestions().map(x => x.stem);
    const mixed = stems.some(s => s.indexOf('W98到期错题') >= 0) && stems.some(s => s.indexOf('W98到期复习题') >= 0);
    // 计数与队列同源一致（dueAllCount = dueAllQuestions 长度，含 H 检查遗留的 15040 到期种子）
    const countOk = Store.dueAllCount() === Store.dueAllQuestions().length;
    // 错题重刷（all）队列同样混入到期复习题
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    const qStems = App.currentQuiz ? App.currentQuiz.questions.map(x => x.stem) : [];
    const sessionMixed = qStems.some(s => s.indexOf('W98到期复习题') >= 0);
    App.currentQuiz = null;
    Store.data.wrongBook['15043'] = {}; Store.data.reviewSched['15043'] = {}; Store.save();
    if (!(mixed && countOk && sessionMixed)) return 'dbg:' + JSON.stringify({ stems, qStems, mixed, countOk, sessionMixed });
    return true;
  });
  if (w98raw !== true) console.log('W98 raw:', w98raw);
  checks.W98_dueAllMixed = w98raw === true;

  // ---- T. 学情面板：热力等级 + 弱项排前 + 点击重练 ----
  checks.T_stats = await page.evaluate(() => {
    App.currentQuiz = null;
    Store.data.wrongBook['15043'] = {};
    const tree = KNOWLEDGE_TREE['15043'];
    const idA = tree[0].id, idB = tree[1].id;
    Store.data.nodeStats['15043'] = {
      knowledge: { [idA]: { c: 4, t: 10 }, [idB]: { c: 9, t: 10 } }
    };
    Store.save();
    App.currentCourse = '15043';
    App.currentView = 'stats';
    renderMain();
    const rows = [...document.querySelectorAll('.stats-row')];
    if (rows.length !== tree.length) return false;                       // 全节点都出现
    if (rows[0].dataset.node !== idA) return false;                      // 40% 危险项排最前
    if (!rows[0].classList.contains('lv-bad')) return false;
    if (!rows[1].classList.contains('lv-good')) return false;
    rows[0].click();                                                     // 点击弱项直接重练
    return App.currentQuiz && App.currentNode.id === idA;
  });

  // ---- U. 错题本 chip 到期数 ----
  checks.U_dueChip = await page.evaluate(() => {
    App.currentQuiz = null;
    Store.data.nodeStats['15043'] = {};
    const now = Date.now();
    Store.data.wrongBook['15044'] = {
      due1: { stem: '已到期题', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', wrongTimes: 1, box: 0, due: now - 1000 },
      due2: { stem: '未到期题', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', wrongTimes: 1, box: 2, due: now + 86400000 }
    };
    Store.save();
    App.currentCourse = '15044';
    App.currentView = 'map';
    App.currentTree = 'knowledge';
    renderMain();
    const top = document.querySelector('[data-feat="wrong"] .chip-top').textContent;
    const sub = document.querySelector('[data-feat="wrong"] .chip-sub').textContent;
    return top.includes('错题本') && sub.includes('2 题') && sub.includes('到期1');
  });

  // ---- V. 背卡模块 ----
  checks.V_cards = await page.evaluate(() => {
    Store.data.wrongBook['15043'] = {};
    const a43 = buildAutoCards('15043');
    // 生成质量：非空 + 无否定/下列题干 + 无组合选项 + 答案非空
    const clean = a43.every(c => c.f && c.b
      && !/不属于|不正确|错误的是|不包括|下列|以下/.test(c.f)
      && !/[①②③④⑤]/.test(c.b)
      && c.f.length <= 34 && c.b.length <= 24);
    const specialOk = SPECIAL_CARDS['15043'].cards.length >= 50
      && SPECIAL_CARDS['15044'].cards.length >= 20
      && SPECIAL_CARDS['15040'].cards.length >= 15;
    // UI 流程：选牌组 → 翻面 → 记得 → 队列前进；忘了 → 回到队尾
    App.currentCourse = '15043';
    App.currentView = 'cards';
    App.cardSession = null;
    renderMain();
    const deckRows = document.querySelectorAll('.deck-row');
    // v3.84.0：牌组数改为**现算**（与 buildCardDecks 同源）——硬编码 4 会在新增牌组
    //   （v3.84.0 的 4 个「讲义卡 · <课程>」）时提前返回诊断串 ⇒ 汇总链判红。
    const needDecks = (typeof buildCardDecks !== 'undefined') ? buildCardDecks('15043').length : 4;
    if (deckRows.length !== needDecks) return { clean, specialOk, flow: 'deck-count' };   // 含主观骨架牌组
    deckRows[1].click();                      // 选专题卡
    const before = App.cardSession.queue.length;
    const forgottenCard = App.cardSession.queue[0];
    document.querySelector('#card-box').click();          // 翻面
    if (!App.cardSession.flipped) return { clean, specialOk, flow: 'flip' };
    const hasAns = !!document.querySelector('.card-answer');
    document.querySelector('#card-forgot').click();       // 忘了 → 回队尾
    const requeued = App.cardSession.queue.length === before
      && App.cardSession.forgot === 1
      && App.cardSession.queue[before - 1] === forgottenCard
      && App.cardSession.queue[0] !== forgottenCard;
    document.querySelector('#card-box').click();
    document.querySelector('#card-ok').click();           // 记得 → 前进
    const advanced = App.cardSession.queue.length === before - 1 && App.cardSession.ok === 1;
    App.cardSession = null;
    return { clean, specialOk, flow: requeued && advanced && hasAns, autoCount: a43.length };
  });

  // ---- W173（阶段 1-B1）：buildAutoCards 拆分后产物逐字不变 ----
  // 背景：阶段 1-B1 把 buildAutoCards（169 代码行）拆成 6 个具名纯谓词。
  // 风险不是「函数太长」，而是**谓词顺序/阈值被无意改动** ⇒ 留在卡片里的题变了。
  // 原 V_cards 只查「产物质量属性」（无否定题干、无圈号、长度合规）——
  // 那是**性质断言**：谓词重排后仍可能全 PASS ⇒ 挡不住「哪些题被留下」的漂移。
  // 本断言改为**锁定值断言**：条数 + 首/中/尾三条内容全部钉死。
  // 拆分的正确性判据是「结果逐字不变」，不是「结果仍然合法」。
  const w161 = await page.evaluate(() => {
    const a = buildAutoCards('15043');
    if (!a.length) return { err: '产物为空' };
    const pick = i => a[Math.min(i, a.length - 1)];
    return {
      count: a.length,
      first: pick(0),
      mid: pick(Math.floor(a.length / 2)),
      last: pick(a.length - 1),
      // 全量内容的指纹：任一条目的题干或背面变了 ⇒ 指纹变
      fingerprint: a.map(c => c.f + '|' + c.b).join('\n')
    };
  });
  // 期望值 = 拆分前（v3.72.0）实测值。改判据时必须先重新采集基线并说明理由。
  const W173_EXPECTED = {
    // 实测值取自**拆分前**的 v3.72.0 基线（tools/ab-snapshot.js 同口径采集），非估算
    count: 422,
    first: { f: '标志中国近代史开端的事件是？', b: '鸦片战争' },
    // ⚠️ v3.94.0 的一次**已回退**实验曾让本断言变红（主库去重改「分层判据」⇒ 15043 题序微调、
    //   两张卡互换位置）。该实验因与 **qid 唯一键前提**冲突而整体回退（见 CHANGELOG v3.94.0）⇒
    //   本基线随之自动恢复 ⇒ **判据未放宽**，保持 v3.72.0 原值。
    mid: { f: '中国共产党的初心和使命是', b: '为中国人民谋幸福，为中华民族谋复兴' },
    last: { f: '党的二十届三中全会《决定》提出，发展新质生产力的核心是', b: '科技创新' }
  };
  checks.W173_autoCardsStable = w161.count === W173_EXPECTED.count
    && w161.first.f === W173_EXPECTED.first.f
    && w161.first.b === W173_EXPECTED.first.b
    && w161.mid.f === W173_EXPECTED.mid.f
    && w161.mid.b === W173_EXPECTED.mid.b
    && w161.last.f === W173_EXPECTED.last.f
    && w161.last.b === W173_EXPECTED.last.b;
  console.log('W173 raw:', JSON.stringify({ count: w161.count, first: w161.first, last: w161.last }));

};
