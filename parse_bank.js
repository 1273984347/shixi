/**
 * 真题解析器 v2（Node 版）：把三科课程目录下的 .md/.txt 题源解析成结构化题库。
 *
 * 用法:   node parse_bank.js
 *         node parse_bank.js --check-patch   （只读校验 answer-patch.json 片段命中情况，
 *         不写任何产物；存在「未命中/零命中」片段时 exit 1，供测试/CI 把陈旧补录挡成红灯）
 * 输出:   parsed_bank.json（主库：single/essays/incomplete 三节，应用与 tmpe 工具消费）
 *         bank-ext.js（BANK_EXT / ESSAY_BANK_EXT / YEAR_BANK_EXT / YEAR_ESSAY_EXT，
 *                      供 index.html 引入；生成物勿手改，重跑本脚本重新生成）
 *
 * 管线顺序（改动前请先读 AGENTS.md 铁律与机制备忘）：
 *   ① 扫描三科目录 + 模拟题库 md            → 原始题池（result / essays / yearBank / yearEssays）
 *   ② 步骤 A   答案版回填无答案单选          （backfillAnswers，四轮匹配）
 *   ③ 步骤 A2  answer-patch.json 人工补录    （补答案 / 剔除坏题 / 补解析，三小步）
 *   ④ 步骤 B   跨卷去重 + essay id 唯一性硬守卫（dedupeSmart/dedupe）
 *   ⑤ 步骤 B2  年份卷副本从主库回填答案/解析  （按答案文本映射，绝不直接抄字母）
 *   ⑥ 生成 parsed_bank.json 与 bank-ext.js
 *
 * 单选答案标记兼容五种（lib/bank-parsers.js takeAnswerAndHint）；主观题四种格式（parseEssays 格式注释）。
 * 质检口径：解析完成后"无答案/缺解析应归零"，缺干扰项进 incomplete——不达预期先修解析器，
 * 确属源文件缺失才走 answer-patch.json 补录或 exclude 剔除。
 *
 * v3.59.0 五段拆模块（R1，本目录 lib/）：① node-map（节点 id 单点派生与归属）
 * ② parsers（单选/主观/答案版解析 + 认知打标 + 主观门禁计数）③ dedupe（指纹/相似度/回填/去重）
 * ④ scan（源扫描与年份归档基础设施）⑤ freq（频次数据层）。本文件只保留**管线编排 + 产物写入 +
 * CLI**，被 require 时不跑管线（见下方守卫）——parse-bank-test 据此对派生表/纯函数做真断言。
 */
const fs = require('fs');
const path = require('path');
const { NODE_MAP, ESSAY_NODE_TABLE, classifySingleNode, classifyEssayNode, firstKeywordNode, _deriveKeywordMap, NODE_MAP_SRC } = require('./lib/bank-node-map');
const { parseQuestions, parseEssays, parseAnswerKey, cleanStem, markKind, essayId, qid, getEssayNoAnswer, extractGenericKeywords } = require('./lib/bank-parsers');
const { fp, fpHead, normText, diceSim, backfillAnswers, dedupeSmart, dedupeSmartStrict, dedupe } = require('./lib/bank-dedupe');
const { ANSWER_KEYS, yearEssays, pushYearEssays, yearIdFromFile, yearIdByS40Map, COURSE_SOURCES, readSourceText, scanDirFiles, walkSourceFiles } = require('./lib/bank-scan');
const { parsePostgradEnglish, parsePostgradEnglishMulti } = require('./lib/bank-postgrad-en');   // v3.82.0：考研英语专抽器（完形 + 翻译）；v4.0.6：+ 整篇多空
const { parsePostgradNewType } = require('./lib/bank-postgrad-enb');  // v3.84.0：考研英语新题型 Part B 专抽器
const { parsePostgradWriting } = require('./lib/bank-postgrad-en-w'); // v3.85.0：考研英语写作题（Section III）专抽器
const { scanCourseEssays } = require('./lib/lecture-essays');        // v3.85.0：资料型科目的主观题抽取（808 艺术史综合）
const { scanCourse00504 } = require('./lib/lecture00504');       // v3.97.0：00504 艺术概论专抽器（单选/多选/填空选词/简答/论述）
const { freqNorm, freqDice, buildQfreq } = require('./lib/bank-freq');
const { docDir, courseDir, COURSE_REGISTRY, DATA_ROOT } = require('./lib/paths');   // 资料目录路径 + 科目注册表的唯一真相源（v3.78.0 / v3.82.0）
const { classifyCourseSingle, classifyCourseEssay } = require('./lib/course-classify');   // 科目专用节点归属（v3.82.0）

// ⚠️ v3.82.0：**按科目注册表动态生成**（接考研等新科目只改 lib/paths.js 一处）。
//   PIPELINE_CIDS  = 已接入题库管线的科目（parse_bank.js 扫描它们）
//   SELFEXAM_CIDS  = 自考体系科目（md 模拟题库目前只含自考三门）
const PIPELINE_CIDS = Object.keys(COURSE_REGISTRY).filter(cid => COURSE_REGISTRY[cid].inPipeline);
const SELFEXAM_CIDS = Object.keys(COURSE_REGISTRY).filter(cid => COURSE_REGISTRY[cid].kind === 'selfexam');

const ROOT = path.resolve(__dirname);
// v5.0.x（开源计划 B2）：数据根缺失 ⇒ 立即报错（此前目录不存在会被 walkSourceFiles 静默跳过 ⇒ exit 0 产出空题库）
if (!fs.existsSync(path.join(ROOT, DATA_ROOT))) {
  console.error('✗ 数据根不存在: ' + path.join(ROOT, DATA_ROOT)
    + '（私有资料放 资料/；公开仓用 sample/；可用 SHIXI_DATA_ROOT 覆盖）');
  process.exit(1);
}
// --check-patch：全管线照跑（内存中），但**不写任何产物**，结尾按补录片段命中情况定 exit code
const CHECK_ONLY = process.argv.includes('--check-patch');

// ---------- 模块化守卫（v3.59.0）----------
// 被 require 时不跑管线、只导出派生表与纯函数（测试据此断言「词表 id ⊆ node-map」等
// 此前只能靠字面量 grep 的契约）；CJS 模块包裹函数内顶层 return 合法。
if (require.main !== module) {
  module.exports = {
    NODE_MAP_SRC, NODE_MAP, ESSAY_NODE_TABLE, _deriveKeywordMap, firstKeywordNode, classifySingleNode, classifyEssayNode,
    parseQuestions, parseEssays, parseAnswerKey, cleanStem, markKind, essayId, getEssayNoAnswer,
    fp, fpHead, normText, diceSim, backfillAnswers, dedupeSmart, dedupe,
    freqNorm, freqDice
  };
  return;
}

// ============================================================
// 管线状态
// ============================================================
// ⚠️ v3.82.0：按科目注册表**动态生成**（接考研等新科目只改 lib/paths.js 一处）。
const result = {};
const essays = {};
const yearBank = {};   // cid -> nodeId -> [题]
// v3.83.0：**多选题独立池**（答案多字母，与单选池语义不兼容 ⇒ 不混放）
const multiResult = {};      // cid -> [多选题]
const multiYearBank = {};    // cid -> yearId -> [多选题]
// v3.97.0：**填空选词**独立池（00504 新题型）——语义与单选不同（题干挖空 + 候选词），
//   分值 1 分，且要**独立节点**（用户拍板「七章×题型」）⇒ 不能混进单选池。
const clozeResult = {};      // cid -> [填空选词题]
const clozeYearBank = {};    // cid -> yearId -> [填空选词题]
for (const cid of Object.keys(COURSE_REGISTRY)) {
  result[cid] = [];
  essays[cid] = [];
  yearBank[cid] = {};
  multiResult[cid] = [];
  multiYearBank[cid] = {};
  clozeResult[cid] = [];
  clozeYearBank[cid] = {};
}
const reports = [];

// ============================================================
// ① 课程源扫描（三科目录结构一致：真题/ 与 补充/ 递归收集，仅"文件名→年份节点"规则不同）
//    规则表 COURSE_SOURCES / S40_MAP / yearIdFromFile 在 lib/bank-scan.js
// ============================================================
for (const cs of COURSE_SOURCES) {
  // v3.85.0：essayOnly 科目（资料型，如 808）的**主观题**走专抽器（不走通用解析器）。
  // ⚠️ v3.96.0：**单选**不再被 essayOnly 一并拦掉 —— 拦单选的理由是「选择题无答案标记 ⇒
  //   抽进来就是一批无答案题」；但 808 的模拟卷**有**独立答案区（可全部回填答案），
  //   且真有一道 **5 选项**题（答案 E）——4 选项时用户选不到 E ⇒ 那是错答案。
  //   ⇒ 单选改由 singleParser:'lecture' 走专抽器（lib/lecture-single.js），
  //   专抽器**只产出有答案的题** ⇒ 「无答案题为 0」底线仍成立。
  // ⚠️ v3.97.0：`lecture00504` = 00504 由**专抽器独占**（下面那段统一处理四类题型）
  //   ⇒ 这里必须**跳过**通用扫描，否则通用解析器会额外抽出一批无答案题（实测 39 道）。
  const scanSingle = cs.singleParser === 'lecture'
    ? scanLectureSinglesForCourse(cs, reports)
    : (cs.singleParser === 'lecture00504'
        ? []
        : scanDirFiles(path.join(ROOT, cs.dir), 'single', cs.cid, reports));
  scanSingle.forEach(r => {
    result[cs.cid] = result[cs.cid].concat(r.items);
    const yid = cs.yearIdOf(r.file);
    if (yid) {
      if (!yearBank[cs.cid][yid]) yearBank[cs.cid][yid] = [];
      // ⚠️ R6（v3.60.0）别名契约**显式化**：yearBank 与 result 存的是**同一批对象引用**（有意为之，
      // 不是疏忽）——步骤 A（答案版回填）/A2（补录）对主库的修改经别名同步传播进年份卷；
      // 步骤 B2 只兜底"年份卷独有且缺答案"的副本。**此处禁止改成克隆**：克隆会让 A2 的
      // 补录答案不再传播（年份卷留下未修正的原始答案 = 口径回归），且 ansFrom 标记漂移
      // 会改变 bank-ext.js 产物。"年份卷是独立副本"的语义指的是**业务口径**（各卷保留原貌），
      // 不是对象身份。审计 R6 裁决记录见 分析报告/全项目机制审计报告.md。
      yearBank[cs.cid][yid] = yearBank[cs.cid][yid].concat(r.items);
    }
    reports.push(cs.singleTag + ' ' + r.file + ': ' + r.items.length + ' -> ' + yid);
    // v3.85.0：考研英语的**阅读 Part A**（题号 21-40）真实卷面是 2 分/题（40 分 / 20 题），
    //   而体系默认是 1 分 ⇒ 给这两类题打**显式分值**标记。
    //   ⚠️ 完形（题号 1-20，0.5 分/题）由专抽器那条路径单独打 ⇒ 两边合起来 10 + 40 = 50… 
    //   ⚠️ 实际考研英语客观题 = 完形 10 + 阅读 40 + 新题型 10 = 60 分 ⇒ 读取时按真实卷面。
    if (cs.cid === '201') {
      for (const q of r.items) {
        if (q.idx >= 21 && q.idx <= 40) q.score = 2;          // 阅读 Part A：2 分/题
      }
    }
    // v3.83.0：多选题同源分流进**独立多选池**（主库 + 年份卷），共享同一批对象引用
    //   （与单选侧的 R6 别名契约同源：后续对多选题的修补会同步传播到年份卷）。
    if (r.multiItems && r.multiItems.length) {
      for (const mq of r.multiItems) {
        multiResult[cs.cid].push(mq);
        if (yid) {
          if (!multiYearBank[cs.cid][yid]) multiYearBank[cs.cid][yid] = [];
          multiYearBank[cs.cid][yid].push(mq);
        }
      }
    }
  });
  // v3.85.0：essayOnly 科目（资料型，如 808）**不走通用主观题解析** ——
  //   它的形态是「三级标题 + **参考答案：**」，通用解析器的答案边界判定会误吃下一题的
  //   分类标题（实测抓到 4 道，其中一道答案只剩 11 字）⇒ 改由专抽器 lib/lecture-essays.js 负责。
  // ⚠️ v3.96.0：本判据**只管主观题**（单选由上面的 singleParser 决定）——两件事分列。
  const scanEssay = cs.essayOnly ? [] : scanDirFiles(path.join(ROOT, cs.dir), 'essay', cs.cid, reports);
  scanEssay.forEach(r => {
    essays[cs.cid] = essays[cs.cid].concat(r.items);
    pushYearEssays(cs.cid, cs.yearIdOf(r.file), r.items);
    reports.push(cs.essayTag + ' ' + r.file + ': ' + r.items.length);
  });
}

// ---------- v3.82.0：科目专用解析器（考研英语：完形 Section I + 翻译 Part C）----------
// 常规解析器抓不到这两种题型：
//   · 完形 ——「空」在文章段落里（__N__），题块是「N.」单独一行 + A-D + 【答案】；
//   · 翻译 —— 中文原句 + 【参考译文】（属主观题）。
// ⇒ 走 lib/bank-postgrad-en.js 的专抽器（注册表里 parser 字段驱动）。
// ⚠️ 字段补齐口径：single 走与常规题**同形**的字段集（下游去重/回填/频次层都按形状取用）；
//   essays 补 id/type/nodeId/keywords（应用层按这四个字段消费）。
{
  for (const cs of COURSE_SOURCES.filter(x => x.parser === 'postgradEnglish')) {
    const files = [];
    walkSourceFiles(path.join(ROOT, cs.dir), files);
    for (const full of files) {
      const name = path.basename(full);
      const text = readSourceText(full);
      const r = parsePostgradEnglish(text, name);
      if (!r) continue;
      const yid = cs.yearIdOf(name);
      for (const q of r.single || []) {
        const item = {
          // v3.84.0：题干加**空号前缀**——同一篇文章里多道完形题的句子前缀相同，
          //   而跨卷去重的指纹取题干前 30 字（fpHead）⇒ 同句不同空被误判为重复 ⇒
          //   实测年份卷每年只剩 30-36 题（卷面应为 45 题客观），每年白丢约 7 道完形。
          //   ⚠️ 前缀在**接入层**加（这里知道题来自专抽器 ⇒ idx 就是空号）；
          //   在抽取器内部加不可靠（主路径拿不到空号 ⇒ 会退化成「第 ? 空」）。
          stem: '第 ' + q.idx + ' 空 · ' + q.stem, opts: q.opts, ans: q.ans, diff: q.diff || "",
          hint: q.hint || "", kind: q.kind || "", src: q.src || name, idx: q.idx,
          // v3.85.0：**显式分值**——考研英语卷面：完形 10 分 / 20 题 = 0.5 分/题
          score: 0.5,
          // v3.86.0：**完形题标记**——完形与阅读同在单选池，靠 idx 区分太脆弱
          //   （题号随卷面变化）⇒ 整卷组卷时按标记取「完形 20 + 阅读 20」。
          cloze: true
        };
        result[cs.cid].push(item);
        if (yid) {
          if (!yearBank[cs.cid][yid]) yearBank[cs.cid][yid] = [];
          yearBank[cs.cid][yid].push(item);
        }
      }
      for (const e of r.essays || []) {
        const stem = e.stem;
        const src = e.src || name;
        const item = {
          id: essayId(cs.cid, stem),
          type: "short",
          nodeId: classifyCourseEssay(cs.cid, { stem: stem, src: src, idx: e.idx }),
          stem: stem,
          // v3.82.0：考研翻译（英译汉）的采分点 = **译文里的中文实词块**（通用抽取，
          //   自考三门的 markWords 词表对翻译不适用 ⇒ 会挖不出可默写的点 ⇒ 填空默写不可用）
          keywords: extractGenericKeywords(e.answer || "", 6),
          answer: e.answer || "",
          src: src,
          idx: e.idx,
          // v3.86.0：考研英语卷面 —— 翻译 3 分/小题（Section II Part C 共 5 小题 = 15 分）
          score: 3
        };
        essays[cs.cid].push(item);
        pushYearEssays(cs.cid, yid, [{ stem: stem, answer: item.answer, src: src }]);
      }
      // ---------- v4.0.6：**整篇多空**（Section I 全文 → 一篇 20 空）----------
      //   走**填空选词池**（BANK_CLOZE），节点沿用既有的「完形填空」节点 cloze ⇒ 不新增节点。
      //   ⚠️ src 用「课程目录相对路径」（真题/2010年….md）——与计划契约一致。
      //   ⚠️ **不进年份卷池**：一篇 20 空是整卷级对象，塞进年份卷会把整卷模考的题量/分值算歪。
      const relInCourse = path.relative(path.join(ROOT, cs.dir), full).split(path.sep).join('/');
      const rMulti = parsePostgradEnglishMulti(text, relInCourse);
      for (const m of rMulti.multi || []) {
        clozeResult[cs.cid].push({ ...m, nodeId: 'cloze' });
      }
      reports.push(cs.singleTag + ' PGEN ' + name + ': 完形/单选 ' + (r.single || []).length
        + ' / 整篇多空 ' + (rMulti.multi || []).length
        + ' / 翻译 ' + (r.essays || []).length + ' -> ' + yid);
    }
  }
}

// ---------- v3.84.0：考研英语新题型（Section II Part B）接入 ----------
// 4 种子题型（句子填空 / 段落排序 / 小标题匹配 / 观点匹配）共用一个形态：
//   「题干自带上下文 + 该卷完整选项池（7~8 项）」⇒ 用户可独立作答。
// ⚠️ 选项数 > 4 ⇒ **不能进单选池**（单选池的「选项恰为 4 项」是既有判据 W24）⇒ 走独立匹配池；
//   但**渲染与判分复用单选路径**（按 opts 数组渲染、答案单个字母）⇒ 应用层零改动。
const MATCH_NODE = 'reading-b';   // 201 知识树里的「新题型 Part B」节点
const matchResult = {};
const matchYearBank = {};
for (const cid of PIPELINE_CIDS) { matchResult[cid] = []; matchYearBank[cid] = {}; }
for (const cs of COURSE_SOURCES.filter(x => x.parser === 'postgradEnglish')) {
  const files = [];
  walkSourceFiles(path.join(ROOT, cs.dir), files);
  for (const full of files) {
    const name = path.basename(full);
    const text = readSourceText(full);
    const r = parsePostgradNewType(text, name);
    if (!r || !r.groups || !r.groups.length) continue;
    const yid = cs.yearIdOf(name);
    for (const g of r.groups) {
      for (const it of g.items) {
        if (!it.ans || !Array.isArray(it.opts) || it.opts.length < 4) continue;
        const item = {
          stem: it.stem, opts: it.opts, ans: it.ans, diff: '',
          hint: it.hint || '', kind: it.kind || '', src: it.src || name,
          idx: it.idx, match: true, matchKind: g.kind
        };
        matchResult[cs.cid].push(item);
        if (yid) {
          if (!matchYearBank[cs.cid][yid]) matchYearBank[cs.cid][yid] = [];
          matchYearBank[cs.cid][yid].push(item);
        }
      }
    }
    reports.push('MATCH ' + cs.cid + ' ' + name + ': ' + r.groups.map(g => g.kind + '(' + g.items.length + ')').join(',') + ' -> ' + yid);
  }
}

// ---------- v3.85.0：考研英语写作题（Section III Writing）接入 ----------
// 每卷 2 道（Part A 小作文 / Part B 大作文）：Directions 作题干、参考范文作答案 ⇒
// 属**主观题**（自评型，不可判分）⇒ 进 ESSAY_BANK，节点固定为 201 的 writing。
// ⚠️ 分值取**源文件标注**（Part A 10 分 / Part B 20 分，逐年不同）⇒ 不写死。
for (const cs of COURSE_SOURCES.filter(x => x.cid === '201')) {
  const files = [];
  walkSourceFiles(path.join(ROOT, cs.dir), files);
  for (const full of files) {
    const name = path.basename(full);
    const r = parsePostgradWriting(readSourceText(full), name);
    if (!r || !r.essays || !r.essays.length) continue;
    const yid = cs.yearIdOf(name);
    for (const it of r.essays) {
      const stem = '【' + (it.part === 'A' ? '小作文' : '大作文') + ' · ' + (it.score ? it.score + ' 分' : '') + '】\\n' + it.stem;
      essays[cs.cid].push({
        id: essayId(cs.cid, stem),
        type: it.part === 'A' ? 'short' : 'essay',
        nodeId: 'writing',
        stem: stem,
        keywords: [],
        // v3.85.0：参考范文型（考研写作）**不需要挖空采分点**（默写的是全文）⇒ 标记跳过
        noKeywords: true,
        answer: it.answer || '',
        src: it.src || name,
        idx: it.idx,
        score: it.score || 0
      });
    }
    reports.push('WRITE ' + cs.cid + ' ' + name + ': ' + r.essays.length + ' 道（' + r.essays.map(e => e.part + ':' + e.score).join(',') + '） -> ' + yid);
  }
}

// ---------- v3.96.0：808 艺术史综合（**资料型科目**）单选题接入 ----------
// 走**单选专抽器** lib/lecture-single.js（题面区 + 独立答案区回填）——
//   通用解析器认不出「## 一、单项选择题」之后的 '1. B 2. B …' 答案区（实测答案全 null），
//   且 takeOptions 硬编码 4 选项 ⇒ 5 选项题（模拟卷三第 10 题，答案 E）会被丢弃。
// ⚠️ **答案回填后仍要过「答案落在选项里」这一关**：答案字母不在选项集合内的题不入池
//   （否则用户永远判错）——专抽器已保证 ans 是 A~H 的单字母，但选项若被截断仍可能对不上。
function scanLectureSinglesForCourse(cs, reports) {
  const out = [];
  const { scanLectureSingles } = require(path.join(ROOT, 'lib', 'lecture-single.js'));
  // ⚠️ v3.96.0（盲审 F7）：路径用**注册表单点源** courseDir('808')（硬编码 ⇒ 改名后静默产出 0 道）。
  const r = scanLectureSingles(path.join(ROOT, courseDir('808')));
  let skippedBadAns = 0;
  // ⚠️ 返回形状必须与 scanDirFiles 一致：{ file, items, multiItems }（每个文件一条）——
  //   调用方按 r.file 取年份节点、按 r.items 取题目。
  for (const pf of r.perFile) {
    const kept = [];
    for (const it of pf.items) {
      const optLetters = (it.opts || []).map(o => String(o).charAt(0));
      if (!it.ans || optLetters.indexOf(it.ans) < 0) { skippedBadAns++; continue; }
      kept.push(Object.assign({}, it, { kind: markKind(it.stem) }));
    }
    if (kept.length) out.push({ file: pf.file, items: kept, multiItems: [] });
    // ⚠️ v3.96.0：专抽器路径**不再逐文件报告**（主循环已按 cs.singleTag 统一报一次）——
    //   此前两处都报 ⇒ 同一文件在日志里出现两次（读者误以为扫了两遍）。
  }
  if (skippedBadAns) {
    reports.push('SKIP 808 单选: ' + skippedBadAns + ' 道（答案不在选项内，未入库）');
  }
  // ⚠️ v3.96.0（盲审 F4）：选项数不足 4 的丢弃**必须报告**——否则是「静默丢题」
  //   （用户刷题发现某题不见了，日志里却查不到任何线索）。
  if (r.skippedBadOpts) {
    reports.push('SKIP 808 单选: ' + r.skippedBadOpts + ' 道（选项数不足 4，不可判分，未入库）');
  }
  return out;
}

// ---------- v3.96.0：808 主观题**节点归属按题干内容**判定（不依赖「哪份副本胜出」）----------
// ⚠️ 为什么必须解耦：同题干的两份副本（模拟卷 vs 主观题答案集）去重时**谁胜出**会变
//   （v3.96.0 让「带 score 的模拟卷版本」胜出）⇒ 若节点归属跟着 sectionKey 走，
//   模拟卷题的 sectionKey 是 'mock-1-terms' 等 ⇒ 全落到 mock-bank ⇒
//   **简答/论述节点全空、三系结构被破坏**（实测：essays 归属变成
//   mock-bank 67 / terms 85 / essays 0 / discussions 0）。
//   ⇒ 归属改由**题干内容**决定：题型（名词/简答/论述）× 三系（中国/西方/美学）。
//   ⇒ 这样无论哪份副本胜出，归属都一致（v3.85.0 建立的三系结构得以保持）。
function classify808EssayNode(it, stem, ESSAY_NODE_808) {
  // 题型：① 有显式分值 ⇒ 按分值（5=名词 / 10=简答 / 30=论述）；② 否则按题干前缀
  const sc = typeof it.score === 'number' ? it.score : 0;
  const s = String(stem || '');
  let kind = null;   // 'terms' | 'essays' | 'discussions'
  if (sc === 5) kind = 'terms';
  else if (sc === 10) kind = 'essays';
  else if (sc === 30) kind = 'discussions';
  else if (/^简(述|答)/.test(s)) kind = 'essays';
  else if (/^论述/.test(s)) kind = 'discussions';
  else if (/^(名词解释|什么是|请简述)/.test(s)) kind = 'terms';
  if (!kind) return ESSAY_NODE_808[it.sectionKey] || it.sectionKey || 'review';
  // 三系：中国 / 西方 / 中西美学（用与单选同一套词表，命中数多者胜；美学词优先）
  // ⚠️ v3.96.0（盲审 F3）：三系词表 —— **美学系**必须覆盖「中西美学史」的**核心范畴名**，
  //   否则（如「气韵生动」「意境说」这类**不含『美学』二字**的题）三系全不命中 ⇒
  //   兜底走 sectionKey（模拟卷的 'mock-1-terms'）⇒ 掉进 mock-bank ⇒ 三系结构失真。
  const AES = ['美学', '美学家', '有意思的形式', '有意味的形式', '直觉即表现', '表现即成功', '审美判断', '审美经验',
    '克罗齐', '克莱夫', '黑格尔', '康德', '净化说', 'Catharsis', '悲剧', '表现主义',
    '气韵生动', '意境', '意境说', '虚实相生', '情景交融', '韵律', '境界说', '期待视野', '召唤结构',
    '典型', '抽象', '崇高', '优美', '再现', '表现', '形式', '理性', '想象', '灵感', '直觉', '摹仿', '模仿'];
  const WEST = ['拉斯科', '阿尔塔米拉', '古希腊', '古罗马', '希腊', '罗马', '拜占庭', '中世纪', '哥特式', '巴黎圣母院',
    '文艺复兴', '三杰', '达·芬奇', '米开朗琪罗', '拉斐尔', '蒙娜丽莎', '最后的晚餐', '雅典学院', '巴洛克', '贝尼尼',
    '卡拉瓦乔', '伦勃朗', '荷兰', '洛可可', '弗拉戈纳尔', '舟发西苔', '浪漫主义', '德拉克洛瓦', '自由引导人民',
    '现实主义', '库尔贝', '奥尔南的葬礼', '印象派', '莫奈', '日出·印象', '梵高', '后印象派', '塞尚', '高更',
    '野兽派', '马蒂斯', '红色的和谐', '新古典主义', '大卫', '荷拉斯', '掷铁饼者', '米洛的维纳斯', '拉奥孔',
    '奥古斯都像', '帕特农', '万神殿', '圣索菲亚', '威尼斯画派', '提香', '油画之父', '洛伦茨', '委拉斯开兹', '西班牙'];
  const CN = ['中国', '彩陶', '新石器', '青铜器', '司母戊', '后母戊', '顾恺之', '以形写神', '澄怀味象', '畅神', '宗炳',
    '魏晋南北朝', '谢赫', '六法', '画圣', '吴道子', '吴带当风', '张璪', '外师造化', '溪山行旅', '李成', '范宽',
    '郭熙', '清明上河图', '张择端', '元四家', '富春山居图', '黄公望', '倪瓒', '吴镇', '王蒙', '南北宗论', '董其昌',
    '四僧', '八大山人', '石涛', '一画论', '搜尽奇峰', '兵马俑', '秦始皇', '张萱', '周昉', '顾闳中', '马远', '夏圭',
    '南宋四家', '赵孟頫', '徐渭', '陈淳', '四王', '王时敏', '王鉴', '王翚', '王原祁', '霍去病', '马踏匈奴',
    '荆关董巨', '王希孟', '千里江山图', '青绿山水', '吴门四家', '扬州八怪', '郑板桥', '李鱓', '人民艺术家', '齐白石'];
  const hit = (list) => list.reduce((n, k) => n + (s.indexOf(k) >= 0 ? 1 : 0), 0);
  const na = hit(AES), nw = hit(WEST), nc = hit(CN);
  // ⚠️ v3.96.0（盲审 F3）：**词表零命中时不得兜底归中国美术史** ——
  //   「净化说（Catharsis）」（亚里士多德悲剧净化说）会被错挂到中国节点（实测 HEAD 是
  //   cn-western-aesthetics-terms，被改成了 cn-art-history-terms）⇒ 三系结构失真。
  //   ⇒ 零命中时**沿用 sectionKey 的归属**（答案集文件的三系归属是权威：
  //   答案集按「中国/西方/中西美学史」分节，作者已归好系）。
  //   同时把「净化说/Catharsis/悲剧/审美」补进 AES 词表，让这类题走词表路径更稳。
  if (na === 0 && nw === 0 && nc === 0) {
    const sec = String(it.sectionKey || '');
    if (sec.indexOf('aesthetics') >= 0) return 'cn-western-aesthetics-' + kind;
    if (sec.indexOf('western') >= 0) return 'western-art-history-' + kind;
    if (sec.indexOf('cn-art') >= 0) return 'cn-art-history-' + kind;
    return 'mock-bank';
  }
  let series;
  if (na > 0 && na >= nw && na >= nc) series = 'cn-western-aesthetics';
  else if (nw > 0 && nw >= nc) series = 'western-art-history';
  else series = 'cn-art-history';
  return series + '-' + kind;
}

// ---------- v3.85.0：808 艺术史综合（**资料型科目**）主观题接入 ----------
// 它的源文件在**资料仓**（不是已接入题库目录）⇒ 注册表用 sourceRoot:'depot' 指定；
// 选择题无答案标记 ⇒ essayOnly（只抽主观题）；主观题带参考答案 ⇒ 可自评/默写。
// 节点归属：真题专题按 sectionKey 直连；模拟卷与题库统一归「mock-bank」节点。
{
  const ESSAY_NODE_808 = {
    'mock-1-terms': 'mock-bank', 'mock-1-essays': 'mock-bank', 'mock-1-discussions': 'mock-bank',
    'mock-2-terms': 'mock-bank', 'mock-2-essays': 'mock-bank', 'mock-2-discussions': 'mock-bank',
    'mock-3-terms': 'mock-bank', 'mock-3-essays': 'mock-bank', 'mock-3-discussions': 'mock-bank',
    'bank-cn-art-history-terms': 'mock-bank', 'bank-western-art-history-terms': 'mock-bank',
    'bank-aesthetics-theory-terms': 'mock-bank', 'bank-cn-art-history-essays': 'mock-bank',
    'bank-western-art-history-essays': 'mock-bank', 'bank-aesthetics-theory-essays': 'mock-bank'
  };
  // ⚠️ v3.96.0（盲审 F7）：路径改用**注册表单点源** courseDir('808')——
  //   此前硬编码 '资料/资料仓/808_艺术史综合'，一旦目录改名 ⇒ **静默产出 0 道**（无报错）。
  const r808 = scanCourseEssays(path.join(ROOT, courseDir('808')));
  let skippedShort808 = 0;
  for (const it of r808.essays) {
    const stem = String(it.stem || '').trim();
    // ⚠️ 答案太短的主观题没有复习价值（实测最短仅 11 字）⇒ 提高入库门槛到 20 字
    if (!stem || (it.answer || '').replace(/\s/g, '').length < 20) { skippedShort808++; continue; }
    const node = classify808EssayNode(it, stem, ESSAY_NODE_808);
    const e808 = {
      id: essayId('808', stem),
      type: /论述/.test(it.section || '') ? 'essay' : 'short',
      nodeId: node,
      stem: stem,
      // v3.85.0：采分点用**通用抽取**（自考三门的 markWords 词表对艺术史/美学史不适用）
      keywords: extractGenericKeywords(it.answer || '', 6),
      answer: it.answer || '',
      src: it.src || '',
      idx: it.idx
    };
    // v3.96.0：**真实分值**（题干尾部的「（5分）」「（10分）」「（30分）」）——
    //   只在真有时才落字段（序列化会保留 undefined 键 ⇒ 污染字段集合断言）⇒ 无分值走类型默认，老行为不变。
    if (typeof it.score === 'number' && it.score > 0) e808.score = it.score;
    essays['808'].push(e808);
  }
  reports.push('ESSAY-808: ' + r808.essays.length + ' 道 / ' + (r808.sections || []).length
    + ' 章节（答案 <20 字剔除 ' + skippedShort808 + ' 道）');
}

// ---------- v3.97.0：00504 艺术概论（**资料型科目**）接入 ----------
// 源在资料仓（sourceRoot:'depot'），但答案形态与 808 **完全不同**：
//   客观题答案在**文末答案区**（真题卷/预测试卷）、**每章末一行**（自拟题库）、
//   或 **Markdown 表格**（多选专项）⇒ 通用解析器实测「无答案题 = 全部」；
//   主观题是「无题号标题 + 编号采分点」（08 答案集）⇒ 通用主观题解析器只吃到 3 道。
// ⇒ 走专抽器 lib/lecture00504.js，产出**三个池**：single / multi（既有多选池）/ cloze（**填空选词**，本批新增）。
{
  const cs504 = COURSE_SOURCES.find(x => x.cid === '00504');
  const r504 = scanCourse00504(path.join(ROOT, courseDir('00504')));
  let skippedShort504 = 0;
  // ⚠️ 年份节点用**注册表的规则**（00504 走 selfexam 分支 ⇒ 文件名「YYYY年M月」⇒ 'YYYY-M'）
  const yearOf504 = src => (cs504 && cs504.yearIdOf) ? cs504.yearIdOf(path.basename(src || '')) : null;
  // —— 单选池 ——
  for (const it of r504.single) {
    const item = {
      stem: it.stem, opts: it.opts, ans: it.ans, diff: '', hint: it.hint || '',
      kind: markKind(it.stem), src: it.src, idx: it.idx, nodeId: it.nodeId,
    };
    if (typeof it.score === 'number') item.score = it.score;
    result['00504'].push(item);
    const yid = yearOf504(it.src);
    if (yid) {
      if (!yearBank['00504'][yid]) yearBank['00504'][yid] = [];
      yearBank['00504'][yid].push(item);
    }
  }
  // —— 多选池（既有池，v3.83.0 起；答案多字母 + 5 选项 A–E）——
  for (const it of r504.multi) {
    const item = {
      stem: it.stem, opts: it.opts, ans: it.ans, diff: '', hint: it.hint || '',
      kind: markKind(it.stem), src: it.src, idx: it.idx, nodeId: it.nodeId, multi: true,
    };
    if (typeof it.score === 'number') item.score = it.score;
    multiResult['00504'].push(item);
    const yid = yearOf504(it.src);
    if (yid) {
      if (!multiYearBank['00504'][yid]) multiYearBank['00504'][yid] = [];
      multiYearBank['00504'][yid].push(item);
    }
  }
  // —— 填空选词池（**本批新增的第三个池**）——
  for (const it of r504.cloze) {
    const item = {
      stem: it.stem, opts: it.opts, ans: it.ans, diff: '', hint: '',
      kind: markKind(it.stem), src: it.src, idx: it.idx, nodeId: it.nodeId,
      score: 1, fillBlank: true,
    };
    // v4.0.6：**数值型填空**元信息（答案文本是纯数字的那道）——判分引擎据此走数值分支
    if (it.blankType) {
      item.blankType = it.blankType;
      item.blankTolerance = it.blankTolerance;
      item.blankAnswer = it.blankAnswer;
    }
    clozeResult['00504'].push(item);
    const yid = yearOf504(it.src);
    if (yid) {
      if (!clozeYearBank['00504'][yid]) clozeYearBank['00504'][yid] = [];
      clozeYearBank['00504'][yid].push(item);
    }
  }
  // —— 主观题池（简答 7 分 / 论述 12 分 = **00504 真实卷面分值**）——
  for (const it of r504.essays) {
    const stem = String(it.stem || '').trim();
    if (!stem || (it.answer || '').replace(/\s/g, '').length < 20) { skippedShort504++; continue; }
    const e = {
      id: essayId('00504', stem),
      type: it.type,
      nodeId: it.nodeId,
      stem: stem,
      keywords: extractGenericKeywords(it.answer || '', 6),
      answer: it.answer || '',
      src: it.src || '',
      idx: it.idx,
    };
    if (typeof it.score === 'number' && it.score > 0) e.score = it.score;
    essays['00504'].push(e);
    // ⚠️ v3.97.0：年份卷主观题要带 **nodeId / type / score / idx**——
    //   应用层「整卷模考」要按 type 区分简答/论述、按 score 算分值、按 idx 排卷面顺序
    //   ⇒ 只存 {stem, answer, src} 的话，整卷组卷分不出题型与分值（008 的年份 essay 同此形，但 808 无年份卷）。
    pushYearEssays('00504', yearOf504(it.src), [{ stem: stem, answer: e.answer, src: e.src, nodeId: e.nodeId, type: e.type, score: e.score, idx: e.idx }]);
  }
  reports.push('A504: 单选 ' + r504.single.length + ' / 多选 ' + r504.multi.length
    + ' / 填空选词 ' + r504.cloze.length + ' / 主观 ' + r504.essays.length
    + '（答案 <20 字剔除 ' + skippedShort504 + ' 道）');
}


// ---------- md 模拟题库：按试卷分块解析 ----------
// md 结构: "# 试卷一：15043 中国近现代史纲要（基础）" ... "## 参考答案与解析（试卷一）"
// 按块切分可精确得到课程代码，避免用关键词猜课程导致错分。
function splitMdBlocks(text) {
  const re = /^#{1,2}\s*试卷[一二三四五六]\s*[:：]\s*(\d{5})[^\n]*$/gm;
  const out = [];
  let m, last = null;
  while ((m = re.exec(text)) !== null) {
    if (last) out.push({ cid: last.cid, body: text.slice(last.end, m.index) });
    last = { cid: m[1], end: m.index + m[0].length };
  }
  if (last) out.push({ cid: last.cid, body: text.slice(last.end) });
  return out;
}

// 权威答案: "二、单项选择题解析" 区, 形如 "3. **B**：辩证唯物主义认为，世界的本原是物质。"
// 该区由题库作者编写，可靠性高于"单项选择题答案"表格，冲突时以其为准。
function parseMdAuthoritative(body) {
  const lines = body.split(/\r?\n/);
  const map = new Map();
  let inSec = false;
  for (const raw of lines) {
    const l = raw.trim();
    if (/^#{1,3}\s/.test(l)) { inSec = /单项选择题解析/.test(l); continue; }
    if (!inSec) continue;
    const m = l.match(/^\s*(\d{1,3})[\.、．]\s*\*\*\s*([A-D])\s*\*\*?\s*[：:]?\s*(.*)$/);
    if (m) map.set(+m[1], { ans: m[2], hint: m[3].trim() });
  }
  return map;
}

// md 模拟题库 (单选: 按关键词粗分课程)
// ⚠️ 模拟题库 md 路径来自 lib/paths.js（唯一真相源）——v3.78.0 后在 资料/项目文档/模拟题库/ 下。
for (const mdFile of [docDir('模拟题库') + '/自考模拟题库-基础巩固篇.md', docDir('模拟题库') + '/自考模拟题库-进阶提升篇.md', docDir('模拟题库') + '/自考模拟题库-综合冲刺篇.md']) {
  const full = path.join(ROOT, mdFile);
  if (path.relative(ROOT, full).startsWith('..')) continue; // 目录逃逸防护
  if (!fs.existsSync(full)) continue;
  const text = readSourceText(full);

  const blocks = splitMdBlocks(text);
  // ⚠️ v3.82.0：md 模拟题库目前只含**自考**科目 ⇒ bucket 只建自考几门；
  //   考研科目不接收模拟题库题（防错分）；将来接入考研模拟卷时再扩。
  const bucket = {};
  for (const cid of SELFEXAM_CIDS) bucket[cid] = [];
  let mdFixed = 0, mdConflict = 0;

  if (blocks.length) {
    for (const b of blocks) {
      const items = parseQuestions(b.body, mdFile);
      const auth = parseMdAuthoritative(b.body);
      for (const q of items) {
        const a = auth.get(q.idx);
        if (a) {
          if (q.ans && q.ans !== a.ans) mdConflict++;   // 原答案与解析区冲突 -> 以解析区为准
          else if (!q.ans) mdFixed++;                    // 原本无答案 -> 补上
          q.ans = a.ans;
          if (!q.hint && a.hint) q.hint = a.hint;
        }
        q.cid = b.cid;
        (bucket[b.cid] || (bucket[b.cid] = [])).push(q);
      }
    }
  } else {
    // 兜底: 无试卷标题时退回关键词粗分
    for (const q of parseQuestions(text, mdFile)) {
      const s = q.stem;
      if (/习近平|新时代|中国特色社会主义|中国梦|五位一体|四个全面|强军|人类命运共同体|一带一路/.test(s)) (bucket["15040"] || []).push(q);
      else if (/马克思主义|哲学|唯物|辩证|认识论|真理|商品|货币|资本|剩余价值|垄断|生产力|生产关系|经济基础|上层建筑|社会存在|社会意识/.test(s)) (bucket["15044"] || []).push(q);
      else (bucket["15043"] || []).push(q);
    }
  }
  for (const cid of Object.keys(bucket)) {
    result[cid] = result[cid].concat(bucket[cid] || []);
  }
  reports.push('MD ' + mdFile + ': '
    + Object.keys(bucket).map(cid => cid + ':' + (bucket[cid] || []).length).join(' ')
    + ' (解析区补答案 ' + mdFixed + ' / 纠错 ' + mdConflict + ')');
}

// ============ 步骤 A: 用答案版回填无答案单选题 ============
const incomplete = {};
for (const cid of PIPELINE_CIDS) incomplete[cid] = [];
const fillStats = {};
for (const cid of Object.keys(result)) {
  if (!ANSWER_KEYS[cid] || !ANSWER_KEYS[cid].length) { fillStats[cid] = null; continue; }
  const r = backfillAnswers(result[cid], ANSWER_KEYS[cid]);
  fillStats[cid] = r;
  incomplete[cid] = r.leftover;
  reports.push('FILL ' + cid + ': 精确 ' + r.hitByText + ' / 唯一性兜底 ' + r.hitByUniq
    + ' / 包含匹配 ' + r.hitByFuzzy + ' / 指纹 ' + r.hitByFp + ' / 已补全 ' + r.hitResolved
    + ' / 未匹配(缺干扰项) ' + r.leftover.length);
}

// ============ 步骤 A2: 应用人工补录（answer-patch.json）============
// 源文件本身没有答案段的题，由人工逐题判定；另有源数据缺陷题在此剔除。
const PATCH_FILE = path.join(ROOT, 'answer-patch.json');
// 告警收集提升到模块层：--check-patch 模式在结尾按「未命中/零命中」定 exit code（v3.58.0）
const pWarn = [], hWarn = [];
if (fs.existsSync(PATCH_FILE)) {
  const patch = JSON.parse(fs.readFileSync(PATCH_FILE, 'utf8'));

  // A2-1 补答案：题干片段唯一匹配
  let pApplied = 0;
  for (const cid of Object.keys(result)) {
    const map = (patch.answers || {})[cid] || {};
    for (const frag of Object.keys(map)) {
      const hits = result[cid].filter(q => q.stem.includes(frag));
      if (!hits.length) { pWarn.push(cid + ' 片段未命中: ' + frag); continue; }
      // 仅在命中的确为"不同题"（选项集合不同）时告警；同题重复由后续去重合并，无需告警
      const sigs = new Set(hits.map(q => q.opts.map(o => normText(o)).sort().join("|")));
      if (sigs.size > 1) pWarn.push(cid + ' 片段命中 ' + sigs.size + ' 道不同题(请细化): ' + frag);
      const p = map[frag];
      // opts_hint 甄别：同题干多份副本选项集不同（新旧教材口径并存）时，
      // 只对"选项含 opts_hint 子串"的副本生效，避免误改主库另一口径的副本
      const sel = (!p.opts_hint) ? hits
        : hits.filter(q => q.opts.some(o => String(o).includes(p.opts_hint)));
      if (p.opts_hint && sel.length === 0) {
        pWarn.push(cid + ' opts_hint 零命中(片段或选项子串失配): ' + frag + ' / hint=' + p.opts_hint);
        continue;
      }
      // opts_hint 收窄后若仍命中多份副本（如同一道题的新旧口径卷各一份），按同答案放行并告警备查
      if (p.opts_hint && sel.length > 1) pWarn.push(cid + ' opts_hint 命中 ' + sel.length + ' 份副本(同答案放行): ' + frag);
      sel.forEach(q => {
        q.ans = p.ans;
        if (p.hint && !q.hint) q.hint = p.hint;
        q.ansFrom = '人工补录';
      });
      pApplied += sel.length;
    }
  }

  // A2-2 剔除坏题（同时清理年份卷）
  let pExcluded = 0;
  for (const cid of Object.keys(result)) {
    for (const rule of (patch.exclude || {})[cid] || []) {
      const before = result[cid].length;
      result[cid] = result[cid].filter(q => !q.stem.includes(rule.match));
      const n = before - result[cid].length;
      pExcluded += n;
      if (n) reports.push('EXCLUDE ' + cid + ': 剔除 "' + rule.match + '" x' + n + ' —— ' + rule.reason);
      for (const yid of Object.keys(yearBank[cid] || {})) {
        yearBank[cid][yid] = yearBank[cid][yid].filter(q => !q.stem.includes(rule.match));
      }
    }
  }

  // A2-3 补解析（patch.hints）：只补 hint，绝不改答案
  let hApplied = 0;
  for (const cid of Object.keys(result)) {
    const map = (patch.hints || {})[cid] || {};
    for (const frag of Object.keys(map)) {
      const hits = result[cid].filter(q => q.stem.includes(frag));
      if (!hits.length) { hWarn.push(cid + ' 解析片段未命中: ' + frag.slice(0, 20)); continue; }
      const sigs = new Set(hits.map(q => q.opts.map(o => normText(o)).sort().join("|")));
      if (sigs.size > 1) hWarn.push(cid + ' 解析片段命中 ' + sigs.size + ' 道不同题(请细化): ' + frag.slice(0, 20));
      hits.forEach(q => { if (!q.hint) { q.hint = map[frag]; hApplied++; } });
    }
  }
  reports.push('HINTS: 补解析 ' + hApplied + ' 道 / 告警 ' + hWarn.length);
  hWarn.forEach(w => reports.push('  ⚠ ' + w));

  reports.push('PATCH: 补答案 ' + pApplied + ' 道 / 剔除坏题 ' + pExcluded + ' 道 / 告警 ' + pWarn.length);
  pWarn.forEach(w => reports.push('  ⚠ ' + w));
}

// ============ 步骤 B: 跨卷去重（保留信息更全的版本）============
// v5.0.x（开源计划 B2）：空题源 fail-closed —— 五类题池全空即拒绝写出
//   （防「数据根下无题源/结构不认 ⇒ 静默产出 0 题并覆盖旧产物」；此前实测 exit 0）
{
  const _n = [
    ['single', result], ['essay', essays], ['multi', multiResult],
    ['cloze', clozeResult], ['match', matchResult]
  ].map(([k, obj]) => [k, Object.values(obj).reduce((a, b) => a + b.length, 0)])
   .filter(([, n]) => n > 0);
  if (_n.length === 0) {
    console.error('✗ 未扫描到任何题源（数据根 ' + DATA_ROOT + ' 下 0 题）⇒ 拒绝写出空题库（fail-closed）');
    process.exit(1);
  }
}
const beforeDedupe = {};
for (const cid of Object.keys(result)) {
  beforeDedupe[cid] = result[cid].length;
  result[cid] = dedupeSmart(result[cid]);
  reports.push('DEDUP ' + cid + ': ' + beforeDedupe[cid] + ' -> ' + result[cid].length
    + ' (移除 ' + (beforeDedupe[cid] - result[cid].length) + ' 重复)');
}
// ⚠️ v3.96.0：主观题去重的「合并 + 择优」口径**只对 808 生效**——
//   其余科目**完全维持原「先到先得」语义**（实测：合并逻辑会改动 101/15043/15044 的答案正文
//   ⇒ 违反「其余科目逐字不变」的验收口径，也会让 keypoints / onepager 两个 A/B 视图漂移）。
//   808 需要合并的原因：同题有「答案集版（详尽、无分值）」与「模拟卷版（带分值、较简略）」两份，
//   择一会让**内容退化**（盲审 F1：26 道答案总字数 −9.3%）⇒ 只把 score 并入、内容取更全者。
for (const cid of Object.keys(essays)) {
  // ⚠️ v3.97.0：00504 与 808 同理——同题干两份副本（真题卷版 vs 08 答案集版）
  //   ⇒ 只把 score 并入、内容取更全者（否则 00504 的采分点答案会被短版覆盖）。
  essays[cid] = dedupe(essays[cid], { mergeByContent: cid === '808' || cid === '00504' });
}
// v3.83.0：多选题**单独去重**（不进单选池的去重链：它的答案是多字母，跨卷去重的择优规则不同）
for (const cid of Object.keys(multiResult)) {
  const beforeMulti = multiResult[cid].length;
  multiResult[cid] = dedupeSmart(multiResult[cid]);
  reports.push('MULTI-DEDUP ' + cid + ': ' + beforeMulti + ' -> ' + multiResult[cid].length
    + ' (移除 ' + (beforeMulti - multiResult[cid].length) + ' 重复)');
  for (const yid of Object.keys(multiYearBank[cid])) {
    multiYearBank[cid][yid] = dedupeSmart(multiYearBank[cid][yid]);
  }
}
// v3.97.0：**填空选词池单独去重**（不进单选池的去重链：它是第三个语义池）
for (const cid of Object.keys(clozeResult)) {
  const beforeCloze = clozeResult[cid].length;
  // ⚠️ v4.0.6：**整篇多空题不进「题干前 30 字」去重** —— 17 篇文章开头形态相近（都是「__1__ …」），
  //   指纹一旦撞车就会**整篇被丢掉**（整篇多空数量对不上）⇒ 多空题按 id 天然唯一，整篇保留。
  const multiCloze = clozeResult[cid].filter(q => q.type === 'clozeMulti');
  const singleCloze = clozeResult[cid].filter(q => q.type !== 'clozeMulti');
  clozeResult[cid] = dedupeSmart(singleCloze).concat(multiCloze);
  reports.push('CLOZE-DEDUP ' + cid + ': ' + beforeCloze + ' -> ' + clozeResult[cid].length
    + ' (移除 ' + (beforeCloze - clozeResult[cid].length) + ' 重复)');
  for (const yid of Object.keys(clozeYearBank[cid])) {
    clozeYearBank[cid][yid] = dedupeSmart(clozeYearBank[cid][yid]);
  }
}

// v3.9.3 硬守卫: essay id 全局唯一（内容哈希若碰撞立刻炸出来，绝不静默互撞——
// 曾有中文文件名 sanitize 成 "md" 导致同课程跨文件互撞的旧账）
{
  const idSeen = new Map();
  for (const cid of Object.keys(essays)) for (const e of essays[cid]) {
    if (idSeen.has(e.id)) throw new Error(`essay id 碰撞: ${e.id} ← ${idSeen.get(e.id)} 与 ${cid} 的「${e.stem.slice(0, 20)}」`);
    idSeen.set(e.id, cid);
  }
}

// 步骤 B2: 年份卷副本回填 —— 年份归档保留的是"各源文件自己的那份对象"，
// 源文件缺答案/缺解析时（例：03707 汇编整卷无答案标记，主库靠其他文件的同题副本
// 择优补齐，但年份卷留的仍是汇编那份无答案对象），从去重后的主库按题干找同题副本回填。
// 答案必须按"文本"映射回本题自己的选项顺序，绝不能直接抄字母（两份副本选项排列常不同）。
{
  const optCore = t => String(t || "").replace(/^[A-D][\.、．]\s*/, "").trim();
  // 年份节点内去重：回填只处理去重后真正会入库的副本，不对将被丢弃的重复副本白报无法映射
  // ⚠️ v3.88.0：改用**严格去重**（题干 + 选项集合）——原「题干前 30 字符」指纹会把
  //   不同文章的**同模板题干**（英语阅读题常见）判成重复 ⇒ 年份真题卷丢题（实测 5 道）。
  for (const cid of Object.keys(yearBank)) {
    for (const nodeId of Object.keys(yearBank[cid])) {
      yearBank[cid][nodeId] = dedupeSmartStrict(yearBank[cid][nodeId]);
    }
  }
  const byStem = {};
  for (const cid of Object.keys(result)) {
    byStem[cid] = new Map();
    for (const q of result[cid]) {
      if (q.ans && !byStem[cid].has(normText(q.stem))) byStem[cid].set(normText(q.stem), q);
    }
  }
  let yAns = 0, yHint = 0, yMiss = [];
  for (const cid of Object.keys(yearBank)) {
    for (const items of Object.values(yearBank[cid])) {
      for (const q of items) {
        const donor = byStem[cid].get(normText(q.stem));
        if (!donor) continue;
        if (!q.hint && donor.hint) { q.hint = donor.hint; yHint++; }
        if (!q.ans) {
          const donorText = optCore(donor.opts["ABCD".indexOf(donor.ans)] || "");
          const exact = q.opts.findIndex(o => optCore(o) === donorText);
          const loose = exact >= 0 ? exact : q.opts.findIndex(o => normText(o) === normText(donorText));
          if (loose >= 0) {
            q.ans = "ABCD"[loose];
            q.ansFrom = "主库副本回填(" + (donor.ansFrom || donor.src || "dedupe") + ")";
            yAns++;
          } else {
            yMiss.push(cid + " " + q.stem.slice(0, 24));
          }
        }
      }
    }
  }
  if (yAns || yHint || yMiss.length) {
    reports.push('YEAR-FILL: 回填答案 ' + yAns + ' 道 / 回填解析 ' + yHint + ' 道 / 无法映射(答案文本不在选项中) ' + yMiss.length);
    yMiss.forEach(m => reports.push('  ⚠ ' + m));
  }
}

reports.forEach(r => console.log(r));
console.log('\n=== 单选总计 ===');
let gNoAns = 0;
for (const cid of Object.keys(result)) {
  const noAns = result[cid].filter(q => !q.ans).length;
  gNoAns += noAns;
  console.log(cid + ': ' + result[cid].length + ' (有答案 ' + (result[cid].length - noAns) + ' / 无答案 ' + noAns + ')');
}
console.log('TOTAL single: ' + Object.values(result).reduce((a, b) => a + b.length, 0) + ' (无答案 ' + gNoAns + ')');
// 认知类型标注统计（v3.56.0 工作包 B，E1 验收口径：已标注占比 ≥60%）
{
  const all = Object.values(result).flat();
  const marked = all.filter(q => q.kind).length;
  console.log('认知标注: 已标注 ' + marked + ' / 未标注 ' + (all.length - marked) + '（占比 ' + Math.round(marked / all.length * 100) + '%）');
}
console.log('\n=== 主观题总计 ===');
for (const cid of Object.keys(essays)) console.log(cid + ': ' + essays[cid].length);
console.log('TOTAL essays: ' + Object.values(essays).reduce((a, b) => a + b.length, 0));

console.log('\n=== 缺干扰项（未入库，需补选项）===');
for (const cid of Object.keys(incomplete)) {
  if (!incomplete[cid].length) continue;
  console.log(cid + ': ' + incomplete[cid].length + ' 道');
  incomplete[cid].slice(0, 30).forEach(k => console.log('   [' + k.ans + '] ' + k.stem + ' -> ' + k.ansText));
}

if (CHECK_ONLY) {
  console.log('\nCHECK-ONLY: --check-patch 只读校验，跳过 parsed_bank.json 写入');
} else {
  // qid（阶段 3）：parsed_bank.json 的单选题也注入 qid ——
  //   两个产物（bank-ext.js / parsed_bank.json）同源同题却字段不一致 ⇒
  //   在线版服务端「读哪个产物」会成为下一阶段的隐性分歧点（盲审严重项 5）。
  //   这里在**写入前**对 result 里的单选题补 qid（result 是主库题池，cid 已知）。
  const resultWithQid = {};
  for (const cid of Object.keys(result || {})) {
    resultWithQid[cid] = (result[cid] || []).map(q => ({ ...q, qid: qid(cid, q.stem) }));
  }
  // v3.83.0：多选题也注入 qid（与单选同口径：按 (cid, 归一化题干)）
  const multiWithQid = {};
  for (const cid of Object.keys(multiResult || {})) {
    multiWithQid[cid] = (multiResult[cid] || []).map(q => ({ ...q, qid: qid(cid, q.stem) }));
  }
  // v3.97.0：**填空选词**也注入 qid（与单选/多选同口径）
  const clozeWithQid = {};
  for (const cid of Object.keys(clozeResult || {})) {
    clozeWithQid[cid] = (clozeResult[cid] || []).map(q => ({ ...q, qid: qid(cid, q.stem) }));
  }
  fs.writeFileSync(path.join(ROOT, 'parsed_bank.json'),
    JSON.stringify({ single: resultWithQid, multi: multiWithQid, cloze: clozeWithQid, essays, incomplete }, null, 1), 'utf8');
  console.log('\nSaved parsed_bank.json');
}

// ============================================================
// 第二步：生成 bank-ext.js（供 index.html 引入）
// ============================================================
// 节点归属（classifySingleNode）与两套词表已迁 lib/bank-node-map.js（data/node-map.json 单点派生）

const ext = { single: {}, essays: {} };
for (const cid of PIPELINE_CIDS) {
  ext.single[cid] = { knowledge: {} };
  for (const q of result[cid] || []) {
    // ⚠️ v3.97.0：00504 的节点归属由**专抽器**给出（源文件自带章标题 / 真题卷的章节定位索引）
    //   ⇒ 走通用关键词分类器会把 18 个节点全判成 review ⇒ 专抽器有 nodeId 时优先用它。
    const node = (q.nodeId && COURSE_REGISTRY[cid] && COURSE_REGISTRY[cid].parser === 'lecture00504')
      ? q.nodeId : classifyCourseSingle(cid, q);
    if (!ext.single[cid].knowledge[node]) ext.single[cid].knowledge[node] = [];
    // qid（阶段 3）：稳定题目标识符，随题写进产物；**纯新增字段**，不改其余字段与顺序。
    //   应用侧暂不消费 ⇒ 老数据零影响；为在线版服务端 (cid, qid) 二元寻址做准备。
    // ⚠️ v3.86.0：**透传 score / cloze**——
    //   score = 显式分值（考研英语完形 0.5 分/题、阅读 2 分/题；其余体系缺省走默认）
    //   cloze = 完形题标记（与阅读同在单选池，靠它区分才能组「完形 20 + 阅读 20」的卷面）
    //   ⇒ 漏传会让「显式分值」与「考研卷面」两条机制**静默失效**（不报错，只是分值与卷面不对）。
    const extQ = { stem: q.stem, opts: q.opts, ans: q.ans, diff: q.diff || "", hint: q.hint || "", kind: q.kind || "", qid: qid(cid, q.stem) };
    if (typeof q.score === "number") extQ.score = q.score;
    if (q.cloze === true) extQ.cloze = true;
    ext.single[cid].knowledge[node].push(extQ);
  }
  for (const k of Object.keys(ext.single[cid].knowledge)) {
    if (!ext.single[cid].knowledge[k].length) delete ext.single[cid].knowledge[k];
  }
  ext.essays[cid] = essays[cid] || [];
}

// ---------- v3.83.0：多选题独立产物（应用侧独立题池）----------
// ⚠️ 与单选产物**结构对称但物理分开**：多选答案多字母，混池会让"选一个"的判分语义失效。
// v3.84.0：匹配题（新题型）独立产物 —— 选项数 > 4 ⇒ 不与单选混池
// ⚠️ v4.0（T-21）：容器形状 —— 顶层只能是「cid → 课程桶」的映射，**不得预设 knowledge 键**。
//   旧写法 `= { knowledge: {} }` 把「课程桶」的形状碎片留在了顶层 ⇒ 产物顶层多出一个名为
//   "knowledge" 的**假课程键**（值是 {} ⇒ 0 题，但污染题池键空间）。
const matchExt = {};
for (const cid of PIPELINE_CIDS) {
  matchExt[cid] = { knowledge: {} };
  for (const q of matchResult[cid] || []) {
    const node = MATCH_NODE;
    if (!matchExt[cid].knowledge[node]) matchExt[cid].knowledge[node] = [];
    matchExt[cid].knowledge[node].push({
      stem: q.stem, opts: q.opts, ans: q.ans, diff: q.diff || '', hint: q.hint || '',
      kind: q.kind || '', qid: qid(cid, q.stem), match: true, matchKind: q.matchKind || ''
    });
  }
}
const matchYearExt = {};
for (const cid of PIPELINE_CIDS) {
  matchYearExt[cid] = {};
  for (const nodeId of Object.keys(matchYearBank[cid] || {})) {
    const items = matchYearBank[cid][nodeId];
    if (items.length) {
      matchYearExt[cid][nodeId] = items.map(it => ({ ...it, qid: qid(cid, it.stem) }));
    }
  }
}

// ⚠️ v4.0（T-21）：同上 —— 容器不得预设 knowledge 键（顶层只放真实课程码）。
const multiExt = {};
for (const cid of PIPELINE_CIDS) {
  multiExt[cid] = { knowledge: {} };
  for (const q of multiResult[cid] || []) {
    const node = (q.nodeId && COURSE_REGISTRY[cid] && COURSE_REGISTRY[cid].parser === 'lecture00504')
      ? q.nodeId : classifyCourseSingle(cid, q);
    if (!multiExt[cid].knowledge[node]) multiExt[cid].knowledge[node] = [];
    const extM = {
      stem: q.stem, opts: q.opts, ans: q.ans, diff: q.diff || "", hint: q.hint || "",
      kind: q.kind || "", qid: qid(cid, q.stem), multi: true
    };
    // v3.97.0：**显式分值透传**（00504 多选 3 分/题；考研政治 2 分/题）——
    //   漏传 ⇒ questionScore 走「多选 = 2 分」默认值 ⇒ 00504 整卷客观题满分算错（12 分 vs 15 分）。
    if (typeof q.score === "number") extM.score = q.score;
    multiExt[cid].knowledge[node].push(extM);
  }
  for (const k of Object.keys(multiExt[cid].knowledge)) {
    if (!multiExt[cid].knowledge[k].length) delete multiExt[cid].knowledge[k];
  }
}
const multiYearExt = {};
for (const cid of PIPELINE_CIDS) {
  multiYearExt[cid] = {};
  for (const nodeId of Object.keys(multiYearBank[cid] || {})) {
    const items = dedupeSmart(multiYearBank[cid][nodeId]);
    if (items.length) {
      multiYearExt[cid][nodeId] = items.map(it => ({ ...it, qid: qid(cid, it.stem), multi: true }));
    }
  }
}

// ---------- v3.97.0：**填空选词**独立产物（应用侧 BANK_CLOZE / YEAR_BANK_CLOZE）----------
// 与多选池同构：独立池 + 独立产物 + 独立节点。
// ⚠️ `fillBlank: true` 是**题型标记**（应用侧据此显示「填空选词」文案与正确答案文本）。
//   ⚠️ 不得复用 `cloze` 键——201 考研英语的**完形填空**已占用该键（v3.86.0）⇒ 两者语义会混。
// ⚠️ v4.0（T-21）：同上 —— 容器不得预设 knowledge 键（顶层只放真实课程码）。
const clozeExt = {};
for (const cid of PIPELINE_CIDS) {
  clozeExt[cid] = { knowledge: {} };
  for (const q of clozeResult[cid] || []) {
    // ---------- v4.0.6：**整篇多空**（形态②）——字段集与单空式**完全不同** ----------
    //   有 blanks / type / id / nodeId，**没有 ans**（判分走 blanks），fillBlank 必须是 false。
    //   ⚠️ 节点归属直接用 q.nodeId（'cloze'）——分类器是按题干关键词判的，整篇文章判不准。
    if (q.type === 'clozeMulti') {
      const nodeM = q.nodeId || 'cloze';
      if (!clozeExt[cid].knowledge[nodeM]) clozeExt[cid].knowledge[nodeM] = [];
      // v4.0.9（T-25）：**补 `hint`** —— 整篇多空题的解析（真题校注 + 20 条逐空解析）。
      //   ⚠️ 此前这里是**显式字段白名单**且**漏了 hint** ⇒ 解析器产出的 hint 在写产物时被丢弃
      //   ⇒ 整篇多空题 `hint` 恒为 undefined ⇒ 反馈条里**从无解析**（v4.0.8 真机验收实测确认）。
      //   ⚠️ hint **不进 stem**（改 stem 会重写 qid/指纹 ⇒ 波及 qid 覆盖门禁 / 事件层 / A/B 基线）。
      clozeExt[cid].knowledge[nodeM].push({
        id: q.id, nodeId: q.nodeId, type: q.type, stem: q.stem, blanks: q.blanks,
        score: q.score, src: q.src, fillBlank: false, qid: qid(cid, q.stem),
        hint: q.hint || ""
      });
      continue;
    }
    const node = (q.nodeId && COURSE_REGISTRY[cid] && COURSE_REGISTRY[cid].parser === 'lecture00504')
      ? q.nodeId : classifyCourseSingle(cid, q);
    if (!clozeExt[cid].knowledge[node]) clozeExt[cid].knowledge[node] = [];
    const extC = {
      stem: q.stem, opts: q.opts, ans: q.ans, diff: q.diff || "", hint: q.hint || "",
      kind: q.kind || "", qid: qid(cid, q.stem), fillBlank: true
    };
    if (typeof q.score === "number") extC.score = q.score;
    // v4.0.6：**数值型填空**元信息（00504「卢浮宫…1793」那道）——判分引擎据此走数值分支
    if (q.blankType) {
      extC.blankType = q.blankType;
      extC.blankTolerance = q.blankTolerance;
      extC.blankAnswer = q.blankAnswer;
    }
    clozeExt[cid].knowledge[node].push(extC);
  }
  for (const k of Object.keys(clozeExt[cid].knowledge)) {
    if (!clozeExt[cid].knowledge[k].length) delete clozeExt[cid].knowledge[k];
  }
}
const clozeYearExt = {};
for (const cid of PIPELINE_CIDS) {
  clozeYearExt[cid] = {};
  for (const nodeId of Object.keys(clozeYearBank[cid] || {})) {
    const items = dedupeSmart(clozeYearBank[cid][nodeId]);
    if (items.length) {
      clozeYearExt[cid][nodeId] = items.map(it => ({ ...it, qid: qid(cid, it.stem), fillBlank: true }));
    }
  }
}

// ⚠️ v4.0（T-21）：**题池键空间自检**（回归防线）—— 四个题池产物的顶层键必须全是真实课程码。
//   「桶形状」类缺陷（旧写法容器预设 knowledge 键）就是从这里漏出去的：产物里多一个假课程键，
//   值是 {} ⇒ 0 题，但会污染任何「按池键枚举课程」的逻辑 ⇒ 必须**在写产物前**就判红。
{
  const badKeys = [];
  for (const pair of [['BANK_EXT', ext.single], ['BANK_MULTI_EXT', multiExt],
                      ['BANK_MATCH_EXT', matchExt], ['BANK_CLOZE_EXT', clozeExt]]) {
    for (const k of Object.keys(pair[1])) {
      if (!PIPELINE_CIDS.includes(k)) badKeys.push(pair[0] + '.' + k);
    }
  }
  if (badKeys.length) {
    console.error('BUCKET-KEYS: 题池顶层出现非课程码键（桶形状缺陷）：' + badKeys.join(', ')
      + ' ⇒ 修正 parse_bank.js 里该池的**容器初始化**（容器只能是 cid → 桶，不得预设 knowledge 键）');
    process.exit(1);
  }
}

// 年份树按年归档（去重）
const yearExt = {};
for (const cid of Object.keys(COURSE_REGISTRY)) yearExt[cid] = {};
for (const cid of Object.keys(COURSE_REGISTRY)) {
  for (const nodeId of Object.keys(yearBank[cid] || {})) {
    // ⚠️ v3.88.0：同样用**严格去重**（题干 + 选项集合）——旧规则按「题干前 30 字符」判重，
    //   会把英语阅读题的**同模板题干**（不同文章）判成重复 ⇒ 年份真题卷丢题（实测 5 道）。
    const items = dedupeSmartStrict(yearBank[cid][nodeId]);
    // qid（阶段 3）：年份卷同样补 qid（纯新增字段）。
    //   年份卷与主库可能有同题干的不同副本 ⇒ qid 按 (cid, stem) 计算，
    //   与主库同题**一致** ⇒ 服务端可跨卷用同一 (cid, qid) 定位。
    if (items.length) yearExt[cid][nodeId] = items.map(it => ({ ...it, qid: qid(cid, it.stem) }));
  }
}

// ---------- 频次数据层（v3.57.0 批次 A，实现迁 lib/bank-freq.js）----------
const { qfreq, freqStemsUniverse } = buildQfreq(ext, yearExt);

// freq-merge.json 人工复核通道（方案 2.4）：键不存在 → 报错退出（笔误静默失效防线）
const FREQ_MERGE_PATH = path.join(ROOT, "freq-merge.json");
if (fs.existsSync(FREQ_MERGE_PATH)) {
  let merge;
  try {
    merge = JSON.parse(fs.readFileSync(FREQ_MERGE_PATH, "utf8"));
  } catch (e) {
    console.error("FREQ-MERGE: freq-merge.json 解析失败：" + e.message);
    process.exit(1);
  }
  for (const cid of Object.keys(merge || {})) {
    if (!qfreq[cid] || !freqStemsUniverse[cid]) {
      console.error("FREQ-MERGE: 课程 " + cid + " 无真年份卷，merge 组无效");
      process.exit(1);
    }
    for (const group of merge[cid]) {
      for (const key of group) {
        if (!freqStemsUniverse[cid].has(key)) {
          console.error("FREQ-MERGE: 键不在年份卷题干宇宙中（笔误？）：" + key);
          process.exit(1);
        }
      }
      const union = new Set();
      group.forEach(key => freqStemsUniverse[cid].get(key).forEach(yk => union.add(yk)));
      if (union.size < 2) continue;   // 与 stems 表"仅收 ≥2"口径一致
      group.forEach(key => { qfreq[cid].stems[key] = union.size; });
    }
  }
  console.log("FREQ-MERGE: 已应用 " + Object.keys(merge).length + " 个课程的合并组");
}


// ---------- T-38 P1（2026-12-04）：跨池字符串池化序列化（移动端体积 −~2.1MB 实测）----------
// 机制：十池 + QFREQ_EXT 的**值**（字符串与数字）进共享池（**首现顺序** ⇒ 构建确定性/幂等），
//   结构键不池化；文件尾 IIFE 解码器把池化数据重建回 window.BANK_EXT 等原名 ⇒
//   **运行时与全部消费方零改动**（桌面外链 / 手机 build-single 内联 / Node vm 沙箱三种加载都兼容）。
//   收益实测 −2,207,457 B（−36.4%）：大头是主库↔年份卷同题干副本的物理去重（运行时对象仍两份、语义不变）；
//   qid 值原样进池 ⇒ 存档/错题本键不受影响。等价性由 scripts/check-pool-decode.js 把关（已串进 npm test）。
//   ⚠️ 刻意不做记录数组化（方案 P1 的 B3 形态，再省 ~1.3MB）：解码需按题型形状重建，风险收益比差。
const __POOL_SOURCES = {
  BANK_EXT: ext.single, ESSAY_BANK_EXT: ext.essays, YEAR_BANK_EXT: yearExt, YEAR_ESSAY_EXT: yearEssays,
  BANK_MULTI_EXT: multiExt, YEAR_BANK_MULTI_EXT: multiYearExt, BANK_MATCH_EXT: matchExt,
  YEAR_BANK_MATCH_EXT: matchYearExt, BANK_CLOZE_EXT: clozeExt, YEAR_BANK_CLOZE_EXT: clozeYearExt,
  QFREQ_EXT: Object.fromEntries(PIPELINE_CIDS.filter(c => qfreq[c]).map(c => [c, { years: qfreq[c].years, nodes: qfreq[c].nodes, stems: qfreq[c].stems }]))
};
const __seen = new Map();
const __list = [];
const __encode = v => {
  if (typeof v === "string" || typeof v === "number") {
    let id = __seen.get(v);
    if (id === undefined) { id = __list.length; __seen.set(v, id); __list.push(v); }
    return id;
  }
  if (Array.isArray(v)) return v.map(__encode);
  if (v && typeof v === "object") {
    const o = {};
    for (const k of Object.keys(v)) o[k] = __encode(v[k]);
    return o;
  }
  return v;
};
const __pooledData = {};
for (const k of Object.keys(__POOL_SOURCES)) __pooledData[k] = __encode(__POOL_SOURCES[k]);

const js = `/* 自动生成：扩展题库（跨池池化序列化，T-38 P1 · 2026-12-04；运行 node parse_bank.js 重新生成）
   形态：window.__SHIXI_BANK_POOLED = [字符串池, 池化数据]；尾部解码器重建 window.BANK_EXT 等原名
   （运行时与全部消费方零改动；等价性门禁 scripts/check-pool-decode.js 已串进 npm test） */
window.__SHIXI_BANK_POOLED = ${JSON.stringify([__list, __pooledData])};
(function () {
  var pair = window.__SHIXI_BANK_POOLED, L = pair[0], D = pair[1];
  function dec(v) {
    if (typeof v === "number") return L[v];
    if (Array.isArray(v)) { var a = new Array(v.length); for (var i = 0; i < v.length; i++) a[i] = dec(v[i]); return a; }
    if (v && typeof v === "object") { var o = {}; for (var k in v) o[k] = dec(v[k]); return o; }
    return v;
  }
  for (var name in D) window[name] = dec(D[name]);
})();
`;
if (CHECK_ONLY) {
  console.log('CHECK-ONLY: 跳过 bank-ext.js 写入');
} else {
  fs.writeFileSync(path.join(ROOT, 'bank-ext.js'), js, 'utf8');
}

console.log('\n=== 年份真题归档（YEAR_BANK_EXT） ===');
for (const cid of PIPELINE_CIDS) {
  const ids = Object.keys(yearExt[cid] || {});
  console.log(cid + ': ' + ids.map(id => id + "(" + yearExt[cid][id].length + ")").join(", "));
}
console.log('\n=== 年份卷主观题归档（YEAR_ESSAY_EXT） ===');
for (const cid of PIPELINE_CIDS) {
  console.log(cid + ': ' + Object.entries(yearEssays[cid] || {}).map(([yid, arr]) => yid + "(" + arr.length + ")").join(", "));
}
console.log('\n=== 扩展题库统计（bank-ext.js） ===');
let totalSingle = 0, totalEssay = 0;
for (const cid of PIPELINE_CIDS) {
  const n = Object.values(ext.single[cid].knowledge).reduce((a, b) => a + b.length, 0);
  totalSingle += n;
  totalEssay += ext.essays[cid].length;
  console.log(cid + ' 单选 ' + n + ' / 主观 ' + ext.essays[cid].length);
}
console.log('TOTAL: ' + totalSingle + ' 单选 + ' + totalEssay + ' 主观');
console.log('ESSAY-GATE: 无答案/过短(<10字) 主观题剔除 ' + getEssayNoAnswer() + ' 道（应长期为 0，非 0 先查源文件漏答案块）');

// 频次数据层统计（v3.57.0 方案 2.1 验收判据）+ 灰带审计输出
{
  const parts = [];
  for (const cid of PIPELINE_CIDS) {
    const q = qfreq[cid];
    if (!q) { parts.push(cid + " skipped(无真年份卷)"); continue; }
    parts.push(cid + " years=" + q.years + " nodes=" + Object.keys(q.nodes).length + " stems(freq≥2)=" + Object.keys(q.stems).length);
  }
  console.log('QFREQ: ' + parts.join(' | '));
  console.log('QFREQ-NODEMISS: ' + PIPELINE_CIDS.map(cid => cid + "=" + (qfreq[cid] ? qfreq[cid]._nodeMiss : 0)).join(" "));
  for (const cid of PIPELINE_CIDS) {
    const q = qfreq[cid];
    if (!q) continue;
    if (process.argv.includes("--freq-audit")) {
      console.log('--- 灰带全量对（0.75≤Dice<1.0，' + cid + ' 共 ' + q._grayPairs.length + ' 对）---');
      q._grayPairs.forEach(p => console.log('[' + p.d + '] 《' + p.a + '》 ~ 《' + p.b + '》'));
    } else {
      console.log('QFREQ-GRAY: ' + cid + ' 灰带对 ' + q._grayPairs.length + '（--freq-audit 查看全量）');
    }
  }
}
if (!CHECK_ONLY) console.log('Saved bank-ext.js (' + js.length + ' bytes)');

// ============ --check-patch 裁决（v3.58.0）============
// 「未命中」（补答案/补解析片段在库中找不到题干）与「零命中」（opts_hint 失配）= 陈旧补录，
// 是 answer-patch 通道唯一的静默失效面（此前只打 ⚠、exit 0，CI 全绿，防线纯靠人眼）——
// 挡成红灯。多题命中/多副本放行属已登记的容忍口径，仅告警不拦。
if (CHECK_ONLY) {
  const fatal = pWarn.concat(hWarn).filter(w => w.includes('未命中') || w.includes('零命中'));
  const soft = pWarn.length + hWarn.length - fatal.length;
  console.log('\nCHECK-PATCH: 补录片段校验 —— 未命中/零命中 ' + fatal.length + ' 条 / 多题命中等软告警 ' + soft + ' 条');
  if (fatal.length) {
    fatal.forEach(w => console.log('  ✗ ' + w));
    process.exitCode = 1;
  } else {
    console.log('CHECK-PATCH: 全部片段命中 ✓');
  }
}
