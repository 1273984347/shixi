/**
 * 时习 · 导入卷多字母答案 / 5~8 选项真支持专项回归（v3.95.0）
 *
 * 为什么要它：v3.94.0 把导入卷放到「5~8 选项 + A~H 答案」，但**判据是错的**——
 *   「答案落在 E~H 才用扩展集，否则只留前 4 个」这条闸门造成两类实测缺陷：
 *   ① 真 5~8 选项题（答案恰在 A~D）被**静默砍掉第 5 项**（用户无从察觉）；
 *   ② 考研段落排序题的答案是**多字母**（如「ACBDF」）⇒ 旧答案正则只吃首字母，
 *      且首字母落在 A~D ⇒ 整题退化成 4 选项 + 错误答案 ⇒ 用户看到的「正确答案 A」是错的。
 * v3.95.0 改为「按选项字母连续性判定真实选项数 + 多字母答案落 multi 语义」。
 *
 * 本文件覆盖（每组都构造**旧实现会红、新实现应绿**的负向用例）：
 *   A. 解析器：5~8 选项**一律全量保留**（答案在 A~D 也不砍）；
 *      多字母答案**整体保留**且落 multi:true；答案越界 ⇒ 置空不判分；
 *   B. Store 净化：字母**重复/不连续** ⇒ 整题丢弃（不再放行永远判错的题）；
 *      多字母答案逐字母校验；**multi 标记不剥**；
 *   C. 渲染与判分：8 选项 multi 题渲染出 A~H 且**可多选**；
 *      集合判分（lettersEq）含 E~H 时不再把「只选 A」判为答对；
 *   D. 错题回顾：多选题用**集合**比较（答案「CA」vs 选中「AC」⇒ 不算错题）；
 *   E. 乱序守卫：order 长度与选项数不一致 ⇒ 放弃重排（不再静默截短 + 答案变 undefined）。
 *
 * 用法：node tests/import-multi-test.js
 */
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });
  await page.waitForFunction(() => typeof App !== 'undefined' && typeof parseQuestions === 'function', null, { timeout: 20000 });

  // ============ A. 解析器 ============
  const a = await page.evaluate(() => {
    // A1: 真 5 选项题，答案恰在 A~D ⇒ 旧实现砍成 4（E 消失），新实现须全量保留
    const q5 = ['1、A genuine five option question here now.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', 'E. e1', '答案：B'].join('\n');
    // A2: 8 选项题，答案落 E~H（旧闸门能过，但用于确认新实现不退化）
    const q8 = ['1、An eight option question with answer H here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', 'E. e1', 'F. f1', 'G. g1', 'H. h1', '答案：H'].join('\n');
    // A3: 考研段落排序题形态 —— 7 候选项 + **多字母**答案
    const qsort = ['1、Paragraph ordering question with seven candidates.', 'A. p1', 'B. p2', 'C. p3', 'D. p4', 'E. p5', 'F. p6', 'G. p7', '答案：ACBDF'].join('\n');
    // A4: 答案越界（4 选项却答 E）
    const qoob = ['1、Answer points outside the option list here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', '答案：E'].join('\n');
    // A5: 经典 4 选项单选（逐字等价基线）
    const q4 = ['1、A classic four option question here now.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', '答案：A'].join('\n');
    const p5 = parseQuestions(q5), p8 = parseQuestions(q8), ps = parseQuestions(qsort), po = parseQuestions(qoob), p4 = parseQuestions(q4);
    const snap = arr => arr && arr[0] ? { n: arr.length, opts: arr[0].opts.length, ans: arr[0].ans, hint: arr[0].hint, multi: arr[0].multi } : null;
    return { q5: snap(p5), q8: snap(p8), qsort: snap(ps), qoob: snap(po), q4: snap(p4),
             q5texts: p5[0] && p5[0].opts, qsorttexts: ps[0] && ps[0].opts };
  });
  check('解析器：真 5 选项题（答案 B）**5 项全量保留**（旧实现砍成 4）',
    a.q5 && a.q5.opts === 5 && a.q5.ans === 'B', JSON.stringify(a.q5));
  check('解析器：5 选项题的第 5 项内容未被截断（E 仍在）',
    a.q5texts && a.q5texts.length === 5 && a.q5texts[4].charAt(0) === 'E', JSON.stringify(a.q5texts));
  check('解析器：8 选项题（答案 H）8 项全量保留',
    a.q8 && a.q8.opts === 8 && a.q8.ans === 'H', JSON.stringify(a.q8));
  check('解析器：多字母答案**整体保留**（ACBDF 不再只剩首字母 A）',
    a.qsort && a.qsort.ans === 'ACBDF', JSON.stringify(a.qsort));
  check('解析器：多字母答案落 **multi:true**（按集合语义判分）',
    a.qsort && a.qsort.multi === true, JSON.stringify(a.qsort));
  check('解析器：多字母答案**不再漏进 hint**（旧实现 hint="CBDF"）',
    a.qsort && !a.qsort.hint, 'hint=' + JSON.stringify(a.qsort && a.qsort.hint));
  check('解析器：多字母答案题**选项不被砍**（7 项全留）',
    a.qsort && a.qsort.opts === 7 && a.qsorttexts && a.qsorttexts.length === 7, JSON.stringify(a.qsort));
  check('解析器：答案越界（4 选项答 E）⇒ 置空不判分',
    a.qoob && a.qoob.opts === 4 && a.qoob.ans === '', JSON.stringify(a.qoob));
  check('解析器：经典 4 选项单选行为不变（ans=A、multi 未落标记）',
    a.q4 && a.q4.opts === 4 && a.q4.ans === 'A' && !a.q4.multi, JSON.stringify(a.q4));

  // ============ B. Store 净化 ============
  const b = await page.evaluate(() => {
    Store.data.importBank = {
      // B1: 字母重复（A..G,G）+ ans:'H' ⇒ 旧口径按位置放行（永远判错的题），新口径须丢
      'f:dup.md': [{ stem: '重复字母题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'G. g2'], ans: 'H', hint: '' }],
      // B2: 合法 8 选项 + ans:'H' ⇒ 须放行
      'f:ok8.md': [{ stem: '合法八选项题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h'], ans: 'H', hint: '' }],
      // B3: 多字母答案 + multi 标记 ⇒ 须整体保留且 multi 不被剥
      'f:multi.md': [{ stem: '多字母答案题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g'], ans: 'ACBDF', multi: true, hint: '' }],
      // B4: 多字母答案里有一个字母不在选项内 ⇒ 答案须清空
      'f:multiBad.md': [{ stem: '多字母越界题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'AZ', multi: true, hint: '' }],
      // B5: 字母不连续（跳号）⇒ 须丢
      'f:skip.md': [{ stem: '跳号题', opts: ['A. a', 'B. b', 'D. d', 'E. e'], ans: 'A', hint: '' }],
      // B6: 注入面仍须封死（选项首字符非字母）
      'f:inject.md': [{ stem: '注入题', opts: ['" onerror="alert(1)', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' }],
      // B7: 答案含 HTML ⇒ 须清空
      'f:htmlans.md': [{ stem: 'HTML 答案题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: '<img src=x onerror=alert(1)>', hint: '' }]
    };
    Store._sanitizeImported();
    const ib = Store.data.importBank;
    return {
      dup: ib['f:dup.md'] || null,
      ok8: ib['f:ok8.md'] ? { len: ib['f:ok8.md'][0].opts.length, ans: ib['f:ok8.md'][0].ans } : null,
      multi: ib['f:multi.md'] ? { ans: ib['f:multi.md'][0].ans, multi: ib['f:multi.md'][0].multi } : null,
      multiBad: ib['f:multiBad.md'] ? { ans: ib['f:multiBad.md'][0].ans } : null,
      skip: ib['f:skip.md'] || null,
      inject: ib['f:inject.md'] || null,
      htmlans: ib['f:htmlans.md'] ? { ans: ib['f:htmlans.md'][0].ans } : null
    };
  });
  check('净化：字母重复（A..G,G）+ ans:H ⇒ 整题丢弃（旧口径按位置放行 ⇒ 永远判错）',
    b.dup === null, JSON.stringify(b.dup));
  check('净化：合法 8 选项 + ans:H 放行',
    b.ok8 && b.ok8.len === 8 && b.ok8.ans === 'H', JSON.stringify(b.ok8));
  check('净化：多字母答案 ACBDF 整体保留',
    b.multi && b.multi.ans === 'ACBDF', JSON.stringify(b.multi));
  check('净化：**multi 标记不被剥掉**（否则按单选语义判分）',
    b.multi && b.multi.multi === true, JSON.stringify(b.multi));
  check('净化：多字母答案含越界字母（AZ）⇒ 答案清空',
    b.multiBad && b.multiBad.ans === '', JSON.stringify(b.multiBad));
  check('净化：选项字母不连续（跳号）⇒ 整题丢弃',
    b.skip === null, JSON.stringify(b.skip));
  check('净化：注入面仍封死（选项首字符非字母 ⇒ 丢）',
    b.inject === null, JSON.stringify(b.inject));
  check('净化：答案含 HTML ⇒ 清空',
    b.htmlans && b.htmlans.ans === '', JSON.stringify(b.htmlans));

  // ============ C. 渲染与判分 ============
  const c = await page.evaluate(() => {
    Store.data.importBank = {
      'f:multi8.md': [{ stem: '八选项多选测试题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h'], ans: 'AEH', multi: true, hint: '' }]
    };
    App.currentCourse = '201';
    App.currentNode = { type: 'year', id: '__import__', course: '201' };
    App.currentQuiz = null;
    startQuiz();
    const letters = Array.from(document.querySelectorAll('.quiz-option')).map(x => x.getAttribute('data-ans'));
    return {
      letters: letters.join(','),
      // lettersEq 对 E~H 的集合判分（关键回归：旧口径只认 A~D）
      eq_AE_A: lettersEq('AE', 'A'),
      eq_AE_AE: lettersEq('AE', 'AE'),
      eq_AH_AEH: lettersEq('AH', 'AEH')
    };
  });
  check('渲染：8 选项 multi 题给出 data-ans A~H',
    c.letters === 'A,B,C,D,E,F,G,H', c.letters);
  check('判分：集合比较**认 E~H**（旧口径 lettersEq(\'AE\',\'A\') 为 true ⇒ 只选 A 也算答对）',
    c.eq_AE_A === false, 'lettersEq(AE,A)=' + c.eq_AE_A);
  check('判分：多选全对时集合相等',
    c.eq_AE_AE === true, 'lettersEq(AE,AE)=' + c.eq_AE_AE);
  check('判分：部分选错（AH vs AEH）判为不等',
    c.eq_AH_AEH === false, 'lettersEq(AH,AEH)=' + c.eq_AH_AEH);

  // ============ D. 错题回顾（集合比较） ============
  const d = await page.evaluate(() => {
    const mk = (ans, picked, multi) => ({ questions: [{ stem: 's' + ans + picked, opts: ['A. a', 'B. b', 'C. c'], ans: ans, multi: multi }], answers: [picked] });
    // 答案「CA」+ 用户选中「AC」+ multi ⇒ 集合相等 ⇒ **不该**进错题回顾
    const w1 = buildWrongList(mk('CA', 'AC', true));
    // 答案「CA」+ 用户只选「A」+ multi ⇒ 集合不等 ⇒ 应进回顾
    const w2 = buildWrongList(mk('CA', 'A', true));
    // 单选「B」+ 选「B」⇒ 不进回顾（旧行为）
    const w3 = buildWrongList(mk('B', 'B', false));
    return { w1: w1.length, w2: w2.length, w3: w3.length };
  });
  check('错题回顾：多选答对（答案 CA / 选中 AC）⇒ **不进**回顾（旧口径逐字比较会误判成错题）',
    d.w1 === 0, 'w1=' + d.w1);
  check('错题回顾：多选答错（答案 CA / 选中 A）⇒ 进回顾',
    d.w2 === 1, 'w2=' + d.w2);
  check('错题回顾：单选答对 ⇒ 不进回顾（既有行为不变）',
    d.w3 === 0, 'w3=' + d.w3);

  // ============ E. 乱序守卫 ============
  const e = await page.evaluate(() => {
    const src8 = { stem: 's', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h'], ans: 'H' };
    // order 比选项短 ⇒ 旧实现：选项被截成 4 + ans 变 "undefined"
    const short = shuffleOptionsWithOrder(src8, [0, 1, 2, 3]);
    // order 比选项长 ⇒ 同理须被拒
    const long = shuffleOptionsWithOrder(src8, [0, 1, 2, 3, 4, 5, 6, 7, 0]);
    // 合法 order ⇒ 正常重排，答案仍指向 H
    const ok = shuffleOptionsWithOrder(src8, [7, 0, 1, 2, 3, 4, 5, 6]);
    return {
      shortOpts: short.opts.length, shortAns: String(short.ans),
      longOpts: long.opts.length, longAns: String(long.ans),
      okOpts: ok.opts.length, okAns: ok.ans, okHasH: ok.opts.some(x => x.charAt(0) === 'H')
    };
  });
  check('乱序守卫：order 长度不足 ⇒ **放弃重排**（选项不被截短）',
    e.shortOpts === 8, 'opts=' + e.shortOpts);
  check('乱序守卫：order 长度不足 ⇒ 答案仍是 H（旧实现变成字符串 "undefined"）',
    e.shortAns === 'H', 'ans=' + e.shortAns);
  check('乱序守卫：order 长度超出 ⇒ 同样放弃重排',
    e.longOpts === 8 && e.longAns === 'H', JSON.stringify(e));
  // ⚠️ 合法 order=[7,0,1,...] 语义：**H 的内容移到首位** ⇒ 重映射后答案字母应为 A
  //   （答案跟随内容走，不是跟随字母走）。这正是 v3.94.0 修的那个缺陷的核心口径。
  check('乱序守卫：合法 order 仍正常重排（8 项、答案跟随内容重映射为 A）',
    e.okOpts === 8 && e.okAns === 'A' && e.okHasH === true, JSON.stringify(e));

  // ============ F. 盲审补出的一组路径（v3.95.0 二轮）============
  //   第一轮 29 项只覆盖了「答案：」行内写法；盲审抓出下面这些**同样会退化成首字母**的路径。
  const f = await page.evaluate(() => {
    const out = {};
    // F1: 答案区序列（「【答案】\n1.AC 2.BD」）—— 旧版 seq 正则只吃单字母
    const qseq = ['1、Question with sequence style answers here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1',
      '【答案】', '1.AC 2.BD'].join('\n');
    const ps = parseQuestions(qseq);
    out.seq = ps[0] ? { ans: ps[0].ans, multi: ps[0].multi } : null;
    // F2: md 表格答案（| 1 | AC |）—— 旧版表格正则只吃单字母
    const qmd = ['1、Question with md table answer here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1',
      '| 题号 | 答案 |', '| 1 | AC |'].join('\n');
    const pm = parseQuestions(qmd);
    out.md = pm[0] ? { ans: pm[0].ans, multi: pm[0].multi } : null;
    // F3: 错题本净化对 5~8 字母答案（5 字母 ACBDF）—— 旧上限 4 ⇒ 每次 load 整条丢弃
    Store.data.wrongBook = { '201': {} };
    // ⚠️ 构造要与真实排序题一致：答案 ACBDF 含 F ⇒ 选项必须有 A~G（7 项），
    //   否则「答案字母须落在选项里」的新校验会（正确地）把它当成坏条目丢掉。
    Store.addWrong('201', { stem: '五字母答案错题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g'], ans: 'ACBDF', multi: true, hint: '' });
    const before5 = Object.keys(Store.data.wrongBook['201'] || {}).length;
    Store._sanitizeImported();
    out.wrong5 = { before: before5, after: Object.keys(Store.data.wrongBook['201'] || {}).length };
    // 对照：4 字母答案必须仍在
    Store.data.wrongBook = { '201': {} };
    Store.addWrong('201', { stem: '四字母答案错题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'AC', multi: true, hint: '' });
    Store._sanitizeImported();
    out.wrong4 = { after: Object.keys(Store.data.wrongBook['201'] || {}).length };
    // F3b: 答案字母不在选项里 ⇒ 该错题重做时永远判错 ⇒ 须丢弃
    Store.data.wrongBook = { '201': {} };
    Store.addWrong('201', { stem: '五字母答案但只有四选项', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'ABCDE', multi: true, hint: '' });
    Store._sanitizeImported();
    out.badWrongKept = Object.keys(Store.data.wrongBook['201'] || {}).length;
    // F4: 净化从 ans 长度反推 multi（备份里没带 multi 标记）
    Store.data.importBank = { 'f:noMulti.md': [{ stem: '无multi标记多字母题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'AC', hint: '' }] };
    Store._sanitizeImported();
    const nb = Store.data.importBank['f:noMulti.md'];
    out.noMulti = nb ? { ans: nb[0].ans, multi: nb[0].multi } : null;
    // F5: 分隔符写法（「答案：A、C」/「答案：AB、CD」）
    const qsep = ['1、Question with separated answer letters here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', '答案：A、C'].join('\n');
    const psp = parseQuestions(qsep);
    out.sep = psp[0] ? { ans: psp[0].ans, multi: psp[0].multi, hint: psp[0].hint } : null;
    const qsep2 = ['1、Question with grouped answer letters here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', '答案：AB、CD'].join('\n');
    const psp2 = parseQuestions(qsep2);
    out.sep2 = psp2[0] ? { ans: psp2[0].ans, multi: psp2[0].multi, hint: psp2[0].hint } : null;
    // F6: 解析行不产生答案（「解析：AB两项正确」不该被当成答案）
    const qan = ['1、Question whose analysis line has letters here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', '解析：AB两项正确'].join('\n');
    const pan = parseQuestions(qan);
    out.analysis = pan[0] ? { ans: pan[0].ans, multi: pan[0].multi, hint: pan[0].hint } : null;
    // F7: [答案]X 格式（AGENTS 铁律 2 的四种标记之一）
    const qbr = ['1、Question with bracket answer marker here.', 'A. a1', 'B. b1', 'C. c1', 'D. d1', '[答案]AC'].join('\n');
    const pbr = parseQuestions(qbr);
    out.bracket = pbr[0] ? { ans: pbr[0].ans, multi: pbr[0].multi } : null;
    // F8: 多选回顾的选项文本（reviewOptText 对多字母）
    out.reviewText = reviewOptText({ opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'AC' }, 'AC');
    // F9: 乱序早退返回克隆而非原引用
    const src = { stem: 's', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A' };
    const early = shuffleOptionsWithOrder(src, [0, 1]);
    out.cloneSemantics = { isClone: early !== src, sameOpts: early.opts === src.opts };
    return out;
  });
  check('答案区序列：多字母答案整体保留（「1.AC」⇒ ans=AC、multi）',
    f.seq && f.seq.ans === 'AC' && f.seq.multi === true, JSON.stringify(f.seq));
  check('md 表格答案：多字母答案整体保留（| 1 | AC | ⇒ ans=AC、multi）',
    f.md && f.md.ans === 'AC' && f.md.multi === true, JSON.stringify(f.md));
  check('错题本净化：5 字母答案（ACBDF）的错题**每次 load 不被丢弃**',
    f.wrong5 && f.wrong5.before === 1 && f.wrong5.after === 1, JSON.stringify(f.wrong5));
  check('错题本净化：4 字母答案的错题仍在（对照组）',
    f.wrong4 && f.wrong4.after === 1, JSON.stringify(f.wrong4));
  check('错题本净化：答案字母不在选项里（重做永远判错）⇒ 整题丢弃',
    f.badWrongKept === 0, 'kept=' + f.badWrongKept);
  check('净化：从答案长度**反推 multi**（备份没带 multi 标记也不丢 multi 语义）',
    f.noMulti && f.noMulti.multi === true && f.noMulti.ans === 'AC', JSON.stringify(f.noMulti));
  check('答案分隔符：「答案：A、C」⇒ ans=AC（不再只取 A）',
    f.sep && f.sep.ans === 'AC' && f.sep.multi === true, JSON.stringify(f.sep));
  check('答案分隔符：「答案：AB、CD」⇒ ans=ABCD（不再只取 AB）',
    f.sep2 && f.sep2.ans === 'ABCD' && f.sep2.multi === true, JSON.stringify(f.sep2));
  check('解析行**不产生答案**（「解析：AB两项正确」⇒ 无答案、解析进 hint）',
    f.analysis && !f.analysis.ans && !f.analysis.multi && f.analysis.hint === '两项正确', JSON.stringify(f.analysis));
  check('「[答案]AC」格式被识别（AGENTS 铁律 2 四格式之一）',
    f.bracket && f.bracket.ans === 'AC' && f.bracket.multi === true, JSON.stringify(f.bracket));
  check('多选回顾：多字母答案能取到**各选项文本**（不再空白）',
    f.reviewText && f.reviewText.length > 0 && f.reviewText.indexOf('甲') >= 0, 'text=' + JSON.stringify(f.reviewText));
  check('乱序早退返回**克隆**而非 BANK 原对象引用（clone 语义）',
    f.cloneSemantics && f.cloneSemantics.isClone === true, JSON.stringify(f.cloneSemantics));

  // ============ G. 二轮盲审补出的一组 ============
  //   二轮盲审抓出：N1 尾随提示字母被吞 / N4 答案区与表格的分隔符 / N2 错题本路径漏反推 multi。
  const g = await page.evaluate(() => {
    const out = {};
    const P = t => { const p = parseQuestions(t)[0]; return p ? { ans: p.ans, multi: p.multi, hint: p.hint } : null; };
    const base = ['A. a1', 'B. b1', 'C. c1', 'D. d1'];
    // G1 (N1)：答案行尾随中文解析里的字母**不得**进答案（否则单选变多选 ⇒ 永远判错）
    out.N1_cn = P(['1、Q with trailing Chinese hint here.', ...base, '答案：A，B项错误'].join('\n'));
    out.N1_en = P(['1、Q with trailing English hint here.', ...base, '答案：A, B is wrong'].join('\n'));
    // G2 (N4)：答案区序列 + md 表格里的分隔符
    out.N4_seq = P(['1、Q with sequence separator here.', ...base, '【答案】', '1.A、B 2.C'].join('\n'));
    out.N4_md = P(['1、Q with md separator here.', ...base, '| 题号 | 答案 |', '| 1 | A、B |'].join('\n'));
    // G3 (N2)：错题本路径也要从答案长度反推 multi
    Store.data.wrongBook = { '201': {} };
    Store.addWrong('201', { stem: '无multi标记错题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'AC', hint: '' });
    Store._sanitizeImported();
    const ks = Object.keys(Store.data.wrongBook['201'] || {});
    out.N2_wrong = ks.length ? { ans: Store.data.wrongBook['201'][ks[0]].ans, multi: Store.data.wrongBook['201'][ks[0]].multi } : null;
    // G4：异形前缀（首字符非字母）的**合法老档错题**必须存活（对抗测试 W134 同款）
    const O4 = ['甲. 选项一', '乙. 选项二', '丙. 选项三', '丁. 选项四'];
    Store.data.wrongBook = { '15043': { k0: { box: 0, due: 1, wrongTimes: 1, stem: 'x0', opts: O4, ans: 'A' } }, '15044': {}, '15040': {} };
    Store._sanitizeImported();
    out.G4_legacyAlt = Object.keys(Store.data.wrongBook['15043'] || {}).length;
    return out;
  });
  check('N1：答案行尾随**中文解析里的字母不进答案**（单选不得变多选）',
    g.N1_cn && g.N1_cn.ans === 'A' && g.N1_cn.multi === false, JSON.stringify(g.N1_cn));
  check('N1：答案行尾随**英文解析里的字母不进答案**',
    g.N1_en && g.N1_en.ans === 'A' && g.N1_en.multi === false, JSON.stringify(g.N1_en));
  check('N4：答案区序列支持分隔符（「1.A、B」⇒ ans=AB、multi）',
    g.N4_seq && g.N4_seq.ans === 'AB' && g.N4_seq.multi === true, JSON.stringify(g.N4_seq));
  check('N4：md 表格支持分隔符（| 1 | A、B | ⇒ ans=AB、multi）',
    g.N4_md && g.N4_md.ans === 'AB' && g.N4_md.multi === true, JSON.stringify(g.N4_md));
  check('N2：错题本路径也从答案长度**反推 multi**（否则渲染成单选 ⇒ 永远判错）',
    g.N2_wrong && g.N2_wrong.multi === true && g.N2_wrong.ans === 'AC', JSON.stringify(g.N2_wrong));
  check('异形前缀（首字符非字母）的**合法老档错题不被误杀**（对抗 W134 同款）',
    g.G4_legacyAlt === 1, 'kept=' + g.G4_legacyAlt);

  check('页面无 JS 错误', errors.length === 0, JSON.stringify(errors).slice(0, 300));
  await browser.close();

  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
  console.log('\n导入卷多字母/5~8 选项专项测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
  if (failed) process.exit(1);
})();
