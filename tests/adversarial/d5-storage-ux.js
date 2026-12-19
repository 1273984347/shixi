/**
 * 对抗断言 · 域⑤：键盘基线与存储层（W86–W87 聚焦环/节点脉冲、W36–W37 采分点、
 * W38–W47 防抖落盘/续答v2/局部更新/快捷键/只读化、W48–W55 数据容灾/错误环、
 * W56–W66 快刷/整卷计时/备份消毒/flush 重试/导入安全）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持。
 */
const path = require('path');   // W47 源码零残留 grep 用（原主文件头部依赖，v3.59.0 拆域随块走）
const { openProbe } = require('../common');   // E3（v3.60.0）：独立 newPage 统一入口
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // ==== W86–W87（v3.28.0 多邻国候选落地：键盘聚焦环 / 知识树当前节点脉冲）====
  // CI 教训（v3.28.0 追修×2）：主页面跑到此处时累积的异步结算状态，在 CI 时序下会确定性
  // 产出结果弹层拦截 W86 的鼠标点击（两连挂同点位，非随机 flake）。照 W69–W81 模式开
  // 独立 newPage——全新 browser context 与主页面状态零共享（见 1906 行注释），从根上隔离。
  const pFx = await openProbe(browser, { errs: errors, tag: 'pFx', viewport: { width: 420, height: 860 }, settleMs: 0 });
  await pFx.waitForFunction(() => window.Store && Store.data && Store.VERSION);

  // W86：:focus-visible 聚焦环——键盘 Tab 聚焦有 3px 环，鼠标点击聚焦不出现（鼠标/触控零干扰）。
  // 鼠标侧要点一个点击后仍存活的按钮：选项点击只切 class 不重渲染（W43 口径）；
  // tree-tab/feature-chip 点击即重渲染销毁自身，焦点掉回 body，测不到"鼠标聚焦无环"。
  checks.W86_focusRing = await (async () => {
    await pFx.keyboard.press('Tab');   // 真实键盘事件 → :focus-visible 应命中
    const kb = await pFx.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return 'no-focus';
      const cs = getComputedStyle(el);
      return (cs.outlineWidth === '3px' && cs.outlineStyle === 'solid' && el.matches(':focus-visible'))
        ? true : 'kbd:' + cs.outlineWidth + '/' + cs.outlineStyle + '/' + el.tagName;
    });
    if (kb !== true) return kb;
    await pFx.evaluate(() => {
      Store.clearResumeSession();
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
      startQuiz();
    });
    const live = await pFx.evaluate(() => !!App.currentQuiz && document.querySelectorAll('.quiz-option').length === 4);
    if (!live) return 'quiz-not-live';
    const mus = await pFx.click('.quiz-view .quiz-option', { timeout: 5000 }).then(() =>
      pFx.evaluate(() => {
        const el = document.activeElement;
        return (el && el.classList && el.classList.contains('quiz-option') && !el.matches(':focus-visible'))
          ? true : 'mouse:' + (el ? el.className : 'null');
      })
    ).catch((e) => {
      const msg = String((e && e.message) || e).slice(0, 50);
      return pFx.evaluate((em) => {   // 尸检：若再被拦截，把拦截物打进返回值（em 从 Node 侧传入，浏览器上下文无 e）
        const m = document.querySelector('.modal-overlay');
        return 'intercepted:' + (m ? (m.querySelector('.modal-title') || {}).textContent + '::' + m.textContent.replace(/\s+/g, ' ').slice(0, 100) : 'none-now') + '::' + em;
      }, msg);
    });
    await pFx.evaluate(() => goHome());
    return mus;
  })() === true;

  // W87：知识树当前节点脉冲——第一个已解锁未完成节点挂 tree-node-current 且动画参数正确；
  // 完成态不抢脉冲；年份树无"下一步"语义不脉冲（全新 context，进度天然为空）
  checks.W87_nodePulse = await pFx.evaluate(() => {
    try {
      App.currentCourse = '15043';
      Store.data.progress['15043'] = {};   // 清节点进度，保证"第一个解锁未完成"确定
      Store.save();
      App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain();
      const cur = document.querySelectorAll('.tree-node-current');
      if (cur.length !== 1) return 'count:' + cur.length;
      const node = cur[0];
      if (!node.classList.contains('unlocked') || node.classList.contains('completed')) return 'wrong-node';
      const cs = getComputedStyle(node.querySelector('.node-icon'));
      if (cs.animationName !== 'nodePulse' || cs.animationDuration !== '1.6s' || cs.animationIterationCount !== 'infinite') {
        return 'anim:' + cs.animationName + '/' + cs.animationDuration + '/' + cs.animationIterationCount;
      }
      const nodes = [...document.querySelectorAll('.tree-node')];
      const firstOpen = nodes.find(n => n.classList.contains('unlocked') && !n.classList.contains('completed'));
      if (firstOpen !== node) return 'not-first-open';
      App.currentTree = 'year'; renderMain();
      if (document.querySelectorAll('.tree-node-current').length !== 0) return 'year-pulsed';
      return true;
    } catch (e) { return 'err:' + e.message; }
    finally {
      App.currentTree = 'knowledge';
      Store.data.progress['15043'] = {};
      Store.save();
      renderMain();
    }
  }) === true;
  await pFx.close();

  // ---- W36. 采分点自查纯函数：归一化命中 / 单字不计分分母 / 档位 / 空输入（v3.14.0）----
  checks.W36_coverage = await page.evaluate(() => {
    const essay = { keywords: ['剩余价值', '可变资本', '劳动力商品', '马'] };
    const r = coverageCheck(essay, '劳动力商品是前提，可变资本带来增殖。。');   // 全角标点不影响命中
    if (r.hit.length !== 2 || r.miss.join() !== '剩余价值') return 'hit:' + JSON.stringify(r);
    if (r.pct === null || Math.abs(r.pct - 2 / 3) > 1e-9) return 'pct:' + r.pct;   // 单字"马"不进分母
    if (r.band !== '中档') return 'band:' + r.band;
    if (!coverageCheck(essay, '').empty) return 'not-empty';
    if (coverageCheck({ keywords: ['马'] }, '马列主义').pct !== null) return 'single-char-pct';
    return true;
  });

  // ---- W37. 采分点自查 UI + essayCov 落盘：对照按钮出命中率、交卷入 examLog（v3.14.0）----
  checks.W37_selfcheckUi = await page.evaluate(() => {
    try {
      App.currentCourse = '15040';
      App.currentNode = { course: '15040', type: 'full', id: 'all' };
      startQuiz();
      const q = App.currentQuiz;
      if (!q || q.mode !== 'full') return 'no-quiz';
      for (let i = 0; i < q.questions.length; i++) { q.index = i; q.selected = q.questions[i].ans; submitAnswer(); }
      if (q.phase !== 'essay') return 'no-essay';
      q.essayIndex = 0;
      q.essayPack[0].revealed = true;
      renderEssayPhase();
      const input = document.querySelector('#fe-check-input');
      const btn = document.querySelector('#fe-check-btn');
      if (!input || !btn) return 'no-ui';
      if (btn.disabled) return 'disabled';
      input.value = (q.essayPack[0].essay.keywords || []).slice(0, 2).join('，') + '。';
      const expect = coverageCheck(q.essayPack[0].essay, input.value);
      const expectStr = '命中 ' + expect.hit.length + '/' + (expect.hit.length + expect.miss.length);
      btn.click();
      const out = document.querySelector('#fe-check-result');
      if (!out || out.style.display === 'none') return 'no-result';
      if (out.textContent.indexOf(expectStr) === -1 || out.textContent.indexOf('≠ 答错') === -1) return 'hit-text:' + out.textContent.slice(0, 60);
      // 交卷：essayCov 数组长度 === essayPack 长度
      q.essayPack.forEach((x, i) => {
        x.revealed = true;
        x.selfScore = x.essay.type === 'essay' ? 6 : 3;
        if (i < q.essayPack.length - 1) q.essayIndex++;
      });
      finishFullExam();
      const last = (Store.data.examLog || []).slice(-1)[0];
      if (!last || last.type !== '全真' || !Array.isArray(last.essayCov) || last.essayCov.length !== q.essayPack.length) return 'no-essaycov:' + JSON.stringify(last && last.essayCov);
      return true;
    } finally {
      document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
      App.currentQuiz = null;
      App.currentNode = null;
      Store.data.examLog = (Store.data.examLog || []).filter(e => e.type !== '全真');
      Store.save();
    }
  });

  // ==== W38-W42：v3.15.0 存储层改造（防抖落盘 + 断点续答 v2）====

  // W38. 防抖落盘：单题作答窗口内 localStorage.setItem 合并为 1 次（改动前基线实测 6 次，红线 ≤2）
  await page.evaluate(() => {
    Store.clearResumeSession();
    App.currentQuiz = null;
    App.currentCourse = '15043';
    App.currentNode = { type: 'knowledge', id: KNOWLEDGE_TREE['15043'].find(n => {
      const len = (BANK['15043'].knowledge[n.id] || []).length;
      return len >= 5 && len <= 12;   // 小节点：体积断言（W39）的绝对阈值按 ≤12 题校准
    }).id };
  });
  await page.waitForTimeout(500);   // 等待窗口内保持无会话：前序用例遗留的陈旧 showResult 定时器（350ms）在此空转作废，防止打中新开的会话
  await page.evaluate(() => startQuiz());
  await page.waitForTimeout(200);
  const w38Calls = await page.evaluate(async () => {
    let calls = 0;
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (k, v) => { calls++; return orig(k, v); };
    const q = App.currentQuiz;
    const question = q.questions[q.index];
    q.selected = question.ans;
    document.querySelector(`.quiz-option[data-ans="${question.ans}"]`).click();
    document.querySelector('#quiz-submit').click();
    await new Promise(r => setTimeout(r, 500));   // 越过 300ms 防抖窗口
    localStorage.setItem = orig;
    return calls;
  });
  checks.W38_debounceSave = w38Calls >= 1 && w38Calls <= 2;

  // W39. 存档瘦身：v2 格式、无 questions 字段、单项 ≤160B、整档体积受控
  checks.W39_sessionSlim = await page.evaluate(() => {
    const s = Store.data.savedSession;
    if (!s || s.v !== 2 || !Array.isArray(s.items) || s.items.length < 5 || s.questions !== undefined) return false;
    const whole = JSON.stringify(s).length;
    return whole < 2500
      && whole < s.items.length * 160 + 300
      && s.items.every(it => JSON.stringify(it).length <= 160);
  });

  // W40. 续答 v2 跨 reload 存活：pagehide flush 兜底 + 按指纹重建 + 选项排布逐字一致
  const w40Before = await page.evaluate(() => App.currentQuiz.questions[1].opts.slice().sort().join('|'));
  await page.reload();
  await page.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  checks.W40_resumeV2Reload = await page.evaluate((optsBefore) => {
    const s = Store.data.savedSession;
    if (!s || s.v !== 2) return false;
    const [cid, type, id] = s.key.split('|');
    App.currentCourse = cid;
    App.currentNode = { type, id };
    startQuiz();
    const q = App.currentQuiz;
    const cur = q.questions[q.index];
    return q.index === 1
      && Store._qFp(cur.stem) === s.items[1].f
      && cur.opts.slice().sort().join('|') === optsBefore;
  }, w40Before);

  // W41. 指纹失配降级：任一题重建缺题 → 该节点档清空、正常开卷第 1 题（宁重做不错位）。
  // v3.64.0 I5 起失配改按 key 清（不再连坐全科）——先清空存档区再种单条，「mirror === null」
  // 断言只在无其他节点存档残留时成立（此前靠无参全清顺手抹掉前序用例残留；连坐反面由 W152 钉死）
  checks.W41_resumeMiss = await page.evaluate(() => {
    App.currentQuiz = null;
    Store.clearResumeSession();   // 自含化清场：前序用例可能残留其他节点存档
    App.currentCourse = '15043';
    App.currentNode = { type: 'knowledge', id: 'review' };
    Store.data.savedSession = {
      v: 2, key: '15043|knowledge|review', course: '15043', type: 'knowledge', id: 'review',
      index: 1, correct: 0, unscored: 0, combo: 0, savedAt: Date.now(),
      items: [{ f: '不存在的指纹指纹指纹指纹指纹' }, { f: '另一个坏指纹另一个坏指纹' }]
    };
    startQuiz();
    return App.currentQuiz && App.currentQuiz.index === 0 && Store.data.savedSession === null;
  });

  // W42. v1 胖存档迁移：reload 后 _migrate 转 v2（指纹 + 反推排列），questions 字段清除
  await page.evaluate(() => {
    App.currentQuiz = null;
    const cid = '15043';
    const node = KNOWLEDGE_TREE[cid].find(n => (BANK[cid].knowledge[n.id] || []).length >= 3);
    const src = BANK[cid].knowledge[node.id][0];
    const clone = shuffleOptionsWithOrder(src, [1, 0, 3, 2]);   // 模拟历史会话的洗牌克隆
    Store.data.savedSession = {
      key: cid + '|knowledge|' + node.id, course: cid, type: 'knowledge', id: node.id,
      index: 1, correct: 0, unscored: 0, combo: 0, savedAt: Date.now(),
      questions: [clone, clone, clone]
    };
    Store.save();
    Store.flush();
  });
  await page.reload();
  await page.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  checks.W42_v1Migrate = await page.evaluate(() => {
    const s = Store.data.savedSession;
    return !!s && s.v === 2 && Array.isArray(s.items) && s.items.length === 3
      && !s.questions && s.items.every(it => it.f && Array.isArray(it.p) && it.p.length === 4);
  });

  // ==== W43-W45：v3.16.0 交互（点选局部更新 + 键盘快捷键）====

  // W43. 点选项不整屏重渲染：stem 节点引用保持、selected 互斥、submit 启用
  await page.evaluate(() => {
    Store.clearResumeSession();
    App.currentQuiz = null;
    App.currentCourse = '15043';
    // v3.20.1：不再注入 App.currentView='quiz'——键盘守卫已改为 .quiz-view 存在性判定，
    // 三用例走真实 startQuiz 路径（注入曾掩盖守卫恒真的死代码缺陷，Q2）。
    App.currentNode = { type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  checks.W43_optionClickNoRebuild = await page.evaluate(() => {
    const stem = document.querySelector(".quiz-stem");
    document.querySelector('.quiz-option[data-ans="A"]').click();
    return stem.isSameNode(document.querySelector(".quiz-stem"))
      && document.querySelector('.quiz-option[data-ans="A"]').classList.contains("selected")
      && !document.querySelector('.quiz-option[data-ans="B"]').classList.contains("selected")
      && !document.querySelector("#quiz-submit").disabled;
  });

  // W44. 键盘：字母选答 → Enter 提交出反馈 → Enter 前进下一题
  checks.W44_keyboard = await page.evaluate(() => {
    const press = (key) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    const q = App.currentQuiz;
    const ans = q.questions[q.index].ans;
    press(ans.toLowerCase());
    const selected = document.querySelector(`.quiz-option[data-ans="${ans}"]`).classList.contains("selected");
    press("Enter");
    const feedback = !!document.querySelector(".quiz-footer.answered");   // v3.29.0 反馈进驻底部槽位
    const idxBefore = App.currentQuiz.index;
    press("Enter");
    return selected && feedback && App.currentQuiz.index === idxBefore + 1;
  });

  // W45. 键盘 Esc：路由到退出按钮 → 挽留弹层（v3.29.0 D5 取代原生 confirm）→「退出」文字链回首页清会话
  checks.W45_keyboardEsc = await page.evaluate(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    const guard = !!document.querySelector("#quit-guard");
    const leave = document.querySelector("#quit-leave");
    if (leave) leave.click();
    return guard && App.currentQuiz === null && App.currentView === "map";
  });

  // ==== W46-W47：v3.17.0 BANK 运行时只读化 ====

  // W46. 答题前后 BANK['15043'] 深比较不变（写穿透回归守卫）+ 错次文案改渲染时查询仍正确
  const w46BankBefore = await page.evaluate(() => JSON.stringify(BANK['15043']));
  await page.evaluate(() => {
    Store.clearResumeSession();
    App.currentQuiz = null;
    App.currentCourse = '15043';
    App.currentView = 'quiz';
    App.currentNode = { type: 'knowledge', id: 'review' };
    startQuiz();
  });
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const q = App.currentQuiz;
    const question = q.questions[q.index];
    q.selected = ['A', 'B', 'C', 'D'].find(l => l !== question.ans);   // 答错：走 addWrong + wt 文案路径
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
  });
  await page.waitForTimeout(200);
  checks.W46_wrongTimesLine = await page.evaluate(() => {
    const fb = document.querySelector('.quiz-footer.answered');   // v3.29.0 反馈条
    const text = fb ? fb.textContent : '';
    return text.indexOf('累计第') !== -1 || text.indexOf('已收进错题本') !== -1;
  });
  checks.W46_bankUnchanged = await page.evaluate((before) => JSON.stringify(BANK['15043']) === before, w46BankBefore);

  // W47. 源码零残留：index.html 不再出现 _wrongTimes/_pastWrongTimes/_cleared（Node 侧 grep）
  checks.W47_bankReadonlyGrep = !/_wrongTimes|_pastWrongTimes|_cleared/.test(
    require('fs').readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8'));   // v3.59.0：本文件移至 tests/adversarial/，多退一级

  // ==== W48–W52（v3.18.0 批次一：数据容灾）====
  // 注意：先等 450ms 排空前序用例（W46 答题）遗留的 300ms 防抖 save，否则 reload 时
  // pagehide 兜底 flush 会用内存数据覆盖刚写入的损坏串，隔离不会发生（实测踩中）。
  // W48a：非法 JSON 主键 → 损坏隔离 + 告警条（1 份）+ 诊断纯函数
  await page.waitForTimeout(450);
  await page.evaluate(() => localStorage.setItem('zk_quiz_app_v1', '{{{'));
  await page.reload();
  await page.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  const w48keys1 = await page.evaluate(() => Object.keys(localStorage).filter(k => k.indexOf('zk_quiz_app_v1_corrupt_') === 0));
  const w48a = w48keys1.length === 1 && await page.evaluate(k => localStorage.getItem(k) === '{{{', w48keys1[0]);
  const w49a = await page.evaluate(() => {
    const b = document.querySelector('.corrupt-banner');
    if (!b) return false;
    return b.textContent.includes('损坏') && b.textContent.includes('1 份') && getComputedStyle(b).zIndex === '90';
  });
  const w48diag = await page.evaluate(ks => {
    const t = corruptDiagText(ks);
    return t.includes('zk_quiz_app_v1_corrupt_') && t.includes('v' + Store.VERSION) && t.includes('{{{');
  }, w48keys1);
  // W48b：合法 JSON 但结构非法 → 第二份隔离；告警条显示 2 份（同样先排空防抖窗口）
  await page.waitForTimeout(450);
  await page.evaluate(() => localStorage.setItem('zk_quiz_app_v1', '{"a":1}'));
  await page.reload();
  await page.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  const w48b = await page.evaluate(() => {
    const ks = Object.keys(localStorage).filter(k => k.indexOf('zk_quiz_app_v1_corrupt_') === 0);
    const b = document.querySelector('.corrupt-banner');
    return ks.length === 2 && ks.some(k => localStorage.getItem(k) === '{"a":1}')
      && !!b && b.textContent.includes('2 份');
  });
  checks.W48_corruptIsolate = w48a && w48b && w48diag === true;
  // W49：处置闭环（confirm 由主页全局 accepter 应答；按钮守卫防误崩整套）+ 正常态无告警
  await page.evaluate(() => { const b = document.querySelector('#corrupt-dismiss'); if (b) b.click(); });
  await page.waitForTimeout(300);
  const w49dismiss = await page.evaluate(() =>
    Object.keys(localStorage).filter(k => k.indexOf('zk_quiz_app_v1_corrupt_') === 0).length === 0
    && !document.querySelector('.corrupt-banner'));
  await page.evaluate(() => localStorage.setItem('zk_quiz_app_v1', JSON.stringify(Store.data)));
  await page.reload();
  await page.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  const w49clean = await page.evaluate(() => !document.querySelector('.corrupt-banner'));
  checks.W49_corruptBanner = w49a && w48b && w49dismiss && w49clean === true;
  // W50：备份载荷 _meta（版本/时间/五计数/数据同引用）
  checks.W50_backupMeta = await page.evaluate(() => {
    const p = buildBackupPayload();
    const d = Store.data;
    const exp = {
      dailyLogDays: Object.keys(d.dailyLog || {}).length,
      wrongTotal: Object.values(d.wrongBook || {}).reduce((a, b) => a + Object.keys(b).length, 0),
      reviewTotal: Object.values(d.reviewSched || {}).reduce((a, b) => a + Object.keys(b).length, 0),
      cardSRSTotal: Object.keys(d.cardSRS || {}).length,
      examLogLen: (d.examLog || []).length,
      lastActive: Object.keys(d.dailyLog || {}).sort().pop() || null
    };
    return p._meta.v === Store.VERSION && typeof p._meta.at === 'number'
      && JSON.stringify(p._meta.counts) === JSON.stringify(exp) && p.data === d;
  }) === true;
  // W51：导入 diff 预览 + 旧扁平备份兼容（新页执行：主页 dialog 全局 accept 会二次应答）
  // 两点实测教训：
  // ① browser.newPage() 每次创建全新 browser context，localStorage 互不相通——每个新页
  //    必须自含 setup，禁止假设"同 origin 共享存储"（曾因此 p3 读到 0 天，文案断言全错位）；
  // ② 持久化必须 save()+flush()——flush() 无脏标记时是 no-op。
  const w51setup = `(() => {
    const t = Date.now(), d = n => new Date(t - n * 86400000).toISOString().slice(0, 10);
    Store.data.dailyLog = {};
    [1, 2, 3].forEach(n => { Store.data.dailyLog[d(n)] = { n: 5, c: 4, w: 0 }; });
    Store.save();
    Store.flush();
    window.__backupPayload = JSON.stringify({
      _meta: { v: Store.VERSION, at: Date.now() - 5 * 86400000, counts: { dailyLogDays: 1, wrongTotal: 0, cardSRSTotal: 0, examLogLen: 0, lastActive: d(9) } },
      data: { user: { xp: 42, dailyTasks: {} }, progress: {}, wrongBook: {}, nodeStats: {}, cardSRS: {},
              dailyLog: { [d(9)]: { n: 2, c: 1, w: 0 } }, examLog: [], qflags: {}, planLog: {}, importBank: {},
              stats: { correct: 1, total: 2, quizzesDone: 0, writesDone: 0 }, achievements: [], savedSession: null }
    });
    window.__beforeImport = JSON.stringify(Store.data);
    App.currentView = 'profile';
    renderMain();
  })()`;
  // p2：cancel 分支——diff 文案正确、取消后数据零变更
  const w51msgs = [];
  const p2 = await openProbe(browser, { errs: errors, tag: 'p2', settleMs: 800,
    dialog: async d => { w51msgs.push(d.message()); await d.dismiss(); } });
  await p2.evaluate(w51setup);
  const w51buf = await p2.evaluate(() => window.__backupPayload);
  await p2.setInputFiles('#progress-file', { name: 'bk.json', mimeType: 'application/json', buffer: Buffer.from(w51buf, 'utf8') });
  await p2.waitForTimeout(400);
  const w51cancel = await p2.evaluate(() => JSON.stringify(Store.data) === window.__beforeImport);
  const w51msg = w51msgs.find(m => m.includes('打卡天数')) || '';
  await p2.close();
  // p3：accept 分支——导入生效（独立 context，自含同样的 3 天 setup）
  const w51msgs3 = [];
  const p3 = await openProbe(browser, { errs: errors, tag: 'p3', settleMs: 800,
    dialog: async d => { w51msgs3.push(d.message()); await d.accept(); } });
  await p3.evaluate(w51setup);
  await p3.setInputFiles('#progress-file', { name: 'bk.json', mimeType: 'application/json', buffer: Buffer.from(w51buf, 'utf8') });
  await p3.waitForTimeout(500);
  // 导入生效的结构性证据：dailyLog 变为备份的 1 天（d(9)）。不断言 xp 精确值——
  // 导入后 init→checkAchievements 会对最小数据重发成就 XP（实测 +100），xp 不再可信。
  const w51accept = await p3.evaluate(() => {
    const d9 = new Date(Date.now() - 9 * 86400000).toISOString().slice(0, 10);
    return Object.keys(Store.data.dailyLog).length === 1 && !!Store.data.dailyLog[d9]
      && JSON.stringify(Store.data) !== window.__beforeImport;
  });
  // 旧扁平格式（存量备份）仍可导入：dailyLog 清空 + stats 归零（xp 因成就重发不断言）
  await p3.setInputFiles('#progress-file', { name: 'old.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ user: { xp: 1, dailyTasks: {} }, progress: {} }), 'utf8') });
  await p3.waitForTimeout(500);
  const w51flat = await p3.evaluate(() =>
    Object.keys(Store.data.dailyLog).length === 0 && Store.data.stats.total === 0);
  await p3.close();
  checks.W51_importDiff = w51cancel && w51accept && w51flat
    && w51msg.includes('5 天前') && w51msg.includes('打卡天数：备份 1 天 → 当前 3 天')
    && w51msgs3.some(m => m.includes('打卡天数：备份 1 天 → 当前 3 天')) === true;
  // W52：存储用量显示（个人页）。先 save()+flush() 强制置脏落盘——flush 无脏时是 no-op，
  // 直接读 localStorage 会读到其他测试页残留的写入（实测踩中），比对结果全看运气。
  checks.W52_storageUsage = await page.evaluate(() => {
    App.currentView = 'profile';
    renderMain();
    Store.save();
    Store.flush();
    const persisted = localStorage.getItem('zk_quiz_app_v1');
    // ⚠️ v3.73.0（阶段 1-A）：storeUsage() 现在**把导入回滚点快照计入**——
    //   快照是整档副本、体积与主档相当，只统计主档会让用户看到的占比只有真实值的一半，
    //   个人页的配额告警（≥60% 变红）因此失准。故期望值须与 storeUsage() 的口径一致。
    const pre = localStorage.getItem('zk_quiz_preimport_v1');
    const extra = pre ? pre.length : 0;
    const u = storeUsageOf(persisted.length + extra);
    const el = document.querySelector('#storage-usage');
    const b = storeUsageOf(3500000);
    // 显示值必须等于 storeUsage() 的实测值（口径唯一）
    const shown = storeUsage();
    return persisted.length === JSON.stringify(Store.data).length
      && !!el && el.textContent.includes(u.kb + ' KB') && el.textContent.includes(u.pct + '%')
      && shown.kb === u.kb && shown.pct === u.pct
      && b.kb === 3418 && b.pct === 66.8;
  }) === true;

  // ==== W53–W55（v3.19.0 批次二：可观测性；错误制造在新页，防污染主页 errors 数组）====
  const pErr = await openProbe(browser, { errs: [], settleMs: 500, autoDialog: false });   // W53-55 故意抛错页：错误不进套件收集（原行为）
  await pErr.evaluate(() => clearErrLog());
  // W53：error + unhandledrejection 双通道入账（含版本号与堆栈）
  await pErr.evaluate(() => setTimeout(() => { throw new Error("diag-test"); }, 0));
  await pErr.waitForTimeout(300);
  await pErr.evaluate(() => { Promise.reject(new Error("rej-test")); });
  await pErr.waitForTimeout(300);
  // W53 先断言（此时两条测试错误还在环内）——灌满环形会被挤出，顺序不可对调。
  // 注意：w53ring0 已回到 Node 侧，页面全局（Store 等）不可用，版本号先在页面取好。
  const w53appV = await pErr.evaluate(() => Store.VERSION);
  const w53ring0 = await pErr.evaluate(() => getErrLog());
  checks.W53_errCapture = w53ring0.some(e => e.type === 'error' && e.msg.includes('diag-test') && e.v === w53appV && !!e.stack)
    && w53ring0.some(e => e.type === 'rejection' && e.msg.includes('rej-test')) === true;
  // W55：errlog 不进备份载荷 + diagText 内容齐全（同样须在环形挤出前检查）
  const w55a = await pErr.evaluate(() => {
    const s = JSON.stringify(buildBackupPayload());
    return !s.includes('diag-test') && (localStorage.getItem('zk_quiz_errlog_v1') || '').includes('diag-test');
  });
  const w55b = await pErr.evaluate(() => {
    const t = diagText();
    return t.includes('v' + Store.VERSION) && t.includes('UA:') && t.includes('diag-test') && t.includes('KB');
  });
  checks.W55_errExcluded = w55a && w55b === true;
  // W54a：环形上限——再灌 25 条（合计 27 > 20），只留最近 20，最新为 ring-25
  await pErr.evaluate(() => {
    for (let i = 1; i <= 25; i++) setTimeout(() => { throw new Error("ring-" + i); }, 0);
  });
  await pErr.waitForTimeout(600);
  const w53ring = await pErr.evaluate(() => getErrLog());
  const w54last = w53ring[w53ring.length - 1] || {};
  const w54ring = w53ring.length === 20 && w54last.msg === 'ring-25';
  // W54b：写入熔断——新 context 单页 60 次直推，第 50 次即止（最新 m49）
  const pFuse = await openProbe(browser, { errs: errors, tag: 'pFuse', settleMs: 500 });
  const w54fuse = await pFuse.evaluate(() => {
    for (let i = 0; i < 60; i++) ErrLog.push({ t: 0, type: 'error', msg: 'm' + i });
    const l = getErrLog();
    return l.length === 20 && l[l.length - 1].msg === 'm49';
  });
  checks.W54_errCap = w54ring && w54fuse === true;
  await pErr.evaluate(() => clearErrLog());
  await pFuse.evaluate(() => clearErrLog());
  await pErr.close();
  await pFuse.close();

  // ==== W56–W58（v3.20.0 批次一：热身快刷 drill；独立页防污染主页统计）====
  // 快照口径：断点续答/节点进度/今日配额/模考成绩四键——drill 只许动 wrongBook 与全局 stats/xp
  const pDrill = await openProbe(browser, { errs: errors, tag: 'pDrill', settleMs: 500 });
  const drillSnap = () => pDrill.evaluate(() => JSON.stringify({
    s: Store.data.savedSession || null, p: Store.data.progress,
    d: Store.data.user.dailyTasks, e: Store.data.examLog
  }));
  const w56snap0 = await drillSnap();
  // W56a：抽题——mode=drill、恰 10 题、无 deadline（不限时）、题数不超过现算题池
  const w56a = await pDrill.evaluate(() => {
    App.currentCourse = '15043';
    Store.data.savedSession = null;
    App.currentNode = { course: '15043', type: 'drill', id: 'drill' };
    startQuiz();
    const q = App.currentQuiz;
    const pool = Object.values(BANK['15043'].knowledge || {}).flat();
    return !!q && q.mode === 'drill' && q.questions.length === 10
      && q.questions.length <= pool.length && q.deadline === 0;
  });
  // W56b：故意答错 3 题——无断点存档、进度/配额/成绩单快照零变化
  for (let i = 0; i < 3; i++) {
    await pDrill.evaluate(() => {
      const q = App.currentQuiz;
      q.selected = ['A','B','C','D'].find(l => l !== q.questions[q.index].ans);
      document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
      document.querySelector('#quiz-submit').click();
    });
    await pDrill.waitForTimeout(150);
    await pDrill.evaluate(() => { const n = document.querySelector('#quiz-next'); if (n) n.click(); });
  }
  const w56snap1 = await drillSnap();
  const w56b = await pDrill.evaluate(() => !Store.data.savedSession);
  checks.W56_drillStart = w56a && w56b && w56snap1 === w56snap0;
  // W57：剩余 7 题全答对走完——dailyTasks/examLog 零变化、无结算弹层、直接回首页
  for (let i = 0; i < 7; i++) {
    await pDrill.evaluate(() => {
      const q = App.currentQuiz;
      q.selected = q.questions[q.index].ans;
      document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
      document.querySelector('#quiz-submit').click();
    });
    await pDrill.waitForTimeout(150);
    await pDrill.evaluate(() => { const n = document.querySelector('#quiz-next'); if (n) n.click(); });
  }
  await pDrill.waitForTimeout(700);   // 末题 350ms 延时结算 finishDrill
  const w57snap = await drillSnap();
  checks.W57_drillNoQuota = await pDrill.evaluate(() =>
    !App.currentQuiz && !document.querySelector('.modal-overlay') && App.currentView === 'map'
  ) && w57snap === w56snap0;
  // W58：答错入错题本（wrongTimes 精确 +1，先读基线排除历史干扰）+ 任务列表不出现"快刷"
  const w58a = await pDrill.evaluate(() => {
    App.currentNode = { course: '15043', type: 'drill', id: 'drill' };
    startQuiz();
    const q = App.currentQuiz;
    const question = q.questions[0];
    window.__w58 = { stem: question.stem, wt0: Store.wrongTimesOf('15043', question) };
    q.selected = ['A','B','C','D'].find(l => l !== question.ans);
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
    return Store.wrongTimesOf('15043', question) === window.__w58.wt0 + 1
      && Store.getWrongList('15043').some(e => e.stem === question.stem);
  });
  const w58b = await pDrill.evaluate(() => {
    App.currentQuiz = null;
    App.currentView = 'profile';
    renderMain();
    const el = document.querySelector('.daily-tasks');
    return !!el && !el.textContent.includes('快刷');
  });
  checks.W58_drillWrongBook = w58a && w58b === true;
  await pDrill.evaluate(() => { Store.data.wrongBook['15043'] = {}; Store.save(); });
  await pDrill.close();

  // ==== W59–W61（v3.20.1 CodeReview 批次二：整卷计时 / 键盘真实路径 / 备份消毒；独立页 pFix）====
  const pFix = await openProbe(browser, { errs: errors, tag: 'pFix', settleMs: 0 });
  await pFix.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  // W59：full 模式定时器必须启动（修复前只对 exam 启动，150 分钟限时从不生效），且到点自动交卷
  checks.W59_fullTimer = await pFix.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'full', id: 'all' };
    startQuiz();
    return App.examTimer !== null && !!App.currentQuiz
      && App.currentQuiz.mode === 'full' && App.currentQuiz.deadline > Date.now();
  }) === true;
  await pFix.evaluate(() => { App.currentQuiz.deadline = Date.now() + 700; });
  await pFix.waitForTimeout(1500);
  checks.W59_fullTimer = checks.W59_fullTimer && await pFix.evaluate(() =>
    !App.currentQuiz && !App.examTimer && !!document.querySelector('.modal-overlay')) === true;
  await pFix.evaluate(() => {
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    goHome();
  });
  // W60：键盘快捷键真实路径（不注入 currentView——修复前守卫恒真，快捷键是死代码）
  checks.W60_kbRealPath = await pFix.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();   // 不设 App.currentView——守卫修复后应凭 .quiz-view 判定
    const q = App.currentQuiz;
    const ans = q.questions[q.index].ans;
    const press = key => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    press(ans.toLowerCase());
    const selected = document.querySelector(`.quiz-option[data-ans="${ans}"]`).classList.contains('selected');
    press('Enter');
    return selected && App.currentQuiz.answered === true;
  }) === true;
  // W61：恶意备份消毒——streak/level/examLog/dailyLog 白名单强转，__proto__ 键剔除，无脚本执行
  await pFix.evaluate(() => {
    App.currentQuiz = null;   // W60 留下的进行中会话会让 renderMain 早退，先清场
    App.currentView = 'profile';
    renderMain();
  });   // #progress-file 挂在个人页
  await pFix.setInputFiles('#progress-file', { name: 'evil.json', mimeType: 'application/json',
    buffer: Buffer.from('{"user":{"xp":0,"streak":"<img src=x onerror=window.__xss=1>","level":"x","hearts":99},'
      + '"progress":{"15043":{}},"examLog":[{"type":"<b>","score":"<i>","date":"<script>ab"}],'
      + '"dailyLog":{"__proto__":{"n":1},"2026-09-06":{"n":"<u>","c":2,"w":3}}}', 'utf8') });
  await pFix.waitForTimeout(500);
  const w61subs = await pFix.evaluate(() => {
    const d = Store.data;
    const streakEl = document.querySelector('.stat-item.streak');
    return {
      c1_xss: window.__xss === undefined,
      c2_streak: typeof d.user.streak === 'number' && d.user.streak >= 0,   // 消毒为 0 后 init 签到会重算，只断言数值型
      c3_level: d.user.level === 1,
      c4_hearts: typeof d.user.hearts === 'number' && d.user.hearts < 99,   // 消毒为 5 后成就/任务奖励可能 +1，断"未带毒"不变量
      c5_examLen: Array.isArray(d.examLog) && d.examLog.length === 1,
      c6_examType: !!d.examLog[0] && d.examLog[0].type === '冲刺' && typeof d.examLog[0].score === 'number',
      c7_date: !!d.examLog[0] && d.examLog[0].date === '',
      c8_proto: Object.keys(d.dailyLog).indexOf('__proto__') === -1,
      c9_dlLen: Object.keys(d.dailyLog).length === 1,
      c10_dlN: typeof (d.dailyLog['2026-09-06'] || {}).n === 'number',
      c11_img: !streakEl || streakEl.innerHTML.indexOf('<img') === -1,
      _dbg: JSON.stringify({ hearts: d.user.hearts, hasHearts: 'hearts' in d.user, userKeys: Object.keys(d.user), level: d.user.level, streak: d.user.streak, xp: d.user.xp, dl: Object.keys(d.dailyLog).length })
    };
  });
  checks.W61_detail = w61subs;
  checks.W61_backupSanitized = Object.keys(w61subs).every(k => k === '_dbg' || w61subs[k] === true) === true;
  await pFix.evaluate(() => { Store.data.wrongBook['15043'] = {}; Store.save(); });
  await pFix.close();

  // ==== W62–W66（v3.20.1 CodeReview 批次三：flush 重试 / 防重入 / 迁移补齐 / 导入键安全 / 配额记忆化）====
  const pFix2 = await openProbe(browser, { errs: errors, tag: 'pFix2', settleMs: 0 });
  await pFix2.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  // W62：flush 写盘失败 → _dirty 保持 true（ErrLog 记账），恢复后重试成功落盘
  checks.W62_flushRetry = await pFix2.evaluate(() => {
    const ls = window.localStorage;
    // 只对主数据键抛错（模拟配额满）；ErrLog 自身的落盘走原型方法不受影响
    ls.setItem = function (k, v) {
      if (k === 'zk_quiz_app_v1') throw new Error('quota-sim');
      Storage.prototype.setItem.call(ls, k, v);
    };
    Store.data.user.xp += 1;
    Store.save();
    Store.flush();
    const dirtyKept = Store._dirty === true;
    const logged = getErrLog().some(e => (e.msg || '').includes('flush失败'));
    delete ls.setItem;   // 还原原型方法
    Store.flush();
    const retried = Store._dirty === false;
    return dirtyKept && logged && retried;
  }) === true;
  // W63：自评提交双击只发一次奖励（write1 预置已完成，排除任务奖励干扰 XP 差值）
  const w63 = await pFix2.evaluate(() => {
    App.currentCourse = '15043';
    const essay = (ESSAY_BANK['15043'] || []).find(e => e.stem && e.answer);
    if (!essay) return 'no-essay';
    App.currentQuiz = null; App.cloze = null;
    App.currentEval = essay; App.currentEvalList = null; App.currentEvalIdx = 0;
    renderMain();
    const sb = document.querySelector('.score-btn[data-score="3"]');
    if (!sb) return 'no-score-btn';
    Store.data.user.dailyTasks.write1 = { done: true, count: 99 };
    const xp0 = Store.data.user.xp;
    sb.click();
    const s1 = document.querySelector('#eval-submit');
    if (!s1) return 'no-submit';
    s1.click(); s1.click();   // 双击：第二击必须被守卫拦下
    const delta = Store.data.user.xp - xp0;
    const guarded = App.currentEval === null;
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    App.currentEval = null;
    goHome();
    return delta === 60 && guarded;
  });
  checks.W63_evalOnce = w63 === true;
  // W64：缺 importBank 的数据档（旧备份）经 _migrate 补齐，且幂等
  checks.W64_migrateImportBank = await pFix2.evaluate(() => {
    delete Store.data.importBank;
    Store._migrate();
    const ok1 = !!Store.data.importBank && typeof Store.data.importBank === 'object';
    Store._migrate();
    return ok1 && !!Store.data.importBank;
  }) === true;
  // W65：文件名 __proto__ 的导入不再静默丢失（键带 f: 前缀后为安全自有属性）
  await pFix2.evaluate(() => {
    App.currentEval = null;
    App.currentView = 'profile';
    renderMain();
    return !!document.querySelector('#import-file');
  });
  await pFix2.setInputFiles('#import-file', { name: '__proto__', mimeType: 'text/plain',
    buffer: Buffer.from('1、快刷导入键名安全测试题干（ ）\nA. 选项一\nB. 选项二\nC. 选项三\nD. 选项四\n答案：A\n', 'utf8') });
  await pFix2.waitForTimeout(500);
  checks.W65_importKeySafe = await pFix2.evaluate(() => {
    const bank = Store.data.importBank || {};
    const total = Object.values(bank).reduce((a, b) => a + b.length, 0);
    return total >= 1 && JSON.stringify(bank).indexOf('快刷导入键名安全测试题干') >= 0;
  }) === true;
  // W66：dailyQuota 记忆化后行为不变——同参两次深度相等，clamp 边界保持。
  // v3.63.0 I1 起 dailyQuota 有两形态（W1 教训：按符号分支断言，两形态各写各的）：
  //   考后（dLeft<0）= postExam:true + mc/essay 归 0；考前 = 阶梯范围 [10,60]/[1,6]。
  // 注入 now 取「EXAM_DAY 前 30 天」动态算（硬编码日期会随考季翻转过期翻红）。
  checks.W66_quotaMemo = await pFix2.evaluate(() => {
    const a = JSON.stringify(dailyQuota());
    const b = JSON.stringify(dailyQuota());
    const ed = window.EXAM_DAY || [2026, 10, 24];
    const pre = new Date(ed[0], ed[1] - 1, ed[2] - 30);
    const c = JSON.parse(JSON.stringify(dailyQuota(pre)));
    const q = dailyQuota();
    const preOk = c.days >= 1 && c.postExam === false
      && c.mc >= 10 && c.mc <= 60 && c.essay >= 1 && c.essay <= 6;
    const realOk = q.postExam === true
      ? (q.mc === 0 && q.essay === 0 && q.days < 0)
      : (q.mc >= 10 && q.mc <= 60 && q.essay >= 1 && q.essay <= 6);
    return a === b && preOk && realOk;
  }) === true;
  await pFix2.evaluate(() => { Store.data.wrongBook['15043'] = {}; Store.save(); });
  await pFix2.close();

};
