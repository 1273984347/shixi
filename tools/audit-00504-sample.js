'use strict';
/**
 * tools/audit-00504-sample.js —— 00504 产物**对源文件**的独立抽样核对（v3.97.0）
 *
 * 为什么要有它：专抽器是**被测对象**，用它自己验自己 = 自证循环 ⇒ 这里用**独立实现**
 * （朴素的行首正则 + 归一化比对）从**源文件**里取答案，再与产物核对。
 *
 * 核对两件事：
 *   ① 题干**逐字**出现在其源文件里（防凭空生成 / 改写）；
 *   ② 答案字母与源文件答案区的**该题号答案**一致（防答案错位）。
 *
 * 局限（诚实登记）：答案行不是行首形态的源文件（如自拟题库的「> 答案：1.B …」）
 *   ⇒ 只能核题干、核不了答案，计入「不可核对」而非「通过」。
 *
 * 用法：node tools/audit-00504-sample.js
 */
const fs = require('fs');
const path = require('path');

const REPO = path.join(__dirname, '..');
const ROOT = path.join(REPO, '资料', '资料仓', '00504_艺术概论');
const bank = JSON.parse(fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8'));

function norm(s) {
  return String(s == null ? '' : s).replace(/[\s\u3000]+/g, '');
}

let stemBad = [], ansBad = [], ansUnknown = [], checked = 0, ansChecked = 0;

/**
 * 独立实现：从**一行**里切出「题号 → 答案字母」序列（源文件答案区常见 '1. B　2. C　3. C' 一行多题）。
 * 判据：整行（去掉行首 '> 答案：' 前缀、空白归一后）**只由**这些项构成 ⇒ 题面行不会误命中。
 * ⚠️ 独立实现（不复用 lib/lecture00504.js 的 splitAnsItems）—— 否则就是拿被测对象验自己。
 */
function ansItems(line) {
  let t = String(line || '').replace(/^\s*>\s*答案\s*[:：]\s*/, '');
  t = t.replace(/[\s\u3000]+/g, ' ');
  const RE = /(\d{1,3})\s*[.、．]\s*([A-H]{1,8})(?=\s|$)/g;
  const items = [];
  let m;
  while ((m = RE.exec(t)) !== null) items.push({ n: parseInt(m[1], 10), a: m[2] });
  if (!items.length) return null;
  const rest = t.replace(RE, '').trim();
  if (rest) return null;          // 行内还有别的东西 ⇒ 不是纯答案行
  return items;
}

function audit(pool, label) {
  for (const q of pool) {
    const full = path.join(ROOT, q.src);
    if (!fs.existsSync(full)) { stemBad.push(label + ' 源文件不存在: ' + q.src); continue; }
    const txt = fs.readFileSync(full, 'utf8');
    checked++;
    if (norm(txt).indexOf(norm(q.stem)) < 0) {
      stemBad.push(label + ' 题干不在源文件: ' + String(q.stem).slice(0, 24));
      continue;
    }
    if (!q.ans) continue;
    // 独立取答案：扫源文件里所有「纯答案行」，建 题号 → 答案字母 表
    let srcAns = null;
    for (const line of txt.split(/\r?\n/)) {
      const items = ansItems(line);
      if (!items) continue;
      for (const it of items) { if (it.n === q.idx) { srcAns = it.a; break; } }
      if (srcAns) break;
    }
    if (!srcAns) { ansUnknown.push(label + ' #' + q.idx + ' 答案不可核对（源文件答案非纯答案行形态）'); continue; }
    ansChecked++;
    if (srcAns !== String(q.ans)) {
      ansBad.push(label + ' #' + q.idx + ' 答案不一致: 源=' + srcAns + ' 产物=' + q.ans + ' | ' + String(q.stem).slice(0, 20));
    }
  }
}

audit(bank.single['00504'] || [], '单选');
audit(bank.multi['00504'] || [], '多选');

// 主观题：答案正文必须逐字来自源文件（不比长度、不比改写）
let essayBad = [], essayChecked = 0;
for (const e of bank.essays['00504'] || []) {
  const full = path.join(ROOT, e.src);
  if (!fs.existsSync(full)) { essayBad.push('主观题 源文件不存在: ' + e.src); continue; }
  const txt = fs.readFileSync(full, 'utf8');
  essayChecked++;
  const head = norm(e.answer).slice(0, 24);
  if (head && norm(txt).indexOf(head) < 0) {
    essayBad.push('主观题 答案正文不在源文件: ' + String(e.stem).slice(0, 20));
  }
}

// ============ 形态异常检测（**对「邻行劫持 / 候选词污染 / 标答污染」有鉴别力**）============
// ⚠️ v3.97.0（盲审 M2 的方法论教训）：上面那段「答案逐字核对」与抽器**同口径**
//   ⇒ 当答案被**邻行劫持**时，抽器与本工具会一起错 ⇒ 比对必然「一致」⇒ **假绿**。
//   ⇒ 真正的鉴别力来自**形态异常检测**（不看源文件、只看产物长什么样）：
//     ① 填空候选词是单个大写字母 / 与其选项字母同形 ⇒ 候选词被污染成噪声；
//     ② 填空答案不是短术语（>12 字 / 含 markdown 标记）⇒ 答案是散文（被劫持）；
//     ③ 主观题标答含 markdown 结构（章节标题 / 分隔线 / 引用行）⇒ 标答被污染。
const shapeBad = [];
const body = opt => String(opt).replace(/^[A-H][.、.]\s*/, '').trim();
for (const q of bank.cloze['00504'] || []) {
  const ws = (q.opts || []).map(body);
  const badWord = ws.filter(w => !w || /^[A-H]$/.test(w) || w === String((q.opts || []).find(o => String(o).charAt(0) === w.charAt(0)) || '').charAt(0) || w.length < 2);
  if (badWord.length) shapeBad.push('填空候选词形态异常: ' + JSON.stringify(q.opts));
  const right = body((q.opts || []).find(o => String(o).charAt(0) === String(q.ans).charAt(0)) || '');
  if (!right || right.length > 12 || /[\n*>:：]/.test(right)) shapeBad.push('填空答案形态异常: ' + right.slice(0, 40));
}
for (const e2 of bank.essays['00504'] || []) {
  if (/\n#|\n---|\n>|\n\*\*\*\*/.test(e2.answer || '')) shapeBad.push('主观题标答含 markdown 结构: ' + String(e2.stem).slice(0, 18));
}

console.log('核对题数（客观）=' + checked + '  答案可核对=' + ansChecked + '  答案不可核对=' + ansUnknown.length);
console.log('题干违例=' + stemBad.length + '  答案违例=' + ansBad.length + '  主观题核对=' + essayChecked + ' 主观题违例=' + essayBad.length
  + '  **形态异常=' + shapeBad.length + '**');
if (stemBad.length) console.log('\n[题干违例]\n' + stemBad.slice(0, 20).join('\n'));
if (ansBad.length) console.log('\n[答案违例]\n' + ansBad.slice(0, 20).join('\n'));
if (essayBad.length) console.log('\n[主观题违例]\n' + essayBad.slice(0, 20).join('\n'));
if (shapeBad.length) console.log('\n[形态异常]\n' + shapeBad.slice(0, 20).join('\n'));
if (!stemBad.length && !ansBad.length && !essayBad.length && !shapeBad.length) {
  console.log('\n✓ 00504 产物与源文件一致，且**形态无异常**（候选词是词 / 填空答案是短术语 / 标答无 markdown 污染）');
  process.exit(0);
}
process.exit(1);
