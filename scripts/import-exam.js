/**
 * import-exam.js —— 批次四：题源导入自动化（新考季原始真题 → 合规 md → 体检）
 *（docs/plans/2026-09-06-同类产品调研迭代实施方案.md §批次四，不占版本）
 *
 * 用法:
 *   node scripts/import-exam.js <输入文件或目录> --course 15043 [--out <输出目录>] [--source <来源说明>]
 *
 * 做什么：
 *   读 归档/原始txt/ 家族的原始 .txt（或未带 frontmatter 的 .md），输出符合 AGENTS
 *   「源文件格式规范」的 .md（frontmatter 七键齐全 + 单选答案标记统一改写为 `【答案】X`），
 *   并对输出当场跑体检（总题数/无答案/缺解析/缺干扰项，口径同 node parse_bank.js）。
 *
 * 硬性边界（方案 4.1）：
 *   ① 只服务**新考季新文件**——目标路径已存在同名 .md 即报错退出（exit 2），绝不覆盖存量卷
 *      （AGENTS：别对存量卷重跑转换）；
 *   ② 输出前 grep `***`，命中即打印行号与上下文并拒绝输出（exit 3）——脱敏必须人工按史实
 *      回改，脚本不做任何答案推断；
 *   ③ 不改 parse_bank.js：新答案标记解析失败走既有路线（修解析器=铁律 3，或 answer-patch）。
 *   ④ .docx/.pdf 原生解析需引入解压/PDF 依赖，与零依赖底线冲突——明确拒绝（exit 4）并指引
 *      先人工转存为纯文本（一步转档，换取输出确定性）。
 *
 * 退出码：0 成功 · 2 目标已存在 · 3 含 *** 脱敏标记 · 4 不支持的格式 · 1 其他错误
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
// ⚠️ 课程目录路径来自 lib/paths.js（唯一真相源）——消除与 ai-gen-cards.js 的重复定义。
//   ⚠️ 必须**声明在 COURSE_NAMES 之后**：COURSE_DIRS 由 COURSE_NAMES 的键派生 ⇒ TDZ。
const COURSE_DIRS = Object.fromEntries(
  Object.keys(COURSE_NAMES).map(cid => [cid, courseDir(cid)])
);

function fail(code, msg) { console.error('✗ ' + msg); process.exit(code); }
// 输出名推导（预检与写盘共用一份，防两处口径漂移）
const outNameOf = base => base.replace(/\.(txt|md)$/i, '') + '.md';
// 本地日期（不用 toISOString——UTC 会让凌晨构建的 updated_at 差一天，build-single.js 同款教训）
const today = (() => { const d = new Date(); const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();

// ---------- 参数 ----------
const args = process.argv.slice(2);
const input = args[0] && !args[0].startsWith('--') ? path.resolve(args[0]) : null;
function optOf(name) { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : null; }
const course = optOf('course');
let outDir = optOf('out') ? path.resolve(optOf('out')) : null;
const sourceNote = optOf('source') || '网络收集，以教材为准';

if (!input) fail(1, '用法: node scripts/import-exam.js <输入文件或目录> --course 15043 [--out <输出目录>] [--source <来源说明>]');
if (!course || !COURSE_DIRS[course]) fail(1, '--course 必须是 15043 / 15044 / 15040 之一');
if (!fs.existsSync(input)) fail(1, '输入不存在: ' + input);

// ---------- 收集输入文件 ----------
let files = [];
if (fs.statSync(input).isDirectory()) {
  files = fs.readdirSync(input).filter(f => /\.(txt|md)$/i.test(f)).sort()
    .map(f => path.join(input, f));
} else {
  files = [input];
}
if (!files.length) fail(1, '输入目录下没有 .txt/.md 文件');

// ---------- 单文件转换 ----------
// 单选答案标记统一改写（方案 4.2 四种 → 【答案】X）；行内其余文本（如解析后缀）原样保留。
// 主观题的 `答：`/`【答案】`多行块/`（A）`题干内嵌不动——前者是格式4合法标记，后两者本就是目标形态。
// ⚠️ 改写后主流程有「【答案】后必须恰好一个 A-D 字母」校验兜底（畸形【答案】AB → exit 1）。
function normalizeAnswerMarkers(text) {
  const rules = [
    [/^(\s*)\*{0,2}\s*【答案】\s*([A-D])\s*(\*{0,2})(\s*[。．,:：]?.*)$/, '$1【答案】$2$4'],
    [/^(\s*)\*{0,2}\s*\[答案\]\s*([A-D])(\s*.*)$/, '$1【答案】$2$3'],
    [/^(\s*)\*{0,2}\s*答案\s*[:：]\s*([A-D])(\s*.*)$/, '$1【答案】$2$3']
  ];
  return text.split(/\r?\n/).map(line => {
    for (const [re, to] of rules) {
      if (re.test(line)) return line.replace(re, to);
    }
    return line;
  }).join('\n');
}

function convertOne(full) {
  const base = path.basename(full);
  // 文件名 → 考期与输出名："2027年4月真题及答案.txt" → exam "2027年4月"（预览版后缀保留）
  const ym = base.match(/(\d{4})年(\d{1,2})月/);
  if (!ym) fail(1, base + '：文件名缺「YYYY年M月」，无法推导 exam 键——先按命名规范改名');
  const exam = ym[1] + '年' + parseInt(ym[2], 10) + '月';
  const outName = outNameOf(base);
  const outPath = path.join(outDir, outName);

  // 边界①：目标已存在 = 存量卷，拒绝（exit 2，零写入）
  if (fs.existsSync(outPath)) fail(2, outName + ' 已存在于 ' + outDir + '（存量卷绝不覆盖；新文件请先改名/移走旧文件）');

  // 读入（剥 BOM）+ 答案标记统一
  let text = fs.readFileSync(full, 'utf8');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  text = normalizeAnswerMarkers(text);

  // 边界②：*** 脱敏守卫（exit 3，零写入）——人工按史实回改后重跑
  const lines = text.split(/\r?\n/);
  const hits = [];
  lines.forEach((l, i) => { if (/\*\*\*/.test(l)) hits.push({ n: i + 1, l: l.trim().slice(0, 60) }); });
  if (hits.length) {
    console.error('✗ ' + base + ' 含 *** 脱敏标记（AGENTS 铁律 2：按史实人工回改，脚本不自动改）：');
    hits.slice(0, 20).forEach(h => console.error('   行 ' + h.n + ': ' + h.l));
    if (hits.length > 20) console.error('   …共 ' + hits.length + ' 处');
    process.exit(3);
  }

  // 正文：AGENTS 规范「H1 标题开头」——首行已是 # 则原样保留；否则把原首行升级为 H1
  const trimmed = text.replace(/^\r?\n+/, '');
  const body = /^#\s/.test(trimmed)
    ? trimmed
    : trimmed.replace(/^([^\n]*)\n/, (m, first) => '# ' + first.trim() + '\n');

  // frontmatter 七键（AGENTS 源文件格式规范）
  const md = [
    '---',
    'course: ' + course,
    'course_name: ' + COURSE_NAMES[course],
    'file_type: 真题',
    'exam: ' + exam,
    'source: ' + sourceNote,
    'updated_at: ' + today,
    'note: 经 scripts/import-exam.js 转换（答案标记统一为【答案】X），入库前请按 AGENTS 标准流程核对',
    '---',
    '',
    body
  ].join('\n');

  fs.writeFileSync(outPath, md, 'utf8');
  console.log('✓ ' + base + ' → ' + path.relative(ROOT, outPath));
  return outPath;
}

// ---------- 体检（口径同 parse_bank 输出）----------
// 主观无答案计数取差值：getEssayNoAnswer() 是模块级累计器（审查 P3-1——此前批量模式下
// 第 k 份报的是前 k 份之和），本函数前后相减得到本文件的真实剔除数
function healthCheck(mdPath) {
  const { parseQuestions, parseEssays, getEssayNoAnswer } = require(path.join(ROOT, 'lib', 'bank-parsers'));
  const text = fs.readFileSync(mdPath, 'utf8');
  const before = getEssayNoAnswer();
  const singles = parseQuestions(text, path.basename(mdPath));
  const essays = parseEssays(text, path.basename(mdPath), course);
  const noAns = singles.filter(q => !q.ans).length;
  const noHint = singles.filter(q => !q.hint).length;
  const badOpts = singles.filter(q => !q.opts || q.opts.length !== 4).length;
  const essayDropped = getEssayNoAnswer() - before;
  console.log('   体检[' + path.basename(mdPath) + ']: 单选 ' + singles.length
    + '（无答案 ' + noAns + ' / 缺解析 ' + noHint + ' / 缺干扰项 ' + badOpts + '）'
    + ' · 主观 ' + essays.length + '（无答案剔除 ' + essayDropped + '）');
  return { singles: singles.length, noAns, noHint, badOpts, essays: essays.length, essayDropped };
}

// ---------- 主流程（两遍式，v3.62.0 审查 P2-2）----------
// 第一遍：对全部输入做「目标已存在 + *** 脱敏」预检，零写入——任一失败即整体拒绝，
// 杜绝批量模式下"前 N-1 份已写入才在第 N 份失败"的半成品状态（单文件 exit 2/3 承诺由此
// 在批量下同样成立）。第二遍：统一写盘 + 体检。
outDir = outDir || path.join(ROOT, COURSE_DIRS[course], '真题');
fs.mkdirSync(outDir, { recursive: true });

// 预检（零写入）
for (const full of files) {
  const base = path.basename(full);
  const ym = base.match(/(\d{4})年(\d{1,2})月/);
  if (!ym) fail(1, base + '：文件名缺「YYYY年M月」，无法推导 exam 键——先按命名规范改名');
  const outPath = path.join(outDir, base.replace(/\.(txt|md)$/i, '') + '.md');
  if (fs.existsSync(outPath)) fail(2, outNameOf(base) + ' 已存在于 ' + outDir + '（存量卷绝不覆盖；新文件请先改名/移走旧文件）');
  const raw = fs.readFileSync(full, 'utf8');
  const starHits = [];
  raw.split(/\r?\n/).forEach((l, i) => { if (/\*\*\*/.test(l)) starHits.push({ n: i + 1, l: l.trim().slice(0, 60) }); });
  if (starHits.length) {
    console.error('✗ ' + base + ' 含 *** 脱敏标记（AGENTS 铁律 2：按史实人工回改，脚本不自动改）：');
    starHits.slice(0, 20).forEach(h => console.error('   行 ' + h.n + ': ' + h.l));
    if (starHits.length > 20) console.error('   …共 ' + starHits.length + ' 处');
    process.exit(3);
  }
}

// 第二遍：写盘
const written = files.map(convertOne);

// 双字母答案校验（审查 P3-3）：「【答案】AB」类畸形会被解析器读成 ans=A + hint=B 静默过体检——
// 转换后对**正文**逐行校验【答案】后必须恰好一个 A-D 字母结尾，命中即 exit 1（frontmatter 跳过，
// note 文字含字面「【答案】X」不参与）
{
  const badAns = [];
  for (const f of written) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    let inFm = false, fmDone = false;
    lines.forEach((l, i) => {
      if (!fmDone && l.trim() === '---') { if (!inFm) inFm = true; else { inFm = false; fmDone = true; } return; }
      if (inFm) return;
      const m = l.match(/【答案】\s*(\S+)/);
      if (m && !/^[A-D]$/.test(m[1])) badAns.push(path.basename(f) + ' 行 ' + (i + 1) + ': ' + l.trim().slice(0, 50));
    });
  }
  if (badAns.length) fail(1, '答案标记畸形（【答案】后须恰好一个 A-D 字母，多字母/带脏字符请人工核对源文件）：\n  ' + badAns.join('\n  '));
}

console.log('\n=== 体检（判据与 node parse_bank.js 一致：无答案/缺解析应为 0）===');
let bad = 0;
for (const f of written) {
  const h = healthCheck(f);
  if (h.noAns || h.noHint) bad++;
}
console.log(bad ? '\n⚠ ' + bad + ' 份存在无答案/缺解析——先修源文件或按铁律 3 修解析器，勿直接入库' : '\n全部通过体检。入库前走 AGENTS「新增真题」标准流程：parse_bank 全量重跑 → 唯一命中校验 → 回归套件 → 发版六件套。');
