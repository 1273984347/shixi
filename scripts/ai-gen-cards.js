/**
 * ai-gen-cards.js —— 批次五：AI 辅助自拟题生成流水线（带决策门，docs/plans/
 * 2026-09-06-同类产品调研迭代实施方案.md §批次五，不占版本）
 *
 * 决策门（方案原文）：① 用户明确说"考后要补新一轮自拟题"（2026-11-05 用户拍板"四五都做"✓）；
 * ② 批次四已落地（scripts/import-exam.js 体检基线 ✓）。缺一即搁置。
 *
 * 定位：脚本**不生成题目内容**（本仓库不引 AI 依赖），它承担流水线的**脚手架与门禁**——
 *   题目由 AI 代理（或人）对着官方信源写进草稿槽位；脚本负责：
 *   ① `new`  建草稿：输出 `补充/自拟草稿-<主题>-<日期>.md`，文件头印自拟声明 +
 *      "以教材为准" + **"未经人工审核，禁止入库"**，每题槽位自带 `出处:` 行；
 *   ② `check` 机检草稿（方案 5.2 验收）：
 *      D1 草稿不含【答案】之外的任何答案标记格式（防绕过解析器约定）；
 *      D2 每题带 `出处:` 行且引文 ≥ 20 字符（供抽查比对）；
 *      D3 末尾打印 AGENTS「自拟新题」全流程清单，防跳步。
 *
 * 用法:
 *   node scripts/ai-gen-cards.js new   <主题> <nodeId> --course 15043 [--count 3] [--source <报告路径>]
 *   node scripts/ai-gen-cards.js check <草稿.md>
 *
 * 退出码：0 通过 · 1 机检不过（D1/D2）/ 参数错误 · 2 草稿已存在
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { courseDir, coursePath } = require('../lib/paths');   // 资料目录路径的唯一真相源（v3.78.0）
const COURSE_NAMES = {
  '15043': '中国近现代史纲要',
  '15044': '马克思主义基本原理',
  '15040': '习近平新时代中国特色社会主义思想概论'
};
// ⚠️ 课程目录路径来自 lib/paths.js（唯一真相源）——消除与另一脚本的重复定义。
//   ⚠️ 必须**声明在 COURSE_NAMES 之后**：COURSE_DIRS 由 COURSE_NAMES 的键派生 ⇒ TDZ。
const COURSE_DIRS = Object.fromEntries(
  Object.keys(COURSE_NAMES).map(cid => [cid, courseDir(cid)])
);
function fail(code, msg) { console.error('✗ ' + msg); process.exit(code); }
// 本地日期（不用 toISOString——UTC 会让凌晨建档的日期差一天，build-single.js 同款教训）
const today = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();

const args = process.argv.slice(2);
const mode = args[0];

// ---------- D3 流程清单（AGENTS「自拟新题」原文要点）----------
const D3_CHECKLIST = [
  '入库前全流程清单（AGENTS「自拟新题」节，逐条打勾，禁止跳步）：',
  '  □ 1. 每题带解析；确认文件头自拟声明与「以教材为准」在位',
  '  □ 2. 写完必查答案字母分布（应用层 shuffleOptions 已中和偏斜，但源文件别写成 30/40 全选 A）',
  '  □ 3. 选项含「以上都对/都不对」必须位置锚定（末位）；纯数字/百分比选项保持升序',
  '  □ 4. 新题抽查：对照官方报告全文，底本与选项两边同样归一化（弯引号 U+201C、&ldquo; 类',
  '       HTML entities 都要显式清），做三级包含匹配',
  '  □ 5. 覆盖新知识点前确认 KNOWLEDGE_TREE 有对应节点（含 review 兜底），否则题不可达',
  '  □ 6. 人工逐题审核签字后才可移出「草稿」文件名；正式入库走 parse_bank 全量重跑 +',
  '       唯一命中校验 + 回归套件 + 发版六件套'
];

// ---------- new：建草稿 ----------
function cmdNew() {
  const topic = args[1] && !args[1].startsWith('--') ? args[1] : null;
  const nodeId = args[2] && !args[2].startsWith('--') ? args[2] : null;
  const optOf = n => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : null; };
  const course = optOf('course');
  const count = parseInt(optOf('count') || '3', 10);
  const srcFile = optOf('source');
  if (!topic || !nodeId) fail(1, '用法: node scripts/ai-gen-cards.js new <主题> <nodeId> --course 15043 [--count 3] [--source <官方报告路径>]');
  if (!course || !COURSE_DIRS[course]) fail(1, '--course 必须是 15043 / 15044 / 15040 之一');

  const date = today;
  const outDir = path.join(ROOT, COURSE_DIRS[course], '补充');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `自拟草稿-${topic}-${date}.md`);
  if (fs.existsSync(outPath)) fail(2, '草稿已存在: ' + path.relative(ROOT, outPath));

  const slots = [];
  for (let i = 1; i <= count; i++) {
    slots.push([
      `## 草稿题 ${i}（节点 ${nodeId}）`,
      '',
      '题干：',
      'A. ',
      'B. ',
      'C. ',
      'D. ',
      '【答案】X',
      '解析：',
      '出处：',   // D2：粘贴官方报告原文 ≥20 字，供三级包含抽查比对
      ''
    ].join('\n'));
  }
  const header = [
    '<!-- ⛔⛔⛔ 未经人工审核，禁止入库 ⛔⛔⛔ -->',
    '<!-- 本文件是 AI 辅助生成的**草稿**（scripts/ai-gen-cards.js 建档）；审核通过后', 
    '     1) 删掉本注释 2) 文件名去掉「草稿」字样 3) 走 D3 清单与 AGENTS「自拟新题」全流程 -->',
    '',
    '---',
    'course: ' + course,
    'course_name: ' + COURSE_NAMES[course],   // 纯名（v3.62.0 审查 P3-2：此前误用目录名带课程代码前缀）
    'file_type: 补充题库',
    'source: AI 辅助生成（草稿，' + (srcFile ? '信源: ' + path.relative(ROOT, path.resolve(srcFile)) : '信源路径见各题出处行') + '）',
    'updated_at: ' + date,
    'note: 自拟题草稿，以教材为准；未经人工逐题审核**禁止入库**（批次五决策门流水线）',
    '---',
    '',
    `# 自拟草稿 · ${topic}（${course} · 节点 ${nodeId}）`,
    '',
    '> 本文件为 AI 辅助生成的**草稿**：所有题目**未经人工审核，禁止入库**；内容以教材为准。',
    '> 每题的「出处：」行必须粘贴官方报告原文（≥20 字），供人工三级包含抽查。',
    ''
  ].join('\n');

  fs.writeFileSync(outPath, header + '\n' + slots.join('\n') + '\n---\n\n' + D3_CHECKLIST.join('\n') + '\n', 'utf8');
  console.log('✓ 草稿已建: ' + path.relative(ROOT, outPath));
  if (srcFile) {
    // 顺手把信源里的长句（≥30 字的整行）打出来当引文候选，省得翻全文；信源读不到只告警不炸（草稿已建）
    const srcAbs = path.resolve(srcFile);
    if (!fs.existsSync(srcAbs)) {
      console.error('⚠ --source 文件不存在（跳过引文候选）: ' + srcFile);
    } else {
      const src = fs.readFileSync(srcAbs, 'utf8');
      const cands = src.split(/\r?\n/).map(l => l.trim()).filter(l => l.length >= 30 && !/^[#\-\|]/.test(l)).slice(0, 10);
      console.log('\n信源长句候选（引文素材，粘贴进「出处：」后人工核对）：');
      cands.forEach((l, i) => console.log('  ' + (i + 1) + '. ' + l.slice(0, 80)));
    }
  }
  console.log('\n下一步：AI 代理/人往槽位里写题 → `node scripts/ai-gen-cards.js check <草稿>` 机检 → 人工逐题审核。');
}

// ---------- check：D1/D2 机检 + D3 清单 ----------
function cmdCheck() {
  const draft = args[1] && !args[1].startsWith('--') ? path.resolve(args[1]) : null;
  if (!draft || !fs.existsSync(draft)) fail(1, '用法: node scripts/ai-gen-cards.js check <草稿.md>');
  const text = fs.readFileSync(draft, 'utf8');
  const lines = text.split(/\r?\n/);
  let bad = 0;

  // D1：除【答案】外不得出现任何答案标记格式（含加粗包裹、[答案]、答案：、（答案：））。
  // 「出处：/解析：」行是引文与说明——正文里引用「答案：B」字样属合法内容，命中降为告警
  //（v3.62.0 审查 P3-2：此前全行一刀切 exit 1，假阳拦合法草稿）；其余行命中仍硬拦。
  const d1Rules = [
    [/\*\*\s*【答案】/, '加粗包裹的【答案】（草稿约定：裸【答案】X）'],
    [/\[答案\]/i, '[答案] 方括号标记'],
    [/答案\s*[:：]/, '答案：/答案: 冒号标记（题干内嵌（A）不在此列，属合法机制）'],
    [/（\s*答案\s*[:：]/, '（答案：X） 圆括号标记']
  ];
  const d1Hits = [], d1Warns = [];
  lines.forEach((l, i) => {
    const quoteLine = /^\s*(出处|解析)[:：]/.test(l);
    for (const [re, why] of d1Rules) {
      if (re.test(l)) (quoteLine ? d1Warns : d1Hits).push({ n: i + 1, why, l: l.trim().slice(0, 60) });
    }
  });
  if (d1Warns.length) {
    console.error('⚠ D1 告警（出处/解析行的引用性提及，人工确认是引用而非标记）：');
    d1Warns.forEach(h => console.error('   行 ' + h.n + ' [' + h.why + ']: ' + h.l));
  }
  if (d1Hits.length) {
    bad++;
    console.error('✗ D1 违规：草稿含【答案】之外的答案标记（防绕过解析器约定）：');
    d1Hits.forEach(h => console.error('   行 ' + h.n + ' [' + h.why + ']: ' + h.l));
  } else {
    console.log('✓ D1 通过：答案标记仅【答案】一族' + (d1Warns.length ? `（另有 ${d1Warns.length} 条引用性告警）` : ''));
  }

  // D2：每题（已填的【答案】字母行）必须有 出处： 行，引文 ≥20 字符；
  // 「【答案】X」占位 = 未填空槽，单独计数并拦截（防止空槽草稿被当成可审状态）
  const qCount = lines.filter(l => /^【答案】[A-D]\s*$/.test(l.trim())).length;
  const emptySlots = lines.filter(l => /^【答案】X\s*$/.test(l.trim())).length;
  const quoteLines = lines.filter(l => /^\s*出处[:：]\s*(.+)$/.test(l)).map(l => l.replace(/^\s*出处[:：]\s*/, '').trim());
  const shortQuotes = quoteLines.filter(q => q.length < 20);
  if (qCount === 0) {
    bad++;
    console.error('✗ D2 违规：没有已填答案的题（【答案】X 全是空槽位，或格式漂移）');
  } else if (emptySlots > 0) {
    bad++;
    console.error(`✗ D2 违规：还有 ${emptySlots} 个空槽位未填（【答案】X）——要么填完，要么删掉多余槽位`);
  } else if (quoteLines.length < qCount) {
    bad++;
    console.error(`✗ D2 违规：${qCount} 道题只有 ${quoteLines.length} 条「出处：」——每题必须自带引文`);
  } else if (shortQuotes.length) {
    bad++;
    console.error('✗ D2 违规：以下出处引文不足 20 字符（必须粘贴官方报告原文）：');
    shortQuotes.forEach(q => console.error('   「' + q + '」'));
  } else {
    console.log(`✓ D2 通过：${qCount} 道题 / ${quoteLines.length} 条出处，引文均 ≥20 字符`);
  }

  // *** 守卫（与批次四同口径：草稿也不许带脱敏标记）
  const stars = lines.map((l, i) => (/\*\*\*/.test(l) ? i + 1 : 0)).filter(Boolean);
  if (stars.length) { bad++; console.error('✗ 含 *** 脱敏标记，行号: ' + stars.join(',')); }

  console.log('\n' + D3_CHECKLIST.join('\n'));
  process.exit(bad ? 1 : 0);
}

if (mode === 'new') cmdNew();
else if (mode === 'check') cmdCheck();
else fail(1, '用法: node scripts/ai-gen-cards.js new|check …（批次五决策门已于 2026-11-05 由用户拍板开启）');
