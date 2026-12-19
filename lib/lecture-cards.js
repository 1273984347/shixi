/**
 * lib/lecture-cards.js —— 讲义 → 记忆卡抽取（v3.84.0）
 *
 * 为什么做这个（v3.84.0 线 2）：
 *   资料仓 5 门课的 135 个 md **几乎没有答案标记**（实测：仅 4 个文件带「答案：A」形态）
 *   ⇒ 把它们当题库接入需要**人工补上千道题的答案**（不现实、且答案质量无保障）。
 *   但它们的**讲义本体**质量很高且结构规整：
 *     「## 小节（1.1 艺术的发生与演变）」→「### N. 标题」→ 正文是要点列表
 *   ⇒ 抽成**问答记忆卡**（Q = 小节标题链，A = 该节要点摘要），
 *     走既有**背卡 SRS**（翻面/拼字两种模式 + 遗忘曲线排期）⇒ 用户能像刷题一样背这 5 门课。
 *
 * 与题库的关系（重要）：
 *   · 讲义卡**不是题目** ⇒ 不进 BANK、不判对错、不进错题本。
 *   · 它是**第三类内容**：题库（可判分）/ 讲义卡（可记忆）/ 模板书（可阅读）。
 *   · 科目侧对应「资料型科目」：有科目、有内容、无题。
 *
 * 纯函数层：不碰全局状态、幂等（同一 md 两次抽取结果一致）。
 */
const fs = require('fs');
const path = require('path');

// 资料型科目（**无题**，只有讲义卡）——与 lib/paths.js 的 COURSE_REGISTRY 同源精神，
// 但这些课尚未接入题库管线 ⇒ 这里单列，避免把「有题科目」的契约（inPipeline/题量）套上来。
// ⚠️ 「0英语」是成人学位英语（体系不同、课程代码不属自考）⇒ 本轮不接入。
const LECTURE_COURSES = [
  { cid: '00504', dir: '00504_艺术概论', name: '艺术概论', emoji: '🎨' },
  { cid: '05424', dir: '05424_现代设计史', name: '现代设计史', emoji: '🖌️' },
  { cid: '642', dir: '642_艺术学原理', name: '艺术学原理', emoji: '🏛️' },
  { cid: '808', dir: '808_艺术史综合', name: '艺术史综合', emoji: '🏺' }
];

// 跳过这些二级小节：它们是**目录/索引/考试说明**，抽成卡片只会是噪声。
// ⚠️ 但**不能**一刀切跳过「名词解释 / 简答题 / 论述题」——那些节里正是**题目集合**
//   （如 808 的「二、名词解释（每小题 5 分，共 30 分）」下每个 ### 就是一个可背的名词解释），
//   跳过它们等于丢掉这批课最有价值的记忆点。
const SKIP_H2 = /(章节框架|文件索引|总览|使用说明|使用路线图|考试基本信息|考试题型|题型分布|分值|大纲说明|来源|附录|选择题部分|复习建议|命题特点|命题频率)/;
// 精确判据：**卷面说明形态**的二级小节（原文含「本大题共N小题」「在每小题列出的备选项」）
//   抽成卡片是噪声 ⇒ 跳过。
//   不能靠「含『单项选择题/名词解释』就跳」——808 的「二、名词解释（每小题5分，共30分）」
//   下面每个 ### 就是一个可背的名词解释 ⇒ 那是**题目集合**，必须留。
const SKIP_H2_EXAM = /(本大题共|在每小题列出的备选项)/;

function stripFrontmatter(md) {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { fm: null, body: md };
  const fm = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_]+):\s*["']?(.*?)["']?$/);
    if (kv) fm[kv[1]] = kv[2];
  }
  return { fm, body: md.slice(m[0].length) };
}

// 把一段正文压成"答案要点"：优先取要点列表的前若干条，否则取首段
function summarize(sectionBody, maxItems, maxChars) {
  const lines = sectionBody.split(/\r?\n/);
  const items = [];
  let para = [];
  const flushPara = () => { if (para.length) { items.push(para.join(' ')); para = []; } };
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) { flushPara(); continue; }
    if (/^#{1,6}\s/.test(l)) { flushPara(); continue; }
    if (/^>/.test(l) || /^\|/.test(l) || /^---+$/.test(l)) { flushPara(); continue; }
    const li = l.match(/^[-*+]\s+(.*)$/);
    if (li) { flushPara(); items.push(li[1]); continue; }
    para.push(l.replace(/\*\*/g, ''));
  }
  flushPara();
  // 过滤掉"考试说明型"要点（形如「本大题共13小题，每小题2分，共26分」）⇒ 它们是卷面说明不是知识点
  const picked = items
    .filter(x => x && x.length > 1)
    .filter(x => !/(本大题共|每小题\d+分|共\d+分|满分|考试时间|题型|分值)/.test(x))
    .slice(0, maxItems || 2);
  let out = picked.join('；');
  const cap = maxChars || 160;
  if (out.length > cap) out = out.slice(0, cap) + '…';
  return out.trim();
}

/**
 * 从一个 md 抽取记忆卡。
 * @param {string} md 源文件内容
 * @param {string} srcFile 源文件名（写入卡片溯源）
 * @returns {Array<{q:string,a:string,src:string,section:string}>}
 */
function extractCards(md, srcFile) {
  const { body } = stripFrontmatter(md);
  const lines = body.split(/\r?\n/);
  const cards = [];
  let h2 = '', h3 = '';
  let buf = [];
  const flush = () => {
    if (!h3) { buf = []; return; }
    const a = summarize(buf.join('\n'), 2, 160);
    if (a) {
      const q = (h2 ? h2 + ' · ' : '') + h3.replace(/^\d+[.、]\s*/, '');
      cards.push({ q, a, src: srcFile, section: h3.replace(/^\d+[.、]\s*/, '') });
    }
    buf = [];
  };
  for (const raw of lines) {
    const l = raw.trim();
    const h2m = l.match(/^##\s+(.*)$/);
    const h3m = l.match(/^###\s+(.*)$/);
    if (h3m) { flush(); h3 = h3m[1].trim(); buf = []; continue; }
    if (h2m) {
      flush();
      h2 = (SKIP_H2.test(h2m[1]) || SKIP_H2_EXAM.test(h2m[1])) ? '' : h2m[1].trim();
      h3 = '';
      buf = [];
      continue;
    }
    if (/^#\s+/.test(l)) { continue; }
    buf.push(raw);
  }
  flush();
  return cards;
}

/**
 * 扫一整门课的目录，产出该课的全部记忆卡。
 * @param {string} root 资料仓根目录
 * @param {{cid:string,dir:string,name:string,emoji:string}} course
 */
function extractCourse(root, course) {
  const dir = path.join(root, course.dir);
  const cards = [];
  const files = [];
  (function walk(x) {
    let entries;
    try { entries = fs.readdirSync(x, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const p = path.join(x, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.md$/i.test(e.name) && !/^0[0-9]_|^README|索引/.test(e.name)) files.push(p);
    }
  })(dir);
  for (const f of files) {
    const md = fs.readFileSync(f, 'utf8');
    const rel = path.relative(dir, f).replace(/\\/g, '/');
    for (const c of extractCards(md, rel)) cards.push({ ...c, id: course.cid + ':' + cards.length });
  }
  return { cid: course.cid, name: course.name, emoji: course.emoji, cards };
}

module.exports = { LECTURE_COURSES, extractCards, extractCourse, summarize, stripFrontmatter };
