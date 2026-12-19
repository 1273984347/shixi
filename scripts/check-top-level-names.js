/**
 * scripts/check-top-level-names.js —— 顶层符号**跨文件重名**门禁
 *
 * 为什么需要这道门禁（v3.99.0 实测踩到，不是假想）：
 *   scripts/build-app.js 把 src/js/*.js **按 manifest 顺序拼成同一个 <script>**
 *   ⇒ 所有文件共享**同一个顶层作用域** ⇒ 同名的 function / const **后者静默覆盖前者**。
 *   典型后果：三个动效模块都声明了 `function playFinalState` ⇒ 拼接后只有最后一个生效，
 *   前两个模块的**降级路径静默失效**（表现：reduced 偏好下动画照播，且无任何报错）。
 *   ⇒ 这类 bug 靠读代码很难发现、靠测试也可能漏（测试各自加载单文件时互不干扰）⇒ 必须机器兜。
 *
 * 判据：扫描 src/js/*.js 的**顶层**声明
 *   · `function NAME(` / `async function NAME(`
 *   · `const|let|var NAME =`
 *   同一名字出现在**两个不同文件** ⇒ 判红（打印文件:行号明细）。
 *   同一文件内重复不报（函数声明重载是合法 JS）。
 *
 * 用法：node scripts/check-top-level-names.js   退出码 0 = 通过，1 = 有跨文件重名
 */
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src', 'js');
const files = fs.readdirSync(SRC).filter(f => f.endsWith('.js')).sort();
const owner = new Map();

for (const f of files) {
  const lines = fs.readFileSync(path.join(SRC, f), 'utf8').split(/\r?\n/);
  lines.forEach((ln, i) => {
    let m = ln.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (!m) m = ln.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
    if (!m) return;
    if (!owner.has(m[1])) owner.set(m[1], []);
    owner.get(m[1]).push(f + ':' + (i + 1));
  });
}

const dups = [];
for (const [name, places] of owner) {
  if (new Set(places.map(p => p.split(':')[0])).size > 1) {
    dups.push('  ' + name + '  ->  ' + places.join('  ,  '));
  }
}

if (dups.length) {
  console.error('✗ 顶层符号跨文件重名（拼接成同一 <script> 后会互相覆盖）：');
  dups.forEach(d => console.error(d));
  console.error('  ⇒ 改法：模块私有化（IIFE 包裹）或给符号加模块前缀（如 quizXxx / viewXxx / settleXxx）。');
  process.exit(1);
}
console.log('✓ 顶层符号跨文件重名检查：' + owner.size + ' 个顶层符号，无跨文件重名');
