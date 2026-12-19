/**
 * 对抗断言 · 域⑥：几何与交互探针（W67–W72 槽位/触控/快刷确认、W81 3D 主按钮、
 * W88–W94 反馈条几何与桌面通栏、W99–W100 自愈/模板兜底、W101–W107 导入安全/半会话自愈/
 * 草稿保留/双击不吞解析）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持（多为独立 newPage 自含）。
 */
const { openProbe } = require('../common');   // E3（v3.60.0）：独立 newPage 统一入口
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // ==== W67（v3.21.0：固定槽位下长反馈卡答错后"下一题"按钮可视性 + 与提交同槽）====
  // v3.20.2 曾因反馈卡把按钮顶出可视区卡死（现场复现）；v3.21.0 起 .quiz-footer sticky
  // 钉底 + 会话中底栏隐藏——按钮必须零滚动完整可见，且与"提交答案"占据同一槽位（不跳动）。
  const pNext = await openProbe(browser, { errs: errors, tag: 'pNext', viewport: { width: 500, height: 640 }, settleMs: 0 });
  await pNext.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  checks.W67_nextBtnVisible = await pNext.evaluate(() => {
    const target = BANK['15040'].knowledge.review.find(q => q.stem.includes('四项基本原则是指'));
    const rest = BANK['15040'].knowledge.review.filter(q => q !== target);
    App.currentCourse = '15040';
    App.currentNode = { type: 'knowledge', id: 'review' };
    App.currentQuiz = { questions: rest.slice(0, 5).concat([target], rest.slice(5, 8)),
      index: 5, correct: 0, unscored: 0, combo: 0, answered: false, selected: null, answers: [], mode: 'normal' };
    renderQuiz();
    const submitRect = document.getElementById('quiz-submit').getBoundingClientRect();
    const wrong = ['A', 'B', 'C', 'D'].find(l => l !== App.currentQuiz.questions[5].ans);
    document.querySelector(`.quiz-option[data-ans="${wrong}"]`).click();
    document.querySelector('#quiz-submit').click();
    const main = document.getElementById('app-main');
    const btn = document.getElementById('quiz-next');
    if (!btn) return 'no-btn';
    const br = btn.getBoundingClientRect();
    const mr = main.getBoundingClientRect();
    const visible = br.top >= mr.top && br.bottom <= mr.bottom + 1;   // sticky 钉底 = 零滚动完整可见
    const sameSlot = Math.abs(br.left - submitRect.left) < 1 && Math.abs(br.width - submitRect.width) < 1;
    const tabHidden = getComputedStyle(document.getElementById('app-tabbar')).display === 'none';
    return visible && sameSlot && tabHidden;
  }) === true;
  // 换题回顶部：清掉答后滚位，新题干从进度条起完整可读
  checks.W67_nextResetsScroll = await pNext.evaluate(() => {
    document.getElementById('quiz-next').click();
    return document.getElementById('app-main').scrollTop === 0;
  }) === true;
  await pNext.evaluate(() => { Store.data.wrongBook['15040'] = {}; Store.save(); });

  // ==== W68（v3.21.0：fe-stage 滚到底后交卷/下一题按钮零遮挡完整可见）====
  // v3.20.3 断言口径是"按钮完整在底栏上方"；v3.21.0 会话中底栏隐藏，改断"零遮挡完整可见"，
  // 大字号 fz=1.3 × 最长答案 × 受限视口的最坏组合照旧钉死。
  await pNext.evaluate(() => applyFontScale(1.3));
  checks.W68_feStageBtnClear = await pNext.evaluate(() => {
    const all = Object.values(ESSAY_BANK).flat();
    const longest = all.reduce((a, b) => (b.answer || '').length > (a.answer || '').length ? b : a);
    App.currentCourse = '15044';
    App.currentNode = { type: 'knowledge', id: 'review' };
    App.currentQuiz = { questions: [], index: 0, correct: 0, unscored: 0, combo: 0, answered: false,
      selected: null, answers: [], mode: 'full', phase: 'essay', startedAt: Date.now(),
      deadline: Date.now() + 150 * 60 * 1000,
      essayPack: [{ essay: longest, revealed: true, selfScore: null }], essayIndex: 0 };
    renderEssayPhase();
    const main = document.getElementById('app-main');
    main.scrollTop = main.scrollHeight;
    const btn = document.getElementById('fe-next');
    const mr = main.getBoundingClientRect();
    const r = btn.getBoundingClientRect();
    const tabHidden = getComputedStyle(document.getElementById('app-tabbar')).display === 'none';
    return tabHidden && r.top >= mr.top && r.bottom <= mr.bottom + 1;
  }) === true;

  // ==== W81（v3.26.0：主按钮多邻国式 3D 底边——实底零模糊阴影 + 按下 translateY 下沉）====
  // 用未 disabled 的隐藏探针取计算样式：现场按钮（如 fe-next）可能处于 :disabled，
  // 其 box-shadow:none 规则会掩盖启用态底边；探针同时验证 --theme-primary-dark 真实解析。
  checks.W81_primaryBtn3D = await pNext.evaluate(() => {
    const probe = document.createElement('button');
    probe.className = 'btn-primary';
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const cs = getComputedStyle(probe);
    const shadowOk = cs.boxShadow.includes('0px 4px 0px');           // 实底底边（blur=0）
    probe.remove();
    let activeOk = false;                                            // :active 规则文本断言（无法合成伪类事件）
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch (e) { continue; }
      for (const r of rules) {
        if (r.selectorText && r.selectorText.includes('.btn-primary:active')
            && r.style && r.style.transform.includes('translateY(4px)')) activeOk = true;
      }
    }
    return shadowOk === true && activeOk === true;
  }) === true;
  await pNext.evaluate(() => applyFontScale(1));
  await pNext.close();

  // ==== W69–W72（v3.21.0 人体工学批次：会话隐底栏 / 触控目标 44px / 快刷免确认 / 个人页锚点）====
  const pErgo = await openProbe(browser, { errs: errors, tag: 'pErgo', viewport: { width: 420, height: 860 }, settleMs: 0 });
  await pErgo.waitForFunction(() => window.Store && Store.data && Store.VERSION);
  // W69：四类会话（答题/背卡/自评/填空）中底栏隐藏；牌组列表等非会话态与回首页后恢复显示
  checks.W69_tabbarHiddenInSessions = await pErgo.evaluate(() => {
    const hidden = () => getComputedStyle(document.getElementById('app-tabbar')).display === 'none';
    const shown = () => getComputedStyle(document.getElementById('app-tabbar')).display !== 'none';
    // 答题会话
    App.currentCourse = '15043';
    Store.data.wrongBook['15043'] = {}; Store.save();
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
    const quizHidden = hidden();
    const q = App.currentQuiz; const question = q.questions[0];
    q.selected = ['A','B','C','D'].find(l => l !== question.ans);
    document.querySelector(`.quiz-option[data-ans="${q.selected}"]`).click();
    document.querySelector('#quiz-submit').click();
    const feedbackHidden = hidden();   // 反馈态仍是会话（下一题已渲染在固定槽位）
    goHome();
    const homeShown = shown();
    // 背卡会话：牌组列表不隐藏，进练习隐藏
    App.currentView = 'cards'; App.cardSession = null; App.cardMode = 'flip'; renderMain();
    const deckShown = shown();
    document.querySelector('.deck-row').click();
    document.querySelector('#card-box').click();
    const cardsHidden = hidden();
    goHome();
    const homeShown2 = shown();
    // 自评会话
    const kp = Object.values(ESSAY_BANK).flat().find(e => e.stem && e.answer);
    App.currentEvalList = [kp]; App.currentEvalIdx = 0; App.currentEval = kp;
    renderEval();
    const evalHidden = hidden();
    goHome();
    // 填空会话（借可默写的主观题构造）
    const kpCz = Object.values(ESSAY_BANK).flat().find(e => buildCloze(e));
    if (!kpCz) return false;
    App.cloze = { essay: kpCz, cz: buildCloze(kpCz), from: 'eval' };
    renderMain();
    const clozeHidden = hidden();
    goHome();
    return quizHidden && feedbackHidden && homeShown && deckShown && cardsHidden && homeShown2 && evalHidden && clozeHidden;
  }) === true;
  await pErgo.evaluate(() => { Store.data.wrongBook['15043'] = {}; Store.save(); });
  // W70：触控目标 ≥44px（高频/危险操作：三科切换、树切换、主观题小按钮、✕ 逃生口、填空字块）+ 底栏未激活态对比度
  // v3.39.5 日期脆弱修复：.cz-chip 只在挖空态渲染（T-30 起 peek 默认真 → 先背后写分支无字块），
  // 注入 far 考期保持字块断言全年可测（W13/W20 同款模式）。
  checks.W70_touchTargets = await pErgo.evaluate(() => {
    const _ed70 = new Date(Date.now() + 40 * 86400000);
    const bakD = window.EXAM_DAY;   // v3.59.0：还原统一 bakD 模式
    window.EXAM_DAY = [_ed70.getFullYear(), _ed70.getMonth() + 1, _ed70.getDate()];
    try {
    const hitH = el => {
      if (!el) return 0;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el, '::before');
      if (cs && cs.position === 'absolute') {
        const t = parseFloat(cs.top) || 0, b = parseFloat(cs.bottom) || 0;
        return r.height + (t < 0 ? -t : 0) + (b < 0 ? -b : 0);
      }
      return r.height;
    };
    App.currentView = 'map'; renderMain();
    const okMap = document.querySelector('.course-tab').getBoundingClientRect().height >= 44
      && document.querySelector('.tree-tab').getBoundingClientRect().height >= 44
      && hitH(document.querySelector('.essay-btn')) >= 44
      && getComputedStyle(document.querySelector('.tab-item:not(.active)')).color === 'rgb(113, 113, 113)';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
    startQuiz();
    const okExit = hitH(document.getElementById('quiz-exit')) >= 44;
    goHome();
    const kpCz = Object.values(ESSAY_BANK).flat().find(e => buildCloze(e));
    App.cloze = { essay: kpCz, cz: buildCloze(kpCz), from: 'eval' };
    renderMain();
    const okChip = document.querySelector('.cz-chip').getBoundingClientRect().height >= 44;
    goHome();
    return okMap && okExit && okChip;
    } finally { if (bakD === undefined) delete window.EXAM_DAY; else window.EXAM_DAY = bakD; }
  }) === true;
  await pErgo.evaluate(() => { Store.data.wrongBook['15043'] = {}; Store.save(); });
  // W71：快刷芯片免确认直达（旧行为：先弹 confirm 再进；新行为：零弹窗直接开刷）
  checks.W71_drillNoConfirm = await pErgo.evaluate(() => {
    let dialogFired = false;
    const orig = window.confirm;
    window.confirm = () => { dialogFired = true; return false; };
    try {
      App.currentView = 'map'; renderMain();
      const chip = document.querySelector('.feature-chip[data-feat="drill"]');
      if (!chip) return false;
      chip.click();
      const started = !!App.currentQuiz && App.currentQuiz.mode === 'drill'
        && App.currentQuiz.questions.length === 10;
      return started && !dialogFired;
    } finally { window.confirm = orig; }
  }) === true;
  await pErgo.evaluate(() => { App.currentQuiz = null; goHome(); });
  // W72：个人页锚点导航——芯片与目标区块**一一对应**、跳转后区块顶不被 sticky 导航盖住
  // ⚠️ v4.1.0（E 档）：原断言只数「9 枚芯片」⇒ 加一枚「科目封面」芯片就判红。
  //   改为**显式映射校验**：每个芯片的 data-target 必须存在对应区块（比数个数更强，
  //   且能抓到「芯片指向不存在的区块」这类真缺陷）⇒ 今后增删区块必须同步这张表。
  const NAV_TARGETS = ['sec-covers', 'sec-risk', 'sec-heat', 'sec-flags', 'sec-report',
                       'sec-tasks', 'sec-achv', 'sec-appearance', 'sec-examday', 'sec-import'];
  checks.W72_profileNav = await pErgo.evaluate((expected) => {
    App.currentView = 'profile'; renderMain();
    const nav = document.querySelector('.profile-nav');
    if (!nav) return false;
    const chips = [...nav.querySelectorAll('.pn-chip')];
    if (chips.length !== expected.length) return false;
    // 芯片 → 目标区块一一对应：每个 data-target 都能找到，且不重号
    const targets = chips.map(c => c.dataset.target);
    if (targets.join('|') !== expected.join('|')) return false;
    if (new Set(targets).size !== targets.length) return false;
    for (const id of targets) {
      if (!document.getElementById(id)) return false;
    }
    const target = document.getElementById('sec-import');
    if (!target) return false;
    target.scrollIntoView({ block: 'start' });   // 默认 instant，断言最终几何
    const nr = nav.getBoundingClientRect();
    const tr = target.getBoundingClientRect();
    return tr.top >= nr.bottom - 1;
  }, NAV_TARGETS) === true;
  await pErgo.close();

  // ==== W88–W93（v3.29.0 多邻国式反馈条：反馈进驻底部槽位 / 字母常驻 / 语义色 / 内滚几何 / 数字键 / 挽留弹层）====
  // 全部用 evaluate 合成事件（W30 先例），不开真实指针——v3.28.0 教训只约束真实鼠标路径
  checks.W88_fbBar = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: Object.keys(BANK['15043'].knowledge)[0] };
      startQuiz();
      const q = App.currentQuiz;
      const question = q.questions[q.index];
      if (!question.ans) return 'no-ans';
      q.selected = ['A','B','C','D'].find(l => l !== question.ans);
      submitAnswer();
      const inFlow = document.querySelector('.quiz-view > .quiz-feedback');   // 旧流内反馈卡必须消失
      const bar = document.querySelector('.quiz-footer.answered.fb-wrong');
      if (inFlow || !bar) return inFlow ? 'inflow-left' : 'no-bar';
      const t = bar.textContent;
      if (t.indexOf('答错了') === -1 || t.indexOf('你选') === -1 || t.indexOf('正确答案') === -1) return 'copy';
      if (question.hint && t.indexOf(question.hint.slice(0, 15)) === -1) return 'no-hint';
      if (!document.querySelector('.quiz-footer .quiz-flag-btn')) return 'no-flag';
      const letters = [...document.querySelectorAll('.option-letter-text')];   // D3：字母徽标常驻可见
      if (letters.length < 4 || letters.some(el => !el.offsetParent)) return 'letters';
      return true;
    } finally {
      goHome();
      Store.clearResumeSession();
    }
  }) === true;

  checks.W90_fbColor = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: Object.keys(BANK['15043'].knowledge)[0] };
      startQuiz();
      const q = App.currentQuiz;
      const question = q.questions[q.index];
      q.selected = ['A','B','C','D'].find(l => l !== question.ans);
      submitAnswer();
      const bar = document.querySelector('.quiz-footer.answered.fb-wrong');
      if (!bar) return 'no-bar';
      const bg = getComputedStyle(bar).backgroundColor;
      if (bg !== 'rgb(255, 224, 224)') return 'bg:' + bg;   // --theme-error-strong #ffe0e0（v3.29.1 多邻国实测档位）
      // v3.107.0：判据从「写死 #ff4b4b」改为「**等于语义令牌** + **白字对比度 ≥4.5**」——
      //   ① 令牌化 ⇒ 以后调色值不必改判据（避免判据与实现同源 ⇒ 恒真）；
      //   ② 新增对比度断言 ⇒ 任何把 CTA 底色改浅的改动都会**当场判红**（这才是本条的意义）；
      //   ③ 仍断言「CTA 必须跟随答错语义色」⇒ 语义漂移照样被抓。
      const btnEl = document.querySelector('#quiz-next');
      const btnBg = getComputedStyle(btnEl).backgroundColor;
      const token = getComputedStyle(document.documentElement).getPropertyValue('--theme-error-cta').trim();
      const probe = document.createElement('span');
      probe.style.color = token;
      document.body.appendChild(probe);
      const tokenRgb = getComputedStyle(probe).color;
      probe.remove();
      if (btnBg !== tokenRgb) return 'btn:' + btnBg + ' (期望 ' + tokenRgb + ')';
      const lum = (rgb) => {
        const m = String(rgb).match(/\d+/g).map(Number);
        const c = m.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      };
      const L1 = lum(btnBg), L2 = lum(getComputedStyle(btnEl).color);
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
      if (ratio < 4.5) return 'contrast:' + ratio.toFixed(2);
      return true;
    } finally {
      goHome();
      Store.clearResumeSession();
    }
  }) === true;

  checks.W91_fbGeom = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: Object.keys(BANK['15043'].knowledge)[0] };
      startQuiz();
      const q = App.currentQuiz;
      const question = q.questions[q.index];
      q.selected = ['A','B','C','D'].find(l => l !== question.ans);
      submitAnswer();
      const bar = document.querySelector('.quiz-footer.answered');
      const main = document.querySelector('#app-main');
      if (!bar || !main) return 'no-bar';
      const seam = Math.abs(bar.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom);
      if (seam > 1) return 'seam:' + seam;   // v3.20.2 族 8px 漏缝回归守卫
      const btn = document.querySelector('#quiz-next');
      if (!btn) return 'no-btn';
      const br = btn.getBoundingClientRect();
      if (br.bottom > innerHeight + 0.5 || br.top < 0) return 'btn-clipped';   // 零滚动完整可见
      const hint = document.querySelector('.fb-hint');
      if (hint && hint.scrollHeight > hint.clientHeight) {   // 长解析内滚可达
        hint.scrollTop = hint.scrollHeight;
        if (hint.scrollTop + hint.clientHeight < hint.scrollHeight - 2) return 'hint-scroll';
      }
      return true;
    } finally {
      goHome();
      Store.clearResumeSession();
    }
  }) === true;

  checks.W92_numKeys = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: Object.keys(BANK['15043'].knowledge)[0] };
      startQuiz();
      const q = App.currentQuiz;
      const press = (key) => document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      press("2");   // 数字键选 B（v3.29.0 D4 与字母键双轨）
      const sel = document.querySelector('.quiz-option[data-ans="B"]').classList.contains("selected");
      const idxBefore = q.index;
      press("Enter");
      const graded = !!document.querySelector('.quiz-footer.answered');
      press("Enter");
      return sel && graded && q.index === idxBefore + 1;
    } finally {
      goHome();
      Store.clearResumeSession();
    }
  }) === true;

  checks.W93_quitGuard = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: Object.keys(BANK['15043'].knowledge)[0] };
      startQuiz();
      document.querySelector('#quiz-exit').click();
      const guard = document.querySelector('#quit-guard');
      if (!guard) return 'no-guard';
      document.querySelector('#quit-stay').click();
      if (document.querySelector('#quit-guard') || !App.currentQuiz) return 'stay-failed';
      document.querySelector('#quiz-exit').click();
      document.querySelector('#quit-leave').click();
      return App.currentQuiz === null && App.currentView === 'map' && !document.querySelector('#quit-guard');
    } finally {
      const g = document.getElementById('quit-guard');
      if (g) g.remove();
      Store.clearResumeSession();
    }
  }) === true;

  // ==== W94. 桌面(≥900)通栏反馈条两行式位置契约:条全宽、图标贴内容列左缘、
  // 按钮贴内容列右缘且 150×50、解析通栏行宽>60% 视口(多邻国桌面口径的两行式版;防回归堆叠/漂移) ====
  checks.W94_desktopBandPos = await page.evaluate(async () => {
    try {
      if (innerWidth < 900) { console.log('W94 skipped: 视口 <900（桌面专属几何，预期跳过而非通过）'); return true; }
      App.currentCourse = '15044';
      App.currentNode = { course: '15044', type: 'knowledge', id: Object.keys(BANK['15044'].knowledge)[0] };
      startQuiz();
      await new Promise(r => setTimeout(r, 400));
      const cq = App.currentQuiz;
      const q = cq.questions[cq.index];
      const core = t => t.replace(/^[A-D][.、．]\s*/, '');
      const ansText = core(q.opts['ABCD'.indexOf(q.ans)]);
      const btn = [...document.querySelectorAll('#app-main button')].find(b2 => b2.textContent.includes(ansText));
      if (!btn) return 'no-answer-btn';
      btn.click();
      await new Promise(r => setTimeout(r, 300));
      const submit = document.querySelector('#quiz-submit');
      if (!submit || submit.disabled) return 'submit-disabled';
      submit.click();
      await new Promise(r => setTimeout(r, 400));
      const f = document.querySelector('.quiz-footer.answered');
      if (!f) return 'no-answered-footer';
      const icon = document.querySelector('.fb-icon');
      const next = document.querySelector('#quiz-next');
      const hint = document.querySelector('.fb-hint');
      if (!icon || !next || !hint) return 'missing-parts';
      const fr = f.getBoundingClientRect();
      const ir = icon.getBoundingClientRect();
      const nr = next.getBoundingClientRect();
      const containerLeft = (innerWidth - 920) / 2;
      return Math.abs(fr.x) < 2
        && Math.abs(fr.width - innerWidth) < 2
        && Math.abs(ir.x - containerLeft) < 30                // 图标左缘=920 容器左缘(多邻国同位)
        && Math.abs((nr.x + nr.width) - (containerLeft + 920)) < 30   // 按钮右缘=容器右缘
        && Math.abs(nr.width - 150) < 12
        && Math.abs(nr.height - 50) < 12
        && getComputedStyle(next).borderRadius === '16px';
    } catch (e) { return 'err:' + e.message; }
  }) === true;

  // ==== W99. 模板视图缺数据兜底（v3.39.4）：templates-book.js 未加载时 renderTplBook
  // 必须给兜底出口而非裸抛 entry.title（白屏）——与 bank-ext 缺失有种子兜底同一姿态；
  // 数据恢复后同视图原地复活，无需刷新。先 goHome() 清前序断言残留的答题会话
  // （W94 收尾不清理，currentQuiz 残留会让 renderMain 提前 return 干扰本检查）====
  const w99raw = await page.evaluate(() => {
    const saved = window.TEMPLATE_BOOK;
    try {
      goHome();
      delete window.TEMPLATE_BOOK;
      App.currentView = 'tplbook';
      renderMain();
      const txt = document.querySelector('#app-main').textContent || '';
      if (!txt.includes('模板文件没一起拷过来')) return 'no-fallback-text';   // v3.66.0 I13 文案去黑话，契约随改
      window.TEMPLATE_BOOK = saved;
      renderTplBook();
      return document.querySelector('.tpl-tab') ? true : 'no-tabs-after-restore';
    } catch (e) {
      return 'threw: ' + (e && e.message);
    } finally {
      window.TEMPLATE_BOOK = saved;
      goHome();
    }
  });
  if (w99raw !== true) console.log('W99 raw:', w99raw);
  checks.W99_tplbookGuard = w99raw === true;

  // ==== W100. 桌面考期横幅居中守卫（v3.39.5）：.stats-due 自带 margin:0 16px（声明序在
  // v3.30.2 桌面居中规则之后，同特异性覆盖 auto），地图页横幅（app-main 直接子元素）
  // 曾贴窗口左缘——2026-09-24 距考 30 天横幅首次出现即被用户报障。独立 newPage 1280 视口
  // （全新 context 零共享）+ EXAM_DAY 注入 now+10（near 档横幅全年必现），断言横幅与
  // 同列卡片边缘对齐（648=680-2×16 居中） ====
  const w100raw = await (async () => {
    const pW100 = await openProbe(browser, { errs: [], viewport: { width: 1280, height: 900 }, settleMs: 400, autoDialog: false });
    try {
      return await pW100.evaluate(() => {
        const d = new Date(Date.now() + 10 * 86400000);
        window.EXAM_DAY = [d.getFullYear(), d.getMonth() + 1, d.getDate()];
        renderMain();
        const due = document.querySelector('#app-main > .stats-due');
        if (!due) return 'no-banner';
        const b = due.getBoundingClientRect();
        const cw = document.getElementById('app-main').clientWidth;
        const expX = (cw - Math.min(648, cw)) / 2;
        return (Math.abs(b.x - expX) <= 2 && Math.abs(b.width - Math.min(648, cw)) <= 2)
          ? true : 'x=' + Math.round(b.x) + ' w=' + Math.round(b.width) + ' expX=' + Math.round(expX);
      });
    } finally {
      await pW100.close();
    }
  })();
  if (w100raw !== true) console.log('W100 raw:', w100raw);
  checks.W100_desktopDueCentered = w100raw === true;

  // ==== W101–W104（v3.41.0 交互审查批次：导入路径硬化 + 半会话自愈）====
  // 背景：《资料/项目文档/分析报告/交互流程审查报告.md》P0①：畸形备份导入 → 点「错题本」→ 渲染抛错 →
  // App.currentQuiz 已赋值而视图未渲染 → 会话守卫把一次渲染异常放大成全局砖化
  // （底栏隐藏、含「我的」在内的所有导航失效，刷新后再次砖化且不可自愈）。
  // 四条断言分别钉住四层修复：净化兜底 / 覆盖确认 / 答案解析同行 / 半会话自愈。
  // 全部用独立 newPage（真实交互 + 各自 context 零共享），错误制造/观测都在新页，防污染主页 errors。

  // W101：畸形备份导入后点「错题本」——不砖化
  const b1errs = [];
  const pB1 = await openProbe(browser, { errs: b1errs, settleMs: 600 });   // ★ 弹窗必须接受：取消则文件根本没导入，场景不成立
  const badBackup = {
    user: { xp: 100, streak: 1, level: 1, hearts: 3, theme: 'default', fontScale: 1, lastBackupAt: 0, examDay: null, maxHearts: 3, dailyTasks: {}, lastDaily: '' },
    progress: {},
    wrongBook: { 15043: { badfp: { stem: undefined, opts: undefined, ans: undefined, hint: '', wrongTimes: 1, box: 0, due: 0, createdAt: Date.now() } } },
    dailyLog: {}, cardSRS: {}, examLog: [], nodeStats: {}, achievements: [], planLog: {},
    dailyTasks: {}, reviewSched: {}, qflags: {}, qStats: {}, savedSession: null, importBank: {},
    stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 },
  };
  await pB1.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pB1.waitForTimeout(300);
  await pB1.setInputFiles('#progress-file', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(badBackup), 'utf8') });
  await pB1.waitForTimeout(900);
  const w101a = await pB1.evaluate(() => Object.keys((Store.data.wrongBook || {})['15043'] || {}).length === 0);
  await pB1.evaluate(() => { App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain(); });
  await pB1.waitForTimeout(300);
  await pB1.click('[data-feat="wrong"]');
  await pB1.waitForTimeout(600);
  const w101b = await pB1.evaluate(() => {
    const bar = document.getElementById('app-tabbar');
    return getComputedStyle(bar).display !== 'none' && !App.currentQuiz;
  });
  // 砖化的致命点：进不去「我的」⇒ 导不出备份、重置不了数据
  const myBtn = await pB1.$('.tab-item[data-view="profile"]');
  if (myBtn) await myBtn.click().catch(() => {});
  await pB1.waitForTimeout(400);
  const w101c = await pB1.evaluate(() => !!document.querySelector('.profile-header') && !!document.getElementById('export-progress-btn'));
  console.log('W101 raw:', JSON.stringify({ a: w101a, b: w101b, c: w101c, errs: b1errs }));
  checks.W101_noBrickOnMalformedImport = w101a === true && w101b === true && w101c === true && b1errs.length === 0;
  await pB1.close();

  // W102：同名真题文件二次导入必须弹覆盖确认；取消覆盖则原内容逐字不变
  const b2msgs = [];
  const pB2 = await openProbe(browser, { errs: errors, tag: 'pB2', settleMs: 600,
    dialog: d => { b2msgs.push(d.message()); d.dismiss(); } });   // 取消覆盖
  await pB2.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pB2.waitForTimeout(300);
  const impA = '1. 探针甲题目\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n【答案】1.A\n';
  await pB2.setInputFiles('#import-file', { name: 'same.txt', mimeType: 'text/plain', buffer: Buffer.from(impA, 'utf8') });
  await pB2.waitForTimeout(700);
  const before2 = await pB2.evaluate(() => (Store.data.importBank['f:same.txt'] || []).map(q => q.stem));
  const impB = '1. 探针乙题目\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n【答案】1.C\n';
  await pB2.setInputFiles('#import-file', { name: 'same.txt', mimeType: 'text/plain', buffer: Buffer.from(impB, 'utf8') });
  await pB2.waitForTimeout(700);
  const after2 = await pB2.evaluate(() => (Store.data.importBank['f:same.txt'] || []).map(q => q.stem));
  const askedCover = b2msgs.some(m => m.includes('覆盖'));
  const w102 = askedCover && before2.length === 1 && after2.length === 1 && after2[0] === before2[0];
  console.log('W102 raw:', JSON.stringify({ askedCover, before2, after2, msgs: b2msgs }));
  checks.W102_importCoverConfirm = w102 === true;
  await pB2.close();

  // W103：答案标记与答案序列同行的写法必须解析出答案（修复前一条都读不到 ⇒ 导入真题全程不判分）
  const pB3 = await openProbe(browser, { errs: errors, tag: 'pB3', settleMs: 600 });
  await pB3.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await pB3.waitForTimeout(300);
  const sameLine = ['1. 同行答案题一', 'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
                    '2. 同行答案题二', 'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁',
                    '【答案】1.A 2.B'].join('\n');
  await pB3.setInputFiles('#import-file', { name: 'same-line.txt', mimeType: 'text/plain', buffer: Buffer.from(sameLine, 'utf8') });
  await pB3.waitForTimeout(700);
  const w103 = await pB3.evaluate(() => {
    const list = Store.data.importBank['f:same-line.txt'] || [];
    return list.length === 2 && list.every(q => /^[A-D]$/.test(String(q.ans || '')));
  });
  // 缺答案时副标题必须如实说明（不再写死"导入文件自动判分"）
  const noAnsFile = ['1. 无答案题一', 'A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'].join('\n');
  await pB3.setInputFiles('#import-file', { name: 'no-ans.txt', mimeType: 'text/plain', buffer: Buffer.from(noAnsFile, 'utf8') });
  await pB3.waitForTimeout(700);
  const w103b = await pB3.evaluate(() => {
    App.currentView = 'map'; App.currentTree = 'year'; renderMain();
    const meta = document.querySelector('.tree-node[data-node="__import__"] .node-meta');
    return meta ? meta.textContent.includes('缺答案') : false;
  });
  console.log('W103 raw:', JSON.stringify({ ans: w103, noAnsMeta: w103b }));
  checks.W103_importAnswerParse = w103 === true && w103b === true;
  await pB3.close();

  // W104：半会话自愈——currentQuiz 已赋值但答题视图不在 DOM 时，renderMain 必须清状态并正常渲染
  const pB4 = await openProbe(browser, { errs: errors, tag: 'pB4', settleMs: 600 });
  await pB4.evaluate(() => {
    // 模拟"渲染抛错后的残状态"：会话状态在、视图不在 DOM
    App.currentQuiz = { questions: [], index: 0, correct: 0, combo: 0, answered: false, selected: null, mode: 'normal' };
    renderMain();
  });
  await pB4.waitForTimeout(300);
  const w104 = await pB4.evaluate(() => {
    const bar = document.getElementById('app-tabbar');
    return !App.currentQuiz
      && getComputedStyle(bar).display !== 'none'
      && !!document.querySelector('.tree-container');
  });
  console.log('W104 raw:', w104);
  checks.W104_halfSessionSelfHeal = w104 === true;
  await pB4.close();

  // ==== W105–W107（v3.42.0 交互审查批次二：学习闭环被吞）====
  // 背景：《资料/项目文档/分析报告/交互流程审查报告.md》P0④/P0⑤/P1⑦——
  // ④ 自评页「🧩 填空默写此题」是死按钮：renderMain 分派顺序 eval 在 cloze 前 ⇒ 点了不跳、
  //   还会清空已写作答；而 App.cloze 已置位 ⇒ 提交自评后填空页迟到弹出劫持用户；
  // ⑤ 双击「提交答案」吞掉刚答那题的解析（「提交答案」与答后「下一题」占**同一矩形**）；
  // ⑦ 自评「换一题」静默清空已写答案（textarea 内容只活在 DOM 里，重渲染即清零）。
  // 三条都用独立 newPage：真实交互 + 各自 context 零共享。

  // W105：填空入口立即跳转 + 草稿往返不丢
  const c1errs = [];
  const pC1 = await openProbe(browser, { errs: c1errs, settleMs: 600 });
  await pC1.evaluate(() => {
    const essays = ESSAY_BANK['15043'] || [];
    App.currentCourse = '15043';
    App.currentEval = essays[0];
    App.currentEvalList = essays.slice(0, 3);
    App.currentEvalIdx = 0;
    renderEval();
  });
  await pC1.waitForTimeout(500);
  await pC1.fill('#eval-input', 'W105 探针作答内容');
  await pC1.waitForTimeout(200);
  await pC1.click('#eval-cloze');
  await pC1.waitForTimeout(500);
  const w105a = await pC1.evaluate(() => !!document.getElementById('cz-exit'));   // 已进填空页（不再是死按钮）
  const w105b = await pC1.evaluate(() => {
    const st = App.currentEval && App.currentEval.stem;
    const d = (App.currentEvalDraft && st) ? App.currentEvalDraft[st] : null;
    return !!(d && (d.text || '').indexOf('W105 探针作答内容') >= 0);
  });
  await pC1.click('#cz-exit');
  await pC1.waitForTimeout(500);
  const w105c = await pC1.evaluate(() => {
    const inp = document.getElementById('eval-input');
    return !!inp && inp.value.indexOf('W105 探针作答内容') >= 0;   // 回到自评且答案还在
  });
  console.log('W105 raw:', JSON.stringify({ a: w105a, b: w105b, c: w105c, errs: c1errs }));
  checks.W105_evalClozeEntry = w105a === true && w105b === true && w105c === true && c1errs.length === 0;
  await pC1.close();

  // W106：自评「换一题」草稿不丢（切走再切回，旧稿逐字恢复）
  const c2errs = [];
  const pC2 = await openProbe(browser, { errs: c2errs, settleMs: 600 });
  await pC2.evaluate(() => {
    const essays = ESSAY_BANK['15043'] || [];
    App.currentCourse = '15043';
    App.currentEval = essays[0];
    App.currentEvalList = essays.slice(0, 3);
    App.currentEvalIdx = 0;
    renderEval();
  });
  await pC2.waitForTimeout(500);
  await pC2.fill('#eval-input', 'W106 换题前作答');
  await pC2.waitForTimeout(200);
  await pC2.click('#eval-next-q');
  await pC2.waitForTimeout(400);
  const w106a = await pC2.evaluate(() => App.currentEvalIdx);                               // 已换到第 2 题
  const w106b = await pC2.evaluate(() => (document.getElementById('eval-input') || {}).value || '');  // 新题应为空
  await pC2.evaluate(() => { App.currentEvalIdx = 0; App.currentEval = App.currentEvalList[0]; renderEval(); });
  await pC2.waitForTimeout(400);
  const w106c = await pC2.evaluate(() => (document.getElementById('eval-input') || {}).value || '');  // 切回应恢复旧稿
  console.log('W106 raw:', JSON.stringify({ a: w106a, b: w106b, c: w106c, errs: c2errs }));
  checks.W106_evalDraftKept = w106a === 1 && w106b === '' && w106c.indexOf('W106 换题前作答') >= 0 && c2errs.length === 0;
  await pC2.close();

  // W107：真实鼠标双击不吞解析（护盾只挡真实指针），且护盾窗外正常单击「下一题」能前进
  const c3errs = [];
  const pC3 = await openProbe(browser, { errs: c3errs, settleMs: 600 });
  await pC3.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
    startQuiz();
  });
  await pC3.waitForTimeout(700);
  const c3opt = await pC3.$('.quiz-option');
  if (c3opt) {
    await c3opt.click();
    await pC3.waitForTimeout(200);
    const box = await pC3.evaluate(() => {
      const r = document.getElementById('quiz-submit').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await pC3.mouse.click(box.x, box.y);
    await pC3.waitForTimeout(60);
    await pC3.mouse.click(box.x, box.y);   // 真实双击的第二下：必须被护盾挡下
    await pC3.waitForTimeout(600);
    const w107a = await pC3.evaluate(() => ({
      idx: App.currentQuiz ? App.currentQuiz.index : -1,
      answered: App.currentQuiz ? App.currentQuiz.answered : null,
      feedback: !!document.querySelector('.fb-title'),
    }));
    // 护盾窗外正常单击「下一题」应能前进（防"护盾把正常操作也吞了"）
    await pC3.waitForTimeout(400);
    await pC3.click('#quiz-next');
    await pC3.waitForTimeout(400);
    const w107b = await pC3.evaluate(() => App.currentQuiz ? App.currentQuiz.index : -1);
    console.log('W107 raw:', JSON.stringify({ a: w107a, b: w107b, errs: c3errs }));
    checks.W107_doubleClickKeepsFeedback = w107a.idx === 0 && w107a.answered === true && w107a.feedback === true && w107b === 1 && c3errs.length === 0;
  } else {
    console.log('W107 raw: 无选项可点');
    checks.W107_doubleClickKeepsFeedback = false;
  }
  await pC3.close();

  // ==== W108–W113（v3.43.0 交互审查批次三：静默丢失与谎报）====
  // 背景：《资料/项目文档/分析报告/交互流程审查报告.md》P1⑥⑧⑨⑩⑪⑫——
  // ⑥ 背卡「再来一轮」是死按钮（只 renderCards()，而队列已空 ⇒ 界面原样重现）；
  // ⑧ 今日计划「⏱️ 去冲刺」无确认（同一业务动作两个入口两个口径）；
  // ⑨ 结束任意一场练习静默清掉**另一节点**的断点续答存档（存档是全局单条）；
  // ⑩ 断点续答指纹失配静默从头再来（"续答"无声退化为"重做"）；
  // ⑪ 复制失败谎报「已复制 ✅」（execCommand 失败是**返回 false 而不抛异常**，catch 抓不到）；
  // ⑫ 导入备份后主题/字号不生效，但个人页显示为"已切换"（控件说谎）。
  // 全部用独立 newPage：真实交互 + 各自 context 零共享。

  // W108：背卡「再来一轮」真的重建队列（不再是死按钮）
};
