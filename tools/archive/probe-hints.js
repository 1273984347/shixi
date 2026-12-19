/** v3.34.0 种子题解析补全验证（诊断工具） */
const path = require('path');
const { openProbe } = require('./_probe');

(async () => {
  const url = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
  const { browser, page, errs } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 800, autoDialog: false, url: url, label: "probe-hints" });
  const out = await page.evaluate(() => {
    let total = 0, noHint = 0, byCourse = {};
    for (const cid of Object.keys(BANK)) {
      const kn = BANK[cid].knowledge || {};
      for (const nid of Object.keys(kn)) {
        for (const q of kn[nid]) {
          total++;
          if (!(q.hint || '').trim()) noHint++;
          byCourse[cid] = (byCourse[cid] || 0) + 1;
        }
      }
    }
    return { total, noHint, byCourse, version: Store.VERSION };
  });
  // 抽查一道种子题：答题反馈含解析+辨析
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'westernization' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  out.spotCheck = await page.evaluate(() => {
    const q = App.currentQuiz; const question = q.questions[0];
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
    const hint = document.querySelector('.fb-hint');
    return { stem: question.stem.slice(0, 14), hasHintEl: !!hint, hasBx: hint ? hint.textContent.includes('【辨析】') : false, len: hint ? hint.textContent.length : 0 };
  });
  console.log(JSON.stringify(out, null, 2));
  console.log('页面错误:', errs.length ? errs.join(';') : '无');
  await browser.close();
})();
