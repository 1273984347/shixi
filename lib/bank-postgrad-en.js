/**
 * 考研英语（一）真题抽取器（v1.1.0）
 *
 * 覆盖两个题型（其余 Section 一律不产出；阅读理解 Part A 仍由 lib/bank-parsers.js 负责，不重复产出）：
 *   ① Section I Use of English（完形填空，题号 1-20，每空一道单选）
 *   ② Section II Part C Translation（翻译，题号 46-50，每句一道主观题）
 *
 * 完形的结构难点：题号不在题块里，**题干就是文章中该空所在的句子**，
 * 空在正文里写成 __N__。常规解析器（要求 "数字. 题干" 且题干非空）因此一道都抓不到，
 * 必须自己抽文章、自己切句、自己按空号对齐。
 *
 * 两层抽取：
 *   主算法 —— 按空号 N 对齐：文章里 __N__ 所在句 → 该句的目标空替换为 ____，同句其他空保留 __M__。
 *   修正层 —— 用【解析】里引用的原卷句回查文章（"引文反查"）：当主算法找到的句子与引文命中句
 *             不是同一句时（个别卷源文件把空号标错位），改用引文命中句并按答案词定位空位。
 *             该层只在"主算法与引文冲突"时生效，正常卷逐字不变。
 *
 * 纯函数层：不碰 fs、不读环境、不改全局状态；同一 (text, sourceName) 两次调用输出完全相同。
 * 依赖：仅 Node 内置能力，无外部依赖。
 */
"use strict";

const TARGET_BLANK = "____";                 // 题干里目标空的占位（4 个下划线）

// 缩写保护：句点不能当句末，否则 "U.S." / "e.g." 会被误切
const ABBREV = ["U.S.", "U.K.", "D.C.", "e.g.", "i.e.", "etc.", "Mr.", "Mrs.", "Ms.",
  "Dr.", "Prof.", "St.", "vs.", "No.", "Inc.", "Ltd.", "Fig."];

// ---------- 通用小工具 ----------
function isHeading(t) { return /^#{1,6}\s/.test(t); }

// Section 标题定位：形如 "## Section I Use of English（完形填空，10分）"
function findSection(lines, re) {
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (isHeading(t) && re.test(t)) return i;
  }
  return -1;
}

// 下一个 Section 标题（当前 Section 的右边界）
function nextSectionLine(lines, from) {
  for (let i = from + 1; i < lines.length; i++) {
    const t = lines[i].trim();
    if (isHeading(t) && /^#{1,6}\s*Section\b/i.test(t)) return i;
  }
  return lines.length;
}

// 标注块识别：长难句标注 / 核心长难句精选 / 补充资料等，不属于文章正文。
// 两条判据：① md 记号行（* > # - | = 开头）——注意不能用 "_"，正文段落常以空标记 __N__ 开头；
//          ② 中文开头的行（"句1：…""语法分析：…""【长难句标注】"）——完形正文是英文，不会以汉字开头。
function isAnnotationLine(t) {
  return /^[*>#\-|=]/.test(t) || /^[\u4e00-\u9fa5]/.test(t);
}

function normWord(s) { return String(s).toLowerCase().replace(/[’']/g, "'"); }

// 词元化：英文单词 + 空标记 __N__；标点丢弃（裸文匹配按词序列走）
function tokenize(text) {
  const out = [];
  const re = /__(\d{1,2})__|[A-Za-z][A-Za-z'’]*/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const tok = { t: m[1] ? "b" : "w", s: m[0], pos: m.index, end: m.index + m[0].length };
    if (m[1]) tok.no = parseInt(m[1], 10);
    else tok.n = normWord(m[0]);
    out.push(tok);
  }
  return out;
}

// 句切分：句末标点 + 空白，且下一句以大写/引号/空标记开头
function splitSentences(text) {
  let t = text;
  for (const a of ABBREV) t = t.split(a).join(a.replace(/\./g, "\u0001"));
  const parts = t.split(/(?<=[.!?])\s+(?=(?:__\d{1,2}__)?["'(\[]?[A-Z])/);
  return parts.map(s => s.replace(/\u0001/g, ".").trim()).filter(Boolean);
}

// ---------- 完形：文章 → 段落 → 句子 → 词元 ----------
function collectArticle(lines, secStart, secEnd) {
  const paraLines = [];
  for (let i = secStart + 1; i < secEnd; i++) {
    const t = lines[i].trim();
    if (/^\d{1,2}\.\s*$/.test(t)) break;                  // 题块开始 → 文章结束
    if (!t) { paraLines.push(null); continue; }           // 空行 = 段落分隔
    if (isAnnotationLine(t)) { paraLines.push(null); continue; }  // 标注块 → 跳过
    paraLines.push(t);
  }
  const paras = [];
  let cur = [];
  for (const l of paraLines) {
    if (l === null) { if (cur.length) { paras.push(cur.join(" ")); cur = []; } }
    else cur.push(l);
  }
  if (cur.length) paras.push(cur.join(" "));

  const sentences = [];
  const tokens = [];
  for (const p of paras) {
    for (const s of splitSentences(p)) {
      const toks = tokenize(s);
      const start = tokens.length;
      for (const tk of toks) tokens.push(tk);
      sentences.push({ text: s, tokens: toks, start, end: tokens.length - 1 });
    }
  }
  // 空号 → 句子（同一句可能含多个空）
  const blankToSentence = new Map();
  for (const s of sentences) {
    for (const tk of s.tokens) {
      if (tk.t === "b" && !blankToSentence.has(tk.no)) blankToSentence.set(tk.no, s);
    }
  }
  return { sentences, tokens, blankToSentence };
}

// ---------- 完形：题块（N. 单独一行 → 4 选项 → 【答案】→ 【解析】…）----------
function collectClozeBlocks(lines, secStart, secEnd) {
  const blocks = new Map();
  for (let i = secStart; i < secEnd; i++) {
    const t = lines[i].trim();
    const m = t.match(/^(\d{1,2})\.\s*$/);
    if (!m) continue;
    const no = parseInt(m[1], 10);
    const opts = [];
    let ans = "";
    let j = i + 1;
    let guard = 0;
    while (j < secEnd && guard < 12) {                 // 收 4 个选项
      const ol = lines[j].trim();
      if (!ol) { j++; continue; }
      const inline = splitInlineOptions(ol);
      if (inline.length === 4) { opts.push(...inline); j++; break; }
      const one = ol.match(/^([A-D])[\.、．]\s*(.+)$/);
      if (one) {
        opts.push(one[1] + ". " + one[2].replace(/　+/g, " ").trim());
        j++;
        if (opts.length === 4) break;
        continue;
      }
      break;
    }
    let hintParts = [];
    let inHint = false;
    for (; j < secEnd; j++) {                            // 收答案 + 解析
      const al = lines[j].trim();
      if (/^\d{1,2}\.\s*$/.test(al)) break;              // 下一题
      if (isHeading(al)) break;                          // 下一节
      const a = al.match(/^\*{0,2}\s*【\s*答案\s*】\s*\*{0,2}\s*([A-D])/);
      if (a) { if (!ans) ans = a[1]; continue; }
      const ex = al.match(/^\*{0,2}\s*【\s*解析\s*】\s*\*{0,2}\s*(.*)$/);
      if (ex) { inHint = true; if (ex[1]) hintParts.push(ex[1]); continue; }
      if (/^【\s*标签\s*】/.test(al)) { inHint = false; continue; }  // 标签是元信息，不进 hint
      if (!inHint) continue;
      if (!al) { inHint = false; continue; }
      if (isAnnotationLine(al)) { inHint = false; continue; }
      hintParts.push(al);
    }
    blocks.set(no, { opts, ans, hint: hintParts.join("\n").trim() });
  }
  return blocks;
}

// 同行内联选项："A. x　　B. y　　C. z　　D. w"
function splitInlineOptions(line) {
  const parts = line.split(/(?=\b[A-D][\.、．]\s)/).filter(p => /^[A-D][\.、．]\s/.test(p));
  if (parts.length !== 4 || !/^[A-D]/.test(parts[0])) return [];
  return parts.map(p => p.replace(/^([A-D])[\.、．]\s*/, "$1. ").replace(/　+/g, " ").trim());
}

// ---------- 引文反查修正层 ----------
// 从【解析】里切出"原卷句引用"候选（连续英文词片段）。
// 分隔符含中文与全角标点，但**不含 ASCII 逗号**——英文句里的逗号是句内成分，
// 切断会把 "To be fair, the FSA says ..." 拆成两个弱候选。
function extractQuoteCandidates(hint, minLen) {
  const chunks = String(hint || "").split(
    /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF，。；：！？、“”‘’（）《》【】〔〕…—–「」;:"!?()\[\]{}<>|]/);
  const seen = new Set();
  const cands = [];
  for (const ch of chunks) {
    const words = ch.match(/[A-Za-z][A-Za-z'’]*/g);
    if (!words || words.length < 2) continue;
    if (words.join(" ").replace(/\s/g, "").length < (minLen || 8)) continue;
    const key = words.map(normWord).join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    cands.push(words.map(normWord));
  }
  cands.sort((a, b) => b.length - a.length);
  return cands.slice(0, 8);
}

function sentenceAt(sentences, idx) {
  for (const s of sentences) if (idx >= s.start && idx <= s.end) return s;
  return null;
}

// 在词元串里找锚点（连续词匹配）的全部命中位置
function findAnchors(tokens, anchor) {
  const res = [];
  if (!anchor.length) return res;
  for (let i = 0; i + anchor.length <= tokens.length; i++) {
    let ok = true;
    for (let k = 0; k < anchor.length; k++) {
      const t = tokens[i + k];
      if (t.t !== "w" || t.n !== anchor[k]) { ok = false; break; }
    }
    if (ok) res.push(i);
  }
  return res;
}

// 答案词在引文里的位置：必须**整段命中**（多词答案不许只命中其中一词），返回 {off, len}
function answerOffsetInQuote(cand, aWords) {
  if (!aWords.length) return null;
  const len = aWords.length;
  if (cand.length < len) return null;
  for (let i = 0; i + len <= cand.length; i++) {
    let ok = true;
    for (let k = 0; k < len; k++) if (cand[i + k] !== aWords[k]) { ok = false; break; }
    if (ok) return { off: i, len };
  }
  return null;
}

// 带通配的序列对齐：引文（填好答案的原句）与文章句（该处是空标记）逐词对齐。
// 文章里的空标记只能与"答案词区间"内的引文词配对，其余位置必须词面相等。
// 返回 { map: 引文下标 → 文章 token 下标（-1 = 未配对）, score: 配对数 }
function alignTokens(cand, sentTokens, hit) {
  const m = cand.length, n = sentTokens.length;
  const inAns = k => k >= hit.off && k < hit.off + hit.len;
  const dp = [];
  for (let i = 0; i <= m; i++) dp.push(new Int32Array(n + 1));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      let best = Math.max(dp[i - 1][j], dp[i][j - 1]);
      const c = cand[i - 1];
      const t = sentTokens[j - 1];
      const same = (t.t === "w" && t.n === c) || (t.t === "b" && inAns(i - 1));
      if (same) best = Math.max(best, dp[i - 1][j - 1] + 1);
      dp[i][j] = best;
    }
  }
  const map = new Array(m).fill(-1);
  let i = m, j = n;
  while (i > 0 && j > 0) {
    const c = cand[i - 1];
    const t = sentTokens[j - 1];
    const same = (t.t === "w" && t.n === c) || (t.t === "b" && inAns(i - 1));
    if (same && dp[i][j] === dp[i - 1][j - 1] + 1) { map[i - 1] = j - 1; i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  return { map, score: dp[m][n] };
}


// 把句子里的目标词元挖成 ____
function blankOut(sent, token) {
  const idx = sent.tokens.indexOf(token);
  if (idx < 0) return "";
  return blankOutRange(sent, idx, idx);
}

// 把句子里的目标词元区间挖成 ____
function blankOutRange(sent, from, to) {
  const a = sent.tokens[from];
  const b = sent.tokens[to];
  const out = sent.text.slice(0, a.pos) + TARGET_BLANK + sent.text.slice(b.end);
  return out.replace(/[ \t]{2,}/g, " ").replace(/\s+([,.;:!?])/g, "$1").trim();
}

// 命中锚点的句子（带锚点在该句内的起始 token 下标）
function anchorsIn(article, anchor) {
  const hits = findAnchors(article.tokens, anchor);
  const out = [];
  for (const h of hits) {
    const s = sentenceAt(article.sentences, h);
    if (!s) continue;
    if (out.some(x => x.sent === s)) continue;
    out.push({ sent: s, at: h - s.start });
  }
  return out;
}

// 目标空位与锚点的距离：越小说明对齐越紧凑（正确答案就在锚点旁边）
function compactness(sent, targetIdx, preHit, postHit) {
  const c = [];
  if (preHit) c.push(Math.abs(targetIdx - (preHit.at + preHit.len)));
  if (postHit) c.push(Math.abs(postHit.at - (targetIdx + 1)));
  return c.length ? Math.min.apply(null, c) : 99;
}

// 停用词：单独作锚点时定位力太弱（如 "of" 在文章里到处都是）
const STOPWORDS = new Set(["of", "the", "a", "an", "and", "or", "but", "to", "in", "on", "at",
  "for", "with", "is", "are", "was", "were", "be", "been", "being", "it", "its", "as", "by",
  "that", "this", "these", "those", "not", "no", "so", "if", "than", "then", "there", "their",
  "his", "her", "from", "into", "which", "who", "what", "when", "while", "have", "has", "had",
  "do", "does", "did", "up", "out", "over", "under", "about", "after", "before"]);

// 锚点是否可用：单停用词不作锚点
function usableAnchor(anchor) {
  if (!anchor.length) return false;
  if (anchor.length === 1 && STOPWORDS.has(anchor[0])) return false;
  return true;
}

// 用引文回查文章，给某题找一个（可能更准的）题干。
// 步骤：引文候选 → 答案词整段命中 → 锚点圈定候选句 → 带通配序列对齐 → 定位空位。
function locateByQuote(hint, answerText, article) {
  const aWords = (String(answerText || "").match(/[A-Za-z][A-Za-z'’]*/g) || []).map(normWord);
  const cands = extractQuoteCandidates(hint);
  for (const cand of cands) {
    const hit = answerOffsetInQuote(cand, aWords);
    if (!hit) continue;
    // 对齐质量门槛：除答案词外，引文其余部分必须几乎完全对上文章
    const minScore = cand.length - hit.len;
    if (minScore < 1) continue;
    const pre = cand.slice(Math.max(0, hit.off - 3), hit.off);
    const post = cand.slice(hit.off + hit.len, Math.min(cand.length, hit.off + hit.len + 3));
    const preUsable = usableAnchor(pre);
    const postUsable = usableAnchor(post);
    if (!preUsable && !postUsable) continue;
    const preHits = preUsable ? anchorsIn(article, pre) : [];
    const postHits = postUsable ? anchorsIn(article, post) : [];
    // 候选句：两侧锚点同时命中的句优先；否则各自的首个命中句
    const candSents = [];
    if (preHits.length && postHits.length) {
      for (const p of preHits) {
        for (const q of postHits) if (p.sent === q.sent) candSents.push({ sent: p.sent, pre: p, post: q });
      }
    }
    if (!cands2Usable(candSents)) {
      for (const p of preHits) candSents.push({ sent: p.sent, pre: p, post: null });
      for (const q of postHits) candSents.push({ sent: q.sent, pre: null, post: q });
    }
    let best = null;
    for (const c of candSents) {
      const sent = c.sent;
      const aligned = alignTokens(cand, sent.tokens, hit);
      if (aligned.score < minScore) continue;
      const mapped = [];
      for (let k = hit.off; k < hit.off + hit.len; k++) mapped.push(aligned.map[k]);
      const blanks = mapped.filter(x => x >= 0 && sent.tokens[x].t === "b");
      const words = mapped.filter(x => x >= 0 && sent.tokens[x].t === "w");
      let target = null;
      if (blanks.length) {
        target = { from: blanks[0], to: blanks[0] };
      } else if (words.length === mapped.length && mapped.length) {
        // 答案词在文章里原样保留（源文件该处没挖空）→ 挖掉这段实词
        const joined = mapped.map(x => sent.tokens[x].n).join(" ");
        if (joined === aWords.join(" ")) target = { from: mapped[0], to: mapped[mapped.length - 1] };
      }
      if (!target) continue;
      // 硬约束①：答案区间映射不得断裂（全映射，或多词答案对应单个空）
      const mappedCount = mapped.filter(x => x >= 0).length;
      if (mappedCount === 0) continue;
      if (mappedCount !== mapped.length && mappedCount !== 1) continue;
      // 硬约束②：目标空必须紧贴锚点（否则多半是配到了别的空）
      const preArg = c.pre ? { at: c.pre.at, len: pre.length } : null;
      const postArg = c.post ? { at: c.post.at, len: post.length } : null;
      let finalTarget = target;
      let compact = compactness(sent, target.from, preArg, postArg);
      if (compact > 2 && c.post) {
        // 回退：引文答案词被挖空后就在 post 锚点之前，取锚点前最近的那个空标记
        for (let i = c.post.at - 1; i >= 0; i--) {
          if (sent.tokens[i].t === "b") {
            finalTarget = { from: i, to: i };
            compact = compactness(sent, i, preArg, postArg);
            break;
          }
        }
      }
      if (compact > 2) continue;
      const stem = blankOutRange(sent, finalTarget.from, finalTarget.to);
      if (!stem || !stem.includes(TARGET_BLANK)) continue;
      const res = { stem, sent, score: aligned.score, compact, target: finalTarget };
      // 择优：对齐分高者优先；同分时取"空位紧贴锚点"的那句（紧凑度高）
      if (!best || res.score > best.score
        || (res.score === best.score && res.compact < best.compact)) best = res;
    }
    if (best) {
      const tok = best.sent.tokens[best.target.from];
      return {
        stem: best.stem,
        sent: best.sent,
        blankNo: tok.t === "b" ? tok.no : null,
        ctxPrev: hit.off > 0 ? cand[hit.off - 1] : null,
        ctxNext: hit.off + hit.len < cand.length ? cand[hit.off + hit.len] : null,
        targetAt: best.target.from
      };
    }
  }
  return null;
}

// 候选句列表是否已有"两侧锚点同句"的命中
function cands2Usable(list) { return list.length > 0; }

// 是否用引文定位的题干替换主算法结果：
//  ① 若引文答案词的前/后词与主算法空的前/后词相同 → 同一处的两种表述，不替换；
//  ② 同一句内挖的不是同一个空 → 替换（源文件把空号标错位时的典型形态）；
//  ③ 跨句且上下文对不上 → 替换。
function shouldReplace(q, base, no) {
  if (!q) return false;
  if (sameBlankContext(q, base, no)) return false;
  if (q.sent === base) {
    const baseIdx = base.tokens.findIndex(tk => tk.t === "b" && tk.no === no);
    return q.targetAt !== baseIdx;
  }
  return true;
}

// 判断主算法取的空与引文定位的空是不是同一处：
// 引文答案词的前/后词若与主算法空的前/后词相同 → 同一处的两种表述（主算法正确，不替换）
function sameBlankContext(q, base, no) {
  if (!base || !q) return false;
  const idx = base.tokens.findIndex(tk => tk.t === "b" && tk.no === no);
  if (idx < 0) return false;
  let prev = null, next = null;
  for (let i = idx - 1; i >= 0; i--) { if (base.tokens[i].t === "w") { prev = base.tokens[i].n; break; } }
  for (let i = idx + 1; i < base.tokens.length; i++) { if (base.tokens[i].t === "w") { next = base.tokens[i].n; break; } }
  if (q.ctxPrev && q.ctxPrev === prev) return true;
  if (q.ctxNext && q.ctxNext === next) return true;
  return false;
}

// ---------- 组装完形单选 ----------
function buildCloze(lines, sourceName) {
  const secStart = findSection(lines, /^#{1,6}\s*Section\s+I\b/i);
  if (secStart < 0) return { single: [], stats: { sectionFound: false } };
  const secEnd = nextSectionLine(lines, secStart);
  const article = collectArticle(lines, secStart, secEnd);
  const blocks = collectClozeBlocks(lines, secStart, secEnd);

  const single = [];
  const missingBlank = [];
  const missingOpts = [];
  const missingAns = [];
  const repaired = [];
  const unresolved = [];

  for (const [no, blk] of Array.from(blocks.entries()).sort((a, b) => a[0] - b[0])) {
    if (blk.opts.length !== 4) { missingOpts.push(no); continue; }
    if (!blk.ans) missingAns.push(no);
    const ansText = blk.opts.find(o => o.startsWith(blk.ans + ". ")) || "";
    const ansTextRaw = ansText.replace(/^[A-D]\.\s*/, "");

    const base = article.blankToSentence.get(no);
    let stem = "";
    if (base) {
      const tok = base.tokens.find(tk => tk.t === "b" && tk.no === no);
      if (tok) stem = blankOut(base, tok);
    }
    // 主算法没句，或引文回查落在别的句子上 → 用引文句
    if (stem) {
      const q = locateByQuote(blk.hint, ansTextRaw, article);
      if (q && shouldReplace(q, base, no)) {
        stem = q.stem;
        repaired.push(no);
      }
    } else {
      const q = locateByQuote(blk.hint, ansTextRaw, article);
      if (q) { stem = q.stem; repaired.push(no); }
      else { missingBlank.push(no); continue; }
    }
    if (!stem || !stem.includes(TARGET_BLANK)) { missingBlank.push(no); continue; }

    single.push({
      stem,
      opts: blk.opts,
      ans: blk.ans || "",
      diff: "",
      hint: blk.hint,
      kind: "",
      src: sourceName,
      idx: no
    });
    if (!blk.hint) unresolved.push(no);
  }
  return {
    single,
    stats: {
      sectionFound: true,
      missingBlank, missingOpts, missingAns, repaired, unresolved,
      // 文章里实际出现的空号数量（源文件形态指标：正常卷 = 20）
      articleBlanks: article.blankToSentence.size,
      articleBlankList: Array.from(article.blankToSentence.keys()).sort((a, b) => a - b)
    }
  };
}

// ---------- 翻译（Section II Part C）----------
function buildTranslation(lines, sourceName) {
  const secStart = findSection(lines, /^#{1,6}\s*Section\s+II\s+Part\s+C\b/i);
  if (secStart < 0) return { essays: [], stats: { sectionFound: false } };
  const secEnd = nextSectionLine(lines, secStart);

  const essays = [];
  const noAnswer = [];
  const ANS_RE = /^\*{0,2}\s*[【\[]\s*(?:参考译文|参考答案|答案)\s*[】\]]\s*\*{0,2}\s*(.*)$/;
  let cur = null;
  let collecting = false;
  for (let i = secStart + 1; i < secEnd; i++) {
    const t = lines[i].trim();
    const q = t.match(/^(\d{1,2})\.\s+(\S.*)$/);
    if (q && !/^[A-D][\.、．]/.test(t)) {
      if (cur) finishTranslation(cur, essays, noAnswer, sourceName);
      cur = { idx: parseInt(q[1], 10), stem: q[2].trim(), answer: "" };
      collecting = false;
      continue;
    }
    if (!cur) continue;
    const a = t.match(ANS_RE);
    if (a) {
      if (a[1]) cur.answer = a[1].trim();
      collecting = true;
      continue;
    }
    if (collecting) {
      if (/^【/.test(t) || isAnnotationLine(t)) { collecting = false; continue; }
      if (!t) { collecting = false; continue; }
      cur.answer += "\n" + t;
    }
  }
  if (cur) finishTranslation(cur, essays, noAnswer, sourceName);
  return { essays, stats: { sectionFound: true, noAnswer } };
}

// 翻译题落库门禁：参考译文去空白 ≥10 字符（与现有主观题门禁同口径）
function finishTranslation(cur, essays, noAnswer, sourceName) {
  const answer = cur.answer.trim();
  if (!cur.stem) return;
  if (answer.replace(/\s/g, "").length < 10) { noAnswer.push(cur.idx); return; }
  essays.push({
    stem: cur.stem,
    answer,
    src: sourceName == null ? "" : String(sourceName),
    idx: cur.idx
  });
}

// ---------- 入口 ----------
/**
 * @param {string} text       真题 markdown 全文
 * @param {string} sourceName 源文件名（写入题目的 src 字段）
 * @returns {{single: Array, essays: Array}}
 */
function parsePostgradEnglish(text, sourceName) {
  const src = sourceName == null ? "" : String(sourceName);
  const lines = String(text == null ? "" : text).split(/\r?\n/);
  const cloze = buildCloze(lines, src);
  const trans = buildTranslation(lines, src);
  return { single: cloze.single, essays: trans.essays };
}

// 调试用：返回内部统计（不参与题库产出）
function parsePostgradEnglishStats(text, sourceName) {
  const src = sourceName == null ? "" : String(sourceName);
  const lines = String(text == null ? "" : text).split(/\r?\n/);
  const cloze = buildCloze(lines, src);
  const trans = buildTranslation(lines, src);
  return { cloze: cloze.stats, translation: trans.stats };
}

// ============================================================
// v4.0.6：整篇多空抽取（Section I 全文 → 一篇 20 空）
// ============================================================
// 【为什么另起一套】考研英语完形既有形态是「一空一道单选」（题干 = 该空所在句）；
//   v4.0.6 要的是**整篇一题、20 空一起作答**（逐空下拉 + 部分分）⇒ 必须拿到整篇文章原文。
// 【零编造】stem = 文章原文，只把「答案所在处」写成 __N__；opts / accept / score 逐字来自题块。
//   任何一步凑不齐（题块缺答案 / 位置分配不完 / 有空标记没人认领）⇒ **整卷不产出**（宁缺勿编）。
//
// 【位置分配三档证据】（同档内再按语法适配度打破平局）
//   ① 引文反查命中（1000）——【解析】里引的原卷句能在文章里对齐到答案所在处；
//   ② 空号相同（500）——文章里第 N 个标记就是第 N 题（正常卷的常态）；
//   ③ 任意空标记兜底（50）——只有前两档都用光时才轮得到它。
// ============================================================

const MULTI_BLANK_SCORE = 0.5;   // 完形真实卷面：0.5 分/空
const MULTI_TOTAL_SCORE = 10;    // 20 空 × 0.5 = 10 分
const W_QUOTE = 1000;            // 引文反查命中
const W_SAMENO = 500;            // 空号相同
const W_LOOSE = 300;            // 引文松匹配（答案词只对得上词形时）
const W_FALLBACK = 50;           // 任意空标记兜底
const MATCH_BIG = 1e9;

// 「答案回填原文」行：2014/2015 的「长难句标注」块里有 `1. **原文**（已填入答案）：…`
//   ⇒ 里面**含正确填空词** ⇒ 进 stem 就是**泄题**。
//   ⚠️ isAnnotationLine 挡不住它（它以数字开头，不是 md 记号也不是中文开头）。
function isAnswerRefillLine(t) {
  return /^\d{1,2}\.\s*\**\s*原文/.test(t) || /已填入答案/.test(t);
}

// ---------- v4.0.9（T-25）：卷级标注（【真题校注】）----------
// 【定位】整篇多空题的 `hint` 需要承载两类此前**只存在于源文件、从没进产物**的文本：
//   ① **真题校注**（说明正文来源与改判依据）
//   ② **逐空解析**（20 条【解析】：每空的考点与错项辨析）
// 【为什么放 hint 而不是 stem】改 stem 会重写 17 篇整篇多空题的 stem ⇒ qid/指纹全变
//   ⇒ 波及 qid 覆盖门禁 / 事件层 / A/B 基线 ⇒ **零改动 stem** 是本批的硬约束。
// 【⚠️ 为什么【长难句标注】不进 hint —— 泄题】
//   实测（v4.0.9）：【长难句标注】的「句N：」原句与「语法分析」里**直接写着填空答案词**——
//   2019 卷第 6/7/8/11 空（off / unfamiliar / way / surprised）、2020 卷第 19 空（campaign）、
//   2021 卷第 8 空（compared）⇒ 该块进 hint = **用户未作答就看到答案** ⇒ 不可接受。
//   ⚠️ 不能靠「逐词过滤答案词」解决：像 with / diet 这类常用词在**无关句子**里也出现（假阳���）
//   ⇒ 过滤要么误杀要么漏放 ⇒ **整块不入 hint**（长难句分析另有入口，见 201 科目的「长难句」节点）。
function stripBlankMarkers(text) {
  return String(text == null ? "" : text).replace(/__(\d+)__/g, "（第$1空）");
}

// v4.0.9（T-25）：**md 记号清洗** —— 标注/解析文本里带着 `>`、`**`、`-` 等 md 记号，
//   而解析区是**纯文本渲染**（escapeHTML 后直接显示）⇒ 用户会看到 `> **【真题校注】**：…` 这样的源码。
//   ⇒ 进 hint 前统一清洗：引用前缀、加粗星号、列表项前缀、水平线。
// ⚠️ 只清记号、**不改一个字的内容**（含标点与措辞）。
function cleanMarkdownMarks(text) {
  let s = String(text == null ? "" : text);
  s = s.replace(/^\s*>\s?/gm, "");          // 引用块前缀 `>`
  s = s.replace(/^\s*[-*]\s+/gm, "");        // 列表项前缀 `- ` / `* `
  s = s.replace(/^\s*#+\s*/gm, "");          // 标题前缀 `## `
  s = s.replace(/\*\*/g, "");                // 加粗星号
  s = s.replace(/`/g, "");                    // 行内代码反引号（`bound` → bound）
  s = s.replace(/^\s*[-=]{3,}\s*$/gm, "");    // 水平线
  return s;
}

// 收集【真题校注】块：从 Section I 的行区间里抓「含【真题校注】」的块。
// ⚠️ 判据用「块首行匹配」而非逐行收集 ⇒ 块内的 md 记号行（`- …`、`> …`）一并保留。
function collectVolumeAnnotations(lines, secStart, secEnd) {
  const out = [];
  let i = secStart + 1;
  while (i < secEnd) {
    const t = lines[i].trim();
    // 源文件里校注块首行形如 `> **【真题校注 · 2026-11-28】**：…`（带 md 引用前缀）
    if (/^[*>#\-|=]*\s*\**\s*【\s*真题校注/.test(t)) {
      const block = [];
      let j = i;
      while (j < secEnd) {
        const lt = lines[j].trim();
        // 块体结束：遇到编号题块（进入题目区）或「空行 + 下一行不是引用/中文续行」
        if (j > i && /^\d{1,2}\.\s*$/.test(lt)) break;
        if (j > i && !lt) {
          const nx = (lines[j + 1] || "").trim();
          const cont = nx && (/^[*>#\-|=]/.test(nx) || /^[\u4e00-\u9fa5]/.test(nx));
          if (!cont) break;
        }
        if (isAnswerRefillLine(lt)) { j++; continue; }   // ⚠️ 泄题行：丢弃
        if (lt) block.push(lt);
        j++;
      }
      const txt = cleanMarkdownMarks(stripBlankMarkers(block.join("\n"))).trim();
      if (txt) out.push(txt);
      i = j;
      continue;
    }
    i++;
  }
  return out;
}

// 文章段落（与 collectArticle 同源：段内空格拼接、段间空行分隔）
//   ⚠️ 额外挡掉「答案回填原文」行（见 isAnswerRefillLine）——整篇 stem 绝不能含答案。
function collectArticleParas(lines, secStart, secEnd) {
  const paraLines = [];
  for (let i = secStart + 1; i < secEnd; i++) {
    const t = lines[i].trim();
    if (/^\d{1,2}\.\s*$/.test(t)) break;                    // 题块开始 → 文章结束
    if (!t) { paraLines.push(null); continue; }                // 空行 = 段落分隔
    if (isAnnotationLine(t)) { paraLines.push(null); continue; }        // 标注块 → 跳过
    if (isAnswerRefillLine(t)) { paraLines.push(null); continue; }      // 答案回填原文 → 跳过
    paraLines.push(t);
  }
  const paras = [];
  let cur = [];
  for (const l of paraLines) {
    if (l === null) { if (cur.length) { paras.push(cur.join(" ")); cur = []; } }
    else cur.push(l);
  }
  if (cur.length) paras.push(cur.join(" "));
  return paras;
}

// 句切分（带偏移）：与 splitSentences **同口径**（同一条正则），但保留每句在段落原文里的起止位置
//   ⇒ 后面回填 __N__ 时按位置精确替换，不动其它一个字。
function splitSentencesOffset(text) {
  let t = text;
  for (const a of ABBREV) t = t.split(a).join(a.replace(/\./g, "\u0001"));
  const re = /(?<=[.!?])\s+(?=(?:__\d{1,2}__)?["'(\[]?[A-Z])/g;
  const out = [];
  let start = 0, m;
  while ((m = re.exec(t)) !== null) {
    if (m.index > start) out.push({ text: text.slice(start, m.index), start, end: m.index });
    start = m.index + m[0].length;
  }
  if (start < text.length) out.push({ text: text.slice(start), start, end: text.length });
  return out;
}

// 文章索引：段落 → 句子 → 词元（全部带**整篇 stem 里的绝对偏移**）
function buildArticleIndex(paras) {
  const tokens = [];
  const sentences = [];
  let base = 0;
  for (const p of paras) {
    for (const s of splitSentencesOffset(p)) {
      const toks = tokenize(s.text);
      const sIdx = sentences.length;
      const tFrom = tokens.length;
      for (const tk of toks) {
        tokens.push({
          t: tk.t, no: tk.t === "b" ? tk.no : null, n: tk.t === "w" ? tk.n : null, s: tk.s,
          start: base + s.start + tk.pos, end: base + s.start + tk.end, sent: sIdx
        });
      }
      sentences.push({ tokFrom: tFrom, tokTo: tokens.length - 1, start: base + s.start, end: base + s.end });
    }
    base += p.length + 1;          // 段落之间用 "\n" 连接
  }
  return { stem: paras.join("\n"), tokens, sentences };
}

// 锚点命中（本地版：句用 tokFrom/tokTo 表达）
function anchorsInIdx(tokens, sentences, anchor) {
  const out = [];
  for (const h of findAnchors(tokens, anchor)) {
    let sent = null;
    for (const s of sentences) if (h >= s.tokFrom && h <= s.tokTo) { sent = s; break; }
    if (!sent) continue;
    if (out.some(x => x.sent === sent)) continue;
    out.push({ sent, at: h - sent.tokFrom });
  }
  return out;
}

// 带通配的序列对齐（**空标记优先**）：引文（填好答案的原句）与文章句（该处是空标记）逐词对齐。
//   ⚠️ 与 alignTokens 的唯一差别：空标记匹配权重 +1 ——
//   否则「答案词恰好在正文里另有实词出现」时（如 2020 卷的 connection）会对齐到实词而不是空标记。
function alignTokensPref(cand, sentTokens, hit) {
  const m = cand.length, n = sentTokens.length;
  const inAns = k => k >= hit.off && k < hit.off + hit.len;
  const wOf = (t, i) => {
    if (t.t === "w") return t.n === cand[i] ? 1 : 0;
    return inAns(i) ? 2 : 0;
  };
  const dp = [];
  for (let i = 0; i <= m; i++) dp.push(new Int32Array(n + 1));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      let best = Math.max(dp[i - 1][j], dp[i][j - 1]);
      const w = wOf(sentTokens[j - 1], i - 1);
      if (w) best = Math.max(best, dp[i - 1][j - 1] + w);
      dp[i][j] = best;
    }
  }
  const map = new Array(m).fill(-1);
  let i = m, j = n;
  while (i > 0 && j > 0) {
    const w = wOf(sentTokens[j - 1], i - 1);
    if (w && dp[i][j] === dp[i - 1][j - 1] + w) { map[i - 1] = j - 1; i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  return { map, score: dp[m][n] };
}

// 引文反查：给某题找出「答案所在处」的**全部候选**（token 区间）
//   —— 与 locateByQuote 同思路，但**不只取最优**，把候选全交出去让匹配算法裁决。
function locateAnswerRanges(hint, answerText, art) {
  const aWords = (String(answerText || "").match(/[A-Za-z][A-Za-z'’]*/g) || []).map(normWord);
  if (!aWords.length) return [];
  const cands = extractQuoteCandidates(hint);
  const out = [];
  const seen = new Set();
  for (const cand of cands) {
    const hit = answerOffsetInQuote(cand, aWords);
    if (!hit) continue;
    const minScore = cand.length - hit.len;
    if (minScore < 1) continue;
    const pre = cand.slice(Math.max(0, hit.off - 3), hit.off);
    const post = cand.slice(hit.off + hit.len, Math.min(cand.length, hit.off + hit.len + 3));
    const preUsable = usableAnchor(pre), postUsable = usableAnchor(post);
    if (!preUsable && !postUsable) continue;
    const preHits = preUsable ? anchorsInIdx(art.tokens, art.sentences, pre) : [];
    const postHits = postUsable ? anchorsInIdx(art.tokens, art.sentences, post) : [];
    const candSents = [];
    for (const p of preHits) for (const q of postHits) if (p.sent === q.sent) candSents.push({ sent: p.sent, pre: p, post: q });
    if (!candSents.length) {
      for (const p of preHits) candSents.push({ sent: p.sent, pre: p, post: null });
      for (const q of postHits) candSents.push({ sent: q.sent, pre: null, post: q });
    }
    let best = null;
    for (const c of candSents) {
      const sent = c.sent;
      const sentTokens = art.tokens.slice(sent.tokFrom, sent.tokTo + 1);
      const aligned = alignTokensPref(cand, sentTokens, hit);
      if (aligned.score < minScore) continue;
      const mapped = [];
      for (let k = hit.off; k < hit.off + hit.len; k++) mapped.push(aligned.map[k]);
      const blanks = mapped.filter(x => x >= 0 && sentTokens[x].t === "b");
      const words = mapped.filter(x => x >= 0 && sentTokens[x].t === "w");
      let target = null;
      if (blanks.length) {
        target = { from: blanks[0], to: blanks[0], kind: "marker" };
      } else if (words.length === mapped.length && mapped.length) {
        const joined = mapped.map(x => sentTokens[x].n).join(" ");
        if (joined === aWords.join(" ")) {
          target = { from: mapped[0], to: mapped[mapped.length - 1], kind: "word" };
        }
      }
      if (!target) continue;
      // 硬约束（与既有 locateByQuote 同口径）：目标空必须**紧贴引文锚点**。
      //   ⚠️ 没有这条：长句里多个空标记都能与「答案词区间」配对 ⇒ 对齐会落到远处的空上
      //   （2013 卷实测：第 3 题的 picture 被配到第 7 空）。
      const preArg = c.pre ? { at: c.pre.at, len: pre.length } : null;
      const postArg = c.post ? { at: c.post.at, len: post.length } : null;
      let compact = compactness(sent, target.from, preArg, postArg);
      if (compact > 2 && c.post) {
        // 回退：引文答案词被挖空后就在 post 锚点之前 ⇒ 取锚点前最近的那个空标记
        for (let i = c.post.at - 1; i >= 0; i--) {
          if (sentTokens[i].t === "b") {
            target = { from: i, to: i, kind: "marker" };
            compact = compactness(sent, i, preArg, postArg);
            break;
          }
        }
      }
      if (compact > 2) continue;
      const res = {
        from: sent.tokFrom + target.from, to: sent.tokFrom + target.to, kind: target.kind,
        score: aligned.score, compact
      };
      // 择优：对齐分高者优先；同分时取「空位紧贴锚点」的那句（与既有 locateByQuote 同口径）
      if (!best || res.score > best.score
        || (res.score === best.score && res.compact < best.compact)) best = res;
    }
    // ⚠️ 只取**第一个能定位的引文候选**的最优解（与既有 locateByQuote 同口径）：
    //   同一篇文章里常见重复词（2014 卷的 mental 出现 7 次）⇒ 全收下会互相打架、落到错空的边上。
    if (best) return [{ from: best.from, to: best.to, kind: best.kind }];
  }
  return [];
}

// 引文**松匹配**（弱证据档）：答案词与引文里的词只差词形（served / serve）时，
//   用引文里**紧邻答案词的那个动词小品词**（up / out / off …）在文章里反查它旁边的空标记。
//   ⚠️ 为什么需要：2020 卷第 16 题的选项是「served」，而【解析】里写的是固定搭配「serve up」
//   ⇒ 逐字匹配找不到答案词 ⇒ 强证据档落空 ⇒ 该空只能靠邻词（up）反查定位。
//   ⚠️ 必须要求邻词是**小品词**：否则「be bound to …」这类引文也会误命中（be + 任意标记）。
function locateByQuoteLoose(hint, answerText, art) {
  const aWords = (String(answerText || "").match(/[A-Za-z][A-Za-z'’]*/g) || []).map(normWord);
  if (!aWords.length) return [];
  const stemMatch = (x, y) => x === y
    || (x.length >= 4 && y.length >= 4 && (x.startsWith(y) || y.startsWith(x)));
  const out = [];
  const seen = new Set();
  for (const cand of extractQuoteCandidates(hint, 5)) {
    let hit = -1;
    for (let k = 0; k < cand.length; k++) if (stemMatch(cand[k], aWords[0])) { hit = k; break; }
    if (hit < 0) continue;
    for (const nb of [hit - 1, hit + 1]) {
      if (nb < 0 || nb >= cand.length) continue;
      const w = cand[nb];
      if (!SLOT_PARTICLE.has(w)) continue;          // 只认动词小品词
      const dir = nb < hit ? 1 : -1;                 // 标记在邻词之前（dir=-1）或之后（dir=+1）
      for (const p of findAnchors(art.tokens, [w])) {
        const ni = p + dir;
        if (ni < 0 || ni >= art.tokens.length) continue;
        if (art.tokens[ni].t !== "b") continue;
        const key = ni + "-" + ni;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ from: ni, to: ni, kind: "marker" });
      }
    }
  }
  return out;
}

// 语法适配度（**同档证据内的次级判据**）：把答案词填进候选位置，读起来是否成立。
//   权重差 ≥ 50 ⇒ 它只在同一档里打破平局，不会翻盘主判据。
const SLOT_CONJ = new Set(["while", "although", "though", "because", "since", "unless", "if",
  "when", "before", "after", "until", "whereas", "and", "but", "or", "so", "yet", "then"]);
const SLOT_COPULA = new Set(["is", "are", "was", "were", "be", "been", "being", "to", "become",
  "becomes", "became", "seem", "seems", "remain", "remains"]);
const SLOT_DETERMINER = new Set(["the", "a", "an", "this", "that", "these", "those", "it", "they",
  "we", "i", "he", "she", "there", "his", "her", "its", "their", "our", "your", "my"]);
// 动词小品词（松匹配层用）：「serve **up**」「turn **off**」这类固定搭配的后半截
const SLOT_PARTICLE = new Set(["up", "out", "off", "down", "over", "away", "through", "back",
  "around", "together", "apart", "aside"]);
function slotFitness(answerText, from, to, art) {
  const first = normWord(String(answerText || "").split(/\s+/)[0] || "");
  const prev = art.tokens[from - 1] || null;
  const next = art.tokens[to + 1] || null;
  let f = 0;
  if (SLOT_CONJ.has(first)) {
    // 连词：后面应接从句（限定词 / 代词 / 大写开头）
    if (next && next.t === "w" && (SLOT_DETERMINER.has(next.n) || /^[A-Z]/.test(next.s))) f += 2;
  } else if (prev && prev.t === "w" && SLOT_COPULA.has(prev.n)) {
    // 形容词 / 副词类：前面是系动词 ⇒ 搭配成立
    f += 2;
  }
  return f;
}

// 匈牙利算法（最大权完美匹配，行 ≤ 列）—— 位置分配用，避免「两个题抢同一个空」
function hungarianMax(cost, n, m) {
  const INF = Infinity;
  const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0);
  const p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array(m + 1).fill(INF);
    const used = new Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = INF, j1 = -1;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
        else if (minv[j] !== INF) minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
  }
  const assign = new Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j] > 0) assign[p[j] - 1] = j - 1;
  return assign;
}

// v4.0.6：自检豁免词表（冠词/介词/连词/代词等短词 ⇒ 同词出现属合法英语现象，不判错）
const MULTI_SELFCHECK_STOPWORDS = new Set([
  "a", "an", "the", "of", "to", "in", "on", "at", "for", "by", "from", "with", "as", "and", "or",
  "but", "so", "if", "than", "that", "this", "these", "those", "it", "its", "he", "she", "they",
  "we", "you", "i", "his", "her", "their", "our", "is", "are", "was", "were", "be", "been", "am",
  "not", "no", "do", "does", "did", "can", "could", "will", "would", "may", "might", "up", "out"
]);

// ---------- v4.0.6：整篇多空**自洽性自检** ----------
//   把每空的答案填回文章上下文 ⇒ 若答案的首词已出现在紧邻 3 词窗口内 ⇒ 源文件把答案写进了正文
//   （或标记编号与题号错位）⇒ 填回后是病句 ⇒ 整卷不产出（宁可不生成，也不要给用户假阴性的题）。
//   ⚠️ 实测依据：17 卷 × 20 空 = 340 空上跑过 —— 16 卷零命中，2020 卷三处命中 ⇒ 阈值非拍脑袋。
function multiSelfCheck(stem, blanks) {
  const s = String(stem || "");
  for (const b of (blanks || [])) {
    const mark = "__" + b.key + "__";
    const pos = s.indexOf(mark);
    if (pos < 0) return { ok: false, why: "marker-missing", key: b.key };
    const ansFirst = (((b.accept && b.accept[1]) || "").toLowerCase().match(/[a-z]+/) || [""])[0];
    if (!ansFirst) continue;
    // ⚠️ **停用词/短词豁免**：答案首词是冠词/介词/连词时，"同词出现"是**合法**的英语现象
    //   （实测 2012 第 20 空 = "as a result"、2016 第 4 空 = "In theory" ⇒ 都合法）
    //   ⇒ 这类空**跳过**重复检测（否则会误伤整卷）；非停用词仍查（2020 第 15 空 "connection" 仍能抓住）。
    if (ansFirst.length < 3 || MULTI_SELFCHECK_STOPWORDS.has(ansFirst)) continue;
    const before = (s.slice(Math.max(0, pos - 40), pos).toLowerCase().match(/[a-z]+/g) || []).slice(-3);
    const after = (s.slice(pos + mark.length, pos + mark.length + 40).toLowerCase().match(/[a-z]+/g) || []).slice(0, 3);
    if (before.concat(after).indexOf(ansFirst) >= 0) {
      return { ok: false, why: "answer-duplicated-in-context", key: b.key };
    }
  }
  return { ok: true, why: "" };
}

/**
 * 整篇多空抽取（v4.0.6）
 * @param {string} text       真题 markdown 全文
 * @param {string} sourceName 相对来源路径（写入 src，如「真题/2010年考研英语（一）真题及答案.md」）
 * @returns {{multi: Array, stats: Object}}
 */
function parsePostgradEnglishMulti(text, sourceName) {
  const src = sourceName == null ? "" : String(sourceName);
  const lines = String(text == null ? "" : text).split(/\r?\n/);
  const secStart = findSection(lines, /^#{1,6}\s*Section\s+I\b/i);
  if (secStart < 0) return { multi: [], stats: { sectionFound: false } };
  const secEnd = nextSectionLine(lines, secStart);
  const paras = collectArticleParas(lines, secStart, secEnd);
  const blocks = collectClozeBlocks(lines, secStart, secEnd);
  const nos = Array.from(blocks.keys()).sort((a, b) => a - b);
  const stats = { sectionFound: true, blocks: nos.length, paras: paras.length };
  if (!paras.length) { stats.reason = "no-article"; return { multi: [], stats }; }
  if (nos.length !== 20) { stats.reason = "blocks-not-20"; return { multi: [], stats }; }
  const qInfo = [];
  for (const no of nos) {
    const b = blocks.get(no);
    if (!b || b.opts.length !== 4 || !b.ans) { stats.reason = "bad-block"; stats.bad = no; return { multi: [], stats }; }
    const ansOpt = b.opts.find(o => o.startsWith(b.ans + ". ")) || "";
    const body = ansOpt.replace(/^[A-D]\.\s*/, "").trim();
    if (!body) { stats.reason = "no-answer-body"; stats.bad = no; return { multi: [], stats }; }
    qInfo.push({ no, opts: b.opts, ans: b.ans, body, hint: b.hint || "" });
  }

  const art = buildArticleIndex(paras);
  // 文章里的空标记（20 个正常卷；标记数不足时靠兜底档补位）
  const markerTok = [];
  for (let i = 0; i < art.tokens.length; i++) if (art.tokens[i].t === "b") markerTok.push(i);

  // 候选区间（每题一份）
  const ranges = qInfo.map(q => {
    const list = [];
    const seen = new Set();
    const add = r => {
      const k = r.from + "-" + r.to;
      if (seen.has(k)) return;
      seen.add(k);
      list.push(r);
    };
    for (const r of locateAnswerRanges(blocks.get(q.no).hint, q.body, art)) add({ from: r.from, to: r.to, kind: r.kind, base: W_QUOTE });
    for (const r of locateByQuoteLoose(blocks.get(q.no).hint, q.body, art)) add({ from: r.from, to: r.to, kind: r.kind, base: W_LOOSE });
    for (const i of markerTok) if (art.tokens[i].no === q.no) add({ from: i, to: i, kind: "marker", base: W_SAMENO });
    for (const i of markerTok) add({ from: i, to: i, kind: "marker", base: W_FALLBACK });
    return list;
  });

  // 位置表（所有候选区间的并集）
  const posList = [];
  const posIdx = new Map();
  const posKey = r => r.from + "-" + r.to;
  for (const list of ranges) {
    for (const r of list) {
      const k = posKey(r);
      if (posIdx.has(k)) continue;
      posIdx.set(k, posList.length);
      posList.push({ from: r.from, to: r.to, kind: r.kind });
    }
  }
  // 代价矩阵（行=题，列=位置）；列数不足时补「弃权列」
  const n = qInfo.length;
  const cols = posList.length;
  const m = Math.max(cols, n);
  const cost = [];
  for (let qi = 0; qi < n; qi++) {
    const row = new Array(m).fill(MATCH_BIG);
    for (const r of ranges[qi]) {
      const ci = posIdx.get(posKey(r));
      if (ci === undefined) continue;
      const w = r.base + slotFitness(qInfo[qi].body, r.from, r.to, art) * 10;
      row[ci] = Math.min(row[ci], -w);
    }
    cost.push(row);
  }
  const assign = hungarianMax(cost, n, m);
  // 位置表里的空标记必须**全部**有人认领 ⇒ 否则 stem 里会残留没人能作答的 __N__ ⇒ 整卷不产出
  const usedCol = new Set(assign.filter(c => c >= 0));
  const orphanMarker = [];
  for (let ci = 0; ci < posList.length; ci++) {
    if (posList[ci].kind !== "marker") continue;
    if (!usedCol.has(ci)) orphanMarker.push(art.tokens[posList[ci].from].no);
  }
  const picked = [];
  for (let qi = 0; qi < n; qi++) {
    const ci = assign[qi];
    if (ci < 0 || ci >= cols) { stats.reason = "unassigned"; stats.bad = qInfo[qi].no; return { multi: [], stats }; }
    picked.push({ q: qInfo[qi], ci });
  }
  if (orphanMarker.length) {
    stats.reason = "orphan-marker";
    stats.orphan = orphanMarker;
    return { multi: [], stats };
  }

  // 回填占位：按位置从后往前替换（偏移不串位），占位编号 = 题号
  const edits = picked.map(p => ({
    start: art.tokens[posList[p.ci].from].start,
    end: art.tokens[posList[p.ci].to].end,
    text: "__" + p.q.no + "__"
  })).sort((a, b) => b.start - a.start);
  let stem = art.stem;
  for (const e of edits) stem = stem.slice(0, e.start) + e.text + stem.slice(e.end);

  const blanks = picked.slice().sort((a, b) => a.q.no - b.q.no).map(p => {
    const optBody = p.q.opts.find(o => o.startsWith(p.q.ans + ". ")) || "";
    const accept = [p.q.ans, optBody.replace(/^[A-D]\.\s*/, "").trim()];
    // ---------- v4.0.7：**人工同义标注**（可接受写法扩充）----------
    //   accept[0] = 原卷答案字母、accept[1] = 原卷选项正文（**逐字来自真题，永远是前两项**）。
    //   accept[2..] = **人工标注**的严格同义写法（来自 lib/cloze-synonyms.json，人工标注 · 非真题原文）。
    //   ⚠️ 标注只在「同卷同空号」上生效 ⇒ 换卷换空不会串。
    //   ⚠️ 标注项**只放宽判分**（填近义词也算对），不改动答案、不改动分值、不改动候选。
    const syns = synonymsFor(yearOfSource(src), p.q.no);
    for (const s of syns) {
      if (s && s !== accept[0] && s !== accept[1] && accept.indexOf(s) < 0) accept.push(s);
    }
    return {
      key: String(p.q.no),
      accept: accept,
      type: "text",
      score: MULTI_BLANK_SCORE,
      opts: p.q.opts.slice()
    };
  });
  const yearM = String(src).match(/(\d{4})\s*年/);
  const id = yearM ? ("mc201-" + yearM[1]) : ("mc201-" + String(src).replace(/[^0-9A-Za-z]/g, "").slice(0, 12));
  // ---------- v4.0.6：整篇**自洽性自检**（自检不过 ⇒ 整卷不产出）----------
  //   背景：个别年份真题的源文件把某空的**答案原样写进了正文**，或标记编号与题号错位
  //   （实测 2020 卷：第 6/12/15 空的答案词在正文里已存在 ⇒ 填回后出现「a [connection] between」
  //   这类病句/重复 ⇒ 用户按文章理解作答也会被判错 ⇒ **假阴性**）。
  //   判据：把该空答案的**首个词**填回其上下文，若它已出现在紧邻的 3 词窗口内 ⇒ 标记与答案错位。
  //   ⚠️ 阈值不是拍脑袋：**已在 17 卷 × 20 空 = 340 空上实测** —— 16 卷零命中，2020 卷三处命中。
  //   ⚠️ 不硬编码年份 ⇒ 任何源文件不自洽的卷都会自动被排除（规则可复用）。
  const selfCheck = multiSelfCheck(stem, blanks);
  if (!selfCheck.ok) {
    stats.reason = selfCheck.why;
    stats.bad = selfCheck.key;
    return { multi: [], stats };
  }
  // ---------- v4.0.9（T-25）：整篇多空题补 `hint` ----------
  // 【内容】① 卷级标注（【真题校注】/【长难句标注】）② 逐空【解析】汇总
  // 【为什么现在补】v4.0.6 建整篇多空时只产 stem/blanks/score ⇒ 反馈条里
  //   「fb-hint」永远为空 ⇒ 用户**看不到任何解析**（v4.0.8 真机验收实测确认）。
  // ⚠️ **不放进 stem**：改 stem 会重写 17 篇的 qid/指纹 ⇒ 波及 qid 覆盖门禁 / 事件层 / A/B 基线。
  const volumeAnno = collectVolumeAnnotations(lines, secStart, secEnd);
  const perBlankHints = picked.slice().sort((a, b) => a.q.no - b.q.no)
    .map(p => (p.q.hint ? "第 " + p.q.no + " 空：" + cleanMarkdownMarks(stripBlankMarkers(p.q.hint)) : ""))
    .filter(Boolean);
  const hintParts = [];
  if (volumeAnno.length) hintParts.push(volumeAnno.join("\n\n"));
  if (perBlankHints.length) hintParts.push(perBlankHints.join("\n\n"));
  const multiHint = hintParts.join("\n\n").trim();

  const multi = [{
    id,
    nodeId: "cloze",
    type: "clozeMulti",
    stem,
    blanks,
    score: MULTI_TOTAL_SCORE,
    src,
    fillBlank: false,
    hint: multiHint          // v4.0.9（T-25）：卷级标注 + 逐空解析
  }];
  stats.blanks = blanks.length;
  stats.markers = markerTok.length;
  // 诊断用：每题落在哪个位置（marker=文章里的第几号空标记；word=答案词在正文里原样出现）
  stats.map = picked.slice().sort((a, b) => a.q.no - b.q.no).map(p => {
    const pos = posList[p.ci];
    return p.q.no + ":" + pos.kind + (pos.kind === "marker" ? "#" + art.tokens[pos.from].no : "@") + ":" + p.q.body;
  });
  return { multi, stats };
}

// ---------- v4.0.7：**人工同义标注表**（人工标注 · 非真题原文）----------
//   数据文件 lib/cloze-synonyms.json（纯 JSON，数组）：
//     [{ paper: "2010", blank: "1", answer: "affected", syn: "influenced", why: "…依据…" }, …]
//   ⚠️ **人工标注**（严格同义、逐条带依据）⇒ 只用于**放宽判分**（填近义词也算对）；
//   ⚠️ 原卷答案（accept[0]=字母、accept[1]=候选正文）**永远逐字保留在前两项**，标注项追加在后。
const CLOZE_SYNONYMS = require('./cloze-synonyms.json');
const CLOZE_SYN_INDEX = (() => {
  const idx = {};
  for (const row of (Array.isArray(CLOZE_SYNONYMS) ? CLOZE_SYNONYMS : [])) {
    if (!row || !row.paper || !row.blank || !row.syn) continue;
    const k = String(row.paper) + "#" + String(row.blank);
    (idx[k] = idx[k] || []).push(String(row.syn));
  }
  return idx;
})();
// 从来源路径取 4 位年份（"真题/2010年….md" ⇒ "2010"）
function yearOfSource(src) {
  const m = String(src || "").match(/(\d{4})\s*年/);
  return m ? m[1] : "";
}
// 某卷某空的**人工标注**同义写法（无标注 ⇒ 空数组）
function synonymsFor(year, no) {
  if (!year) return [];
  const list = CLOZE_SYN_INDEX[year + "#" + String(no)];
  return Array.isArray(list) ? list : [];
}

module.exports = {
  parsePostgradEnglish,
  parsePostgradEnglishMulti,
  parsePostgradEnglishStats,
  // 自测/调试用内部函数（不产出题库内容）
  __internal: { extractQuoteCandidates, answerOffsetInQuote, findAnchors, collectArticle, findSection, nextSectionLine, tokenize, blankOut, collectClozeBlocks, locateByQuote, alignTokens, anchorsIn, blankOutRange, normWord },
};
