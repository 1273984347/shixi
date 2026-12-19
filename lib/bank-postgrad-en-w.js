'use strict';
/**
 * 考研英语（一）真题 · Section III Writing（写作）解析器
 *
 * 纯函数：parsePostgradWriting(text, sourceName) -> { essays: [...] }
 * - 不依赖 fs / 不修改全局状态 / 同一 (text, sourceName) 两次调用输出完全一致（幂等）
 *
 * 源文件真实形态（2026-11 实测 17 卷，2010–2026）：
 *   ## Section III Writing（写作，30分）
 *   ### Part A 小作文（10分）
 *   **Directions:** ...（可跨多段）        <- 题面区（stem）
 *   **图表内容：** ...                     <- 题面区（大作文的材料说明）
 *   【参考范文】                          <- 答案区起点
 *   <范文正文>
 *   【评分要点】… / 【可替换表达】… / > 引用  <- 答案区结束（须截断）
 *   ### Part B 大作文（20分）
 *
 * 产物与既有主观题同形：{ stem, answer, src, idx }，另加 part / score 便于上游分流。
 * 写作题是主观题（可自评、不可判分），因此只产出一份「参考答案」，不产选项。
 */

const RE_SECTION = /^##\s*Section\s+III\b/i;
const RE_H2 = /^##\s/;
const RE_PART = /^###\s*Part\s*([AB])\b\s*(.*)$/;
const RE_MODEL = /【\s*参考范文\s*】/;
const RE_MARKER = /^【/;            // 【评分要点】/【可替换表达】/【解析】… 一律截断
const RE_QUOTE = /^>/;              // md 引用块（模板联动说明）⇒ 不属于范文
const RE_RULE = /^---\s*$/;        // 水平线
const RE_SCORE = /[（(]\s*(\d{1,3})\s*分\s*[)）]/;

const MIN_ANSWER_CHARS = 40;        // 范文去空白后的最小字符数（过短视为无范文）
const PART_IDX = { A: 1, B: 2 };

// v3.88.0：写作分值按**考研英语（一）现行考纲**归一 ——
//   2013 年大纲修订后 Section III 写作共 **25 分**（Part A 10 分 + Part B 15 分）。
// ⚠️ 源文件沿用**旧大纲**标注（「写作，30分」/「Part B 大作文（20分）」）——
//   对 2013 年及以后的卷是错的（实测 17 卷全标 20）。
//   ⇒ 在**解析层**归一（题面「（N 分）」标注随之改为 15 分），**源文件本身不改**。
// ⚠️ 2010–2012 历史上确实是 20 分 —— 产品按现行考纲统一（与 v3.86.0 整卷模考的 15 分口径一致），
//   历史差异已登记在 CHANGELOG v3.88.0 段的「已知边界」。
const WRITING_PART_SCORE = { A: 10, B: 15 };

/** 去 md 加粗记号（保留单星号斜体，避免误伤 *The Shawshank Redemption* 这类书名） */
function stripBold(s) {
  return String(s == null ? '' : s).replace(/\*\*/g, '');
}

/** 折叠空白，便于比较与断言 */
function collapse(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

/** 取非空行（已 trim、去加粗） */
function cleanLines(raw) {
  const out = [];
  for (const l of raw) {
    const t = stripBold(String(l == null ? '' : l)).trim();
    if (!t) continue;
    if (RE_RULE.test(t)) continue;
    out.push(t);
  }
  return out;
}

/** Section 范围：[start, end) 行号，end 为下一个 H2 标题行 */
function findWritingSection(lines) {
  const start = lines.findIndex((l) => RE_SECTION.test(String(l).trim()));
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (RE_H2.test(String(lines[i]).trim())) { end = i; break; }
  }
  return { start, end };
}

/** 节内所有 "### Part X" 标题（行号 + Part 字母 + 标题剩余文本） */
function findParts(lines, sec) {
  const parts = [];
  for (let i = sec.start + 1; i < sec.end; i++) {
    const m = RE_PART.exec(String(lines[i]).trim());
    if (m) parts.push({ line: i, part: String(m[1]).toUpperCase(), head: String(m[2] || '') });
  }
  return parts;
}

/** 从 Part 标题读分值：### Part A 小作文（10分） => 10；读不到 => 0 */
function readScore(headText) {
  const m = RE_SCORE.exec(String(headText || ''));
  return m ? parseInt(m[1], 10) : 0;
}

/**
 * 解析一份真题 markdown 的写作节
 * @param {string} text       真题 markdown 全文
 * @param {string} sourceName 源文件名（写入 src 字段）
 * @returns {{essays: Array<{stem:string,answer:string,src:string,idx:number,part:string,score:number}>}}
 */
function parsePostgradWriting(text, sourceName) {
  const src = sourceName == null ? '' : String(sourceName);
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  const essays = [];

  const sec = findWritingSection(lines);
  if (!sec) return { essays };

  const parts = findParts(lines, sec);
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k];
    const bodyStart = p.line + 1;
    const bodyEnd = k + 1 < parts.length ? parts[k + 1].line : sec.end;
    const body = lines.slice(bodyStart, Math.max(bodyStart, bodyEnd));

    // 分值：**现行考纲口径**（Part A 10 / Part B 15）优先；读不到 Part 归属时回退到源文件标注
    const score = WRITING_PART_SCORE[p.part] || readScore(p.head);

    // 范文标记：节内该 Part 下的第一个 【参考范文】
    let modelIdx = -1;
    for (let i = 0; i < body.length; i++) {
      if (RE_MODEL.test(String(body[i]).trim())) { modelIdx = i; break; }
    }
    if (modelIdx < 0) continue;                 // 无范文 ⇒ 整题不产出（宁可少一道）

    // 题面区：Part 标题之后、范文标记之前的所有说明行
    const stemLines = cleanLines(body.slice(0, modelIdx));
    if (!stemLines.length) continue;

    // 答案区：范文标记之后，遇到【…】标记行 / md 引用 / 水平线即截断
    const rawAnswer = [];
    for (let i = modelIdx + 1; i < body.length; i++) {
      const t = String(body[i]).trim();
      if (RE_MARKER.test(t)) break;
      if (RE_QUOTE.test(t)) break;
      if (RE_RULE.test(t)) break;
      rawAnswer.push(body[i]);
    }
    const answerLines = cleanLines(rawAnswer);
    const answer = answerLines.join('\n');
    if (collapse(answer).length < MIN_ANSWER_CHARS) continue;   // 范文太短 ⇒ 视为无范文

    let stem = stemLines.join('\n');
    if (score > 0) stem += '\n（' + score + ' 分）';

    essays.push({
      stem,
      answer,
      src,
      idx: PART_IDX[p.part] || (p.part === 'B' ? 2 : 1),
      part: p.part,
      score
    });
  }

  return { essays };
}

module.exports = { parsePostgradWriting };
