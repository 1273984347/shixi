/** 修复验证（诊断工具）：空括号"（ ）"nowrap 整体断行 */
const path = require('path');
const { openBrowser, openPage } = require('./_probe');

(async () => {
  // ⚠️ 本探针是**多页**的（一个 browser、两个视口各开一页）⇒ 用 openBrowser + openPage，
  //    保持 browser 生命周期在循环外——若在循环里 openProbe，每次新建的 browser 不会被关掉。
  const browser = await openBrowser();
  for (const vp of [{ width: 420, height: 860 }, { width: 360, height: 740 }]) {
    const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { page, errs } = await openPage(browser, { pageOpts: { viewport: vp }, settleMs: 500, autoDialog: false, url: url, label: "probe-fix" });
    const res = await page.evaluate(() => {
      applyFontScale(1.3);
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
      const stem = '1840年以前，中国封建社会文化的核心是（ ）';
      App.currentQuiz = {
        questions: [{ stem, opts: ['A. 墨家思想', 'B. 法家思想', 'C. 道家思想', 'D. 儒家思想'], ans: 'D', hint: '', diff: '' },
                    { stem: '占位', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '', diff: '' }],
        index: 0, correct: 0, unscored: 0, combo: 1, answered: false, selected: null, answers: [], mode: 'normal', deadline: 0
      };
      // v3.48.1：去掉 renderMain()——「先设 currentQuiz 再 renderMain」会撞上
      // index.html renderMain() 的**半会话自愈**（v3.41.0）：它看到 currentQuiz 已赋值但 DOM 里
      // 还没有 .quiz-view，就判定为「残状态」并把 currentQuiz 清成 null ⇒ 随后的 renderQuiz() 崩。
      // 应用的 startQuiz() 走的正是「直接 renderQuiz()」这条路 ⇒ 探针照抄即可。
      App.currentView = 'quiz'; renderHeader(); renderQuiz();
      const el = document.querySelector('.quiz-stem');
      const sp = el.querySelector('.stem-paren');
      // 量括号对是否与前一字符同行：用 Range 取括号前字符与括号内字符的客户端矩形 top
      const textNode = el.firstChild;
      const idx = textNode.textContent.length - 1; // "（"前的最后一个字符位置（"（"在 span 里，前节点末尾是"是"）
      const r1 = document.createRange(); r1.setStart(textNode, idx); r1.setEnd(textNode, idx + 1);
      const tPrev = r1.getBoundingClientRect().top;
      const tParen = sp.getBoundingClientRect().top;
      const cs = getComputedStyle(el);
      return {
        nowrap: sp ? getComputedStyle(sp).whiteSpace : 'NO SPAN',
        sameLine: Math.abs(tPrev - tParen) < 2,
        prevTop: Math.round(tPrev), parenTop: Math.round(tParen),
        lines: Math.round(el.getBoundingClientRect().height / parseFloat(cs.lineHeight)),
        text: el.textContent
      };
    });
    const tag = vp.width + 'x' + vp.height;
    await page.screenshot({ path: path.join(__dirname, '..', 'tmpe', 'probe', 'F-paren-' + tag + '.png') });
    console.log(tag, JSON.stringify(res), '| 页面错误:', errs.length ? errs.join(';') : '无');
    await page.close();
  }
  await browser.close();
})();
