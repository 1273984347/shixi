/**
 * lib/course-classify.js —— 科目专属的节点归属（v3.82.0 接考研）
 *
 * 为什么需要它（v3.82.0）：
 *   通用关键词词表（data/node-map.json 的 singleKeywords / essayKeywords）对**自考三门**够用，
 *   但考研两科的题源结构完全不同，**光靠题干关键词表达不出来**：
 *     · 101 思想政治理论：真题按公开大纲的题号分段（单选 1-4 马原 / 5-11 毛中特 / 12-15 思修法治 /
 *       16 时政 / 多选 17-20 马原 / 21-27 毛中特 / 28-32 思修法治 / 33 时政）；
 *       非真题题源按**源文件名**分模块（死记硬背题/马原.md、教材整理/03_中国近现代史纲要.md …）；
 *       另有一批题源在题干里带**模块前缀**（「唯物史观-社会意识相对独立性」「政经-货币职能」）。
 *     · 201 英语（一）：真题按 Section 分段（完形 1-20 / 阅读 Part A 21-40 / 新题型 Part B 41-45 /
 *       翻译 Part C 46-50），题干是**纯英文**，没有任何中文章节词 ⇒ 只能靠题号区间 + 题型特征。
 *
 *   ⇒ 把「学科专属归属」从通用词表里拆出来，按 cid 分派；
 *     **自考三门走原词表路径（行为逐字不变 ⇒ 老档零回归）**，考研走规则表。
 *
 * 规则数据化在 data/course-sections.json（可被测试逐条断言、可被审计工具读），
 * 节点 id 的**单点定义源**仍是 data/node-map.json（两边必须对齐，由测试钉死）。
 *
 * 判定顺序（先具体后兜底）：
 *   ① 源文件名 → 模块（sourceModules）
 *   ② 源文件正则 → 题号区间 → 节点（fileRanges）
 *   ③ 题干前缀 → 模块（prefixModules，最长前缀优先）
 *   ④ 通用词表（node-map.json 的 singleKeywords / essayKeywords）
 *   ⑤ review 兜底（保证每题知识树可达）
 */
const path = require('path');
const { ROOT } = require('./paths');
const { NODE_MAP, ESSAY_NODE_TABLE, firstKeywordNode } = require('./bank-node-map');

// ⚠️ 容错：临时目录场景（tests/parse-bank-test.js 把 lib/ + data/node-map.json 拷进
//   %TEMP% 跑真解析器）里若没带 course-sections.json，**不能炸**——
//   退化到「只用通用词表」即可（自考三门行为不变；考研那几门在临时目录里无规则 ⇒ 走 review）。
let SECTIONS = {};
try {
  SECTIONS = require(path.join(ROOT, 'data', 'course-sections.json'));
} catch (e) {
  SECTIONS = {};
}

// 规则表按 cid 索引（缺科目 ⇒ 空规则 ⇒ 只走通用词表）。
// v3.82.0：**科目专属附加表**（data/course-sections-<cid>.json）覆盖主表同键——
//   201 的题型分段表有 17 卷逐年核对的数据，单独成文件免得主表膨胀到不可读；
//   附加表优先（它更权威、实测过），主表补其余部分。
function ruleFor(cid) {
  const r = (SECTIONS[cid] && typeof SECTIONS[cid] === 'object') ? SECTIONS[cid] : {};
  let extra = {};
  try {
    extra = require(path.join(ROOT, 'data', 'course-sections-' + cid + '.json'));
  } catch (e) { extra = {}; }
  return Object.assign({}, r, extra && typeof extra === 'object' ? extra : {});
}

// 题干**特征词**兜底（defaults / essayDefaults）：题型特征比通用词表更可靠
//   （如完形题的「____」「【考点】」、新题型的「【答案】+ 观点匹配题」）。
function nodeFromFeatures(rule, stem, which) {
  const feats = which === 'essay' ? rule.essayDefaults : rule.defaults;
  if (!feats || typeof feats !== 'object') return null;
  const s = String(stem || '');
  if (!s) return null;
  for (const node of Object.keys(feats)) {
    const list = feats[node];
    if (Array.isArray(list) && list.some(k => k && s.includes(k))) return node;
  }
  return null;
}

/** 区间表查表：idx 落在哪个区间就返回哪个节点。 */
function nodeFromRanges(ranges, idx) {
  if (!Array.isArray(ranges) || typeof idx !== 'number' || !isFinite(idx)) return null;
  for (const r of ranges) {
    if (!r || typeof r.from !== 'number' || typeof r.to !== 'number') continue;
    if (idx >= r.from && idx <= r.to) return r.node;
  }
  return null;
}

/**
 * 源文件 → 区间表。
 * ⚠️ 键是**正则**（不是子串）：子串匹配会误伤「07_真题分模块归类整理.md」这类
 *   含「真题」二字但不是真题卷的文件 ⇒ 真题分段规则会错套到它身上。
 */
function rangesFromFile(rule, src) {
  const fr = rule.fileRanges;
  if (!fr || typeof fr !== 'object' || !src) return null;
  for (const key of Object.keys(fr)) {
    if (key.charAt(0) === '_') continue;          // 说明性键
    let re;
    try { re = new RegExp(key); } catch (e) { continue; }
    if (re.test(src)) return fr[key];
  }
  return null;
}

/**
 * 题干前缀 → 模块。
 * 取题干开头到第一个空白 / 星号 / 括号之前的片段，再剥掉尾部连字符。
 *   「唯物史观-社会意识相对独立性 **（肖1000第103题）…」 → 「唯物史观」
 * 最长前缀优先（「马原原理」先于「马原」命中）。
 */
function nodeFromPrefix(rule, stem) {
  const pm = rule.prefixModules;
  if (!pm || typeof pm !== 'object') return null;
  const head = String(stem || '')
    .split(/[s*（(【[]/)[0]
    .replace(/[-—–].*$/, '')
    .trim();
  if (!head) return null;
  let best = null, bestLen = 0;
  for (const key of Object.keys(pm)) {
    if (key.charAt(0) === '_') continue;
    if (head.indexOf(key) === 0 && key.length > bestLen) { best = pm[key]; bestLen = key.length; }
  }
  return best;
}

/**
 * 单选题节点归属。
 * @param {string} cid 科目代码
 * @param {{stem:string, src?:string, idx?:number}} q 题
 * @returns {string} 节点 id
 */
function classifyCourseSingle(cid, q) {
  const rule = ruleFor(cid);
  const stem = (q && q.stem) || '';
  const src = (q && q.src) || '';
  const idx = q && typeof q.idx === 'number' ? q.idx : null;

  // ① 源文件名 → 模块
  if (rule.sourceModules && Object.prototype.hasOwnProperty.call(rule.sourceModules, src)) {
    return rule.sourceModules[src];
  }
  // ② 源文件正则 → 题号区间 → 节点
  const ranges = rangesFromFile(rule, src);
  if (ranges) {
    const n = nodeFromRanges(ranges, idx);
    if (n) return n;
  }
  // ③ 题干前缀 → 模块
  const p = nodeFromPrefix(rule, stem);
  if (p) return p;
  // ④ 题干特征词（题型级兜底：完形 / 新题型 / 翻译 …）
  const f = nodeFromFeatures(rule, stem, 'single');
  if (f) return f;
  // ⑤ 通用词表（自考三门走这里；考研无词表时也走这里）
  return firstKeywordNode(NODE_MAP[cid] || [], stem);
}

/**
 * 主观题节点归属。
 * @param {string} cid 科目代码
 * @param {{stem:string, src?:string}} e 题
 * @returns {string} 节点 id
 */
function classifyCourseEssay(cid, e) {
  const rule = ruleFor(cid);
  const stem = (e && e.stem) || '';
  const src = (e && e.src) || '';
  const idx = e && typeof e.idx === 'number' ? e.idx : null;

  if (rule.sourceModules && Object.prototype.hasOwnProperty.call(rule.sourceModules, src)) {
    return rule.sourceModules[src];
  }
  // ② 源文件正则 → 题号区间 → 节点（考研真题分析题 34-38 按模块严格排列 ⇒ 区间可靠）
  const ranges = rangesFromFile(rule, src);
  if (ranges) {
    const n = nodeFromRanges(ranges, idx);
    if (n) return n;
  }
  const p = nodeFromPrefix(rule, stem);
  if (p) return p;
  const f = nodeFromFeatures(rule, stem, 'essay');
  if (f) return f;
  return firstKeywordNode(ESSAY_NODE_TABLE[cid] || [], stem);
}

// ---------- 按科目的解析策略 ----------
// 与 SECTIONS（节点归属规则）是两件事：那份管「题归哪个知识点」，
// 这份管「源文件的哪种写法能被解析出来」。默认值 = 现有三门自考课的既有行为。
let PARSE_PROFILES = {};
try {
  PARSE_PROFILES = require(path.join(ROOT, 'data', 'parse-profiles.json'));
} catch (e) {
  PARSE_PROFILES = {};
}
const PARSE_DEFAULTS = { essayTagTypes: [], numberedQuestion: false };

/**
 * 取某科目的解析策略（缺科目 ⇒ 默认策略 = 老行为）。
 * @param {string} cid 科目代码
 * @returns {{essayTagTypes:string[], numberedQuestion:boolean}}
 */
function parseProfile(cid) {
  const defs = PARSE_PROFILES && PARSE_PROFILES.defaults ? PARSE_PROFILES.defaults : PARSE_DEFAULTS;
  const p = (PARSE_PROFILES && PARSE_PROFILES[cid]) || {};
  return {
    essayTagTypes: (p.essayTagTypes || defs.essayTagTypes || []).slice(),
    numberedQuestion: p.numberedQuestion === undefined
      ? (defs.numberedQuestion === true)
      : !!p.numberedQuestion,
    // v3.83.0：材料题（"结合材料回答问题："）是否算**论述型**主观题（essay）
    //   —— 考研政治卷面的主观题是 5 道**分析题**（essay 型，10 分/道）；
    //   自考三门的材料题口径不变（默认 false ⇒ 逐字不变）。
    materialEssay: p.materialEssay === undefined ? false : !!p.materialEssay
  };
}

module.exports = { classifyCourseSingle, classifyCourseEssay, parseProfile, SECTIONS, PARSE_PROFILES };
