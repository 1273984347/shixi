/**
 * scripts/check-js-syntax.js —— src/js 语法门禁（v3.115.0）
 *
 * 为什么必须有这道闸门（实测踩过）：
 *   在一个**模板字符串**里写了含反引号的注释 ⇒ 反引号**提前闭合字符串** ⇒ 整个文件语法错误。
 *   ⚠ 而 `npm run build` 是**纯文本拼接**、不校验语法 ⇒ 产物带着语法错误照样入库；
 *   ⚠ `scripts/check-generated.js` 只比对「工作区产物 vs 入库产物」⇒ 同样 PASS；
 *   ⚠ 页面表现是「半残」——`App` 未定义、视图渲染不出来，**且没有任何运行时报错提示**。
 *   ⇒ 只能在**入库前**用解析器逐文件编译一道。
 *
 * 判据：对 src/js/*.js 与 src/*.js 逐个跑 `node --check`（与 Node 解析器同源，零解析差异），
 *       任一文件语法错 ⇒ 判红并打印文件名与错误位置。
 *
 * 用法：node scripts/check-js-syntax.js     退出码 0 = PASS
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

const files = walk(SRC).sort();
let failed = 0;
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (e) {
    const msg = (e.stderr ? e.stderr.toString() : String(e.message))
      .split(/\r?\n/).filter(l => l.indexOf('SyntaxError') >= 0 || l.indexOf('^') >= 0).slice(0, 3).join(' | ');
    console.error('✗ 语法错误 ' + path.relative(ROOT, f) + ' ⇒ ' + msg);
    failed++;
  }
}
if (failed) {
  console.error('\nJS 语法门禁: FAIL（' + failed + ' 个文件有语法错误）');
  process.exit(1);
}
console.log('JS 语法门禁: PASS（src 下 ' + files.length + ' 个 JS 文件语法全对）');