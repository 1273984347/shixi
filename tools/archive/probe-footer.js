/** 桌面反馈条三态几何验证（诊断工具）：统一槽高 + 按钮恒位 */
const path = require('path');
const { openProbe } = require('./_probe');

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errs } = await openProbe({ pageOpts: { viewport: { width: 936, height: 900 } }, settleMs: 500, autoDialog: false, url: url, label: "probe-footer" });
  const out = {};

  const measure = async (tag) => {
    out[tag] = await page.evaluate(() => {
      const f = document.querySelector('.quiz-footer');
      const btn = f.querySelector('.btn-primary');
      const hint = f.querySelector('.fb-hint');
      const fr = f.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      return {
        footer: { y: Math.round(fr.y), h: Math.round(fr.height) },
        btn: { x: Math.round(br.x), y: Math.round(br.y), h: Math.round(br.height), visible: br.top >= 0 && br.bottom <= innerHeight },
        hintH: hint ? Math.round(hint.getBoundingClientRect().height) : null,
        cls: f.className
      };
    });
    await page.screenshot({ path: path.join(__dirname, '..', 'tmpe', 'probe', 'G-' + tag + '.png') });
  };

  // 1 答题中
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  await measure('1-pending');

  // 2 答对（带解析）
  await page.evaluate(() => {
    const q = App.currentQuiz; const question = q.questions[0];
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(200);
  await measure('2-correct-hinthas');

  // 3 答对无解析（用户报障场景：洋务运动题）
  await page.evaluate(() => { document.querySelector('#quiz-next').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.questions[q.index] = { stem: '洋务运动的时间范围是？', opts: ['A. 19世纪90年代到20世纪初', 'B. 19世纪60年代到90年代', 'C. 19世纪40年代到60年代', 'D. 20世纪初到五四运动'], ans: 'B', hint: '', diff: '' };
    renderQuiz();
    q.selected = 'B';
    document.querySelector('.quiz-option[data-ans="B"]').click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(200);
  await measure('3-correct-hintempty');

  // 4 答错带解析
  await page.evaluate(() => { document.querySelector('#quiz-next').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz; const question = q.questions[q.index];
    const wrong = question.opts.map(o => o[0]).find(l => l !== question.ans);
    q.selected = wrong;
    document.querySelector(`.quiz-option[data-ans="${wrong}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(200);
  await measure('4-wrong-hinthas');

  // 5 答错无解析（用户 Element 4 场景）
  await page.evaluate(() => { document.querySelector('#quiz-next').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.questions[q.index] = { stem: '五四运动的口号是？', opts: ['A. 外争主权内除国贼', 'B. 民主与科学', 'C. 打倒列强除军阀', 'D. 停止内战一致抗日'], ans: 'A', hint: '', diff: '' };
    renderQuiz();
    const question = q.questions[q.index];
    q.selected = 'C';
    document.querySelector('.quiz-option[data-ans="C"]').click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(200);
  await measure('5-wrong-hintempty');

  const hs = Object.entries(out).map(([k, v]) => v.footer.h);
  const bys = Object.entries(out).map(([k, v]) => v.btn.y);
  const bxs = Object.entries(out).map(([k, v]) => v.btn.x);
  out.summary = {
    footerHeights: hs,
    allSameHeight: hs.every(h => h === hs[0]),
    btnXs: bxs,
    allSameBtnX: bxs.every(x => x === bxs[0]),
    btnYs: bys,
    allSameBtnY: bys.every(y => y === bys[0])
  };
  console.log(JSON.stringify(out, null, 2));
  console.log('页面错误:', errs.length ? errs.join(';') : '无');
  await browser.close();
})();
