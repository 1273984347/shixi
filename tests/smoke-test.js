/**
 * 冒烟测试：验证 index.html 加载新题库后无运行时报错，
 * 并覆盖三种答题路径（答对 / 答错 / 无答案题）。
 * 用法: node tests/smoke-test.js   （在项目根目录运行）
 */
const { launchApp } = require('./common');

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 1200 });

  const info = await page.evaluate(() => {
    const out = { bankLoaded: false, counts: {}, noAnsInBank: 0 };
    if (typeof window.BANK_EXT === 'object') {
      out.bankLoaded = true;
      for (const cid in window.BANK_EXT) {
        let n = 0, noAns = 0;
        for (const node in window.BANK_EXT[cid].knowledge) {
          window.BANK_EXT[cid].knowledge[node].forEach(q => { n++; if (!q.ans) noAns++; });
        }
        out.counts[cid] = n;
        out.noAnsInBank += noAns;
      }
    }
    out.hasQuizFn = typeof window.renderQuiz === 'function' || typeof renderQuiz === 'function';
    out.bodyLen = document.body.innerHTML.length;
    out.unlockedNodes = document.querySelectorAll('.tree-node.unlocked').length;   // v3.58.0：地图冒烟——启动后至少渲染出 1 个可进入节点
    return out;
  });
  console.log('题库加载: ' + info.bankLoaded);
  console.log('各课程题量: ' + JSON.stringify(info.counts));
  console.log('无答案题数: ' + info.noAnsInBank);
  console.log('页面渲染长度: ' + info.bodyLen);
  console.log('地图可进入节点: ' + info.unlockedNodes);

  // 直接调用内部函数验证三条答题分支（不依赖 UI 点击路径）
  // v3.29.0：renderFeedback 改返回 {cls,icon,title,sub,body} 结构化对象（由 renderQuiz 装配反馈条）
  // v3.58.0：hasQuizFn/noAnsInBank/unlockedNodes 接入判定——此前 hasQuizFn 只打印不判定，
  // renderQuiz 被重构掉冒烟照样绿（审计 D6）；题库无答案与地图可达也属冒烟底线。
  const logic = await page.evaluate(() => {
    const withAns = { stem: 'T1', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B', hint: '' };
    const noAns = { stem: 'T2', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: null, hint: '' };
    const txt = (fb) => [fb.title, fb.sub, fb.body].join('');
    return {
      fbCorrect: txt(renderFeedback(withAns, 'B')).includes('答对了'),
      fbWrong: txt(renderFeedback(withAns, 'A')).includes('答错了'),
      fbWrongSlim: txt(renderFeedback(withAns, 'A')).includes('正确答案') && !txt(renderFeedback(withAns, 'A')).includes('A. a'),
      fbPending: txt(renderFeedback(noAns, 'A')).includes('未提供标准答案'),
      fbPendingNoWrong: !txt(renderFeedback(noAns, 'A')).includes('答错了')
    };
  });
  console.log('答对反馈: ' + logic.fbCorrect);
  console.log('答错反馈: ' + logic.fbWrong + ' / 瘦身短行: ' + logic.fbWrongSlim);
  console.log('无答案提示: ' + logic.fbPending + ' / 未误判为答错: ' + logic.fbPendingNoWrong);

  await browser.close();

  const allOk = info.bankLoaded && info.hasQuizFn && info.noAnsInBank === 0 && info.unlockedNodes > 0
    && logic.fbCorrect && logic.fbWrong && logic.fbWrongSlim
    && logic.fbPending && logic.fbPendingNoWrong && errors.length === 0;
  console.log('\n运行时错误: ' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
  console.log('冒烟结果: ' + (allOk ? 'PASS' : 'FAIL'));
  process.exit(allOk ? 0 : 1);
})();
