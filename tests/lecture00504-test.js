/**
 * 时习 · 00504 艺术概论专项测试（v3.97.0 新增）
 *
 * 覆盖（设计文档 docs/superpowers/specs/2026-11-25-00504-艺术概论接入设计.md §5）：
 *   A. 解析/产物层：三池入库与有答案 / 选项与答案落位 / 填空候选去重 / 主观分值 /
 *      节点可达 / **存量零误杀**（硬编码基准，不依赖 git）/ 年份卷完整性 / 专抽器负向边界
 *   B. 应用层（Playwright）：知识树 18 节点 / 冲刺 27 题 48 分 / 整卷 33 题 100 分 /
 *      同年真题卷 / 填空选词判分与答案词回显 / 无 JS 错误
 *
 * 用法：node tests/lecture00504-test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { launchApp } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
if (DATA_ROOT === 'sample') {
  console.log('lecture00504-test: SKIP（minimal sample 样例快照不含 00504 艺术概论数据；私有仓 资料/ 下全量运行）');
  process.exit(0);
}

const REPO = path.join(__dirname, '..');
let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name: name, ok: !!cond, detail: detail });
  if (!cond) failed++;
}

// ---------- 读产物 ----------
const bank = JSON.parse(fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8'));
const win = { window: {} };
vm.createContext(win);
vm.runInContext(fs.readFileSync(path.join(REPO, 'bank-ext.js'), 'utf8'), win);
const W = win.window;
const nodeMap = JSON.parse(fs.readFileSync(path.join(REPO, 'data', 'node-map.json'), 'utf8'));

const S = bank.single['00504'] || [];
const M = bank.multi['00504'] || [];
const C = bank.cloze['00504'] || [];
const E = bank.essays['00504'] || [];
const NODES = (nodeMap.courses['00504'] || []).map(n => n.id);
const lettersOf = opts => (opts || []).map(o => String(o).charAt(0)).join('');
const wordOf = opt => String(opt).replace(/^[A-H][.、.]\s*/, '').trim();

// ============ A 层（纯 Node）============
check('A1: 00504 三池入库（单选 117 / 多选 55 / 填空选词 98 / 主观 74）',
  S.length === 117 && M.length === 55 && C.length === 98 && E.length === 74,
  'single=' + S.length + ' multi=' + M.length + ' cloze=' + C.length + ' essays=' + E.length);
check('A2: 三池全部有答案（不破「无答案题为 0」底线）',
  S.every(q => q.ans) && M.every(q => q.ans) && C.every(q => q.ans),
  '缺答案=' + (S.filter(q => !q.ans).length + M.filter(q => !q.ans).length + C.filter(q => !q.ans).length));
check('A3: 单选选项 >=4 且答案字母落在选项内',
  S.every(q => (q.opts || []).length >= 4 && lettersOf(q.opts).indexOf(q.ans) >= 0),
  '违例=' + S.filter(q => (q.opts || []).length < 4 || lettersOf(q.opts).indexOf(q.ans) < 0).length);
const badMulti = M.filter(q => !q.ans || q.ans.length < 2 || !q.ans.split('').every(ch => lettersOf(q.opts).indexOf(ch) >= 0));
check('A4: 多选答案是多字母串且全部字母落在选项内（5 选项 A-E）',
  M.length > 0 && badMulti.length === 0,
  '违例=' + badMulti.length + ' 选项数分布=' + JSON.stringify(M.reduce((a, q) => { a[q.opts.length] = (a[q.opts.length] || 0) + 1; return a; }, {})));
const dupCloze = C.filter(q => {
  const words = (q.opts || []).map(wordOf);
  return words.length !== 4 || new Set(words).size !== 4;
});
check('A5: 填空选词恰 4 候选、答案在候选内、候选词互不重复（重复即两个正确项）',
  C.length > 0 && dupCloze.length === 0 && C.every(q => lettersOf(q.opts).indexOf(q.ans) >= 0),
  '违例=' + dupCloze.length + ' 答案越界=' + C.filter(q => lettersOf(q.opts).indexOf(q.ans) < 0).length);
const shortE = E.filter(e => !e.answer || e.answer.replace(/\s/g, '').length < 20);
const scoreDist = E.reduce((a, e) => { const k = String(e.score); a[k] = (a[k] || 0) + 1; return a; }, {});
check('A6: 主观题答案非空且 >=20 字；分值属于 {7,12}（00504 真实卷面）',
  shortE.length === 0 && Object.keys(scoreDist).every(k => k === '7' || k === '12'),
  '过短=' + shortE.length + ' 分值分布=' + JSON.stringify(scoreDist));

// 节点分布：客观三池 + 主观池
const nodeCount = {};
for (const ext of [W.BANK_EXT['00504'], W.BANK_MULTI_EXT['00504'], W.BANK_CLOZE_EXT['00504']]) {
  for (const n of Object.keys((ext && ext.knowledge) || {})) {
    nodeCount[n] = (nodeCount[n] || 0) + ext.knowledge[n].length;
  }
}
for (const e2 of E) nodeCount[e2.nodeId] = (nodeCount[e2.nodeId] || 0) + 1;
const outOfTree = Object.keys(nodeCount).filter(n => NODES.indexOf(n) < 0);
const emptyNodes = NODES.filter(n => !nodeCount[n]);
check('A7: 节点可达 —— 三池与主观的节点全在 18 节点内，且 18 节点各自非空',
  outOfTree.length === 0 && emptyNodes.length === 0 && NODES.length === 18,
  '越界=' + outOfTree.join(',') + ' 空节点=' + emptyNodes.join(',') + ' 节点数=' + NODES.length
  + ' 分布=' + JSON.stringify(nodeCount));

// A8：存量零误杀（**硬编码基准**——不用 git 比对：提交后 HEAD 即新产物，git 口径会恒真/恒假）
const BASE = {
  '101':   { single: 504, single_h: 'f5919376f456', multi: 399, multi_h: '128777e3d4f0', essays: 88, essays_h: 'a7a5dadebb46' },
  // v4.0.9（T-26）：201 的 single 哈希更新 —— 2020 卷**第 11 空答案改判**（bound → likely）。
  //   改判依据（单一权威原卷）：新东方在线《2020年英语一真题及答案》的 20 空选项表与本地**逐字一致**
  //   （A. insufficient / B. bound / C. likely / D. slow）+ 懒笔记《2020年考研英语一完形填空》
  //   （同一份原卷的正文 + 逐空解析 + 答案序列，11 = likely）⇒ 两来源**同源互证**；
  //   语义依据：本地正文「the compound is __11__ to cause cancer **but** have no hard scientific proof」
  //   ⇒ 后半句「无确凿证据」限定 ⇒ 只能是「有可能」(likely)，be bound to（必然）与该限定矛盾。
  //   逐题核实：**651 道题量不变、650 道逐字相同、恰好 1 道有差异**（下标 521 = 2020 卷第 11 空，
  //   变化字段仅 ans + hint）⇒ 属修正非回归。
  '201':   { single: 651, single_h: '7801d68f6b1b', multi: 0, multi_h: '4f53cda18c2b', essays: 119, essays_h: '2112df0fa62a' },
  '808':   { single: 60, single_h: '9f2aba6baab2', multi: 0, multi_h: '4f53cda18c2b', essays: 152, essays_h: 'ea263ab8b2ae' },
  '15040': { single: 329, single_h: 'd15f7f1f4630', multi: 0, multi_h: '4f53cda18c2b', essays: 54, essays_h: '325b38e34de6' },
  '15043': { single: 379, single_h: '7e550092635e', multi: 0, multi_h: '4f53cda18c2b', essays: 174, essays_h: 'b780b584e0d1' },
  '15044': { single: 388, single_h: '86c983cd26e1', multi: 0, multi_h: '4f53cda18c2b', essays: 114, essays_h: 'a28c2cf88a5d' },
};
const drift = [];
for (const cid of Object.keys(BASE)) {
  for (const pool of ['single', 'multi', 'essays']) {
    // v4.0.5（T-22）：101 的 essays **题量合法 +1**（2010 年第 37 题本批才入库）
    //   ⇒ 「整体哈希 == 旧基准」的口径不再适用（合法的题量增长会被误判成存量漂移）
    //   ⇒ 该池改由 A8c 用**更强**口径守（旧 88 题逐字未动 + 新增恰好 1 道）。
    if (cid === '101' && pool === 'essays') continue;
    const arr = (bank[pool] && bank[pool][cid]) || [];
    // ⚠️ v4.0 · T-10：101 的材料分析题**新增**了 caseMeta 字段（材料 + 小问 + 采分点，来源=真题【踩分点】）。
    //   算哈希前**剥离该字段** ⇒ 本断言继续守它的原意（「除新增字段外，其余一字未动」= 存量零误杀），
    //   否则**合法的** caseMeta 附加会被误判成存量漂移而破红。
    //   ⚠️ 剥离后应与旧基准**逐字相同** ⇒ 若不，说明解析器还改了别的东西（那才是真漂移）。
    //
    // ⚠️ v4.2.0（F 档）：难度字段 `diff` 也**刻意变更**了（源 md 的【⭐~⭐⭐⭐⭐】→ 解析边界转成**数字等级** 1~5）。
    //   ⇒ 同款处理：算哈希前**一并剥离 diff** ⇒ 本断言守的原意（「除本次刻意变更的字段外，其余一字未动」）保持不变，
    //   且**比旧口径更强**（新增的 diff 数值正确性由 A8d 单独守）。
    const norm = arr.map(x => {
      if (x && typeof x === 'object') {
        const y = Object.assign({}, x);
        if (y.caseMeta) delete y.caseMeta;
        if ('diff' in y) delete y.diff;   // v4.2.0：难度字段本批刻意变更 ⇒ 剥离
        return y;
      }
      return x;
    });
    const h = crypto.createHash('sha256').update(JSON.stringify(norm)).digest('hex').slice(0, 12);
    if (arr.length !== BASE[cid][pool] || h !== BASE[cid][pool + '_h']) {
      drift.push(cid + '/' + pool + ' ' + arr.length + ' != ' + BASE[cid][pool] + ' 或 ' + h + ' != ' + BASE[cid][pool + '_h']);
    }
  }
}
check('A8: 存量零误杀 —— 其余 6 科目 + 101 客观两池：题量与内容哈希与基准逐字一致（101 的 caseMeta 与难度字段已剥离）',
  drift.length === 0, drift.join(' | '));

// A8d（v4.2.0 · F 档）：难度字段 `diff` 已从**星串**改为**数字等级**（用户拍板「连数据一起改数字难度」）
//   ⇒ 这里守它的**值域与语义**：只能是 0（无标注）或 1~5（星数），且**不得再出现 emoji 星串**。
//   ⚠️ 这条是本批新增的数据契约 —— A8 把 diff 剥离了 ⇒ diff 本身的正确性由本条单独守（不丢覆盖）。
{
  const bad = [];
  let withDiff = 0;
  for (const pool of ['single', 'multi', 'essays']) {
    const p = bank[pool];
    if (!p) continue;
    for (const cid of Object.keys(p)) {
      for (const q of (p[cid] || [])) {
        if (!q || typeof q !== 'object') continue;
        const d = q.diff;
        if (d === '' || d === undefined || d === null) continue;
        withDiff++;
        if (typeof d !== 'number' || !Number.isInteger(d) || d < 1 || d > 5) {
          bad.push(pool + '/' + cid + '/' + (q.qid || '?') + ' diff=' + JSON.stringify(d));
          if (bad.length >= 6) break;
        }
      }
      if (bad.length >= 6) break;
    }
    if (bad.length >= 6) break;
  }
  check('A8d: 难度字段已数字化（diff ∈ 1~5 整数，零 emoji 星串）',
    bad.length === 0 && withDiff > 0, '带难度题数=' + withDiff + ' 违规=' + bad.join(' | '));
}

// A8b：守住 101 的 caseMeta 覆盖本身（v4.0 · T-10 的产出不被静默丢失或走样）
const es101 = (bank.essays && bank.essays['101']) || [];
const withCase = es101.filter(x => x && x.caseMeta);
const caseShapeOk = withCase.every(x =>
  x.caseMeta && typeof x.caseMeta.material === 'string' && x.caseMeta.material.length > 0
  && Array.isArray(x.caseMeta.subQuestions) && x.caseMeta.subQuestions.length >= 2
  && x.caseMeta.subQuestions.every(sq => sq && typeof sq.score === 'number' && sq.score > 0
    && Array.isArray(sq.points) && sq.points.length > 0
    && sq.points.every(p => p && typeof p.key === 'string' && p.key.length > 0 && typeof p.score === 'number' && p.score > 0)
    // v4.0.5（T-23）：每小问的采分点分值之和 **必须等于** 该小问满分（零编造的最后一道对账）
    && sq.points.reduce((s, p) => s + p.score, 0) === sq.score));
check('A8b: 101 主观题的 caseMeta 覆盖 —— 数量与结构（材料 + ≥2 小问 + 每小问分值与采分点 + Σ分值==小问满分）',
  withCase.length === 65 && caseShapeOk, 'withCase=' + withCase.length + ' shapeOk=' + caseShapeOk);

// A8c（v4.0.5 · T-22）：101 主观题 —— 旧 88 题**一字未动**，且新增**恰好 1 道**
//   起因（实测根因）：2010 年第 37 题的材料含两个 md 表格 ⇒【答案】在第 20 个非空行
//   ⇒ 解析器 14 行扫描窗口扫不到 ⇒ 该题 stem 退化成占位串 ⇒ essayId 撞车被去重 ⇒ **整题从题库消失**。
//   修复后该题入库 ⇒ 题量 88 → 89 ⇒「整体哈希 == 旧基准」口径不再适用，改为**更强**的两条：
//   ① 剔除新增的那一道后，剩余 88 道（剥离 caseMeta）哈希**仍 == 旧基准** ⇒ 旧题逐字未动；
//   ② 新增**恰好 1 道**（不多不少），且 type / caseMeta 结构与每小问分值对账合规。
const ADDED_MARK = '文明出行';   // T-22 新增题的卷面可核验标识（2010 年第 37 题设问原文）
const es101All = (bank.essays && bank.essays['101']) || [];
const added101 = es101All.filter(e => String(e.stem || '').indexOf(ADDED_MARK) >= 0);
const rest101 = es101All.filter(e => String(e.stem || '').indexOf(ADDED_MARK) < 0);
const stripCase = x => { const y = Object.assign({}, x); delete y.caseMeta; return y; };
const hRest = crypto.createHash('sha256').update(JSON.stringify(rest101.map(stripCase))).digest('hex').slice(0, 12);
const addedOk = added101.length === 1 && added101[0].type === 'essay'
  && !!added101[0].caseMeta && added101[0].caseMeta.subQuestions.length === 2
  && added101[0].caseMeta.subQuestions.every(sq => sq.points.reduce((s, p) => s + p.score, 0) === sq.score);
check('A8c: T-22 —— 101 主观题旧 88 题逐字未动（剔除新增题后哈希 == 旧基准）且新增恰好 1 道（2010 #37）',
  hRest === BASE['101'].essays_h && es101All.length === BASE['101'].essays + 1 && addedOk,
  'restHash=' + hRest + ' 旧基准=' + BASE['101'].essays_h + ' 现题量=' + es101All.length
  + ' 新增识别数=' + added101.length + ' addedOk=' + addedOk);

// A8d（v4.0.5 · T-23）：合计型采分点「要点（各n分，共m分）」⇒ 分值取**共 m 分**的 m（逐字来自卷面，不推断）
//   卷面原文：2022 #35「第（1）问5分：三个"意味着"（各1分，共3分）+ 结合材料总结（2分）」
//            2023 #35「第（1）问5分：五个中国特色（各1分，共5分）」
const flatPts = [];
for (const e of es101All) {
  if (!e.caseMeta) continue;
  for (const sq of e.caseMeta.subQuestions) for (const p of sq.points) flatPts.push(p);
}
const agg3 = flatPts.filter(p => String(p.key).indexOf('意味着') >= 0 && p.score === 3);
const agg5 = flatPts.filter(p => String(p.key).indexOf('五个') >= 0 && p.score === 5);
check('A8d: T-23 —— 合计型采分点取「共 m 分」的 m（「三个"意味着"」=3 分、「五个中国特色」=5 分，各恰好 1 处）',
  agg3.length === 1 && agg5.length === 1,
  '意味着3分=' + agg3.length + ' 五个5分=' + agg5.length + ' 采分点总数=' + flatPts.length);

// A8e（v4.0.5 · T-22/T-23）：**不认就不生成**——正向对照 + 两条负向
//   正向对照：同一份迷你卷换成**合法**踩分点 ⇒ 必须**能**生成 caseMeta
//     （否则下面的负向就是「迷你卷压根解析不出来」的假绿）；
//   负向①：采分点写「（各1分）」**缺合计值** ⇒ 该点分值无法确定 ⇒ 不猜 ⇒ 整题不生成；
//   负向②：材料块后紧跟分隔线（---）⇒ 扫描**必须在此停下** ⇒ 不得越界去吃别的题的【答案】块。
const { parseEssays } = require('../lib/bank-parsers');
const MINI_SRC = '2000年考研政治真题及答案.md';
const MINI = [
  '34. 结合材料回答问题：',
  '',
  '材料第一段原文。',
  '',
  '（1）设问一是什么？（5分）',
  '（2）设问二是什么？（5分）',
  '',
  '【答案】',
  '__POINTS__',
  '',
  '（1）①要点甲的正文。（3分）',
  '（2）①要点丙的正文。（3分）'
].join('\n');
const runMini = points => {
  try { return parseEssays(MINI.replace('__POINTS__', points), MINI_SRC, '101'); }
  catch (e) { return []; }
};
const MINI_B = [
  '34. 结合材料回答问题：',
  '',
  '材料第一段原文。',
  '',
  '---',
  '',
  '35. 别的题目：',
  '',
  '（1）别的设问？（5分）',
  '',
  '【答案】',
  '【踩分点】第（1）问5分：要点甲（2分）+ 要点乙（3分）'
].join('\n');
let withBoundary = [];
try { withBoundary = parseEssays(MINI_B, MINI_SRC, '101'); } catch (e) { withBoundary = []; }
const positive = runMini('【踩分点】第（1）问5分：要点甲（3分）+ 要点乙（2分）；第（2）问5分：要点丙（3分）+ 要点丁（2分）');
const posCm = positive.find(e => e && e.caseMeta);
const noTotal = runMini('【踩分点】第（1）问5分：要点甲（各1分）+ 要点乙（2分）；第（2）问5分：要点丙（3分）+ 要点丁（2分）');
const nCase = arr => (arr || []).filter(e => e && e.caseMeta).length;
const posOk = !!posCm && posCm.caseMeta.subQuestions.length === 2
  && posCm.caseMeta.subQuestions[0].points.map(p => p.key + '=' + p.score).join('|') === '要点甲=3|要点乙=2'
  && posCm.caseMeta.subQuestions[0].points.reduce((s, p) => s + p.score, 0) === 5;
check('A8e: T-22/T-23 —— 正向可生成 + 负向不生成（缺合计值不猜 / 遇分隔线不越界）',
  posOk && nCase(noTotal) === 0 && nCase(withBoundary) === 0,
  '正向=' + posOk + ' 负向①产出=' + nCase(noTotal) + ' 负向②产出=' + nCase(withBoundary));

// A9：年份卷
const YEARS = Object.keys(W.YEAR_BANK_EXT['00504'] || {});
const YC = W.YEAR_BANK_CLOZE_EXT['00504'] || {};
const YE = W.YEAR_ESSAY_EXT['00504'] || {};
const yearEssayOk = YEARS.every(y => {
  const arr = YE[y] || [];
  return arr.filter(x => x.type === 'short' && x.score === 7).length === 4
    && arr.filter(x => x.type === 'essay' && x.score === 12).length === 2;
});
check('A9: 年份卷 4 个；2025-10（回忆版）填空 0，其余三年各 10；各年主观题 4 简答 7 分 + 2 论述 12 分',
  YEARS.length === 4 && (YC['2025-10'] || []).length === 0
  && ['2024-10', '2025-4', '2026-4'].every(y => (YC[y] || []).length === 10) && yearEssayOk,
  '年份=' + YEARS.join(',') + ' 填空=' + JSON.stringify(Object.fromEntries(Object.entries(YC).map(([k, v]) => [k, v.length]))) + ' 主观合规=' + yearEssayOk);

// A10：专抽器负向边界（**自己构造 fixture**，证明判据真的会红）
const { parsePaper } = require(path.join(REPO, 'lib', 'lecture00504.js'));
const paper = (withAnsZone) => [
  '## 选择题部分', '',
  '### 一、单项选择题：本大题共1小题，每小题2分，共2分。', '',
  '1. 题干在这里（ ）', 'A. 甲　B. 乙　C. 丙　D. 丁', '',
  '### 二、多项选择题：本大题共1小题，每小题3分，共3分。', '',
  '2. 多选题干（ ）', 'A. 甲　B. 乙　C. 丙　D. 丁　E. 戊', '',
  '# 参考答案', '',
  '## 一、单项选择题（每小题2分，共2分）', '', '1. B', '',
  withAnsZone ? '## 二、多项选择题（每小题3分，共3分）' : '',
  withAnsZone ? '2. ADE' : '',
].join('\n');
const withAns = parsePaper(paper(true), 'fixture.md');
const noAns = parsePaper(paper(false), 'fixture.md');
check('A10a: 专抽器 —— 答案区缺失则该题型不入池（不产无答案题）',
  withAns.multi.length === 1 && noAns.multi.length === 0,
  '有答案区 multi=' + withAns.multi.length + ' 无答案区 multi=' + noAns.multi.length);
check('A10b: 专抽器 —— 多选答案多字母不被截断（旧式单字母正则只会取 A）',
  withAns.multi[0] && withAns.multi[0].ans === 'ADE' && withAns.multi[0].opts.length === 5,
  'ans=' + (withAns.multi[0] && withAns.multi[0].ans) + ' opts=' + (withAns.multi[0] && withAns.multi[0].opts.length));

// ============ A2' 形态判据（v3.97.0 盲审 M2：旧断言对三类数据缺陷**零鉴别力**）============
// ⚠️ 盲审实测：旧 A5 只查「候选词互不重复」⇒ 字母 A/B/C/D 也互不相同 ⇒ 照样 PASS；
//   旧 A2 只查「答案非空」⇒ 散文段落也非空 ⇒ PASS；旧 A6 只查「长度 ≥20」⇒ 污染正文也够长 ⇒ PASS。
// ⇒ 新增**形态判据**（不是同口径复算）：候选词必须是词、填空答案必须是短术语、主观题正文不得含 markdown 结构。
const wordOf2 = opt => String(opt).replace(/^[A-H][.、.]\s*/, '').trim();
const badWord = C.filter(q => (q.opts || []).some(o => {
  const w = wordOf2(o);
  return !w || /^[A-H]$/.test(w) || w === String(o).charAt(0) || w.length < 2;
}));
check("A5b: 填空选词候选词**必须是词**（不得是单字母 / 不得与选项字母同形 / 不得为空）",
  C.length > 0 && badWord.length === 0,
  '违例=' + badWord.length + (badWord[0] ? ' 例:' + JSON.stringify(badWord[0].opts) : ''));
const badClozeAns = C.filter(q => {
  const w = wordOf2((q.opts || []).find(o => String(o).charAt(0) === String(q.ans).charAt(0)) || '');
  return !w || w.length > 12 || /[\n*>:：]/.test(w);
});
check("A2': 填空答案必须是**短术语**（≤12 字、无 markdown 结构）——防「邻行劫持成散文」",
  C.length > 0 && badClozeAns.length === 0,
  '违例=' + badClozeAns.length + (badClozeAns[0] ? ' 例:' + wordOf2((badClozeAns[0].opts || []).find(o => String(o).charAt(0) === String(badClozeAns[0].ans).charAt(0)) || '') : ''));
const dirtyEssay = E.filter(e => /\n#|\n---|\n>|\n\*\*\*\*/.test(e.answer || ''));
check("A6': 主观题答案正文**不含 markdown 结构**（章节标题/分隔线/引用行不得混进标答）",
  E.length > 0 && dirtyEssay.length === 0,
  '违例=' + dirtyEssay.length + (dirtyEssay[0] ? ' 例:' + JSON.stringify(dirtyEssay[0].answer.slice(-30)) : ''));

// ---------- A10c~f：fixture 鉴别力（把三类缺陷**注入**进去，断言抽器不中招）------------
// ⚠️ 这才是「变异测试」的真身：构造**带缺陷的源文件**，断言抽器仍抽出正确结果
//   （旧实现在这四组 fixture 上会分别劫持答案 / 污染干扰项 / 吞掉章节标题）。
const { parsePaper: pp, parseClozeDrill: pcd, parseEssaySet: pes } = require(path.join(REPO, 'lib', 'lecture00504.js'));
const paperFix = [
  '### 一、单项选择题：本大题共1小题，每小题2分，共2分。', '',
  '1. 题干在这里（ ）', 'A. 甲　B. 乙　C. 丙　D. 丁', '',
  '# 参考答案', '',
  '## 一、单项选择题（每小题2分，共2分）', '', '1. B', '',
  '### 三、填空题：本大题共1小题，每小题1分，共1分。', '',
  '22. 延安木刻是______的产物。', '',
  '## 三、填空题（每小题1分，共1分）', '', '22. 延安木刻（解放区木刻）', '',
  '> 注：第20、22、27题为教材表述性填空，如官方评分参考用词略有差异，以教材原文为准。',
].join('\n');
const pFix = pp(paperFix, 'fx.md');
const cFix = (pFix.cloze || [])[0];
check('A10c: **邻行劫持** —— 答案区后的注释行「第20、22、27题…」不得覆盖第 22 题的答案',
  cFix && cFix.ansText === '延安木刻（解放区木刻）',
  'ansText=' + JSON.stringify(cFix && cFix.ansText));
const drillFix = [
  '## 第1章 导论（2题）', '',
  '1. 艺术历史地呈现为技艺的艺术、庙堂的艺术、______、生活的艺术四种形态。',
  '2. 张彦远提出「成教化，______」。', '',
  '# 参考答案（逐字核对）', '',
  '## 第1章',
  '1. 审美的艺术　2. 助人伦', '',
  '## 填空题答题纪律（务必遵守）', '',
  '1. **动笔写**：不要只在脑子里"过一遍"，填空题考的是肌肉记忆。',
  '2. **逐字核对**："本雅明"不能写成"本杰明"。',
].join('\n');
const dFix = pcd(drillFix, 'fx.md');
check('A10d: **邻行劫持** —— 答案区后的「答题纪律」清单不得覆盖第 1/2 题的答案',
  dFix.cloze.length === 2 && dFix.cloze[0].ans === '审美的艺术' && dFix.cloze[1].ans === '助人伦',
  JSON.stringify((dFix.cloze || []).map(q => q.ans)));
const essayFix = [
  '# 第1章 导论', '',
  '### 重点题：简述艺术的四大社会功能。',
  '1. 礼仪和政治功能。（2分）', '2. 认知和教育功能。（2分）', '',
  '---', '',
  '# 第2章 艺术与审美', '',
  '### 重点题：简述品味与偏好的区别。',
  '1. 偏好是个人主观好恶。（2分）',
].join('\n');
const eFix = pes(essayFix, 'fx.md');
check('A10e: **章节边界** —— 上一章最后一道题的标答不得吞掉下一章标题与分隔线',
  eFix.essays.length === 2 && !/\n#|\n---/.test(eFix.essays[0].answer),
  JSON.stringify(eFix.essays.map(x => x.answer.slice(-12))));
// A10f：候选词污染（旧实现：第 1 题处理完后 ans 变字母，第 2 题捞到字母当干扰项）
const { buildClozeOptions: bco } = require(path.join(REPO, 'lib', 'lecture00504.js'));
const fxItems = [
  { stem: '题一', ans: '设计', ansText: '设计', opts: [], _chapter: 1 },
  { stem: '题二', ans: '风格', ansText: '风格', opts: [], _chapter: 1 },
  { stem: '题三', ans: '内容', ansText: '内容', opts: [], _chapter: 1 },
  { stem: '题四', ans: '色彩', ansText: '色彩', opts: [], _chapter: 1 },
];
bco(fxItems, []);
const fxWords = fxItems.map(q => (q.opts || []).map(wordOf2));
check('A10f: **候选词污染** —— 干扰项不得是上一题遗留的裸字母（旧实现会污染成 A/B/C/D）',
  fxItems.length === 4 && fxWords.every(ws => ws.length === 4 && ws.every(w => !/^[A-H]$/.test(w))),
  JSON.stringify(fxWords));

// ============ B 层（应用层，Playwright）============
(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });
  await page.waitForFunction(() => typeof App !== 'undefined' && typeof KNOWLEDGE_TREE !== 'undefined', null, { timeout: 20000 });

  const c = await page.evaluate(() => {
    const out = {};
    out.nodes = (KNOWLEDGE_TREE['00504'] || []).length;
    out.nodeIds = (KNOWLEDGE_TREE['00504'] || []).map(n => n.id).join(',');
    out.scoreSingle = questionScore({ stem: 'x', opts: ['A. a'], ans: 'A' }, '00504');
    out.scoreMulti = questionScore({ stem: 'x', opts: ['A. a'], ans: 'A', multi: true }, '00504');
    out.scoreCloze = questionScore({ stem: 'x', opts: ['A. a'], ans: 'A', fillBlank: true }, '00504');
    out.examChip = examPaperDesc('00504').chip;
    out.fullChip = fullExamPaperDesc('00504').chip;
    // 冲刺卷
    App.currentCourse = '00504';
    App.currentNode = { course: '00504', type: 'exam', id: 'all' };
    App.currentQuiz = null; App.viewBeforeSession = null;
    startQuiz();
    const eq = (App.currentQuiz && App.currentQuiz.questions) || [];
    out.examQ = eq.length;
    out.examScoreFull = eq.reduce((s, q) => s + questionScore(q, '00504'), 0);
    out.examCloze = eq.filter(q => q.fillBlank === true).length;
    out.examMulti = eq.filter(q => q.multi === true).length;
    out.examSingle = eq.filter(q => q.fillBlank !== true && q.multi !== true).length;
    // 整卷卷
    App.currentNode = { course: '00504', type: 'full', id: 'all' };
    App.currentQuiz = null; App.viewBeforeSession = null;
    startQuiz();
    const qz = App.currentQuiz;
    const pack = (qz && qz.essayPack) || [];
    out.fullQ = qz ? qz.questions.length : 0;
    out.fullMcFull = App.examMcFull;
    out.fullMinutes = App.examMinutes;
    out.fullEssay = pack.length;
    out.fullYear = App.examPaperYear || '';
    out.fullScoreDist = JSON.stringify(pack.reduce((a, p) => { const v = p.essay && p.essay.score; a[v] = (a[v] || 0) + 1; return a; }, {}));
    out.fullSrcs = JSON.stringify(Array.from(new Set((qz ? qz.questions : []).map(q => String(q.src || '')))));
    out.fullEssaySrcs = JSON.stringify(Array.from(new Set(pack.map(p => String((p.essay && p.essay.src) || '')))));
    out.fullScoreFull = qz ? qz.questions.reduce((s, q) => s + questionScore(q, '00504'), 0) : 0;
    return out;
  });

  check('B1: 00504 知识树 18 节点（七章 x 题型 + review 兜底）',
    c.nodes === 18 && c.nodeIds.indexOf('a504-cloze') >= 0 && c.nodeIds.indexOf('a504-multi') >= 0
    && c.nodeIds.indexOf('review') >= 0, '节点数=' + c.nodes + ' ids=' + c.nodeIds);
  check('B1b: 00504 分值口径（单选 2 / 多选 3 / 填空 1）',
    c.scoreSingle === 2 && c.scoreMulti === 3 && c.scoreCloze === 1,
    '单选=' + c.scoreSingle + ' 多选=' + c.scoreMulti + ' 填空=' + c.scoreCloze);
  check('B2: 冲刺组卷 27 题（13 单选 + 4 多选 + 10 填空）',
    c.examQ === 27 && c.examSingle === 13 && c.examMulti === 4 && c.examCloze === 10,
    '题=' + c.examQ + ' 单选=' + c.examSingle + ' 多选=' + c.examMulti + ' 填空=' + c.examCloze);
  check('B2b: 冲刺客观题满分 = 48（13x2 + 4x3 + 10x1）',
    c.examScoreFull === 48, 'got=' + c.examScoreFull);
  check('B3: 整卷 27 客观 + 6 主观 = 33 题 / 客观满分 48 / 150 分钟',
    c.fullQ === 27 && c.fullEssay === 6 && c.fullMcFull === 48 && c.fullMinutes === 150,
    '客观=' + c.fullQ + ' 主观=' + c.fullEssay + ' mcFull=' + c.fullMcFull + ' min=' + c.fullMinutes);
  check('B3b: 整卷主观题分值 = 4 道 7 分 + 2 道 12 分（真实卷面，非默认 6/10）',
    c.fullScoreDist.indexOf('"7":4') >= 0 && c.fullScoreDist.indexOf('"12":2') >= 0, c.fullScoreDist);
  check('B4: 整卷客观题与主观题同一年真题卷（不跨卷拼凑）',
    c.fullSrcs.indexOf('真题及答案') >= 0 && c.fullEssaySrcs.indexOf('真题及答案') >= 0
    && c.fullSrcs.length < 200 && c.fullSrcs === c.fullEssaySrcs,
    '客观=' + c.fullSrcs + ' 主观=' + c.fullEssaySrcs);

  // B5：填空选词 —— 真实点击判分 + 反馈回显答案词
  const b5 = await page.evaluate(() => {
    App.currentCourse = '00504';
    App.currentNode = { course: '00504', type: 'knowledge', id: 'a504-cloze' };
    App.currentQuiz = null; App.viewBeforeSession = null;
    startQuiz();
    const q = (App.currentQuiz && App.currentQuiz.questions[0]) || null;
    if (!q) return { err: 'no question' };
    const idx = (q.opts || []).findIndex(o => String(o).charAt(0) === String(q.ans).charAt(0));
    const word = idx >= 0 ? String(q.opts[idx]).replace(/^[A-H][.、.]\s*/, '').trim() : '';
    return { fillBlank: q.fillBlank === true, opts: (q.opts || []).length, ans: q.ans, idx: idx,
             word: word, stemHasBlank: /_{3,}/.test(String(q.stem || '')) };
  });
  check('B5a: 填空选词题形态正确（4 候选 + 题干挖空 + 答案落在候选内）',
    b5.fillBlank === true && b5.opts === 4 && b5.stemHasBlank === true && b5.idx >= 0,
    JSON.stringify(b5));
  if (b5.idx >= 0) {
    const btns = await page.$$('.quiz-option');
    if (btns[b5.idx]) await btns[b5.idx].click();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    const fb = await page.evaluate((word) => {
      const body = document.body.innerText || '';
      return { ok: !!document.querySelector('.fb-correct'), no: !!document.querySelector('.fb-wrong'),
               hasWord: word ? body.indexOf(word) >= 0 : false };
    }, b5.word);
    check('B5b: 填空选词 —— 选对判对，且反馈回显答案词（不是只给字母）',
      fb.ok === true && fb.no === false && fb.hasWord === true,
      'ok=' + fb.ok + ' no=' + fb.no + ' 回显词=' + fb.hasWord + ' 词=' + b5.word);
  } else {
    check('B5b: 填空选词 —— 选对判对，且反馈回显答案词（不是只给字母）', false, '取不到候选题');
  }

  check('B6: 页面无 JS 错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();

  // ============ 汇总 ============
  console.log('\n' + JSON.stringify(results, null, 1));
  console.log('\n00504 艺术概论专项测试: ' + (failed ? 'FAIL' : 'PASS') + '（' + results.length + ' 项）');
  if (failed) {
    console.log('失败项:');
    results.filter(r => !r.ok).forEach(r => console.log('  - ' + r.name + ' :: ' + r.detail));
    process.exit(1);
  }
})();
