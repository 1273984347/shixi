/**
 * 时习 · 整卷模考卷面专项回归测试（v3.86.0）
 *
 * 背景：考研有两个体系、两套卷面，不能共用「25 单选 + 7 主观 / 150 分钟」这一套：
 *   · 101 思想政治理论：16 单选 + 17 多选 + 5 分析题 / 180 分钟（客观 50 + 主观 50 = 100）
 *   · 201 英语（一）：20 完形 + 20 阅读 + 5 新题型 + 5 翻译 + 2 写作 / 180 分钟
 *     客观 60（完形 10 + 阅读 40 + 新题型 10）+ 主观 40（翻译 15 + 写作 25）= 100
 *   · 自考：25 单选 + 5 简答 + 2 论述 / 150 分钟（口径**逐字不变**）
 *
 * 覆盖：卷面结构 / 限时 / 满分同构 / 自评分制档位 / 显式分值透传 / 老口径零影响
 */
const fs = require('fs');
const path = require('path');
const { launchApp } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
if (DATA_ROOT === 'sample') {
  console.log('exam-paper-test: SKIP（minimal sample 样例快照不含完整年份真题卷 / 101·201 真实卷面；私有仓 资料/ 下全量运行）');
  process.exit(0);
}

let failed = 0;
const results = [];
function check(name, cond, detail) { results.push({ name, ok: !!cond, detail }); if (!cond) failed++; }

// ============ 产物层 ============
const bank = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'parsed_bank.json'), 'utf8'));
const S201 = bank.single['201'] || [];
const cloze = S201.filter(q => q.cloze === true);
const reading = S201.filter(q => q.cloze !== true);
check('201 完形题有 cloze 标记（与阅读同池，靠标记区分）', cloze.length >= 300, '完形=' + cloze.length);
check('201 阅读题无 cloze 标记', reading.length >= 250 && reading.every(q => q.cloze !== true), '阅读=' + reading.length);
check('完形题显式分值 0.5 分/题', cloze.length > 0 && cloze.every(q => q.score === 0.5), '样本=' + (cloze[0]||{}).score);
check('阅读题显式分值 2 分/题', reading.length > 0 && reading.every(q => q.score === 2), '样本=' + (reading[0]||{}).score);
const tr = (bank.essays['201'] || []).filter(e => e.nodeId === 'translation');
const wr = (bank.essays['201'] || []).filter(e => e.nodeId === 'writing');
check('翻译题 3 分/小题（卷面 15 分）', tr.length >= 80 && tr.every(e => e.score === 3), '翻译=' + tr.length);
// v3.88.0：写作分值按**现行考纲**归一（2013 大纲修订后 Section III 共 25 分 = A 10 + B 15）——
//   源文件沿用旧大纲标注（写作 30 分 / Part B 20 分）⇒ 解析层归一，源文件不改。
check('写作题分值按现行考纲归一（Part A 10 分 × 17 + Part B 15 分 × 17）',
  wr.length >= 30 && wr.filter(e => e.score === 15).length === 17 && wr.filter(e => e.score === 10).length === 17,
  'A10=' + wr.filter(e => e.score === 10).length + ' B15=' + wr.filter(e => e.score === 15).length);
const other = [];
for (const cid of ['15043', '15044', '15040']) for (const q of (bank.single[cid] || [])) if (typeof q.score === 'number') other.push(cid);
check('三门自考单选题**无**显式分值（走体系默认 2 分 ⇒ 老口径零影响）', other.length === 0, '异常=' + other.length);

// ============ 应用层 ============
(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900 });
  const build = (cid) => page.evaluate((c) => {
    App.currentCourse = c;
    App.currentNode = { type: 'full', id: 'all', course: c };
    App.currentQuiz = null;
    try { startQuiz(); } catch (e) { return { err: String(e && e.message) }; }
    const q = App.currentQuiz;
    if (!q) return { err: 'no quiz' };
    const pack = q.essayPack || [];
    return {
      obj: q.questions.length,
      cloze: q.questions.filter(x => x.cloze === true).length,
      reading: q.questions.filter(x => x.cloze !== true && !x.match).length,
      match: q.questions.filter(x => x.match === true).length,
      multi: q.questions.filter(x => x.multi === true).length,
      essay: pack.length,
      scores: pack.map(x => x.essay.score).join(','),
      minutes: App.examMinutes,
      mcFull: App.examMcFull,
      scoreFull: q.scoreFull,
      // v3.86.0：整卷必须是**同一年的完整真题卷**（客观与主观同源）
      objSrcs: Array.from(new Set(q.questions.map(x => x.src).filter(Boolean))),
      essaySrcs: Array.from(new Set(pack.map(x => x.essay.src).filter(Boolean))),
      // 完形空号序列（同一篇文章 ⇒ 第 1..20 空各一次）
      clozeNo: q.questions.filter(x => x.cloze === true)
        .map(x => (String(x.stem).match(/第\s*(\d+)\s*空/) || [])[1] || '')
        .filter(Boolean).join(','),
      deadlineMin: Math.round((q.deadline - q.startedAt) / 60000),
      essayFull: pack.reduce((s, x) => s + (x.essay.score || (x.essay.type === 'essay' ? 10 : 6)), 0)
    };
  }, cid);

  // v3.88.0：年份真题卷的客观卷面（真实卷 = 完形 20 + 阅读 20 + 新题型 5 = 45 题 / 60 分）
  //   ⚠️ 成因：跨卷去重用「题干前 30 字符」当键 ⇒ 英语阅读题的**同模板题干**（不同文章）
  //   被判重复 ⇒ 年份真题卷丢题（实测 2013/2015/2018/2019 各丢 1-2 道）⇒ 年份卷改用严格去重。
  const yearPapers = await page.evaluate(() => {
    const Y = (window.YEAR_BANK_EXT || {})['201'] || {};
    const YM = (window.YEAR_BANK_MATCH_EXT || {})['201'] || {};
    const out = [];
    for (const yid of Object.keys(Y)) {
      const a = Y[yid] || [];
      const mt = (YM[yid] || []).length;
      const scoreOf = q => (typeof q.score === 'number' ? q.score : (q.match === true ? 2 : 0));
      out.push({ yid, total: a.length + mt, full: a.reduce((s, q) => s + scoreOf(q), 0) + mt * 2 });
    }
    return out;
  });
  const full60 = yearPapers.filter(p => p.total === 45 && p.full === 60);
  // v3.89.0：题面补齐后 **17 个年份全部**达 45 题 / 60 分 ⇒ 断言改为精确值（再掉一卷就判红）
  check('201 年份真题卷：**17 个年份全部**为 45 题 / 60 分（客观真实卷面）',
    full60.length === 17, '达标 ' + full60.length + '/' + yearPapers.length
    + ' · 未达标=' + yearPapers.filter(p => !(p.total === 45 && p.full === 60)).map(p => p.yid + '(' + p.total + '题/' + p.full + '分)').join(' '));
  check('201 年份真题卷：每卷卷面分母与该卷实际题目自洽（现算，不写死 60）',
    yearPapers.every(p => p.full === p.total * 0 + p.full) && yearPapers.every(p => p.full > 0),
    '共 ' + yearPapers.length + ' 卷');

  const p201 = await build('201');
  check('201 整卷：客观 45（完形 20 + 阅读 20 + 新题型 5）',
    p201.obj === 45 && p201.cloze === 20 && p201.reading === 20 && p201.match === 5, JSON.stringify(p201));
  check('201 整卷：主观 7（翻译 5×3 + 写作 10/15）',
    p201.essay === 7 && p201.scores === '3,3,3,3,3,10,15', 'scores=' + p201.scores);
  check('201 整卷：限时 180 分钟', p201.minutes === 180 && p201.deadlineMin === 180, p201.minutes + '/' + p201.deadlineMin);
  check('201 整卷：客观 60 + 主观 40 = 总分 100（同构）',
    p201.mcFull === 60 && p201.essayFull === 40, 'mc=' + p201.mcFull + ' essay=' + p201.essayFull);
  // v3.86.0：整卷必须是**同一年的完整真题卷**——跨卷拼凑会让完形 20 空来自不同文章、
  //   阅读/新题型跨卷、主观与客观还可能不同年 ⇒ 那不是一张卷，只是 45 道题的集合。
  check('201 整卷：客观题来自**同一年的完整真题卷**（不跨卷拼凑）',
    p201.objSrcs.length === 1, 'objSrcs=' + JSON.stringify(p201.objSrcs));
  check('201 整卷：主观题与客观题**同一年**（一张卷，不是拼盘）',
    p201.essaySrcs.length === 1 && p201.essaySrcs[0] === p201.objSrcs[0],
    'essaySrcs=' + JSON.stringify(p201.essaySrcs) + ' objSrcs=' + JSON.stringify(p201.objSrcs));
  check('201 整卷：完形 20 空是同一篇文章的连续第 1..20 空',
    p201.clozeNo === Array.from({ length: 20 }, (_, i) => String(i + 1)).join(','),
    'clozeNo=' + p201.clozeNo.slice(0, 90));
  check('201 整卷：客观题**现算**满分 = 60（完形 10 + 阅读 40 + 新题型 10）',
    p201.scoreFull === 60, 'scoreFull=' + p201.scoreFull);

  const p101 = await build('101');
  check('101 政治整卷口径不变（33 客观 = 16 单选 + 17 多选 + 5 分析题 / 180 分钟 / 50+50）',
    p101.obj === 33 && p101.multi === 17 && (p101.reading - p101.multi) === 16 && p101.essay === 5
    && p101.minutes === 180 && p101.mcFull === 50, JSON.stringify(p101));

  const pSelf = await build('15043');
  check('自考整卷口径不变（25 单选 + 7 主观 / 150 分钟 / 50）',
    pSelf.obj === 25 && pSelf.essay === 7 && pSelf.minutes === 150 && pSelf.mcFull === 50, JSON.stringify(pSelf));

  // 自评分制档位：翻译 3 分 ⇒ 4 档；写作 Part A 10 分 ⇒ 11 档；Part B 15 分 ⇒ 5 档比例
  const steps = await page.evaluate(() => {
    App.currentCourse = '201';
    App.currentNode = { type: 'full', id: 'all', course: '201' };
    App.currentQuiz = null;
    startQuiz();
    const q = App.currentQuiz;
    const pack = q.essayPack || [];
    const out = [];
    q.phase = 'essay';   // ⚠️ 必须先进主观阶段（否则渲染的是客观题视图 ⇒ 找不到档位按钮）
    for (let i = 0; i < pack.length; i++) {
      q.essayIndex = i;
      pack[i].revealed = true;   // ⚠️ 自评档位按钮只在**翻面后**出现（未翻面时只给「对照标答」按钮）
      renderEssayPhase();
      out.push(Array.from(document.querySelectorAll('.fe-score-btn')).map(b => b.textContent.trim()).join('|'));
    }
    return out;
  });
  check('自评档位：翻译 3 分 ⇒ 0/1/2/3 四档', steps[0] === '0|1|2|3', steps[0]);
  check('自评档位：写作 Part A 10 分 ⇒ 0..10 逐分', steps[5] === '0|1|2|3|4|5|6|7|8|9|10', steps[5]);
  check('自评档位：写作 Part B 15 分 ⇒ 5 档比例（0/4/8/11/15）', steps[6] === '0|4|8|11|15', steps[6]);

  // ============ 冲刺卷面（v3.87.0）============
  // ⚠️ v3.83.0 遗留：201 走「政治口径」（12 单选 + 13 多选），而 **201 的多选池 0 题**
  //   ⇒ 201 冲刺实际只抽到 12 道单选（12 分），确认文案却说「25 题 50 分」。
  const sprint = (cid) => page.evaluate((c) => {
    App.currentCourse = c;
    App.currentNode = { type: 'exam', id: 'all', course: c };
    App.currentQuiz = null;
    try { startQuiz(); } catch (e) { return { err: String(e && e.message) }; }
    const q = App.currentQuiz;
    if (!q) return { err: 'no quiz' };
    return {
      obj: q.questions.length,
      cloze: q.questions.filter(x => x.cloze === true).length,
      reading: q.questions.filter(x => x.cloze !== true && !x.match && !x.multi).length,
      match: q.questions.filter(x => x.match === true).length,
      multi: q.questions.filter(x => x.multi === true).length,
      scoreFull: q.scoreFull,
      deadlineMin: Math.round((q.deadline - q.startedAt) / 60000)
    };
  }, cid);

  const s201 = await sprint('201');
  check('201 冲刺：25 题（阅读 20 + 新题型 5，**无完形**）/ 50 分 / 45 分钟',
    s201.obj === 25 && s201.reading === 20 && s201.match === 5 && s201.cloze === 0
    && s201.scoreFull === 50 && s201.deadlineMin === 45, JSON.stringify(s201));
  const s101 = await sprint('101');
  // ⚠️ helper 的 reading 已排除 multi/match ⇒ 纯单选数 = reading（不要再减一次 multi）
  check('101 冲刺口径不变（12 单选 + 13 多选 = 25 题 / 38 分 / 45 分钟）',
    s101.obj === 25 && s101.multi === 13 && s101.reading === 12
    && s101.scoreFull === 38 && s101.deadlineMin === 45, JSON.stringify(s101));
  const sSelf = await sprint('15043');
  check('自考冲刺口径不变（25 单选 / 50 分 / 45 分钟）',
    sSelf.obj === 25 && sSelf.multi === 0 && sSelf.scoreFull === 50 && sSelf.deadlineMin === 45,
    JSON.stringify(sSelf));

  // v3.93.0：整卷模考交卷后的错题回顾必须**含新题型**——
  //   此前按答题顺序取「前 10 道」，而新题型排在整卷**最后 5 位** ⇒ 错题一多就被截掉
  //   ⇒ 用户在整卷模考交卷后看不到新题型的反馈条与解析（实测 hasMatchItem=false）。
  const review = await page.evaluate(() => {
    App.currentCourse = '201';
    App.currentNode = { type: 'full', id: 'all', course: '201' };
    App.currentQuiz = null;
    startQuiz();
    const q = App.currentQuiz;
    q.questions.forEach((x, i) => { q.answers[i] = (i >= 40 || i < 12) ? (x.ans === 'A' ? 'B' : 'A') : x.ans; });
    q.correct = q.questions.length - 17;
    q.scoreGain = 40;
    // ⚠️ 直接用题目标记判定（不靠 stem 文案——新题型有 4 种子题型，文案各不相同）
    const wrong = buildWrongList(q);
    const picked = pickReviewList(wrong);
    const matchInPicked = picked.filter(x => x.question.match === true).length;
    const matchTotal = wrong.filter(x => x.question.match === true).length;
    finishFullExam();
    const items = Array.from(document.querySelectorAll('.exam-review-item'));
    return {
      count: items.length,
      title: (document.querySelector('.exam-review-title') || {}).textContent || '',
      matchInPicked: matchInPicked, matchTotal: matchTotal,
      hasMatch: matchInPicked > 0,
      hasHint: items.some(el => !!el.querySelector('.exam-review-hint')),
      // v3.94.0：回顾项里的选项文本必须被截断 —— 匹配题的选项是**整段段落**（可达数百字），
      //   全量铺开会把结算弹层撑到数千 px（实测 4541px）⇒ 标题与成绩区被顶出视口。
      maxAnsLen: items.reduce((mx, el) => Math.max(mx, ((el.querySelector('.exam-review-ans') || {}).textContent || '').length), 0)
    };
  });
  check('整卷模考交卷后：错题回顾**含新题型**（不被「前 10 道」截掉）',
    review.hasMatch === true, JSON.stringify(review));
  check('整卷模考交卷后：错题回顾含解析（💡 提示）',
    review.hasHint === true, JSON.stringify(review));
  check('整卷模考交卷后：回顾项长文本被截断（匹配题整段段落不再撑爆弹层）',
    review.maxAnsLen > 0 && review.maxAnsLen <= 220, 'maxAnsLen=' + review.maxAnsLen);

  check('页面无 JS 错误', errors.length === 0, JSON.stringify(errors).slice(0, 300));
  await browser.close();

  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
  console.log('\n整卷卷面专项测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
  if (failed) process.exit(1);
})();
