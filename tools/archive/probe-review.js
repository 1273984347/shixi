/** v3.33.2 review 边界探针（诊断工具）：大字号溢出/引号题干/矮视口/pending 态 */
const path = require('path');
const { openProbe } = require('./_probe');

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errs } = await openProbe({ pageOpts: { viewport: { width: 936, height: 900 } }, settleMs: 500, autoDialog: false, url: url, label: "probe-review" });
  const out = {};
  const measureFooter = async (tag, shotName) => {
    out[tag] = await page.evaluate(() => {
      const f = document.querySelector('.quiz-footer');
      const fr = f.getBoundingClientRect();
      const head = f.querySelector('.fb-head');
      const hint = f.querySelector('.fb-hint');
      const btn = f.querySelector('.btn-primary');
      const hr = head ? head.getBoundingClientRect() : null;
      const tr = hint ? hint.getBoundingClientRect() : null;
      const br = btn.getBoundingClientRect();
      return {
        footer: { top: Math.round(fr.top), bottom: Math.round(fr.bottom), h: Math.round(fr.height) },
        headOverflow: hr ? (hr.top < fr.top || hr.bottom > fr.bottom) : null,
        headH: hr ? Math.round(hr.height) : null,
        hintOverflow: tr ? (tr.top < fr.top || tr.bottom > fr.bottom) : null,
        hintScrolls: hint ? hint.scrollHeight > hint.clientHeight : null,
        btnInside: br.top >= fr.top && br.bottom <= fr.bottom
      };
    });
    await page.screenshot({ path: path.join(__dirname, '..', 'tmpe', 'probe', 'R-' + shotName + '.png') });
  };
  const answer = (letter) => page.evaluate((l) => {
    document.querySelector(`.quiz-option[data-ans="${l}"]`).click();
    document.querySelector('#quiz-submit').click();
  }, letter);

  // 场景1：fz=1.3 答错态（head 最长：标题+你选/正确+fb-note+存疑按钮）
  await page.evaluate(() => {
    applyFontScale(1.3);
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const q = App.currentQuiz; const question = q.questions[0];
    const wrong = question.opts.map(o => o[0]).find(l => l !== question.ans);
    q.selected = wrong;
  });
  await answer(await page.evaluate(() => App.currentQuiz.questions[0].opts.map(o => o[0]).find(l => l !== App.currentQuiz.questions[0].ans)));
  await page.waitForTimeout(200);
  await measureFooter('1-wrong-fz13', '1-wrong-fz13');

  // 场景2：fz=1.3 答对 + 159 字最长解析（hint 槽滚动）
  await page.evaluate(() => { document.querySelector('#quiz-next').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.questions[q.index] = { stem: '决定实现"两个一百年"奋斗目标、实现中华民族伟大复兴的关键一招是（ ）', opts: ['A. 全面深化改革', 'B. 全面依法治国', 'C. 全面从严治党', 'D. 全面建成小康社会'], ans: 'A', hint: '台盟由谢雪红等台湾籍人士发起，1947年11月12日在香港成立（选在孙中山诞辰纪念日）。官方试题页题干作"12月1日"，与通行记载有出入，属题干转写差异；四个选项中1947年成立的民主党派唯一指向台盟', diff: '' };
    renderQuiz();
    q.selected = 'A';
  });
  await answer('A');
  await page.waitForTimeout(200);
  out.stemParenQuoted = await page.evaluate(() => {
    const el = document.querySelector('.quiz-stem');
    const sp = el.querySelector('.stem-paren');
    return { spanOk: !!sp, spanText: sp ? sp.textContent : null, htmlLeak: el.innerHTML.includes('&lt;span') };
  });
  await measureFooter('2-correct-longhint-fz13', '2-correct-longhint-fz13');

  // 场景3：矮视口 700px 高 + fz1.3，长解析答错：按钮零滚动可见
  await page.setViewportSize({ width: 936, height: 700 });
  await page.waitForTimeout(200);
  await page.evaluate(() => { document.querySelector('#quiz-next').click(); });
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    q.questions[q.index] = { stem: '矮视口边界题（ ）', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '台盟由谢雪红等台湾籍人士发起，1947年11月12日在香港成立（选在孙中山诞辰纪念日）。官方试题页题干作"12月1日"，与通行记载有出入，属题干转写差异；四个选项中1947年成立的民主党派唯一指向台盟', diff: '' };
    renderQuiz();
    q.selected = 'C';
  });
  await answer('C');
  await page.waitForTimeout(200);
  out.shortViewport = await page.evaluate(() => {
    const btn = document.querySelector('.quiz-footer .btn-primary');
    const b = btn.getBoundingClientRect();
    return { btnVisibleZeroScroll: b.top >= 0 && b.bottom <= innerHeight, vh: innerHeight };
  });
  await page.screenshot({ path: path.join(__dirname, '..', 'tmpe', 'probe', 'R-3-short-vh.png') });

  console.log(JSON.stringify(out, null, 2));
  console.log('页面错误:', errs.length ? errs.join(';') : '无');
  await browser.close();
})();
