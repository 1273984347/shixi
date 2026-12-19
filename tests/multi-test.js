/**
 * 时习 · 考研多选题专项回归测试（v3.83.0）
 *
 * 为什么需要独立套件（不能靠既有套件顺带覆盖）：
 *   多选题是**独立题池 + 独立判分语义**（答案多字母、选多个、全对得分、2 分/题），
 *   它与单选池**物理分开**⇒ 既有套件遍历 BANK[cid].knowledge 时根本碰不到它
 *   ⇒ 「多选坏了」不会被任何既有断言发现。本套件把它的每个环节钉死：
 *     ① 入库：真题年份卷每卷 17 道 + 主库多选池 + 三门自考零多选（不污染老池）
 *     ② 形态：多选答案 ≥2 字母；单选答案恒 1 字母（两个池不能串味）
 *     ③ 抽题：知识树节点含多选；年份真题卷 = 16 单选 + 17 多选（题号 1-33 连续）
 *     ④ 交互：可多选（点两个都高亮）、漏选判错、全对判对、错题入本且带 multi 标记
 *     ⑤ 分值：自考单选 2 分 / 考研单选 1 分 / 考研多选 2 分（客观题满分恒为 50）
 *     ⑥ 卷面：考研整卷 16 单选 + 17 多选 + 5 分析题 / 180 分钟；自考整卷口径**不变**
 *     ⑦ 老档兼容：单选路径逐字不变（抽题无多选、反馈文案不变、错题本无多余字段）
 *
 * 用法: node tests/multi-test.js
 */
const fs = require('fs');
const path = require('path');
const { launchApp } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
const SAMPLE = DATA_ROOT === 'sample';

const REPO = path.join(__dirname, '..');
let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// ============ 产物层（纯 Node，无浏览器）============
const bank = JSON.parse(fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8'));
const multi = bank.multi || {};
const extSrc = fs.readFileSync(path.join(REPO, 'bank-ext.js'), 'utf8');
// T-38 P1：产物已池化（window.__SHIXI_BANK_POOLED + 尾部解码器重建 window.*）⇒
//   正则文本抓取抓不到赋值语句了，改 vm 沙箱执行（与浏览器加载路径同源）
const vm = require('vm');
let __pools = null;
function grab(name) {
  if (!__pools) {
    __pools = { console };
    __pools.window = __pools;
    vm.createContext(__pools);
    vm.runInContext(extSrc, __pools, { filename: 'bank-ext.js' });
  }
  return __pools[name];
}
const BANK_MULTI_EXT = grab('BANK_MULTI_EXT');
const YEAR_BANK_MULTI_EXT = grab('YEAR_BANK_MULTI_EXT');

// ① 入库：真题年份卷每卷 17 道
const yMulti = (YEAR_BANK_MULTI_EXT && YEAR_BANK_MULTI_EXT['101']) || {};
const yKeys = Object.keys(yMulti);
const perYear = yKeys.map(k => yMulti[k].length);
check('真题年份卷多选池存在（101）', SAMPLE || yKeys.length >= 15, '卷数=' + yKeys.length + (SAMPLE ? '（sample 模式跳过）' : ''));
check('真题每卷多选 17 道（考研政治卷面）', SAMPLE || (perYear.length > 0 && perYear.every(n => n === 17 || n === 16)),
  '各卷=' + perYear.join(',') + (SAMPLE ? '（sample 模式跳过）' : ''));
check('主库多选池非空（背诵题库的多选题）', SAMPLE ? (multi['101'] || []).length > 0 : (multi['101'] || []).length > 100,
  '主库=' + (multi['101'] || []).length + (SAMPLE ? '（sample 模式：期望 >0）' : ''));
check('三门自考多选池为 0（不污染既有单选池）',
  ['15043', '15044', '15040'].every(c => (multi[c] || []).length === 0),
  ['15043', '15044', '15040'].map(c => c + '=' + (multi[c] || []).length).join(' '));

// ② 形态：答案字母数
const multiAns = (multi['101'] || []).map(q => q.ans);
check('多选题答案恒为 ≥2 个字母', multiAns.length > 0 && multiAns.every(a => /^[A-D]{2,4}$/.test(a)),
  '样例=' + multiAns.slice(0, 6).join(','));
const singleAnses = [];
for (const cid of Object.keys(bank.single || {})) for (const q of bank.single[cid]) singleAnses.push(q.ans);
check('单选题答案恒为单字母（两池不串味）',
  // ⚠️ v3.96.0：字母表 A–D ⇒ **A–H**（导入卷放开到 5~8 选项 ⇒ 答案可能落到 E~H）；
  //   「单字母」这一条不变（多字母答案属 multi 池，不该出现在单选池）。
  singleAnses.filter(a => a).every(a => /^[A-H]$/.test(a)),
  '多字母=' + singleAnses.filter(a => a && a.length > 1).length);
check('多选题带 multi 标记', (multi['101'] || []).every(q => q.multi === true), '抽样=' + (multi['101'] || [])[0]?.multi);

// ============ 应用层（Playwright）============
(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900 });

  // ③ 抽题
  const r3 = await page.evaluate(() => {
    const kq = getNodeQuestions('101', 'knowledge', 'ma-yuan');
    const yq = getNodeQuestions('101', 'year', '2020-考研');
    const self = getNodeQuestions('15043', 'knowledge', 'opium-war');
    return {
      kTotal: kq.length, kMulti: kq.filter(q => q.multi).length,
      yTotal: yq.length, yMulti: yq.filter(q => q.multi).length,
      yIdx: yq.map(q => q.idx).join(','),
      selfMulti: self.filter(q => q.multi).length, selfTotal: self.length
    };
  });
  check('知识树节点抽题含多选题', r3.kMulti > 0, '多选=' + r3.kMulti + '/' + r3.kTotal);
  check('年份真题卷 = 16 单选 + 17 多选（考研政治卷面）',
    SAMPLE || (r3.yTotal === 33 && r3.yMulti === 17),
    '总=' + r3.yTotal + ' 多选=' + r3.yMulti + (SAMPLE ? '（sample 模式跳过）' : ''));
  check('年份真题卷题号连续 1-33', SAMPLE || r3.yIdx === Array.from({ length: 33 }, (_, i) => i + 1).join(','),
    r3.yIdx + (SAMPLE ? '（sample 模式跳过）' : ''));
  check('三门自考节点抽题**不含**多选（老路径零影响）', r3.selfMulti === 0, '多选=' + r3.selfMulti);

  // ⑤ 分值权重
  const r5 = await page.evaluate(() => ({
    selfSingle: questionScore({ stem: 'x', opts: [], ans: 'A' }, '15043'),
    postSingle: questionScore({ stem: 'x', opts: [], ans: 'A' }, '101'),
    postMulti: questionScore({ stem: 'x', opts: [], ans: 'ABD', multi: true }, '101'),
    postMultiSelf: questionScore({ stem: 'x', opts: [], ans: 'ABD', multi: true }, '15043')
  }));
  check('分值：自考单选 2 分', r5.selfSingle === 2, 'got=' + r5.selfSingle);
  check('分值：考研单选 1 分', r5.postSingle === 1, 'got=' + r5.postSingle);
  check('分值：多选 2 分（两类体系同值）', r5.postMulti === 2 && r5.postMultiSelf === 2,
    'postgrad=' + r5.postMulti + ' selfexam=' + r5.postMultiSelf);

  // ⑥ 卷面：考研整卷 vs 自考整卷
  const r6 = await page.evaluate(() => {
    function buildFull(cid) {
      App.currentCourse = cid;
      App.currentNode = { type: 'full', id: 'all', course: cid };
      App.currentQuiz = null;
      try { startQuiz(); } catch (e) { return { err: String(e && e.message) }; }
      const q = App.currentQuiz;
      const r = q ? {
        total: q.questions.length,
        multi: q.questions.filter(x => x.multi).length,
        single: q.questions.filter(x => !x.multi).length,
        essay: q.essayPack ? q.essayPack.length : 0,
        minutes: App.examMinutes,
        scoreFull: q.scoreFull,
        deadlineMin: q.deadline ? Math.round((q.deadline - q.startedAt) / 60000) : null
      } : { err: 'no quiz' };
      App.currentQuiz = null;
      return r;
    }
    return { post: buildFull('101'), self: buildFull('15043') };
  });
  check('考研整卷：16 单选 + 17 多选 + 5 分析题 / 180 分钟',
    SAMPLE || (r6.post.total === 33 && r6.post.multi === 17 && r6.post.single === 16 && r6.post.essay === 5
    && r6.post.minutes === 180 && r6.post.deadlineMin === 180),
    JSON.stringify(r6.post) + (SAMPLE ? '（sample 模式跳过）' : ''));
  check('考研整卷客观题满分 = 50（16×1 + 17×2）', SAMPLE || r6.post.scoreFull === 50,
    'got=' + r6.post.scoreFull + (SAMPLE ? '（sample 模式跳过）' : ''));
  check('自考整卷口径**不变**（25 单选 + 7 主观 / 150 分钟）',
    SAMPLE || (r6.self.total === 25 && r6.self.multi === 0 && r6.self.essay === 7 && r6.self.minutes === 150),
    JSON.stringify(r6.self) + (SAMPLE ? '（sample 模式跳过）' : ''));

  // ④ 交互：多选可多选 + 判分 + 错题本标记
  const r4 = await page.evaluate(() => {
    const multiQ = (BANK_MULTI['101'].knowledge['ma-yuan'] || [])[0];
    if (!multiQ) return { err: 'no multi question' };
    const ans = String(multiQ.ans).split('');
    // 构造两题会话（第一题是多选，第二题占位 ⇒ 避免末题触发结算弹层）
    const filler = Object.assign({}, BANK['101'].knowledge['ma-yuan'][0], { stem: '占位题 ' + multiQ.stem.slice(0, 6) });
    App.currentQuiz = {
      questions: [multiQ, filler], index: 0, mode: 'normal', selected: null, answered: false,
      answers: [], combo: 0, correct: 0, unscored: 0, _timedIdx: -1
    };
    renderQuiz();
    const optBtns = Array.from(document.querySelectorAll('.quiz-option'));
    const out = { optCount: optBtns.length, ans: multiQ.ans };
    // 点第 1 个和第 2 个选项（多选 ⇒ 应同时保持高亮）
    optBtns[0].click();
    optBtns[1].click();
    out.selected = App.currentQuiz.selected;
    out.selectedCount = String(App.currentQuiz.selected || '').length;
    out.highlighted = Array.from(document.querySelectorAll('.quiz-option.selected')).length;
    out.submitEnabled = !document.querySelector('#quiz-submit').disabled;
    // 改成"漏选"（只留第一个）⇒ 应判错
    App.currentQuiz.selected = ans[0];
    document.querySelector('#quiz-submit').click();
    const fbWrong = document.querySelector('.fb-sub') ? document.querySelector('.fb-sub').textContent : '';
    out.fbWrong = fbWrong;
    out.wrongTitle = document.querySelector('.fb-title') ? document.querySelector('.fb-title').textContent : '';
    // 再来一次：全对 ⇒ 应判对
    renderQuiz();
    App.currentQuiz.index = 0; App.currentQuiz.answered = false; App.currentQuiz.selected = null;
    renderQuiz();
    const btns2 = Array.from(document.querySelectorAll('.quiz-option'));
    ans.forEach((L, i) => { const b = btns2.find(x => x.dataset.ans === L); if (b) b.click(); });
    out.selectedFull = App.currentQuiz.selected;
    document.querySelector('#quiz-submit').click();
    out.fbRight = document.querySelector('.fb-title') ? document.querySelector('.fb-title').textContent : '';
    // 错题本 multi 标记（用另一道题制造答错）
    const mq2 = (BANK_MULTI['101'].knowledge['ma-yuan'] || [])[1];
    App.currentQuiz = {
      questions: [mq2, filler], index: 0, mode: 'exam', selected: null, answered: false,
      answers: [], combo: 0, correct: 0, unscored: 0, _timedIdx: -1
    };
    App.currentQuiz.selected = 'A';
    const cid = '101';
    Store.data.wrongBook[cid] = {};
    Store.addWrong(cid, mq2);
    const fps = Object.keys(Store.data.wrongBook[cid]);
    out.wrongEntryMulti = fps.length ? Store.data.wrongBook[cid][fps[0]].multi : null;
    out.wrongEntryAns = fps.length ? Store.data.wrongBook[cid][fps[0]].ans : null;
    // 净化白名单：multi 标记能否存活 load 后的净化
    out.sanitizeKeepsMulti = (function () {
      const e = Store._sanitizeSrsEntry({ stem: mq2.stem, opts: mq2.opts, ans: mq2.ans, hint: '', box: 0, due: 0, multi: true }, 0);
      return !!(e && e.multi === true);
    })();
    App.currentQuiz = null;
    return out;
  });
  check('多选题渲染 4 个选项', r4.optCount === 4, 'got=' + r4.optCount);
  check('多选题可**同时选中多项**', r4.selectedCount === 2 && r4.highlighted === 2,
    'selected=' + r4.selected + ' 高亮=' + r4.highlighted);
  check('多选题选中后提交按钮可用', r4.submitEnabled === true, 'got=' + r4.submitEnabled);
  check('多选题漏选 ⇒ 判错并说明"全对方得分"',
    /答错/.test(r4.wrongTitle || '') && /全对/.test(r4.fbWrong || ''),
    'title=' + r4.wrongTitle + ' sub=' + r4.fbWrong);
  check('多选题全选 ⇒ 判对', /答对/.test(r4.fbRight || ''), 'got=' + r4.fbRight);
  check('错题本条目带 multi 标记（重刷能按多选渲染）', r4.wrongEntryMulti === true,
    'multi=' + r4.wrongEntryMulti + ' ans=' + r4.wrongEntryAns);
  check('净化白名单保留 multi 标记（load 后不被剥掉）', r4.sanitizeKeepsMulti === true,
    'got=' + r4.sanitizeKeepsMulti);

  // ⑥-2 v3.94.0：**真实答题流程**里多选题的判分 —— 此前选项乱序后**答案字母没跟着换**
  //   （ans 是多字母「AC」，旧代码只重映射单字母）⇒ 乱序后答案指向的是别的选项 ⇒
  //   判分必错 ⇒ 影响全部多选题（101 政治 399 道主库多选 + 17 个年份卷各 17 道）。
  //   判据：**答案指向的选项内容集合**在乱序前后必须一致（比字母更语义、更难自证）。
  const r4b = await page.evaluate(() => {
    const L = 'ABCDEFGH';
    const src = (BANK_MULTI['101'].knowledge['ma-yuan'] || [])[0];
    const body = o => String(o).replace(/^[A-H]\s*[\.、．]\s*/, '');
    const origItems = src.opts.filter((o, i) => String(src.ans).includes(L[i])).map(body).sort().join('|');
    const sh = shuffleOptions(src);
    const nowItems = sh.opts.filter((o, i) => String(sh.ans).includes(L[i])).map(body).sort().join('|');
    return { ans: sh.ans, origAns: src.ans, same: origItems === nowItems, origItems: origItems, nowItems: nowItems };
  });
  check('多选题乱序后**答案字母跟随选项重映射**（乱序后仍按正确内容判分）',
    r4b.same === true, JSON.stringify(r4b));

  // ⑦ 零 JS 错误
  check('页面无 JS 错误', errors.length === 0, JSON.stringify(errors).slice(0, 300));

  await browser.close();

  // ============ 汇总 ============
  for (const r of results) {
    console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
  }
  console.log('\n多选题专项测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
  if (failed) process.exit(1);
})();
