/**
 * 时习 · 科目注册表一致性测试（v3.82.0 新增）
 *
 * 为什么需要它（v3.82.0 接考研 + 双体系）：
 *   「科目」与「考试体系」的定义**在两侧各存一份**：
 *     · Node 侧   lib/paths.js：COURSE_REGISTRY（目录 / 体系 / 是否入管线）+ EXAM_KINDS + EXAM_SEASONS
 *     · 应用侧   src/js/01-constants.js：COURSES / COURSE_ORDER / EXAM_KINDS / EXAM_SEASONS
 *   这是「单文件产物（应用侧不能 require Node 侧）」与「构建期注册表」两条约束下的**最小重复面**，
 *   但重复面天然会漂移 ⇒ 本测试把两侧**逐项钉死**：
 *     ① cid 集合一致（注册表 = COURSE_ORDER = COURSES 键）
 *     ② 每门课的**体系归属**一致（注册表 kind ⇔ 应用侧 EXAM_KINDS[kind].courses）
 *     ③ 已接入管线的科目，其**资料目录真实存在**（路径错 ⇒ 管线静默扫不到 ⇒ 产物变空）
 *     ④ 考期事实表（EXAM_SEASONS）两侧逐字一致，且日期合法
 *     ⑤ node-map.json 的每门课都在应用侧 KNOWLEDGE_TREE 有对应节点集合
 *
 * 纯 Node，无浏览器依赖（毫秒级）⇒ 可以进 npm test 主链。
 *
 * 用法: node tests/course-registry-test.js
 */
const fs = require('fs');
const path = require('path');
const { COURSE_REGISTRY, COURSE_DIRS, EXAM_KINDS, EXAM_SEASONS, courseDir } = require('../lib/paths');

const REPO = path.join(__dirname, '..');
let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

const html = fs.readFileSync(path.join(REPO, 'index.html'), 'utf8');
const nodeMap = JSON.parse(fs.readFileSync(path.join(REPO, 'data', 'node-map.json'), 'utf8'));

// ---------- 从 index.html 抽应用侧常量 ----------
function appCourseOrder() {
  const m = html.match(/const COURSE_ORDER\s*=\s*(\[[^\]]*\])/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}
function appCoursesKeys() {
  const start = html.indexOf('const COURSES = {');
  if (start < 0) return null;
  const block = html.slice(start, html.indexOf('\n};', start));
  const keys = [];
  const re = /^\s*"(\d{3,5})":\s*\{/gm;
  let m;
  while ((m = re.exec(block)) !== null) keys.push(m[1]);
  return keys;
}
function appExamKinds() {
  const start = html.indexOf('const EXAM_KINDS = {');
  if (start < 0) return null;
  const block = html.slice(start, html.indexOf('\n};', start));
  const out = {};
  const re = /(\w+):\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(block)) !== null) {
    const coursesM = m[2].match(/courses:\s*(\[[^\]]*\])/);
    let courses = [];
    if (coursesM) { try { courses = JSON.parse(coursesM[1]); } catch (e) { courses = []; } }
    out[m[1]] = { courses: courses };
  }
  return out;
}
function appExamSeasons() {
  const start = html.indexOf('const EXAM_SEASONS = {');
  if (start < 0) return null;
  const block = html.slice(start, html.indexOf('\n};', start));
  const out = {};
  // ⚠️ 不能用「非贪婪到第一个 ]」——每个 season 里都有 examDay: [y,m,d] ⇒ 会提前截断。
  //   改为：按**行首缩进 2 空格**定位顶层 kind，再做括号配对扫描取出整段。
  const kindRe = /^  (\w+):\s*\[/gm;
  let m;
  while ((m = kindRe.exec(block)) !== null) {
    let depth = 1, i = m.index + m[0].length;
    for (; i < block.length && depth > 0; i++) {
      const ch = block[i];
      if (ch === '[') depth++;
      else if (ch === ']') depth--;
    }
    const seg = block.slice(m.index + m[0].length, i - 1);
    const arr = [];
    const re2 = /examDay:\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/g;
    let m2;
    while ((m2 = re2.exec(seg)) !== null) arr.push([+m2[1], +m2[2], +m2[3]]);
    out[m[1]] = arr;
  }
  return out;
}
function appKnowledgeTreeCids() {
  const start = html.indexOf('const KNOWLEDGE_TREE = {');
  if (start < 0) return null;
  const block = html.slice(start, html.indexOf('\n};', start));
  const out = {};
  const re = /^\s*"(\d{3,5})":\s*\[/gm;
  let m;
  while ((m = re.exec(block)) !== null) out[m[1]] = true;
  return Object.keys(out);
}

// ---------- ① cid 集合一致 ----------
const regCids = Object.keys(COURSE_REGISTRY);
const order = appCourseOrder();
const coursesKeys = appCoursesKeys();
check('应用侧可抽出 COURSE_ORDER', !!order, order ? order.join(',') : '抽不到');
check('应用侧可抽出 COURSES 键', !!coursesKeys, coursesKeys ? coursesKeys.join(',') : '抽不到');
check('科目 cid 集合一致：注册表 = COURSE_ORDER',
  order && JSON.stringify(regCids.slice().sort()) === JSON.stringify(order.slice().sort()),
  'reg=' + regCids.join(',') + ' | order=' + (order || []).join(','));
check('科目 cid 集合一致：注册表 = COURSES 键',
  coursesKeys && JSON.stringify(regCids.slice().sort()) === JSON.stringify(coursesKeys.slice().sort()),
  'reg=' + regCids.join(',') + ' | courses=' + (coursesKeys || []).join(','));

// ---------- ② 体系归属一致 ----------
const appKinds = appExamKinds();
check('应用侧可抽出 EXAM_KINDS', !!appKinds && Object.keys(appKinds).length > 0,
  appKinds ? Object.keys(appKinds).join(',') : '抽不到');
if (appKinds) {
  const bad = [];
  for (const cid of regCids) {
    const kind = COURSE_REGISTRY[cid].kind;
    const list = (appKinds[kind] && appKinds[kind].courses) || [];
    if (list.indexOf(cid) < 0) bad.push(cid + '@' + kind);
  }
  check('每门课的体系归属一致（注册表 kind ⇔ 应用侧 EXAM_KINDS.courses）',
    bad.length === 0, '不一致=' + bad.join(','));
  // 应用侧的体系科目并集必须覆盖全部注册科目（不许有"在某体系里但不在其 courses 列表"）
  const union = Object.keys(appKinds).reduce((a, k) => a.concat(appKinds[k].courses || []), []);
  const miss = regCids.filter(c => union.indexOf(c) < 0);
  check('应用侧体系科目并集覆盖全部注册科目', miss.length === 0, '漏=' + miss.join(','));
  // Node 侧 EXAM_KINDS 与应用侧的体系 key 集合一致
  const kindKeys = Object.keys(EXAM_KINDS).sort().join(',');
  const appKeys = Object.keys(appKinds).sort().join(',');
  check('体系 key 集合一致（Node EXAM_KINDS = 应用侧 EXAM_KINDS）', kindKeys === appKeys,
    'node=' + kindKeys + ' | app=' + appKeys);
}

// ---------- ③ 已接入科目的资料目录真实存在 ----------
const missDirs = [];
for (const cid of Object.keys(COURSE_DIRS)) {
  const d = path.join(REPO, courseDir(cid));
  if (!fs.existsSync(d)) missDirs.push(cid + '(' + courseDir(cid) + ')');
}
check('已接入管线的科目：资料目录真实存在（路径错 ⇒ 管线静默扫不到）',
  missDirs.length === 0, '缺失=' + missDirs.join(','));

// ---------- ④ 考期事实表两侧一致 + 日期合法 ----------
const appSeasons = appExamSeasons();
check('应用侧可抽出 EXAM_SEASONS', !!appSeasons && Object.keys(appSeasons).length > 0,
  appSeasons ? Object.keys(appSeasons).join(',') : '抽不到');
if (appSeasons) {
  const bad = [];
  for (const kind of Object.keys(EXAM_SEASONS)) {
    const node = (EXAM_SEASONS[kind] || []).map(s => s.examDay.join(','));
    const app = (appSeasons[kind] || []).map(d => d.join(','));
    if (JSON.stringify(node) !== JSON.stringify(app)) bad.push(kind + ': node=[' + node + '] app=[' + app + ']');
  }
  check('考期事实表两侧逐字一致（Node EXAM_SEASONS = 应用侧 EXAM_SEASONS）',
    bad.length === 0, '不一致=' + bad.join(' | '));
}
const badDate = [];
for (const kind of Object.keys(EXAM_SEASONS)) {
  for (const s of EXAM_SEASONS[kind]) {
    const d = new Date(s.examDay[0], s.examDay[1] - 1, s.examDay[2]);
    if (d.getFullYear() !== s.examDay[0] || d.getMonth() !== s.examDay[1] - 1 || d.getDate() !== s.examDay[2]) {
      badDate.push(kind + '/' + s.id);
    }
  }
}
check('考期日期合法（不存在的日期会被 Date 静默进位）', badDate.length === 0, '非法=' + badDate.join(','));

// ---------- ⑤ node-map 的每门课都在应用侧知识树里 ----------
const ktCids = appKnowledgeTreeCids();
check('应用侧可抽出 KNOWLEDGE_TREE 的科目', !!ktCids && ktCids.length > 0, (ktCids || []).join(','));
if (ktCids) {
  const missTree = Object.keys(nodeMap.courses).filter(c => ktCids.indexOf(c) < 0);
  check('node-map 的每门课在应用侧 KNOWLEDGE_TREE 有对应科目',
    missTree.length === 0, '缺=' + missTree.join(','));
}

// ---------- ⑥ 节点 id 双向一致（独立于 parse-bank-test 的另一份断言，覆盖 201） ----------
function htmlTreeIds(cid) {
  const start = html.indexOf('const KNOWLEDGE_TREE = {');
  const block = html.slice(start, html.indexOf('\n};', start));
  const key = '"' + cid + '": [';
  const i = block.indexOf(key);
  if (i < 0) return null;
  const seg = block.slice(i + key.length, block.indexOf('\n  ],', i + key.length));
  const ids = [];
  const re = /\{\s*id:\s*"([^"]+)"/g;
  let m;
  while ((m = re.exec(seg)) !== null) ids.push(m[1]);
  return ids;
}
const idBad = [];
for (const cid of Object.keys(nodeMap.courses)) {
  const src = nodeMap.courses[cid].map(n => n.id);
  const got = htmlTreeIds(cid);
  if (!got || JSON.stringify(src) !== JSON.stringify(got)) idBad.push(cid);
}
check('节点 id 双向一致（node-map ⇔ 应用侧 KNOWLEDGE_TREE，含考研）',
  idBad.length === 0, '不一致=' + idBad.join(','));

// ---------- 打印 ----------
for (const r of results) {
  console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
}
console.log('\n科目注册表测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
if (failed) process.exit(1);
