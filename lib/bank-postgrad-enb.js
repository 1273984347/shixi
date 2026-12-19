'use strict';
/**
 * 考研英语（一）Section II Part B（新题型）解析器
 *
 * 纯函数：parsePostgradNewType(text, sourceName) -> { groups: [...] }
 * - 不依赖 fs / 不修改全局状态 / 同样输入两次输出完全一致（幂等）
 *
 * 源文件真实形态（2026-11 实测 17 卷，2010–2026）：
 *   ## Section II Part B（新题型，10分）
 *   **Directions:** ...
 *   [选项池 / 文章骨架 / 排序链]        <- 题面区（body）
 *   41. 【答案】B                       <- 答案区（answer area）
 *   【解析】...
 *
 * 四种子题型（题面结构优先、Directions 关键词兜底）：
 *   blank   句段填空（段落内嵌 __41__ 标记）
 *   order   段落排序（题面含 "排序链：41. → A → 42. ..." 之类排布链）
 *   heading 小标题匹配（题面含独占一行的 "41. ______" / "__41__" 标记）
 *   opinion 观点匹配（题号为人物名，原卷人物观点原文未入库）
 */

const LETTERS = 'ABCDEFGH';
const ITEM_NUMS = [41, 42, 43, 44, 45];

const RE_SECTION_B = /^##\s*Section\s+II\s+Part\s+B\b/i;
const RE_SECTION_C = /^##\s*Section\s+II\s+Part\s+C\b/i;
const RE_POOL_LINE = /^\s*\[?([A-H])[\.\]]\s+(\S.*)$/;
const RE_PLACEHOLDER = /^\[(多余干扰项|已知位置段|干扰项)\]/;
const RE_ITEM_START = /^\s*(4[1-5])\s*\.?\s*(.*)$/;
const RE_MARKER_STANDALONE = /^(?:__)?(4[1-5])(?:__)?\s*\.?\s*_*\s*$/;
const RE_MARKER_INLINE = /__(4[1-5])__/g;
const RE_ANSWER = /【答案】\s*([A-H])/;
const RE_EXPL = /【解析】/;
const RE_LABEL = /【标签】/;
const RE_DISTRACTORS = /^\s*干扰项排除/;
const RE_FOOTER = /^\s*\*\*\s*干扰项|^\s*干扰项[:：]/;
const RE_ARROW = /→/;
const RE_OPTION_MENTION = /[A-H]\s*项/;

function clean(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

function findSection(lines) {
  const start = lines.findIndex((l) => RE_SECTION_B.test(l));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (RE_SECTION_C.test(lines[i]) || /^##\s/.test(lines[i])) { end = i; break; }
  }
  return { start, end };
}

/** 答案区起点：题号行（41.–45.）且本行或紧邻下一非空行含【答案】 */
function findAnswerStart(sec) {
  for (let i = 0; i < sec.length; i++) {
    const line = sec[i];
    if (RE_ARROW.test(line)) continue;
    const m = RE_ITEM_START.exec(line);
    if (!m) continue;
    if (RE_ANSWER.test(line)) return i;
    for (let j = i + 1; j <= i + 2 && j < sec.length; j++) {
      if (!sec[j].trim()) continue;
      if (RE_ANSWER.test(sec[j])) return i;
      break;
    }
  }
  return -1;
}

/** 题面区选项池：字母升序；占位标记（[多余干扰项] 等）不计入 */
function extractPool(body) {
  const map = new Map();
  for (const line of body) {
    const m = RE_POOL_LINE.exec(line);
    if (!m) continue;
    const letter = m[1];
    const text = clean(m[2]);
    if (!text || RE_PLACEHOLDER.test(text)) continue;
    if (!map.has(letter)) map.set(letter, text);
  }
  return Array.from(map.entries())
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([letter, text]) => ({ letter, text }));
}

/** 答案区切块：每个题号一块 */
function splitAnswerBlocks(sec, from) {
  const blocks = new Map();
  let cur = null;
  for (let i = from; i < sec.length; i++) {
    const line = sec[i];
    if (RE_FOOTER.test(line)) { cur = null; continue; }
    if (/^\s*---\s*$/.test(line)) { cur = null; continue; }
    const m = RE_ITEM_START.exec(line);
    if (m && !RE_ARROW.test(line)) {
      cur = { num: Number(m[1]), rest: clean(m[2]), lines: [] };
      blocks.set(cur.num, cur);
      continue;
    }
    if (cur) cur.lines.push(line);
  }
  return blocks;
}

function blockAnswer(block) {
  for (const line of block.lines) {
    const m = RE_ANSWER.exec(line);
    if (m) return m[1];
  }
  const m = RE_ANSWER.exec(block.rest);
  return m ? m[1] : '';
}

/** 解析正文（不含【标签】行） */
function blockExplanation(block) {
  const start = block.lines.findIndex((l) => RE_EXPL.test(l));
  const lines = start >= 0 ? block.lines.slice(start) : block.lines;
  const out = [];
  for (const line of lines) {
    if (RE_LABEL.test(line)) break;
    out.push(line);
  }
  return clean(out.join(' ').replace(/【解析】/, ''));
}

/**
 * 观点概述：取解析首段中"人物观点"的描述，但必须去掉两处泄漏：
 *   1) 选项字母引用（"F项前半句…"）——否则直接点名答案
 *   2) 括号内的英文原句（"（should have been closed down…）"）——否则与选项池逐字可匹配
 */
function opinionSummary(block) {
  const start = block.lines.findIndex((l) => RE_EXPL.test(l));
  if (start < 0) return '';
  let text = '';
  for (let i = start; i < block.lines.length; i++) {
    const line = block.lines[i];
    if (RE_DISTRACTORS.test(line) || RE_LABEL.test(line)) break;
    text += (text ? ' ' : '') + line;
  }
  text = clean(text.replace(/【解析】/, ''));
  const optIdx = text.search(RE_OPTION_MENTION);
  if (optIdx >= 0) text = text.slice(0, optIdx);
  // 去掉英文原句（会与选项池逐字重合，等于泄题），保留中文括注
  text = text.replace(/[A-Za-z]{2,}(?:[ ,'’-]+[A-Za-z]{2,})*/g, '');
  text = text.replace(/（\s*[，、]?\s*）/g, '');
  text = text.replace(/关键词对应[:：]?/, '');
  return clean(text.replace(/[，、。；]\s*$/, ''));
}

function blockLabel(block) {
  for (const line of block.lines) {
    if (RE_LABEL.test(line)) return clean(line.replace(RE_LABEL, '').replace(/[【】]/g, ''));
  }
  return '';
}

/**
 * 排序链：'**排序链：41. → A → 42. ...**' 或 'F → 41. ______ → 42. ...'
 * 返回 [{slot:41} | {letter:'A'}, ...]
 */
function findChain(body) {
  for (const line of body) {
    if (!RE_ARROW.test(line)) continue;
    if (!/4[1-5]/.test(line)) continue;
    const tokens = line
      .replace(/\*/g, '')
      .split('→')
      .map((t) => clean(t).replace(/_+/g, '').replace(/[.。]$/, '').trim())
      .filter(Boolean);
    const seq = [];
    for (const t of tokens) {
      const dm = /(4[1-5])/.exec(t);
      if (dm) { seq.push({ slot: Number(dm[1]) }); continue; }
      if (/^[A-H]$/.test(t)) { seq.push({ letter: t }); }
    }
    if (seq.length) return seq;
  }
  return null;
}

/** 题面中独占一行的空标记（heading 型）：'41. ______' / '__41__' */
function findStandaloneMarkers(body) {
  const map = new Map();
  body.forEach((line, i) => {
    const m = RE_MARKER_STANDALONE.exec(clean(line));
    if (m) map.set(Number(m[1]), i);
  });
  return map;
}

/** 题面段落内嵌的空标记（blank 型）：'... grammar. __41__ You begin ...' */
function findInlineMarkers(body) {
  const map = new Map();
  body.forEach((line, i) => {
    if (RE_MARKER_STANDALONE.test(clean(line))) return; // 独占一行的归 heading 型
    RE_MARKER_INLINE.lastIndex = 0;
    let m;
    while ((m = RE_MARKER_INLINE.exec(line)) !== null) {
      map.set(Number(m[1]), { index: i, line });
    }
  });
  return map;
}

/** 空标记行之后的下一个段落（heading 型的被标题段落） */
function paragraphAfter(body, markerIndex) {
  for (let i = markerIndex + 1; i < body.length; i++) {
    const line = body[i];
    if (!line.trim()) continue;
    if (RE_MARKER_STANDALONE.test(clean(line))) continue;
    return clean(line);
  }
  return '';
}

/**
 * 内嵌空标记所在段落的"下一段"（7选5 判题常需后文线索）。
 * 遇到下一个小标题 / 引用 / 选项行 / 中文标签即停，避免把下一题的信息带进来。
 */
function paragraphFollowing(body, markerIndex) {
  for (let i = markerIndex + 1; i < body.length; i++) {
    const line = body[i].trim();
    if (!line) continue;
    if (line.startsWith('>')) return '';
    if (/^\*\*.+\*\*$/.test(line)) return '';
    if (RE_POOL_LINE.test(line)) return '';
    if (RE_PLACEHOLDER.test(line)) return '';
    if (!/[A-Za-z]/.test(line) && /[:：]\s*$/.test(line)) return '';
    if (RE_MARKER_STANDALONE.test(line)) return '';
    return clean(line);
  }
  return '';
}

/** 空标记所在段落之前是否为小标题（bold-only 行） */
function precedingSubheading(body, markerIndex) {
  for (let i = markerIndex - 1; i >= 0; i--) {
    const line = body[i].trim();
    if (!line) continue;
    if (line.startsWith('>')) return '';
    const m = /^\*\*(.+)\*\*$/.exec(line);
    if (m) return clean(m[1]);
    return '';
  }
  return '';
}

function detectKind(dirsText, body, blocks) {
  if (findChain(body)) return 'order';
  for (const b of blocks.values()) {
    if (b.rest && !RE_ANSWER.test(b.rest) && !/^__/.test(b.rest)) return 'opinion';
  }
  if (findStandaloneMarkers(body).size) return 'heading';
  if (findInlineMarkers(body).size) return 'blank';
  if (/wrong order|reorganize/i.test(dirsText)) return 'order';
  if (/heading|subheading/i.test(dirsText)) return 'heading';
  if (/person'?s opinion/i.test(dirsText)) return 'opinion';
  return 'blank';
}

/**
 * 排序题题干：还原"文章排布骨架"（题面视角），把其它空位标成"（第N空）"，
 * 固定段落给出全文——这样上下文完整且不泄漏其它空的答案。
 */
function orderStem(chain, target, poolByLetter) {
  const parts = [];
  chain.forEach((el, i) => {
    if (el.slot === target) {
      parts.push('【第' + el.slot + '空】______');
      return;
    }
    if (el.slot != null) {
      parts.push('（第' + el.slot + '空）');
      return;
    }
    const t = poolByLetter.get(el.letter);
    parts.push('【' + el.letter + '段】' + (t || ''));
  });
  return parts.join('\n\n');
}

function buildStem(kind, num, body, chain, poolByLetter, block) {
  const Q = '______ 处应填入下列哪一项？';
  if (kind === 'heading') {
    const markers = findStandaloneMarkers(body);
    const idx = markers.get(num);
    if (idx == null) return '';
    const ctx = paragraphAfter(body, idx);
    if (!ctx) return '';
    return '【本空对应段落】\n' + ctx + '\n\n' + Q;
  }
  if (kind === 'blank') {
    const markers = findInlineMarkers(body);
    const hit = markers.get(num);
    if (!hit) return '';
    const sub = precedingSubheading(body, hit.index);
    const ctx = clean(hit.line.replace(/__(4[1-5])__/g, '______'));
    if (!ctx) return '';
    const nxt = paragraphFollowing(body, hit.index);
    return (sub ? '【小标题】' + sub + '\n\n' : '') +
      '【含空段落】\n' + ctx + '\n\n' +
      (nxt ? '【下一段】\n' + nxt + '\n\n' : '') + Q;
  }
  if (kind === 'order') {
    if (!chain) return '';
    if (!chain.some((el) => el.slot === num)) return '';
    return '【题型】段落排序：下列段落被打乱后填入第 ' + num + ' 空，使其构成连贯文章。\n\n' +
      '【文章排布（其余空未给出内容）】\n' + orderStem(chain, num, poolByLetter) + '\n\n' + Q;
  }
  // opinion：题号为人物名；原卷人物观点原文未入库，用解析中的观点概述代替
  const name = block.rest;
  if (!name) return '';
  const summary = opinionSummary(block);
  return '【人物】' + name + '\n\n【其观点】\n' +
    (summary || '（原卷人物观点原文未入库，依据解析概述）') + '\n\n' + Q;
}

function parsePostgradNewType(text, sourceName) {
  const groups = [];
  if (typeof text !== 'string' || !text) return { groups };
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const secRange = findSection(lines);
  if (!secRange) return { groups };
  const sec = lines.slice(secRange.start, secRange.end);

  const answerStart = findAnswerStart(sec);
  if (answerStart < 0) return { groups };
  const body = sec.slice(0, answerStart);
  const dirsText = clean(body.filter((l) => /Directions/i.test(l)).join(' '));

  const pool = extractPool(body);
  if (pool.length < 5) return { groups }; // 题面缺选项池，无法构成可答的选择题

  const blocks = splitAnswerBlocks(sec, answerStart);
  const kind = detectKind(dirsText, body, blocks);
  const poolByLetter = new Map(pool.map((p) => [p.letter, p.text]));
  const chain = kind === 'order' ? findChain(body) : null;

  const opts = pool.map((p) => p.letter + '. ' + p.text);
  const items = [];
  for (const num of ITEM_NUMS) {
    const block = blocks.get(num);
    if (!block) continue;
    const ans = blockAnswer(block);
    if (!ans || LETTERS.indexOf(ans) < 0) continue; // 答案缺失/非法 → 不产出
    const stem = buildStem(kind, num, body, chain, poolByLetter, block);
    if (!stem) continue;
    const hint = [blockExplanation(block), blockLabel(block)].filter(Boolean).join(' ');
    items.push({
      stem,
      opts: opts.slice(),
      ans,
      hint,
      src: sourceName || '',
      idx: num,
      kind: ''
    });
  }

  if (!items.length) return { groups };
  groups.push({ kind, pool, items });
  return { groups };
}

module.exports = { parsePostgradNewType };
