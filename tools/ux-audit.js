/**
 * tools/ux-audit.js —— 交互流程审查探针（诊断工具，不产出断言、不属于四套回归测试）
 *
 * 用途：把《交互流程审查报告.md》里列出的交互缺口固化成可复跑的剧本。
 * 场景：
 *   S1 背卡死按钮 / 拼字「跳过」语义 / 自评草稿丢失 / 子视图退出落点 / 底栏高亮
 *   S2 导入端到端可达性 / 同名覆盖 / 考期异常值 / 错题空态 / 存储写失败
 *   S3 存储故障可见性 / toast 寿命与堆叠 / 同名不同路径覆盖 / 答案解析 / 同文件重导入
 *   S4 锁定节点点击 / 背卡牌组 / 今日计划步骤 / 背卡与填空退出挽留
 *
 * 用法：node tools/ux-audit.js [S1|S2|S3|S4|all]
 * 产物：tmpe/ux-audit-report.txt（已被 gitignore）
 *
 * 2026-10-25 首版：由《交互流程审查报告.md》配套产出。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const APP_URL = 'file:///' + path.join(__dirname, '..', 'index.html').replace(/\\/g, '/');
const OUT_DIR = path.join(__dirname, '..', 'tmpe');
const out = [];
const log = (...a) => { const s = a.join(' '); out.push(s); console.log(s); };

const wait = ms => new Promise(r => setTimeout(r, ms));

async function newApp(browser, { autoDialog = 'dismiss' } = {}) {
  const page = await browser.newPage();
  const errors = [];
  const dialogs = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('dialog', d => {
    dialogs.push(d.type() + ': ' + d.message().slice(0, 80).replace(/\n/g, ' | '));
    if (autoDialog === 'accept') d.accept(); else d.dismiss();
  });
  await page.goto(APP_URL);
  await page.waitForTimeout(900);
  return { page, errors, dialogs };
}

// ── S1 ────────────────────────────────────────────────────────────
async function S1(browser) {
  const { page, errors, dialogs } = await newApp(browser);

  // 1. 考点速记：返回按钮 / 底栏高亮
  await page.click('[data-feat="points"]');
  await page.waitForTimeout(250);
  const kp = await page.evaluate(() => ({
    view: App.currentView,
    backTexts: Array.from(document.querySelectorAll('#app-main button')).map(b => b.textContent.trim()).filter(t => /返回|地图|首页/.test(t)),
    tabActive: Array.from(document.querySelectorAll('#app-tabbar .tab-item')).map(b => b.textContent.replace(/\s+/g, '') + (b.classList.contains('active') ? '[active]' : '[inactive]')),
  }));
  log('[S1.1] 考点速记: view=' + kp.view + ' | 底栏=' + JSON.stringify(kp.tabActive) + ' | 返回类按钮=' + JSON.stringify(kp.backTexts));

  // 2. 从子视图进答题 → 退出落点
  await page.click('.tab-item[data-view="map"]');
  await page.waitForTimeout(200);
  await page.click('[data-feat="stats"]');
  await page.waitForTimeout(250);
  const rows = await page.$$('#app-main .stats-row');
  if (rows.length) {
    await rows[0].click();
    await page.waitForTimeout(400);
    await page.click('#quiz-exit');
    await page.waitForTimeout(250);
    const guard = await page.evaluate(() => !!document.getElementById('quit-guard'));
    const leave = await page.$('#quit-leave');
    if (leave) await leave.click();
    await page.waitForTimeout(350);
    log('[S1.2] 学情→答题→退出: 挽留弹层=' + guard + ' | 退出后 view=' + await page.evaluate(() => App.currentView) + '（期望 stats）');
  }

  // 3. 今日计划「去冲刺」 vs 首页「冲刺」
  await page.click('.tab-item[data-view="map"]');
  await page.waitForTimeout(200);
  dialogs.length = 0;
  await page.click('[data-feat="plan"]');
  await page.waitForTimeout(300);
  const examGo = await page.$('.tp-go[data-act="exam"]');
  if (examGo) {
    await examGo.click();
    await page.waitForTimeout(500);
    log('[S1.3] 今日计划「去冲刺」: dialogs=' + JSON.stringify(dialogs) + ' | mode=' + await page.evaluate(() => App.currentQuiz ? App.currentQuiz.mode : 'none'));
    await page.evaluate(() => { if (App.currentQuiz) goHome(); });
    await page.waitForTimeout(300);
  }
  dialogs.length = 0;
  await page.click('[data-feat="exam"]');
  await page.waitForTimeout(400);
  log('[S1.3·对照] 首页「冲刺」: dialogs=' + JSON.stringify(dialogs));
  await page.evaluate(() => { if (App.currentQuiz) goHome(); });
  await page.waitForTimeout(300);

  // 4. 背卡「再来一轮」
  await page.evaluate(() => {
    App.currentCourse = '15043';
    // deckId 必须带上：v3.43.0 起「再来一轮」据此重建队列（此前无 deckId ⇒ 降级回牌组列表）
    App.cardSession = { queue: [{ f: '探针卡面', b: '探针答案' }], total: 1, flipped: false, ok: 0, forgot: 0, mode: 'flip', spell: null, ns: '15043', deckId: 'auto' };
    renderCards();
  });
  await page.waitForTimeout(300);
  await page.click('#card-box');
  await page.waitForTimeout(200);
  await page.click('#card-ok');
  await page.waitForTimeout(300);
  const lenBefore = await page.evaluate(() => document.getElementById('app-main').innerHTML.length);
  await page.click('#cards-again');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    len: document.getElementById('app-main').innerHTML.length,
    title: (document.querySelector('#app-main h1') || {}).textContent || '',
    queueLen: App.cardSession ? App.cardSession.queue.length : -1,
  }));
  log('[S1.4] 背卡「再来一轮」: main长度 ' + lenBefore + '→' + after.len + ' | title=' + JSON.stringify(after.title.trim()) + ' | queue=' + after.queueLen);

  // 5. 拼字模式「跳过」语义
  await page.evaluate(() => {
    App.cardSession = { queue: [{ f: '探针卡面', b: '探针答案' }], total: 1, flipped: false, ok: 0, forgot: 0, mode: 'spell', spell: null, ns: '15043' };
    renderCards();
  });
  await page.waitForTimeout(400);
  const btns = await page.evaluate(() => Array.from(document.querySelectorAll('#app-main button')).map(b => b.textContent.trim()).filter(t => ['⌫ 撤销', '清空', '跳过'].includes(t)));
  const b4 = await page.evaluate(() => ({ ok: App.cardSession.ok, forgot: App.cardSession.forgot }));
  const skip = await page.$('#card-forgot');
  if (skip) {
    await skip.click();
    await page.waitForTimeout(300);
    const af = await page.evaluate(() => ({ ok: App.cardSession.ok, forgot: App.cardSession.forgot }));
    log('[S1.5] 拼字模式按钮=' + JSON.stringify(btns) + ' | 点「跳过」: forgot ' + b4.forgot + '→' + af.forgot + '（+1=实为「忘了」）');
  }
  await page.evaluate(() => { App.cardSession = null; renderCards(); });

  // 6. 自评「换一题」丢答案
  await page.evaluate(() => {
    const essays = ESSAY_BANK['15043'] || [];
    App.currentCourse = '15043';
    App.currentEval = essays[0];
    App.currentEvalList = essays.slice(0, 3);
    App.currentEvalIdx = 0;
    renderEval();
  });
  await page.waitForTimeout(500);
  if (await page.evaluate(() => !!document.getElementById('eval-next-q'))) {
    await page.fill('#eval-input', '这是用户已经写好的答案内容ABC');
    await page.waitForTimeout(200);
    const before = await page.evaluate(() => document.getElementById('eval-input') ? document.getElementById('eval-input').value.length : -1);
    await page.click('#eval-next-q');
    await page.waitForTimeout(400);
    const after2 = await page.evaluate(() => document.getElementById('eval-input') ? document.getElementById('eval-input').value.length : -1);
    log('[S1.6] 自评「换一题」: 答案长度 ' + before + '→' + after2 + '（-1/0=已丢）| idx=' + await page.evaluate(() => App.currentEvalIdx));
  }
  await page.evaluate(() => { App.currentEval = null; App.currentEvalList = null; goHome(); });

  log('[S1] 运行时错误: ' + (errors.length ? errors.join(' ;; ') : '无'));
}

// ── S2 ────────────────────────────────────────────────────────────
async function S2(browser) {
  const { page, errors } = await newApp(browser);
  const tmpFile = path.join(OUT_DIR, 'ux-audit-import.txt');
  fs.writeFileSync(tmpFile, [
    '1. 探针测试题目第一题内容', 'A. 选项甲', 'B. 选项乙', 'C. 选项丙', 'D. 选项丁',
    '2. 探针测试题目第二题内容', 'A. 选项甲', 'B. 选项乙', 'C. 选项丙', 'D. 选项丁',
    '【答案】1.A 2.B',
  ].join('\n'), 'utf8');

  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(300);
  await page.setInputFiles('#import-file', tmpFile);
  await page.waitForTimeout(800);
  const afterImport = await page.evaluate(() => ({
    view: App.currentView, tree: App.currentTree,
    keys: Object.keys(Store.data.importBank || {}),
    toast: (document.querySelector('.toast') || {}).textContent || '(无)',
    mainHasImportNode: document.getElementById('app-main').innerHTML.indexOf('已导入真题') >= 0,
  }));
  log('[S2.1] 导入后: ' + JSON.stringify(afterImport));

  await page.evaluate(() => { App.currentView = 'map'; App.currentTree = 'year'; renderMain(); });
  await page.waitForTimeout(400);
  const y = await page.evaluate(() => ({
    hasNode: document.getElementById('app-main').innerHTML.indexOf('已导入真题') >= 0,
    meta: (document.querySelector('.tree-node[data-node="__import__"] .node-meta') || {}).textContent || '',
  }));
  log('[S2.2] 手动切「历年真题」: ' + JSON.stringify(y));

  // 考期异常值
  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(300);
  await page.fill('#exam-day-input', '2026-01-05');
  await page.click('#exam-day-save');
  await page.waitForTimeout(400);
  log('[S2.3] 考期设为过去日期: ' + JSON.stringify(await page.evaluate(() => ({
    examDay: Store.data.user.examDay,
    header: ((document.querySelector('.stats-bar') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
  }))));

  // 错题本空态
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
  });
  await page.waitForTimeout(500);
  if (await page.evaluate(() => !!document.querySelector('.empty-state'))) {
    await page.click('#empty-go');
    await page.waitForTimeout(400);
    log('[S2.4] 错题本空态「去刷题」→ view=' + await page.evaluate(() => App.currentView) + '（期望进入练习）');
  } else {
    log('[S2.4] 错题本非空，跳过');
  }

  // 进度导入确认文案
  const diff = await page.evaluate(() => {
    try { return importDiffText({ user: { xp: 9999 }, progress: {}, wrongBook: {}, dailyLog: {}, cardSRS: {}, examLog: [] }, null); }
    catch (e) { return 'ERR:' + e.message; }
  });
  log('[S2.5] 进度导入确认文案: ' + JSON.stringify(diff));

  log('[S2] 运行时错误: ' + (errors.length ? errors.join(' ;; ') : '无'));
}

// ── S3 ────────────────────────────────────────────────────────────
async function S3(browser) {
  const { page, errors, dialogs } = await newApp(browser);

  // 存储写失败可见性
  const storeFail = await page.evaluate(async () => {
    const orig = localStorage.setItem.bind(localStorage);
    localStorage.setItem = () => { throw new DOMException('QuotaExceededError'); };
    Store.data.user.xp = 7777;
    Store.save(); Store.flush();
    await new Promise(r => setTimeout(r, 60));
    const t1 = (document.querySelector('.toast') || {}).textContent || '(无)';
    Store.data.user.xp = 8888;
    Store.save(); Store.flush();
    await new Promise(r => setTimeout(r, 60));
    localStorage.setItem = orig;
    return {
      toast: t1,
      toastCount: document.querySelectorAll('.toast').length,
      persistent: !!document.querySelector('.corrupt-banner, .storage-warn'),   // v3.58.0：剔除 .err-banner——index.html 无此元素（审计 D8）
    };
  });
  log('[S3.1] 存储写失败: ' + JSON.stringify(storeFail));

  const life = await page.evaluate(async () => {
    showToast('探针提示文案');
    const t0 = Date.now();
    while (Date.now() - t0 < 3000) {
      await new Promise(r => setTimeout(r, 100));
      if (!document.querySelector('.toast')) break;
    }
    return Date.now() - t0;
  });
  log('[S3.2] toast 存活时长: ' + life + 'ms');

  // 同名不同路径覆盖
  const dirA = path.join(OUT_DIR, 'uxA'), dirB = path.join(OUT_DIR, 'uxB');
  fs.mkdirSync(dirA, { recursive: true }); fs.mkdirSync(dirB, { recursive: true });
  const fileA = path.join(dirA, 'same.txt'), fileB = path.join(dirB, 'same.txt');
  fs.writeFileSync(fileA, '1. A目录的题目\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n【单选题答案】1.A\n', 'utf8');
  fs.writeFileSync(fileB, '1. B目录的题目\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n【单选题答案】1.C\n', 'utf8');
  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(300);
  dialogs.length = 0;
  await page.setInputFiles('#import-file', fileA);
  await page.waitForTimeout(700);
  const a = await page.evaluate(() => (Store.data.importBank['f:same.txt'] || []).map(x => x.stem.slice(0, 10)));
  await page.setInputFiles('#import-file', fileB);
  await page.waitForTimeout(700);
  const b = await page.evaluate(() => (Store.data.importBank['f:same.txt'] || []).map(x => x.stem.slice(0, 10)));
  log('[S3.3] 同名不同路径导入: A后=' + JSON.stringify(a) + ' → B后=' + JSON.stringify(b) + ' | dialogs=' + JSON.stringify(dialogs));
  log('[S3.3] → ' + (JSON.stringify(b) === JSON.stringify(['B目录的题目']) ? '已静默覆盖 A（无确认）' : '未覆盖'));

  // 答案解析（标记与答案同行）
  const ans = await page.evaluate(() => (Store.data.importBank['f:same.txt'] || []).map(q => ({ stem: q.stem.slice(0, 10), ans: q.ans || null })));
  log('[S3.4] 导入题答案解析: ' + JSON.stringify(ans) + '（ans=null=未解析到）');

  // 端到端答题反馈
  await page.evaluate(() => { App.currentView = 'map'; App.currentTree = 'year'; renderMain(); });
  await page.waitForTimeout(400);
  const imp = await page.$('.tree-node[data-node="__import__"]');
  if (imp) {
    await imp.click();
    await page.waitForTimeout(600);
    const opts = await page.$$('.quiz-option');
    if (opts.length) {
      await opts[0].click();
      await page.waitForTimeout(150);
      await page.click('#quiz-submit');
      await page.waitForTimeout(500);
      const fb = await page.evaluate(() => ({
        title: ((document.querySelector('.fb-title') || {}).textContent || '(无)').trim(),
        sub: ((document.querySelector('.fb-sub') || {}).textContent || '').trim(),
      }));
      log('[S3.5] 导入题答题反馈: ' + JSON.stringify(fb));
    }
    await page.evaluate(() => { if (App.currentQuiz) goHome(); });
  }

  log('[S3] 运行时错误: ' + (errors.length ? errors.join(' ;; ') : '无'));
}

// ── S4 ────────────────────────────────────────────────────────────
async function S4(browser) {
  const { page, errors } = await newApp(browser);

  const lk = await page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('#app-main .tree-node'));
    const locked = nodes.filter(n => n.classList.contains('locked'));
    return { total: nodes.length, locked: locked.length, cursor: locked.length ? getComputedStyle(locked[0]).cursor : '' };
  });
  const lenBefore = await page.evaluate(() => document.getElementById('app-main').innerHTML.length);
  const lkEl = await page.$('#app-main .tree-node.locked');
  if (lkEl) {
    await lkEl.click();
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({
      len: document.getElementById('app-main').innerHTML.length,
      toast: (document.querySelector('.toast') || {}).textContent || '(无)',
      view: App.currentView,
    }));
    log('[S4.1] 锁定节点点击: ' + JSON.stringify(lk) + ' → 点击后 ' + JSON.stringify(after) + ' | 长度 ' + lenBefore + '→' + after.len);
  }

  const decks = await page.evaluate(() => {
    App.currentCourse = '15040'; App.currentView = 'cards'; App.cardSession = null; renderCards();
    return Array.from(document.querySelectorAll('.deck-row')).map(r => ({
      name: r.querySelector('.deck-name').textContent.trim(),
      count: r.querySelector('.deck-count').textContent.trim(),
    }));
  });
  log('[S4.2] 背卡牌组: ' + JSON.stringify(decks));

  await page.evaluate(() => { App.currentView = 'map'; renderMain(); });
  await page.waitForTimeout(300);
  await page.click('[data-feat="plan"]');
  await page.waitForTimeout(400);
  const steps = await page.evaluate(() => Array.from(document.querySelectorAll('.tp-step')).map(s => ({
    done: s.classList.contains('tp-done'),
    title: s.querySelector('.tp-title').textContent.trim(),
    btn: s.querySelector('.tp-go') ? s.querySelector('.tp-go').textContent.trim() : '(无按钮)',
  })));
  log('[S4.3] 今日计划步骤: ' + JSON.stringify(steps));

  const cardExit = await page.evaluate(() => {
    App.cardSession = { queue: [{ f: 'A', b: 'B' }], total: 1, flipped: false, ok: 0, forgot: 0, mode: 'flip', spell: null, ns: '15043' };
    App.currentView = 'cards'; renderCards();
    return { hasExit: !!document.getElementById('cards-exit'), tabbarHidden: document.getElementById('app-tabbar').classList.contains('hidden') };
  });
  log('[S4.4] 背卡会话: ' + JSON.stringify(cardExit) + '（退出无挽留）');

  const czExit = await page.evaluate(() => {
    const es = (ESSAY_BANK['15043'] || [])[0];
    const cz = buildCloze(es);
    if (cz) { App.cloze = { essay: es, cz, from: 'eval' }; renderMain(); }
    return { hasExit: !!document.getElementById('cz-exit'), guard: !!document.getElementById('quit-guard') };
  });
  log('[S4.5] 填空会话: ' + JSON.stringify(czExit) + '（退出无挽留）');

  log('[S4] 运行时错误: ' + (errors.length ? errors.join(' ;; ') : '无'));
}

// ── S5：P0 定向复现（死按钮 / 双击吞解析 / 填空入口 / W1 归因） ──
async function S5(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(APP_URL);
  await page.waitForTimeout(900);

  // A. W1_countdown 失败归因（考期已过 ⇒ 头部非"距考 N 天"形态）
  const a1 = await page.evaluate(() => {
    App.currentQuiz = null; renderHeader();
    const el = document.querySelector('.exam-countdown');
    return { label: el ? el.textContent.trim() : '(无)', examDaysLeft: examDaysLeft(new Date()), today: new Date().toISOString().slice(0, 10) };
  });
  log('[S5.A1] 当前考期状态: ' + JSON.stringify(a1));
  const a2 = await page.evaluate(() => {
    window.EXAM_DAY = [2027, 6, 15];
    Store.data.user.examDay = null;
    App.currentQuiz = null; renderHeader();
    const el = document.querySelector('.exam-countdown');
    const m = el ? el.textContent.match(/距考 (\d+) 天/) : null;
    return { label: el ? el.textContent.trim() : '(无)', assertionWouldPass: !!m && +m[1] === examDaysLeft(new Date()) };
  });
  log('[S5.A2] 注入未来考期后重跑 W1 断言: ' + JSON.stringify(a2));
  log('[S5.A2] → 归因: ' + (a2.assertionWouldPass ? '考期已过=失败根因（状态性，非产品缺陷）' : '归因不成立'));

  // B. 填空默写入口在 eval 页（修复后应立即进填空页，且草稿不丢）
  await page.evaluate(() => {
    const essays = ESSAY_BANK['15043'] || [];
    App.currentCourse = '15043';
    App.currentEval = essays[0];
    App.currentEvalList = essays.slice(0, 3);
    App.currentEvalIdx = 0;
    renderEval();
  });
  await page.waitForTimeout(500);
  await page.fill('#eval-input', '用户正在写的答案内容ABC');
  await page.waitForTimeout(200);
  const czBtn = await page.$('#eval-cloze');
  if (czBtn) {
    await czBtn.click();
    await page.waitForTimeout(500);
    const c2 = await page.evaluate(() => ({
      hasCzExit: !!document.getElementById('cz-exit'),
      hasEvalInput: !!document.getElementById('eval-input'),
      clozeSet: !!App.cloze, evalStillSet: !!App.currentEval,
      draftText: (App.currentEvalDraft && App.currentEvalDraft[App.currentEval && App.currentEval.stem] || {}).text || '',
    }));
    log('[S5.B] 点「填空默写此题」后: ' + JSON.stringify(c2));
    log('[S5.B] → ' + (c2.hasCzExit ? '已进填空页（修复）' : '未进填空页=死按钮') + ' | 草稿保留=' + (c2.draftText.length > 0));
    // 退出填空应回到自评页，且已写的答案还在
    const exitBtn = await page.$('#cz-exit');
    if (exitBtn) await exitBtn.click();
    await page.waitForTimeout(500);
    const c2b = await page.evaluate(() => ({
      hasEvalInput: !!document.getElementById('eval-input'),
      text: document.getElementById('eval-input') ? document.getElementById('eval-input').value : '',
    }));
    log('[S5.B·返回] 退出填空后: ' + JSON.stringify(c2b) + '（hasEvalInput=true 且 text 非空=回到自评且答案还在）');
  }
  await page.evaluate(() => { App.currentEval = null; App.currentEvalList = null; App.cloze = null; goHome(); });

  // B2. 换一题草稿不丢
  await page.evaluate(() => {
    const essays = ESSAY_BANK['15043'] || [];
    App.currentCourse = '15043';
    App.currentEval = essays[0];
    App.currentEvalList = essays.slice(0, 3);
    App.currentEvalIdx = 0;
    renderEval();
  });
  await page.waitForTimeout(500);
  await page.fill('#eval-input', '换题前写的内容XYZ');
  await page.waitForTimeout(200);
  const nq = await page.$('#eval-next-q');
  if (nq) {
    await nq.click();
    await page.waitForTimeout(400);
    const g1 = await page.evaluate(() => ({ idx: App.currentEvalIdx, len: (document.getElementById('eval-input') || {}).value?.length ?? -1 }));
    await page.evaluate(() => { App.currentEvalIdx = (App.currentEvalIdx + 2) % App.currentEvalList.length; App.currentEval = App.currentEvalList[App.currentEvalIdx]; renderEval(); });
    await page.waitForTimeout(400);
    const g2 = await page.evaluate(() => ({ len: (document.getElementById('eval-input') || {}).value?.length ?? -1 }));
    log('[S5.B2] 换一题: 切到第2题长度=' + g1.len + ' | 切回第1题长度=' + g2.len + '（两者应相等且=旧稿长度）');
  }
  await page.evaluate(() => { App.currentEval = null; App.currentEvalList = null; App.cloze = null; goHome(); });

  // C. 双击「提交答案」吞掉解析
  await page.evaluate(() => {
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
    startQuiz();
  });
  await page.waitForTimeout(700);
  const opt = await page.$('.quiz-option');
  if (opt) {
    await opt.click();
    await page.waitForTimeout(200);
    const box = await page.evaluate(() => {
      const r = document.getElementById('quiz-submit').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } };
    });
    await page.mouse.click(box.x, box.y);
    await page.waitForTimeout(60);
    await page.mouse.click(box.x, box.y);   // 双击
    await page.waitForTimeout(600);
    const d2 = await page.evaluate(() => ({
      idx: App.currentQuiz ? App.currentQuiz.index : -1,
      answered: App.currentQuiz ? App.currentQuiz.answered : null,
      feedbackShown: !!document.querySelector('.fb-title'),
      hintShown: !!document.querySelector('.fb-hint'),
    }));
    log('[S5.C] 双击提交后: ' + JSON.stringify(d2) + ' | 提交按钮rect=' + JSON.stringify(box.rect));
    log('[S5.C] → ' + (d2.feedbackShown === false && d2.idx > 0 ? '解析被吞（feedback/hint 从未渲染）' : '解析正常显示'));
  }
  log('[S5] 运行时错误: ' + (errors.length ? errors.join(' ;; ') : '无'));
  await page.close();
}

// ── S6：P0① 畸形备份 → 错题本 → 全局砖化 ─────────────────────────
async function S6(browser) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const dialogs = [];
  // ★ 必须接受：进度导入前的 confirm 若被取消，文件根本没导入，场景不成立
  page.on('dialog', d => { dialogs.push(d.type()); d.accept(); });
  await page.goto(APP_URL);
  await page.waitForTimeout(900);

  const badBackup = {
    user: { xp: 100, streak: 1, level: 1, hearts: 3, theme: 'default', fontScale: 1, lastBackupAt: 0, examDay: null, maxHearts: 3, dailyTasks: {}, lastDaily: '' },
    progress: {},
    wrongBook: { 15043: { badentryfp: { stem: undefined, opts: undefined, ans: undefined, hint: '', wrongTimes: 1, box: 0, due: 0, createdAt: Date.now() } } },
    dailyLog: {}, cardSRS: {}, examLog: [], nodeStats: {}, achievements: [], planLog: {},
    dailyTasks: {}, reviewSched: {}, qflags: {}, qStats: {}, savedSession: null, importBank: {},
    stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 },
  };
  const badFile = path.join(OUT_DIR, 'ux-audit-bad-backup.json');
  fs.writeFileSync(badFile, JSON.stringify(badBackup), 'utf8');

  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(300);
  await page.setInputFiles('#progress-file', badFile);
  await page.waitForTimeout(1200);
  const b1 = await page.evaluate(() => {
    const wb = Store.data.wrongBook['15043'] || {};
    const keys = Object.keys(wb);
    return { keys, entryStem: keys.length ? String(wb[keys[0]].stem) : '(无)' };
  });
  log('[S6.1] 畸形备份导入后（dialogs=' + dialogs.length + '）: ' + JSON.stringify(b1));

  await page.evaluate(() => { App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain(); });
  await page.waitForTimeout(400);
  await page.click('[data-feat="wrong"]');
  await page.waitForTimeout(800);
  const b2 = await page.evaluate(() => ({
    currentQuiz: !!App.currentQuiz,
    tabbarDisplay: getComputedStyle(document.getElementById('app-tabbar')).display,
    quizViewRendered: !!document.querySelector('.quiz-view'),
  }));
  log('[S6.2] 点「错题本」后: ' + JSON.stringify(b2) + ' | 错误: ' + JSON.stringify(errors.slice(-2)));
  log('[S6.2] → ' + (b2.currentQuiz && !b2.quizViewRendered ? '★ 砖化：currentQuiz 已赋值但视图未渲染' : '正常'));

  const myBtn = await page.$('.tab-item[data-view="profile"]');
  if (myBtn) { await myBtn.click().catch(() => {}); }
  await page.waitForTimeout(600);
  const b3 = await page.evaluate(() => ({
    view: App.currentView,
    profileRendered: !!document.querySelector('.profile-header'),
    hasExportBtn: !!document.getElementById('export-progress-btn'),
    hasResetBtn: !!document.getElementById('reset-btn'),
  }));
  log('[S6.3] 砖化后点「我的」: ' + JSON.stringify(b3));
  log('[S6.3] → ' + (b3.profileRendered ? '个人页仍可达（未砖化）' : '★ 个人页不可达=全局砖化，无法导出/重置'));

  await page.reload();
  await page.waitForTimeout(900);
  const still = await page.evaluate(() => Object.keys((Store.data.wrongBook || {})['15043'] || {}).length);
  await page.click('[data-feat="wrong"]');
  await page.waitForTimeout(800);
  const b5 = await page.evaluate(() => ({
    currentQuiz: !!App.currentQuiz,
    tabbarDisplay: getComputedStyle(document.getElementById('app-tabbar')).display,
    quizViewRendered: !!document.querySelector('.quiz-view'),
  }));
  log('[S6.4] 刷新后: 条目仍在=' + still + ' | 再点错题本: ' + JSON.stringify(b5));
  log('[S6.4] → ' + (b5.currentQuiz && !b5.quizViewRendered ? '★ 刷新后再次砖化（不可自愈）' : '刷新后可自愈'));
  log('[S6] 运行时错误: ' + (errors.length ? errors.join(' ;; ') : '无'));
  await page.close();
}

(async () => {
  const which = (process.argv[2] || 'all').toUpperCase();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch();
  try {
    if (which === 'ALL' || which === 'S1') await S1(browser);
    if (which === 'ALL' || which === 'S2') await S2(browser);
    if (which === 'ALL' || which === 'S3') await S3(browser);
    if (which === 'ALL' || which === 'S4') await S4(browser);
    if (which === 'ALL' || which === 'S5') await S5(browser);
    if (which === 'ALL' || which === 'S6') await S6(browser);
  } catch (e) {
    log('AUDIT FAILED: ' + e.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(OUT_DIR, 'ux-audit-report.txt'), out.join('\n'), 'utf8');
    console.log('\n→ 报告：' + path.join(OUT_DIR, 'ux-audit-report.txt'));
  }
})();
