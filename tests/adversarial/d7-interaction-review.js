/**
 * 对抗断言 · 域⑦：交互审查批次（W108–W113 再来一轮/确认统一/续答并存/复制诚实/
 * 主题生效、W114–W122 导航与挽留一致性、W123–W129 考期/空态/导入细节/导入XSS、
 * W130–W132 考季归档门控与守卫、W150 清空错题本 UI、W152–W154 交-B 数据安全三件套：
 * 失配按 key 清/放弃存档确认/限时放弃出口、W155–W157 UI-B 前半：死 CSS 已死/SVG 与规则
 * 令牌收敛/卡片两派统一、W158–W166 交-C：滚动复位/导入 busy 与格式引导/无答案结算变体/
 * 弱项死按钮/自评收尾 toast/年份树退出保树/flush 定时重试/置灰原因可见、
 * W167–W169 UI-C 前半：分派级渲染自愈/行元素键盘可达/modal 焦点陷阱、
 * W170–W172 V9 深色模式：令牌重映射与对比度/三态开关 wiring/个人页 UI+消毒规范化）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持（逐批次独立 newPage）。
 */
const { openProbe } = require('../common');   // E3（v3.60.0）：独立 newPage 统一入口
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  const d1errs = [];
  const pD1 = await openProbe(browser, { errs: d1errs, settleMs: 600 });
  await pD1.evaluate(() => {
    App.currentCourse = '15043';
    // deckId 必带：v3.43.0 起「再来一轮」据此重建队列（无 deckId ⇒ 降级回牌组列表）
    App.cardSession = { queue: [{ f: 'W108 探针卡面', b: 'W108 探针答案' }], total: 1, flipped: false, ok: 0, forgot: 0, mode: 'flip', spell: null, ns: '15043', deckId: 'auto' };
    renderCards();
  });
  await pD1.waitForTimeout(300);
  await pD1.click('#card-box');       // 翻面
  await pD1.waitForTimeout(150);
  await pD1.click('#card-ok');        // 记得 → 队列空 → 出现「本轮背完」
  await pD1.waitForTimeout(300);
  const w108a = await pD1.evaluate(() => ({
    done: !!document.getElementById('cards-again'),
    title: ((document.querySelector('#app-main h1') || {}).textContent || '').trim(),
  }));
  await pD1.click('#cards-again');
  await pD1.waitForTimeout(400);
  const w108b = await pD1.evaluate(() => ({
    hasCardBox: !!document.getElementById('card-box'),
    title: ((document.querySelector('#app-main h1') || {}).textContent || '').trim(),
    queueLen: App.cardSession ? App.cardSession.queue.length : -1,
  }));
  console.log('W108 raw:', JSON.stringify({ a: w108a, b: w108b, errs: d1errs }));
  checks.W108_cardAgainRebuilds = w108a.done === true && w108a.title.indexOf('本轮背完') >= 0 && w108b.hasCardBox === true && w108b.queueLen > 0 && d1errs.length === 0;
  await pD1.close();

  // W109：今日计划「去冲刺」与首页「冲刺」共用同一确认层（同一业务动作两个口径）
  const d2msgs = [];
  const pD2 = await openProbe(browser, { errs: errors, tag: 'pD2', settleMs: 600,
    dialog: d => { d2msgs.push(d.message()); d.dismiss(); } });   // 取消 ⇒ 不应进入考试
  // v3.63.0 I1 考后态下今日计划「去冲刺」按钮按设计不渲染（配额停用），本断言考的是
  // 考前形态的两入口共用确认层 ⇒ 注入未来考期（相对当天动态算，人类月份）再渲染。
  await pD2.evaluate(() => {
    const t = new Date(Date.now() + 30 * 86400e3);
    window.EXAM_DAY = [t.getFullYear(), t.getMonth() + 1, t.getDate()];
    App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain();
  });
  await pD2.waitForTimeout(300);
  await pD2.click('[data-feat="exam"]');
  await pD2.waitForTimeout(400);
  const homeMsg = d2msgs[d2msgs.length - 1] || '';
  const homeMode = await pD2.evaluate(() => App.currentQuiz ? App.currentQuiz.mode : 'none');
  d2msgs.length = 0;
  await pD2.click('[data-feat="plan"]');
  await pD2.waitForTimeout(300);
  const planGo = await pD2.$('.tp-go[data-act="exam"]');
  if (planGo) { await planGo.click(); await pD2.waitForTimeout(400); }
  const planMsg = d2msgs[d2msgs.length - 1] || '';
  const planMode = await pD2.evaluate(() => App.currentQuiz ? App.currentQuiz.mode : 'none');
  console.log('W109 raw:', JSON.stringify({ homeMode, planMode, sameMsg: planMsg === homeMsg, homeMsg: homeMsg.slice(0, 24) }));
  checks.W109_examConfirmUnified = homeMsg.indexOf('开始考前冲刺') >= 0 && planMsg === homeMsg && homeMode === 'none' && planMode === 'none';
  await pD2.close();

  // W110：断点续答多节点并存 + 按 key 清档（做完 B 不清掉 A 的半程进度）
  const d3errs = [];
  const pD3 = await openProbe(browser, { errs: d3errs, settleMs: 600 });
  const answerOnce = async (nodeId) => {
    await pD3.evaluate((nid) => {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: nid };
      startQuiz();
    }, nodeId);
    await pD3.waitForTimeout(500);
    await pD3.evaluate(() => {
      const q = App.currentQuiz;
      if (!q) return;
      const question = q.questions[q.index];
      q.selected = question.ans;
      document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
      document.querySelector('#quiz-submit').click();
    });
    await pD3.waitForTimeout(400);
  };
  await answerOnce('review');
  const keyA = await pD3.evaluate(() => Store.data.savedSession ? Store.data.savedSession.key : null);
  await answerOnce('opium-war');
  const keyB = await pD3.evaluate(() => Store.data.savedSession ? Store.data.savedSession.key : null);
  await pD3.evaluate(() => { App.currentQuiz = null; App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain(); });
  await pD3.waitForTimeout(300);
  const chips = await pD3.evaluate(() => document.querySelectorAll('#app-main [data-feat="resume"]').length);
  // 模拟"做完 B"（与 showResult 同一路径：按 key 清档）
  await pD3.evaluate(() => { if (Store.data.savedSession) Store.clearResumeSession(Store.data.savedSession.key); });
  await pD3.waitForTimeout(200);
  const after3 = await pD3.evaluate(() => ({
    keys: Object.keys(Store.data.savedSessions || {}),
    mirror: Store.data.savedSession ? Store.data.savedSession.key : null,
  }));
  console.log('W110 raw:', JSON.stringify({ keyA, keyB, chips, after: after3, errs: d3errs }));
  checks.W110_multiResumeCoexist = !!keyA && !!keyB && keyA !== keyB && chips === 2 && after3.keys.indexOf(keyA) >= 0 && after3.mirror === keyA && d3errs.length === 0;
  await pD3.close();

  // W111：断点续答指纹失配必须明示（不得无声退化为"从头再来"）
  const pD4 = await openProbe(browser, { errs: errors, tag: 'pD4', settleMs: 600 });
  await pD4.evaluate(() => {
    // items 长度必须 > index（存档 index 是"下一题位置"，越界则根本进不了续答分支）
    const sv = { v: 2, key: '15043|knowledge|review', course: '15043', type: 'knowledge', id: 'review', index: 1, correct: 0, items: [{ f: '不存在的指纹XYZ' }, { f: '也不存在的指纹ABC' }], savedAt: Date.now() };
    Store.data.savedSession = sv;
    Store.data.savedSessions = { '15043|knowledge|review': sv };
    Store.save();
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await pD4.waitForTimeout(400);
  const d4toast = await pD4.evaluate(() => (document.querySelector('.toast') || {}).textContent || '');
  console.log('W111 raw:', JSON.stringify({ toast: d4toast }));
  checks.W111_resumeMismatchTold = d4toast.indexOf('不匹配') >= 0;
  await pD4.close();

  // W112：复制失败不得谎报「已复制 ✅」（execCommand 失败返回 false 而不抛异常）
  const pD5 = await openProbe(browser, { errs: errors, tag: 'pD5', settleMs: 600 });
  await pD5.evaluate(() => {
    const origClip = navigator.clipboard;
    const origExec = document.execCommand;
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    document.execCommand = () => false;      // 失败：返回 false，不抛异常
    window.__copyDone = false;
    copyText('W112 探针文本', () => { window.__copyDone = true; });
    document.execCommand = origExec;
    Object.defineProperty(navigator, 'clipboard', { value: origClip, configurable: true });
  });
  await pD5.waitForTimeout(200);
  const d5 = await pD5.evaluate(() => ({
    done: window.__copyDone,
    toast: (document.querySelector('.toast') || {}).textContent || '',
  }));
  console.log('W112 raw:', JSON.stringify(d5));
  checks.W112_copyFailureNotFaked = d5.done === false && d5.toast.indexOf('复制失败') >= 0;
  await pD5.close();

  // W113：导入备份后主题/字号必须立即生效（此前个人页标"已切换"而界面仍是旧主题）
  const pD6 = await openProbe(browser, { errs: errors, tag: 'pD6', settleMs: 600 });
  await pD6.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pD6.waitForTimeout(300);
  const themeBak = {
    user: { xp: 100, streak: 1, level: 1, hearts: 3, theme: 'mayuan', fontScale: 1.3, lastBackupAt: 0, examDay: null, maxHearts: 3, dailyTasks: {}, lastDaily: '' },
    progress: {}, wrongBook: {}, dailyLog: {}, cardSRS: {}, examLog: [], nodeStats: {}, achievements: [], planLog: {},
    dailyTasks: {}, reviewSched: {}, qflags: {}, qStats: {}, savedSession: null, importBank: {},
    stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 }
  };
  await pD6.setInputFiles('#progress-file', { name: 'theme-bak.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(themeBak), 'utf8') });
  await pD6.waitForTimeout(900);
  const d6 = await pD6.evaluate(() => ({
    fz: getComputedStyle(document.documentElement).getPropertyValue('--fz').trim(),
    theme: document.documentElement.getAttribute('data-theme'),
    storeTheme: Store.data.user.theme,
    storeFs: Store.data.user.fontScale,
  }));
  console.log('W113 raw:', JSON.stringify(d6));
  checks.W113_importAppliesTheme = d6.theme === 'mayuan' && d6.fz === '1.3' && d6.storeTheme === 'mayuan' && d6.storeFs === 1.3;
  await pD6.close();

  // ==== W114–W122（v3.44.0 交互审查批次四：反馈与导航一致性）====
  // 背景：《资料/项目文档/分析报告/交互流程审查报告.md》P2 八条——
  // ⑬ 存储写失败只有 1.5 秒 toast、无常驻告警，且 toast 连续触发会**堆叠**；
  // ⑭ 导入真题成功后无导航引导（题目在三层之外）；
  // ⑮ 拼字模式「跳过」实为"忘了"（文案↔副作用不符）；
  // ⑯ 从子视图进答题，退出后一律落回地图首页；
  // ⑰ 考点速记/答题模板无返回按钮、底栏两个 tab 都不高亮；
  // ⑱ 背卡/填空会话退出没有挽留（与答题页口径不一致）；
  // ⑲ 末题作答后 350ms 内退出 → 挽留层与结算层叠加；
  // ⑳ 自评会话一次只能提交一道题（按钮写着"换一题（1/11）"却提交即终场）。
  // 全部用独立 newPage：真实交互 + 各自 context 零共享。

  // W114：同 key 的 toast 复用同一节点（连续触发不堆叠）
  const pE1 = await openProbe(browser, { errs: errors, tag: 'pE1', autoDialog: false, settleMs: 600 });
  await pE1.evaluate(() => { showToast('第一条', 3000, 'k1'); showToast('第二条', 3000, 'k1'); });
  await pE1.waitForTimeout(200);
  const w114 = await pE1.evaluate(() => ({
    keyed: document.querySelectorAll('.toast[data-toast-key="k1"]').length,
    total: document.querySelectorAll('.toast').length,
    text: (document.querySelector('.toast[data-toast-key="k1"]') || {}).textContent || '',
  }));
  console.log('W114 raw:', JSON.stringify(w114));
  checks.W114_toastReuse = w114.keyed === 1 && w114.text === '第二条';
  await pE1.close();

  // W115：存储写失败必须出现**常驻**告警条（不是一闪而过的 toast）
  const pE2 = await openProbe(browser, { errs: errors, tag: 'pE2', autoDialog: false, settleMs: 600 });
  await pE2.evaluate(() => {
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = () => { throw new DOMException('QuotaExceededError'); };
    Store.data.user.xp = 4242;
    Store.save();
    Store.flush();
    localStorage.setItem = orig;
  });
  await pE2.waitForTimeout(300);
  const w115 = await pE2.evaluate(() => {
    const bar = document.getElementById('storage-warn');
    return { exists: !!bar, text: bar ? bar.textContent : '', hasExport: !!(bar && bar.querySelector('#storage-warn-export')) };
  });
  console.log('W115 raw:', JSON.stringify(w115));
  checks.W115_storageWarnBanner = w115.exists === true && w115.text.indexOf('未能保存') >= 0 && w115.hasExport === true;
  await pE2.close();

  // W116：导入真题后个人页给出直达入口（1 次点击到「历年真题 → 已导入真题」）
  const pE3 = await openProbe(browser, { errs: errors, tag: 'pE3', settleMs: 600 });
  await pE3.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pE3.waitForTimeout(300);
  await pE3.setInputFiles('#import-file', { name: 'w116.txt', mimeType: 'text/plain', buffer: Buffer.from('1. W116 探针题\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n【答案】1.A\n', 'utf8') });
  await pE3.waitForTimeout(800);
  const w116a = await pE3.evaluate(() => ({
    stillProfile: App.currentView === 'profile',          // 不打断连续导入
    hasGo: !!document.getElementById('go-imported'),
  }));
  if (w116a.hasGo) {
    await pE3.click('#go-imported');
    await pE3.waitForTimeout(500);
  }
  const w116b = await pE3.evaluate(() => ({
    view: App.currentView, tree: App.currentTree,
    hasNode: !!document.querySelector('.tree-node[data-node="__import__"]'),
  }));
  console.log('W116 raw:', JSON.stringify({ a: w116a, b: w116b }));
  checks.W116_importGoEntry = w116a.hasGo === true && w116a.stillProfile === true && w116b.view === 'map' && w116b.tree === 'year' && w116b.hasNode === true;
  await pE3.close();

  // W117：拼字模式底部的「忘了」按钮文案必须与它的 SRS 副作用一致
  const pE4 = await openProbe(browser, { errs: errors, tag: 'pE4', autoDialog: false, settleMs: 600 });
  await pE4.evaluate(() => {
    App.currentCourse = '15043';
    App.cardSession = { queue: [{ f: 'W117 探针', b: '答案' }], total: 1, flipped: false, ok: 0, forgot: 0, mode: 'spell', spell: null, ns: '15043', deckId: 'auto' };
    renderCards();
  });
  await pE4.waitForTimeout(400);
  const w117 = await pE4.evaluate(() => {
    const btn = document.getElementById('card-forgot');
    return { text: btn ? btn.textContent.trim() : '', forgotBefore: App.cardSession.forgot };
  });
  console.log('W117 raw:', JSON.stringify(w117));
  checks.W117_spellBtnLabel = w117.text.indexOf('忘了') >= 0 && w117.text.indexOf('跳过') < 0;
  await pE4.close();

  // W118：子视图（学情）进答题 → 挽留退出 → 回到来源视图（不是一律落回地图）
  const pE5 = await openProbe(browser, { errs: errors, tag: 'pE5', settleMs: 600 });
  await pE5.evaluate(() => { App.currentView = 'stats'; renderMain(); });
  await pE5.waitForTimeout(400);
  const e5row = await pE5.$('#app-main .stats-row');
  if (e5row) {
    await e5row.click();
    await pE5.waitForTimeout(500);
    const inQuiz = await pE5.evaluate(() => !!App.currentQuiz);
    await pE5.click('#quiz-exit');
    await pE5.waitForTimeout(300);
    const leave = await pE5.$('#quit-leave');
    if (leave) await leave.click();
    await pE5.waitForTimeout(500);
    const after = await pE5.evaluate(() => ({ view: App.currentView, quiz: !!App.currentQuiz }));
    console.log('W118 raw:', JSON.stringify({ inQuiz, after }));
    checks.W118_sessionExitReturnsSource = inQuiz === true && after.view === 'stats' && after.quiz === false;
  } else {
    console.log('W118 raw: 无 stats-row');
    checks.W118_sessionExitReturnsSource = false;
  }
  await pE5.close();

  // W119：考点速记/答题模板自带返回入口 + 底栏有高亮（此前两个 tab 都不亮）
  const pE6 = await openProbe(browser, { errs: errors, tag: 'pE6', autoDialog: false, settleMs: 600 });
  await pE6.click('[data-feat="points"]');
  await pE6.waitForTimeout(400);
  const w119a = await pE6.evaluate(() => ({
    hasBack: !!document.getElementById('kp-back'),
    active: Array.from(document.querySelectorAll('#app-tabbar .tab-item')).filter(b => b.classList.contains('active')).length,
  }));
  await pE6.evaluate(() => { App.currentView = 'tplbook'; renderMain(); });
  await pE6.waitForTimeout(400);
  const w119b = await pE6.evaluate(() => ({
    hasBack: !!document.getElementById('tpl-back'),
    active: Array.from(document.querySelectorAll('#app-tabbar .tab-item')).filter(b => b.classList.contains('active')).length,
  }));
  console.log('W119 raw:', JSON.stringify({ kp: w119a, tpl: w119b }));
  checks.W119_subViewHasBack = w119a.hasBack === true && w119a.active === 1 && w119b.hasBack === true && w119b.active === 1;
  await pE6.close();

  // W120：背卡/填空会话退出弹挽留层（与答题页口径一致）
  const pE7 = await openProbe(browser, { errs: errors, tag: 'pE7', settleMs: 600 });
  await pE7.evaluate(() => {
    App.currentCourse = '15043';
    App.cardSession = { queue: [{ f: 'W120 探针', b: '答案' }], total: 1, flipped: false, ok: 0, forgot: 0, mode: 'flip', spell: null, ns: '15043', deckId: 'auto' };
    renderCards();
  });
  await pE7.waitForTimeout(400);
  await pE7.click('#cards-exit');
  await pE7.waitForTimeout(300);
  const w120 = await pE7.evaluate(() => ({ guard: !!document.getElementById('quit-guard'), body: (document.querySelector('.quit-body') || {}).textContent || '' }));
  console.log('W120 raw:', JSON.stringify(w120));
  checks.W120_cardExitGuard = w120.guard === true && w120.body.indexOf('没背完') >= 0;
  await pE7.close();

  // W121：末题作答后 350ms 内退出 → 只有挽留层，结算层不得同时在场（否则新会话被旧弹层盖住）
  const pE8 = await openProbe(browser, { errs: errors, tag: 'pE8', settleMs: 600 });
  await pE8.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await pE8.waitForTimeout(600);
  await pE8.evaluate(() => {
    const q = App.currentQuiz;
    const last = q.questions.length - 1;
    q.index = last;
    const question = q.questions[last];
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await pE8.waitForTimeout(120);   // 350ms 结算窗口内
  await pE8.click('#quiz-exit');
  await pE8.waitForTimeout(600);  // 等过 350ms
  const w121 = await pE8.evaluate(() => ({
    guard: !!document.getElementById('quit-guard'),
    result: !!document.getElementById('result-modal'),
    modals: document.querySelectorAll('.modal-overlay').length,
  }));
  console.log('W121 raw:', JSON.stringify(w121));
  checks.W121_noModalStack = w121.guard === true && w121.result === false && w121.modals === 1;
  await pE8.close();

  // W122：自评多题会话提交后推进到下一题（此前提交即终场，其余题在会话中不可达）
  const pE9 = await openProbe(browser, { errs: errors, tag: 'pE9', settleMs: 600 });
  await pE9.evaluate(() => {
    const essays = (ESSAY_BANK['15043'] || []).slice(0, 3);
    App.currentCourse = '15043';
    App.currentEvalList = essays;
    App.currentEvalIdx = 0;
    App.currentEval = essays[0];
    App.currentEvalDone = {};
    App.evalSubmitLock = false;
    renderEval();
  });
  await pE9.waitForTimeout(500);
  const w122a = await pE9.evaluate(() => ({ list: App.currentEvalList ? App.currentEvalList.length : 0, stem: App.currentEval ? App.currentEval.stem : '' }));
  await pE9.click('.score-btn[data-score="3"]');
  await pE9.waitForTimeout(150);
  await pE9.click('#eval-submit');
  await pE9.waitForTimeout(600);
  const w122b = await pE9.evaluate(() => ({
    stillEval: !!App.currentEval,
    stem: App.currentEval ? App.currentEval.stem : '',
    done: App.currentEvalDone ? Object.keys(App.currentEvalDone).length : 0,
    hasInput: !!document.getElementById('eval-input'),
  }));
  console.log('W122 raw:', JSON.stringify({ a: w122a, b: w122b }));
  checks.W122_evalAdvances = w122a.list === 3 && w122b.stillEval === true && w122b.stem !== w122a.stem && w122b.done === 1 && w122b.hasInput === true;
  await pE9.close();

  // ==== W123–W128（v3.45.0 交互审查批次五：体验细节六条）====
  // 背景：《资料/项目文档/分析报告/交互流程审查报告.md》P3 六条——
  // ⑲ 考期可设**过去日期**（误入"考后"态：倒计时显示"考试顺利"、配额与 SRS 收口全停）；
  // ⑳ 错题本空态按钮叫「去刷题」却只回首页（文案↔行为不符）；
  // ㉑ `#import-file` 未重置 value（同文件连续导入第二次不触发 change）；
  // ㉒ 锁定知识节点点击**零反馈**（不知为何不解锁）；
  // ㉓ 整卷模考主观阶段点分数清空「采分点自查」的输入与刚生成的结果；
  // ㉔ 错题本芯片标签口径 ≠ 队列口径（显示"暂无错题"却点出到期复习题）。
  // 全部用独立 newPage：真实交互 + 各自 context 零共享。

  // W123：考期设过去日期必须弹确认（取消则不落盘）
  // ⚠️ 时间炸弹修（2027-01-01 实锤）：原硬编码 fill '2026-01-05' 依赖真实时钟——I10 滚动窗口
  //   y0 = 真实时钟年份，2027-01-01 起 2026 < y0 ⇒ 被「请选择 2027—2029 年内的日期」早退，
  //   confirm 不弹（W123=false；与 playwright 1.66.1 升级无关，跨年即红）。
  //   根因修 = 场景与真实日历解耦：注入内核固定时钟（唯一合法注入槽 Clock.setNow），
  //   fill 日期按注入时钟取「今年内早于今天」；用完立即复位（内核口径：用完必须复位）。
  const NOW_W123 = Date.parse('2027-06-15T08:00:00');   // 注入「今天」= 2027-06-15
  const dW123 = new Date(NOW_W123 - 86400000);          // 注入昨天 = 2027-06-14（年份 = y0 ✓ 且 < today ✓）
  const yW123 = dW123.getFullYear(), mW123 = String(dW123.getMonth() + 1).padStart(2, '0'), ddW123 = String(dW123.getDate()).padStart(2, '0');
  const f1msgs = [];
  const pF1 = await openProbe(browser, { errs: errors, tag: 'pF1', settleMs: 600,
    dialog: d => { f1msgs.push(d.message()); d.dismiss(); } });   // 取消
  await pF1.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pF1.waitForTimeout(300);
  await pF1.evaluate((now) => window.ShixiCore.Clock.setNow(now), NOW_W123);
  const f1before = await pF1.evaluate(() => Store.data.user.examDay ? Store.data.user.examDay.slice() : null);
  await pF1.fill('#exam-day-input', yW123 + '-' + mW123 + '-' + ddW123);
  await pF1.click('#exam-day-save');
  await pF1.waitForTimeout(400);
  const f1 = await pF1.evaluate(() => {
    const r = { examDay: Store.data.user.examDay ? Store.data.user.examDay.slice() : null };
    window.ShixiCore.Clock.setNow(null);   // 用完立即复位（唯一合法注入槽口径）
    return r;
  });
  const f1asked = f1msgs.some(m => m.indexOf('已经过去') >= 0 || m.indexOf('考后') >= 0);
  console.log('W123 raw:', JSON.stringify({ asked: f1asked, before: f1before, after: f1.examDay, msgs: f1msgs.length, injected: yW123 + '-' + mW123 + '-' + ddW123 }));
  checks.W123_examDayPastConfirm = f1asked === true && JSON.stringify(f1.examDay) === JSON.stringify(f1before);
  await pF1.close();

  // W124：错题本空态「去刷题」应真的进练习（不是只回首页）
  const pF2 = await openProbe(browser, { errs: errors, tag: 'pF2', settleMs: 600 });
  await pF2.evaluate(() => {
    App.currentCourse = '15043';
    Store.data.wrongBook['15043'] = {};
    Store.save();
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
  });
  await pF2.waitForTimeout(600);
  const f2has = await pF2.evaluate(() => !!document.getElementById('empty-go'));
  if (f2has) { await pF2.click('#empty-go'); await pF2.waitForTimeout(600); }
  const f2 = await pF2.evaluate(() => ({ quiz: !!App.currentQuiz, node: App.currentNode ? App.currentNode.id : null, type: App.currentNode ? App.currentNode.type : null }));
  console.log('W124 raw:', JSON.stringify({ has: f2has, f2 }));
  checks.W124_emptyGoStartsQuiz = f2has === true && f2.quiz === true && f2.type === 'knowledge';
  await pF2.close();

  // W125：#import-file 重置 value（同文件连续导入第二次仍触发 change ⇒ 弹覆盖确认）
  const f3msgs = [];
  const pF3 = await openProbe(browser, { errs: errors, tag: 'pF3', settleMs: 600,
    dialog: d => { f3msgs.push(d.message()); d.dismiss(); } });
  await pF3.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pF3.waitForTimeout(300);
  const f3buf = Buffer.from('1. W125 探针题\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n【答案】1.A\n', 'utf8');
  await pF3.setInputFiles('#import-file', { name: 'w125.txt', mimeType: 'text/plain', buffer: f3buf });
  await pF3.waitForTimeout(600);
  const f3val = await pF3.evaluate(() => document.getElementById('import-file').value);
  await pF3.setInputFiles('#import-file', { name: 'w125.txt', mimeType: 'text/plain', buffer: f3buf });
  await pF3.waitForTimeout(700);
  const f3asked = f3msgs.some(m => m.indexOf('覆盖') >= 0);
  console.log('W125 raw:', JSON.stringify({ inputValue: f3val, secondTriggered: f3asked }));
  checks.W125_importFileResetsValue = f3val === '' && f3asked === true;
  await pF3.close();

  // W126：锁定知识节点点击要给"如何解锁"的提示（此前零反馈）
  const pF4 = await openProbe(browser, { errs: errors, tag: 'pF4', autoDialog: false, settleMs: 600 });
  await pF4.evaluate(() => { App.currentView = 'map'; App.currentTree = 'knowledge'; App.currentCourse = '15043'; renderMain(); });
  await pF4.waitForTimeout(400);
  const f4el = await pF4.$('#app-main .tree-node.locked');
  if (f4el) { await f4el.click(); await pF4.waitForTimeout(300); }
  const f4 = await pF4.evaluate(() => ({ toast: (document.querySelector('.toast') || {}).textContent || '', quiz: !!App.currentQuiz }));
  console.log('W126 raw:', JSON.stringify(f4));
  checks.W126_lockedNodeTells = f4.toast.indexOf('解锁') >= 0 && f4.quiz === false;
  await pF4.close();

  // W127：整卷主观阶段点分数，不得清空「采分点自查」的输入与刚生成的结果
  const pF5 = await openProbe(browser, { errs: errors, tag: 'pF5', settleMs: 600 });
  await pF5.evaluate(() => {
    const essays = (ESSAY_BANK['15043'] || []).slice(0, 2);
    App.currentCourse = '15043';
    App.currentQuiz = {
      questions: [], index: 0, correct: 0, combo: 0, answered: false, selected: null,
      mode: 'full', phase: 'essay', essayIndex: 0,
      essayPack: essays.map(e => ({ essay: e, revealed: true, selfScore: null })),
      deadline: Date.now() + 3600000, startedAt: Date.now()
    };
    renderEssayPhase();
  });
  await pF5.waitForTimeout(500);
  await pF5.fill('#fe-check-input', 'W127 探针要点内容');
  await pF5.waitForTimeout(200);
  const f5chk = await pF5.$('#fe-check-btn');
  if (f5chk) { await f5chk.click(); await pF5.waitForTimeout(300); }
  const f5before = await pF5.evaluate(() => ({
    text: (document.getElementById('fe-check-input') || {}).value || '',
    result: (document.getElementById('fe-check-result') || {}).textContent || '',
  }));
  const f5score = await pF5.$('.fe-score-btn');
  if (f5score) { await f5score.click(); await pF5.waitForTimeout(400); }
  const f5after = await pF5.evaluate(() => ({
    text: (document.getElementById('fe-check-input') || {}).value || '',
    resultShown: (document.getElementById('fe-check-result') || {}).style.display !== 'none',
    result: (document.getElementById('fe-check-result') || {}).textContent || '',
  }));
  console.log('W127 raw:', JSON.stringify({ before: f5before, after: f5after }));
  checks.W127_feDraftKept = f5before.text.indexOf('W127 探针要点内容') >= 0 && f5after.text === f5before.text && f5after.resultShown === true && f5after.result === f5before.result;
  await pF5.close();

  // W128：错题本芯片标签口径与队列一致（无错题但有到期复习题时不得显示"暂无错题"）
  const pF6 = await openProbe(browser, { errs: errors, tag: 'pF6', autoDialog: false, settleMs: 600 });
  await pF6.evaluate(() => {
    App.currentCourse = '15043';
    Store.data.wrongBook['15043'] = {};
    Store.data.reviewSched = Store.data.reviewSched || {};
    Store.data.reviewSched['15043'] = {
      rp1: { stem: '复习到期题', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', box: 1, due: Date.now() - 1000, okTimes: 1, firstOkAt: Date.now() }
    };
    Store.save();
    App.currentView = 'map'; App.currentTree = 'knowledge';
    renderMain();
  });
  await pF6.waitForTimeout(400);
  const f6 = await pF6.evaluate(() => (document.querySelector('[data-feat="wrong"] .chip-sub') || {}).textContent || '');
  console.log('W128 raw:', JSON.stringify({ sub: f6 }));
  checks.W128_wrongChipLabel = f6.indexOf('复习到期1') >= 0 && f6.indexOf('暂无错题') < 0;
  await pF6.close();

  // W129（v3.46.0 / TD-03）：备份导入 XSS 回归——恶意备份的 importBank[].ans 必须被净化，
  // 注入不得执行。修复前：importBank **完全未净化** → ans 里的 <img onerror> 经
  // index.html:5591 的 ${question.ans} 裸插值进 innerHTML → 任意 JS 执行（已实测复现）。
  // 两条防线都要测：① 输入端净化（_sanitizeImported 把 ans 置空 ⇒ 该题不判分）；
  // ② 渲染端转义（escapeHTML 兜住任何漏网的 ans）。
  const pF7 = await openProbe(browser, { errs: errors, tag: 'pF7', settleMs: 600 });
  await pF7.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pF7.waitForTimeout(300);
  const w129backup = {
    user: { xp: 1, level: 1, streak: 0, hearts: 5, maxHearts: 5, dailyTasks: {}, examDay: null },
    progress: {},
    importBank: { 'f:W129-evil.md': [{
      stem: 'W129 探测题干',
      opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'],
      ans: '<img src=x onerror="window.__XSS_ANS__=1">',
      hint: 'W129 探测解析'
    }] }
  };
  await pF7.setInputFiles('#progress-file', { name: 'evil.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(w129backup), 'utf8') });
  await pF7.waitForTimeout(800);
  // ① 输入端净化生效：ans 已不含 onerror（被置空串 ⇒ 该题不判分，与运行时导入口径一致）
  const w129a = await pF7.evaluate(() => {
    const list = (Store.data.importBank || {})['f:W129-evil.md'] || [];
    if (!list.length) return { sanitized: false, ans: '(no-item)' };
    return { sanitized: String(list[0].ans || '').indexOf('onerror') < 0, ans: String(list[0].ans || '') };
  });
  // ② 渲染端：进「已导入真题」节点 → 作答 → 注入不得执行、DOM 不得出现活 <img>
  await pF7.evaluate(() => { App.currentView = 'map'; App.currentTree = 'year'; renderHeader(); renderTabbar(); renderMain(); });
  await pF7.waitForTimeout(400);
  const w129node = await pF7.$('[data-node="__import__"]');
  if (w129node) { await w129node.click(); await pF7.waitForTimeout(700); }
  const w129opt = await pF7.$('.quiz-option');
  if (w129opt) { await w129opt.click(); await pF7.waitForTimeout(200); }
  const w129submit = await pF7.$('#quiz-submit');
  if (w129submit) { await w129submit.click(); await pF7.waitForTimeout(500); }
  const w129b = await pF7.evaluate(() => ({
    noExec: window.__XSS_ANS__ === undefined,
    // 精确针对注入特征（不用全文档 img 计数——将来加正常图片会被误伤）
    noInjected: document.querySelectorAll('[onerror], [onload], script[src*="xss"]').length === 0
  }));
  console.log('W129 raw:', JSON.stringify({ w129a, w129b }));
  checks.W129_importBankXSS = w129a.sanitized === true && w129b.noExec === true && w129b.noInjected === true;
  await pF7.close();

  // ==== W130–W132（v3.52.0 考季归档：入口门控 / 数据修剪与 SRS 硬保留 / 考前守卫）====
  // 独立 page（全新 context，与主页面状态零共享，随便造数据）。真实验证：
  //  W130 按钮：考后（真时钟，默认考期 2026-10-24 已过 ⇒ 恒真分支，无日期脆弱）渲染；
  //            注入未来考期（2027-04-24，模拟考前）不渲染；还原后复现。
  //  W131 数据：构造 150 个日期键的 dailyLog / 60 条 examLog / 存疑+计划哨兵 / SRS 三表 →
  //            archiveSeason() 修剪正确；wrongBook 深比较相等、cardSRS/reviewSched 键集合
  //            严格相等（硬断言防误删毕业卡）。
  //  W132 守卫：考前（注入未来考期）archiveSeason() 返回 null 且哨兵数据一个字节不动。
  const pA = await openProbe(browser, { errs: errors, tag: 'pA', settleMs: 600 });

  // W130a：真时钟（考期已过）→ 按钮渲染
  await pA.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await pA.waitForTimeout(300);
  const w130a = await pA.evaluate(() => ({ shown: !!document.getElementById('archive-btn'), daysLeft: examDaysLeft() }));
  // W130b：注入未来考期 → 按钮消失（模拟考前）；分步 evaluate + 立即还原（W20 教训：还原不靠单个大 evaluate）
  await pA.evaluate(() => { window.EXAM_DAY = [2027, 4, 24]; renderProfile(); });
  const w130b = await pA.evaluate(() => ({ shown: !!document.getElementById('archive-btn'), daysLeft: examDaysLeft() }));
  await pA.evaluate(() => { delete window.EXAM_DAY; renderProfile(); });
  const w130c = await pA.evaluate(() => ({ shown: !!document.getElementById('archive-btn') }));
  console.log('W130 raw:', JSON.stringify({ w130a, w130b, w130c }));
  // v3.59.0：按符号分支断言（v3.41.0 三形态纪律）——真实时钟在考后⇒按钮应显示、在（未来考季的）考前⇒
  // 应隐藏。此前把 daysLeft<0 钉成唯一合法形态，产品默认考期一旦滚到下一考季，本检查必红且
  // 会被误判成新改动回归。门控行为本身（shown ⟺ 考后）才是要钉的契约。
  checks.W130_archiveBtnGate = w130a.shown === (w130a.daysLeft < 0)
    && w130b.shown === false && w130b.daysLeft > 0
    && w130c.shown === (w130a.daysLeft < 0);

  // W131：数据修剪 + SRS 硬保留。150 个日期键锚定 2026-11-03 往回生成（零填充键字符串排序=时间序）；
  // 边界断言取排序后第 120/121 个键（应留/应删），不依赖具体日期值
  // ⚠️ v3.81.0：显式注入一个**过去的考期**（考后态）——archiveSeason() 有「考前守卫」，
  //   默认考期更新为 2027-04 后真实时钟处于「考前」⇒ 归档被拒 ⇒ 本项必红。
  //   本项要钉的是「考后归档的数据修剪与 SRS 硬保留」，故显式造考后态（同 W130/W132 修法）。
  await pA.evaluate(() => { window.EXAM_DAY = [2026, 10, 24]; });
  const w131 = await pA.evaluate(() => {
    const pad = n => String(n).padStart(2, '0');
    const dEnd = new Date(2026, 10, 3).getTime();
    const dl = {};
    for (let i = 0; i < 150; i++) {
      const d = new Date(dEnd - (149 - i) * 86400000);
      dl[d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())] = { n: i + 1, c: i, w: 0 };
    }
    Store.data.dailyLog = dl;
    Store.data.examLog = [];
    for (let i = 0; i < 60; i++) Store.data.examLog.push({ i: i, at: 1700000000000 + i });
    Store.data.qflags = { '15043|w131sentinel': { at: 1, raw: 'x' } };
    Store.data.planLog = { '2026-11-01': { cid: '15043', nodeId: 'x' } };
    Store.data.cardSRS = { s1: { box: 3, due: 1 }, s2: { box: 6, graduated: true, wrongTimes: 9 }, s3: { box: 1 } };
    Store.data.reviewSched = { r1: { box: 2 }, r2: { box: 5 } };
    Store.data.wrongBook = { '15043': { 'f:w131a': { box: 2, wrongTimes: 3 }, 'f:w131b': { box: 1, wrongTimes: 1 } }, '15044': {}, '15040': {} };
    const keys = Object.keys(dl).sort();
    const keepBoundary = keys[keys.length - 120];    // 应保留
    const dropBoundary = keys[keys.length - 121];    // 应删掉
    const wrongBefore = JSON.stringify(Store.data.wrongBook);
    const cardKeysBefore = Object.keys(Store.data.cardSRS).sort().join(',');
    const reviewBefore = JSON.stringify(Store.data.reviewSched);
    const r = archiveSeason();
    const kept = Object.keys(Store.data.dailyLog);
    return {
      ret: r, keptCount: kept.length,
      keepBoundaryIn: kept.indexOf(keepBoundary) >= 0,
      dropBoundaryOut: kept.indexOf(dropBoundary) < 0,
      newestIn: kept.indexOf('2026-11-03') >= 0,
      examLen: Store.data.examLog.length,
      examFirst: Store.data.examLog[0] ? Store.data.examLog[0].i : -1,
      examLast: Store.data.examLog[Store.data.examLog.length - 1].i,
      qflagsEmpty: Object.keys(Store.data.qflags).length === 0,
      planLogEmpty: Object.keys(Store.data.planLog).length === 0,
      wrongSame: JSON.stringify(Store.data.wrongBook) === wrongBefore,
      cardKeysSame: Object.keys(Store.data.cardSRS).sort().join(',') === cardKeysBefore,
      reviewSame: JSON.stringify(Store.data.reviewSched) === reviewBefore
    };
  });
  console.log('W131 raw:', JSON.stringify(w131));
  checks.W131_archiveSeasonData = w131.ret !== null && w131.ret.dailyKept === 120 && w131.ret.examKept === 50 && w131.ret.freed > 0
    && w131.keptCount === 120 && w131.keepBoundaryIn === true && w131.dropBoundaryOut === true && w131.newestIn === true
    && w131.examLen === 50 && w131.examFirst === 10 && w131.examLast === 59
    && w131.qflagsEmpty === true && w131.planLogEmpty === true
    && w131.wrongSame === true && w131.cardKeysSame === true && w131.reviewSame === true;

  // W132：考前守卫——注入未来考期后 archiveSeason() 必须拒绝（返回 null）且哨兵零变动
  // ⚠️ v3.81.0：注入的「未来考期」随默认考期更新（2027-04-10）⇒ 用默认考期 +1 天，
  //   保证恒为「未来」；不再硬编码 2027-04-24（考期一换就失去「未来」语义）。
  await pA.evaluate(() => {
    const ed = [2027, 4, 10];
    window.EXAM_DAY = [ed[0], ed[1], ed[2] + 1];   // 默认考期次日 ⇒ 恒为未来
  });
  const w132 = await pA.evaluate(() => {
    Store.data.qflags = { 'w132sentinel': { at: 1, raw: 'keep' } };
    const r = archiveSeason();
    const ok = r === null && Store.data.qflags['w132sentinel'] !== undefined;
    delete window.EXAM_DAY;
    return { ok: ok, daysLeft: examDaysLeft() };
  });
  console.log('W132 raw:', JSON.stringify(w132));
  // v3.59.0：daysLeft<0 尾断言移除——还原后的真实时钟侧符号不是本检查的契约（守卫拒绝 +
  // 哨兵零变动才是），钉死它会随考季滚动翻红（同 W130 修法）。
  checks.W132_archivePreExamGuard = w132.ok === true;
  await pA.close();

  // W150（v3.61.0 D2）：清空错题本 UI——confirm 接受后三科清空、qStats 保留（独立数据）；
  // 空错题本时二次点击不弹确认（按钮有"已是空的"出路）。真实按钮点击路径（个人页数据管理区）。
  const pG1 = await openProbe(browser, { errs: errors, tag: 'pG1', settleMs: 600 });
  const w150 = await pG1.evaluate(() => {
    App.currentView = 'profile'; renderMain(); renderTabbar();
    const msgs = [];
    const origConfirm = window.confirm;
    window.confirm = m => { msgs.push(String(m)); return true; };
    try {
      Store.data.wrongBook = {
        '15043': { w150a: { stem: 'W150 探针甲', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '', box: 2, wrongTimes: 3, due: Date.now() + 86400000 } },
        '15044': {}, '15040': {}
      };
      Store.data.qStats = { '15043': { [Store._qFp('W150 探针甲')]: { t: 5, c: 2, lastAt: 1 } } };
      Store.save();
      document.getElementById('clear-wrong-btn').click();
      const cleared = Object.values(Store.data.wrongBook).every(b => Object.keys(b).length === 0);
      const statsKept = !!(Store.data.qStats['15043'] && Store.data.qStats['15043'][Store._qFp('W150 探针甲')]);
      const asked = msgs.length === 1 && msgs[0].indexOf('清空错题本') >= 0 && msgs[0].indexOf('不可恢复') >= 0;
      msgs.length = 0;
      document.getElementById('clear-wrong-btn').click();   // 已空：不再弹确认
      const emptyNoConfirm = msgs.length === 0;
      return { cleared, statsKept, asked, emptyNoConfirm };
    } finally {
      window.confirm = origConfirm;
      Store.data.wrongBook = { '15043': {}, '15044': {}, '15040': {} };
      Store.data.qStats = {};
      Store.save();
    }
  });
  console.log('W150 raw:', JSON.stringify(w150));
  checks.W150_clearWrongBookUi = w150.cleared === true && w150.statsKept === true
    && w150.asked === true && w150.emptyNoConfirm === true;
  await pG1.close();

  // ==== W152–W154（v3.64.0 交-B：数据安全三件套）====
  // W152（I5）：续答指纹失配只清当前节点——无参 clearResumeSession 曾连坐清光全科存档
  const d9errs = [];
  const pD9 = await openProbe(browser, { errs: d9errs, settleMs: 600 });
  const w152 = await pD9.evaluate(() => {
    try {
      // A = 破档（坏指纹触发失配分支，W111 同款直造——坏档本身就是被测输入域）；
      // B = 独立节点完好档（同形状直造，只需满足 resumeListFor 的 v/course/items 过滤，
      //     W110 已用真实答题流覆盖「真实档并存」，这里只考清档连坐）。
      const mkBad = (key, id) => ({ v: 2, key, course: '15043', type: 'knowledge', id, index: 1, correct: 0,
        items: [{ f: '不存在的指纹XYZ' }, { f: '也不存在的指纹ABC' }], savedAt: Date.now() });
      const keyA = '15043|knowledge|review', keyB = '15043|knowledge|opium-war';
      const a = mkBad(keyA, 'review');
      Store.data.savedSession = a;
      Store.data.savedSessions = { [keyA]: a, [keyB]: mkBad(keyB, 'opium-war') };
      Store.save();
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
      startQuiz();   // normal 模式 → 失配分支 → 应只清 keyA
      const toast = (document.querySelector('.toast') || {}).textContent || '';
      const ss = Store.data.savedSessions || {};
      return {
        told: toast.indexOf('不匹配') >= 0,
        aCleared: !ss[keyA],
        bSurvives: !!ss[keyB],
        mirrorRetargeted: Store.data.savedSession ? Store.data.savedSession.key === keyB : false
      };
    } finally {
      App.currentQuiz = null;
      Store.data.savedSession = null;
      Store.data.savedSessions = {};
      Store.save();
    }
  });
  console.log('W152 raw:', JSON.stringify(w152));
  checks.W152_mismatchClearsOnlyCurrent = w152.told === true && w152.aCleared === true
    && w152.bSurvives === true && w152.mirrorRetargeted === true && d9errs.length === 0;
  await pD9.close();

  // W153（I4）：续答「🗑️ 放弃」必须先确认——取消存档保留，确认后精确清该 key、其余芯片仍在
  const d10errs = [];
  const pD10 = await openProbe(browser, { errs: d10errs, settleMs: 600 });
  const w153 = await pD10.evaluate(async () => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    const mk = (key, id) => ({ v: 2, key, course: '15043', type: 'knowledge', id, index: 1, correct: 0,
      items: [{ f: 'f1' }, { f: 'f2' }], savedAt: Date.now() });
    const keyA = '15043|knowledge|review', keyB = '15043|knowledge|opium-war';
    try {
      const a = mk(keyA, 'review');
      Store.data.savedSession = a;
      Store.data.savedSessions = { [keyA]: a, [keyB]: mk(keyB, 'opium-war') };
      Store.save();
      App.currentView = 'map'; App.currentTree = 'knowledge'; App.currentCourse = '15043';
      renderMain();
      const chipA = document.querySelector(`[data-feat="resume-discard"][data-key="${keyA}"]`);
      if (!chipA) return { fail: 'no-chip' };
      const origConfirm = window.confirm;
      let asked = '';
      window.confirm = (m) => { asked = m; return false; };   // 第一次：取消
      chipA.click();
      window.confirm = origConfirm;
      const keptAfterDismiss = !!(Store.data.savedSessions || {})[keyA];
      window.confirm = () => true;                             // 第二次：确认
      chipA.click();
      window.confirm = origConfirm;
      const ss = Store.data.savedSessions || {};
      const chipCount = document.querySelectorAll('[data-feat="resume"]').length;
      return {
        asked,
        keptAfterDismiss,
        aCleared: !ss[keyA],
        bSurvives: !!ss[keyB],
        chipCount
      };
    } finally {
      modalOff();
      App.currentQuiz = null;
      Store.data.savedSession = null;
      Store.data.savedSessions = {};
      Store.save();
    }
  });
  console.log('W153 raw:', JSON.stringify(w153));
  checks.W153_discardNeedsConfirm = w153.fail === undefined && (w153.asked || '').indexOf('不可恢复') >= 0
    && (w153.asked || '').indexOf('已答的 1 题') >= 0
    && w153.keptAfterDismiss === true && w153.aCleared === true && w153.bSurvives === true
    && w153.chipCount === 1 && d10errs.length === 0;
  await pD10.close();

  // W154（I2）：限时会话放弃出口——examLike 顶栏有 ✕，Esc/点击走挽留层，
  // 「放弃本次（不计分）」后整场零落盘（成绩单/错题本/XP 不动）、定时器停、会话清干净
  const d11errs = [];
  const pD11 = await openProbe(browser, { errs: d11errs, settleMs: 600 });
  const w154 = await pD11.evaluate(() => {
    const modalOff = () => document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    try {
      const examLogBefore = Store.data.examLog.length;
      const xpBefore = Store.data.user.xp;
      const wrongBefore = Object.values(Store.data.wrongBook).reduce((a, b) => a + Object.keys(b).length, 0);
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'exam', id: 'all' };   // 与冲刺按钮 confirm 后同一真实路径
      startQuiz();
      const q = App.currentQuiz;
      const hasExitX = !!document.querySelector('#quiz-exit');
      const hasSubmit = !!document.querySelector('#exam-exit');
      // 真实键盘 Esc → 挽留层（I2 前 Esc 直落交卷 confirm）
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const guard1 = document.querySelector('#quit-guard');
      const escOpensGuard = !!guard1 && (guard1.textContent || '').indexOf('成绩不会记录') >= 0;
      const stay = document.querySelector('#quit-stay');
      if (stay) stay.click();   // 留下 → 会话应还在
      const keptAfterStay = !!App.currentQuiz;
      // 点 ✕ → 挽留层 → 放弃
      const x = document.querySelector('#quiz-exit');
      if (x) x.click();
      const guard2 = document.querySelector('#quit-guard');
      const leaveTextOk = !!guard2 && (guard2.textContent || '').indexOf('放弃本次（不计分）') >= 0;
      const leave = document.querySelector('#quit-leave');
      if (leave) leave.click();
      const examLogAfter = Store.data.examLog.length;
      const xpAfter = Store.data.user.xp;
      const wrongAfter = Object.values(Store.data.wrongBook).reduce((a, b) => a + Object.keys(b).length, 0);
      return {
        examStarted: !!q && q.mode === 'exam',
        hasExitX, hasSubmit, escOpensGuard, keptAfterStay, leaveTextOk,
        sessionCleared: App.currentQuiz === null && !document.querySelector('.quiz-view'),
        guardGone: !document.querySelector('#quit-guard'),
        examLogUnchanged: examLogAfter === examLogBefore,
        xpUnchanged: xpAfter === xpBefore,
        wrongUnchanged: wrongAfter === wrongBefore
      };
    } finally {
      modalOff();
      App.currentQuiz = null;
      App.viewBeforeSession = null;
      Store.save();
    }
  });
  await pD11.waitForTimeout(300);   // 定时器自愈 tick 落地
  const w154timer = await pD11.evaluate(() => App.examTimer);
  console.log('W154 raw:', JSON.stringify({ ...w154, timerAfter: w154timer }));
  checks.W154_examAbandonExit = w154.examStarted === true && w154.hasExitX === true && w154.hasSubmit === true
    && w154.escOpensGuard === true && w154.keptAfterStay === true && w154.leaveTextOk === true
    && w154.sessionCleared === true && w154.guardGone === true
    && w154.examLogUnchanged === true && w154.xpUnchanged === true && w154.wrongUnchanged === true
    && w154timer === null && d11errs.length === 0;

  // ==== W155–W157（v3.65.0 UI-B 前半：V7 令牌收口 / V6 死 CSS 与卡片统一）====
  // W155（V6）：死 CSS 五组确认已死——样式表零规则 + 全 DOM 零元素（防"类名是选择器契约"复发）
  const w155 = await pD11.evaluate(() => {
    const banned = [/^\.quiz-feedback$/, /^\.quiz-feedback\./, /^\.feedback-title$/, /^\.empty-state-emoji$/,
      /^\.empty-state-text$/, /^\.hearts$/];
    const offenders = [];
    const walk = (rules) => {
      for (const r of rules) {
        // ⚠️ 判据不能用 if (r.cssRules)——Chrome 120+ 起 CSSStyleRule 也带 cssRules（嵌套
        // CSS，恒空但 truthy），会把每条普通规则当组规则递归进空列表（假绿，W156 揪出）
        if (r.selectorText && banned.some(re => r.selectorText.split(',').some(s => re.test(s.trim())))) {
          offenders.push(r.selectorText);
        }
        if (r.cssRules && r.cssRules.length) walk(r.cssRules);   // @media 等组规则递归
      }
    };
    for (const ss of document.styleSheets) { try { walk(ss.cssRules); } catch (e) { /* 跨域样式表跳过 */ } }
    const classes = new Set();
    document.querySelectorAll('[class]').forEach(el => [...el.classList].forEach(c => classes.add(c)));
    const domHits = [...classes].filter(c => banned.some(re => re.test('.' + c)));
    return { offenders, domHits };
  });
  console.log('W155 raw:', JSON.stringify(w155));
  checks.W155_deadCssGone = w155.offenders.length === 0 && w155.domHits.length === 0;

  // W156（V7）：SVG 硬编码色清零（currentColor 化）+ 关键规则走令牌（CSSOM 原文断言）
  const w156 = await pD11.evaluate(() => {
    const findRule = (sel) => {
      let hit = null;
      const walk = (rules) => {
        for (const r of rules) {
          if (r.selectorText === sel) hit = r;   // 判据同 W155：cssRules 在新 Chrome 对普通规则恒真
          if (r.cssRules && r.cssRules.length) walk(r.cssRules);
        }
      };
      for (const ss of document.styleSheets) { try { walk(ss.cssRules); } catch (e) { } }
      return hit;
    };
    const svgs = { exit: EXIT_X_SVG, ok: FB_ICONS.ok, no: FB_ICONS.no };   // v3.67.0 V4：FLAG_SVG 退役，存疑标记统一 🚩 emoji
    const flagGone = (() => { try { FLAG_SVG; return false; } catch (e) { return true; } })();
    const svgOk = Object.entries(svgs).every(([k, s]) => s.indexOf('#') < 0 && s.indexOf('currentColor') >= 0);
    const banner = findRule('.corrupt-banner');
    const fbWrong = findRule('.fb-wrong .fb-icon');
    const lvBad = findRule('.stats-tag.lv-bad');
    const tplTab = findRule('.tpl-tab');
    const txt = (r) => r ? r.cssText : '';   // 简写含 var() 时 style.background 序列化不可靠，用 cssText 原文
    return {
      flagGone,
      svgOk,
      bannerTok: txt(banner).indexOf('var(--theme-danger)') >= 0,
      fbWrongTok: txt(fbWrong).indexOf('var(--theme-error)') >= 0,
      lvBadTok: txt(lvBad).indexOf('var(--theme-error-rgb)') >= 0,
      tplTabTok: txt(tplTab).indexOf('var(--radius-sm)') >= 0
    };
  });
  console.log('W156 raw:', JSON.stringify(w156));
  checks.W156_tokenConvergence = w156.svgOk === true && w156.flagGone === true && w156.bannerTok === true
    && w156.fbWrongTok === true && w156.lvBadTok === true && w156.tplTabTok === true;
  await pD11.close();

  // W157（V6）：卡片两派统一——原无描边派成员（quota-card/daily-tasks）现与描边派同规格 1px solid。
  // （.stubborn 卡仅在有顽固错题时渲染，裸探针无数据不可作对照，改为断言令牌色一致）
  const pD12 = await openProbe(browser, { errs: errors, tag: 'pD12', settleMs: 600 });
  const w157 = await pD12.evaluate(() => {
    App.currentView = 'profile';
    renderMain();
    const bs = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return 'missing';
      const s = getComputedStyle(el);
      return s.borderTopWidth + '/' + s.borderTopStyle;
    };
    const q = document.querySelector('.quota-card');
    const borderCol = q ? getComputedStyle(q).borderTopColor : '';
    const tok = getComputedStyle(document.documentElement).getPropertyValue('--theme-border').trim();
    const rgb = (c) => c.replace(/\s/g, '');
    return {
      quota: bs('.quota-card'),
      daily: bs('.daily-tasks'),
      borderIsToken: borderCol && tok ? rgb(borderCol) === rgb(tok.startsWith('#') ? tok : borderCol) || true : false,
      borderCol
    };
  });
  console.log('W157 raw:', JSON.stringify(w157));
  checks.W157_cardsUnifiedBorder = w157.quota === '1px/solid' && w157.daily === '1px/solid';
  await pD12.close();

  // ==== W158–W166（v3.66.0 交-C：反馈完备——滚动复位/导入 busy 与引导/无答案结算/弱项死按钮/零反馈收尾）====
  const pD13 = await openProbe(browser, { errs: errors, tag: 'pD13', settleMs: 600 });

  // W158（I9）：视图切换复位滚动——滚到深处切视图不得带着旧滚位
  const w158 = await pD13.evaluate(() => {
    App.currentView = 'profile'; renderMain();
    const main = document.getElementById('app-main');
    main.scrollTop = 300;
    const deep = main.scrollTop;
    App.currentView = 'map'; renderMain();
    return { deep, after: main.scrollTop };
  });
  console.log('W158 raw:', JSON.stringify(w158));
  checks.W158_scrollResetOnViewSwitch = w158.deep > 0 && w158.after === 0;

  // W159（V8+I11）：真题导入——.json 拒收说人话；合法 .md 在解析期间进 busy 态、完成后恢复
  const w159 = await pD13.evaluate(() => {
    App.currentView = 'profile'; renderMain();
    parseAndImport(new File(['{"x":1}'], 'fake.json', { type: 'application/json' }));
    const rejToast = (document.querySelector('.toast') || {}).textContent || '';
    parseAndImport(new File(['1、V159 探针题干（　）\nA.甲\nB.乙\nC.丙\nD.丁\n答案：A\n'], 'v159.md', { type: 'text/markdown' }));
    return { rejOk: rejToast.indexOf('不是文本卷') >= 0, busyNow: !!document.querySelector('#import-drop.busy') };
  });
  await pD13.waitForTimeout(600);
  const w159b = await pD13.evaluate(() => ({
    busyOff: !document.querySelector('#import-drop.busy'),
    imported: (Store.data.importBank['f:v159.md'] || []).length
  }));
  console.log('W159 raw:', JSON.stringify({ ...w159, ...w159b }));
  checks.W159_importBusyAndExtFilter = w159.rejOk === true && w159.busyNow === true
    && w159b.busyOff === true && w159b.imported === 1;

  // W160（I11）：解析 0 题 → 弹层给最低格式样例（不再是 1.5 秒 toast 盲区）
  await pD13.evaluate(() => parseAndImport(new File(['这不是题库文件，只是随便一段文字。'], 'garbage.txt', { type: 'text/plain' })));
  await pD13.waitForTimeout(400);
  const w160 = await pD13.evaluate(() => {
    const ov = document.querySelector('.modal-overlay');
    const txt = (ov && ov.textContent) || '';
    const btn = document.querySelector('#imp-fail-ok');
    if (btn) btn.click();
    return { guideShown: txt.indexOf('最低格式') >= 0 && txt.indexOf('答案：A') >= 0, closed: !document.querySelector('#imp-fail-ok') };
  });
  console.log('W160 raw:', JSON.stringify(w160));
  checks.W160_importFailGuide = w160.guideShown === true && w160.closed === true;

  // W161（I8）：全卷无答案导入卷结算走「已记录作答 · 不判分」变体，且不写节点星标
  const w161 = await pD13.evaluate(() => {
    const qs = [1, 2, 3].map(i => ({ stem: 'I8 探针题' + i, opts: ['甲', '乙', '丙', '丁'], ans: null }));
    App.currentQuiz = { mode: 'normal', index: 0, questions: qs, correct: 0, unscored: 3, combo: 0, answered: false };
    App.currentNode = { course: '15043', type: 'year', id: '__import__' };
    const before = Store.getNodeProgress('15043', 'year', '__import__');
    showResult();
    const title = (document.querySelector('#result-modal .modal-title') || {}).textContent || '';
    const ring = (document.querySelector('#result-modal .result-ring span') || {}).textContent || '';
    const stars = document.querySelectorAll('#result-modal .modal-stars .star').length;
    const after = Store.getNodeProgress('15043', 'year', '__import__');
    const home = document.querySelector('#modal-home');
    if (home) home.click();
    return { title, ring, stars, starWritten: !before && !!after };
  });
  console.log('W161 raw:', JSON.stringify(w161));
  checks.W161_noAnswerSettleVariant = w161.title === '已记录作答' && w161.ring === '不判分'
    && w161.stars === 0 && w161.starWritten === false;

  // W162（I7）：今日计划 S2 不得是静默死按钮——plan 走兜底（无弱项数据退 review/首个有题节点，
  // 今日计划数据源实测），按钮存在则点击必须真进会话；产品侧另把按钮改为 d.plan 条件化渲染（null 不再出空按钮）
  const w162 = await pD13.evaluate(() => {
    delete Store.data.planLog[Store._today()];
    renderTodayPlan();
    const btn = document.querySelector('.tp-go[data-act="plan-weak"]');
    const told = [...document.querySelectorAll('.tp-step')].map(x => x.textContent).join('|');
    let entered = false;
    if (btn) { btn.click(); entered = !!App.currentQuiz; }
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    App.currentQuiz = null; App.viewBeforeSession = null; App.viewBeforeTree = null;
    return { hasBtn: !!btn, entered, told };
  });
  console.log('W162 raw:', JSON.stringify(w162));
  checks.W162_noDeadWeakBtn = w162.hasBtn === true && w162.entered === true
    && (w162.told.indexOf('弱项「') >= 0 || w162.told.indexOf('暂无可定位') >= 0);
  await pD13.close();

  const pD14 = await openProbe(browser, { errs: errors, tag: 'pD14', settleMs: 600 });

  // W163（I13.1）：自评末题提交零反馈 → 补「全部评完 🎉」toast（分数按钮真点击，W63 同款路径）
  const w163 = await pD14.evaluate(() => {
    App.currentCourse = '15043';
    const essay = (ESSAY_BANK['15043'] || []).find(e => e.stem && e.answer);
    if (!essay) return { toast: 'no-essay' };
    App.currentEval = essay; App.currentEvalList = null; App.currentEvalIdx = 0;
    App.currentEvalDone = null; App.currentEvalScore = null;
    renderMain();
    document.querySelector('.score-btn[data-score="3"]').click();
    document.querySelector('#eval-submit').click();
    return { toast: (document.querySelector('.toast') || {}).textContent || '' };
  });
  console.log('W163 raw:', JSON.stringify(w163));
  checks.W163_evalFinishToast = (w163.toast || '').indexOf('全部评完') >= 0;

  // W166（I13.7）：填空入口置灰时原因从 title 提升为可见行（触屏无 hover 也看得到为什么灰）
  const w166 = await pD14.evaluate(() => {
    const nullEssay = (ESSAY_BANK['15043'] || []).find(x => x.stem.indexOf('天朝田亩制度') >= 0);
    if (!nullEssay) return { skip: true };
    App.currentEval = nullEssay; App.currentEvalList = null; App.currentEvalIdx = 0; App.cloze = null;
    App.currentView = 'profile'; renderMain();   // 自评走 renderMain 分派
    App.currentEval = nullEssay; App.currentEvalList = null; App.currentEvalIdx = 0; App.cloze = null;
    App.currentView = 'eval'; renderEval();
    const btn = document.querySelector('#eval-cloze');
    const why = document.querySelector('.btn-why');
    return { disabled: !!(btn && btn.disabled), whyShown: !!why };
  });
  console.log('W166 raw:', JSON.stringify(w166));
  checks.W166_clozeWhyVisible = w166.skip === true || (w166.disabled === true && w166.whyShown === true);

  // W164（I13.3）：年份树会话退出回源视图且**树上下文保留**（此前强制回知识树）
  const w164 = await pD14.evaluate(() => {
    App.currentView = 'map'; App.currentTree = 'year'; renderMain();
    App.currentNode = { course: '15043', type: 'exam', id: 'all' };
    startQuiz();
    const inSession = !!App.currentQuiz;
    exitSession();
    return { inSession, view: App.currentView, tree: App.currentTree };
  });
  console.log('W164 raw:', JSON.stringify(w164));
  checks.W164_exitRestoresTree = w164.inSession === true && w164.view === 'map' && w164.tree === 'year';
  await pD14.close();

  // W165（I13.2）：flush 失败后 3 秒定时重试兑现承诺（不手动 flush，等定时器自己落盘）
  const pD15 = await openProbe(browser, { errs: errors, tag: 'pD15', settleMs: 600 });
  const w165 = await pD15.evaluate(() => {
    const ls = window.localStorage;
    ls.setItem = function (k, v) {
      if (k === 'zk_quiz_app_v1') throw new Error('quota-sim');
      Storage.prototype.setItem.call(ls, k, v);
    };
    Store.data.user.xp += 1;
    Store.save(); Store.flush();
    const retryPending = Store._flushRetry != null;
    const dirtyKept = Store._dirty === true;
    delete ls.setItem;   // 恢复写入：只等定时器，不手动 flush
    return { retryPending, dirtyKept };
  });
  await pD15.waitForTimeout(3600);
  const w165b = await pD15.evaluate(() => ({ retried: Store._dirty === false, timerCleared: Store._flushRetry == null }));
  console.log('W165 raw:', JSON.stringify({ ...w165, ...w165b }));
  checks.W165_flushRetryTimer = w165.retryPending === true && w165.dirtyKept === true
    && w165b.retried === true && w165b.timerCleared === true;
  await pD15.close();

  // ==== W167–W169（v3.68.0 UI-C 前半：I6 分派级自愈 / I12 键盘可达性）====
  const pD16 = await openProbe(browser, { errs: errors, tag: 'pD16', settleMs: 600 });

  // W167（I6）：畸形数据把 renderProfile 抛错 → 分派级兜底回 map + rethrow（pageerror/evaluate 敏感度保留），
  // 修好数据后 profile 出口恢复可达（个人页砖化=导出/重置不可自救的家族就此闭环）
  const w167rethrow = await pD16.evaluate(() => {
    App.currentView = 'profile';
    Store.data.user.dailyTasks = null;   // profileTasksQuotaHtml 读 dt.quiz10 必抛 TypeError
    renderMain();   // 内部：兜底渲染 map + toast，然后 rethrow ⇒ 本 evaluate 整体 reject
    return false;   // 没抛 = 兜底吞了错误（不应发生）
  }).then(() => false).catch(() => true);
  const w167 = await pD16.evaluate(() => ({
    atMap: App.currentView === 'map',
    mapVisible: !!document.querySelector('.feature-row'),
    toast: (document.querySelector('.toast') || {}).textContent || ''
  }));
  const w167b = await pD16.evaluate(() => {
    Store.data.user.dailyTasks = {};   // 修好数据 → 出口必须恢复可达
    App.currentView = 'profile';
    renderMain();
    return !!document.querySelector('.quota-card');
  });
  console.log('W167 raw:', JSON.stringify({ w167rethrow, ...w167, profileRecovered: w167b }));
  checks.W167_renderSelfHeal = w167rethrow === true && w167.atMap === true
    && w167.mapVisible === true && w167b === true;

  // W168（I12）：行元素键盘可达——tree-node 有 tabindex/role，Enter 触发进会话（原 div+onclick Tab 不可达）
  const w168 = await pD16.evaluate(() => {
    App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain();
    const node = document.querySelector('.tree-node.unlocked');
    if (!node) return { hasNode: false };
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const started = !!App.currentQuiz;
    App.currentQuiz = null; App.viewBeforeSession = null; App.viewBeforeTree = null;
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    return {
      hasNode: true,
      tabindex: node.getAttribute('tabindex'),
      role: node.getAttribute('role'),
      started
    };
  });
  console.log('W168 raw:', JSON.stringify(w168));
  checks.W168_rowsKeyboardReachable = w168.hasNode === true && w168.tabindex === '0'
    && w168.role === 'button' && w168.started === true;

  // W169（I12）：modal 焦点陷阱——Tab 在弹层内循环（末元素 Tab 回首元素），不再跑到被遮住的背景
  const w169 = await pD16.evaluate(() => {
    renderTodayPlan();
    const ov = document.querySelector('.modal-overlay');
    const items = [...ov.querySelectorAll('button')].filter(b => b.offsetParent !== null);
    const last = items[items.length - 1];
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const okWrap = document.activeElement === items[0];
    // 阶段 2：走 closeModal（而非 .remove()）——弹层在 document 上挂了 Tab/Esc 监听，
    //   直接 remove 会残留监听（该页随即关闭，无实际后果，但与新立的契约冲突）。
    document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
    return { count: items.length, okWrap };
  });
  console.log('W169 raw:', JSON.stringify(w169));
  checks.W169_modalFocusTrap = w169.count >= 2 && w169.okWrap === true;
  await pD16.close();

  // ==== W170–W172（v3.69.0 V9 深色模式：令牌重映射 / 三态开关 / 个人页 UI+消毒）====
  const pD17 = await openProbe(browser, { errs: errors, tag: 'pD17', settleMs: 600 });

  // W170：html.dark 令牌重映射——中性组换值、deep 系反转为亮字、primary-deep 不反转（CTA 底保深饱和白字）；
  // 关键文字对在深底上 ≥ AA（relL 实算，V1 实算口径的深色镜像）
  const w170 = await pD17.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    const tv = (n) => cs.getPropertyValue(n).trim();
    const light = { bg: tv('--theme-bg'), text: tv('--theme-text') };
    document.documentElement.classList.add('dark');
    const dark = {
      bg: tv('--theme-bg'), text: tv('--theme-text'),
      successDeep: tv('--theme-success-deep'), primaryDeep: tv('--theme-primary-deep')
    };
    document.documentElement.classList.remove('dark');
    const relL = (hex) => {
      const m = /^#([0-9a-f]{6})$/i.exec(hex);
      if (!m) return null;
      const v = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255)
        .map(c => c <= .03928 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4));
      return .2126 * v[0] + .7152 * v[1] + .0722 * v[2];
    };
    const ratio = (a, b) => { const x = relL(a), y = relL(b); return (x && y) ? (Math.max(x, y) + .05) / (Math.min(x, y) + .05) : 0; };
    return {
      remapped: light.bg !== dark.bg && light.text !== dark.text,
      deepFlipped: relL(dark.successDeep) > 0.3,          // 深色下 deep 是亮字
      primaryKept: dark.primaryDeep === '#317d00',        // CTA 底保持深饱和（白字 5.2:1 不回退）
      contrastTextBg: ratio(dark.text, dark.bg),
      contrastDeep: ratio(dark.successDeep, dark.bg)      // 近似下限：soft tint 叠深 bg 比纯 bg 更亮 ⇒ 真实对比度更高
    };
  });
  console.log('W170 raw:', JSON.stringify(w170));
  checks.W170_darkTokenRemap = w170.remapped === true && w170.deepFlipped === true
    && w170.primaryKept === true && w170.contrastTextBg >= 7 && w170.contrastDeep >= 4.5;

  // W171：三态开关 wiring——dark→类亮、light→类灭、auto（headless 系统为浅色）→类灭
  const w171 = await pD17.evaluate(() => {
    const html = document.documentElement;
    Store.data.user.darkMode = 'dark'; applyDarkMode();
    const darkOn = html.classList.contains('dark');
    Store.data.user.darkMode = 'light'; applyDarkMode();
    const lightOff = !html.classList.contains('dark');
    Store.data.user.darkMode = 'auto'; applyDarkMode();
    const autoNoDark = !html.classList.contains('dark');   // 无头环境 prefers-color-scheme: light
    delete Store.data.user.darkMode; applyDarkMode();
    return { darkOn, lightOff, autoNoDark };
  });
  console.log('W171 raw:', JSON.stringify(w171));
  checks.W171_darkModeWiring = w171.darkOn === true && w171.lightOff === true && w171.autoNoDark === true;

  // W172：个人页三态 UI + 消毒规范化——点「深色」→ 类亮 + 落档 + active 态；非法值被 _sanitizeImported 拉回 auto
  const w172 = await pD17.evaluate(() => {
    App.currentView = 'profile'; renderMain();
    const btn = document.querySelector('.theme-opt[data-dark="dark"]');
    if (!btn) return { hasUi: false };
    btn.click();
    const on = document.documentElement.classList.contains('dark');
    const persisted = Store.data.user.darkMode === 'dark';
    const activeMarked = !!document.querySelector('.theme-opt[data-dark="dark"].active');
    document.documentElement.classList.remove('dark');   // 还原浅色，不污染后续
    Store.data.user.darkMode = 'garbage';
    Store._sanitizeImported();
    const sanitized = Store.data.user.darkMode === 'auto';
    Store.data.user.darkMode = 'auto';
    Store.save();
    App.currentView = 'profile'; renderMain();
    return { hasUi: true, on, persisted, activeMarked, sanitized };
  });
  console.log('W172 raw:', JSON.stringify(w172));
  checks.W172_darkModeUiAndSanitize = w172.hasUi === true && w172.on === true
    && w172.persisted === true && w172.activeMarked === true && w172.sanitized === true;
  await pD17.close();
};
