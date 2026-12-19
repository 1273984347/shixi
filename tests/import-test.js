/**
 * 时习 · 导入卷专项回归测试（v3.94.0）
 *
 * 为什么要它：导入卷此前只收 **4 选项 + A–D 答案** —— 解析器与 Store 净化白名单都写死。
 *   ⇒ 用户导入考研新题型卷（Part B 段落排序，**7~8 个候选项**）⇒ 题目被**整段丢弃**，
 *   且导入提示只说「导入成功 0 题」，用户完全无从察觉（同 v3.66.0 I11 的失明问题）。
 *
 * 本文件覆盖：
 *   A. 解析器：5~8 选项 / A~H 答案；**4 选项题的旧行为逐字等价**（答案闸门）；
 *      答案越界 ⇒ 置空（不判分）而非判错；
 *   B. Store 净化白名单：7 选项 + G 放行、9 选项丢弃、答案越界清空、
 *      **注入面仍封死**（选项首字符非字母 ⇒ 丢；答案含 HTML ⇒ 清空）；
 *   C. 渲染与键盘：8 选项题渲染出 data-ans E~H，且按 h 键能选中 H；
 *   D. 选项乱序：多选题答案**逐字母重映射**（v3.94.0 顺带修的既有缺陷）；
 *      匹配题（match:true）**绝不乱序**（段落池顺序本身就是题目内容）。
 *
 * 用法：node tests/import-test.js
 */
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

const OPT8 = ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h'];

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });
  await page.waitForFunction(() => typeof App !== 'undefined' && typeof parseQuestions === 'function', null, { timeout: 20000 });

  // ============ A. 解析器 ============
  const a = await page.evaluate(() => {
    const q7 = ['1、This is a seven option question about the text.',
      'A. optA', 'B. optB', 'C. optC', 'D. optD', 'E. optE', 'F. optF', 'G. optG', '答案：G'].join('\n');
    const q8 = ['1、This is an eight option question about the text.',
      'A. optA', 'B. optB', 'C. optC', 'D. optD', 'E. optE', 'F. optF', 'G. optG', 'H. optH', '答案：H'].join('\n');
    const q4 = ['1、This is a classic four option question about the text.',
      'A. optA', 'B. optB', 'C. optC', 'D. optD', '答案：A'].join('\n');
    // ⚠️ v3.95.0：此构造的口径变了 —— 旧版断言「答案在 A~D ⇒ 只用前 4 个选项」是
    //   **v3.94.0 闸门**的产物（该闸门已被废除，见 import-multi-test.js）。
    //   新口径下「选项字母连续」才是真判据：本题选项 A~D 收完后，下一题若**从 A 重新起头**
    //   （A. xxx）⇒ 字母不连续 ⇒ 立即停止 ⇒ 本题仍是 4 个选项（下一题选项不被吞）。
    //   而「E. e1」这种**字母连续**的续行，在新口径下属于本题的第 5 个选项（真 5 选项题）。
    //   ⇒ 吞并构造改用「下一题从 A 起头」，这才是真实的误吞形态。
    const qSwallow = ['1、First question of this file.',
      'A. a1', 'B. b1', 'C. c1', 'D. d1', '答案：A',
      '2、Second question of this file.', 'A. a2', 'B. b2', 'C. c2', 'D. d2', '答案：B'].join('\n');
    // 答案越界：只有 4 个选项，答案写 E
    const qOob = ['1、Answer points to a letter outside the option list.',
      'A. a1', 'B. b1', 'C. c1', 'D. d1', '答案：E'].join('\n');
    // 同行内联 8 选项
    const qInline = ['1、Inline eight options on a single line question here.',
      'A. a B. b C. c D. d E. e F. f G. g H. h', '答案：H'].join('\n');
    const r7 = parseQuestions(q7), r8 = parseQuestions(q8), r4 = parseQuestions(q4);
    const rs = parseQuestions(qSwallow), ro = parseQuestions(qOob), ri = parseQuestions(qInline);
    return {
      n7: r7.length, o7: (r7[0] && r7[0].opts || []).length, a7: r7[0] && r7[0].ans,
      n8: r8.length, o8: (r8[0] && r8[0].opts || []).length, a8: r8[0] && r8[0].ans,
      n4: r4.length, o4: (r4[0] && r4[0].opts || []).length, a4: r4[0] && r4[0].ans,
      oSwallow: (rs[0] && rs[0].opts || []).length, aSwallow: rs[0] && rs[0].ans,
      oOob: (ro[0] && ro[0].opts || []).length, aOob: ro[0] && ro[0].ans,
      oInline: (ri[0] && ri[0].opts || []).length, aInline: ri[0] && ri[0].ans
    };
  });
  check('解析器：7 选项题被认出（ans=G）', a.n7 === 1 && a.o7 === 7 && a.a7 === 'G', JSON.stringify(a));
  check('解析器：8 选项题被认出（ans=H）', a.n8 === 1 && a.o8 === 8 && a.a8 === 'H', JSON.stringify(a));
  check('解析器：4 选项题旧行为不变（ans=A）', a.n4 === 1 && a.o4 === 4 && a.a4 === 'A', JSON.stringify(a));
  check('解析器：下一题选项不被吞进来（下一题从 A 重新起头 ⇒ 字母不连续 ⇒ 停）', a.oSwallow === 4 && a.aSwallow === 'A', JSON.stringify(a));
  check('解析器：答案越界（4 选项却答 E）⇒ 置空不判分', a.oOob === 4 && a.aOob === '', JSON.stringify(a));
  check('解析器：同行内联 8 选项被认出（ans=H）', a.oInline === 8 && a.aInline === 'H', JSON.stringify(a));

  // ============ B. Store 导入净化白名单 ============
  const b = await page.evaluate(() => {
    Store.data.importBank = {
      'f:ok7.md': [{ stem: '七选项题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g'], ans: 'G', hint: '' }],
      'f:bad9.md': [{ stem: '九选项题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h', 'I. i'], ans: 'A', hint: '' }],
      'f:oob.md': [{ stem: '越界答案题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'G', hint: '' }],
      'f:inject.md': [{ stem: '注入题', opts: ['" onerror="alert(1)', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' }],
      'f:htmlans.md': [{ stem: 'HTML 答案题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: '<img src=x onerror=alert(1)>', hint: '' }]
    };
    Store._sanitizeImported();
    const ib = Store.data.importBank;
    return {
      ok7: (ib['f:ok7.md'] || [])[0] || null, bad9: ib['f:bad9.md'] || null,
      oob: (ib['f:oob.md'] || [])[0] || null, inject: ib['f:inject.md'] || null,
      htmlans: (ib['f:htmlans.md'] || [])[0] || null
    };
  });
  check('净化：7 选项 + 答案 G 被放行', !!b.ok7 && b.ok7.opts.length === 7 && b.ok7.ans === 'G', JSON.stringify(b.ok7));
  check('净化：9 选项（超上限）被丢弃', b.bad9 === null, JSON.stringify(b.bad9));
  check('净化：答案越界（G 但只有 4 选项）⇒ 答案清空', !!b.oob && b.oob.ans === '', JSON.stringify(b.oob));
  check('净化：选项首字符非字母（data-ans 注入面）⇒ 该题被丢', b.inject === null, JSON.stringify(b.inject));
  check('净化：答案含 HTML ⇒ 清空（TD-03 攻击面仍封死）', !!b.htmlans && b.htmlans.ans === '', JSON.stringify(b.htmlans));

  // ============ C. 渲染与键盘（8 选项） ============
  const c = await page.evaluate(() => {
    Store.data.importBank = {
      'f:kbd.md': [{ stem: '八选项键盘测试题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g', 'H. h'], ans: 'H', hint: '' }]
    };
    App.currentCourse = '201';
    App.currentNode = { type: 'year', id: '__import__', course: '201' };
    App.currentQuiz = null;
    startQuiz();
    return {
      letters: Array.from(document.querySelectorAll('.quiz-option')).map(b => b.getAttribute('data-ans')),
      texts: Array.from(document.querySelectorAll('.quiz-option .option-text')).map(t => t.textContent.trim())
    };
  });
  check('渲染：8 选项题给出 data-ans A~H', c.letters.join(',') === 'A,B,C,D,E,F,G,H', JSON.stringify(c.letters));
  check('渲染：8 个选项正文都正确剥离了字母前缀', c.texts.length === 8 && c.texts.every(t => /^[a-h]$/.test(t)), JSON.stringify(c.texts));
  await page.keyboard.press('h');
  await page.waitForTimeout(300);
  const sel = await page.evaluate(() => {
    const b = document.querySelector('.quiz-option.selected');
    return b ? b.getAttribute('data-ans') : null;
  });
  check('键盘：按 h 键能选中第 8 个选项（H）', sel === 'H', 'selected=' + sel);

  // ============ D. 选项乱序 ============
  const d = await page.evaluate(() => {
    const L = 'ABCDEFGH';
    const q = { stem: '多选乱序测试', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'AC', multi: true };
    const out = shuffleOptionsWithOrder(q, [2, 0, 3, 1]);
    const origTexts = q.opts.filter((o, i) => 'AC'.includes(L[i])).map(o => o.slice(3)).sort();
    const newTexts = out.opts.filter((o, i) => String(out.ans).includes(L[i])).map(o => o.slice(3)).sort();
    const mq = { stem: '匹配题', opts: ['A. a', 'B. b', 'C. c', 'D. d', 'E. e', 'F. f', 'G. g'], ans: 'C', match: true };
    const mOut = shuffleOptions(mq);
    return {
      ans: out.ans, nAns: String(out.ans).length,
      sameSet: JSON.stringify(origTexts) === JSON.stringify(newTexts),
      matchSame: mOut.opts.join('|') === mq.opts.join('|'),
      matchNoOrder: !mOut._order
    };
  });
  check('乱序：多选题答案逐字母重映射（答案项文本集合不变）', d.nAns === 2 && d.sameSet === true, JSON.stringify(d));
  check('乱序：匹配题（match:true）不被乱序（段落池顺序即题目内容）', d.matchSame === true && d.matchNoOrder === true, JSON.stringify(d));

  check('页面无 JS 错误', errors.length === 0, JSON.stringify(errors).slice(0, 300));
  await browser.close();

  for (const r of results) console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
  console.log('\n导入卷专项测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
  if (failed) process.exit(1);
})();