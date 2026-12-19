/* 构建答题模板数据文件：把三科《主观题答题模板》md 生成 templates-book.js（App 内嵌阅读）
 * 用法：node scripts/build-templates-book.js   （先改 md 源文件，再重跑本脚本）
 * 产物：templates-book.js（window.TEMPLATE_BOOK），index.html 与 build-single 内联使用
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { coursePath } = require('../lib/paths');   // 资料目录路径的唯一真相源（v3.78.0）

const SOURCES = [
  { cid: '15043', title: '中国近现代史纲要 · 主观题答题模板与万能框架',
    file: path.join(ROOT, coursePath('15043', '教材整理', '15043_答题模板_主观题万能框架.md')) },
  { cid: '15044', title: '马克思主义基本原理 · 主观题答题模板与万能框架',
    file: path.join(ROOT, coursePath('15044', '教材整理', '15044_答题模板_主观题万能框架.md')) },
  { cid: '15040', title: '习近平新时代中国特色社会主义思想概论 · 主观题答题模板',
    file: path.join(ROOT, coursePath('15040', '教材整理', '15040_答题模板_主观题万能框架.md')) }
];

const book = {};
for (const s of SOURCES) {
  if (!fs.existsSync(s.file)) { console.error('缺模板源文件: ' + s.file); process.exit(1); }
  let md = fs.readFileSync(s.file, 'utf8');
  // frontmatter 剥离与 updated_at 读取（v3.58.0）：此前 updated 三科硬编码同一日期
  // （15040 实为 2026-09-13，生成物显示失真）；剥 frontmatter 的正则只认 LF，
  // CRLF 源文件会把 frontmatter 泄进正文——均改按源文件实值，`\r?` 兼容。
  const fm = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!fm) { console.error('缺 frontmatter: ' + s.file); process.exit(1); }
  const upM = fm[1].match(/^updated_at:\s*["']?(\d{4}-\d{2}-\d{2})/m);
  if (!upM) { console.error('frontmatter 缺 updated_at: ' + s.file); process.exit(1); }
  md = md.slice(fm[0].length);                            // 去frontmatter（正文自带标题）
  md = md.replace(/<\/script/gi, '<\\/script');           // 内联安全
  book[s.cid] = { title: s.title, updated: upM[1], md };
}

const out = '/* 自动生成：三科主观题答题模板（源文件为各课程教材整理 md，改 md 后重跑本脚本） */\n'
  + 'window.TEMPLATE_BOOK = ' + JSON.stringify(book) + ';\n';
fs.writeFileSync(path.join(ROOT, 'templates-book.js'), out, 'utf8');
console.log('templates-book.js 构建完成: ' + Object.keys(book).map(k => k + '(' + Math.round(book[k].md.length / 1024) + 'KB)').join(' '));
