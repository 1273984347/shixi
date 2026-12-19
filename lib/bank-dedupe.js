/**
 * 银行管线模块③：指纹 / 相似度 / 答案回填 / 去重（v3.59.0 自 parse_bank.js 五段拆出）
 * 纯函数层，不碰 fs、不碰管线状态。
 */

// ---------- 指纹（用于跨卷去重 / 答案回填） ----------
function fp(s) {
  return String(s || "")
    .replace(/[（(][^）)]*[）)]/g, "")   // 去括号内嵌答案
    .replace(/[^一-龥A-Za-z0-9]/g, "")   // 只留汉字/字母/数字
    .replace(/^[0-9]+/, "");
}
function fpHead(s, n) { return fp(s).slice(0, n); }

// ---------- 题干相似度（字符二元组 Dice 系数）----------
// ⚠️ 与频次层的 freqDice（lib/bank-freq.js，集合 bigram）是**两套语义**：本函数是多重集
// bigram 且先剥选项字母前缀，供回填择优；改任一处前先读另一处的口径注释（R6 互相点名）。
function normText(t) {
  return String(t || "")
    .replace(/^[A-D][\.、．]\s*/, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[^一-龥A-Za-z0-9]/g, "");
}
function diceSim(a, b) {
  a = normText(a); b = normText(b);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const bg = s => { const set = []; for (let i = 0; i < s.length - 1; i++) set.push(s.slice(i, i + 2)); return set; };
  const A = bg(a), B = bg(b);
  const pool = new Map();
  A.forEach(x => pool.set(x, (pool.get(x) || 0) + 1));
  let inter = 0;
  B.forEach(x => { const c = pool.get(x); if (c) { inter++; pool.set(x, c - 1); } });
  return (2 * inter) / (A.length + B.length);
}

// ---------- 用答案版回填无答案题 ----------
// 答案版只给「正确选项文本」，不给字母与干扰项。
// 匹配策略：选项文本完全相同 -> 再校验题干相似度（容错"的/了"等措辞差异，阈值 0.62）

// 轮次 1/1b/1c 共用骨架：对每道无答案题，遍历其选项，由 candOf(optText) 给出候选 key 索引
// （返回 null 表示该选项不满足本轮前置条件，如非唯一），在候选中按题干相似度择优落答案。
// minSim 低阈值轮次须传 weak: true（标记 ansWeak 便于人工复核）。
function runOptionMatchRound(questions, keys, usedKeyIdx, candOf, minSim, weak) {
  let hits = 0;
  for (const q of questions) {
    if (q.ans || !q.opts) continue;
    let best = null, bestSim = 0;
    for (const o of q.opts) {
      const t = normText(o);
      const cands = candOf(t);
      if (!cands) continue;
      for (const ki of cands) {
        if (usedKeyIdx.has(ki)) continue;
        const sim = diceSim(q.stem, keys[ki].stem);
        if (sim > bestSim) { bestSim = sim; best = { ki, letter: o.charAt(0) }; }
      }
    }
    if (best && bestSim >= minSim) {
      q.ans = best.letter;
      q.ansFrom = keys[best.ki].src;
      q.ansSim = +bestSim.toFixed(2);
      if (weak) q.ansWeak = true;
      usedKeyIdx.add(best.ki);
      hits++;
    }
  }
  return hits;
}

function backfillAnswers(questions, keys, threshold) {
  threshold = threshold || 0.62;
  let hitByFp = 0, hitResolved = 0;
  const usedKeyIdx = new Set();

  // 索引: 正确选项文本 -> [keyIdx]
  const idxByAnsText = new Map();
  keys.forEach((k, ki) => {
    const t = normText(k.ansText);
    if (!t) return;
    if (!idxByAnsText.has(t)) idxByAnsText.set(t, []);
    idxByAnsText.get(t).push(ki);
  });

  // 预统计: 各选项文本在本课程内出现于多少道题（用于唯一性判定）
  const optFreq = new Map();
  for (const q of questions) {
    if (!q.opts) continue;
    const seen = new Set(q.opts.map(o => normText(o)));
    seen.forEach(t => optFreq.set(t, (optFreq.get(t) || 0) + 1));
  }

  // 轮次 1: 选项文本全等 + 题干相似度达标
  const hitByText = runOptionMatchRound(questions, keys, usedKeyIdx,
    t => idxByAnsText.get(t) || [], threshold, false);

  // 轮次 1b: 选项文本全等 + 该选项文本在课程内唯一出现（容忍答案版题干残缺）
  const hitByUniq = runOptionMatchRound(questions, keys, usedKeyIdx,
    t => (!t || (optFreq.get(t) || 0) !== 1) ? null : (idxByAnsText.get(t) || []),
    0.15, true);                                            // 极低阈值，靠唯一性保证正确

  // 轮次 1c: 选项文本互为包含（如 "军事" vs "军事侵略"）+ 唯一 + 题干相似
  const contains = (a, b) => a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))
    && Math.min(a.length, b.length) / Math.max(a.length, b.length) >= 0.5;
  const hitByFuzzy = runOptionMatchRound(questions, keys, usedKeyIdx,
    t => {
      if (!t || (optFreq.get(t) || 0) !== 1) return null;
      const cands = [];
      for (const [kt, kis] of idxByAnsText) if (contains(t, kt)) cands.push(...kis);
      return cands;
    },
    0.15, true);

  // 轮次 2: 题干指纹完全一致时直接取字母（兜底）
  const idxByStem = new Map();
  keys.forEach((k, ki) => { if (!idxByStem.has(fp(k.stem))) idxByStem.set(fp(k.stem), ki); });
  for (const q of questions) {
    if (q.ans || !q.opts) continue;
    const ki = idxByStem.get(fp(q.stem));
    if (ki === undefined || usedKeyIdx.has(ki)) continue;
    const key = keys[ki];
    const opt = q.opts.find(o => o.charAt(0) === key.ans);
    if (opt) { q.ans = key.ans; q.ansFrom = key.src; usedKeyIdx.add(ki); hitByFp++; }
  }

  // 收尾: 若某答案已被"补全干扰项版"源文件收录（该题自带答案，前面的轮次会跳过），
  // 则不再计入 leftover，避免重复报缺。判据：选项文本匹配 + 题干相似。
  const optMatch = (optText, ansText) => {
    const a = normText(optText), b = normText(ansText);
    if (!a || !b) return false;
    if (a === b) return true;
    if ((a.includes(b) || b.includes(a))
      && Math.min(a.length, b.length) / Math.max(a.length, b.length) >= 0.5) return true;
    return diceSim(a, b) >= 0.5;
  };
  keys.forEach((key, ki) => {
    if (usedKeyIdx.has(ki)) return;
    for (const q of questions) {
      if (!q.opts) continue;
      if (!q.opts.some(o => optMatch(o, key.ansText))) continue;
      if (diceSim(q.stem, key.stem) >= 0.12) { usedKeyIdx.add(ki); hitResolved++; break; }
    }
  });

  const leftover = keys.filter((_, i) => !usedKeyIdx.has(i));
  return { hitByText, hitByUniq, hitByFuzzy, hitByFp, hitResolved, leftover };
}

// ---------- 智能去重：保留信息更全的版本 ----------
function dedupeSmart(arr) {
  const map = new Map();
  const score = q => (q.ans ? 4 : 0) + (q.hint ? 2 : 0) + (q.opts && q.opts.length === 4 ? 1 : 0);
  for (const q of arr) {
    const k = fpHead(q.stem, 30);
    if (!k) continue;
    const prev = map.get(k);
    if (!prev) { map.set(k, q); continue; }
    const sq = score(q), sp = score(prev);
    if (sq > sp) map.set(k, q);
    else if (sq === sp && (prev.stem.length < q.stem.length)) map.set(k, q);
  }
  return Array.from(map.values());
}

// v3.88.0：**年份卷内的严格去重**——不能用「题干前 30 字符」当唯一键。
//   ⚠️ 成因（实测）：英语阅读题大量使用**通用模板题干**
//     （「According to the first two paragraphs, …」「Which of the following would be
//      the best title …」）⇒ **不同文章的同模板题前缀完全相同** ⇒ 被误判为重复
//     ⇒ 年份真题卷**丢题**（实测 2013 丢 idx33、2015 丢 idx35/36、2018 丢 idx40、2019 丢 idx35；
//      通用解析器本身抽全了 20 道，丢在去重这一步）。
//   ⇒ 年份卷改用**题干 + 选项集合**判重（选项顺序无关）：
//     · 同一道真题的多个副本（跨文件）⇒ 题干与选项都相同 ⇒ 仍判重 ✓
//     · 不同文章的同模板题 ⇒ 选项不同 ⇒ **保留** ⇒ 真题原卷完整 ✓
function dedupeSmartStrict(arr) {
  const map = new Map();
  const score = q => (q.ans ? 4 : 0) + (q.hint ? 2 : 0) + (q.opts && q.opts.length === 4 ? 1 : 0);
  // 选项指纹：去掉 A-D 前缀后**排序**再拼 ⇒ 与选项排列顺序无关（同一题的副本常排列不同）
  const optKey = q => (q.opts || [])
    .map(o => String(o).replace(/^[A-D][\.、．]\s*/, "").trim())
    .sort()
    .join("\u241c");
  // ⚠️ 残缺副本先剔除：同一道题若已有**一份可作答**（答案形如 A-D）的副本，
  //   则同题那些**缺答案**的残缺副本直接丢弃 —— 它们本就应由步骤 B2 从主库回填，
  //   回填不上（选项文本对不齐）就是「不可作答的坏副本」，绝不能进产物
  //   （对抗测试 W25「年份卷每题都要有答案且有解析」会当场判红）。
  //   ⚠️ 这条**不会**误伤「同模板不同文章」：那些题**各自都有答案** ⇒ 两份都保留。
  const answerFp = new Set();
  for (const q of arr) {
    if (/^[A-D]$/.test(String(q.ans || ""))) {
      const k0 = fpHead(q.stem, 30);
      if (k0) answerFp.add(k0);
    }
  }
  for (const q of arr) {
    const k0 = fpHead(q.stem, 30);
    if (!k0) continue;
    if (!/^[A-D]$/.test(String(q.ans || "")) && answerFp.has(k0)) continue;
    const k = k0 + "|" + optKey(q);
    const prev = map.get(k);
    if (!prev) { map.set(k, q); continue; }
    if (score(q) > score(prev)) map.set(k, q);
  }
  return Array.from(map.values());
}

// 去重 (stick by stem) —— 主观题保留精确匹配即可
// v3.9.2: 同题干时"高频缺口收割"卡优先——收割卡承载骨架卡入口与既有 SRS 进度，
// 不允许被先扫入的教材答案集/真题汇编同题版本挤出库（W21"只增不减"守卫）
// v3.96.0: 同题干时**带显式分值的副本优先**——808 的模拟卷题与「主观题答案集」同题，
//   而答案集那份**题干尾部没有分值括注** ⇒ 先扫入的答案集把带分值的那份挤掉
//   （实测：专抽器产出 36 道带 score，去重后只剩 5 道 ⇒ 真实分值大面积丢失）。
//   ⇒ 把「有 score」纳入择优判据（信息更全的副本胜出），与「收割卡优先」同属一类语义。
//   ⚠️ 只影响**同题干**时的择一，不改变题量（去重口径不变）。
//   ⚠️⚠️ v3.96.0 二轮（自查抓到的回归）：让**模拟卷版本**胜出 ⇒ 它的 sectionKey 是
//   'mock-1-terms' 等 ⇒ 节点归属落到「mock-bank」⇒ 简答/论述节点全空、三系结构被破坏。
//   ⇒ 节点归属**必须与「哪份副本胜出」解耦**：由 parse_bank 按**题干内容**归节点（见 parse_bank.js
//   的 808 节点归属段），而非依赖 sectionKey ⇒ 无论哪份副本胜出，归属一致。
function dedupe(arr, opts) {
  // ⚠️ v3.96.0：**「合并 + 择优」口径只对指定科目生效**（opts.mergeByContent）。
  //   起因：合并逻辑（「保留答案更全者」）会改变**所有科目**的同题干择一结果
  //   （实测 101 变 10 道 / 15043 变 7 道 / 15044 变 1 道答案正文）⇒ 违反「其余科目逐字不变」的验收口径。
  //   ⇒ 其余科目**保持原有「先到先得」语义**（除收割卡优先外一字不动）。
  const mergeByContent = !!(opts && opts.mergeByContent);
  // rank 越大越优先：收割卡（10）> 带分值（5）> 普通（0）
  const isHarvest = q => (q.src || '').indexOf('高频缺口收割') >= 0;
  const hasScore = q => typeof q.score === 'number' && q.score > 0;
  const rank = q => (isHarvest(q) ? 10 : 0) + (hasScore(q) ? 5 : 0);
  const map = new Map();
  for (const q of arr) {
    const prev = map.get(q.stem);
    if (!prev) { map.set(q.stem, q); continue; }
    // ⚠️ v3.96.0：**收割卡无条件优先**（v3.9.2 既定契约：收割卡承载骨架卡入口与既有 SRS 进度，
    //   不允许被先扫入的教材答案集/真题汇编同题版本挤出库 ⇒ 对抗测试 W21「收割卡全量可解」会判红）。
    const bothHarvest = isHarvest(prev) && isHarvest(q);
    if (!mergeByContent) {
      // **默认路径（其余科目）**：完全维持原语义 —— 收割卡优先，其余「先到先得」。
      if (bothHarvest) { map.set(q.stem, prev); continue; }
      if (isHarvest(prev)) { map.set(q.stem, prev); continue; }
      if (isHarvest(q)) { map.set(q.stem, q); continue; }
      map.set(q.stem, prev); continue;
    }
    // 合并路径（仅 808）：按「带分值优先 + 保留内容更全者」处理。
    const winner = bothHarvest
      ? prev                                   // 收割卡 vs 收割卡 ⇒ 保留先到的（维持原契约）
      : (isHarvest(prev) ? prev
        : (isHarvest(q) ? q
          : (prev.answer || '').length >= (q.answer || '').length ? prev : q));
    const loser = winner === prev ? q : prev;
    // ⚠️ v3.96.0：**合并**而非「择一」—— 保留**内容更全**的那份答案正文，只把 score 字段并入。
    //   起因（盲审 F1 实证）：单纯「带 score 者胜」会让**模拟卷副本**顶掉「主观题答案集」那份
    //   **更详尽**的答案（实测 26 道答案正文被替换，总字数 72565 → 65841，−9.3%，
    //   如「元四家」943 字 → 254 字）⇒ 用户看到的讲解变短 ⇒ **内容退化**。
    const merged = Object.assign({}, winner);
    if (typeof merged.score !== 'number' && typeof loser.score === 'number') merged.score = loser.score;
    map.set(q.stem, merged);
  }
  return Array.from(map.values());
}

module.exports = { fp, fpHead, normText, diceSim, backfillAnswers, dedupeSmart, dedupeSmartStrict, dedupe };
