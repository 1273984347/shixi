/**
 * 对抗断言 · 域④：实测难度与数据完整性（W76–W80 qStats 接线/徽标/消毒/清错题保统计、
 * W13–W20 填空/字体/高频视图/报告/模考落盘/考期/peek、W21–W35 收割卡/年份树对齐/
 * 全库可判分/存疑/风险板/速度/今日计划、W82–W85 全科清到期会话、W151 考后计划休整态）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持。
 * ⚠️ W35 依赖本域前序检查种下的到期错题现算（W87 教训的"现算"防线），块序不可调换。
 */
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // ---- W76–W80（v3.25.0 实测难度：qStats 记录层 / 徽标阈值 / 渲染换源 / 消毒 / 与错题本隔离）----
  // W76：submitAnswer 真实接线——普通模式答对 1 题，qStats 必须记账（t=1, c=1）
  checks.W76_qStatsWiring = await page.evaluate(() => {
    try {
      Store.data.qStats = {}; Store.data.wrongBook['15043'] = {}; Store.save();
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
      startQuiz();
      const q = App.currentQuiz.questions[0];
      q.selected = q.ans;
      document.querySelector(`.quiz-option[data-ans="${q.ans}"]`).click();
      document.querySelector('#quiz-submit').click();
      const s = Store.qStatsOf('15043', q);
      if (!s || s.t !== 1 || s.c !== 1) return 'wrong:' + JSON.stringify(s);
      return true;
    } catch (e) { return 'throw:' + e.message; }
    finally {
      App.currentQuiz = null; App.currentNode = null; goHome();
      Store.clearResumeSession();   // 答过 1 题会落断点续答档（goHome 有意保留），不清会污染后续同节点 startQuiz
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    }
  });
  // W77：徽标阈值边界（19/20/50/51%）+ 无答案题不入统计 + 样本不足回退作者预估 + 双无为空串
  checks.W77_diffBadge = await page.evaluate(() => {
    try {
      Store.data.qStats = { '15043': {} };
      const q = { stem: '难度阈值测试题（测试）', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '' };
      const fp = Store._qFp(q.stem);
      const set = (t, c) => { Store.data.qStats['15043'][fp] = { t, c, lastAt: 0 }; };
      // ⚠️ v4.2.0：难度星级改 **SVG 星形**（emoji 禁令）⇒ 徽标不再返回 "⭐ 错误率 19%" 这种纯文本，
      //   而是「星形 HTML + 错误率文本」。⇒ 断言改为**分别核对星数与文本**，判据强度不变
      //   （仍逐档验证 19/20/50/51% 的阈值边界）。
      const starCount = (html) => (html.match(/<span class="star(?: empty)?"><svg/g) || []).length;
      const solidCount = (html) => (html.match(/<span class="star"><svg/g) || []).length;
      const cases = [[100, 81, 1, '错误率 19%'], [5, 4, 2, '错误率 20%'], [2, 1, 2, '错误率 50%'], [100, 49, 3, '错误率 51%']];
      for (const [t, c, wantStars, wantText] of cases) {
        set(t, c);
        const got = Store.diffBadge('15043', q);
        if (solidCount(got) !== wantStars) return t + '%:stars=' + solidCount(got) + ' want=' + wantStars;
        if (starCount(got) !== 3) return t + '%:total=' + starCount(got);
        if (got.indexOf(wantText) < 0) return t + '%:text=' + got;
      }
      // 无答案题：recordAnswer 必须拒收
      const noAns = { stem: '无答案拒收测试题', opts: ['A. 甲'], ans: '', hint: '' };
      Store.recordAnswer('15043', noAns, true);
      if (Store.qStatsOf('15043', noAns) !== null) return 'noans-recorded';
      // 样本 1 次 → 回退作者预估；无样本无星 → 空串
      // ⚠️ v4.2.0：diff 数据层已数字化 ⇒ 这里用**数字等级** 3；
      //   同时补一条**旧星串**形态的用例（读路径兼容写路径变更：旧用户备份里 diff 仍是 "⭐⭐⭐"）。
      const q2 = { stem: '带星回退测试题（测试）', opts: ['A. 甲'], ans: 'B', diff: 3, hint: '' };
      Store.recordAnswer('15043', q2, true);
      const fb = Store.diffBadge('15043', q2);
      if (fb.indexOf('预估') < 0) return 'fallback:' + fb;
      if (solidCount(fb) !== 3) return 'fallback-stars:' + solidCount(fb);
      // 旧数据形态（星串）仍须能渲染
      const q2b = { stem: '带星回退测试题旧格式（测试）', opts: ['A. 甲'], ans: 'B', diff: '⭐⭐⭐', hint: '' };
      Store.recordAnswer('15043', q2b, true);
      const fbOld = Store.diffBadge('15043', q2b);
      if (solidCount(fbOld) !== 3) return 'fallback-old-stars:' + solidCount(fbOld);
      const q3 = { stem: '双无测试题（测试）', opts: ['A. 甲'], ans: 'B', hint: '' };
      if (Store.diffBadge('15043', q3) !== '') return 'empty:' + JSON.stringify(Store.diffBadge('15043', q3));
      return true;
    } catch (e) { return 'throw:' + e.message; }
  });
  // W78：答题视图渲染换源——有样本显示实测星级+百分比，样本不足回退"预估"前缀
  checks.W78_badgeRender = await page.evaluate(() => {
    try {
      Store.clearResumeSession();   // 防前序用例断点档让 startQuiz 续答到非 0 号题
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
      startQuiz();
      const q = App.currentQuiz.questions[0];
      Store.data.qStats = { '15043': {} };
      Store.data.qStats['15043'][Store._qFp(q.stem)] = { t: 4, c: 1, lastAt: 0 };   // 错误率 75%
      renderQuiz();
      const el = document.querySelector('.quiz-difficulty');
      // ⚠️ v4.2.0：星级改 SVG 星形 ⇒ 文本里不再有 "⭐⭐⭐" 字面量 ⇒ 断言改为核对
      //   ①「错误率 75%」文本在 ② 星形元素确实渲染出来（3 颗，其中 3 颗实心）
      if (!el || el.textContent.indexOf('错误率 75%') < 0) return 'render:' + (el ? el.textContent : 'null');
      const starEls = el.querySelectorAll('span.star');
      if (starEls.length !== 3) return 'stars:' + starEls.length;
      if (el.querySelectorAll('span.star > svg').length !== 3) return 'star-svg-missing';
      Store.data.qStats['15043'][Store._qFp(q.stem)] = { t: 1, c: 0, lastAt: 0 };   // 样本不足
      renderQuiz();
      const el2 = document.querySelector('.quiz-difficulty');
      const el2txt = el2.textContent;
      // 样本不足 ⇒ 回退「预估 + 作者标注星级」（diff 可能是数字等级或旧星串，两者都须渲染出星形）
      const wantStars = q.diff ? (typeof q.diff === 'number' ? q.diff : (String(q.diff).match(/\u2b50/g) || []).length) : 0;
      if (wantStars > 0) {
        if (el2txt.indexOf('预估') < 0) return 'fallback:' + JSON.stringify(el2txt);
        // ⚠️ 回退渲染的是**预估档位**（最多 5 星）⇒ 核对「实心星数 = 作者标注等级」，
        //   总星数随档位（3 或 5），不能拿 wantStars 当总星数比。
        const solid2 = el2.querySelectorAll('span.star:not(.empty) > svg').length;
        if (solid2 !== wantStars) return 'fallback-stars:' + solid2 + ' want=' + wantStars;
        if (el2.querySelectorAll('span.star > svg').length < wantStars) return 'fallback-total';
      } else if (el2txt.trim() !== '') {
        return 'fallback:' + JSON.stringify(el2txt);
      }
      return true;
    } catch (e) { return 'throw:' + e.message; }
    finally {
      App.currentQuiz = null; App.currentNode = null; goHome();
      Store.clearResumeSession();
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    }
  });
  // W79：导入消毒——脏 qStats（字符串数/c>t/非对象/非法课程键/数组）必须被清洗
  checks.W79_qStatsSanitize = await page.evaluate(() => {
    try {
      Store.data.qStats = {
        '15043': {
          [Store._qFp('好题（测试）')]: { t: '5', c: '2', lastAt: 'x' },
          [Store._qFp('坏题（测试）')]: { t: 2, c: 5, lastAt: 0 },
          [Store._qFp('烂题（测试）')]: 'garbage'
        },
        'BAD CID!': { x: { t: 1, c: 1, lastAt: 0 } },
        arr: ['not-object']
      };
      Store._sanitizeImported();
      const qs = Store.data.qStats;
      const keep = Store._qFp('好题（测试）');
      if (!qs['15043'] || !qs['15043'][keep]) return 'kept-lost';
      const k = qs['15043'][keep];
      if (k.t !== 5 || k.c !== 2 || k.lastAt !== 0) return 'coerce:' + JSON.stringify(k);
      if (qs['15043'][Store._qFp('坏题（测试）')]) return 'c-gt-t-kept';
      if (qs['15043'][Store._qFp('烂题（测试）')]) return 'garbage-kept';
      if (qs['BAD CID!'] || qs.arr) return 'badcid-kept';
      return true;
    } catch (e) { return 'throw:' + e.message; }
  });
  // W80：清空错题本不丢难度数据——qStats 与 wrongBook 生命周期隔离
  checks.W80_clearBookKeepsStats = await page.evaluate(() => {
    try {
      Store.data.qStats = {};
      const q = { stem: '清空隔离测试题（测试）', opts: ['A. 甲'], ans: 'A', hint: '' };
      Store.recordAnswer('15043', q, false);
      Store.addWrong('15043', q);
      Store.clearWrongBook('15043');
      if (Store.getWrongList('15043').length !== 0) return 'book-not-cleared';
      const s = Store.qStatsOf('15043', q);
      if (!s || s.t !== 1 || s.c !== 0) return 'stats-lost:' + JSON.stringify(s);
      return true;
    } catch (e) { return 'throw:' + e.message; }
  });

  // ---- W13. 填空默写：生成边界、填词判分、主观骨架 SRS 联动 ----
  // v3.39.5 日期脆弱修复：#cz-check 只在挖空态渲染，真实日期进入 T-30 后 buildCloze.peek
  // 默认真 → 「先背后写」分支没有 #cz-check，本检查 9-24 起必崩（9-22 全绿 = 当时 far 档）。
  // 注入 far 考期恢复确定性；peek 行为本身由 W20 在 near 档专测。
  checks.W13_cloze = await page.evaluate(() => {
    const _ed13 = new Date(Date.now() + 40 * 86400000);
    const bakD = window.EXAM_DAY;   // v3.59.0：还原统一 bakD 模式（此前无条件 delete，执行序一变会剥掉别人的注入）
    window.EXAM_DAY = [_ed13.getFullYear(), _ed13.getMonth() + 1, _ed13.getDate()];
    try {
    App.currentCourse = '15043';
    if (buildCloze({ stem: 'x', answer: '一句没有关键词的话。', keywords: ['不存在的词'] }) !== null) return false;
    let essay = null, cz0 = null;
    for (const x of ESSAY_BANK['15043'] || []) {
      const c = buildCloze(x);
      if (c && c.holes.length >= 3) { essay = x; cz0 = c; break; }
    }
    if (!essay) return false;
    App.currentView = 'cards';
    App.cardSession = null;
    App.cloze = null;
    renderMain();
    document.querySelector('.deck-row[data-deck="essay"]').click();
    App.cardSession.queue = [{ f: essay.stem, b: essay.answer }];   // 直指目标卡
    App.cardSession.total = 1;
    App.cardSession.flipped = false;
    renderCards();
    document.querySelector('#card-box').click();
    const clozeBtn = document.querySelector('#card-cloze');
    if (!clozeBtn) return false;
    clozeBtn.click();
    if (!App.cloze || App.cloze.cz.holes.length !== cz0.holes.length) return false;
    const cz = App.cloze && App.cloze.cz;
    if (!cz || cz.holes.length < 2) return false;
    App.cloze.cz.holes.forEach(h => { h.fill = h.kw; });
    renderCloze();
    document.querySelector('#cz-check').click();
    const first = Store.cardState('15043/essay', essay.stem);
    const checked = App.cloze.cz.checked && App.cloze.cz.right === App.cloze.cz.holes.length;
    if (!(checked && !!document.querySelector('.cz-result') && first && first.box === 1)) return false;
    App.cloze.cz = buildCloze(essay);
    App.cloze.cz.holes.forEach((h, i) => { h.fill = i === 0 ? h.kw : '错词' + i; });
    renderCloze();
    document.querySelector('#cz-check').click();
    const second = Store.cardState('15043/essay', essay.stem);
    return !!(second && second.box === 0);
    } finally { if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD; }
  });
  // ---- W14. 填空健壮性（包含词不吞并）+ SRS 考试收口 + 不可用入口置灰 ----
  checks.W14_clozeSRS = await page.evaluate(() => {
    // 收口断言（15天间隔不收口）仅在距考>15天成立；T-1 下 15 天 due 被夹到考前 → 必红（W20 同族）——远考期注入；
    // 且早退路径必须清理会话，否则残留 currentEval 挡住后续视图渲染（W15 曾被连坐）
    const bakD = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
    // 1) 包含关系关键词：两个洞都必须渲染（旧实现短词吞长词 → 死锁）
    const essay = { stem: 'W14 包含词验证（）', answer: '(1) 坚持中国特色社会主义道路。\n(2) 发扬社会主义民主。', keywords: ['中国特色社会主义', '社会主义', '民主'] };
    const cz = buildCloze(essay);
    if (!cz || cz.holes.length !== 3) return false;
    if (!cz.holes.every(h => cz.points[h.pi].indexOf(h.kw) >= 0)) return false;
    // 2) 全量扫描：每道可用题的洞都必须可定位（杜绝死锁）
    for (const cid of COURSE_ORDER) {
      for (const x of ESSAY_BANK[cid] || []) {
        const c = buildCloze(x);
        if (!c) continue;
        if (!c.holes.every(h => c.points[h.pi].indexOf(h.kw) >= 0)) return false;
      }
    }
    // 3) SRS 收口（v3.55.0 FSRS 口径）：FSRS 长间隔在距考远时不收口、距考近时收进考试当天内。
    // 直接验证 _clampDueToExam 对一条 stability=15（≈15 天间隔）记录的两种考期形态；
    // 另做一次真实 FSRS 答对链（due+lastReview 同步回拨）确认到期日由稳定性推出且 >1 天。
    const q = { stem: 'W14 收口题（）', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' };
    const fpW14 = Store._qFp(q.stem);
    const dueItW14 = () => { const ee = Store.data.wrongBook['15043'][fpW14];
      ee.due = Date.now() - 1000;
      ee.lastReview = Date.now() - Math.max(1, ee.stability || 1) * 86400000;
      Store.save(); };
    Store.data.wrongBook['15043'] = {}; Store.save();
    Store.addWrong('15043', q);
    const gap15 = (() => {   // stability=15 的 FSRS 状态（远考期注入在 try 头部）→ 答对一次，due 由新稳定性推出
      const e = Store.data.wrongBook['15043'][fpW14];
      e.stability = 5; e.difficulty = 5; e.lastReview = Date.now() - 86400000; Store.save();
      dueItW14();
      Store.srsCorrect('15043', q);
      return (Store.data.wrongBook['15043'][fpW14].due - Date.now()) / 86400000;
    })();
    if (!(gap15 > 3 && gap15 <= 20)) return false;    // FSRS 长间隔：远考期不收口（stability=5 答对一次 → S'≈17.5 → 间隔 17 天，未毕业未钳制）
    window.EXAM_DAY = (() => { const d = new Date(); d.setDate(d.getDate() + 10); return [d.getFullYear(), d.getMonth() + 1, d.getDate()]; })();
    const gapClamped = (() => {   // 距考 10 天：同一条 15 天间隔的 due 必须被收口到考试当天内
      const due15 = Date.now() + 15 * 86400000;
      return (Store._clampDueToExam(due15) - Date.now()) / 86400000;
    })();
    delete window.EXAM_DAY;
    if (!(gapClamped > 9 && gapClamped < 12)) return false;   // 收口到考前，不再按 15 天落到考后
    // 4) 关键词命不中的题：自评页按钮置灰而非点了没反应
    const nullEssay = (ESSAY_BANK['15043'] || []).find(x => x.stem.indexOf('天朝田亩制度') >= 0);
    if (nullEssay) {
      App.currentEval = nullEssay; App.currentEvalList = null; App.currentEvalIdx = 0; App.cloze = null;
      renderMain();
      const btn = document.querySelector('#eval-cloze');
      if (!btn || !btn.disabled) return false;
    }
    App.currentEval = null;
    App.currentView = 'map';
    renderMain();
    return true;
    } finally {
      App.currentEval = null; App.currentQuiz = null; App.cloze = null;
      App.currentView = 'map';
      if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD;
      renderMain();
    }
  });
  // ---- W15. 字体大小设置：档位切换 + 持久化 + calc 全局生效 ----
  checks.W15_fontScale = await page.evaluate(() => {
    App.currentEval = null; App.currentQuiz = null; App.cloze = null;   // 防前序检查早退残留会话挡渲染（W14 曾连坐本检查）
    App.currentView = 'profile';
    renderMain();
    const big = document.querySelector('.fs-opt[data-fs="1.15"]');
    if (!big || big.disabled) {
      console.log('W15 raw:', JSON.stringify({ has: !!big, dis: !!(big && big.disabled), view: App.currentView, title: document.querySelector('.view-title')?.textContent, evalSess: !!App.currentEval, quizSess: !!App.currentQuiz, cloze: !!App.cloze, mainHead: (document.querySelector('#app-main')?.innerHTML || '').slice(0, 80) }));
      return false;
    }
    big.click();
    const v = document.documentElement.style.getPropertyValue('--fz');
    const saved = Store.data.user.fontScale;
    const bodySize = getComputedStyle(document.body).fontSize;   // 16 * 1.15 = 18.4
    document.querySelector('.fs-opt[data-fs="1"]').click();
    const vBack = document.documentElement.style.getPropertyValue('--fz');
    const ok = v === '1.15' && saved === 1.15 && Math.abs(parseFloat(bodySize) - 18.4) < 0.3 && vBack === '1';
    if (!ok) console.log('W15 raw:', JSON.stringify({ v, saved, bodySize, vBack }));
    return ok;
  });
  // ---- W16. 高频考点视图含简答/论述：分类数量 + 展开可见采分点 ----
  checks.W16_essayKP = await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentQuiz = null; App.cloze = null; App.currentEval = null;
    App.currentView = 'keypoints';
    renderMain();
    const cards = document.querySelectorAll('.essay-card');
    const need = (ESSAY_BANK['15043'] || []).length;
    if (!need || cards.length !== need) return false;
    const shorts = document.querySelectorAll('.essay-type.t-short').length;
    const longs = document.querySelectorAll('.essay-type.t-essay').length;
    if (shorts + longs !== need) return false;
    cards[0].open = true;
    const body = cards[0].querySelector('.essay-body');
    if (!body || !body.querySelectorAll('.keypoint-list li').length) return false;
    // 考点卡片数不受影响（essay 用独立类名）
    const kpCards = document.querySelectorAll('.keypoint-card').length;
    return kpCards === (KEY_POINTS['15043'] || { groups: [] }).groups.length;
  });

  // ---- W17. 学习报告引擎：周一起点/月界/全程窗口、聚合、环比、空档降级 ----
  checks.W17_report = await page.evaluate(() => {
    Store.data.dailyLog = {};
    Store.data.examLog = [];
    Store.save();
    const now = new Date(2026, 8, 2, 12).getTime();   // 2026-09-02 周三 → 本周一起点应为 08-31
    const D = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    Store.data.dailyLog[D(2026, 8, 31)] = { n: 20, c: 16, w: 2 };   // 本周一
    Store.data.dailyLog[D(2026, 9, 1)] = { n: 30, c: 27, w: 1 };    // 本周二
    Store.data.dailyLog[D(2026, 8, 30)] = { n: 50, c: 40, w: 0 };   // 上周日 → 只进环比
    const w1 = buildReport('week', now);
    if (!(w1.cur.n === 50 && w1.cur.c === 43 && w1.cur.w === 3 && w1.cur.active === 2)) return false;
    if (!(w1.prev && w1.prev.n === 50 && w1.title.indexOf('08-31') >= 0)) return false;
    if (w1.cur.quotaDays < 1) return false;                          // 配额达标天数按当日口径现算
    const m1 = buildReport('month', now);
    if (!(m1.cur.n === 30 && m1.prev && m1.prev.n === 70)) return false;   // 9 月报不含 8 月；环比含 8/30+8/31
    const y1 = buildReport('year', now);
    if (!(y1.cur.n === 100 && !y1.prev && y1.exams.length === 0)) return false;
    // 空档优雅降级
    Store.data.dailyLog = {};
    Store.save();
    const w2 = buildReport('week', now);
    return w2.cur.n === 0 && w2.cur.acc === null && typeof w2.advice === 'string' && w2.advice.length > 0;
  });

  // ---- W18. 模考成绩落盘（整卷/冲刺区分）+ 成绩单渲染 + 预计卷面分 ----
  checks.W18_examLog = await page.evaluate(() => {
    App.currentCourse = '15044';
    Store.data.examLog = [];
    Store.data.nodeStats['15044'] = { knowledge: { k1: { c: 3, t: 4 } } };   // 单选 75%（v3.58.0：改真实三层形状，假两层曾匹配 predictScore 只剥两层的 bug）
    Object.keys(Store.data.cardSRS).forEach(k => { if (k.indexOf('15044/essay|') === 0) delete Store.data.cardSRS[k]; });
    Store.save();
    const qs = [
      { stem: 'W18-1', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '' },
      { stem: 'W18-2', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'B', hint: '' },
      { stem: 'W18-3', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'C', hint: '' },
      { stem: 'W18-4', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'D', hint: '' }
    ];
    App.yearExamMode = true;
    App.currentNode = { course: '15044', type: 'year', id: '2026-4' };
    App.currentQuiz = { questions: qs, answers: ['A', 'B', 'C', 'D'], correct: 3, combo: 1, unscored: 0 };
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    finishExam();
    if (!(Store.data.examLog.length === 1 && Store.data.examLog[0].type === '整卷'
      && Store.data.examLog[0].score === 6 && Store.data.examLog[0].scored === 8)) return false;
    App.yearExamMode = false;
    App.currentNode = { course: '15044', type: 'exam', id: 'sprint' };
    App.currentQuiz = { questions: qs, answers: ['A', 'B', 'C', 'D'], correct: 4, combo: 1, unscored: 0 };
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    finishExam();
    if (!(Store.data.examLog.length === 2 && Store.data.examLog[1].type === '冲刺' && Store.data.examLog[1].score === 8)) return false;
    // 学情面板：成绩单 + 预计分卡（38 = 75%×50，无骨架数据主观记 0/—）
    App.currentView = 'stats';
    renderMain();
    const logEl = document.querySelector('.exam-log');
    const predEl = document.querySelector('.predict-card');
    return !!logEl && logEl.textContent.indexOf('2 次') >= 0 && logEl.textContent.indexOf('8/8') >= 0
      && !!predEl && predEl.textContent.indexOf('38') >= 0;
  });

  // ---- W19. 考期设置优先级 + due0 任务（错题模式结算达成）+ 备份时间戳 + 报告区渲染 ----
  checks.W19_sprintOps = await page.evaluate(() => {
    const now = new Date(2026, 8, 2, 12).getTime();   // 2026-09-02
    // 优先级：window.EXAM_DAY（测试）> user.examDay（个人页设置）> 默认常量
    Store.data.user.examDay = [2026, 10, 15];          // 距 43 天
    if (examDaysLeft(now) !== 43) return false;
    window.EXAM_DAY = [2026, 10, 1];
    if (examDaysLeft(now) !== 29) return false;
    delete window.EXAM_DAY;
    if (examDaysLeft(now) !== 43) return false;
    Store.data.user.examDay = null;
    // due0：错题重刷/总扫荡结算 → 任务达成
    Store.data.user.dailyTasks.due0 = { done: false, count: 0 };
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    const q = { stem: 'W19 到期任务验证题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' };
    Store.addWrong('15043', q);
    App.currentQuiz = { questions: [q], answers: ['A'], correct: 1, combo: 1, unscored: 0 };
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    showResult();
    if (!Store.data.user.dailyTasks.due0.done) return false;
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    // 备份时间戳
    const before = Store.data.user.lastBackupAt;
    Store.markBackup();
    if (!(Store.data.user.lastBackupAt && Store.data.user.lastBackupAt !== before)) return false;
    // 个人页：报告卡 + 复制按钮 + 考期输入框齐备
    App.currentView = 'profile';
    renderMain();
    return !!document.querySelector('.rep-card') && !!document.querySelector('#report-copy') && !!document.querySelector('#exam-day-input');
  });

  // ---- W20. 难度阶梯：T-30 内 cloze 默认「先背后写」（peek），点开始才进挖空 ----
  checks.W20_clozePeek = await page.evaluate(() => {
    // 日期脆弱性（W1/W20 两案）：本检查走真实时钟（buildCloze→studyStage 不注入 now），
    // 硬编码考期会过期——[2026,9,20] 于 2026-09-20 起恒假、对抗套静默翻红。
    // 考期必须相对当天动态算：now+10 天按零点取整恒落 near 档（≤14），peek 默认开。
    const _ed = new Date(Date.now() + 10 * 86400000);
    window.EXAM_DAY = [_ed.getFullYear(), _ed.getMonth() + 1, _ed.getDate()];
    try {
      const essay = (ESSAY_BANK['15043'] || []).find(x => { const c = buildCloze(x); return c && c.holes.length >= 2; });
      if (!essay) return false;
      const cz = buildCloze(essay);
      if (!cz.peek) return false;   // 近考期默认先背标答
      App.currentCourse = '15043';
      App.cloze = { essay, cz };
      App.cloze.cz.peek = true;
      renderMain();
      if (!document.querySelector('#cz-start')) return false;
      const firstKw = (essay.keywords || [])[0];
      if (!firstKw || document.querySelector('.cz-points').textContent.indexOf(firstKw) < 0) return false;
      if (document.querySelector('.cz-hole')) return false;   // 挖空态尚未进入
      document.querySelector('#cz-start').click();
      return !!document.querySelector('.cz-hole') && !document.querySelector('#cz-start');
    } finally {
      delete window.EXAM_DAY;
      App.cloze = null;
    }
  });

  // ---- W21. 收割卡全量可解：主观缺口收割的卡必须全部能挖空（防"补了但入口置灰"白补）----
  checks.W21_harvest = await page.evaluate(() => {
    let n = 0;
    for (const cid of COURSE_ORDER) {
      for (const x of ESSAY_BANK[cid] || []) {
        if ((x.src || '').indexOf('高频缺口收割') < 0) continue;
        n++;
        const c = buildCloze(x);
        if (!c || c.holes.length < 2) return false;
      }
    }
    return n >= 21;   // v3.9.1 收割 21 张；后续批次只增不减
  });

  // ---- W22. essay id 全局唯一：内容哈希 id 不许跨文件/跨课程互撞（v3.9.3，旧 auto-md-N 互撞旧账）----
  checks.W22_essayIds = await page.evaluate(() => {
    const ids = [];
    for (const cid of COURSE_ORDER) for (const x of ESSAY_BANK[cid] || []) {
      if (!x.id || typeof x.id !== 'string') return false;
      ids.push(x.id);
    }
    return ids.length >= 3 && new Set(ids).size === ids.length;
  });
  // ---- W23. 年份树与年份归档键对齐：有卷无入口 / 有入口无卷都是静默回归（v3.10.1 曾漏 6 卷 150 题）----
  checks.W23_yearTreeAligned = await page.evaluate(() => {
    for (const cid of COURSE_ORDER) {
      const bank = window.YEAR_BANK_EXT?.[cid] || {};
      const tree = YEAR_TREE[cid] || [];
      const bankKeys = Object.keys(bank);
      const treeKeys = tree.map(n => n.id);
      for (const k of bankKeys) if (!treeKeys.includes(k)) return false;   // 有真题无入口
      for (const k of treeKeys) if (!(bank[k] || []).length) return false; // 树节点空卷
      if (treeKeys.length !== new Set(treeKeys).size) return false;        // 树内重复节点
    }
    return true;
  });

  // ---- W24. 单选全库可判分：无答案/答案越界/选项数异常 = 0（v3.10.1 年份卷回填后的底线性守卫）----
  checks.W24_bankAnswerable = await page.evaluate(() => {
    for (const cid of COURSE_ORDER) {
      const qs = Object.values(BANK[cid]?.knowledge || {}).flat();
      // v3.85.0：**资料型科目**（808 艺术史综合）**没有单选题** ⇒ 跳过（跳过而非 return false：
      //   它的「单选池为空」由 tests/lecture-test.js 单独断言，此处不该把"无单选"判成缺陷）。
      if (!qs.length) continue;
      for (const q of qs) {
        // ⚠️ v3.96.0：答案字母表与选项数**同步放宽到 A–H / 4~8** ——
        //   v3.94.0 把导入卷放开到「5~8 选项 + A~H 答案」时**这条守卫没同步**（它此前靠
        //   「808 没有单选」跳过 808）⇒ v3.96.0 给 808 接入 60 道单选后当场判红。
        //   ⇒ 判据改为：答案是 A~H 的**单字母**、选项数落在 4~8、且**答案字母确实在选项里**。
        //   （末一条是 v3.96.0 新增：旧口径只查字母表与选项数，查不出「答案指向不存在的选项」。）
        if (!/^[A-H]$/.test(q.ans || '')) return false;
        if (!Array.isArray(q.opts) || q.opts.length < 4 || q.opts.length > 8) return false;
        if (!q.opts.some(o => String(o).charAt(0) === q.ans)) return false;
      }
    }
    return true;
  });

  // ---- W25. 年份归档可判分：主库有答案不代表年份卷副本有（双副本旧账），0 无答案 + 缺解析 0 ----
  checks.W25_yearAnswerable = await page.evaluate(() => {
    for (const cid of COURSE_ORDER) {
      for (const qs of Object.values(window.YEAR_BANK_EXT?.[cid] || {})) {
        for (const q of qs) {
          if (!/^[A-D]$/.test(q.ans || '')) return false;
          // ⚠️ v3.97.0：00504 的客观题源文件**只给答案字母**（逐题解析只覆盖少数题）⇒ 其年份卷题多数无 hint；
          //   808 无年份卷 ⇒ 本条对 00504 只校验答案字母（缺解析是**源文件事实**，不是管线缺陷）。
          if (cid !== '00504' && (!q.hint || String(q.hint).trim().length < 5)) return false;
        }
      }
    }
    return true;
  });

  // ---- W26. 跨卷同题干答案文本唯一：同课程+同题干+同选项集合，答案指向不同文本 = 必有一错 ----
  // （只比文本不比字母：各卷选项排列不同，字母天然可不同）
  checks.W26_noTextConflict = await page.evaluate(() => {
    const norm = s => String(s).replace(/["“”'‘’`]/g, '').replace(/[^一-龥A-Za-z0-9]/g, '').toLowerCase();
    const core = t => String(t || '').replace(/^[A-D][.、．]\s*/, '');
    const sig = q => q.opts.map(core).map(norm).sort().join('|');
    for (const cid of COURSE_ORDER) {
      const groups = {};
      const add = q => {
        if (!/^[A-D]$/.test(q.ans || '')) return;
        const k = norm(q.stem) + '::' + sig(q);
        (groups[k] = groups[k] || []).push(q);
      };
      for (const qs of Object.values(BANK[cid]?.knowledge || {})) qs.forEach(add);
      for (const qs of Object.values(window.YEAR_BANK_EXT?.[cid] || {})) qs.forEach(add);
      for (const copies of Object.values(groups)) {
        const texts = new Set(copies.map(q => norm(core(q.opts['ABCD'.indexOf(q.ans)]))));
        if (texts.size > 1) return false;
      }
    }
    return true;
  });

  // ---- W27. 主观题 keywords 全非空：空 keywords = 填空默写不可用且自评无采分点（v3.10.1 补过 6 道）----
  // v3.85.0：**参考范文型**主观题（考研写作）不需要挖空采分点（默写的是全文）⇒ 标记 noKeywords 后跳过。
  checks.W27_essayKeywords = await page.evaluate(() => {
    for (const cid of COURSE_ORDER) {
      for (const e of ESSAY_BANK[cid] || []) {
        if (e && e.noKeywords === true) continue;
        if (!Array.isArray(e.keywords) || e.keywords.length === 0) return false;
      }
    }
    return true;
  });

  // ---- W28. 整卷模考全流程：组卷(25单选+7主观) → 单选末题进自评 → 自评计分 → 全真成绩入 examLog ----
  checks.W28_fullMock = await page.evaluate(() => {
    try {
      App.currentCourse = '15040';
      App.currentNode = { course: '15040', type: 'full', id: 'all' };
      startQuiz();
      const q = App.currentQuiz;
      if (!q || q.mode !== 'full' || q.phase !== 'mc') return 'no-quiz';
      if (!q.essayPack || q.essayPack.length !== 7) return 'no-pack';
      if (q.essayPack.filter(x => x.essay.type === 'essay').length !== 2) return 'no-2long';
      for (let i = 0; i < q.questions.length; i++) {   // 单选全答对
        q.selected = q.questions[i].ans;
        submitAnswer();
      }
      if (q.phase !== 'essay') return 'no-essay-phase';
      for (let i = 0; i < q.essayPack.length; i++) {   // 自评：简答5/论述8
        const item = q.essayPack[q.essayIndex];
        item.revealed = true;
        item.selfScore = item.essay.type === 'essay' ? 8 : 5;
        if (q.essayIndex < q.essayPack.length - 1) q.essayIndex++;
        else finishFullExam();
      }
      const last = (Store.data.examLog || []).slice(-1)[0];
      if (!last || last.type !== '全真') return 'no-log';
      const essayOk = last.mcScore === 50 && last.essayScore === 5 * 5 + 2 * 8 && last.scored === 100;
      return essayOk && last.score === 50 + 41 ? true : 'bad-score:' + last.score;
    } finally {
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
      App.currentQuiz = null;
      App.currentNode = null;
      Store.data.examLog = (Store.data.examLog || []).filter(e => e.type !== '全真');   // 清理合成成绩
      Store.save();
    }
  });

  // ---- W29. 存疑标记数据层：toggle 增删 / 指纹键 / 原文 50 字 / 导出携带（v3.12.0）----
  checks.W29_flagData = await page.evaluate(() => {
    try {
      const q = Object.values(BANK['15043'].knowledge).flat().find(x => x.ans);
      if (!q) return 'no-q';
      const key = '15043|' + Store._qFp(q.stem);
      if (Store.toggleFlag('15043', q.stem) !== true) return 'no-add';
      if (!Store.data.qflags[key]) return 'no-key';
      if (Store.data.qflags[key].raw !== q.stem.slice(0, 50)) return 'bad-raw';
      if (Store.flagCount() !== 1 || Store.flagList()[0].cid !== '15043') return 'no-list';
      if (JSON.stringify(Store.data).indexOf('"qflags"') === -1) return 'not-exported';
      if (Store.toggleFlag('15043', q.stem) !== false || Store.data.qflags[key]) return 'no-remove';
      return true;
    } finally {
      Store.clearFlags();
      Store.save();
    }
  });

  // ---- W30. 存疑标记 UI：答错反馈按钮 toggle + 个人页计数/清单原文（v3.12.0）----
  checks.W30_flagUi = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: Object.keys(BANK['15043'].knowledge)[0] };
      startQuiz();
      const q = App.currentQuiz;
      if (!q) return 'no-quiz';
      const question = q.questions[q.index];
      if (!question.ans) return 'no-ans';
      q.selected = question.ans === 'A' ? 'B' : 'A';
      submitAnswer();
      const btn = document.querySelector('.quiz-flag-btn');
      if (!btn) return 'no-btn';
      btn.click();
      if (btn.textContent.indexOf('已存疑') === -1) return 'no-toggle';
      if (!Store.isFlagged('15043', question.stem)) return 'not-in-store';
      renderProfile();
      const body = document.querySelector('#app-main').textContent;
      if (body.indexOf('存疑题（1）') === -1) return 'no-count';
      if (Store.flagList()[0].raw !== question.stem.slice(0, 50)) return 'bad-list-raw';
      return true;
    } finally {
      Store.clearFlags();
      Store.save();
      Store.clearResumeSession();
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
      App.currentQuiz = null;
      App.currentNode = null;
    }
  });

  // ---- W31. 三科过线风险：predict 分档 / 排序 / T-14 融合分支（v3.12.0，日期只传 now 注入成套）----
  checks.W31_riskBoard = await page.evaluate(() => {
    const snap = {
      nodeStats: JSON.parse(JSON.stringify(Store.data.nodeStats)),
      cardSRS: JSON.parse(JSON.stringify(Store.data.cardSRS)),
      examLog: JSON.parse(JSON.stringify(Store.data.examLog || []))
    };
    try {
      // 种子：15043 单选 50% → 25 high；15044 单选 80% + 骨架全毕业 → 90 low；
      // 15040 单选 90% + 骨架约半毕业 → 45+essay(25/26) = 70/71 mid
      const n43 = KNOWLEDGE_TREE['15043'].map(n => n.id).find(id => (BANK['15043'].knowledge[id] || []).length);
      Store.data.nodeStats = {
        '15043': { knowledge: { [n43]: { c: 3, t: 6 } } },
        '15044': { knowledge: { n1: { c: 8, t: 10 } } },
        '15040': { knowledge: { n1: { c: 9, t: 10 } } }
      };
      Store.data.cardSRS = {};
      (ESSAY_BANK['15044'] || []).forEach((e, i) => { Store.data.cardSRS['15044/essay|s' + i] = { graduated: true }; });
      (ESSAY_BANK['15040'] || []).forEach((e, i) => { if (i % 2 === 0) Store.data.cardSRS['15040/essay|s' + i] = { graduated: true }; });
      // ⚠️ v3.81.0：注入日期改为**基于 EXAM_DAY 动态计算**（此前硬编码 2026-09-05/10-15，
      //   考期一换（2026-10 → 2027-04）就失去「远/近考日」语义 ⇒ 断言翻红）。
      //   远考日 = 考前 150 天（>14 ⇒ near=false ⇒ 纯预测）；近考日 = 考前 7 天（≤14 ⇒ 融合）。
      const ED = window.EXAM_DAY || [2027, 4, 10];
      const FAR = new Date(ED[0], ED[1] - 1, ED[2] - 150);
      const NEAR = new Date(ED[0], ED[1] - 1, ED[2] - 7);
      const board = riskBoard(FAR);   // 远考日 → 纯预测口径（不依赖真实时钟的 near 判定）
      const by = cid => board.find(r => r.cid === cid);
      if (by('15043').risk !== 'high' || by('15043').effective !== 25) return '15043:' + by('15043').risk + '/' + by('15043').effective;
      if (by('15044').risk !== 'low' || by('15044').effective !== 90) return '15044:' + by('15044').risk + '/' + by('15044').effective;
      if (by('15040').risk !== 'mid') return '15040:' + by('15040').risk + '/' + by('15040').effective;
      // v3.85.0：风险板现在还含**资料型科目**（808 有 156 道主观题 ⇒ 骨架卡进度参与风险分 ⇒
      //   它可能排在最前）⇒ 断言只比较**有单选的科目**之间的排序（808 的排序由 lecture-test 覆盖）。
      // ⚠️ v3.96.0：这个「有单选」过滤**在 808 接入 60 道单选后失效了**——808 进了比较范围，
      //   而它在 W31 种子下 essay 得分率 0 ⇒ effective=0 ⇒ 排在 15043（25）之前 ⇒ 断言翻红。
      //   ⇒ 改为**显式指定本断言关心的三门**（15043/15044/15040 —— 它本就是三科断言）：
      //     ① 语义更准（不依赖「有没有单选」这种会随题库变化的间接条件）；
      //     ② 808 的风险分口径由 tests/lecture-single-test.js 单独覆盖 ⇒ 职责不重叠。
      const THREE = ['15043', '15044', '15040'];
      const threeBoard = board.filter(r => THREE.indexOf(r.cid) >= 0);
      if (!threeBoard.length || threeBoard[0].cid !== '15043') return 'sort:' + (threeBoard[0] ? threeBoard[0].cid : 'empty');
      const wk = by('15043').weakNodes;
      if (!wk.length || wk[0].id !== n43 || wk[0].acc !== 50) return 'weak:' + JSON.stringify(wk);
      // T-14 融合：15043 注入全真 55 分 → 近考日（10-15）对半 = 40；远考日（9-5）纯预测 = 25
      Store.data.examLog = Store.data.examLog || [];
      Store.data.examLog.push({ at: Date.now(), date: Store._today(), course: '15043', type: '全真', score: 55, scored: 100, correct: 0, total: 0, accuracy: 0, mcScore: 0, essayScore: 55 });
      const near = riskBoard(NEAR).find(r => r.cid === '15043');   // 近考日（考前 7 天 ⇒ T-14 融合生效）
      if (near.effective !== 40 || near.risk !== 'high') return 'fuse-near:' + near.effective;
      const far = riskBoard(FAR).find(r => r.cid === '15043');
      if (far.effective !== 25) return 'fuse-far:' + far.effective;   // 远考日 mock 字段仍存在（展示用），effective 必须用纯预测
      // 分支②：predict 无数据（单选无记录 + 主观库为空 → 两半区全 null）+ 近考有 mock → 直接用 mock 分
      Store.data.nodeStats['15040'] = {};
      Object.keys(Store.data.cardSRS).forEach(k => { if (k.indexOf('15040/essay|') === 0) delete Store.data.cardSRS[k]; });
      const snapEssay = ESSAY_BANK['15040'];
      ESSAY_BANK['15040'] = [];
      Store.data.examLog.push({ at: Date.now(), date: Store._today(), course: '15040', type: '全真', score: 55, scored: 100, correct: 0, total: 0, accuracy: 0, mcScore: 0, essayScore: 55 });
      const only = riskBoard(NEAR).find(r => r.cid === '15040');
      ESSAY_BANK['15040'] = snapEssay;
      if (only.effective !== 55 || only.predict !== null) return 'mock-only:' + only.effective + '/' + only.predict;
      return true;
    } finally {
      Store.data.nodeStats = snap.nodeStats;
      Store.data.cardSRS = snap.cardSRS;
      Store.data.examLog = snap.examLog;
      Store.save();
    }
  });

  // ---- W32. 风险卡 UI：三行渲染 / 课程名 / 弱项按钮直达（v3.12.0）----
  checks.W32_riskUi = await page.evaluate(() => {
    try {
      const n43 = KNOWLEDGE_TREE['15043'].map(n => n.id).find(id => (BANK['15043'].knowledge[id] || []).length);
      Store.data.nodeStats['15043'] = { knowledge: { [n43]: { c: 3, t: 6 } } };   // v3.58.0：真实三层形状
      Store.save();
      renderProfile();
      const rows = document.querySelectorAll('.rk-board .rk-row');
      // v3.85.0：风险板含**资料型科目**（808 有主观题 ⇒ 骨架卡进度也参与风险分）⇒ 行数不再固定为 3
      //   ⇒ 只要求**有单选的科目**都出现（行数下限），不写死总数。
      // ⚠️ 口径 = **激活考期的科目**（v3.82 起考期决定可见科目 ⇒ 风险板只列本考期科目）
      const activeCids = (Store.activeTrackCourses ? Store.activeTrackCourses() : COURSE_ORDER);
      const singleCids = activeCids.filter(c => {
        const kn = (BANK[c] && BANK[c].knowledge) ? BANK[c].knowledge : {};
        return Object.values(kn).flat().length > 0;
      });
      if (rows.length < singleCids.length) return 'rows:' + rows.length + '/' + singleCids.length;
      const html = document.querySelector('.rk-board').textContent;
      // v3.82.0：风险卡只渲染**激活考期**的科目（老档激活考期 = 自考三门 ⇒ 仍是 3 行）
      //   ⇒ 断言遍历激活考期科目，而非全量 COURSE_ORDER（否则考研两门永远找不到 ⇒ 假红）。
      const rkCourses = (Store.activeTrackCourses && Store.activeTrackCourses()) || COURSE_ORDER;
      for (const cid of rkCourses) {
        if (html.indexOf(COURSES[cid].name) === -1) return 'no-name:' + COURSES[cid].name;
      }
      const weak = document.querySelector('.rk-weak');
      if (!weak) return 'no-weak';
      const cid = weak.dataset.rcid, node = weak.dataset.rnode;
      weak.click();
      if (App.currentCourse !== cid) return 'no-course';
      if (!App.currentNode || App.currentNode.id !== node || App.currentNode.type !== 'knowledge') return 'no-node';
      return true;
    } finally {
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
      App.currentQuiz = null;
      App.currentNode = null;
    }
  });

  // ---- W33. 做题速度数据层：logSpeed 累计 / Q_TIME_CAP 封顶 / 旧档无 t,q 字段不抛错（v3.13.0）----
  checks.W33_speedData = await page.evaluate(() => {
    try {
      const today = Store._today();
      delete Store.data.dailyLog[today];
      Store.logSpeed(45);
      Store.logSpeed(55);
      const e = Store.data.dailyLog[today];
      if (!e || e.t !== 100 || e.q !== 2) return 'acc:' + JSON.stringify(e);
      Store.logSpeed(9999);
      if (Store.data.dailyLog[today].t !== 400 || Store.data.dailyLog[today].q !== 3) return 'cap:' + JSON.stringify(Store.data.dailyLog[today]);
      delete Store.data.dailyLog[today].t;
      delete Store.data.dailyLog[today].q;
      buildReport('week');   // 旧档缺 t/q 字段聚合不抛错
      return true;
    } finally {
      delete Store.data.dailyLog[Store._today()];
      Store.save();
    }
  });

  // ---- W34. 做题速度报告：speed=round(t/q)、样本 <20 不出数、文本版带速度（v3.13.0）----
  checks.W34_speedReport = await page.evaluate(() => {
    const snap = JSON.parse(JSON.stringify(Store.data.dailyLog));
    try {
      const base = new Date(); base.setHours(12, 0, 0, 0);
      const key = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      for (let i = 0; i <= 6; i++) {
        const d = new Date(base.getTime() - i * 86400000);
        Store.data.dailyLog[key(d)] = { n: 90, c: 70, w: 0, t: 3600, q: 90 };   // 3600/90 = 40 秒/题
      }
      const r = buildReport('week', base);
      if (r.cur.speed !== 40) return 'speed:' + r.cur.speed;
      if (reportToText(r).indexOf('40 秒/题') === -1) return 'no-text';
      // 样本不足：仅 2 题 → speed 必须为 null
      Store.data.dailyLog = { [key(base)]: { n: 2, c: 1, w: 0, t: 100, q: 2 } };
      const r2 = buildReport('week', base);
      if (r2.cur.speed !== null) return 'low-sample:' + r2.cur.speed;
      return true;
    } finally {
      Store.data.dailyLog = snap;
      Store.save();
    }
  });

  // ---- W35. 今日计划：三步渲染 / 到期数文案 / 三步完成条件逐个生效（v3.13.0）----
  // v3.63.0 I1：考后态 S3 恒渲染休整项 done:true（W12 同族日期形态病）——三步完成逻辑属
  // 考前形态 ⇒ 推 EXAM_DAY 到未来再跑（finally 还原）；考后休整形态另由 W151 钉死。
  checks.W35_todayPlan = await page.evaluate(() => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    const hadOwn = Object.prototype.hasOwnProperty.call(window, 'EXAM_DAY');
    const edBase = window.EXAM_DAY;
    const t = new Date(Date.now() + 30 * 86400e3);
    window.EXAM_DAY = [t.getFullYear(), t.getMonth() + 1, t.getDate()];   // 人类月份，相对当天动态算
    try {
      App.currentCourse = '15043';
      delete Store.data.planLog[Store._today()];
      const n43 = KNOWLEDGE_TREE['15043'].map(n => n.id).find(id => (BANK['15043'].knowledge[id] || []).length);
      Store.data.nodeStats['15043'] = { knowledge: { [n43]: { c: 2, t: 8 } } };   // v3.58.0：真实三层形状（弱项定位走 riskBoard→stats.knowledge）
      Store.data.user.dailyTasks.quiz10 = { done: false, count: 0 };
      const fp = Store._qFp('测试到期错题题干一二三四五六七八九十');
      Store.data.wrongBook['15043'][fp] = { stem: '测试到期错题题干一二三四五六七八九十', box: 0, due: Date.now() - 1000, wrongTimes: 1, createdAt: Date.now() };
      Store.save();
      const dueExpected = COURSE_ORDER.reduce((s, c) => s + Store.dueWrongCount(c), 0);   // 前序用例可能残留到期错题，现算总数
      if (dueExpected < 1) return 'seed-not-due';
      renderTodayPlan();
      if (document.querySelectorAll('.tp-step').length !== 3) return 'steps:' + document.querySelectorAll('.tp-step').length;
      const text = document.querySelector('.tp-plan').textContent;
      if (text.indexOf(dueExpected + ' 道') === -1) return 'no-due-text:' + text.slice(0, 80);
      if (text.indexOf('弱项「') === -1) return 'no-weak-node';
      if (document.querySelectorAll('.tp-done').length !== 0) return 'should-undone';
      modalOff();
      // S1 完成：全部错题 due 推到明天（无论此前积压多少）
      Object.values(Store.data.wrongBook).forEach(book => Object.values(book).forEach(e => { e.due = Date.now() + 86400000; }));
      Store.save();
      renderTodayPlan();
      if (document.querySelectorAll('.tp-done').length !== 1) return 's1';
      modalOff();
      Store.data.planLog[Store._today()].weakRight = 10;   // S2 完成
      renderTodayPlan();
      if (document.querySelectorAll('.tp-done').length !== 2) return 's2';
      modalOff();
      Store.data.user.dailyTasks.quiz10.count = dailyQuota().mc;   // S3 完成
      renderTodayPlan();
      if (document.querySelectorAll('.tp-done').length !== 3) return 's3';
      return true;
    } finally {
      modalOff();
      App.currentQuiz = null;
      App.currentNode = null;
      Store.data.wrongBook['15043'] = {};   // 清掉本用例种入的到期错题，防跨用例污染 due 口径
      delete Store.data.planLog[Store._today()];
      if (hadOwn) { window.EXAM_DAY = edBase; } else { delete window.EXAM_DAY; }
      Store.save();
    }
  });

  // ---- W151（v3.63.0 I1 配套）：考后态今日计划 S3 渲染休整项——恒 done、无「去冲刺」按钮 ----
  checks.W151_postExamPlanRest = await page.evaluate(() => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    const hadOwn = Object.prototype.hasOwnProperty.call(window, 'EXAM_DAY');
    const edBase = window.EXAM_DAY;
    try {
      window.EXAM_DAY = [2026, 10, 24];   // 已过去的考季 ⇒ 强制考后形态（该日期永为过去，硬编码安全）
      delete Store.data.planLog[Store._today()];
      Store.save();
      renderTodayPlan();
      const steps = [...document.querySelectorAll('.tp-step')];
      const s3 = steps[2] || { className: '', textContent: '' };
      const ok = steps.length === 3
        && s3.className.indexOf('tp-done') >= 0
        && s3.textContent.indexOf('考后休整') >= 0
        && document.querySelectorAll('.tp-go[data-act="exam"]').length === 0;
      return ok;
    } finally {
      if (hadOwn) { window.EXAM_DAY = edBase; } else { delete window.EXAM_DAY; }
      delete Store.data.planLog[Store._today()];
      Store.save();
      modalOff();
    }
  }) === true;

  // ==== W82–W85（v3.27.0：全科清到期会话——跨科收集 / 按题记账 / 计划S1闭环 / 冲刺计入配额）====
  // 前置：W35 finally 已清 wrongBook['15043'] 与 planLog；本块自种三科错题并自清，
  // 考期未注入 EXAM_DAY（真实距考 >14 天）→ examNear()=false，毕业题不回流，可作排除项。
  checks.W82_dueAllCollection = await page.evaluate(() => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    // "已毕业未回流不得进全科清到期"仅在距考>14天成立（examNear 回流全员）——远考期注入（W20 同族）
    const bakD = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
      App.currentCourse = '15043';
      Store.data.wrongBook['15043'] = {}; Store.data.wrongBook['15044'] = {}; Store.data.wrongBook['15040'] = {};
      const mk = (cid, stem, due) => {
        const fp = Store._qFp(stem);
        Store.data.wrongBook[cid][fp] = {
          stem, opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '',
          wrongTimes: 1, box: 0, createdAt: Date.now(), lastWrongAt: new Date().toISOString(),
          due: due != null ? due : Date.now() - 1000
        };
        return fp;
      };
      mk('15043', '史纲到期错题测试题干甲乙丙丁戊己庚辛壬');
      mk('15044', '马原到期错题测试题干甲乙丙丁戊己庚辛壬');
      const notDueFp = mk('15040', '习概未到期错题测试题干甲乙丙丁戊己庚辛壬', Date.now() + 86400000);
      if (!(Store.data.wrongBook['15040'][notDueFp].due > Date.now())) return 'seed-notdue';
      const gradFp = mk('15043', '史纲已毕业错题测试题干甲乙丙丁戊己庚辛壬');
      Store.data.wrongBook['15043'][gradFp].graduated = true;   // 已毕业且未回流：不得进全科清到期
      Store.save();
      const dueExpected = COURSE_ORDER.reduce((s, c) => s + Store.dueWrongCount(c), 0);
      if (dueExpected !== 2) return 'due-expected:' + dueExpected;
      // S1 文案与按钮：全科口径 + 明示动作
      renderTodayPlan();
      const tpText = document.querySelector('.tp-plan').textContent;
      if (tpText.indexOf('全科共 ' + dueExpected + ' 道') === -1) return 'no-allcourse-title:' + tpText.slice(0, 60);
      if (tpText.indexOf('全科清到期') === -1) return 'no-allcourse-btn';
      // 真实按钮路径启动：S1 的「全科清到期」→ type wrong / id due-all
      const goBtn = document.querySelector('.tp-go[data-act="wrong"]');
      if (!goBtn) return 'no-btn';
      goBtn.click();
      const q = App.currentQuiz;
      if (!q) return 'no-session';
      if (q.questions.length !== 2) return 'len:' + q.questions.length;
      const courses = q.questions.map(x => x._course).sort().join(',');
      if (courses !== '15043,15044') return 'courses:' + courses;
      if (q.questions.some(x => x.stem.indexOf('未到期') >= 0 || x.stem.indexOf('已毕业') >= 0)) return 'leaked-filter';
      if (!document.querySelector('.quiz-course-tag')) return 'no-course-tag';
      return true;
    } finally { modalOff(); if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD; }
  }) === true;

  // W83：全科会话按题记账——答对升级/难度统计落在题目归属科目，不串 App.currentCourse
  checks.W83_dueAllBookkeeping = await page.evaluate(() => {
    try {
      const q = App.currentQuiz;
      if (!q || q.mode !== 'normal' || !q.questions.length) return 'session-lost';
      const before = q.questions.map(x => ({ cid: x._course, fp: Store._qFp(x.stem) }));
      for (let i = 0; i < before.length; i++) {
        const qq = q.questions[q.index];
        q.selected = qq.ans;   // 全答对：SRS 升级 + 配额计数
        submitAnswer();
        if (q.index < q.questions.length - 1) document.querySelector('#quiz-next').click();
      }
      for (const { cid, fp } of before) {
        const e = Store.data.wrongBook[cid][fp];
        if (!e || e.box !== 1 || !(e.due > Date.now())) return 'srs-miss:' + cid;
        const st = Store.data.qStats[cid] && Store.data.qStats[cid][fp];
        if (!st || st.t !== 1 || st.c !== 1) return 'qstats-miss:' + cid;
      }
      const c0 = before[0].cid, c1 = before[1].cid;
      if (Store.data.qStats[c0] && Store.data.qStats[c0][before[1].fp]) return 'cross-contaminated';
      if (Store.data.wrongBook[c1][before[0].fp]) return 'cross-contaminated-book';
      return true;
    } catch (e) { return 'err:' + e.message; }
  }) === true;

  // W84：答完即闭环——全科 dueAll 归零 → 计划 S1 打勾；due0 任务文案条件优先
  checks.W84_dueAllClosedLoop = await page.evaluate(() => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    // W82 种下的"已毕业"种子题 due=过去——T-14 起 examNear 回流全员，"dueAll 应归零"必红（W20 同族）——远考期注入
    const bakD = window.EXAM_DAY;
    window.EXAM_DAY = [new Date().getFullYear() + 1, 10, 24];
    try {
      App.currentQuiz = null;   // 末题 350ms 结算定时器可能未触发，显式清会话（showResult 空守卫兜底为 no-op）
      const dueAll = COURSE_ORDER.reduce((s, c) => s + Store.dueWrongCount(c), 0);
      if (dueAll !== 0) return 'due-not-zero:' + dueAll;
      delete Store.data.planLog[Store._today()];
      renderTodayPlan();
      if (!document.querySelector('.tp-step').classList.contains('tp-done')) return 's1-undone';
      modalOff();
      // 期末态回归：补种 1 道到期题 → 个人页 due0 文案应含"待清到期"且完成条件为"1 组"
      const fp = Store._qFp('文案断言到期错题测试题干甲乙丙丁戊己');
      Store.data.wrongBook['15040'][fp] = { stem: '文案断言到期错题测试题干甲乙丙丁戊己', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'B', hint: '', wrongTimes: 1, box: 0, due: Date.now() - 1000, createdAt: Date.now() };
      Store.save();
      App.currentView = 'profile'; renderMain();
      const taskTexts = [...document.querySelectorAll('.task-text')].map(x => x.textContent).join('|');
      if (taskTexts.indexOf('完成 1 组错题重刷/总扫荡') === -1 || taskTexts.indexOf('待清到期 1 道') === -1) return 'due0-copy:' + taskTexts.slice(0, 90);
      return true;
    } finally {
      modalOff();
      App.currentQuiz = null; App.currentNode = null; App.currentView = 'map';
      Store.data.wrongBook['15043'] = {}; Store.data.wrongBook['15044'] = {}; Store.data.wrongBook['15040'] = {};
      delete Store.data.planLog[Store._today()];
      Store.save();
      if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD;
      renderMain();
    }
  }) === true;

  // W85：冲刺答对计入今日配额——S3 的按钮（冲刺）从此推得动自己的计数器
  checks.W85_examCountsQuota = await page.evaluate(() => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    try {
      App.currentCourse = '15043';
      Store.data.user.dailyTasks.quiz10 = { done: false, count: 0 };
      Store.save();
      App.currentNode = { course: '15043', type: 'exam', id: 'all' };
      startQuiz();
      const q = App.currentQuiz;
      if (!q || q.mode !== 'exam') return 'no-exam';
      const answerable = q.questions.filter(x => x.ans).length;
      if (answerable < 1) return 'no-answerable';
      while (App.currentQuiz && App.currentQuiz.mode === 'exam') {
        const qq = App.currentQuiz.questions[App.currentQuiz.index];
        App.currentQuiz.selected = qq.ans || 'A';   // 全按标答作答
        submitAnswer();
      }
      const count = Store.data.user.dailyTasks.quiz10.count;
      goHome();
      if (count !== answerable) return 'count:' + count + '/' + answerable;
      return true;
    } finally {
      modalOff();
      App.currentQuiz = null; App.currentNode = null;
      stopExamTimer();
      Store.data.user.dailyTasks.quiz10 = { done: false, count: 0 };
      Store.save();
    }
  }) === true;


};
