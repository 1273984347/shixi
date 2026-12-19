/**
 * 银行管线模块④：源文件扫描与年份归档基础设施（v3.59.0 自 parse_bank.js 五段拆出）
 * 含 BOM 剥离、排序遍历（跨平台字节一致的前提，v3.47.0）、答案版题池、年份节点映射。
 */
const fs = require('fs');
const path = require('path');
const { parseQuestions, parseQuestionsSplit, parseEssays, parseAnswerKey } = require('./bank-parsers');
const { courseDir, COURSE_REGISTRY } = require('./paths');   // 资料目录路径 + 科目注册表的唯一真相源（v3.78.0 / v3.82.0）

// ---------- 全量扫描 ----------
// ⚠️ v3.82.0：**按注册表动态生成**，不再硬编码三门（接考研科目时只改 lib/paths.js）。
const ANSWER_KEYS = {};
for (const cid of Object.keys(COURSE_REGISTRY)) ANSWER_KEYS[cid] = [];   // 答案版题池（只有正确选项文本，无字母无干扰项）

// 读源文件并剥 UTF-8 BOM（Windows 编辑器常带，不剥会撞坏行首正则）
function readSourceText(full) {
  const text = fs.readFileSync(full, 'utf8');
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

// 递归收集课程目录下所有 .md / .txt（目录已分类为 真题/ 与 补充/ 子目录）
// v3.47.0：**排序后再遍历**——fs.readdirSync 的返回顺序是**平台相关**的
// （Windows 按名字序，Linux ext4 按目录项 hash 序），不排序会让同一份源码在不同平台
// 产出**字节不同**的 bank-ext.js / parsed_bank.json ⇒ CI 的
// `git diff --exit-code` 生成物门禁（TD-01）会因「平台噪声」恒红，而不是真抓漂移。
// 比较器用 UTF-16 码元序（a.name < b.name），**不依赖 locale**，跨平台一致。
function walkSourceFiles(dir, out) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(md|txt)$/i.test(e.name)) out.push(full);
  }
}

function scanDirFiles(dir, type, cid, reports) {
  const out = [];
  const files = [];
  walkSourceFiles(dir, files);
  for (const full of files) {
    const f = path.basename(full);
    const text = readSourceText(full);
    if (type === 'single') {
      // v3.83.0：一次扫描分出**单选 / 多选**两个池（多选走独立题池，判分与分值口径分开）
      const split = parseQuestionsSplit(text, f);
      const items = split.single;
      const multiItems = split.multi;
      // v3.82.0/83.0：报告**五选项溢出**（不可入库）与**多选分流**的数字——
      //   不报告就会变成"静默少题"（用户刷真题发现某年只有 16 道单选却不知道为什么）。
      if (split.skippedOverflow) {
        reports.push('SKIP ' + f + ': 五选项 ' + split.skippedOverflow + '（非四选一，未入库）');
      }
      if (multiItems.length) {
        reports.push('MULTI ' + f + ': 多选 ' + multiItems.length + ' 道（进独立多选池）');
      }
      out.push({ file: f, items: items, multiItems: multiItems });
      // 常规解析几乎抓不到题时，尝试答案版格式
      if (items.length < 5) {
        const keys = parseAnswerKey(text, f);
        if (keys.length) {
          if (cid) ANSWER_KEYS[cid] = ANSWER_KEYS[cid].concat(keys);
          reports.push('KEY ' + f + ': ' + keys.length + ' (答案版, 无干扰项)');
        }
      }
    } else {
      out.push({ file: f, items: parseEssays(text, f, cid) });
    }
  }
  return out;
}

// 文件名 -> 年份树节点 id（"2024年10月真题及答案.txt" -> "2024-10"；预览版同一年归并）
// v3.38.0: 文件名含"预测"的组卷 → 独立节点 "<base>-yuce"（年份树置顶 🎯 展示，不与正式考期混）
function yearIdFromFile(f) {
  const m = f.match(/(\d{4})年(\d{1,2})月/);
  if (m) {
    const base = m[1] + "-" + parseInt(m[2], 10);
    return /预测/.test(f) ? base + "-yuce" : base;
  }
  return null;
}

// v3.23.0 年份卷主观题归档：年份节点行"✍️ 本卷主观题"入口的数据源。存该卷文件自己的主观题
// 副本（卷内按题干去重，预览版+及答案同 yid 合并），不做全局跨卷去重——SRS/自评全按 stem 键，
// 同题干两份副本行为一致，保留各卷原貌。
// ⚠️ v3.82.0：按注册表动态生成（接考研科目时只改 lib/paths.js）。
const yearEssays = {};
for (const cid of Object.keys(COURSE_REGISTRY)) yearEssays[cid] = {};
function pushYearEssays(cid, yid, items) {
  if (!yid || !items.length) return;
  const bucket = yearEssays[cid][yid] || (yearEssays[cid][yid] = []);
  const seen = new Set(bucket.map(e => e.stem));
  for (const e of items) if (!seen.has(e.stem)) { seen.add(e.stem); bucket.push(e); }
}

// 15043/15044 按文件名年月归年份节点；15040 原无分年真题文件、按 S40_MAP 关键词归组：
// 真题汇编→basic / 章节练习→intermediate / 预测试卷→advanced / 预测卷→2026-10-yuce（v3.38.0 置顶节点）。
// 2026-11 起有 2026年10月真题及答案.md ⇒ 15040 先按文件名年月归年份节点，无年月再回落 S40_MAP。
const S40_MAP = [
  [/预测卷/, "2026-10-yuce"],
  [/真题汇编/, "basic"],
  [/章节练习/, "intermediate"],
  [/预测试卷/, "advanced"]
];
const yearIdByS40Map = f => {
  for (const [re, id] of S40_MAP) { if (re.test(f)) return id; }
  return null;
};
// ⚠️ 课程源目录路径来自 lib/paths.js（唯一真相源）——v3.78.0 目录重构后资料在 资料/ 已接入题库/ 下。
// ⚠️ 课程源目录路径来自 lib/paths.js（唯一真相源）——v3.78.0 目录重构后资料在 资料/已接入题库/ 下。
// ⚠️ v3.82.0：COURSE_SOURCES 改为**注册表驱动**（接新科目只改 lib/paths.js 一处）。
//   singleTag/essayTag = 日志前缀（'S43'/'E43' 等），由科目代码派生，避免再写死。
const COURSE_SOURCES = Object.keys(COURSE_REGISTRY)
  .filter(cid => COURSE_REGISTRY[cid].inPipeline)
  .map(cid => ({
    cid,
    dir: courseDir(cid),
    singleTag: 'S' + cid,
    essayTag: 'E' + cid,
    // v3.82.0：科目专用解析器（注册表里的 parser 字段）；缺省 = 常规解析器
    parser: COURSE_REGISTRY[cid].parser || null,
    // v3.85.0：essayOnly —— 该科目**只抽主观题**（它的选择题没有答案标记 ⇒ 抽进来
    //   就是一批「无答案题」，会打破「无答案题为 0」的质检底线）
    // ⚠️ v3.96.0：essayOnly 的语义收窄为「**主观题**只抽主观题」——它不再拦单选；
    //   单选是否走专抽器由下面的 singleParser 决定（808 两边都要：单选走专抽器 + 主观题走专抽器）。
    essayOnly: COURSE_REGISTRY[cid].essayOnly === true,
    // v3.96.0：单选专抽器（'lecture' = 808 的独立答案区形态）
    singleParser: COURSE_REGISTRY[cid].singleParser || null,
    // 年份节点规则：**按考试体系分流**
    //   自考：文件名含「YYYY年M月」  ⇒ 节点 'YYYY-M'   （如 2026-10）
    //   考研：文件名含「YYYY年考研」⇒ 节点 'YYYY-考研'（如 2025-考研）
    // ⚠️ 15040 例外：原无分年真题文件，按 S40_MAP 关键词归组（真题汇编→basic 等），
    //   2026-11 起有了 2026年10月真题 ⇒ 先按年月，无年月再回落 S40_MAP。
    yearIdOf: COURSE_REGISTRY[cid].kind === 'postgrad'
      ? yearIdFromPostgradFile
      : (cid === '15040' ? (f => yearIdFromFile(f) || yearIdByS40Map(f)) : yearIdFromFile)
  }));

// 考研真题文件名 -> 年份节点（"2025年考研政治真题及答案.md" -> "2025-考研"）
// ⚠️ 考研**按年份**归档（一年一考期），与自考的「年-月」不同 ⇒ 独立规则。
function yearIdFromPostgradFile(f) {
  const m = f.match(/(\d{4})年考研/);
  return m ? m[1] + '-考研' : null;
}

module.exports = { ANSWER_KEYS, yearEssays, pushYearEssays, yearIdFromFile, yearIdByS40Map, COURSE_SOURCES, readSourceText, scanDirFiles, walkSourceFiles };
