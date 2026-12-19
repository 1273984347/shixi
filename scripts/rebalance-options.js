/**
 * 选项字母均衡化：对我方两份自拟题库源文件重排 A-D 选项位置并重映射答案字母。
 * 原则：正确项与干扰项的【内容】一字不动，只改位置；带 seed 确定性洗牌，可复现。
 * 防御：含"以上"的锚定选项固定在末位（本两份文件无此类选项）。
 * 用法：node scripts/rebalance-options.js   （路径已按仓库根解析，任意 CWD 可跑）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const { courseDir, coursePath } = require('../lib/paths');   // 资料目录路径的唯一真相源（v3.78.0）

let seed = 20260831;
function rnd(n) { // mulberry32，确定性且无精度问题
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) % n;
}

// ⚠️ 路径来自 lib/paths.js（唯一真相源）——v3.78.0 后资料在 资料/已接入题库/ 下。
for (const rel of [
  coursePath('15040', '补充', '习概补充题库（高频考点强化自拟）.md'),
  coursePath('15044', '补充', '马原补充题库（高频考点强化自拟）.md'),
]) {
  const file = path.join(ROOT, rel);
  if (path.relative(ROOT, file).startsWith('..')) throw new Error('路径越界: ' + rel); // 逃逸防护
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  const out = [];
  if (process.argv.includes('--print')) out.push('=====FILE:' + rel + '=====');
  let i = 0;
  let qn = 0;
  const dist = { A: 0, B: 0, C: 0, D: 0 };
  const correctBefore = []; // 改前正确项文本（校验用）

  while (i < lines.length) {
    const line = lines[i];
    const stemM = line.match(/^(\d{1,3})、\[单选题\](.+)$/);
    if (!stemM) { out.push(line); i++; continue; }
    qn++;
    const stemLine = line;
    const opts = [];
    let ansLine = null;
    i++;
    while (i < lines.length) {
      const l = lines[i];
      const om = l.match(/^([A-D])\.\s(.+)$/);
      if (om) { opts.push(om[2]); i++; continue; }
      const am = l.match(/^答案：([A-D])(.*)$/);
      if (am) { ansLine = { ans: am[1], rest: am[2] }; i++; break; }
      break;
    }
    if (opts.length !== 4 || !ansLine) {
      throw new Error(`${rel} 第 ${qn} 题结构异常: opts=${opts.length}, ans=${!!ansLine}`);
    }
    correctBefore.push(opts['ABCD'.indexOf(ansLine.ans)]);

    // 锚定选项（以上/都不对）固定末位，其余确定性洗牌
    let movable = opts.map(t => t);
    const anchored = movable.filter(t => /以上/.test(t));
    movable = movable.filter(t => !/以上/.test(t));
    for (let k = movable.length - 1; k > 0; k--) {
      const r = rnd(k + 1);
      [movable[k], movable[r]] = [movable[r], movable[k]];
    }
    const shuffled = movable.concat(anchored);
    const newAns = 'ABCD'[shuffled.indexOf(correctBefore[correctBefore.length - 1])];
    dist[newAns]++;

    out.push(stemLine);
    ['A', 'B', 'C', 'D'].forEach((L, k) => out.push(`${L}. ${shuffled[k]}`));
    out.push(`答案：${newAns}${ansLine.rest}`);
  }
  if (!process.argv.includes('--print')) {
    fs.writeFileSync(file, out.join('\n'), 'utf8');
  }
  console.log(rel.split('/').pop(), '题数', qn, '新分布', JSON.stringify(dist));
}
console.log('OK');
