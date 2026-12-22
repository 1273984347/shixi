/**
 * 时习 · 解析器回归测试（TD-09 ①）
 *
 * 为什么需要它：parse_bank.js 是题库正确性的根，此前**零测试**——
 * 一次正则改动可以让几十道题静默丢答案或答案字母错位（AGENTS.md 铁律 2/3 明确记过这类事故），
 * 而 CI 不会拦（CI 只跑 Playwright 打 index.html，从不重跑解析器）。
 *
 * 测法（**零风险**：不修改生产脚本、不碰仓库产物）：
 *   在 %TEMP% 建临时目录 → 复制真解析器进去 → 造 fixture 题源 → 跑真解析器 → 断言产物。
 *   解析器的输出路径是 path.join(__dirname, …)（ROOT = __dirname），故产物落在临时目录，
 *   仓库的 parsed_bank.json / bank-ext.js **完全不受影响**。
 *
 * 覆盖的关键边界（AGENTS.md 铁律 2 列的答案标记形态）：
 *   ① `答案：A`（前缀 + 冒号）② `[答案]B`（方括号无冒号）③ `**【答案】C**`（加粗包裹）
 *   ④ `（答案：D）`（圆括号）⑤ `解析：B …`（解析带字母前缀）⑥ md 表格区答案
 *   ⑦ `***` 脱敏 ⑧ 题干内嵌答案（题干自带（A）时以题干为准，并从题干剥除）
 *   ⑨ **幂等**：同样输入跑两次，产物字节一致
 *
 * 用法：node tests/parse-bank-test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { courseDir, DATA_ROOT } = require('../lib/paths');   // 资料目录路径的唯一真相源（v3.78.0）
const SAMPLE = DATA_ROOT === 'sample';

const REPO = path.join(__dirname, '..');
// ⚠️ 课程目录路径来自 lib/paths.js（唯一真相源，v3.78.0）——别在此硬编码资料目录名。
const COURSE = courseDir('15043');
let tmp = null;
let failed = 0;
const results = [];

function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

function buildFixture(dir) {
  const fixDir = path.join(dir, COURSE, '真题');
  fs.mkdirSync(fixDir, { recursive: true });
  fs.copyFileSync(path.join(REPO, 'parse_bank.js'), path.join(dir, 'parse_bank.js'));
  // v3.48.0（TD-02）：解析器现在**依赖 data/node-map.json**（节点 id 的单点定义源）⇒
  // 临时目录里也必须带上，否则解析器会 MODULE_NOT_FOUND 起不来。
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'data', 'node-map.json'), path.join(dir, 'data', 'node-map.json'));
  // v3.59.0（R1）：解析器拆模块到 lib/（node-map/parsers/dedupe/scan/freq）⇒ 一并拷入，
  // 相对路径 lib/../data 与仓库内一致。
  fs.cpSync(path.join(REPO, 'lib'), path.join(dir, 'lib'), { recursive: true });

  // 文件一：五种答案标记 + 脱敏 + 题干内嵌答案
  const f1 = [
    '1、格式一「答案：A」',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '答案：A',
    '',
    '2、格式二「[答案]B」',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '[答案]B',
    '',
    '3、格式三「**【答案】C**」',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '**【答案】C**',
    '',
    '4、格式四「（答案：D）」',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '（答案：D）',
    '',
    '5、格式五「解析：B 前缀」',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '答案：B',
    '解析：B 这是解析正文',
    '',
    '6、脱敏题（题干含 ***）',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '答案：A',
    '',
    '7、内嵌答案（题干自带（A））',
    'A. 甲', 'B. 乙', 'C.  丙', 'D. 丁',
    '答案：C',
    '',
    '8、答案位置是脱敏标记 ***',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
    '***'
  ].join('\n');
  fs.writeFileSync(path.join(fixDir, '2024年4月真题及答案.md'), f1, 'utf8');

  // 文件二：md 表格区答案
  const f2 = [
    '| 题号 | 答案 |',
    '|---|---|',
    '| 1 | C |',
    '',
    '1、md 表格区答案',
    'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'
  ].join('\n');
  fs.writeFileSync(path.join(fixDir, '2024年10月真题及答案.md'), f2, 'utf8');
}

function runParser(dir) {
  execFileSync(process.execPath, [path.join(dir, 'parse_bank.js')], {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  });
  const jsonPath = path.join(dir, 'parsed_bank.json');
  const jsPath = path.join(dir, 'bank-ext.js');
  return {
    bank: JSON.parse(fs.readFileSync(jsonPath, 'utf8')),
    jsonRaw: fs.readFileSync(jsonPath, 'utf8'),
    jsRaw: fs.readFileSync(jsPath, 'utf8')
  };
}

try {
  // ---------- A. fixture 解析（真解析器跑真目录结构）----------
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zk-parse-test-'));
  buildFixture(tmp);
  const r1 = runParser(tmp);
  const list = r1.bank.single['15043'] || [];
  const byStem = (kw) => list.find(q => String(q.stem).indexOf(kw) >= 0) || {};

  check('答案标记①「答案：A」', byStem('格式一').ans === 'A', 'got=' + byStem('格式一').ans);
  check('答案标记②「[答案]B」', byStem('格式二').ans === 'B', 'got=' + byStem('格式二').ans);
  check('答案标记③「**【答案】C**」', byStem('格式三').ans === 'C', 'got=' + byStem('格式三').ans);
  check('答案标记④「（答案：D）」', byStem('格式四').ans === 'D', 'got=' + byStem('格式四').ans);
  check('答案标记⑤「解析：B …」', byStem('格式五').ans === 'B', 'got=' + byStem('格式五').ans);
  check('答案标记⑥ md 表格区', byStem('md 表格区').ans === 'C', 'got=' + byStem('md 表格区').ans);
  check('解析文本被读到（格式五）', String(byStem('格式五').hint || '').indexOf('这是解析正文') >= 0,
    'hint=' + JSON.stringify(byStem('格式五').hint));
  // ⚠️ `***` 是**人工回改的脱敏标记**（AGENTS.md 铁律 2：答案被打码成 *** 时按史实人工回改），
  //    不是解析器该剥离的东西 ⇒ 题干里的 *** 原样保留。解析器真正要保证的是：
  //    **答案位置的 *** 不能被误认成合法答案**（否则会被当成 A-D 之外的脏值写进题库）。
  check('题干中的脱敏标记 *** 原样保留（非解析器职责）',
    String(byStem('脱敏题').stem).indexOf('***') >= 0,
    'stem=' + JSON.stringify(byStem('脱敏题').stem));
  check('答案位置的 *** 不被误认成答案',
    byStem('答案位置是脱敏标记').ans !== '***' && !/^\*+$/.test(String(byStem('答案位置是脱敏标记').ans || '')),
    'ans=' + JSON.stringify(byStem('答案位置是脱敏标记').ans));
  check('题干内嵌答案优先（题干自带（A）⇒ 抽 A 并从题干剥除）',
    byStem('内嵌答案').ans === 'A' && String(byStem('内嵌答案').stem).indexOf('（A）') < 0,
    'ans=' + byStem('内嵌答案').ans + ' stem=' + JSON.stringify(byStem('内嵌答案').stem));
  check('每题选项恰好 4 项', list.every(q => Array.isArray(q.opts) && q.opts.length === 4),
    'opts lens=' + JSON.stringify(list.map(q => (q.opts || []).length)));
  check('缺干扰项区为空（fixture 完整）',
    (r1.bank.incomplete['15043'] || []).length === 0,
    'incomplete=' + JSON.stringify(r1.bank.incomplete['15043']));
  check('解析产物无原型污染键', r1.jsonRaw.indexOf('__proto__') < 0, 'contains __proto__');
  check('bank-ext.js 无原型污染键', r1.jsRaw.indexOf('__proto__') < 0, 'contains __proto__');

  // ---------- B. 幂等：同样输入再跑一次，产物字节一致 ----------
  const r2 = runParser(tmp);
  check('幂等：两次 parsed_bank.json 字节一致', r1.jsonRaw === r2.jsonRaw, 'md5 差异');
  check('幂等：两次 bank-ext.js 字节一致', r1.jsRaw === r2.jsRaw, 'md5 差异');

  // ---------- C. 真实仓库产物黑盒断言（数据正确性的底线）----------
  const realBank = JSON.parse(fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8'));
  let noAns = 0, noHint = 0, total = 0;
  for (const cid of Object.keys(realBank.single)) {
    for (const q of realBank.single[cid]) {
      total++;
      if (!q.ans) noAns++;
      if (!q.hint) noHint++;
    }
  }
  check('真实题库：无答案题为 0（AGENTS.md 质检底线）', noAns === 0, '无答案=' + noAns + '/' + total);
  // ⚠️ v3.96.0：缺解析底线**对 808 除外** —— 808 的 60 道单选来自三套模拟卷，
  //   **源文件只给答案字母（'1. B 2. B …'），没有逐题解析文本**（实测：模拟卷里只有
  //   主观题的「**参考答案：**」块，单选题无解析）⇒ 缺解析是**源文件本来如此**，不是解析器漏抽。
  //   ⇒ 底线**对其余科目保持严格 0**（检测能力不降级），808 单独立一条断言钉住「缺失数 == 60」
  //   （源文件事实，将来若有人给 808 补了解析，这条会提醒更新口径）。
  let noHintOther = 0, noHint808 = 0, noHint504 = 0;
  for (const cid of Object.keys(realBank.single)) {
    for (const q of realBank.single[cid]) {
      if (q.hint) continue;
      if (cid === '808') noHint808++;
      // v3.97.0：00504 艺术概论的客观题源文件**只给答案字母/答案文本**，
      //   逐题解析仅真题卷的「部分题目解析」块零散存在（其余题源完全没有）⇒ 与 808 同例豁免。
      else if (cid === '00504') noHint504++;
      else noHintOther++;
    }
  }
  check('真实题库：缺解析题为 0（**808 / 00504 除外** —— 其客观题源文件本就无逐题解析）',
    noHintOther === 0, '其余科目缺解析=' + noHintOther);
  check('808 单选缺解析数 == 60（源文件事实：模拟卷只给答案字母，无逐题解析；公开样例 808 题全无解析 ⇒ 期望等于 808 题量）',
    noHint808 === (SAMPLE ? (realBank.single['808'] || []).length : 60), '808 缺解析=' + noHint808 + (SAMPLE ? '（sample 模式）' : ''));
  // v3.97.0：00504 的 hint 有三个来源：① 真题卷/预测试卷的**逐题解析块**（'- 第N题：…'）；
  //   ② **教材摘录**（源文件没有解析时，从《教材整理》定位小节并摘录要点，来源可追溯）；
  //   ③ 仍缺（自拟题库/专项练习的部分题，教材里也定位不到 ⇒ 宁可缺不可乱指）。
  //   实测：39 道有逐题解析 + 35 道教材摘录 = 74 道有 hint；43 道仍缺（**源文件事实**）。
  check('00504 单选缺解析数 == 43（源文件事实：逐题解析 39 + 教材摘录 35，其余定位不到不强指；公开样例按 00504 题量上限校验）',
    SAMPLE ? noHint504 <= (realBank.single['00504'] || []).length : noHint504 === 43,
    '00504 缺解析=' + noHint504 + (SAMPLE ? '（sample 模式）' : ''));
  const realJs = fs.readFileSync(path.join(REPO, 'bank-ext.js'), 'utf8');
  check('真实 bank-ext.js 无原型污染键', realJs.indexOf('__proto__') < 0, 'contains __proto__');
  const realBankJson = fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8');
  check('真实 parsed_bank.json 无原型污染键', realBankJson.indexOf('__proto__') < 0, 'contains __proto__');

  // 主观题答案底线（v3.58.0 门禁的黑盒断言）：此前「无答案 0」只扫单选，
  // 答案集漏答案块会静默进 essays——现在解析器有 ≥10 字门禁，这里钉住产出侧。
  {
    let eNoAns = 0, eShort = 0, eTotal = 0;
    for (const cid of Object.keys(realBank.essays || {})) {
      for (const e of realBank.essays[cid] || []) {
        eTotal++;
        const len = String(e.answer || '').replace(/\s/g, '').length;
        if (!len) eNoAns++;
        else if (len < 10) eShort++;
      }
    }
    check('真实题库：主观题空答案为 0', eNoAns === 0, '空答案=' + eNoAns + '/' + eTotal);
    check('真实题库：主观题过短答案(<10字)为 0', eShort === 0, '过短=' + eShort + '/' + eTotal);
  }

  // ---------- D. 节点 id 单点源一致性（TD-02 第一步）----------
  // data/node-map.json 是节点 id 的**单点定义源**。index.html 的 KNOWLEDGE_TREE（UI 展示）
  // 与解析器的两套归属词表（NODE_MAP / ESSAY_NODE_TABLE）必须与它一致 ⇒
  //   改节点 id 只需改一处；漏改会被这条断言**当场抓住**，
  //   而不是静默落到 review 兜底（分类错分）或变成孤儿 key（真不可达）。
  // ⚠️ `review` 是**兜底节点**：它没有主观归属词表，故在 ESSAY 表里 0 命中属正常 ⇒ 豁免。
  const nodeMap = JSON.parse(fs.readFileSync(path.join(REPO, 'data', 'node-map.json'), 'utf8'));
  const htmlSrc = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
  const pbSrc = fs.readFileSync(path.join(REPO, 'parse_bank.js'), 'utf8');

  // 抽 index.html 的 KNOWLEDGE_TREE：cid -> [{id, name, iconKey, tags}]
  // ⚠️ v4.2.0：字段名 emoji → iconKey（emoji 禁令：节点徽标改插画图标，
  //   node-map.json 单点源与应用侧同步改名 ⇒ 抽取正则必须跟着改，否则抽不到节点）。
  const tStart = htmlSrc.indexOf('const KNOWLEDGE_TREE = {');
  const tBlock = htmlSrc.slice(tStart, htmlSrc.indexOf('\n};', tStart));
  const htmlTree = {};
  let hCid = null;
  for (const line of tBlock.split('\n')) {
    // v3.82.0：科目码放宽到 3-5 位（接入考研 101/201 后，旧的「仅 15xxx」正则抽不到它们
    //   ⇒ KNOWLEDGE_TREE[101] 被抽成空数组 ⇒ 单点源一致性断言假红）。
    const c = line.match(/^\s*"(\d{3,5})":\s*\[/);
    // ⚠️ 旧正则只认 15xxx ⇒ 抽出的是 5 位码；这里放宽后 101/201 也能被抽到。
    if (c) { hCid = c[1]; htmlTree[hCid] = []; continue; }
    // v3.118.0：尾段捕获（`[^}]*`）用于抽**节点级 freeUnlock 标记**——
    //   该字段与展示元数据同属「单点源必须两侧同步」的契约（node-map.json ↔ 应用侧知识树）
    //   ⇒ 必须进比对，否则两侧漂移（一边标了、另一边没标）无人发现。
    const n = line.match(/\{\s*id:\s*"([^"]+)",\s*name:\s*"([^"]*)",\s*iconKey:\s*"([^"]*)",\s*tags:\s*\[([^\]]*)\]([^}]*)\}/);
    if (n && hCid) {
      htmlTree[hCid].push({ id: n[1], name: n[2], iconKey: n[3],
        tags: n[4].split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean),
        freeUnlock: /freeUnlock:\s*true/.test(n[5] || ''),
        // v3.119.0：显式前置字段 after（与 freeUnlock 同属「单点源两侧必须同步」的契约）
        after: ((n[5] || '').match(/after:\s*"([^"]+)"/) || [])[1] || null });
    }
  }

  // ⚠️ v3.58.0 移除两条恒真假绿断言：曾在此抽 parse_bank.js 的 `const NODE_MAP = {` /
  //    `const ESSAY_NODE_TABLE = {` 字面量做「词表 id ⊆ node-map」子集检查——v3.48.0
  //    单点化后两表改为 _deriveKeywordMap 派生，字面量不复存在 ⇒ indexOf 返回 -1 ⇒
  //    `\|\| []` 兜底后断言恒 PASS、零检出（审计 D5）。id 一致性由上方
  //    node-map ↔ index.html 的全量比对 + 下方「两套词表结构上分列」断言真实覆盖。
  //    要恢复对派生表内容的直接断言，待 parse_bank.js 拆模块加 require 守卫后 require 之（R1）。

  const cids = Object.keys(nodeMap.courses);
  for (const cid of cids) {
    const srcIds = nodeMap.courses[cid].map(n => n.id);
    const htmlIds = (htmlTree[cid] || []).map(n => n.id);
    check('节点 id 单点源一致：node-map ↔ index.html KNOWLEDGE_TREE（' + cid + '）',
      JSON.stringify(srcIds) === JSON.stringify(htmlIds),
      'node-map=' + srcIds.join(',') + ' | html=' + htmlIds.join(','));
    // 展示元数据也要一致（name/iconKey/tags）——否则「单点源」只是名义上的
    let metaBad = [];
    for (const n of nodeMap.courses[cid]) {
      const h = (htmlTree[cid] || []).find(x => x.id === n.id);
      if (!h) { metaBad.push(n.id + '(缺)'); continue; }
      if (h.name !== n.name || h.iconKey !== n.iconKey || JSON.stringify(h.tags) !== JSON.stringify(n.tags)
          || !!h.freeUnlock !== !!n.freeUnlock || (h.after || null) !== (n.after || null)) metaBad.push(n.id);
    }
    check('展示元数据一致：node-map ↔ index.html（' + cid + '）', metaBad.length === 0, '不一致=' + metaBad.join(','));
  }
  // 两套词表仍必须**分列**（不得合并）——AGENTS/parse_bank 的明文裁决。
  // ⚠️ 判据测的是**结构**不是**内容巧合**：两个节点的 singleKeywords 与 essayKeywords
  //    碰巧完全相同是可能的（短词表），据此判红会产生**假红**。
  // ⇒ 正确判据：① 解析器里存在**两个独立的派生调用**（分别取两套 key）；
  //   ② node-map.json 里同时存在这两个 key（数据上分列）。
  // v3.59.0（R1）：派生代码迁 lib/bank-node-map.js——结构断言改指向新家；
  // D2 的派生表双向全等断言是语义侧兜底，两处任一失守都会红。
  const libSrc = fs.readFileSync(path.join(REPO, 'lib', 'bank-node-map.js'), 'utf8');
  const derivesSingle = /_deriveKeywordMap\(\s*NODE_MAP_SRC\s*,\s*'singleKeywords'\s*\)/.test(libSrc);
  const derivesEssay = /_deriveKeywordMap\(\s*NODE_MAP_SRC\s*,\s*'essayKeywords'\s*\)/.test(libSrc);
  check('两套归属词表结构上分列（解析器分别派生，不合并）',
    derivesSingle && derivesEssay, 'single=' + derivesSingle + ' essay=' + derivesEssay);
  let bothKeys = true, missingKey = [];
  for (const cid of cids) {
    for (const n of nodeMap.courses[cid]) {
      if (n.id === 'review') {
        // review 是**兜底节点**：它在主观归属表里**刻意缺席**（⇒ 不得有 essayKeywords）；
        // 在单选表里可有可无（仅 15040 的 NODE_MAP 列了它）⇒ 按实际语义豁免。
        if ('essayKeywords' in n) { bothKeys = false; missingKey.push(cid + '/review(不应有主观词表)'); }
        continue;
      }
      if (!('singleKeywords' in n) || !('essayKeywords' in n)) { bothKeys = false; missingKey.push(cid + '/' + n.id); }
    }
  }
  check('node-map.json 里两套词表键并存（review 按兜底语义豁免）', bothKeys === true, '异常=' + missingKey.join(','));

  // ---------- D2. 派生表本体真断言（v3.59.0，R1 拆模块后可行）----------
  // 直接 require 解析器（模块化守卫：不跑管线、零副作用），对派生表做**双向全等**断言——
  // 这是 v3.58.0 移除的两条字面量 grep 恒真断言（审计 D5）的根治版。
  const pb = require(path.join(REPO, 'parse_bank.js'));
  {
    let bad = [];
    for (const cid of cids) {
      const expectSingle = nodeMap.courses[cid].filter(n => n.singleKeywords !== undefined).map(n => n.id);
      const gotSingle = (pb.NODE_MAP[cid] || []).map(r => r[0]);
      if (JSON.stringify(gotSingle) !== JSON.stringify(expectSingle)) bad.push('single@' + cid + ':' + gotSingle.join(',') + '≠' + expectSingle.join(','));
      const expectEssay = nodeMap.courses[cid].filter(n => n.essayKeywords !== undefined).map(n => n.id);
      const gotEssay = (pb.ESSAY_NODE_TABLE[cid] || []).map(r => r[0]);
      if (JSON.stringify(gotEssay) !== JSON.stringify(expectEssay)) bad.push('essay@' + cid + ':' + gotEssay.join(',') + '≠' + expectEssay.join(','));
    }
    check('派生表 NODE_MAP/ESSAY_NODE_TABLE id ≡ node-map（双向全等，按词表有无过滤）',
      bad.length === 0, bad.join(' | '));
    check('freqNorm 归一化向量（与 index.html W142 同源契约的 parse 侧直测）',
      pb.freqNorm('ＡＢｃ 试　卷') === 'abc试卷'
      && pb.freqNorm('（　）&ldquo;中国特色社会主义&rdquo;') === '中国特色社会主义'
      && pb.freqNorm('Hello，世界！') === 'hello世界',
      'got=' + [pb.freqNorm('ＡＢｃ 试　卷'), pb.freqNorm('（　）&ldquo;中国特色社会主义&rdquo;'), pb.freqNorm('Hello，世界！')].join('/'));
  }

  // ---------- E. answer-patch.json 全量重放（v3.58.0）----------
  // `node parse_bank.js --check-patch`：全管线内存重跑、**不写任何产物**；
  // 存在「未命中/零命中」陈旧片段时 exit 1。此前 491 条补录片段失配只打 ⚠、exit 0，
  // CI 全绿，防线纯靠人眼——现在陈旧补录会被这条重放挡成红灯。
  {
    let patchOut = '', patchErr = null;
    try {
      patchOut = execFileSync(process.execPath, [path.join(REPO, 'parse_bank.js'), '--check-patch'],
        { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      patchErr = e;
      patchOut = (e && e.stdout) || '';
    }
    check('answer-patch 全量重放：exit 0（无陈旧片段）', !patchErr,
      'exit=' + (patchErr && patchErr.status) + '，尾部：' + patchOut.slice(-300));
    check('answer-patch 校验为只读模式（未写产物）', patchOut.indexOf('CHECK-ONLY') >= 0, '未见 CHECK-ONLY 标记');
    check('answer-patch 全量重放：判定通过', patchOut.indexOf('CHECK-PATCH: 全部片段命中') >= 0,
      patchOut.slice(patchOut.indexOf('CHECK-PATCH')).slice(0, 300));
    const eg = patchOut.match(/ESSAY-GATE: [^\n]*/);
    check('真实题库：主观题无答案/过短剔除为 0（解析输出）', !!eg && eg[0].indexOf(' 0 道') >= 0, eg && eg[0]);
  }
} catch (e) {
  failed++;
  results.push({ name: '执行异常', ok: false, detail: (e && e.message) || String(e) });
} finally {
  if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不影响判定 */ } }
}

console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
const bad = results.filter(r => !r.ok);
console.log('\n解析器测试: ' + (bad.length ? 'FAIL' : 'PASS'));
if (bad.length) {
  console.log('失败项:');
  bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
}
process.exit(bad.length ? 1 : 0);
