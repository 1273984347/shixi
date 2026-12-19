/**
 * 时习 · 可访问性（a11y）专项回归测试（阶段 2 · TD-24 剩余）
 *
 * 背景：TD-24 的前半段（role=dialog / aria-modal / 焦点移入 / 焦点归还 / Tab 陷阱）
 *   已在 v3.47.0 与 v3.68.0 I12 落地，但**零专项覆盖**——分散在对抗套的 W169 等零散断言里，
 *   且「Esc 关闭」与「弹层可访问名称（aria-labelledby）」**从未实现**。
 * 阶段 2 补完后，本文件对 a11y 契约做**集中、可证伪**的覆盖。
 *
 * 本文件覆盖：
 *   A. 焦点契约：打开移入弹层内、关闭归还到触发元素
 *   B. Esc 分层语义：今日计划=关闭、导入失败=关闭、结算层=回首页、**挽留层=不响应**
 *   C. Tab 陷阱：焦点在弹层内循环；**焦点逃逸到弹层外时被拉回**（阶段 2 新增）；
 *      Shift+Tab 逃逸后落到**末**元素（方向正确）
 *   D. 可访问名称：5 个弹层都有 aria-labelledby 且指向真实存在的元素；
 *      同类弹层并存时标题 id **不重复**、各自指向自己内部的标题
 *   E. 监听器卫生：统计 **document 上真实存活的 keydown 监听数**，
 *      反复开关后必须回到基线（否则 Esc 对已关闭弹层重复触发）
 *
 * 用法：node tests/a11y-test.js
 */
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// Esc 事件在页面里**直接派发**（不封装常量）：page.evaluate 的函数体在浏览器上下文执行，
//   Node 侧的变量无法被闭包捕获 ⇒ 封装成常量反而会 ReferenceError（踩过一次）。

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ============ A. 焦点契约 ============
  // A1 · 打开弹层后焦点移入弹层内（今日计划层：真实入口 renderTodayPlan）
  const a1 = await page.evaluate(() => {
    // 先在背景里放一个可聚焦元素并聚焦它 —— 焦点归还的「触发元素」就是它
    const bg = document.createElement('button');
    bg.id = 'a11y-bg-btn';
    bg.textContent = '背景按钮';
    document.body.appendChild(bg);
    bg.focus();
    const before = document.activeElement === bg;
    renderTodayPlan();
    const ov = document.querySelector('.modal-overlay');
    const inside = !!(ov && ov.contains(document.activeElement));
    const activeId = document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null;
    return { before, inside, activeId, ovExists: !!ov };
  });
  check('前提：背景元素可聚焦', a1.before === true, JSON.stringify(a1));
  check('打开弹层后焦点移入弹层内', a1.inside === true, JSON.stringify(a1));

  // A2 · 关闭弹层后焦点归还到触发元素
  const a2 = await page.evaluate(() => {
    document.getElementById('tp-close').click();
    const back = document.activeElement === document.getElementById('a11y-bg-btn');
    const ovGone = !document.querySelector('.modal-overlay');
    const bg = document.getElementById('a11y-bg-btn');
    if (bg) bg.remove();
    return { back, ovGone };
  });
  check('关闭弹层后焦点归还到触发元素', a2.back === true, JSON.stringify(a2));
  check('关闭后弹层从 DOM 移除', a2.ovGone === true, JSON.stringify(a2));

  // ============ B. Esc 分层语义 ============
  // B1 · 今日计划层：Esc = 关闭（纯信息层，关闭即走）
  const b1 = await page.evaluate(() => {
    renderTodayPlan();
    const opened = !!document.querySelector('.modal-overlay');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return { opened, closed: !document.querySelector('.modal-overlay') };
  });
  check('今日计划层：Esc 关闭弹层', b1.opened === true && b1.closed === true, JSON.stringify(b1));

  // B2 · 导入失败引导层：Esc = 关闭
  const b2 = await page.evaluate(() => {
    showImportFailModal('测试文件.txt');
    const opened = !!document.querySelector('.modal-overlay');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return { opened, closed: !document.querySelector('.modal-overlay') };
  });
  check('导入失败层：Esc 关闭弹层', b2.opened === true && b2.closed === true, JSON.stringify(b2));

  // B3 · 挽留层：Esc **不响应**（多邻国「等等先别走」口径，Esc/遮罩均不关闭）
  const b3 = await page.evaluate(() => {
    showQuitGuard();
    const opened = !!document.getElementById('quit-guard');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const stillOpen = !!document.getElementById('quit-guard');
    // 清理（走 closeModal 以解绑 document 监听）
    const g = document.getElementById('quit-guard');
    if (g) closeModal(g);
    return { opened, stillOpen, closedAfter: !document.getElementById('quit-guard') };
  });
  check('挽留层：Esc **不**关闭（保持多邻国口径）', b3.opened === true && b3.stillOpen === true, JSON.stringify(b3));
  check('挽留层：仍可通过 closeModal 关闭', b3.closedAfter === true, JSON.stringify(b3));

  // B4 · 结算层：Esc ≡ 「返回首页」（关闭 + 回首页），**不是**默默消失
  const b4 = await page.evaluate(() => {
    App.currentView = 'map';
    renderMain();
    // ⚠️ 必须用**真实题目**构造会话：showResult() 对空 questions 会提前返回（不弹层）；
    //   且它读 App.currentNode.type —— currentNode 为 null 会抛错（不进弹层）。
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
    const flat = Object.values(BANK['15043'].knowledge).flat().slice(0, 2);
    App.currentQuiz = {
      questions: flat, index: 1, answered: true, selected: flat[0].ans, mode: 'practice',
      combo: 2, correct: 1, scored: 2, total: 2, accuracy: 50, stars: 1, srsUp: 0, srsEarly: 0, wrong: []
    };
    showResult();
    const ov = document.querySelector('#result-modal');
    if (!ov) return { opened: false };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    return {
      opened: true,
      closed: !document.querySelector('#result-modal'),
      view: App.currentView
    };
  });
  check('结算层：Esc 后弹层关闭', b4.opened === true && b4.closed === true, JSON.stringify(b4));
  check('结算层：Esc 等价「返回首页」（回落到地图视图）', b4.view === 'map', JSON.stringify(b4));

  // ============ C. Tab 陷阱 ============
  // C1 · 焦点在弹层内时，末元素 Tab 回首元素（v3.68.0 I12 既有行为，不得回归）
  const c1 = await page.evaluate(() => {
    renderTodayPlan();
    const ov = document.querySelector('.modal-overlay');
    const items = [...ov.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter(x => !x.disabled && x.offsetParent !== null);
    const last = items[items.length - 1];
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const wrapped = document.activeElement === items[0];
    document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
    return { count: items.length, wrapped };
  });
  check('Tab 陷阱：末元素 Tab 回首元素（既有行为不回归）', c1.wrapped === true, JSON.stringify(c1));

  // C2 · **焦点逃逸到弹层外**时，Tab 必须把它拉回弹层内（阶段 2 新增能力）
  //     旧实现只在弹层上监听 keydown ⇒ 焦点在弹层外时事件根本不经过弹层 ⇒ 陷阱失效。
  const c2 = await page.evaluate(() => {
    renderTodayPlan();
    const ov = document.querySelector('.modal-overlay');
    const items = [...ov.querySelectorAll('button')].filter(b => b.offsetParent !== null);
    const bg = document.createElement('button');
    bg.id = 'a11y-escape-btn';
    document.body.appendChild(bg);
    bg.focus();                                   // 焦点跑到弹层外
    const outside = !ov.contains(document.activeElement);
    // 在背景元素上按 Tab（事件冒泡到 document ⇒ 捕获阶段能被拦）
    bg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const pulledBack = ov.contains(document.activeElement);
    document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
    bg.remove();
    return { outside, pulledBack };
  });
  check('前提：焦点确实在弹层外', c2.outside === true, JSON.stringify(c2));
  check('焦点逃逸时 Tab 被拉回弹层内（阶段 2 新增）', c2.pulledBack === true, JSON.stringify(c2));

  // ============ D. 可访问名称 ============
  const d1 = await page.evaluate(() => {
    const probe = (openFn, closeSel) => {
      try { openFn(); } catch (e) { /* ignore */ }
      const ov = document.querySelector('.modal-overlay');
      if (!ov) return { exists: false };
      const lb = ov.getAttribute('aria-labelledby');
      const target = lb ? document.getElementById(lb) : null;
      const res = {
        exists: true,
        role: ov.getAttribute('role'),
        ariaModal: ov.getAttribute('aria-modal'),
        hasLabel: !!lb,
        targetExists: !!target,
        targetText: target ? (target.textContent || '').trim().slice(0, 20) : ''
      };
      if (closeSel) { const b = document.querySelector(closeSel); if (b) b.click(); }
      else document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
      return res;
    };
    const plan = probe(() => renderTodayPlan(), '#tp-close');
    const impfail = probe(() => showImportFailModal('x.txt'), '#imp-fail-ok');
    const guard = probe(() => showQuitGuard(), null);
    // ⚠️ 两个结算层此前**从未被断言过**（盲审抓出覆盖缺口）——
    //   它们的 labelledby 是最容易出错的（id 唯一化 + 自定义 esc 回调捕获 modal 变量）。
    const result = probe(() => {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
      const flat = Object.values(BANK['15043'].knowledge).flat().slice(0, 2);
      App.currentQuiz = {
        questions: flat, index: 1, answered: true, selected: flat[0].ans, mode: 'practice',
        combo: 2, correct: 1, scored: 2, total: 2, accuracy: 50, stars: 1, srsUp: 0, srsEarly: 0, wrong: []
      };
      showResult();
    }, '#modal-home');
    const settle = probe(() => {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
      const flat = Object.values(BANK['15043'].knowledge).flat().slice(0, 2);
      App.currentQuiz = {
        questions: flat, index: 1, answered: true, selected: flat[0].ans, mode: 'practice',
        combo: 2, correct: 1, scored: 2, total: 2, accuracy: 50, stars: 1, srsUp: 0, srsEarly: 0, wrong: []
      };
      renderSettlementModal({
        emoji: '🎉', title: '结算标题', ringPct: 50, ringText: '50%', subLine: '子行',
        stats: [{ value: 1, label: '答对' }], wrongList: [], allRightText: '全对'
      });
    }, '#modal-home');
    return { plan, impfail, guard, result, settle };
  });
  for (const [nm, v] of [['今日计划层', d1.plan], ['导入失败层', d1.impfail], ['挽留层', d1.guard], ['结算层(showResult)', d1.result], ['结算层(renderSettlementModal)', d1.settle]]) {
    check(nm + '：role=dialog + aria-modal', v.role === 'dialog' && v.ariaModal === 'true', JSON.stringify(v));
    check(nm + '：有 aria-labelledby 且指向存在的元素', v.hasLabel === true && v.targetExists === true, JSON.stringify(v));
    check(nm + '：可访问名称非空', typeof v.targetText === 'string' && v.targetText.length > 0, JSON.stringify(v));
  }

  // E2 · **泄漏的真实危害**（比「监听器数量」更可证伪）：
  //     若旧弹层的 Esc 监听未解绑，它在 Esc 时仍会执行 closeModal(oldModal)。
  //     而 closeModal 会**归还焦点**到 oldModal 打开前的元素 ⇒ 表现为「Esc 关掉了当前弹层，
  //     焦点却被抢回一个早已不在 DOM 上的旧位置」——用户看到焦点莫名跳走。
  //     故断言：开 A 层 → 关 A 层 → 开 B 层 → 按 Esc ⇒ B 层关闭后，焦点必须落在**B 层打开前**的元素上。
  const e2 = await page.evaluate(() => {
  const mk = (id) => { const b = document.createElement('button'); b.id = id; document.body.appendChild(b); return b; };
  const a = mk('a11y-A-btn'); a.focus();
  renderTodayPlan();
  document.getElementById('tp-close').click();        // 关 A 层（正常路径应解绑其监听）
  const b = mk('a11y-B-btn'); b.focus();
  renderTodayPlan();                                 // 开 B 层
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  const afterEsc = {
    modalGone: !document.querySelector('.modal-overlay'),
    focusIsB: document.activeElement === b
  };
  a.remove(); b.remove();
  document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
  return afterEsc;
  });
  check('Esc 关闭弹层后焦点留在本次触发元素（未被旧弹层监听抢走）',
  e2.modalGone === true && e2.focusIsB === true, JSON.stringify(e2));

  // ============ E. 监听器卫生（真实存活计数）============
  // ⚠️ 判据演进（盲审抓出我自己的假绿）：
  //   v1「_liveModals 计数回落」——**抓不到解绑缺失**：计数与 document 监听是否解绑是两条独立路径，
  //      产品把 `_offKeydown/_offEsc` 置空时计数照样回落 ⇒ 恒绿。
  //   v2「探针覆写钩子计数」——**同样是假绿**：产品不挂钩子时，我的覆写反而让它变成可调用 ⇒ 恒绿。
  //   v3（当前）——**统计 document 上真实存活的 keydown 监听**：
  //      在页面里 patch document.addEventListener/removeEventListener，按 capture 标志匹配增删，
  //      直接数「还挂在 document 上的 keydown 监听」。解绑缺失 ⇒ 每次开关多留 2 个 ⇒ 必红。
  const e1 = await page.evaluate(() => {
    // ① patch 统计器（必须在**任何弹层挂载之前**装好，否则统计不到后续的 add）
    const origAdd = document.addEventListener.bind(document);
    const origRemove = document.removeEventListener.bind(document);
    const live = [];
    const capOf = (o) => o === true || (o && o.capture === true);
    document.addEventListener = function (type, fn, opts) {
      if (type === 'keydown') live.push({ fn: fn, cap: capOf(opts) });
      return origAdd(type, fn, opts);
    };
    document.removeEventListener = function (type, fn, opts) {
      if (type === 'keydown') {
        const cap = capOf(opts);
        const i = live.findIndex(x => x.fn === fn && x.cap === cap);
        if (i >= 0) live.splice(i, 1);
      }
      return origRemove(type, fn, opts);
    };
    const count = () => live.length;
    // ② 基线：此刻页面上已有的 keydown 监听（全局快捷键那一个）
    const base = count();
    // ③ 反复开关弹层 5 轮
    for (let i = 0; i < 5; i++) {
      renderTodayPlan();
      const b = document.getElementById('tp-close');
      if (b) b.click();
    }
    const afterLoops = count();
    // ④ 开一个弹层 ⇒ 应新增 2 个监听（Tab 陷阱 + Esc）
    renderTodayPlan();
    const withOpen = count();
    // ⑤ Esc 关闭 ⇒ 应回落到基线
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const afterEsc = count();
    return { base, afterLoops, withOpen, afterEsc };
  });
  check('开弹层时恰好新增 2 个 document keydown 监听（Tab 陷阱 + Esc）',
    e1.withOpen === e1.base + 2, JSON.stringify(e1));
  check('Esc 关闭弹层后 document keydown 监听数回落到基线（真解绑）',
    e1.afterEsc === e1.base, JSON.stringify(e1));
  check('反复开关 5 轮后 document keydown 监听数回到基线（无泄漏）',
    e1.afterLoops === e1.base, JSON.stringify(e1));


  // D2 · 同类弹层开两次 ⇒ 标题 id **不得重复**，且各自的 aria-labelledby 必须指向**自己内部**的标题。
  //   （盲审抓出：id 固定 ⇒ 第二个弹层的 labelledby 指向第一个 dialog 内的标题 ⇒ ARIA 违规 + 读屏读错名）
  const d2 = await page.evaluate(() => {
    renderTodayPlan();
    renderTodayPlan();
    const ovs = [...document.querySelectorAll('.modal-overlay')];
    const ids = ovs.map(o => { const t = o.querySelector('.modal-title'); return t ? t.id : null; });
    const lb = ovs.map(o => o.getAttribute('aria-labelledby'));
    const dup = ids.filter((x, i) => x && ids.indexOf(x) !== i);
    const ownOk = ovs.every((o, i) => {
      const t = lb[i] ? o.querySelector('#' + CSS.escape(lb[i])) : null;
      return !!t && o.contains(t);
    });
    document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
    return { count: ovs.length, ids, lb, dupCount: dup.length, ownOk };
  });
  check('同类弹层并存时标题 id 不重复', d2.count === 2 && d2.dupCount === 0, JSON.stringify(d2));
  check('每个弹层的 aria-labelledby 都指向自己内部的标题', d2.ownOk === true, JSON.stringify(d2));

  // D3 · Shift+Tab 在焦点逃逸后应落到**末**元素（盲审抓出方向反了）
  const d3 = await page.evaluate(() => {
    renderTodayPlan();
    const ov = document.querySelector('.modal-overlay');
    const items = [...ov.querySelectorAll('button')].filter(b => b.offsetParent !== null);
    const bg = document.createElement('button');
    document.body.appendChild(bg);
    bg.focus();
    bg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    const landed = document.activeElement;
    const isLast = landed === items[items.length - 1];
    const isFirst = landed === items[0];
    document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
    bg.remove();
    return { isLast, isFirst };
  });
  check('焦点逃逸后 Shift+Tab 落到末元素（方向正确）', d3.isLast === true && d3.isFirst === false, JSON.stringify(d3));

  // C3 · **双弹层**时，焦点陷阱必须只作用于**最上层**（盲审抓出：每层各管各的 ⇒ 上层焦点被锁死在首元素）。
  //   现实产品路径下双弹层不可达（弹层遮罩挡住二次点击），但这是**防御性契约**：
  //   将来若新增「弹层上再开弹层」，陷阱作用域必须自动收敛到最上层。
  const c3 = await page.evaluate(() => {
    renderTodayPlan();                       // 下层
    const lower = document.querySelector('.modal-overlay');
    const upper = createModal();
    upper.innerHTML = '<button id="c3-b1">上1</button><button id="c3-b2">上2</button><button id="c3-b3">上3</button>';
    mountModal(upper);                      // 上层
    const b2 = document.getElementById('c3-b2');
    // ⚠️ 焦点放在上层**中间**元素：
    //   正常版（上层独占陷阱）⇒ Tab 交浏览器原生处理，焦点停在 b2；
    //   变异 M6（去掉「只管最上层」判定）⇒ 下层陷阱先跑，把焦点拽到**下层**首元素 ⇒ 焦点离开上层。
    //   （放在首/末元素测不出：Trap 只在首末元素边界才接管，中间元素才暴露差异）
    b2.focus();
    b2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    const inUpper = upper.contains(document.activeElement);
    const notInLower = !lower.contains(document.activeElement);
    const stillMid = document.activeElement === b2;
    document.querySelectorAll('.modal-overlay').forEach(m => closeModal(m));
    return { inUpper, notInLower, stillMid };
  });
  check('双弹层时焦点陷阱只作用于最上层（焦点不被下层抢走）',
    c3.inUpper === true && c3.notInLower === true && c3.stillMid === true, JSON.stringify(c3));

  // C4 · **空弹层**（无可聚焦元素）不得把 Tab 禁掉——否则键盘用户被完全困住（只剩 Esc 可用）。
  const c4 = await page.evaluate(() => {
    const ov = createModal();
    ov.innerHTML = '<div>没有可聚焦元素</div>';   // 空弹层
    mountModal(ov);
    const prevented = (() => {
      const ev = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      document.dispatchEvent(ev);
      return ev.defaultPrevented;
    })();
    closeModal(ov);
    return { prevented };
  });
  check('空弹层不拦截 Tab（键盘用户不被困住）', c4.prevented === false, JSON.stringify(c4));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n可访问性测试: ' + (bad.length ? 'FAIL' : 'PASS'));
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('a11y 测试崩溃:', e); process.exit(1); });
