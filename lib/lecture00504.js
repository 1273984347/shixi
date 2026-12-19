'use strict';

/**
 * lib/lecture00504.js —— 00504 艺术概论**专抽器**（资料型科目，与 808 同构）
 *
 * 为什么需要专抽器（实测，非推测）：
 *   通用解析器对 00504 **基本失效**——真题卷能吃出题干与选项，但**答案全为 null**
 *   （答案在文末「参考答案」区，不在题面行内）；多选/填空**完全吃不下**；
 *   08 主观题答案集是「无题号标题 + 编号采分点」形态（与 808 的「### N. 题干 + 参考答案」不同构）。
 *
 * 支持的 7 类源格式（实测自 资料/资料仓/00504_艺术概论/）：
 *   A) 真题卷 ×4          —— 题面区(###) + 答案区(##) 双区结构，答案区在文末
 *   B) 预测试卷 ×3        —— 同 A，但题面区是 ##、答案区是 ##（层级相反 ⇒ 不能靠层级区分）
 *   C) 自拟题库           —— 按七章分节（单选 / 多选 / 填空），答案在**每章末**一行
 *   D) 多选专项            —— 按七章分节，答案区是 **Markdown 表格**
 *   E) 填空专项            —— 按七章分节，答案区按章重排
 *   F) 主观题答案集（08）   —— `# 第N章` + `### 题干`（**无题号**）+ 编号采分点
 *   G) 主观题补充          —— `## 第N章` + `### 简答：/论述：题干` + 采分点正文
 *
 * 产出三个池（与既有池同形，下游去重/回填/频次层按形状取用）：
 *   single { stem, opts, ans, diff, hint, src, idx, kind, nodeId }
 *   multi  { ...同上, multi: true }
 *   cloze  { ...同上, fillBlank: true }   ← **填空选词**新题型
 *
 * ⚠️ 键名避坑：`cloze` 键**已被 201 考研英语的完形填空占用**（v3.86.0）⇒
 *   00504 的填空选词一律用 `fillBlank`，不得复用 `cloze`。
 * ⚠️ 只产出**有答案**的题 ⇒ 「无答案题为 0」的质检底线天然成立。
 */

const fs = require('fs');
const path = require('path');

// ---------- 节点 id（与 data/node-map.json 逐字一致，顺序也一致） ----------
// 七章 × 题型：7 单选章 + 多选 + 填空 + 7 简答章 + 论述 + review 兜底 = 18 节点
const CHAPTERS = [
  { n: 1, name: '导论', key: 'c1' },
  { n: 2, name: '艺术与审美', key: 'c2' },
  { n: 3, name: '艺术与社会', key: 'c3' },
  { n: 4, name: '艺术基本类型', key: 'c4' },
  { n: 5, name: '艺术创作基本要素', key: 'c5' },
  { n: 6, name: '现当代艺术理论', key: 'c6' },
  { n: 7, name: '艺术与新时代社会文化建设', key: 'c7' },
];
const CH_BY_NUM = {};
for (const c of CHAPTERS) CH_BY_NUM[c.n] = c;

const NODE_SINGLE = n => 'a504-single-' + (CH_BY_NUM[n] ? CH_BY_NUM[n].key : 'c1');
const NODE_SHORT = n => 'a504-short-' + (CH_BY_NUM[n] ? CH_BY_NUM[n].key : 'c1');
const NODE_MULTI = 'a504-multi';
const NODE_CLOZE = 'a504-cloze';
const NODE_ESSAY = 'a504-essay';
// ⚠️ v3.97.0：兜底节点 id 用**仓库惯例** 'review'（与 101/201/808 一致）——
//   parse-bank-test 的「两套词表键并存」断言按 id==='review' 豁免（且 review 不得带主观词表）。
const NODE_REVIEW = 'review';

// 题型分值（00504 真实卷面：单选 2 / 多选 3 / 填空 1 / 简答 7 / 论述 12）
const SCORE_SINGLE = 2, SCORE_MULTI = 3, SCORE_CLOZE = 1, SCORE_SHORT = 7, SCORE_ESSAY = 12;

const CN_NUM = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7 };
const OPT_LETTERS = 'ABCDEFGH';

// ---------- 基础文本工具 ----------
function readSourceText(full) {
  const text = fs.readFileSync(full, 'utf8');
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}
function toLines(text) {
  return String(text == null ? '' : text).replace(/\r\n?/g, '\n').split('\n');
}
function headingOf(line) {
  const m = /^\s*(#{1,6})\s+(.+?)\s*$/.exec(String(line || ''));
  return m ? { level: m[1].length, title: m[2].trim() } : null;
}
function nextLetter(L) {
  return String.fromCharCode(L.charCodeAt(0) + 1);
}
/** 归一化答案文本（去空白 + 全角转半角 + 去标点）——用于「同一个答案」的判定 */
function normText(s) {
  return String(s == null ? '' : s)
    .replace(/[\s\u3000]+/g, '')
    .replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[，。、；：？！“”‘’（）【】《》\-—…·]/g, '');
}
/** 标准答案 = 去掉括号异写后的首个写法（'雅与俗（雅俗之辨）' → '雅与俗'） */
function stdAnswer(s) {
  const t = String(s == null ? '' : s).trim();
  const m = /^([^（(]{1,20})[（(]/.exec(t);
  return (m ? m[1] : t).trim();
}
/** 从标题里抽章号（'第3章 艺术与社会' / '第6章 6.1' → 3 / 6） */
function chapterFromTitle(title) {
  const t = String(title || '');
  const m = /第\s*([一二三四五六七1-7])\s*章/.exec(t);
  if (!m) return null;
  const raw = m[1];
  const n = /^[1-7]$/.test(raw) ? parseInt(raw, 10) : CN_NUM[raw];
  return n && CH_BY_NUM[n] ? n : null;
}
/** 确定性伪随机（mulberry32）——候选词打乱必须可复现，否则产物每次构建都漂移 */
function seededRandom(seedStr) {
  let h = 2166136261 >>> 0;
  const s = String(seedStr || '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  let a = h >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffleWith(arr, rnd) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const t = out[i]; out[i] = out[j]; out[j] = t;
  }
  return out;
}

// ---------- 选项切分（字母连续性消费式扫描） ----------
// ⚠️ v3.96.0 盲审 F4/F5 的教训：不能用「纯正则前瞻」切选项——
//   选项正文里含 'X. ' 形态会被切成两项；含大写字母的选项正文会让旧的 `[^A-H]+?` 整题被丢。
//   ⇒ 判据：切点字母必须**连续递增**（A→B→C…），且首字母必须接上「期望的下一个字母」；
//     非连续的 'X. ' 视为上一个选项正文的一部分（不切）。
const OPT_MARK_RE = /([A-H])\s*[.、．]\s*/g;

/**
 * 切一行选项。
 * @param {string} line 该行文本
 * @param {string} expected 期望的首字母（跨行累积时 = 上一行末字母 + 1）
 * @returns {{opts:{letter:string,body:string}[], endLetter:string}|null} null = 这行不是选项行
 */
function splitOptsLine(line, expected) {
  const t = String(line || '').trim();
  if (!t) return null;
  const marks = [];
  OPT_MARK_RE.lastIndex = 0;
  let m;
  while ((m = OPT_MARK_RE.exec(t)) !== null) {
    marks.push({ letter: m[1], at: m.index, head: m[0].length });
  }
  if (!marks.length) return null;
  const first = marks[0];
  // 切点必须从行首开始（行首字母之前只能是空白）——否则是正文里的 'X. ' 形态
  if (first.at !== 0) return null;
  // 字母连续性：首字母必须正好是期望的那个
  if (first.letter !== expected) return null;
  const cuts = [];
  let exp = expected;
  for (const mk of marks) {
    if (mk.letter !== exp) continue;
    cuts.push(mk);
    exp = nextLetter(mk.letter);
    if (exp > 'H') break;
  }
  if (!cuts.length) return null;
  const opts = [];
  for (let i = 0; i < cuts.length; i++) {
    const start = cuts[i].at + cuts[i].head;
    const end = (i + 1 < cuts.length) ? cuts[i + 1].at : t.length;
    const body = t.slice(start, end).trim();
    if (!body) continue;
    opts.push({ letter: cuts[i].letter, body: body });
  }
  if (!opts.length) return null;
  return { opts: opts, endLetter: nextLetter(cuts[cuts.length - 1].letter) };
}

/**
 * 从 startIdx 起累积选项（可跨行）。
 * @returns {{opts:{letter:string,body:string}[], nextIdx:number, endLetter:string}}
 */
function collectOpts(L, startIdx, endIdx) {
  const opts = [];
  let expected = 'A';
  let i = startIdx;
  while (i < endIdx && opts.length < 8) {
    const raw = L[i];
    if (raw === undefined) break;
    const t = raw.trim();
    if (!t) { i++; continue; }
    if (headingOf(t)) break;                       // 章节标题 ⇒ 结束
    if (/^\d{1,3}\s*[.、．]/.test(t)) break;        // 下一个题号 ⇒ 结束
    const seg = splitOptsLine(t, expected);
    if (!seg) break;                                // 不是选项行 ⇒ 结束
    for (const o of seg.opts) opts.push(o);
    expected = seg.endLetter;
    i++;
  }
  return { opts: opts, nextIdx: i, endLetter: expected };
}

/**
 * 答案序列切分：'1. B　2. C' → [{n:1,text:'B'},{n:2,text:'C'}]
 * ⚠️ v3.97.0（盲审 B2）：题号分隔符**只认点号**（去掉顿号）——
 *   顿号会把注释句「第20、22、27题为教材表述性填空…」里的「22、」误当题号 22
 *   ⇒ 该注释行被当成答案行 ⇒ **真题第 22 题的正确答案被劫持成散文**。
 *   （题干解析仍保留顿号兼容；答案区一律点号，00504 源文件全部用点号。）
 */
function splitAnsItems(line) {
  const t = String(line || '');
  const re = /(\d{1,3})\s*[.．]\s*/g;
  const marks = [];
  let m;
  while ((m = re.exec(t)) !== null) marks.push({ n: parseInt(m[1], 10), at: m.index, head: m[0].length });
  const out = [];
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].at + marks[i].head;
    const end = (i + 1 < marks.length) ? marks[i + 1].at : t.length;
    const body = t.slice(start, end).trim();
    if (body) out.push({ n: marks[i].n, text: body });
  }
  return out;
}
/**
 * **答案行合法性判据**（v3.97.0 盲审 B2 修）：
 *   ① 允许 '> 答案：' 前缀（自拟题库章末答案行）；其它以 '>' 开头的行（引用/注释）⇒ **不是答案行**；
 *   ② 逐项切出的文本必须：非空、**≤30 字**、不含 markdown 标记（* / > / 冒号）⇒ 散文段落被挡；
 *   ③ 否则整行不算答案 ⇒ 邻行**劫持**答案的路径被切断。
 * ⚠️ 这条判据同时挡住两类实测劫持：
 *   · 真题卷答案区后的注释行 '> 注：第20、22、27题…'（劫持第 22 题）；
 *   · 填空专项的「填空题答题纪律」清单 '1. **动笔写**：不要只在脑子里…'（劫持第 1–5 题）。
 */
function ansLineItems(line) {
  let t = String(line || '').trim();
  if (!t) return null;
  if (/^>\s*答案\s*[:：]/.test(t)) t = t.replace(/^>\s*答案\s*[:：]\s*/, '');
  else if (t.charAt(0) === '>') return null;           // 引用/注释行 ⇒ 不是答案行
  const items = splitAnsItems(t);
  if (!items.length) return null;
  for (const it of items) {
    const b = it.text;
    if (!b || b.length > 30) return null;               // 散文/长句 ⇒ 不是答案
    if (/[*>]|:|：/.test(b)) return null;                // markdown 标记 ⇒ 不是答案
  }
  return items;
}

/** 「纯答案行」判据：去掉空白后形如 '1.B2.C' ⇒ 是答案序列行 */
function isPureAnsLine(line) {
  const t = String(line || '').replace(/[\s\u3000]+/g, '');
  if (!t) return false;
  return /^(?:\d{1,3}[.、．][A-H]{1,8})+$/.test(t);
}

// ---------- 章节 → 节点 ----------
function nodeForKind(kind, chapter) {
  if (kind === 'multi') return NODE_MULTI;
  if (kind === 'cloze') return NODE_CLOZE;
  if (kind === 'essay') return NODE_ESSAY;
  if (kind === 'short') return chapter ? NODE_SHORT(chapter) : NODE_REVIEW;
  if (kind === 'single') return chapter ? NODE_SINGLE(chapter) : NODE_REVIEW;
  return NODE_REVIEW;
}

// ---------- 节点关键词归章（预测试卷等**无章标题**的源文件用） ----------
let NODE_SRC = null;
function nodeSource() {
  if (NODE_SRC) return NODE_SRC;
  try {
    NODE_SRC = require('../data/node-map.json');
  } catch (e) {
    NODE_SRC = { courses: {} };
  }
  return NODE_SRC;
}
/**
 * **人工归章映射表**（v3.97.0）：预测试卷没有真题卷的「章节定位索引」表，只能靠关键词归章，
 * 而关键词对**同义/跨章**表述会判错（盲审实测：「形式风格分析」落 c1、「杜尚/现成品」落 c1、
 * 「苏州博物馆/贝聿铭」落 c3；「劳动创造了人本身」直接掉 review）。
 * ⇒ 这里用**人工核对过的题干片段**精确指定章节（片段刻意不含引号，避免弯引号匹配问题）。
 * 优先级：真题卷索引表 > 本表 > 关键词兜底。
 */
const MANUAL_CHAPTER = [
  ['界定"美的艺术"', 1], ['把艺术从工艺与科学中独立出来', 1], ['18世纪上半叶', 1], ['中国古代艺术四类型', 1],
  ['轮扁斫轮', 4], ['技近乎道', 4], ['庖丁解牛', 4], ['天有时，地有气', 4],
  ['苏富比', 3], ['二级市场', 3], ['艺术品再次流通', 3], ['艺术分配', 3],
  ['应物象形', 5],
  ['劳动创造了人本身', 6], ['形式风格分析', 5], ['现成品', 6], ['贝聿铭', 6], ['苏州博物馆', 6],
];
function chapterByManual(stem) {
  const s = String(stem || '');
  for (const [frag, ch] of MANUAL_CHAPTER) { if (s.indexOf(frag) >= 0) return ch; }
  return null;
}

/**
 * 按题干命中关键词数归章（节点 id 形如 a504-single-c3 / a504-short-c2）。
 * @param {string} stem 题干
 * @param {'single'|'short'} kind 题型（决定看哪套词表）
 * @returns {number|null} 章号；无法归章 ⇒ null
 */
function chapterByKeywords(stem, kind) {
  const nodes = (nodeSource().courses || {})['00504'] || [];
  const key = kind === 'short' ? 'essayKeywords' : 'singleKeywords';
  const s = String(stem || '');
  let best = null, bestScore = 0;
  for (const n of nodes) {
    const prefix = kind === 'short' ? 'a504-short-' : 'a504-single-';
    if (String(n.id).indexOf(prefix) !== 0) continue;
    const kws = n[key] || [];
    let sc = 0;
    for (const k of kws) { if (k && s.indexOf(k) >= 0) sc++; }
    if (sc > bestScore) { bestScore = sc; best = n.id; }
  }
  if (bestScore <= 0) return null;
  if (!best) return null;
  const m = /-c(\d)$/.exec(best);
  return m ? parseInt(m[1], 10) : null;
}

// ---------- 试卷类（真题卷 / 预测试卷） ----------
function paperKindOf(title) {
  const t = String(title || '');
  if (/多项选择题/.test(t)) return 'multi';
  if (/单项选择题/.test(t)) return 'single';
  if (/填空题/.test(t)) return 'cloze';
  if (/简答题/.test(t)) return 'short';
  if (/论述题/.test(t)) return 'essay';
  return null;
}
/** 题型标题的**分值**（'每小题7分' → 7；'本大题共4小题，每小题7分' → 7） */
function scoreOfTitle(title) {
  const t = String(title || '');
  const m = /每\s*小题\s*(\d+(?:\.\d+)?)\s*分/.exec(t);
  if (m) return parseFloat(m[1]);
  return 0;
}

/** 真题卷末尾的「真题—教材章节定位索引」表 ⇒ 题号 → { chapter, kind } */
function parseIndexTable(L) {
  const map = {};
  for (const line of L) {
    const m = /^\s*\|\s*(\d{1,3})\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|/.exec(line);
    if (!m) continue;
    const no = parseInt(m[1], 10);
    const kindTxt = m[2];
    const locate = m[3];
    const ch = chapterFromTitle(locate);
    let kind = null;
    if (/单选/.test(kindTxt)) kind = 'single';
    else if (/多选/.test(kindTxt)) kind = 'multi';
    else if (/填空/.test(kindTxt)) kind = 'cloze';
    else if (/简答/.test(kindTxt)) kind = 'short';
    else if (/论述/.test(kindTxt)) kind = 'essay';
    if (!no || !kind) continue;
    map[no] = { chapter: ch, kind: kind };
  }
  return map;
}

/**
 * 解析一份「试卷类」源文件（真题卷 / 预测试卷）。
 * @returns {{single:[], multi:[], cloze:[], essays:[], stats:{}}}
 */
function parsePaper(text, sourceName) {
  const src = String(sourceName || '');
  const L = toLines(text);
  const stats = { skippedNoAns: 0, skippedBadOpts: 0, skippedNoChapter: 0, noAnswerZone: [] };

  // ① 收集标题并按题型分区（每型：第 1 个 = 题面区，第 2 个 = 答案区）
  const zones = { single: [], multi: [], cloze: [], short: [], essay: [] };
  const heads = [];
  L.forEach((line, i) => {
    const h = headingOf(line);
    if (!h) return;
    heads.push({ i: i, level: h.level, title: h.title });
    const k = paperKindOf(h.title);
    if (k) zones[k].push({ i: i, level: h.level, title: h.title });
  });
  /** 某标题所在区间的结束行（下一个标题行 - 1） */
  function zoneEnd(headIdx) {
    for (let j = headIdx + 1; j < L.length; j++) { if (headingOf(L[j])) return j; }
    return L.length;
  }

  const indexMap = parseIndexTable(L);   // 题号 → 章节（真题卷有索引表时命中）
  const hints = {};                      // 题号 → 逐题解析（跨题型区合并；真题卷题号全局连续 ⇒ 不冲突）
  const out = { single: [], multi: [], cloze: [], essays: [] };

  // ② 客观题（单选 / 多选）
  for (const kind of ['single', 'multi']) {
    const zs = zones[kind];
    if (!zs.length) continue;
    const paper = zs[0];
    const ansZone = zs[1] || null;
    const pFrom = paper.i + 1, pTo = zoneEnd(paper.i);
    if (!ansZone) { stats.noAnswerZone.push(kind); continue; }
    const aFrom = ansZone.i + 1, aTo = zoneEnd(ansZone.i);
    const ansMap = {};
    const localHints = {};
    for (let i = aFrom; i < aTo; i++) {
      const t = L[i].trim();
      if (!t) continue;
      const ansItems = ansLineItems(t);
      if (ansItems) {
        for (const it of ansItems) {
          const letters = it.text.replace(/[^A-H]/g, '');
          if (letters) ansMap[it.n] = letters;
        }
        continue;
      }
      // ⚠️ v3.97.0：**逐题解析**——真题卷形态「- 第4题：金钟奖（音乐）…」、
      //   预测试卷形态「- 1：夏尔·巴托18世纪法国界定…」。
      //   ⚠️ 原实现在遇到非「纯答案行」时 break ⇒ 解析块整段被跳过 ⇒ 00504 全库零解析。
      //   ⇒ 改为「不 break，继续扫到区尾」；非答案行只尝试匹配解析行。
      const hm = /^-\s*(?:第)?(\d{1,3})(?:题)?\s*[:：]\s*(.+)$/.exec(t);
      if (hm) {
        const h = hm[2].trim();
        if (h.length >= 4) localHints[parseInt(hm[1], 10)] = h;
      }
    }
    Object.assign(hints, localHints);
    // 题面
    let i = pFrom;
    while (i < pTo) {
      const m = /^\s*(\d{1,3})\s*[.、．]\s*(.+?)\s*[（(]\s*[）)]\s*$/.exec(L[i]);
      if (!m) { i++; continue; }
      const no = parseInt(m[1], 10);
      const stem = m[2].trim();
      const co = collectOpts(L, i + 1, pTo);
      i = co.nextIdx;
      if (co.opts.length < 4) { stats.skippedBadOpts++; continue; }
      const letters = (co.opts.map(o => o.letter).join(''));
      const ans = ansMap[no] || '';
      if (!ans) { stats.skippedNoAns++; continue; }
      // 答案必须落在选项内（否则用户永远判错）
      for (const L2 of ans) { if (letters.indexOf(L2) < 0) { stats.skippedNoAns++; ans = ''; break; } }
      if (!ans) continue;
      const idxInfo = indexMap[no];
      let chapter = (idxInfo && idxInfo.chapter) || chapterByManual(stem) || chapterByKeywords(stem, kind);
      // ⚠️ v3.97.0（盲审 M3）：标记**归章来源** —— 真题卷的「章节定位索引」最权威，
      //   人工核对表次之，关键词兜底最弱 ⇒ 同题干多副本统一时按此优先级取章。
      const chapterSrc = (idxInfo && idxInfo.chapter) ? 'index' : (chapterByManual(stem) ? 'manual' : 'kw');
      if (!chapter) stats.skippedNoChapter++;
      const item = {
        stem: stem,
        opts: co.opts.map(o => o.letter + '. ' + o.body),
        ans: ans,
        diff: '', hint: hints[no] || '', src: src, idx: no,
        kind: '', nodeId: nodeForKind(kind, chapter), _chapter: chapter, _chapterSrc: chapterSrc,
        score: kind === 'multi' ? SCORE_MULTI : SCORE_SINGLE,
      };
      if (kind === 'multi') item.multi = true;
      out[kind].push(item);
    }
  }

  // ③ 填空题（题面：题干含 ______；答案：答案区文本）
  {
    const zs = zones.cloze;
    if (zs.length) {
      const paper = zs[0];
      const ansZone = zs[1] || null;
      const pFrom = paper.i + 1, pTo = zoneEnd(paper.i);
      const ansMap = {};
      if (ansZone) {
        const aFrom = ansZone.i + 1, aTo = zoneEnd(ansZone.i);
        for (let i = aFrom; i < aTo; i++) {
          const t = L[i].trim();
          if (!t) continue;
          const items = ansLineItems(t);          // ⚠️ v3.97.0：答案行合法性判据（防邻行劫持）
          if (!items) continue;                    // ⚠️ 非答案行 ⇒ **跳过**（不是 break：注释行夹在答案中间）
          for (const it of items) ansMap[it.n] = it.text;
        }
      } else stats.noAnswerZone.push('cloze');
      let i = pFrom;
      while (i < pTo) {
        const m = /^\s*(\d{1,3})\s*[.、．]\s*(.+)$/.exec(L[i]);
        if (!m) { i++; continue; }
        const no = parseInt(m[1], 10);
        const stem = m[2].trim();
        i++;
        if (!/_{3,}|＿{2,}|—{3,}/.test(stem)) continue;   // 没有挖空 ⇒ 不是填空题
        const ansText = (ansMap[no] || '').trim();
        if (!ansText) { stats.skippedNoAns++; continue; }
        const idxInfo = indexMap[no];
        let chapter = (idxInfo && idxInfo.chapter) || chapterByManual(stem) || chapterByKeywords(stem, 'single');
        const chapterSrc = (idxInfo && idxInfo.chapter) ? 'index' : (chapterByManual(stem) ? 'manual' : 'kw');
        if (!chapter) stats.skippedNoChapter++;
        out.cloze.push({
          stem: stem, ans: stdAnswer(ansText), ansText: ansText,
          diff: '', hint: '', src: src, idx: no, kind: '',
          nodeId: NODE_CLOZE, score: SCORE_CLOZE, fillBlank: true,
          _chapter: chapter, _chapterSrc: chapterSrc,
        });
      }
    }
  }

  // ④ 主观题（简答 / 论述）：答案区形态 '**28. 题干**' + 正文
  for (const kind of ['short', 'essay']) {
    const zs = zones[kind];
    if (!zs.length) continue;
    const paper = zs[0];
    const ansZone = zs[1] || null;
    const pFrom = paper.i + 1, pTo = zoneEnd(paper.i);
    if (!ansZone) { stats.noAnswerZone.push(kind); continue; }
    const aFrom = ansZone.i + 1, aTo = zoneEnd(ansZone.i);
    const score = scoreOfTitle(ansZone.title) || (kind === 'short' ? SCORE_SHORT : SCORE_ESSAY);
    // 题面（题干）
    const paperItems = {};
    for (let i = pFrom; i < pTo; i++) {
      const m = /^\s*(\d{1,3})\s*[.、．]\s*(.+)$/.exec(L[i]);
      if (!m) continue;
      paperItems[parseInt(m[1], 10)] = m[2].trim();
    }
    // 答案区
    let cur = null;
    const push = () => {
      if (!cur) return;
      const no = cur.no;
      const stem = paperItems[no] || cur.stem;
      const body = cur.body.join('\n').trim();
      if (!stem || body.replace(/\s/g, '').length < 10) return;
      const idxInfo = indexMap[no];
      let chapter = (idxInfo && idxInfo.chapter) || chapterByKeywords(stem, 'short');
      if (!chapter) stats.skippedNoChapter++;
      out.essays.push({
        stem: stem, answer: body, src: src, idx: no,
        type: kind === 'short' ? 'short' : 'essay',
        nodeId: nodeForKind(kind, chapter), score: score,
      });
      cur = null;
    };
    for (let i = aFrom; i < aTo; i++) {
      const line = L[i];
      const m = /^\s*\*\*\s*(\d{1,3})\s*[.、．]\s*(.+?)\*\*\s*(.*)$/.exec(line);
      if (m) {
        push();
        const tail = (m[3] || '').replace(/^[:：]\s*/, '').trim();
        cur = { no: parseInt(m[1], 10), stem: m[2].trim(), body: tail ? [tail] : [] };
        continue;
      }
      if (cur) {
        const bt = line.trim();
        // ⚠️ v3.97.0（盲审 M1 收尾）：答案正文遇到 markdown 分隔线 / 引用行 ⇒ **截断**
        //   （真题卷 '---' 之后是下一节；预测试卷 '> 自测建议：…' 不是答案内容）
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(bt) || /^>\s?/.test(bt)) { push(); continue; }
        cur.body.push(line);
      }
    }
    push();
  }

  return { single: out.single, multi: out.multi, cloze: out.cloze, essays: out.essays, stats: stats };
}

// ---------- 自拟题库（按七章分节，答案在每章末一行） ----------
function parseBank(text, sourceName) {
  const src = String(sourceName || '');
  const L = toLines(text);
  const out = { single: [], multi: [], cloze: [], essays: [], stats: { skippedNoAns: 0, skippedBadOpts: 0 } };
  let chapter = null;
  let kind = null;                 // 当前分节：'single' | 'multi' | 'cloze'
  let pending = [];                // 当前分节的题（待回填答案）
  let ansMap = {};                 // 当前章的答案表（题号 → 答案文本）

  const flush = () => {
    for (const q of pending) {
      // ⚠️ v3.97.0：答案表按**题号**索引，而题对象里的题号字段是 `idx`（不是 `no`）
      //   ⇒ 原写法 ansMap[q.no] 恒为 undefined ⇒ 全员 skippedNoAns（实测 69 道全丢）。
      const raw = ansMap[q.idx];
      if (!raw) { out.stats.skippedNoAns++; continue; }
      // ⚠️ v3.97.0：**题型标记不能看 `kind`** —— `kind` 是**认知打标位**（know/think…），
      //   题对象里恒为 '' ⇒ 原判定把多选推进单选池、把填空（答案是中文）按字母过滤后丢弃
      //   （实测：多选 14 道混入 single、填空 21 道全丢）。⇒ 改看题型专属标记。
      if (q.fillBlank === true) {
        const a = stdAnswer(raw);
        if (!a) { out.stats.skippedNoAns++; continue; }
        q.ans = a; q.ansText = raw;
        out.cloze.push(q);
      } else {
        const letters = String(raw).replace(/[^A-H]/g, '');
        if (!letters) { out.stats.skippedNoAns++; continue; }
        const optLetters = q.opts.map(o => o.charAt(0)).join('');
        let ok = true;
        for (const ch of letters) if (optLetters.indexOf(ch) < 0) { ok = false; break; }
        if (!ok) { out.stats.skippedNoAns++; continue; }
        q.ans = letters;
        if (q.multi === true) out.multi.push(q); else out.single.push(q);
      }
    }
    pending = [];
  };

  for (let i = 0; i < L.length; i++) {
    const line = L[i];
    const h = headingOf(line);
    if (h) {
      const ch = chapterFromTitle(h.title);
      if (ch) {                          // 新的一章 ⇒ 先结算上一章
        flush();
        chapter = ch; ansMap = {}; kind = null;
        continue;
      }
      const t = h.title.replace(/\*\*/g, '').trim();
      if (/^单选/.test(t)) { flush(); kind = 'single'; continue; }
      if (/^多选/.test(t)) { flush(); kind = 'multi'; continue; }
      if (/^填空/.test(t)) { flush(); kind = 'cloze'; continue; }
      continue;
    }
    const t = line.trim();
    if (!t) continue;
    // 章末答案行：'> 答案：1.B　2.C …'
    const am = /^>\s*答案[:：]\s*(.+)$/.exec(t);
    if (am) {
      for (const it of splitAnsItems(am[1])) ansMap[it.n] = it.text;
      continue;
    }
    // ⚠️ v3.97.0：**分节行不是标题**（自拟题库用 '**单选**' 独立成行，不是 '# 单选'）
    //   ⇒ 原实现只认 headingOf ⇒ kind 恒 null ⇒ 该文件一题都抽不到（实测 0 题）。
    // ⚠️ v3.97.0：**分节切换绝不能 flush** —— 本文件的答案在**每章末**一行，
    //   章末才 flush；分节处 flush 会拿**空答案表**结算全章 ⇒ 全员 skippedNoAns（实测 69 道全丢）。
    //   ⇒ 分节处只改 kind；每题自带 kind ⇒ 章末统一结算时按题型分别解释答案。
    const sec = /^\*\*\s*(单选|多选|填空)\s*\*\*$/.exec(t);
    if (sec) { kind = sec[1] === '单选' ? 'single' : (sec[1] === '多选' ? 'multi' : 'cloze'); continue; }
    if (!kind) continue;
    if (kind === 'cloze') {
      const m = /^(\d{1,3})\s*[.、．]\s*(.+)$/.exec(t);
      if (!m) continue;
      const stem = m[2].trim();
      if (!/_{3,}|＿{2,}|—{3,}/.test(stem)) continue;
      pending.push({
        stem: stem, ans: '', opts: [], diff: '', hint: '', src: src,
        idx: parseInt(m[1], 10), kind: '', nodeId: NODE_CLOZE, score: SCORE_CLOZE,
        fillBlank: true, _chapter: chapter,
      });
      continue;
    }
    const m = /^(\d{1,3})\s*[.、．]\s*(.+?)\s*[（(]\s*[）)]$/.exec(t);
    if (!m) continue;
    const co = collectOpts(L, i + 1, L.length);
    i = co.nextIdx - 1;
    if (co.opts.length < 4) { out.stats.skippedBadOpts++; continue; }
    const item = {
      stem: m[2].trim(), ans: '', opts: co.opts.map(o => o.letter + '. ' + o.body),
      diff: '', hint: '', src: src, idx: parseInt(m[1], 10), kind: '',
      nodeId: nodeForKind(kind, chapter), score: kind === 'multi' ? SCORE_MULTI : SCORE_SINGLE,
      _chapter: chapter, _chapterSrc: 'file',
    };
    if (kind === 'multi') item.multi = true;
    pending.push(item);
  }
  flush();
  return out;
}

// ---------- 多选专项（答案区 = Markdown 表格） ----------
function parseMultiDrill(text, sourceName) {
  const src = String(sourceName || '');
  const L = toLines(text);
  const out = { multi: [], stats: { skippedNoAns: 0, skippedBadOpts: 0 } };
  let chapter = null;
  let inAnswers = false;
  const items = [];
  const ansMap = {};
  for (let i = 0; i < L.length; i++) {
    const line = L[i];
    const h = headingOf(line);
    if (h) {
      if (/参考答案|答案与干扰项/.test(h.title)) { inAnswers = true; continue; }
      const ch = chapterFromTitle(h.title);
      if (ch) { chapter = ch; continue; }
      continue;
    }
    const t = line.trim();
    if (!t) continue;
    if (inAnswers) {
      const m = /^\|\s*(\d{1,3})\s*\|\s*([A-H]{1,8})\s*\|/.exec(t);
      if (m) ansMap[parseInt(m[1], 10)] = m[2];
      continue;
    }
    const m = /^\*\*\s*(\d{1,3})\s*[.、．]\s*(.+?)\s*[（(]\s*[）)]\s*\*\*$/.exec(t);
    if (!m) continue;
    const no = parseInt(m[1], 10);
    const stem = m[2].trim();
    const co = collectOpts(L, i + 1, L.length);
    i = co.nextIdx - 1;
    if (co.opts.length < 4) { out.stats.skippedBadOpts++; continue; }
    items.push({ no: no, stem: stem, opts: co.opts.map(o => o.letter + '. ' + o.body) });
  }
  for (const it of items) {
    const ans = ansMap[it.no] || '';
    if (!ans) { out.stats.skippedNoAns++; continue; }
    const optLetters = it.opts.map(o => o.charAt(0)).join('');
    let ok = true;
    for (const ch of ans) if (optLetters.indexOf(ch) < 0) { ok = false; break; }
    if (!ok) { out.stats.skippedNoAns++; continue; }
    out.multi.push({
      stem: it.stem, opts: it.opts, ans: ans, diff: '', hint: '', src: src, idx: it.no,
      kind: '', nodeId: NODE_MULTI, score: SCORE_MULTI, multi: true,
      _chapter: chapter, _chapterSrc: 'file',
    });
  }
  return out;
}

// ---------- 填空专项（题面按章；答案区按章重排） ----------
function parseClozeDrill(text, sourceName) {
  const src = String(sourceName || '');
  const L = toLines(text);
  const out = { cloze: [], stats: { skippedNoAns: 0 } };
  let chapter = null;
  let inAnswers = false;
  const items = [];
  const ansMap = {};
  for (let i = 0; i < L.length; i++) {
    const line = L[i];
    const h = headingOf(line);
    if (h) {
      if (/参考答案/.test(h.title)) { inAnswers = true; continue; }
      const ch = chapterFromTitle(h.title);
      if (ch) { chapter = ch; continue; }
      continue;
    }
    const t = line.trim();
    if (!t) continue;
    if (inAnswers) {
      const items2 = ansLineItems(t);         // ⚠️ v3.97.0：防「答题纪律」清单劫持答案
      if (!items2) continue;
      for (const it of items2) ansMap[it.n] = it.text;
      continue;
    }
    const m = /^(\d{1,3})\s*[.、．]\s*(.+)$/.exec(t);
    if (!m) continue;
    const stem = m[2].trim();
    if (!/_{3,}|＿{2,}|—{3,}/.test(stem)) continue;
    items.push({ no: parseInt(m[1], 10), stem: stem, chapter: chapter });
  }
  for (const it of items) {
    const raw = ansMap[it.no];
    if (!raw) { out.stats.skippedNoAns++; continue; }
    const a = stdAnswer(raw);
    if (!a) { out.stats.skippedNoAns++; continue; }
    out.cloze.push({
      stem: it.stem, ans: a, ansText: raw, diff: '', hint: '', src: src, idx: it.no,
      kind: '', nodeId: NODE_CLOZE, score: SCORE_CLOZE, fillBlank: true, _chapter: it.chapter,
      _chapterSrc: 'file',
    });
  }
  return out;
}

// ---------- 主观题集（08 答案集 / 主观题补充） ----------
/**
 * 形态：`# 第N章` + `### 题干`（**无题号**）+ 采分点正文。
 * ⚠️ 采分点行 '1. …（1分）' 的编号**不是题号** ⇒ 只把 `###` 标题当题，绝不按编号切题。
 */
function parseEssaySet(text, sourceName) {
  const src = String(sourceName || '');
  const L = toLines(text);
  const out = { essays: [], stats: { skippedShort: 0 } };
  let chapter = null;
  let heads = [];
  const titleIdx = [];          // **所有**标题行号（body 边界用）
  L.forEach((line, i) => {
    const h = headingOf(line);
    if (!h) return;
    titleIdx.push(i);
    const ch = chapterFromTitle(h.title);
    if (ch && h.level <= 2) { chapter = ch; return; }   // 章标题
    // ⚠️ v3.97.0：**必须把当前章号记进 heads** —— 否则循环结束后统一用「最后的章号」
    //   ⇒ 08 答案集的全部题都落第 7 章（实测 39 道错落 c7）。
    if (h.level >= 3) heads.push({ i: i, level: h.level, title: h.title, chapter: chapter });
  });
  // ⚠️ v3.97.0（盲审 M1）：body 的结束边界必须是**下一个任意标题行**（含章标题 H1/H2）——
  //   原实现只用「下一个 H3」做边界 ⇒ 08 答案集里每章最后一道题会把
  //   `---` 与下一章标题「# 第2章 艺术与审美」一并吞进参考答案正文（实测 16/74 道）。
  const bodyEnd = from => {
    for (const i of titleIdx) { if (i >= from) return i; }
    return L.length;
  };
  for (let k = 0; k < heads.length; k++) {
    const hd = heads[k];
    const from = hd.i + 1;
    const to = bodyEnd(from);          // ⚠️ 任意标题行即为边界（不再跨章吞标题）
    let stem = hd.title.trim();
    let type = null;
    const chapterOfItem = hd.chapter;
    // 题干前缀：'【真题·2025.4简答】' / '【真题·2024.10论述】' / '简答：' / '论述：'
    let m = /^【[^】]*?简答[^】]*】\s*(.+)$/.exec(stem);
    if (m) { type = 'short'; stem = m[1].trim(); }
    if (!type) {
      m = /^【[^】]*?论述[^】]*】\s*(.+)$/.exec(stem);
      if (m) { type = 'essay'; stem = m[1].trim(); }
    }
    if (!type) {
      m = /^简答[:：]\s*(.+)$/.exec(stem);
      if (m) { type = 'short'; stem = m[1].trim(); }
    }
    if (!type) {
      m = /^论述[:：]\s*(.+)$/.exec(stem);
      if (m) { type = 'essay'; stem = m[1].trim(); }
    }
    if (!type) {
      // '重点题：xxx' ⇒ 简答形态（答案集里重点题均为 3—4 采分点形态）
      m = /^重点题[:：]\s*(.+)$/.exec(stem);
      if (m) { type = 'short'; stem = m[1].trim(); }
    }
    if (!type) { stem = stem.replace(/^重点题[:：]\s*/, '').trim(); type = 'short'; }
    // ⚠️ v3.97.0（盲审 M1 收尾）：正文里还要去掉 **markdown 分隔线与引用行**——
    //   章节边界处的 '---' 与 '> 自测建议：…' 不是答案内容（实测 19/74 道尾部带 '---'）。
    const body = L.slice(from, to)
      .filter(x => !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(x))
      .filter(x => !/^\s*>\s?/.test(x))
      .join('\n').trim();
    if (!body) { out.stats.skippedShort++; continue; }
    if (body.replace(/\s/g, '').length < 10) { out.stats.skippedShort++; continue; }
    out.essays.push({
      stem: stem, answer: body, src: src, idx: out.essays.length + 1,
      type: type, nodeId: nodeForKind(type, chapterOfItem),
      _chapter: chapterOfItem, _chapterSrc: 'file',
      score: type === 'short' ? SCORE_SHORT : SCORE_ESSAY,
    });
  }
  return out;
}

// ---------- 填空候选词生成（**填空选词**新题型的关键） ----------
/**
 * 为每道填空题生成 4 个候选词（1 正 + 3 扰），并把答案改成**候选词的位置字母**。
 * 干扰项来源（按优先级）：同文件同章其他题的答案 → 同文件其他章 → 全库填空答案池。
 * ⚠️ 必须**去重**（归一化后相同者只留一个）——否则会出现两个正确选项 ⇒ 判分必错。
 * ⚠️ 必须**确定性**（种子取自题干）⇒ 产物可复现，生成物门禁不会因随机漂移判红。
 * @param {Array} clozeItems 填空题数组（会被就地改写 opts/ans）
 * @param {Array} pool 全库填空答案池（用于补不足的干扰项）
 * @returns {{used:number, dropped:number}} dropped = 候选不足未入池的题数
 */
function buildClozeOptions(clozeItems, pool) {
  // ⚠️ v3.97.0（盲审 B1，阻断级）：**先快照原始答案**再生成候选——
  //   原实现就地改写 `it.ans`（词 → 字母），而干扰项来源读的是 `other.ans`
  //   ⇒ 第 2 题捞到的干扰项是第 1 题留下的**裸字母**（实测 98 道里 62 道三个干扰项全是字母
  //   ⇒ 用户「三选一必中」，答对率结构性虚高）。⇒ 词必须先全部快照，候选生成完再统一改写 ans。
  const orig = clozeItems.map(it => stdAnswer(it.ans || it.ansText || ''));
  const byChapter = new Map();
  for (let i = 0; i < clozeItems.length; i++) {
    const key = clozeItems[i]._chapter || 0;
    if (!byChapter.has(key)) byChapter.set(key, []);
    byChapter.get(key).push(i);
  }
  const allAns = (pool || []).map(x => stdAnswer(x.ans || x.ansText || '')).filter(Boolean);
  let used = 0, dropped = 0;
  const keep = [];
  for (let i = 0; i < clozeItems.length; i++) {
    const it = clozeItems[i];
    const right = orig[i];
    if (!right) { dropped++; continue; }
    const chap = byChapter.get(it._chapter || 0) || [];
    const cand = [];
    const seen = new Set([normText(right)]);
    const push = (txt) => {
      const t = stdAnswer(txt);
      if (!t) return;
      const nk = normText(t);
      if (!nk || seen.has(nk)) return;
      seen.add(nk); cand.push(t);
    };
    for (const j of chap) { if (j !== i) push(orig[j]); if (cand.length >= 3) break; }
    for (let j = 0; j < clozeItems.length; j++) { if (j !== i) push(orig[j]); if (cand.length >= 3) break; }
    for (const a of allAns) { push(a); if (cand.length >= 3) break; }
    if (cand.length < 3) { dropped++; continue; }
    const picks = [right].concat(cand.slice(0, 3));
    const rnd = seededRandom(it.stem || String(it.idx));
    const shuffled = shuffleWith(picks, rnd);
    const ansIdx = shuffled.findIndex(x => normText(x) === normText(right));
    if (ansIdx < 0) { dropped++; continue; }
    it.opts = shuffled.map((w, i) => OPT_LETTERS[i] + '. ' + w);
    it.ans = OPT_LETTERS[ansIdx];
    it.ansText = right;
    // ---------- v4.0.6：**数值型填空**标记 ----------
    //   判据：答案文本是**纯数字** ⇒ 该空按数值判定（容差 0），不是逐字比对。
    //   ⚠️ 判据只看答案本身、不看题干 ⇒ 零编造；全库只有「卢浮宫…1793」这一道是纯数字。
    //   ⚠️ blankAnswer 记**原始答案文本**（不是字母）——数值判定要的是数值本身。
    if (/^\d+(?:\.\d+)?$/.test(right)) {
      it.blankType = 'number';
      it.blankTolerance = 0;
      it.blankAnswer = right;
    }
    used++;
    keep.push(it);
  }
  return { used: used, dropped: dropped };
}

// ---------- 教材摘录 hint（v3.97.0：给「源文件没有解析」的客观题补教材依据）----------
// ⚠️ 为什么不凭空写解析：自拟题库/专项练习的源文件**确实没有**逐题解析 ⇒ 编造 = 造假。
// ⇒ 改为**可追溯**的 hint：从《教材整理》七章笔记里定位最相关的小节，摘录其要点并标明出处。
// ⚠️ 匹配口径：题干的中文二元组（去高频停用词）命中小节正文的个数；最高分 <2 ⇒ **不给**（宁可缺，不可乱指）。
const TB_STOP = new Set(('艺术|的是|下列|属于|称为|体现|提出|明确|划分|以下|哪些|不是|可以|认为|主要|基本|关于|对于|以及|或者|一种|一些|这个|那个|什么|为什么|怎样|如何|已知|根据|按照|通过|进行|其中|各自|共同|说法|正确|错误|选项|中出现|以下|中的是|是哪|是指|成为|用作|作为|称为|主要|包括|例如|如|等|与|和|的|是|在|不|有|被|把|对|及|由|从|到|这|那|它|其|以|之|该|为|中|上|下|人|一|二|三|四|五|六|七|八|九|十|、|。|，|？|！').split('|'));
function grams(s) {
  const out = [];
  const t = String(s || '').replace(/[^\u4e00-\u9fa5]/g, '');
  for (let i = 0; i + 2 <= t.length; i++) {
    const g = t.slice(i, i + 2);
    if (!TB_STOP.has(g)) out.push(g);
  }
  return out;
}
/** 读取《教材整理》七章笔记 ⇒ [{ ch, sections: [{ no, title, text }] }] */
function loadTextbookNotes(rootDir) {
  const dir = path.join(rootDir, '教材整理');
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter(n => /^0\d_第\d章/.test(n)).sort(); } catch (e) { return out; }
  for (const name of names) {
    const chm = name.match(/第(\d)章/);
    if (!chm) continue;
    const ch = parseInt(chm[1], 10);
    let text = '';
    try { text = fs.readFileSync(path.join(dir, name), 'utf8').replace(/^\uFEFF/, ''); } catch (e) { continue; }
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const sections = [];
    let cur = null;
    for (const line of lines) {
      const h = headingOf(line);
      if (h) {
        const noM = /^(\d+\.\d+)/.exec(h.title) || /^(\d+\.\d+\.\d+)/.exec(h.title);
        if (noM) {
          cur = { no: noM[1], title: h.title.replace(/^\d+\.\d+(\.\d+)?\s*/, '').trim(), text: '' };
          sections.push(cur);
        } else if (/^(一|二|三|四|五|六)、/.test(h.title)) {
          cur = null;                     // 「章节框架 / 高频考点速记 / 已考真题索引」不是可摘录的小节
        }
        continue;
      }
      if (!cur) continue;
      if (/^\s*(\||[-*+]\s|>\s?)/.test(line)) continue;   // 表格/列表/引用行不作摘录正文
      cur.text += line.trim() + '\n';
    }
    out.push({ ch: ch, sections: sections });
  }
  return out;
}
/** 给缺 hint 的题补教材摘录（就地写 hint） */
function applyTextbookHints(items, notes) {
  let hit = 0, miss = 0;
  const flat = [];
  for (const n of notes) for (const s of n.sections) if (s.text.trim()) flat.push({ ch: n.ch, no: s.no, title: s.title, text: s.text.trim() });
  for (const q of items) {
    if (q.hint) continue;
    const gs = grams(q.stem);
    if (!gs.length) { miss++; continue; }
    let best = null, bestScore = 0;
    for (const s of flat) {
      let sc = 0;
      for (const g of gs) if (s.text.indexOf(g) >= 0) sc++;
      if (sc > bestScore) { bestScore = sc; best = s; }
    }
    if (!best || bestScore < 2) { miss++; continue; }
    // ⚠️ 摘录清洗：去掉 markdown 标记、编号、分值括注、列表符（避免把 '**'、'(2分)' 端给用户）
    const first = (best.text.split(/\n/).find(x => x.trim().length >= 8) || '')
      .replace(/\*\*/g, '')
      .replace(/^[\d.、\s]+/, '')
      .replace(/（\d+分）/g, '')
      .replace(/\(\d+分\)/g, '')
      .replace(/^[-*+>\s]+/, '')
      .trim();
    const cut = first.length > 90 ? first.slice(0, 90) + '…' : first;
    if (cut.length < 8) { miss++; continue; }
    q.hint = '【教材 第' + best.ch + '章 ' + best.no + ' ' + best.title + '】' + cut;
    hit++;
  }
  return { hit: hit, miss: miss, sections: flat.length };
}

// ---------- 汇总扫描 ----------
/**
 * 递归扫描 00504 目录，产出三池 + 主观题池。
 * @param {string} rootDir 科目根目录
 * @returns {{single:[], multi:[], cloze:[], essays:[], files:[]}}
 */
function scanCourse00504(rootDir, fsMod) {
  const fsx = fsMod || fs;
  const pathx = path;
  const root = String(rootDir);
  const files = [];
  (function walk(dir) {
    let ents = [];
    try { ents = fsx.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) {
      const full = pathx.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && /\.md$/i.test(e.name)) files.push(full);
    }
  })(root);

  const out = { single: [], multi: [], cloze: [], essays: [], files: [] };
  for (const full of files) {
    const rel = pathx.relative(root, full).split(pathx.sep).join('/');
    const base = pathx.basename(full);
    let text = '';
    try { text = readSourceText(full); } catch (e) { continue; }
    let r = null;
    if (/真题|预测试卷/.test(base)) r = parsePaper(text, rel);
    else if (/补充题库/.test(base)) r = parseBank(text, rel);
    else if (/多选专项/.test(base)) r = parseMultiDrill(text, rel);
    else if (/填空专项/.test(base)) r = parseClozeDrill(text, rel);
    else if (/主观题答案集|主观题补充/.test(base)) r = parseEssaySet(text, rel);
    if (!r) continue;
    const cnt = {
      single: (r.single || []).length,
      multi: (r.multi || []).length,
      cloze: (r.cloze || []).length,
      essays: (r.essays || []).length,
    };
    if (!cnt.single && !cnt.multi && !cnt.cloze && !cnt.essays) continue;
    out.single.push(...(r.single || []));
    out.multi.push(...(r.multi || []));
    out.cloze.push(...(r.cloze || []));
    out.essays.push(...(r.essays || []));
    out.files.push({ file: rel, count: cnt, stats: r.stats || {} });
  }
  // ⚠️ v3.97.0（盲审 M3）：**同题干归章统一** ——
  //   同一道题在真题卷（走「章节定位索引」归章，最权威）与预测试卷/专项练习（走关键词兜底归章）
  //   可能落在**不同章** ⇒ 用户在「单选 · 第N章」节点下会练到别的章的题（实测 9 组填空 + 1 组单选冲突）。
  //   ⇒ 按权威度统一：真题卷索引表(index) > 源文件章标题(file) > 关键词兜底(kw)。
  const CH_RANK = { index: 4, manual: 3, file: 2, kw: 1 };
  const unifyChapter = (items, rebuild) => {
    const best = new Map();
    for (const it of items) {
      const k = normText(it.stem);
      const rank = CH_RANK[it._chapterSrc || 'kw'] || 1;
      const cur = best.get(k);
      if (!cur || rank > cur.rank) best.set(k, { ch: it._chapter, rank: rank });
    }
    for (const it of items) {
      const b = best.get(normText(it.stem));
      if (!b || !b.ch) continue;
      it._chapter = b.ch;
      if (rebuild) it.nodeId = rebuild(it, b.ch);
    }
  };
  unifyChapter(out.single, (it, ch) => nodeForKind('single', ch));
  unifyChapter(out.cloze, null);
  unifyChapter(out.essays.filter(e => e.type === 'short'), (it, ch) => nodeForKind('short', ch));

  // ⚠️ v3.97.0：**教材摘录 hint** —— 源文件没有逐题解析的客观题，从《教材整理》定位小节并摘录要点
  const tbNotes = loadTextbookNotes(root);
  out.textbookHints = applyTextbookHints(out.single.concat(out.multi), tbNotes);

  // 填空候选词（同文件内优先 ⇒ 先按文件分组生成，再用全库池补足）
  const pool = out.cloze.map(c => ({ ans: c.ans || c.ansText || '' }));
  const clozeRes = buildClozeOptions(out.cloze, pool);
  out.clozeStats = clozeRes;
  return out;
}

module.exports = {
  parsePaper: parsePaper,
  parseBank: parseBank,
  parseMultiDrill: parseMultiDrill,
  parseClozeDrill: parseClozeDrill,
  parseEssaySet: parseEssaySet,
  scanCourse00504: scanCourse00504,
  buildClozeOptions: buildClozeOptions,
  splitOptsLine: splitOptsLine,
  splitAnsItems: splitAnsItems,
  isPureAnsLine: isPureAnsLine,
  normText: normText,
  stdAnswer: stdAnswer,
  chapterFromTitle: chapterFromTitle,
  nodeForKind: nodeForKind,
  NODE_SINGLE: NODE_SINGLE, NODE_SHORT: NODE_SHORT, NODE_MULTI: NODE_MULTI,
  NODE_CLOZE: NODE_CLOZE, NODE_ESSAY: NODE_ESSAY, NODE_REVIEW: NODE_REVIEW,
  SCORE_SINGLE: SCORE_SINGLE, SCORE_MULTI: SCORE_MULTI, SCORE_CLOZE: SCORE_CLOZE,
  SCORE_SHORT: SCORE_SHORT, SCORE_ESSAY: SCORE_ESSAY,
  CHAPTERS: CHAPTERS,
};
