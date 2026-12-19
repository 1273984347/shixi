'use strict';

/**
 * 资料仓主观题解析器（课程：808 艺术史综合）
 *
 * 纯函数层：parseLectureEssays(text, sourceName) —— 不碰 fs。
 * 读盘层：  scanCourseEssays(rootDir) —— 递归扫描目录并汇总。
 *
 * 支持的两种题目形态（实测自 资料/资料仓/808_艺术史综合/）：
 *   A) 标题式：'### N. 题干' + '**参考答案：** 正文'（正文可跨多行，直到下一个标题）
 *      —— 06_主观题答案集.md、模拟试卷一/二/三_含答案.md
 *   B) 加粗式：'**N. 题干**' + 正文段落（正文可能以 '答案要点：' 起头）
 *      —— 分题型题库.md（第二部分 名词解释题库 / 第三部分 简答题题库）
 *
 * 只抽「带答案」的主观题：形态 A 必须有「参考答案」标记；
 * 形态 B 必须在主观题分区（章节标题含 名词解释/简答/论述 等）且不含选择题式 '**答案：B**'。
 */

const crypto = require('crypto');

const MIN_ANSWER_LEN = 20;          // 去空白后答案最短长度，低于此值不产出

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const QUESTION_NUM_RE = /^\s*(\d+)\s*[.、．)）]\s*(\S.*)$/;
const BOLD_QUESTION_RE = /^\*\*\s*(\d+)\s*[.、．)）]\s*(\S.*?)\s*\*\*\s*$/;
// 参考答案标记：源码里冒号在加粗内部（`**参考答案：**`），必须整体吃掉，避免残留 '**'
const REF_ANSWER_RE = /(?:\*\*\s*参考答案\s*[：:]\s*\*\*|\*\*\s*参考答案\s*[：:]\s*|参考答案\s*[：:]\s*)/;
const ANSWER_POINTS_RE = /^\s*(?:\*\*\s*)?(?:参考答案|答案要点)(?:\s*\*\*)?\s*[：:]\s*/;
const ANSWER_POINTS_BARE_RE = /^\s*(?:\*\*\s*)?(?:参考答案|答案要点)(?:\s*\*\*)?\s*$/;
const CHOICE_ANSWER_RE = /(?:\*\*)?\s*答案(?:\*\*)?\s*[：:]\s*[A-Da-d]/;
const SUBJECTIVE_RE = /(名词解释|简答|论述|问答题|案例分析|概念辨析)/;
const SCORE_SUFFIX_RE = /[（(]\s*\d+\s*分\s*[）)]\s*$/;

/**
 * 章节原文 → sectionKey 对照表（稳定机器键，供上游建知识树节点）。
 * 键 = 文件名 → 规范化章节标题 → key。
 * 未登记的章节走 fallback：'sec-' + sha1(文件名::规范化标题).slice(0, 8)。
 */
const SECTION_KEYS = {
  '06_主观题答案集.md': {
    '中国美术史名词解释': 'cn-art-history-terms',
    '西方美术史名词解释': 'western-art-history-terms',
    '中西美学史名词解释': 'cn-western-aesthetics-terms',
    '中国美术史简答题': 'cn-art-history-essays',
    '西方美术史简答题': 'western-art-history-essays',
    '中西美学史简答题': 'cn-western-aesthetics-essays',
    '中国美术史论述题': 'cn-art-history-discussions',
    '西方美术史论述题': 'western-art-history-discussions',
    '中西美学史论述题': 'cn-western-aesthetics-discussions',
  },
  '模拟试卷一_含答案.md': {
    '名词解释': 'mock-1-terms',
    '简答题': 'mock-1-essays',
    '论述题': 'mock-1-discussions',
  },
  '模拟试卷二_含答案.md': {
    '名词解释': 'mock-2-terms',
    '简答题': 'mock-2-essays',
    '论述题': 'mock-2-discussions',
  },
  '模拟试卷三_含答案.md': {
    '名词解释': 'mock-3-terms',
    '简答题': 'mock-3-essays',
    '论述题': 'mock-3-discussions',
  },
  '分题型题库.md': {
    '名词解释题库 · 中国美术史': 'bank-cn-art-history-terms',
    '名词解释题库 · 西方美术史': 'bank-western-art-history-terms',
    '名词解释题库 · 美学史与艺术理论': 'bank-aesthetics-theory-terms',
    '简答题题库 · 中国美术史': 'bank-cn-art-history-essays',
    '简答题题库 · 西方美术史': 'bank-western-art-history-essays',
    '简答题题库 · 美学史与艺术理论': 'bank-aesthetics-theory-essays',
  },
};

function baseName(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return i === -1 ? s : s.slice(i + 1);
}

/** 规范化章节标题：去「一、」「第二部分 」前缀与尾部括注，用于查 key 表 */
function normalizeSectionTitle(t) {
  return String(t == null ? '' : t)
    .replace(/^#{1,6}\s*/, '')
    .replace(/^第[一二三四五六七八九十百]+\s*部分\s*/, '')
    .replace(/^[一二三四五六七八九十]+\s*[、.．]\s*/, '')
    .replace(/[（(][^）)]*[）)]\s*$/, '')
    .replace(/\s*·\s*/g, ' · ')
    .trim();
}

function sectionKeyFor(fileKey, normalizedTitle) {
  const table = SECTION_KEYS[fileKey];
  if (table && Object.prototype.hasOwnProperty.call(table, normalizedTitle)) {
    return table[normalizedTitle];
  }
  const h = crypto.createHash('sha1')
    .update(fileKey + '::' + normalizedTitle)
    .digest('hex')
    .slice(0, 8);
  return 'sec-' + h;
}

function sectionTypeOf(title, key) {
  const s = String(title || '') + ' ' + String(key || '');
  if (/名词解释|terms/.test(s)) return 'terms';
  if (/论述|discussion/.test(s)) return 'discussions';
  if (/简答|essay/.test(s)) return 'essays';
  return 'other';
}

/** 题干清洗：去章节序号、去尾部分值括注 */
function cleanStem(raw) {
  return String(raw == null ? '' : raw)
    .replace(/^\s*\d+\s*[.、．)）]\s*/, '')
    .replace(SCORE_SUFFIX_RE, '')
    .trim();
}

// v3.96.0：抽取**题干尾部**的分值括注（'（5分）'）——只认尾部，不看正文。
//   ⚠️ 为什么必须只看尾部：答案正文里的 '（1分）'（0.5分）' 是**得分点拆解**，
//     不是题目分值（实测模拟卷答案正文里大量出现）⇒ 若全文搜 '(\d+)分' 会把得分点当分值。
//   实测（v3.96.0）：三套模拟卷各 12 道标题式题**题干尾部 100% 命中**（5分×6 / 10分×4 / 30分×2），
//     而 06_主观题答案集.md 的 111 道**题干尾部 0 命中** ⇒ 尾部判据天然可区分二者。
//   返回数字；无尾部括注 ⇒ null（调用方**不落 score 字段**，走类型默认 ⇒ 老行为不变）。
function extractStemScore(raw) {
  const s = String(raw == null ? '' : raw);
  const m = s.match(SCORE_SUFFIX_RE);
  if (!m) return null;
  const v = parseFloat(String(m[0]).replace(/[^0-9.]/g, ''));
  return isFinite(v) && v > 0 ? v : null;
}

function lastHeadingOfLevel(stack, level) {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].level === level) return stack[i];
  }
  return null;
}

function nearestHeading(stack, maxLevel) {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i].level <= maxLevel) return stack[i];
  }
  return null;
}

/** 形态 A：标题式题目（### N. 题干） */
function collectHeadingQuestions(lines) {
  const blocks = [];
  const stack = [];
  let i = 0;
  while (i < lines.length) {
    const hm = HEADING_RE.exec(lines[i]);
    if (hm) {
      const h = { level: hm[1].length, text: hm[2].trim() };
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      h.ancestors = stack.slice();
      stack.push(h);
      const qm = h.level >= 3 ? QUESTION_NUM_RE.exec(h.text) : null;
      if (qm) {
        let end = i + 1;
        while (end < lines.length) {
          const hh = HEADING_RE.exec(lines[end]);
          if (hh && hh[1].length <= h.level) break;
          end++;
        }
        blocks.push({ kind: 'A', head: h, stemRaw: qm[2], body: lines.slice(i + 1, end) });
        i = end;
        continue;
      }
      i++;
      continue;
    }
    i++;
  }
  return blocks;
}

/** 形态 B：加粗式题目（**N. 题干**） */
function collectBoldQuestions(lines) {
  const blocks = [];
  const stack = [];
  let i = 0;
  while (i < lines.length) {
    const hm = HEADING_RE.exec(lines[i]);
    if (hm) {
      const h = { level: hm[1].length, text: hm[2].trim() };
      while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
      h.ancestors = stack.slice();
      stack.push(h);
      i++;
      continue;
    }
    const bm = BOLD_QUESTION_RE.exec(lines[i]);
    if (bm) {
      const part = lastHeadingOfLevel(stack, 2);
      const group = lastHeadingOfLevel(stack, 3) || nearestHeading(stack, 3);
      const partTitle = part ? part.text : '';
      const groupTitle = group ? group.text : '';
      const chain = partTitle + ' ' + groupTitle;
      const isSubjective = SUBJECTIVE_RE.test(chain);
      let end = i + 1;
      while (end < lines.length) {
        const hh = HEADING_RE.exec(lines[end]);
        if (hh && hh[1].length <= 3) break;
        if (BOLD_QUESTION_RE.test(lines[end])) break;
        end++;
      }
      blocks.push({
        kind: 'B',
        stemRaw: bm[2],
        partTitle: partTitle,
        groupTitle: groupTitle,
        isSubjective: isSubjective,
        body: lines.slice(i + 1, end),
      });
      i = end;
      continue;
    }
    i++;
  }
  return blocks;
}

function joinAnswer(lines) {
  return lines
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 解析单个文件文本，返回 { essays, sections, stats }。
 * 纯函数：不读写文件，不依赖调用顺序。
 */
function parseLectureEssays(text, sourceName) {
  const src = String(sourceName == null ? '' : sourceName);
  const fileKey = baseName(src);
  const raw = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');

  const essays = [];
  const stats = {
    candidates: 0,
    kept: 0,
    missingMarker: 0,
    tooShort: 0,
    skippedChoice: 0,
    skippedNonSubjective: 0,
  };

  const sectionMap = new Map();   // key -> { key, title, count, src, type }

  const pushEssay = (sectionTitle, stemRaw, answerText) => {
    const stem = cleanStem(stemRaw);
    const answer = joinAnswer(answerText);
    if (!stem) return;
    if (answer.replace(/\s/g, '').length < MIN_ANSWER_LEN) {
      stats.tooShort++;
      return;
    }
    const normalized = normalizeSectionTitle(sectionTitle);
    const key = sectionKeyFor(fileKey, normalized);
    if (!sectionMap.has(key)) {
      sectionMap.set(key, {
        key: key,
        title: sectionTitle,
        count: 0,
        src: src,
        type: sectionTypeOf(sectionTitle, key),
      });
    }
    const sec = sectionMap.get(key);
    sec.count++;
    stats.kept++;
    essays.push({
      stem: stem,
      answer: answer,
      // v3.96.0：题干尾部分值（如 5/10/30）——只有尾部有括注时才有值，无则 null（调用方不落字段）
      score: extractStemScore(stemRaw),
      section: sectionTitle,
      sectionKey: key,
      src: src,
      srcName: fileKey,
      idx: essays.length + 1,
    });
  };

  // —— 形态 A ——
  for (const b of collectHeadingQuestions(lines)) {
    stats.candidates++;
    let markerIdx = -1;
    let afterMarker = '';
    for (let k = 0; k < b.body.length; k++) {
      const m = REF_ANSWER_RE.exec(b.body[k]);
      if (m) {
        markerIdx = k;
        afterMarker = b.body[k].slice(m.index + m[0].length);
        break;
      }
    }
    if (markerIdx === -1) {
      stats.missingMarker++;
      continue;
    }
    const h2 = b.head.ancestors
      ? b.head.ancestors.slice().reverse().find((x) => x.level === 2)
      : null;
    const fallback = b.head.ancestors && b.head.ancestors.length
      ? b.head.ancestors[b.head.ancestors.length - 1]
      : null;
    const sectionTitle = h2 ? h2.text : (fallback ? fallback.text : '未分章节');
    const answerLines = [];
    if (afterMarker.trim()) answerLines.push(afterMarker);
    for (let k = markerIdx + 1; k < b.body.length; k++) answerLines.push(b.body[k]);
    pushEssay(sectionTitle, b.stemRaw, answerLines);
  }

  // —— 形态 B ——
  for (const b of collectBoldQuestions(lines)) {
    if (!b.isSubjective) {
      stats.skippedNonSubjective++;
      continue;
    }
    stats.candidates++;
    const bodyText = b.body.join('\n');
    if (CHOICE_ANSWER_RE.test(bodyText)) {
      stats.skippedChoice++;
      continue;
    }
    let answerLines = b.body.slice();
    let cut = -1;
    for (let k = 0; k < answerLines.length; k++) {
      if (/\S/.test(answerLines[k])) { cut = k; break; }
    }
    if (cut >= 0) {
      const m = ANSWER_POINTS_RE.exec(answerLines[cut]) || ANSWER_POINTS_BARE_RE.exec(answerLines[cut]);
      if (m && m[0].trim()) {
        answerLines[cut] = answerLines[cut].slice(m.index + m[0].length);
      }
    }
    const partCore = normalizeSectionTitle(b.partTitle);
    const groupCore = normalizeSectionTitle(b.groupTitle);
    const sectionTitle = partCore && groupCore
      ? partCore + ' · ' + groupCore
      : (groupCore || partCore || '未分章节');
    pushEssay(sectionTitle, b.stemRaw, answerLines);
  }

  const sections = Array.from(sectionMap.values());
  return { essays: essays, sections: sections, stats: stats };
}

/**
 * 扫描课程目录：递归读取 *.md，汇总所有带答案的主观题。
 * 这是本模块中唯一接触 fs 的函数。
 */
function scanCourseEssays(rootDir, fsMod) {
  const fs = fsMod || require('fs');
  const path = require('path');
  const root = String(rootDir);
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && /\.md$/i.test(e.name)) files.push(full);
    }
  };
  walk(root);

  const essays = [];
  const sectionMap = new Map();
  const perFile = [];
  let cid = '';
  const cidMatch = baseName(root).match(/^(\d+)/);
  if (cidMatch) cid = cidMatch[1];

  for (const full of files) {
    const rel = path.relative(root, full).split(path.sep).join('/');
    let text = '';
    try {
      text = fs.readFileSync(full, 'utf8');
    } catch (e) {
      continue;
    }
    if (!cid) {
      const fm = /^course:\s*["']?([^"'\s]+)["']?/m.exec(text);
      if (fm) cid = fm[1];
    }
    const parsed = parseLectureEssays(text, rel);
    perFile.push({ src: rel, count: parsed.essays.length, stats: parsed.stats });
    for (const e of parsed.essays) essays.push(e);
    for (const s of parsed.sections) {
      if (!sectionMap.has(s.key)) {
        sectionMap.set(s.key, { key: s.key, title: s.title, count: 0, src: s.src, type: s.type });
      }
      const cur = sectionMap.get(s.key);
      cur.count += s.count;
      if (cur.title !== s.title && cur.src === s.src) cur.title = s.title;
    }
  }

  const sections = Array.from(sectionMap.values());
  return { cid: cid, sections: sections, essays: essays, files: perFile };
}

module.exports = {
  parseLectureEssays: parseLectureEssays,
  scanCourseEssays: scanCourseEssays,
  MIN_ANSWER_LEN: MIN_ANSWER_LEN,
  SECTION_KEYS: SECTION_KEYS,
  normalizeSectionTitle: normalizeSectionTitle,
  extractStemScore: extractStemScore,
};
