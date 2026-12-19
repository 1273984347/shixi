'use strict';

/**
 * 资料仓**单选题**解析器（课程：808 艺术史综合）
 *
 * 纯函数层：parseLectureSingles(text, sourceName) —— 不碰 fs。
 * 读盘层：  scanLectureSingles(rootDir) —— 递归扫描目录并汇总。
 *
 * 为什么需要专抽器（v3.96.0）：
 *   808 的三套模拟卷把**选择题答案放在独立答案区**，不在题面行内：
 *     ## 一、单项选择题（本大题共 20 小题，每小题 1 分，共 20 分）   ← 题面区
 *     1. 中国新石器时代彩陶中，人面鱼纹彩陶盆属于以下哪种文化类型？（ ）
 *     A. 马家窑文化 B. 仰韶文化半坡类型 C. 仰韶文化庙底沟类型 D. 大汶口文化
 *     ...
 *     ## 一、单项选择题（每小题 1 分，共 20 分）                    ← 答案区
 *     1. B 2. B 3. A 4. C 5. B 6. A 7. B 8. A 9. A 10. C
 *     11. B 12. B 13. A 14. C 15. D 16. A 17. D 18. A 19. D 20. C
 *   ⇒ 通用解析器（lib/bank-parsers.js）实测能吃出题干与选项，但**答案全为 null**
 *     （它认的是「答案：X」「【答案】X」等行内/紧邻标记），且 takeOptions 硬编码
 *     `opts.length === 4` ⇒ **5 选项题被丢弃**（模拟卷三第 10 题「清代四王不包括
 *     以下哪位画家？」是 5 选项、答案 E「以上都是四王」，4 选项时用户根本选不到 E）。
 *
 * 与通用解析器同形的产出（下游去重/回填/频次层按形状取用）：
 *   { stem, opts, ans, diff, hint, src, idx, kind }
 */

const OPT_LETTERS = 'ABCDEFGH';   // v3.95.0：字母表已放开到 A–H（导入卷 5~8 选项）
const MAX_OPTS = 8;

// 题面区标题：带「本大题共 N 小题」；答案区标题：带「每小题 N 分」
// ⚠️ 两者文本前綴相同（都是「一、单项选择题」）⇒ **靠出现次序**区分，不能靠文本匹配。
const Q_SECTION_RE = /^##\s*一、单项选择题/;

// 题面行：'1. 题干（ ）'（全角括号 + 空格；题干与括号之间**无空格**）
const QUESTION_RE = /^(\d{1,2})\.\s*(.+?)[（(]\s*[）)]\s*$/;
// 选项候选切点（同行多个）：'A. 甲 B. 乙 C. 丙 D. 丁'
// ⚠️ v3.96.0（盲审 F4）：选项正文的字符类**不能排除大写 A–H**——
//   旧式 `([^A-H]+?)` 会让含任一大写字母的选项（如 'C. 巴洛克 Baroque'）匹配失败
//   ⇒ 累积到 opts.length < 4 ⇒ **整题被静默丢弃**（连报告都没有）。
// ⚠️ v3.96.0 三轮盲审：纯正则前瞻仍会误切 —— 选项**正文里含 'X. ' 形态**时
//   （如 'A. 某书 B. 另一说'）会被切成两项（实测得到 5 个选项、出现两个 'B.'）。
//   ⇒ 改用**字母连续性消费式扫描**：下一个选项字母必须**正好是上一个 + 1**（A→B→C…），
//     不连续就当作上一个选项正文的一部分（不切）。与解析器的「字母连续守卫」同口径。
const OPT_SPLIT_RE = /\s+([A-H])[.、．]\s*/g;

/**
 * 把一行选项文本切成 ['A. 甲', 'B. 乙', ...]。
 * 判据：**选项字母必须连续递增**（A→B→C…）；不连续者视为上一个选项正文里的内容。
 */
function splitOptionsInline(line) {
  const marks = [];
  let m;
  OPT_SPLIT_RE.lastIndex = 0;
  while ((m = OPT_SPLIT_RE.exec(line)) !== null) {
    marks.push({ letter: m[1], at: m.index, head: m[0].length });
  }
  if (!marks.length) return [];
  // 选出连续递增的切点（A → B → C …）
  const cuts = [];
  let expect = marks[0].letter;
  for (const mk of marks) {
    if (mk.letter !== expect) continue;            // 不连续 ⇒ 正文里的 'X. ' 形态 ⇒ 忽略
    cuts.push(mk);
    expect = String.fromCharCode(expect.charCodeAt(0) + 1);
    if (expect > 'H') break;                      // 超出 A~H ⇒ 不再切
  }
  if (!cuts.length) return [];
  const out = [];
  const first = line.slice(0, cuts[0].at).trim();   // 第一个选项（其字母前缀在行首）
  if (first) out.push(first);
  for (let i = 0; i < cuts.length; i++) {
    const start = cuts[i].at + cuts[i].head;
    const end = (i + 1 < cuts.length) ? cuts[i + 1].at : line.length;
    const body = line.slice(start, end).trim();
    if (!body) continue;                           // 空正文 ⇒ 不产出
    out.push(cuts[i].letter + '. ' + body);
  }
  return out;
}

// 答案区：'1. B 2. B 3. A'
const ANS_SEQ_RE = /(\d{1,2})\s*[.、．]\s*([A-H])/g;

/**
 * 解析一个源文件里的单选题。
 * 返回 { single: [...], skippedNoAns: N, skippedBadOpts: N }
 *   skippedNoAns   = 答案区里没有对应答案的题数（**不入池**，保持「无答案题为 0」底线）
 *   skippedBadOpts = 选项数不足 4 的题数（**不入池**，但要报告，不能静默丢）
 */
function parseLectureSingles(text, sourceName) {
  const lines = String(text == null ? '' : text).split(/\r?\n/);
  let skippedBadOpts = 0;   // v3.96.0：选项数不足 4 的题（**要报告**，不能静默丢题）

  // ---- 定位题面区与答案区标题（靠出现次序）----
  let qTitle = -1, ansTitle = -1;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!Q_SECTION_RE.test(l)) continue;
    if (qTitle < 0) qTitle = i;
    else if (ansTitle < 0) ansTitle = i;
  }
  if (qTitle < 0) return { single: [], skippedNoAns: 0, skippedBadOpts: 0 };

  // ---- 答案区：按题号收集 ----
  const ansMap = {};
  if (ansTitle > qTitle) {
    for (let j = ansTitle + 1; j < lines.length; j++) {
      const l = lines[j].trim();
      if (!l) continue;
      if (/^#{1,6}\s/.test(l)) break;          // 下一个章节 ⇒ 答案区结束
      const ms = l.match(ANS_SEQ_RE);
      if (!ms || !ms.length) break;              // 不是答案序列 ⇒ 结束
      let m;
      const re = new RegExp(ANS_SEQ_RE.source, 'g');
      while ((m = re.exec(l)) !== null) ansMap[parseInt(m[1], 10)] = m[2];
    }
  }

  // ---- 题面区：逐题抽题干 + 选项 ----
  const out = [];
  let skippedNoAns = 0;
  for (let j = qTitle + 1; j < lines.length; j++) {
    const l = lines[j].trim();
    if (/^#{1,6}\s/.test(l)) break;            // 下一个章节 ⇒ 题面区结束
    const m = l.match(QUESTION_RE);
    if (!m) continue;
    const qIdx = parseInt(m[1], 10);
    const stem = String(m[2] || '').trim();
    if (stem.length < 5) continue;

    // 选项在**下一行**（同行 4~8 个）
    const optLine = (lines[j + 1] || '').trim();
    const opts = optLine ? splitOptionsInline(optLine) : [];
    if (opts.length > MAX_OPTS) opts.length = MAX_OPTS;
    if (opts.length < 4) { skippedBadOpts++; continue; }   // 少于 4 个选项 ⇒ 不是可判分的单选题（**要报告**，不能静默丢）

    const ans = ansMap[qIdx] || '';
    if (!ans) { skippedNoAns++; continue; }      // 答案区缺该题 ⇒ **不入池**（保底线）

    out.push({
      stem: stem,
      opts: opts,
      ans: ans,
      diff: '',
      hint: '',
      src: sourceName,
      idx: qIdx
    });
    j++;   // 跳过选项行
  }
  return { single: out, skippedNoAns: skippedNoAns, skippedBadOpts: skippedBadOpts };
}

/**
 * 递归扫描目录里所有 .md，汇总单选题。
 * ⚠️ 返回形状**必须与 lib/bank-scan.js 的 scanDirFiles 一致**（每个文件一条）：
 *   { file, items, multiItems } —— 调用方（parse_bank.js）按 r.file 取年份节点、
 *   按 r.items 取题目 ⇒ 形状不一致会直接崩（实测：缺 file ⇒ yearIdOf(undefined) 抛错）。
 * 同时给出扁平汇总：{ single: [...], skippedNoAns, skippedBadOpts, files }
 */
function scanLectureSingles(rootDir, fsMod) {
  const fs = fsMod || require('fs');
  const path = require('path');
  const root = String(rootDir);
  const files = [];
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && /\.md$/i.test(e.name)) files.push(full);
    }
  };
  walk(root);

  const perFile = [];
  const single = [];
  let skippedNoAns = 0;
  let skippedBadOpts = 0;
  for (const full of files) {
    let text = '';
    try { text = fs.readFileSync(full, 'utf8'); } catch (e) { continue; }
    const name = path.basename(full);
    const r = parseLectureSingles(text, name);
    skippedNoAns += r.skippedNoAns;
    skippedBadOpts += (r.skippedBadOpts || 0);
    if (!r.single.length) continue;
    perFile.push({ file: name, items: r.single, multiItems: [] });
    single.push(...r.single);
  }
  return { perFile, single, skippedNoAns, skippedBadOpts, files: files.length };
}

module.exports = {
  parseLectureSingles: parseLectureSingles,
  scanLectureSingles: scanLectureSingles,
  splitOptionsInline: splitOptionsInline,
  OPT_LETTERS: OPT_LETTERS,
  MAX_OPTS: MAX_OPTS
};