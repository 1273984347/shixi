/**
 * 银行管线模块⑤：频次数据层（v3.57.0 批次 A，v3.59.0 自 parse_bank.js 拆出，方案 2.1–2.4）
 * QFREQ 生成物：题级频次（归一化同题跨年复现，仅收 ≥2）+ 节点级覆盖（被多少套真题覆盖）。
 * 归一化 τ=1.0（方案 1.2 标定：0.75–0.999 灰带真假混杂，自动合并不可行）；灰带走
 * freq-merge.json 人工复核通道 + --freq-audit 审计输出。生成物铁律适用：重跑即丢，禁手改。
 */

// 归一化（方案 2.2 规格；与 index.html 运行时实现**逐字符一致**，W142 fixture 钉死——
// 改本函数必须同步 index.html 的 freqNorm 并跑 parse-bank-test）
const { PIPELINE_COURSES } = require('./paths');   // 已接入管线的科目代码（注册表顺序）

function freqNorm(s) {
  let t = String(s);
  t = t.replace(/&[a-zA-Z]+;/g, "");
  t = Array.from(t).map(ch => {
    const c = ch.codePointAt(0);
    if (c === 0x3000) return " ";
    if (c >= 0xff01 && c <= 0xff5e) return String.fromCodePoint(c - 0xfee0);
    return ch;
  }).join("");
  t = t.toLowerCase();
  t = t.replace(/[^\u4e00-\u9fff a-z0-9]/g, "");
  t = t.replace(/\s+/g, "");
  return t;
}
// 字符 bigram Dice（灰带审计用）——集合 bigram 语义；与回填侧 diceSim（多重集 bigram +
// 先剥选项字母前缀）是**两套刻意不同**的实现，改任一处先读 lib/bank-dedupe.js 的口径注释
function freqDice(a, b) {
  const g = s => { const set = new Set(); for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2)); return set; };
  const A = g(a), B = g(b);
  let inter = 0;
  A.forEach(x => { if (B.has(x)) inter++; });
  return A.size + B.size ? (2 * inter) / (A.size + B.size) : 1;
}

// v3.82.0：真年份节点口径**按考试体系分流**——
//   自考 '2026-10'（年-月）· 考研 '2025-考研'（年-考研，一年一考期）
//   15040 的伪节点（basic/intermediate/advanced）与预测卷节点（2026-10-yuce）依旧排除。
const FREQ_YEAR_RE = /^(\d{4})-(\d{1,2}|考研)$/;

// QFREQ 构建（yearExt 的真年份节点 = id 匹配 /^\d{4}-\d{1,2}$/；15040 伪节点自然排除）。
// 纯函数：输入 ext（主库，用于题干→节点继承）与 yearExt，返回 { qfreq, freqStemsUniverse }；
// freqStemsUniverse 供 freq-merge.json 人工通道校验键（笔误报错退出）。
function buildQfreq(ext, yearExt) {
  const freqStemsUniverse = {};   // cid -> Map(normStem -> Set(yearKey))（灰带审计与 merge 校验共用）
  const qfreq = {};
  for (const cid of PIPELINE_COURSES) {
    const yearKeys = Object.keys(yearExt[cid] || {}).filter(id => FREQ_YEAR_RE.test(id));
    if (!yearKeys.length) { qfreq[cid] = null; continue; }
    const stemYears = new Map();      // normStem -> Set(yearKey)
    const nodeYears = new Map();      // nodeId -> Set(yearKey)
    for (const yk of yearKeys) {
      for (const q of yearExt[cid][yk] || []) {
        const ns = freqNorm(q.stem);
        if (!ns) continue;
        if (!stemYears.has(ns)) stemYears.set(ns, new Set());
        stemYears.get(ns).add(yk);
      }
    }
    freqStemsUniverse[cid] = stemYears;
    // 节点归属：norm 题干在主库（ext.single）精确查找，继承其 nodeId（guessNodeId 词表，本方案不改）
    const stemNode = new Map();
    for (const nodeId of Object.keys(ext.single[cid].knowledge || {})) {
      for (const q of ext.single[cid].knowledge[nodeId]) {
        const ns = freqNorm(q.stem);
        if (ns && !stemNode.has(ns)) stemNode.set(ns, nodeId);
      }
    }
    let nodeMiss = 0;
    for (const yk of yearKeys) {
      const seen = new Set();   // 同年同节点只计 1
      for (const q of yearExt[cid][yk] || []) {
        const ns = freqNorm(q.stem);
        const node = stemNode.get(ns);
        if (!node) { nodeMiss++; continue; }
        if (seen.has(node)) continue;
        seen.add(node);
        if (!nodeYears.has(node)) nodeYears.set(node, new Set());
        nodeYears.get(node).add(yk);
      }
    }
    const nodesObj = {};
    for (const [node, ys] of nodeYears) nodesObj[node] = ys.size;
    const stemsObj = {};
    for (const [ns, ys] of stemYears) if (ys.size >= 2) stemsObj[ns] = ys.size;
    qfreq[cid] = { years: yearKeys.length, nodes: nodesObj, stems: stemsObj };
    qfreq[cid]._nodeMiss = nodeMiss;
    qfreq[cid]._grayPairs = [];
    // 灰带审计（跨年份题对；同年重复已由节点内去重排除）
    const arr = [...stemYears.entries()];
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const d = freqDice(arr[i][0], arr[j][0]);
        if (d >= 0.75 && d < 1.0) qfreq[cid]._grayPairs.push({ d: +d.toFixed(3), a: arr[i][0], b: arr[j][0] });
      }
    }
  }
  return { qfreq, freqStemsUniverse };
}

module.exports = { freqNorm, freqDice, buildQfreq };
