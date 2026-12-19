/**
 * 银行管线模块①：节点 id 单点派生与归属（v3.59.0 自 parse_bank.js 五段拆出）
 *
 * data/node-map.json 是节点 id 的**单点定义源**（v3.48.0 TD-02）：改节点 id 只改它，
 * 本模块派生出解析器两侧词表，index.html 的 KNOWLEDGE_TREE 由 parse-bank-test D 节
 * 断言与它钉死一致。
 *
 * ⚠️ 两套归属词表刻意**分列**（singleKeywords / essayKeywords），**不得合并**——
 * 主观题题干短、可用词少，词表更保守；合并会同时改变两侧节点归属、牵动知识树可达性
 * （parse_bank.js 原文件头有明文裁决，AGENTS 机制备忘同步）。
 */
const path = require('path');

// lib/ 的上级即项目根（parse-bank-test 把 parse_bank.js + lib/ + data/ 一起拷进临时目录，
// 相对关系不变 ⇒ 临时目录里同样成立）
const ROOT = path.join(__dirname, '..');

const NODE_MAP_SRC = require(path.join(ROOT, 'data', 'node-map.json')).courses;
function _deriveKeywordMap(src, key) {
  const out = {};
  for (const cid of Object.keys(src)) {
    const rows = [];
    for (const n of src[cid]) {
      const kws = n[key];
      if (kws === undefined) continue;   // 该节点在这套里没有词表（如 review 只有单选侧）⇒ 不进这张表
      rows.push([n.id, kws]);
    }
    out[cid] = rows;
  }
  return out;
}
const NODE_MAP = _deriveKeywordMap(NODE_MAP_SRC, 'singleKeywords');
const ESSAY_NODE_TABLE = _deriveKeywordMap(NODE_MAP_SRC, 'essayKeywords');

// ---------- 节点归属（主观题与单选各持一套词表，见上方说明） ----------
// 主观题词表刻意比单选 NODE_MAP 更保守（题干短、可用词少，只留高置信关键词）。
// 词表顺序即优先级（首个命中即返回）；无命中回 "review" 兜底节点，保证每题知识树可达
function firstKeywordNode(table, stem) {
  for (const [id, kws] of table) {
    if (kws.some(k => stem.includes(k))) return id;
  }
  return "review";
}
// 单选知识树节点归属（错挂会让题不可达，改词表要慎重——见 AGENTS 机制备忘）
function classifySingleNode(course, stem) {
  return firstKeywordNode(NODE_MAP[course] || [], stem);
}
// 主观题节点归属（同上）
function classifyEssayNode(stem, cid) {
  return firstKeywordNode(ESSAY_NODE_TABLE[cid] || [], stem);
}

module.exports = { NODE_MAP_SRC, NODE_MAP, ESSAY_NODE_TABLE, _deriveKeywordMap, firstKeywordNode, classifySingleNode, classifyEssayNode, ROOT };
