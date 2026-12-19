/**
 * 新功能回归测试：错题本 / 考前冲刺 / 高频考点速记
 * 三段用例均基于真实题库（bank-ext 已合并）：
 *  A. 高频考点视图打开且有卡片
 *  B. 普通答题答错 → 入错题本；答对 → 移出错题本；错题重刷模式可进入
 *  C. 冲刺模式：确认弹窗 → 25 题 → 手动交卷 → 成绩弹层 + 错题计入错题本
 * 用法: node tests/feature-test.js   （在项目根目录运行）
 */
const { launchApp } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
if (DATA_ROOT === 'sample') {
  console.log('feature-test: SKIP（minimal sample 样例快照不含本套件依赖的真实题库规模：25 题冲刺 / 00504 章节链等；私有仓 资料/ 下全量运行）');
  process.exit(0);
}

(async () => {
  // autoDialog: 冲刺模式 confirm / 交卷 confirm 全部接受
  const { browser, page, errors } = await launchApp({ settleMs: 800, autoDialog: true });

  const checks = {};

  // ---- A. 高频考点 ----
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentView = 'keypoints';
    renderMain();
  });
  checks.keypointCards = await page.evaluate(() => ({
    rendered: document.querySelectorAll('.keypoint-card').length,
    expected: (KEY_POINTS['15043'] || { groups: [] }).groups.length   // 现算期望值，防硬编码随扩题漂移（W12 教训）
  }));
  checks.keypointSwitch = await page.evaluate(() => {
    App.currentCourse = '15044'; renderMain();
    const n = document.querySelectorAll('.keypoint-card').length;
    App.currentCourse = '15040'; renderMain();
    return n === 3 && document.querySelectorAll('.keypoint-card').length === 8;
  });

  // ---- B. 错题本 ----
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentView = 'map';
    Store.data.wrongBook['15043'] = {};
    Store.save();
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(300);

  // 第一题：取正确答案，故意选错
  const wrongStep = await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[0];
    if (!question.ans) return { skipped: true };
    const wrongLetter = ['A','B','C','D'].find(l => l !== question.ans);
    q.selected = wrongLetter;
    document.querySelector(`.quiz-option[data-ans="${wrongLetter}"]`).click();
    document.querySelector('#quiz-submit').click();
    return { skipped: false, stem: question.stem, ans: question.ans, picked: wrongLetter };
  });
  await page.waitForTimeout(1400);
  checks.wrongRecorded = await page.evaluate((s) =>
    s.skipped ? 'skip' : !!Object.keys(Store.data.wrongBook['15043']).length, wrongStep);
  checks.chipShowsCount = await page.evaluate(() => {
    App.currentQuiz = null;
    renderMap();
    const chip = document.querySelector('.feature-chip[data-feat="wrong"]');
    return chip && /\d/.test(chip.textContent);
  });

  // 错题重刷模式可启动
  checks.wrongModeStart = await page.evaluate(() => {
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    return App.currentQuiz && App.currentQuiz.mode === 'normal'
      && App.currentQuiz.questions.length === Store.getWrongList('15043').length;
  });

  // 错题重刷中答对 → SRS 升级不清空（box=1，明天之后再见）
  const clearStep = await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[0];
    // v3.35.0 到期门控：未到期答对不升级——先把错题 due 回拨模拟隔天到期再答
    Object.values(Store.data.wrongBook['15043']).forEach(e => { e.due = Date.now() - 1000; });
    Store.save();
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
    return question.stem;
  });
  await page.waitForTimeout(1600);   // 等末题结算（1200ms 延迟 + 渲染）
  checks.srsUpgrade = await page.evaluate((stem) => {
    const e = Store.data.wrongBook['15043'][Store._qFp(stem)];
    return !!e && e.box === 1 && e.due > Date.now();
  }, clearStep);
  // FSRS 下按记忆曲线答对至毕业 → 毕业标记保留：出日常排期，但条目仍在（总扫荡用）。
  // v3.55.0 方法学升级：FSRS 稳定性只在真实间隔下增长（elapsed=0 时 R=1、增长因子为 0，
  // 旧"只回拨 due 连答"在 FSRS 下永不毕业——这是物理意义不是 bug）。每次答对前把 lastReview
  // 回拨一个当前稳定性周期（elapsed≈interval ⇒ R≈0.9），稳定性沿官方曲线爬升至 ≥21 毕业。
  // 上限 25 轮（lapse 卡 S≈0.4 起爬，实测 ~13 轮；上限只防意外死循环）。
  checks.srsGraduate = await page.evaluate((stem) => {
    const q = { stem };
    const fp = Store._qFp(stem);
    const DAY = 86400000;
    // T-14 起 examNear 毕业回流会把 wrongCount 顶回 1，断言必红（日期脆弱，W20/W13 同族）——
    // 注入远考期恢复全年确定性（W13/W70 模式），跑完即还原
    const bak = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
      let rounds = 0, graduated = false;
      for (let i = 0; i < 25; i++) {
        const e = Store.data.wrongBook['15043'][fp];
        if (e.graduated) { graduated = true; break; }
        e.due = Date.now() - 1000;                                        // 先到期（v3.35.0 门控）
        e.lastReview = Date.now() - Math.max(1, e.stability || 1) * DAY;  // 回拨一个稳定性周期（FSRS 语义）
        Store.save();
        Store.srsCorrect('15043', q);
        rounds++;
      }
      const e = Store.data.wrongBook['15043'][Store._qFp(stem)];
      return !!e && e.graduated === true && Store.wrongCount('15043') === 0 && rounds <= 24 && e.stability >= 21;
    } finally { window.EXAM_DAY = bak; }
  }, clearStep);
  // 关闭结算弹层，避免干扰后续断言
  await page.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
  });

  // ---- C. 考前冲刺 ----
  await page.evaluate(() => {
    App.currentQuiz = null;
    Store.data.wrongBook['15044'] = {};
    Store.save();
    App.currentCourse = '15044';
    App.currentView = 'map';
    renderMain();
    document.querySelector('.feature-chip[data-feat="exam"]').click();
  });
  await page.waitForTimeout(200);
  checks.examStarted = await page.evaluate(() =>
    App.currentQuiz && App.currentQuiz.mode === 'exam' && App.currentQuiz.questions.length === 25);
  checks.examTimerShown = await page.evaluate(() => !!document.querySelector('#exam-timer'));

  // 连答 25 题（每题选 A）
  for (let i = 0; i < 25; i++) {
    await page.evaluate((i) => {
      const q = App.currentQuiz;
      if (!q) return;
      q.selected = 'A';
      document.querySelector('.quiz-option[data-ans="A"]').click();
      document.querySelector('#quiz-submit').click();
    }, i);
    await page.waitForTimeout(120);   // 冲刺模式无反馈延迟，短等待即可
  }
  await page.waitForTimeout(300);
  const examResult = await page.evaluate(() => ({
    modal: !!document.querySelector('.modal-overlay'),
    modalTitle: (document.querySelector('.modal-title') || {}).textContent || '',
    firstStat: (document.querySelector('.modal-stat-value') || {}).textContent || '',
    reviewItems: document.querySelectorAll('.exam-review-item').length,
    wrongCount: Object.keys(Store.data.wrongBook['15044']).length,
    quizClosed: !App.currentQuiz
  }));
  checks.examFinished = examResult.modal && examResult.quizClosed && examResult.modalTitle.includes('冲刺');
  checks.examWrongInBook = examResult.wrongCount > 0 && examResult.reviewItems === Math.min(10, examResult.wrongCount);  // 回顾展示前10道
  checks.examScoreShown = /^\d+\/\d+$/.test(examResult.firstStat.trim());   // 卷面得分 N/50

  // ---- D. 节点题量显示：零值子池不输出（v3.117.0）----
  // 背景：地图节点副标题按「单选/多选/匹配/填空/主观」逐池报题量，但**零值子池也照报**
  //   ⇒ 24 个节点显示成「0 题单选 · 85 题匹配」「0 题单选 · 7 题主观」（101 综合复习 /
  //   201 新题型 Part B / 808 名词解释与简答 / 00504 全部主观题节点…）——用户会读成
  //   "这个模块有 0 道单选"，实际含义是"这个模块**只有**匹配题 / 只有主观题"。
  // 判据打**真实渲染产物**（地图 DOM 的 node-meta 文本）+ **现算题量期望**（不硬编码题库总量），
  //   且**逐字相等**——只允许去掉零值子池，其余子池与数量必须一字不差（防"整串删空"式假修复）。
  checks.nodeMeta = await page.evaluate(() => {
    const rows = [];
    for (const cid of Object.keys(COURSES)) {
      App.currentCourse = cid;
      App.currentView = 'map';
      App.currentTree = 'knowledge';
      renderMain();
      for (const el of document.querySelectorAll('.tree-node')) {
        const meta = el.querySelector('.node-meta');
        rows.push({
          cid,
          node: el.dataset.node,
          meta: meta ? meta.textContent.trim() : '',
          locked: el.classList.contains('locked')
        });
      }
    }
    return rows;
  });
  checks.nodeMetaExpect = await page.evaluate(() => {
    const rows = [];
    for (const cid of Object.keys(COURSES)) {
      for (const n of (KNOWLEDGE_TREE[cid] || [])) {
        const single = ((BANK[cid] && BANK[cid].knowledge && BANK[cid].knowledge[n.id]) || []).length;
        const multi = ((typeof BANK_MULTI !== 'undefined' && BANK_MULTI[cid] && BANK_MULTI[cid].knowledge && BANK_MULTI[cid].knowledge[n.id]) || []).length;
        const match = ((typeof BANK_MATCH !== 'undefined' && BANK_MATCH[cid] && BANK_MATCH[cid].knowledge && BANK_MATCH[cid].knowledge[n.id]) || []).length;
        const cloze = ((typeof BANK_CLOZE !== 'undefined' && BANK_CLOZE[cid] && BANK_CLOZE[cid].knowledge && BANK_CLOZE[cid].knowledge[n.id]) || []).length;
        const essay = ((ESSAY_BANK[cid] || []).filter(e => e.nodeId === n.id).length);
        const parts = [];
        if (single) parts.push(single + ' 题单选');
        if (multi) parts.push(multi + ' 题多选');
        if (match) parts.push(match + ' 题匹配');
        if (cloze) parts.push(cloze + ' 题填空');
        if (essay) parts.push(essay + ' 题主观');
        rows.push({ cid, id: n.id, expect: parts.join(' · ') });
      }
    }
    return rows;
  });

  // ---- E. 解锁链：并列型节点不被章节链挡（v3.118.0）----
  // 攻击面思维（AGENTS：设法找出错，而不是证明没错）：
  //   ① 别只修 multi 一个节点（cloze 同类，98 道填空同样被挡）；
  //   ② 别把整棵树都解锁（章节链必须照旧：single-c2 仍须 single-c1 完成）；
  //   ③ 别动既有解锁链口径（若有人把 nodeHasSingleQuestions 扩宽到四池，201 的翻译/写作会被反锁）；
  //   ④ 标记了但没题的节点不能豁免（点进去只会得到「该节点暂无题目」）。
  checks.unlockChain = await page.evaluate(() => {
    const probe = (cid, ids) => {
      const out = {};
      for (const id of ids) out[id] = isNodeUnlocked(cid, 'knowledge', id);
      return out;
    };
    return {
      art: probe('00504', ['a504-single-c1', 'a504-single-c2', 'a504-single-c7', 'a504-multi', 'a504-cloze']),
      en: probe('201', ['reading-b', 'translation', 'writing', 'cloze', 'reading-a']),
      // 并列型节点必须真有题（豁免不是空壳）
      multiQ: getNodeQuestions('00504', 'knowledge', 'a504-multi').length,
      clozeQ: getNodeQuestions('00504', 'knowledge', 'a504-cloze').length
    };
  });
  const unlockOk = !!checks.unlockChain
    && checks.unlockChain.art['a504-multi'] === true      // 多选题：题型入口，不受章节链约束
    && checks.unlockChain.art['a504-cloze'] === true     // 填空选词：同上
    && checks.unlockChain.art['a504-single-c1'] === true  // 首节点照旧默认解锁
    && checks.unlockChain.art['a504-single-c2'] === false // 章节链照旧：single-c2 仍须 single-c1 完成
    && checks.unlockChain.art['a504-single-c7'] === false // 同上（第 7 章未完成 ⇒ 仍锁）
    && checks.unlockChain.en.translation === true        // 201 只有主观题的节点仍可点（口径未被反锁）
    && checks.unlockChain.en.writing === true
    && checks.unlockChain.multiQ > 0 && checks.unlockChain.clozeQ > 0;

  // ---- F. 章节链前置挂载 + 两套「有题」口径（v3.119.0）----
  // ① 章节型节点挂**同章**前置（简答·第N章 ← 单选·第N章），不再一律落到「单选·第7章」；
  // ② 跨章题型入口（多选/填空/论述，tags 含「跨章」）无条件解锁；
  // ③ 章节链本体照旧（单选 · 第2章仍锁）、兜底节点 review 仍须学完全书；
  // ④ 其它科目零回归（15043 的第二个节点现算 id，不硬编码）；
  // ⑤ 两套口径在真实数据上的差异可查（201 reading-b：单选池 0 / 四池 85 ⇒ 不是同义别名）。
  checks.predecessorWiring = await page.evaluate(() => {
    const at = (cid, id) => isNodeUnlocked(cid, 'knowledge', id);
    // 从零开始：清掉 00504 的节点进度（D/E 段若有残留会污染前置判定）
    Store.data.progress['00504'] = {};
    Store.save();
    const before = {
      multi: at('00504', 'a504-multi'),
      cloze: at('00504', 'a504-cloze'),
      essay: at('00504', 'a504-essay'),
      short1: at('00504', 'a504-short-c1'),
      short2: at('00504', 'a504-short-c2'),
      single2: at('00504', 'a504-single-c2'),
      review: at('00504', 'review')
    };
    // 只完成「单选 · 第1章」⇒ 简答·第1章解锁（挂对章），简答·第2/7 章仍锁
    Store.setNodeProgress('00504', 'knowledge', 'a504-single-c1', { completed: true, stars: 2, bestAccuracy: 80 });
    const afterOne = {
      short1: at('00504', 'a504-short-c1'),
      short2: at('00504', 'a504-short-c2'),
      short7: at('00504', 'a504-short-c7'),
      single2: at('00504', 'a504-single-c2')
    };
    // 其它科目零回归：15043 第二个节点（现算 id）
    const t43 = KNOWLEDGE_TREE['15043'] || [];
    const second = t43[1];
    const other = { id: second ? second.id : null, unlocked: second ? at('15043', second.id) : null };
    // 两套口径的真实差异：201 reading-b = 85 道匹配题，但单选池为 0
    const pools = {
      readingBSingle: (BANK['201'] && BANK['201'].knowledge && BANK['201'].knowledge['reading-b']) ? BANK['201'].knowledge['reading-b'].length : 0,
      readingBAll: getNodeQuestions('201', 'knowledge', 'reading-b').length,
      // 201 的「翻译 Part C」只有主观题 ⇒ 客观四池与单选池同为 0 ⇒ 用产品口径函数现算
      translationSingle: getNodeQuestions('201', 'knowledge', 'translation').length,
    };
    Store.data.progress['00504'] = {};   // 清干净，不给后续断言留脏状态
    Store.save();
    return { before: before, afterOne: afterOne, other: other, pools: pools };
  });
  const wiringOk = !!checks.predecessorWiring
    // ② 跨章题型入口无条件解锁
    && checks.predecessorWiring.before.multi === true
    && checks.predecessorWiring.before.cloze === true
    && checks.predecessorWiring.before.essay === true
    // ① 未完成单选时，章节型节点锁定
    && checks.predecessorWiring.before.short1 === false
    && checks.predecessorWiring.before.short2 === false
    // ③ 章节链本体照旧 + 兜底节点仍须学完全书
    && checks.predecessorWiring.before.single2 === false
    && checks.predecessorWiring.before.review === false
    // ① 完成 single-c1 ⇒ 只解锁简答·第1章（挂对章）
    && checks.predecessorWiring.afterOne.short1 === true
    && checks.predecessorWiring.afterOne.short2 === false
    && checks.predecessorWiring.afterOne.short7 === false
    // 完成 single-c1 ⇒ single-c2 **按序解锁**（章节链本体照旧的正向证据）
    && checks.predecessorWiring.afterOne.single2 === true
    // ④ 其它科目零回归
    && checks.predecessorWiring.other.unlocked === false
    // ⑤ 两套口径差异真实存在（不是同义函数的别名）
    && checks.predecessorWiring.pools.readingBSingle === 0
    && checks.predecessorWiring.pools.readingBAll > 0
    && checks.predecessorWiring.pools.translationSingle === 0;

  // ---- G. 只有主观题的节点：不再误提示「暂无题目」，改为引导到 ✍️ 入口（v3.120.0）----
  // 背景：00504 简答/论述、808 名词解释、201 翻译/写作这类节点**只有主观题、没有客观题**
  //   ⇒ 点节点必然落到 startQuiz 的「暂无题目」分支，而节点上有 ✍️ 主观题入口、题是有的 ⇒ 提示与事实不符。
  // 判据打**真实交互结果**：点了之后是否启动了客观题会话、toast 文案、✍️ 按钮是否获得焦点；
  //   并用**客观题节点**做对照（防「把客观题节点也拦掉」这类误伤）。
  checks.essayOnlyGuidance = await page.evaluate(() => {
    const out = {};
    // 准备：00504 完成「单选 · 第1章」⇒ 简答 · 第1章（只有主观题）解锁
    Store.data.progress['00504'] = {};
    Store.setNodeProgress('00504', 'knowledge', 'a504-single-c1', { completed: true, stars: 2, bestAccuracy: 80 });
    App.currentCourse = '00504'; App.currentView = 'map'; App.currentTree = 'knowledge';
    App.currentQuiz = null;
    renderMain();
    const oldToast = document.querySelector('.toast');
    if (oldToast) oldToast.remove();
    const node = document.querySelector('[data-node="a504-short-c1"]');
    out.hasNode = !!node;
    out.lockedBefore = node ? node.classList.contains('locked') : null;
    out.hasEssayBtn = !!(node && node.querySelector('.essay-btn[data-essay]'));
    if (node) node.click();
    out.toast = ((document.querySelector('.toast') || {}).textContent || '').trim();
    out.quizStarted = !!App.currentQuiz;
    out.focusIsEssayBtn = !!(node && node.querySelector('.essay-btn[data-essay]') === document.activeElement);
    // 引导 toast 必须带 key（才能被后续入口定点清除，不与新视图并存）
    out.guideToastHasKey = !!document.querySelector('.toast[data-toast-key="essay-only-guide"]');
    // 对照：客观题节点照旧启动会话（防误伤）
    App.currentQuiz = null;
    const objNode = document.querySelector('[data-node="a504-single-c1"]');
    if (objNode) objNode.click();
    out.objectiveQuizStarted = !!App.currentQuiz;
    out.objectiveToast = ((document.querySelector('.toast') || {}).textContent || '').trim();
    // 点进别的入口后，旧引导 toast 必须已清除（不与答题视图并存）
    out.guideToastGoneAfterObjective = !document.querySelector('.toast[data-toast-key="essay-only-guide"]');
    // 清理：不留脏状态给后续断言
    Store.data.progress['00504'] = {};
    Store.save();
    App.currentQuiz = null;
    App.viewBeforeSession = null;
    App.viewBeforeTree = null;
    const t = document.querySelector('.toast');
    if (t) t.remove();
    return out;
  });
  // 其它入口（今日计划/统计页等）直接走 startQuiz ⇒ 兜底文案也必须准确
  checks.startQuizEssayOnlyToast = await page.evaluate(() => {
    Store.data.progress['00504'] = {};
    App.currentCourse = '00504';
    App.currentNode = { course: '00504', type: 'knowledge', id: 'a504-short-c1' };
    App.currentQuiz = null;
    const old = document.querySelector('.toast');
    if (old) old.remove();
    startQuiz();
    const t = ((document.querySelector('.toast') || {}).textContent || '').trim();
    App.currentQuiz = null;
    App.viewBeforeSession = null;
    App.viewBeforeTree = null;
    const t2 = document.querySelector('.toast');
    if (t2) t2.remove();
    return { toast: t };
  });
  const guidanceOk = !!checks.essayOnlyGuidance
    && checks.essayOnlyGuidance.hasNode === true
    && checks.essayOnlyGuidance.lockedBefore === false
    && checks.essayOnlyGuidance.hasEssayBtn === true
    // 只有主观题 ⇒ **不**启动客观题会话
    && checks.essayOnlyGuidance.quizStarted === false
    // toast 必须是准确引导（含「主观题」），且**不含**「暂无题目」
    && /主观题/.test(checks.essayOnlyGuidance.toast)
    && !/暂无题目/.test(checks.essayOnlyGuidance.toast)
    // ✍️ 按钮获得焦点（用户看得到、点得到；键盘用户同样可达）
    && checks.essayOnlyGuidance.focusIsEssayBtn === true
    // 引导 toast 带 key，且进入别的入口后被清除（不与新视图并存）
    && checks.essayOnlyGuidance.guideToastHasKey === true
    && checks.essayOnlyGuidance.guideToastGoneAfterObjective === true
    // 客观题节点照旧进会话（防误伤）
    && checks.essayOnlyGuidance.objectiveQuizStarted === true
    // 其它入口的兜底文案同样准确
    && /主观题/.test(checks.startQuizEssayOnlyToast.toast)
    && !/暂无题目/.test(checks.startQuizEssayOnlyToast.toast);

  await browser.close();

  // D 段判定：未锁定节点的题量显示必须**逐字**等于「现算的非零子池拼接」
  const metaMap = new Map(checks.nodeMeta.map(r => [r.cid + '|' + r.node, r]));
  const metaOk = checks.nodeMetaExpect.length > 0 && checks.nodeMetaExpect.every(e => {
    const r = metaMap.get(e.cid + '|' + e.id);
    if (!r) return false;
    if (r.locked) return r.meta.includes('未解锁') && !/0 题/.test(r.meta);
    return e.expect === '' ? r.meta.startsWith('⏳ 待接入') : r.meta === e.expect;
  });

  const ok = errors.length === 0
    && checks.keypointCards.rendered === checks.keypointCards.expected
    && checks.keypointCards.expected > 0
    && checks.keypointSwitch
    && checks.wrongRecorded === true
    && checks.chipShowsCount
    && checks.wrongModeStart
    && checks.srsUpgrade
    && checks.srsGraduate
    && checks.examStarted
    && checks.examTimerShown
    && checks.examFinished
    && checks.examWrongInBook
    && checks.examScoreShown
    // D 段：地图节点题量显示 = 现算的非零子池拼接（零值子池不输出）
    && metaOk
    // E 段：并列型节点无条件解锁，且章节链与 201 口径零回归
    && unlockOk
    // F 段：章节型节点挂同章前置 + 跨章入口解锁 + 两套口径可辨
    && wiringOk
    // G 段：只有主观题的节点给准确引导（不再误提示「暂无题目」）
    && guidanceOk;

  console.log('检查项:', JSON.stringify(checks, null, 1));
  console.log('冲刺结算:', JSON.stringify(examResult));
  console.log('\n运行时错误: ' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
  console.log('新功能测试: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
})();
