/**
 * convert_to_md.js —— 题库源文件目录整理 + .txt → .md 统一格式转换
 *
 * 用法: node scripts/convert_to_md.js   （路径已按仓库根解析，任意 CWD 可跑）
 *
 * 做三件事：
 *   1. 根目录资料文件分类归档：考试资料/、分析报告/、模拟题库/、归档/
 *   2. 课程目录内 .txt → .md：统一 front matter 元数据 + 标题 + 来源说明；
 *      正文保守归一（仅统一答案标记、修复阻断解析的讹字），不重写题目内容
 *   3. 原始 .txt 移入 归档/原始txt/<课程目录>/，不做任何删除
 *
 * 注意：本脚本可重复运行（幂等）；已转换过的文件会跳过。
 * 转换后运行 node parse_bank.js 重建题库，题量应 ≥ 转换前。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const COURSES = [
  { code: '15043', dir: '15043_中国近现代史纲要', name: '中国近现代史纲要' },
  { code: '15044', dir: '15044_马克思主义基本原理', name: '马克思主义基本原理' },
  { code: '15040', dir: '15040_习近平新时代中国特色社会主义思想概论', name: '习近平新时代中国特色社会主义思想概论' }
];

// ---------- 分类归档清单 ----------
const MOVE_MAP = [
  // [源文件(相对ROOT), 目标目录]
  ['成人高等教育本科生学士学位英语水平考试大纲.pdf', '考试资料'],
  ['河南省高等教育自学考试视觉传达设计（130502专升本）专业考试计划.docx', '考试资料'],
  ['自考考点分布规律分析报告.md', '分析报告'],
  ['自考真题索引文档.md', '分析报告'],
  ['自考模拟题库-基础巩固篇.md', '模拟题库'],
  ['自考模拟题库-进阶提升篇.md', '模拟题库'],
  ['自考模拟题库-综合冲刺篇.md', '模拟题库'],
  ['parsed_bank.json.bak', '归档/备份'],
  ['bank-ext.js.bak', '归档/备份']
];

// 已知讹字修复（仅修复阻断解析或明显 OCR 错误，逐条可查）
const BODY_FIXES = {
  '2025年4月真题及答案.txt': [
    [/^C中国民权保障同整\s*$/m, 'C. 中国民权保障同盟'],
    [/B\.\s*19327年1月/g, 'B. 1932年1月']
  ]
};

// 子目录判定：补充/自编类入"补充"，其余入"真题"
const SUB = fn => /补充|补全|预测试卷|章节练习/.test(fn) ? '补充' : '真题';

function ensureDir(p) { if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true }); }

function moveIfExists(relSrc, destDir) {
  const src = path.join(ROOT, relSrc);
  if (path.relative(ROOT, src).startsWith('..')) { console.log('[跳过] 路径越界: ' + relSrc); return false; } // 逃逸防护
  if (!fs.existsSync(src)) { console.log('[跳过] 不存在: ' + relSrc); return false; }
  ensureDir(path.join(ROOT, destDir));
  const dest = path.join(ROOT, destDir, path.basename(relSrc));
  if (fs.existsSync(dest)) { console.log('[跳过] 目标已存在: ' + destDir + '/' + path.basename(relSrc)); return false; }
  fs.renameSync(src, dest);
  console.log('[归档] ' + relSrc + '  ->  ' + destDir + '/');
  return true;
}

// ---------- 正文保守归一 ----------
function normalizeBody(text, filename) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  // 统一"答案标记"：[答案]B / 【答案]B  ->  答案：B
  // 注意：不处理成对的 【答案】B（那是主观题格式，parseEssays 依赖它）
  text = text.replace(/^([【\[])\s*答案\s*\]\s*([A-D])/gm, '答案：$2');
  // 已知讹字修复
  const fixes = BODY_FIXES[filename] || [];
  for (const [re, rep] of fixes) text = text.replace(re, rep);
  // 去行尾空白，压缩 3 个以上连续空行为 1 个空行
  text = text.split('\n').map(l => l.replace(/[ \t]+$/, '')).join('\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim() + '\n';
}

// ---------- 文件名 -> 元数据 ----------
function metaFromName(course, filename) {
  const base = filename.replace(/\.txt$/i, '');
  const m = base.match(/^(\d{4})年(\d{1,2})月/);
  const exam = m ? m[1] + '年' + parseInt(m[2], 10) + '月' : null;
  let type = m ? base.replace(/^(\d{4})年(\d{1,2})月/, '').trim() : base;
  if (!type) type = '真题';
  return { exam, type, base };
}

// ---------- 转换单个课程目录 ----------
function convertCourse(c) {
  const dir = path.join(ROOT, c.dir);
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir).filter(f => /\.txt$/i.test(f));
  for (const f of files) {
    const full = path.join(dir, f);
    if (path.relative(dir, full).startsWith('..')) continue; // 目录逃逸防护：异常文件名直接跳过
    const meta = metaFromName(c, f);
    const sub = SUB(f);
    const outDir = path.join(dir, sub);
    ensureDir(outDir);
    const mdPath = path.join(outDir, meta.base + '.md');
    if (fs.existsSync(mdPath)) { console.log('[跳过] 已转换: ' + c.dir + '/' + sub + '/' + meta.base + '.md'); continue; }

    let text = fs.readFileSync(full, 'utf8');
    const body = normalizeBody(text, f);

    const title = meta.exam
      ? '# ' + c.name + '（' + c.code + '）· ' + meta.exam + meta.type
      : '# ' + c.name + '（' + c.code + '）· ' + meta.type;
    // file_type 受控词表（见 AGENTS.md「源文件格式规范」）
    const ftype = /预览版/.test(meta.type) ? '真题（预览版）'
      : /汇编/.test(meta.type) ? '真题汇编'
      : /主观/.test(meta.type) ? '主观题库'
      : /补充|预测试卷|章节练习/.test(meta.type) ? '补充题库'
      : '真题';
    const fm = [
      '---',
      'course: "' + c.code + '"',
      'course_name: "' + c.name + '"',
      'file_type: "' + ftype + '"',
      ...(meta.exam ? ['exam: "' + meta.exam + '"'] : []),
      'source: "原始 txt：' + f + '（归档/原始txt/' + c.dir + '/）"',
      'updated_at: "' + new Date().toISOString().slice(0, 10) + '"',
      '---',
      ''
    ].join('\n');
    const note = '> 本文件由 `convert_to_md.js` 从原始 txt 统一格式生成，'
      + '原件存于 `归档/原始txt/' + c.dir + '/`。题干内容保持原样，请勿直接改写；'
      + '答案与解析修正请走 `answer-patch.json`。\n';

    fs.writeFileSync(mdPath, fm + '\n' + title + '\n\n' + note + '\n' + body, 'utf8');

    // 原件移入归档
    const archDir = path.join(ROOT, '归档', '原始txt', c.dir);
    ensureDir(archDir);
    fs.renameSync(full, path.join(archDir, f));

    console.log('[转换] ' + c.dir + '/' + f + '  ->  ' + sub + '/' + meta.base + '.md'
      + (BODY_FIXES[f] ? '  (含讹字修复)' : ''));
  }
}

// ---------- 主流程 ----------
console.log('=== 1. 根目录分类归档 ===');
MOVE_MAP.forEach(([src, dest]) => moveIfExists(src, dest));

console.log('\n=== 2. 课程目录 txt -> md ===');
COURSES.forEach(convertCourse);

console.log('\n=== 完成 ===');
console.log('重跑 node parse_bank.js 重建题库，单选无答案应归零、题量应不少于转换前（题量从输出统计现读，勿硬编码对比）。');
