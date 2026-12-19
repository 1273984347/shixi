/**
 * 时习 · 808 资料型科目专项回归（v3.96.0）
 *
 * 覆盖三件事（每组都构造旧实现会红、新实现应绿的负向用例）：
 *   A. 单选接入：60 道入库 / 全部有答案（不破「无答案题为 0」底线）/
 *      5 选项题（答案 E）在池内 / 归入 3 个新单选节点 / 不可达题 = 0；
 *   B. 主观题分值真实化：31 道带 score ∈ {5,10,30}（去重后）/
 *      无 score 的题不得出现 score:undefined 键 / 答案正文未被改写；
 *   C. 卷面：808 整卷 20+6+4+2 = 32 题 / 客观满分 20（单选 1 分）/
 *      主观分值取题目自带 score / 冲刺 20 题 20 分。
 *
 * 用法：node tests/lecture-single-test.js
 */
const fs = require('fs');
const path = require('path');
const { launchApp } = require('./common');

const REPO = path.join(__dirname, '..');
const { courseDir, DATA_ROOT } = require(path.join(REPO, 'lib', 'paths'));
if (DATA_ROOT === 'sample') {
  console.log('lecture-single-test: SKIP（minimal sample 样例快照不含 808 艺术史综合数据；私有仓 资料/ 下全量运行）');
  process.exit(0);
}
let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 读 bank-ext.js（应用侧真实产物：节点归属在这里算，不在 parsed_bank.json）
// T-38 P1：产物已池化（window.__SHIXI_BANK_POOLED + 尾部解码器重建 window.*）⇒
//   文本括号配对解析不再适用，改为 vm 沙箱执行（与浏览器加载路径同源）
const vm = require('vm');
function readBankExt() {
  const win = { console };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(fs.readFileSync(path.join(REPO, 'bank-ext.js'), 'utf8'), win, { filename: 'bank-ext.js' });
  return win.BANK_EXT;
}

// ============ A/B 层（纯 Node，读产物）============
const bank = JSON.parse(fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8'));
const S808 = bank.single['808'] || [];
const E808 = bank.essays['808'] || [];
const S808_EXT = readBankExt();

check('A1: 808 单选入库 60 道', S808.length === 60, 'got=' + S808.length);
check('A1b: 808 单选全部有答案（不破「无答案题为 0」底线）',
  S808.length > 0 && S808.every(q => !!q.ans), '有答案=' + S808.filter(q => q.ans).length);
const optLens = {};
S808.forEach(q => { optLens[q.opts.length] = (optLens[q.opts.length] || 0) + 1; });
check('A2: 5 选项题（答案 E「以上都是四王」）在池内',
  S808.some(q => q.opts.length === 5 && q.ans === 'E'),
  '选项数分布=' + JSON.stringify(optLens));
const nodeIds = require(path.join(REPO, 'data', 'node-map.json')).courses['808'].map(n => n.id);
const extNodes = Object.keys((S808_EXT['808'] || {}).knowledge || {});
check('A3: 808 单选不可达题 = 0（nodeId 全在知识树节点内）',
  S808.length > 0 && extNodes.length > 0 && extNodes.every(n => nodeIds.indexOf(n) >= 0),
  '越界=' + extNodes.filter(n => nodeIds.indexOf(n) < 0).join(',') + ' 节点=' + extNodes.join(','));
check('A4: 3 个新单选节点各自非空（无空节点）',
  ['single-cn-art', 'single-western-art', 'single-aesthetics'].every(n =>
    ((S808_EXT['808'] || {}).knowledge || {})[n] && S808_EXT['808'].knowledge[n].length > 0),
  JSON.stringify(Object.fromEntries(extNodes.map(n => [n, (S808_EXT['808'].knowledge[n] || []).length]))));

// ============ E. 专抽器边界（纯 Node，负向构造）============
//   专抽器是 **Node 侧**模块（lib/lecture-single.js），浏览器里没有 ⇒ 这里直接 require。
const { parseLectureSingles } = require(path.join(REPO, 'lib', 'lecture-single.js'));
const mkPaper = (opts, ansLine, qmark) => [
  '## 一、单项选择题（本大题共 1 小题）', '',
  (qmark || '1.') + ' Question stem here now?（ ）',
  opts.join(' '), '',
  '## 一、单项选择题（每小题 1 分，共 1 分）', '', ansLine
].join('\n');
const p4 = parseLectureSingles(mkPaper(['A. a', 'B. b', 'C. c', 'D. d'], '1. A'), 'f');
const p8 = parseLectureSingles(mkPaper(['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h'], '1. H'), 'f');
const p3 = parseLectureSingles(mkPaper(['A. a', 'B. b', 'C. c'], '1. A'), 'f');
const p9 = parseLectureSingles(mkPaper(['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h', 'I. i'], '1. I'), 'f');
const pDun = parseLectureSingles(mkPaper(['A. a', 'B. b', 'C. c', 'D. d'], '1. A', '1、'), 'f');
check('E1: 专抽器正常抽取（4 选项 / 8 选项各入池 1 道）',
  p4.single.length === 1 && p8.single.length === 1 && p8.single[0].opts.length === 8 && p8.single[0].ans === 'H',
  'p4=' + p4.single.length + ' p8=' + p8.single.length + '/' + (p8.single[0] || {}).opts.length);
check('E2: 专抽器**拒收少于 4 选项**的题（不可判分）', p3.single.length === 0, '入池=' + p3.single.length);
check('E3: 专抽器**剔除超上限（9 选项）**的题（答案落在选项外）',
  p9.single.length === 0 && p9.skippedNoAns === 1, '入池=' + p9.single.length + ' 剔除=' + p9.skippedNoAns);
check('E4: 专抽器**只认点号题号**（顿号不识别 —— 已知边界，真实 808 源文件全用点号）',
  pDun.single.length === 0, '入池=' + pDun.single.length);
// E5: 选项**正文里含 'X. ' 形态**时不得误切（字母连续性守卫）——
//   'A. 某书 B. 另一说' 的 B 是正文内容，不是下一个选项 ⇒ 选项数必须仍是 4。
const pTricky = parseLectureSingles(mkPaper(['A. 某书 B. 另一说', 'B. 乙', 'C. 丙', 'D. 丁'], '1. A'), 'f');
check('E5: 选项正文含 "X. " 形态时**不误切**（字母必须连续递增）',
  pTricky.single.length === 1 && pTricky.single[0].opts.length === 4,
  '入池=' + pTricky.single.length + ' 选项=' + (pTricky.single[0] ? pTricky.single[0].opts.length : 0) +
  ' ' + JSON.stringify(pTricky.single[0] ? pTricky.single[0].opts : null));
// E6: 选项正文含大写 A–H 字母时不得整题被丢（旧式 [^A-H]+? 会丢）
const pUpper = parseLectureSingles(mkPaper(['A. 彩陶', 'B. 巴洛克 Baroque', 'C. 拜占庭 Byzantine', 'D. 达·芬奇 Da Vinci'], '1. C'), 'f');
check('E6: 选项正文含大写 A–H 字母时**不丢题**（旧式 [^A-H] 会整题丢弃）',
  pUpper.single.length === 1 && pUpper.single[0].opts.length === 4,
  '入池=' + pUpper.single.length + ' 选项=' + (pUpper.single[0] ? pUpper.single[0].opts.length : 0));

const withScore = E808.filter(e => typeof e.score === 'number');
const scoreDist = {};
withScore.forEach(e => { scoreDist[e.score] = (scoreDist[e.score] || 0) + 1; });
check('B5: 808 主观题带 score 的数量与分布正确（31 道：5x17 / 10x10 / 30x4）',
  withScore.length === 31 && scoreDist[5] === 17 && scoreDist[10] === 10 && scoreDist[30] === 4,
  '带 score=' + withScore.length + ' 分布=' + JSON.stringify(scoreDist));
check('B5b: 无 score 的题不得出现 score:undefined 键（污染字段集合断言）',
  E808.filter(e => 'score' in e && e.score === undefined).length === 0,
  '越界=' + E808.filter(e => 'score' in e && e.score === undefined).length);
const SCORE_IN_ANSWER_RE = new RegExp('（' + '[0-9]+(?:\\.[0-9]+)?' + '分）');
const badAnswer = E808.filter(e => e.answer && SCORE_IN_ANSWER_RE.test(e.answer.slice(0, 40)));
check('B6: 答案正文含得分点拆解（未被误吞）',
  badAnswer.length > 0, '含得分点拆解的题=' + badAnswer.length);
// ⚠️ v3.96.0（盲审 F10）：B6 名为「答案正文未被改写」，实际只验「仍有得分点括注」⇒
//   **测不出 F1 的 26 道答案被替换**（盲审实测 F1 发生时 B6 仍绿）⇒ 补一条**强断言**：
//   每道题的答案正文必须**逐字出现在其 src 源文件里**（答案只能来自源文件，不得被改写/拼接）。
const SRC_ROOT = path.join(REPO, courseDir('808'));
const srcTextCache = {};
const srcTextOf = (src) => {
  if (srcTextCache[src] === undefined) {
    const p = path.join(SRC_ROOT, src);
    srcTextCache[src] = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  }
  return srcTextCache[src];
};
const notInSource = E808.filter(e => {
  const t = srcTextOf(e.src || '');
  if (!t) return true;
  // 答案正文里的空白可能因解析被规范化 ⇒ 比对时去掉所有空白
  const norm = s => String(s || '').replace(/\s/g, '');
  return norm(t).indexOf(norm(e.answer)) < 0;
});
check('B6b: 808 每道题的答案正文**逐字来自其源文件**（防拼接/凭空生成）',
  notInSource.length === 0, '不匹配=' + notInSource.length + (notInSource[0] ? ' 例:' + notInSource[0].stem.slice(0, 20) : ''));
// ⚠️ v3.96.0（三轮盲审线索）：B6b **抓不住**「答案被更短的同题副本替换」（盲审 F1）——
//   因为被换上的那份答案**同样逐字来自某个源文件** ⇒ B6b 仍绿。
//   ⇒ 补**精确判据 B6c**：808 每道题的答案正文必须等于「该题在所有源文件副本中的**最长者**」——
//   这正是 dedupe 合并口径要保证的性质（择一不得让内容退化）。
const { scanCourseEssays } = require(path.join(REPO, 'lib', 'lecture-essays.js'));
const allCopies = scanCourseEssays(path.join(REPO, courseDir('808'))).essays;
const longestByStem = new Map();
for (const c of allCopies) {
  const cur = longestByStem.get(c.stem);
  if (!cur || (c.answer || '').length > (cur.answer || '').length) longestByStem.set(c.stem, c);
}
const degraded = E808.filter(e => {
  const best = longestByStem.get(e.stem);
  if (!best) return false;                     // 副本集合里没有这道题 ⇒ 不判定
  return (e.answer || '').length < (best.answer || '').length;
});
check('B6c: 808 每道题的答案正文是**该题所有副本中最长的一份**（择一不得让内容退化）',
  degraded.length === 0, '退化=' + degraded.length + (degraded[0] ? ' 例:' + degraded[0].stem.slice(0, 18) : ''));

// ============ C 层（应用层，Playwright）============
(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });
  await page.waitForFunction(() => typeof App !== 'undefined' && typeof KNOWLEDGE_TREE !== 'undefined', null, { timeout: 20000 });

  const c = await page.evaluate(() => {
    const out = {};
    out.score808 = questionScore({ stem: 'x', opts: ['A. a'], ans: 'A' }, '808');
    out.score15043 = questionScore({ stem: 'x', opts: ['A. a'], ans: 'A' }, '15043');
    out.examChip = examPaperDesc('808').chip;
    out.fullChip = fullExamPaperDesc('808').chip;
    App.currentCourse = '808';
    App.currentNode = { course: '808', type: 'full', id: 'all' };
    App.currentQuiz = null;
    App.viewBeforeSession = null;
    startQuiz();
    // ⚠️ pack 在 startQuiz 末尾会**移交到 quiz 对象**并清掉挂载点（防残留，见 13-view-plan.js
    //   `if (mode === "full") delete App.fullEssayPack;`）⇒ 必须读 quiz.essayPack。
    const pack = (App.currentQuiz && App.currentQuiz.essayPack) || [];
    out.fullQ = App.currentQuiz ? App.currentQuiz.questions.length : 0;
    out.fullMcFull = App.examMcFull;
    out.fullMinutes = App.examMinutes;
    out.fullEssay = pack.length;
    out.fullPackOnQuiz = (App.currentQuiz && App.currentQuiz.essayPack) ? App.currentQuiz.essayPack.length : -1;
    const sc = {};
    pack.forEach(p => { const v = p.essay && p.essay.score; if (typeof v === 'number') sc[v] = (sc[v] || 0) + 1; });
    out.fullScoreDist = JSON.stringify(sc);
    out.fullNodes = JSON.stringify(Array.from(new Set(pack.map(p => p.essay && p.essay.nodeId))));
    App.currentNode = { course: '808', type: 'exam', id: 'all' };
    App.currentQuiz = null;
    startQuiz();
    out.examQ = App.currentQuiz ? App.currentQuiz.questions.length : 0;
    out.examScoreFull = App.currentQuiz ? App.currentQuiz.questions.reduce((s, q) => s + questionScore(q, '808'), 0) : 0;
    // M1: 集合判分对 E~H 的区分
    out.lettersEq_AE_A = lettersEq('AE', 'A');
    out.lettersEq_AE_AE = lettersEq('AE', 'AE');
    // M2: order 长度不匹配时必须放弃重排
    const src8 = { stem: 'x', opts: ['A. a','B. b','C. c','D. d','E. e','F. f','G. g','H. h'], ans: 'H' };
    const short = shuffleOptionsWithOrder(src8, [0, 1, 2, 3]);
    out.shortOrderOpts = short.opts.length;
    out.shortOrderAns = String(short.ans);
    return out;
  });

  check('C1: 808 单选分值 = 1 分（真实卷面，非自考默认 2 分）',
    c.score808 === 1 && c.score15043 === 2, '808=' + c.score808 + ' 15043=' + c.score15043);
  check('C2: 808 卷面说明是专属口径（冲刺 20 题 / 整卷 20+6+4+2）',
    c.examChip.indexOf('20 题') >= 0 && c.fullChip.indexOf('20 单选') >= 0,
    c.examChip + ' | ' + c.fullChip);
  check('C3: 808 整卷组出 20 单选 + 12 主观题 = 32 题',
    c.fullQ === 20 && c.fullEssay === 12, '客观=' + c.fullQ + ' 主观=' + c.fullEssay);
  check('C3b: 808 整卷客观题满分 = 20（20x1），限时 150 分钟',
    c.fullMcFull === 20 && c.fullMinutes === 150, 'mcFull=' + c.fullMcFull + ' min=' + c.fullMinutes);
  check('C3c: 808 整卷主观题分值取题目自带 score（含 5/10/30）',
    /5/.test(c.fullScoreDist) && /10/.test(c.fullScoreDist) && /30/.test(c.fullScoreDist),
    c.fullScoreDist);
  check('C3d: 808 整卷主观题按节点取（名词/简答/论述三类齐备）',
    c.fullNodes.indexOf('terms') >= 0 && c.fullNodes.indexOf('essays') >= 0 && c.fullNodes.indexOf('discussions') >= 0,
    c.fullNodes);
  // ---- 变异守卫：这两条专门盯住「改回旧行为会变红」的关键机制 ----
  // M1: lettersEq 的字母表必须是 A~H —— 若退回 A~D，多选答案里的 E~H 会被过滤掉 ⇒
  //   「只选 A」也会被判为答对（实测 lettersEq('AE','A') 在旧口径下为 true）。
  check('M1: 集合判分认 E~H（只选 A 不得判为答对多选题）',
    c.lettersEq_AE_A === false && c.lettersEq_AE_AE === true,
    'lettersEq(AE,A)=' + c.lettersEq_AE_A + ' lettersEq(AE,AE)=' + c.lettersEq_AE_AE);
  // M2: 乱序 order 长度不匹配时**必须放弃重排** —— 旧实现会静默截短选项并把答案变成字符串 "undefined"
  check('M2: order 长度与选项数不符 ⇒ 放弃重排（不截短选项、答案不丢）',
    c.shortOrderOpts === 8 && c.shortOrderAns === 'H',
    'opts=' + c.shortOrderOpts + ' ans=' + c.shortOrderAns);

  // ---- F. 结算页明细分母（盲审 F2：旧口径写死 论述10/简答6 ⇒ 显示「自评 30/10」）----
  const f2 = await page.evaluate(() => {
    // 真实跑一次 808 整卷的结算渲染，读明细里的每题分母
    App.currentCourse = '808';
    App.currentNode = { course: '808', type: 'full', id: 'all' };
    App.currentQuiz = null; App.viewBeforeSession = null;
    startQuiz();
    const pack = (App.currentQuiz && App.currentQuiz.essayPack) || [];
    // 给每题打上自评分（= 满分），渲染结算页
    pack.forEach(x => { x.selfScore = x.essay.score || (x.essay.type === 'essay' ? 10 : 6); });
    App.currentQuiz.essayPack = pack;
    App.currentQuiz.correct = 0;
    App.currentQuiz.scoreGain = 0;
    App.currentQuiz.scoreFull = 20;
    App.currentQuiz.answers = (App.currentQuiz.questions || []).map(() => 'A');
    try { finishFullExam(); } catch (e) { return { err: String(e && e.message) }; }
    const items = Array.from(document.querySelectorAll('.fe-report-item summary'))
      .map(s => s.textContent.replace(/\s+/g, ' ').trim());
    return { items, count: items.length };
  });
  check('F2: 结算明细分母取**题目自带分值**（5/10/30，不写死 6/10）',
    f2.count > 0 && f2.items.every(t => !/自评\s*\d+\/(6|10)\b/.test(t) || /\/(5|10|30)/.test(t)) &&
    f2.items.some(t => /\/30/.test(t)) && !f2.items.some(t => /\/6\b/.test(t)),
    JSON.stringify(f2.items).slice(0, 300));

  check('C4: 808 冲刺组出 20 题、满分 20',
    c.examQ === 20 && c.examScoreFull === 20, '题=' + c.examQ + ' 分=' + c.examScoreFull);

  // ---- D. 808 单选进错题本：5 选项 + 答案 E 必须**完整存活**（净化不得丢）----
  const d = await page.evaluate(() => {
    Store.data.wrongBook = { '808': {} };
    Store.data.wrongBook['808']['fp1'] = {
      stem: '清代四王不包括以下哪位画家？',
      opts: ['A. 王时敏', 'B. 王鉴', 'C. 王翚', 'D. 王原祁', 'E. 以上都是四王'],
      ans: 'E', hint: '', box: 1, due: Date.now() + 86400000, wrongTimes: 1, createdAt: Date.now()
    };
    const before = Object.keys(Store.data.wrongBook['808']).length;
    Store._sanitizeImported();
    const e = Store.data.wrongBook['808']['fp1'];
    return { before, after: Object.keys(Store.data.wrongBook['808']).length, ans: e && e.ans, optsLen: e && e.opts.length };
  });
  check('D1: 5 选项答案 E 的错题净化后完整存活（不被丢弃）',
    d.before === 1 && d.after === 1 && d.ans === 'E' && d.optsLen === 5, JSON.stringify(d));

  check('页面无 JS 错误', errors.length === 0, JSON.stringify(errors).slice(0, 300));
  await browser.close();

  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
  console.log('\n808 资料型科目专项测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
  if (failed) process.exit(1);
})();