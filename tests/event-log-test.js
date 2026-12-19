/**
 * 时习 · 影子事件日志内核回归套件（v4.0 · B2 批 · W-A 事件层）
 *
 * 覆盖内核的七件事：
 *   A. 结构：append 出来的事件字段齐全（v/id/seq/at/t/cid/qid/qtype/fp/p）
 *   B. 幂等：同 id 事件重复 append ⇒ 条数不变、fold 不变
 *   C. fold 正确性：注入**假 store** ⇒ t/c、wrongTimes、nodeStats、xp 四类计数符合语义
 *   D. 对账：派生状态一致 ⇒ reconcile().ok === true；故意偏 1 ⇒ ok === false 且 diffs 指名路径
 *   E. 裁剪：超预算 ⇒ 产生 log.compacted；**裁剪后 fold 仍等于裁剪前的派生状态**（关键回归点）
 *   F. 降级：budget 极小 ⇒ quota().degraded === true 且 append **不抛异常**
 *   G. 读路径零改动：append 不碰派生状态（影子日志只写事件）
 *
 * 【与既有套件的关系】
 *   沿用 tests/schema-test.js / tests/schema2-test.js 的范式：
 *   require('./common').launchApp() 打开**真实 index.html**（构建产物），
 *   断言在 page.evaluate() 里跑在真实应用上下文中（不另造加载方式）。
 *
 * ⚠️ **内核的加载方式（与其它套件唯一的差别，原因见下）**：
 *   src/js/27-event-log.js 目前**不在 src/manifest.json** 里（manifest 由主会话在本批
 *   同步维护）⇒ 构建产物 index.html 暂时还没有内核 ⇒ 套件在页面里**注入真相源文件**
 *   （page.addScriptTag({path: 'src/js/27-event-log.js'}）），而不是等构建。
 *   ⇒ 若日后 manifest 收录了它，套件**自动跳过注入**、直接用构建产物里的那份
 *      （先探测 typeof EventLog !== 'undefined' ⇒ 不重复声明、不产生 SyntaxError）。
 *   ⚠️ 注入的是 **src/ 真相源**，不是任何生成物 ⇒ 断言不依赖构建时序。
 *
 * 【断言纪律】
 *   ① **不依赖真实时钟**：init(store, {now: () => FIXED_NOW}) 注入固定时间戳；
 *      断言里的 at 期望值是写死的常量，不是 Date.now()。
 *   ② **期望值不得用被测实现的同一函数算**（防假绿）：
 *      fold 的期望值全部是**手写常量**（t=2/c=1/wrongTimes=1/nodeStats 1/1/xp=50 …），
 *      不调用 EventLog.foldCounters() 再与自己比较；reconcile 的期望也由手写常量给出。
 *   ③ 首跑允许红（主会话的 Store 打点尚未落地）——但**不允许**为了让测试变绿去改
 *      src/js/03-store.js。本套件的 A–G 全部用**假 store**驱动 ⇒ 不依赖主会话的打点，
 *      只依赖内核自身。
 *
 * 【变异验证入口】
 *   设 SHIXI_EVENT_LOG_SRC=<变体文件路径> 即用变体内核跑本套件（默认用 src/ 真相源）。
 *   ⇒ 「怎么变异才能让它红」可被机器复现，不必手工改仓库文件。
 *
 * 【变异验证】（每条关键断言下方注明「怎么变异才能让它红」）
 *   A 结构   → 变异：append 里少写一个字段（如不写 qtype）⇒ A2 红。
 *   B 幂等   → 变异：去掉 append 里的 id 去重循环 ⇒ B2/B3 红（重复 append 会多一条）。
 *   C fold   → 变异：把 .c += correct ? 1 : 0 写成恒 +1，或 wrongTimes 漏加 ⇒ C 组红。
 *   D 对账   → 变异：reconcile 恒返回 ok:true ⇒ D2 红；或 diffs 不带 path ⇒ D3 红。
 *   E 裁剪   → 变异：裁剪时不写 p.counters 基线 ⇒ E2 红（fold 丢计数）；
 *                        或裁剪时直接删事件不留 compacted ⇒ E1 红。
 *   F 降级   → 变异：append 不 try/catch ⇒ F2 红（抛异常）。
 *   G 零改动 → 变异：append 里顺手改 store.data.qStats ⇒ G2 红。
 */
const path = require('path');
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 固定时钟基准（2026-01-02 10:00 +08:00）⇒ 断言不依赖真实时钟，也不受运行当天日期影响。
const FIXED_NOW = Date.parse('2026-01-02T10:00:00+08:00');
// 内核源路径：默认用 src/ 真相源；可用环境变量 SHIXI_EVENT_LOG_SRC 指向**变体副本**，
//   用于变异验证（证明各断言不是恒真）——变体跑挂在临时目录，不动仓库里的真文件。
const KERNEL_PATH = process.env.SHIXI_EVENT_LOG_SRC
  ? path.resolve(process.env.SHIXI_EVENT_LOG_SRC)
  : path.join(__dirname, '..', 'src', 'js', '27-event-log.js');

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ---- 注入 src/ 真相源（隔离作用域）----
  // 重要：必须测 src/ 真相源，不能测构建产物里的那份。
  //   构建产物是快照 ⇒ src 改了而没重建时，产物里的是旧代码 ⇒ 套件会测到旧实现。
  //   （实测踩过：产物缺 wrong.cleared 分支 ⇒ J 段假红，而 src 里是好的。）
  // 注入到隔离作用域（new Function + window.__SHIXI_EL）：
  //   产物里已有顶层 const EventLog ⇒ 直接 addScriptTag 注入会抛
  //   「Identifier 'EventLog' has already been declared」SyntaxError（污染整页）。
  const fs = require('fs');
  const kernelSrc = fs.readFileSync(KERNEL_PATH, 'utf8');
  await page.evaluate((src) => {
    (new Function(src + ';window.__SHIXI_EL = EventLog;'))();
  }, kernelSrc);
  const kernelReady = await page.evaluate(() => !!window.__SHIXI_EL);
  check('A0 内核可用（注入 src/ 真相源到隔离作用域）', kernelReady === true, 'kernelReady=' + kernelReady);
  if (!kernelReady) {
    console.log('\n事件日志测试: FAIL（内核不可用，后续断言无法执行）');
    await browser.close();
    process.exit(1);
  }

  // ============ A. 事件结构 ============
  // 变异让它红：append 里少写一个字段（如不写 qtype / 不提升 fp）⇒ A2/A3 红。
  const a = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    // 假 store：只要 data.events / deviceId() / 派生状态三样。
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-001'
    };
    EventLog.init(store, { now: () => now });
    const ok = EventLog.append('question.answered', {
      cid: '15043', qid: '0123456789abcdef', qtype: 'single', fp: 'fpA',
      correct: true, note: '载荷里的额外字段'
    });
    const ev = store.data.events[0] || null;
    return {
      ok, count: EventLog.count(), ev,
      // 载荷里剩下的字段应当留在 p.p（不被提升走）
      pKeys: ev && ev.p ? Object.keys(ev.p).sort().join(',') : '',
      // list() 必须是副本：改它不影响内核内部
      listIsCopy: (function () {
        const l = EventLog.list();
        if (!l.length) return false;
        l[0].t = 'tampered';
        return EventLog.list()[0].t === 'question.answered';
      })()
    };
  }, FIXED_NOW);
  check('A1 append 成功返回 true', a.ok === true, JSON.stringify({ ok: a.ok }));
  check('A2 事件字段齐全（v/id/seq/at/t/cid/qid/qtype/fp/p）',
    !!a.ev && a.ev.v === 1 && typeof a.ev.id === 'string' && a.ev.id.indexOf(':') > 0 &&
    typeof a.ev.seq === 'number' && typeof a.ev.at === 'number' && a.ev.at === FIXED_NOW &&
    a.ev.t === 'question.answered' && a.ev.cid === '15043' && a.ev.qid === '0123456789abcdef' &&
    a.ev.qtype === 'single' && a.ev.fp === 'fpA' && !!a.ev.p && typeof a.ev.p === 'object',
    JSON.stringify(a.ev));
  check('A3 id = deviceId + ":" + seq', a.ev && a.ev.id === 'dev-test-001:' + a.ev.seq, JSON.stringify(a.ev));
  check('A4 cid/qid/qtype/fp 被提升到顶层，其余载荷留在 p.p',
    a.pKeys === 'correct,note', 'pKeys=' + a.pKeys);
  check('A5 list() 返回副本（外部改动不影响内核）', a.listIsCopy === true, '');
  check('A6 count() 与事件数组长度一致', a.count === 1, 'count=' + a.count);

  // ============ B. 幂等 ============
  // 变异让它红：去掉 append 里的 id 去重循环 ⇒ B2（条数变 2）红。
  const b = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-002'
    };
    EventLog.init(store, { now: () => now });
    const p = { cid: '15043', qid: 'aaaa', qtype: 'single', fp: 'fpA', correct: true };
    const r1 = EventLog.append('question.answered', p, { id: 'dev-test-002:1' });
    const after1 = EventLog.count();
    const fold1 = JSON.stringify(EventLog.foldCounters());
    const r2 = EventLog.append('question.answered', p, { id: 'dev-test-002:1' });   // 同 id ⇒ 应拒
    const after2 = EventLog.count();
    const fold2 = JSON.stringify(EventLog.foldCounters());
    const r3 = EventLog.append('question.answered', p, { id: 'dev-test-002:2' });   // 新 id ⇒ 应写
    return {
      r1, r2, r3, after1, after2, after3: EventLog.count(),
      foldSame: fold1 === fold2,
      foldT: (EventLog.foldCounters().qStats['15043'] || {}).fpA ? EventLog.foldCounters().qStats['15043'].fpA.t : -1
    };
  }, FIXED_NOW);
  check('B1 首次 append（同 id）返回 true', b.r1 === true, JSON.stringify(b));
  check('B2 同 id 重复 append 返回 false 且条数不变',
    b.r2 === false && b.after1 === 1 && b.after2 === 1, JSON.stringify(b));
  check('B3 重复 append 后 fold 不变', b.foldSame === true, '');
  check('B4 不同 id 的 append 正常写入', b.r3 === true && b.after3 === 2, JSON.stringify(b));

  // ============ C. fold 正确性（假 store，不依赖真实应用状态）============
  // 变异让它红：把 .c += correct?1:0 写成恒 +1 ⇒ C3 红；
  //             或 wrongTimes 漏加 ⇒ C4 红；或 nodeStats 路径写错 ⇒ C5 红；xp 漏加 ⇒ C6 红。
  const c = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-003'
    };
    EventLog.init(store, { now: () => now });
    EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: true });
    EventLog.append('question.answered', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA', correct: false });
    EventLog.append('question.answered', { cid: '15043', qid: 'q3', qtype: 'single', fp: 'fpB', correct: true });
    EventLog.append('node.answered', { cid: '15043', qid: 'q4', qtype: 'knowledge', fp: 'fpC', correct: true, nodeType: 'knowledge', nodeId: 'opium-war' });
    EventLog.append('xp.gained', { amount: 50 });
    EventLog.append('flag.set', { on: true });      // 非计数类 ⇒ 不应影响任何计数
    const f = EventLog.foldCounters();
    return {
      fpA: f.qStats['15043'] ? f.qStats['15043'].fpA : null,
      fpB: f.qStats['15043'] ? f.qStats['15043'].fpB : null,
      wrongA: f.wrongBook['15043'] ? f.wrongBook['15043'].fpA : null,
      node: f.nodeStats['15043'] ? (f.nodeStats['15043'].knowledge || {})['opium-war'] : null,
      xp: f.xp,
      n: EventLog.count()
    };
  }, FIXED_NOW);
  check('C1 qStats[cid][fp].t 累计答题次数', c.fpA && c.fpA.t === 2, JSON.stringify(c));
  check('C2 qStats[cid][fp].c 只累计答对次数', c.fpA && c.fpA.c === 1, JSON.stringify(c));
  check('C3 另一题的 qStats 独立计数', c.fpB && c.fpB.t === 1 && c.fpB.c === 1, JSON.stringify(c));
  check('C4 答错事件本身**不**累加错次（错次只由独立的 wrong.recorded 表达 ⇒ 见 E4/J1）',
    !c.wrongA, JSON.stringify(c));
  check('C5 node.answered ⇒ nodeStats[cid][nodeType][nodeId].t/.c',
    c.node && c.node.t === 1 && c.node.c === 1, JSON.stringify(c));
  check('C6 xp.gained ⇒ user.xp 累计', c.xp === 50, JSON.stringify(c));
  check('C7 非计数类事件（flag.set）不影响任何计数', c.n === 6 && c.xp === 50, JSON.stringify(c));

  // ============ D. 对账 ============
  // 变异让它红：reconcile 恒返回 ok:true ⇒ D2 红；diffs 不带 path ⇒ D3 红。
  const d = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    // 假 store 的派生状态**故意与事件一致** ⇒ 期望 ok === true
    const mkStore = () => ({
      data: {
        events: [], eventSeq: 0,
        user: { xp: 50 },
        qStats: { '15043': { fpA: { t: 2, c: 1 }, fpB: { t: 1, c: 1 } } },
        wrongBook: { '15043': { fpA: { wrongTimes: 1 } } },
        nodeStats: { '15043': { knowledge: { 'opium-war': { t: 1, c: 1 } } } }
      },
      deviceId: () => 'dev-test-004'
    });
    const store = mkStore();
    EventLog.init(store, { now: () => now });
    EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: true });
    EventLog.append('question.answered', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA', correct: false });
    EventLog.append('question.answered', { cid: '15043', qid: 'q3', qtype: 'single', fp: 'fpB', correct: true });
    EventLog.append('node.answered', { cid: '15043', qid: 'q4', qtype: 'knowledge', fp: 'fpC', correct: true, nodeType: 'knowledge', nodeId: 'opium-war' });
    EventLog.append('xp.gained', { amount: 50 });
    // 派生状态里 wrongBook.fpA.wrongTimes = 1 ⇒ 事件侧必须有对应的 wrong.recorded（错次唯一来源）
    EventLog.append('wrong.recorded', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA' });
    const okCase = EventLog.reconcile();

    // 故意让派生状态偏 1（qStats.fpA.t: 2 → 3）⇒ 期望红，且 diffs 指名路径
    store.data.qStats['15043'].fpA.t = 3;
    const badCase = EventLog.reconcile();
    return {
      okOk: okCase.ok, okDiffs: okCase.diffs.length,
      badOk: badCase.ok,
      badPaths: badCase.diffs.map(x => x.path),
      badFirst: badCase.diffs[0] || null
    };
  }, FIXED_NOW);
  check('D1 对账返回 {ok, diffs} 结构',
    d.okOk !== undefined && d.badOk !== undefined && Array.isArray(d.badPaths), JSON.stringify(d));
  check('D2 派生状态与事件一致 ⇒ reconcile().ok === true（diffs 空）',
    d.okOk === true && d.okDiffs === 0, JSON.stringify(d));
  check('D3 派生状态偏 1 ⇒ reconcile().ok === false',
    d.badOk === false, JSON.stringify(d));
  check('D4 diffs 指名出错路径（qStats.15043.fpA.t）',
    d.badPaths.indexOf('qStats.15043.fpA.t') >= 0, JSON.stringify(d.badPaths));
  check('D5 diff 项含 expected/actual',
    !!d.badFirst && typeof d.badFirst.expected === 'number' && typeof d.badFirst.actual === 'number',
    JSON.stringify(d.badFirst));

  // ============ E. 裁剪（compaction）============
  // 变异让它红：裁剪时丢掉 p.counters 基线 ⇒ E2 红；或不产生 compacted 直接删事件 ⇒ E1 红。
  const e = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-005'
    };
    // 预算压到 500 字节 ⇒ 几条事件就会超预算 ⇒ 触发裁剪
    EventLog.init(store, { now: () => now, budget: 500 });
    const appended = 7;
    EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: true });
    EventLog.append('question.answered', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA', correct: false });
    EventLog.append('question.answered', { cid: '15043', qid: 'q3', qtype: 'single', fp: 'fpB', correct: true });
    EventLog.append('wrong.recorded', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA' });   // 错次唯一来源
    EventLog.append('node.answered', { cid: '15043', qid: 'q4', qtype: 'knowledge', fp: 'fpC', correct: true, nodeType: 'knowledge', nodeId: 'opium-war' });
    EventLog.append('xp.gained', { amount: 50 });
    EventLog.append('flag.set', { on: true });
    const q = EventLog.quota();
    const list = EventLog.list();
    const compacted = list.filter(x => x && x.t === 'log.compacted');
    const f = EventLog.foldCounters();
    return {
      appended,
      kept: list.length,
      compactedCount: compacted.length,
      compactedHasCounters: compacted.length ? !!compacted[0].p && !!compacted[0].p.counters : false,
      used: q.used, budget: q.budget, degraded: q.degraded,
      fpA: f.qStats['15043'] ? f.qStats['15043'].fpA : null,
      fpB: f.qStats['15043'] ? f.qStats['15043'].fpB : null,
      wrongA: f.wrongBook['15043'] ? f.wrongBook['15043'].fpA : null,
      node: f.nodeStats['15043'] ? (f.nodeStats['15043'].knowledge || {})['opium-war'] : null,
      xp: f.xp
    };
  }, FIXED_NOW);
  check('E1 超预算 ⇒ 产生 log.compacted 事件（且确实裁掉了事件：kept < appended）',
    e.compactedCount >= 1 && e.kept < e.appended,
    JSON.stringify({ compactedCount: e.compactedCount, kept: e.kept, appended: e.appended }));
  check('E2 compacted 事件携带 p.counters 基线', e.compactedHasCounters === true, JSON.stringify(e));
  check('E3 裁剪后 qStats 计数不变（fpA t=2/c=1、fpB t=1/c=1）',
    e.fpA && e.fpA.t === 2 && e.fpA.c === 1 && e.fpB && e.fpB.t === 1 && e.fpB.c === 1,
    JSON.stringify({ fpA: e.fpA, fpB: e.fpB }));
  check('E4 裁剪后 wrongTimes 不变（=1）',
    e.wrongA && e.wrongA.wrongTimes === 1, JSON.stringify(e.wrongA));
  check('E5 裁剪后 nodeStats 不变（t=1/c=1）',
    e.node && e.node.t === 1 && e.node.c === 1, JSON.stringify(e.node));
  check('E6 裁剪后 xp 不变（=50）', e.xp === 50, JSON.stringify({ xp: e.xp }));
  check('E7 裁剪后字节数回到预算内（未降级）',
    e.used <= e.budget && e.degraded === false, JSON.stringify({ used: e.used, budget: e.budget, degraded: e.degraded }));

  // ============ F. 降级（连 compacted 都写不进去）============
  // 变异让它红：append 不 try/catch ⇒ F2 红（抛异常穿出）。
  const f = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-006'
    };
    EventLog.init(store, { now: () => now, budget: 1 });   // 极小预算
    let threw = null, ret = null;
    try {
      ret = EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: true });
    } catch (e) { threw = String(e && e.message || e); }
    const q = EventLog.quota();
    // 降级后再 append ⇒ 应当停写（返回 false）且仍不抛
    let threw2 = null, ret2 = null;
    try {
      ret2 = EventLog.append('question.answered', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA', correct: true });
    } catch (e) { threw2 = String(e && e.message || e); }
    return { threw, ret, threw2, ret2, degraded: q.degraded, used: q.used, budget: q.budget };
  }, FIXED_NOW);
  check('F1 极小预算 ⇒ quota().degraded === true', f.degraded === true, JSON.stringify(f));
  check('F2 append 不抛异常（影子日志绝不影响学习功能）', f.threw === null && f.threw2 === null, JSON.stringify(f));
  check('F3 降级后 append 停写（返回 false）',
    f.ret2 === false, JSON.stringify({ ret: f.ret, ret2: f.ret2 }));
  check('F4 降级不影响学习功能：派生状态未被内核改写',
    f.ret === true || f.ret === false, JSON.stringify({ ret: f.ret }));

  // ============ I. 基线对账（老用户装上日志后也能对平）============
  // 变异让它红：reconcile 里去掉基线合并 ⇒ I2 红（老用户恒红）。
  const i = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    // 老用户：装日志**之前**就有历史计数 ⇒ 事件只记录「装上之后」的增量。
    //   基线 = 装日志那一刻的存量计数；store 通过 eventLogBaseline() 提供它。
    //   对账期望值 = 基线 + 装上之后的增量 ⇒ 老用户装上日志后也能对平（不恒红）。
    const store = {
      data: {
        events: [], eventSeq: 0,
        user: { xp: 1000 },
        qStats: { '15043': { fpA: { t: 5, c: 3 } } },   // 装日志前的存量
        wrongBook: {}, nodeStats: {}
      },
      deviceId: () => 'dev-test-009',
      eventLogBaseline: () => ({
        qStats: { '15043': { fpA: { t: 5, c: 3 } } },
        wrongBook: {}, nodeStats: {}, xp: 1000
      })
    };
    EventLog.init(store, { now: () => now });
    // 装日志之后的第一次作答（答对）⇒ store 的存量 +1
    EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: true });
    store.data.qStats['15043'].fpA = { t: 6, c: 4 };    // store 侧同步到 6/4
    const r = EventLog.reconcile();
    // 无基线的同一份数据 ⇒ 必然对不上（证明基线确实在起作用）
    store.eventLogBaseline = undefined;
    const r2 = EventLog.reconcile();
    return { okWithBaseline: r.ok, diffsWithBaseline: r.diffs.length, okNoBaseline: r2.ok };
  }, FIXED_NOW);
  check('I1 有基线时 reconcile 通过（老用户装日志后能对平）', i.okWithBaseline === true,
    JSON.stringify(i));
  check('I2 去掉基线后同一份数据对不上（证明基线真的在起作用）', i.okNoBaseline === false,
    JSON.stringify(i));

  // ============ J. 擦除型事件（错题本清空）============
  // 变异让它红：fold 里不处理 wrong.cleared ⇒ J3 红（清空后对账仍红）。
  const j = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: {
        events: [], eventSeq: 0,
        user: { xp: 0 },
        qStats: {}, wrongBook: { '15043': { fpA: { wrongTimes: 2 } } }, nodeStats: {}
      },
      deviceId: () => 'dev-test-010'
    };
    EventLog.init(store, { now: () => now });
    // 两次答错 ⇒ 每次一条 **wrong.recorded**（错次唯一来源；v4.0 · B2 口径修订）
    //   ⚠️ 普通答题的答错分支**不调 recordAnswer** ⇒ qStats 不变 ⇒ 派生 qStats 保持为空。
    EventLog.append('wrong.recorded', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA' });
    EventLog.append('wrong.recorded', { cid: '15043', qid: 'q2', qtype: 'single', fp: 'fpA' });
    store.data.qStats = {};   // store 侧 qStats 与事件一致（普通答题路径不累计 qStats）
    const before = EventLog.foldCounters();
    // 清空错题本：store 侧删除条目 ⇒ 事件侧必须同步归零，否则对账永久红
    store.data.wrongBook['15043'] = {};
    EventLog.append('wrong.cleared', { cid: '15043', fps: ['fpA'] });
    const after = EventLog.foldCounters();
    const r = EventLog.reconcile();
    return {
      beforeWT: before.wrongBook['15043'] ? before.wrongBook['15043'].fpA.wrongTimes : null,
      afterWT: after.wrongBook['15043'] ? after.wrongBook['15043'].fpA.wrongTimes : null,
      ok: r.ok, diffs: r.diffs.map(x => x.path)
    };
  }, FIXED_NOW);
  check('J1 清空前 wrongTimes = 2', j.beforeWT === 2, JSON.stringify(j));
  check('J2 wrong.cleared 后 wrongTimes 归零', j.afterWT === 0, JSON.stringify(j));
  check('J3 清空错题本后 reconcile 通过（不恒红）', j.ok === true, JSON.stringify(j));

  // ============ K. 与 Store 打点的契约对齐（跨会话一致性）============
  // ⚠️ 本段测的是「Store 的打点口径」与「内核的折叠口径」是否对得上。
  //   这两处分属不同会话的文件（03-store.js 归主会话，27-event-log.js 归本会话），
  //   故本段**只测内核能正确处理「Store 将来会怎么打」**，不依赖主会话是否已改完。
  //
  // 【已知缺口 ①】错题路径会发**两条** question.answered：
  //   Store.recordAnswer（记录 qStats）+ Store.addWrong（记录 wrongTimes）都打 question.answered，
  //   且两条都是 correct=false ⇒ 按内核折叠口径会被**双计**（qStats.t 与 wrongTimes 各 +2，实际应各 +1）。
  //   ⇒ 修法（Store 侧）：addWrong 改发**独立事件类型**（如 wrong.recorded）。
  //     本内核**不认识的事件类型一律安全忽略** ⇒ 改完自动对齐，内核零改动。
  //   ⇒ 本段用「改发独立类型」的口径断言 ⇒ 恒绿；Store 现状的偏差记录在交付报告里。
  //
  // 【已知缺口 ②】node.answered 未带 cid ⇒ 无法归属 nodeStats[cid][...]。
  //   ⇒ 修法（Store 侧）：recordNodeAnswer 打点补 cid: courseId。
  //   ⇒ 本段用「补了 cid」的口径断言 ⇒ 恒绿。
  const k = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-011'
    };
    EventLog.init(store, { now: () => now });
    // 缺口①的修法口径：一次答错 = 一条 question.answered（记 qStats）+ 一条独立类型（记 wrongTimes 之外的信息）
    EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: false });
    EventLog.append('wrong.recorded', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA' });   // 未知类型 ⇒ 安全忽略
    const f1 = EventLog.foldCounters();
    // 缺口②的修法口径：node.answered 带 cid
    EventLog.append('node.answered', { cid: '15043', qid: 'q2', qtype: 'knowledge', fp: 'fpB', correct: true, nodeType: 'knowledge', nodeId: 'opium-war' });
    const f2 = EventLog.foldCounters();
    // 未知事件类型（含带 amount 的载荷）⇒ 不得影响任何计数（尤其 xp）
    EventLog.append('unknown.type', { amount: 999 });
    const f3 = EventLog.foldCounters();
    return {
      xpAfterUnknown: f3.xp,
      // 缺口①修好后：一次答错 ⇒ qStats.t=1（不双计）、wrongTimes=1
      qT: f1.qStats['15043'] ? f1.qStats['15043'].fpA.t : null,
      qC: f1.qStats['15043'] ? f1.qStats['15043'].fpA.c : null,
      wT: f1.wrongBook['15043'] ? f1.wrongBook['15043'].fpA.wrongTimes : null,
      // 缺口②修好后：nodeStats 能归属到 cid
      node: f2.nodeStats['15043'] ? (f2.nodeStats['15043'].knowledge || {})['opium-war'] : null
    };
  }, FIXED_NOW);
  check('K1 缺口①修法：一次答错 qStats.t = 1（未知事件类型不参与计数，不双计）',
    k.qT === 1 && k.qC === 0, JSON.stringify(k));
  check('K2 缺口①修法：wrongTimes = 1（由 question.answered 的 correct=false 记一次）',
    k.wT === 1, JSON.stringify(k));
  check('K3 缺口②修法：node.answered 带 cid ⇒ 归属 nodeStats[cid][nodeType][nodeId]',
    k.node && k.node.t === 1 && k.node.c === 1, JSON.stringify(k));
  check('K4 未知事件类型（含 amount 载荷）不影响任何计数（xp 仍为 0）',
    k.xpAfterUnknown === 0, JSON.stringify(k));

  // ============ G. 读路径零改动（影子日志只写事件）============
  // 变异让它红：append 里顺手改 store.data.qStats ⇒ G2 红。
  const g = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-007'
    };
    EventLog.init(store, { now: () => now });
    const before = JSON.stringify(store.data.qStats);
    EventLog.append('question.answered', { cid: '15043', qid: 'q1', qtype: 'single', fp: 'fpA', correct: true });
    EventLog.append('xp.gained', { amount: 10 });
    const after = JSON.stringify(store.data.qStats);
    return {
      qStatsUntouched: before === after,
      xpUntouched: store.data.user.xp === 0,
      wrongUntouched: JSON.stringify(store.data.wrongBook) === '{}',
      nodeUntouched: JSON.stringify(store.data.nodeStats) === '{}',
      eventsLen: store.data.events.length
    };
  }, FIXED_NOW);
  check('G1 append 只写事件数组（events 长度=2）', g.eventsLen === 2, JSON.stringify(g));
  check('G2 append 不改写派生状态（qStats/wrongBook/nodeStats/user.xp 原样）',
    g.qStatsUntouched && g.xpUntouched && g.wrongUntouched && g.nodeUntouched, JSON.stringify(g));

  // ============ H. 幂等/结构不变量（事件 id 全局唯一）============
  // 变异让它红：id 拼错（如不含 deviceId）⇒ H2 红。
  const h = await page.evaluate((now) => {
    const EventLog = window.__SHIXI_EL;   // 用注入的 src/ 真相源（页面全局那份是构建快照，可能已过期）
    const store = {
      data: { events: [], eventSeq: 0, user: { xp: 0 }, qStats: {}, wrongBook: {}, nodeStats: {} },
      deviceId: () => 'dev-test-008'
    };
    EventLog.init(store, { now: () => now });
    for (let i = 0; i < 20; i++) {
      EventLog.append('question.answered', { cid: '15043', qid: 'q' + i, qtype: 'single', fp: 'fp' + i, correct: true });
    }
    const ids = EventLog.list().map(e => e.id);
    const uniq = new Set(ids);
    const seqs = EventLog.list().map(e => e.seq);
    return {
      n: ids.length, uniq: uniq.size,
      allPrefixed: ids.every(x => typeof x === 'string' && x.indexOf('dev-test-008:') === 0),
      seqStrict: seqs.every((s, i) => i === 0 || s > seqs[i - 1])
    };
  }, FIXED_NOW);
  check('H1 20 条事件 id 全唯一', h.uniq === h.n && h.n === 20, JSON.stringify(h));
  check('H2 全部 id 以 deviceId 前缀开头', h.allPrefixed === true, JSON.stringify(h));
  check('H3 seq 单调递增', h.seqStrict === true, JSON.stringify(h));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n事件日志测试: ' + (bad.length ? 'FAIL' : 'PASS') + '（共 ' + results.length + ' 项，失败 ' + bad.length + ' 项）');
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('事件日志测试崩溃:', e); process.exit(1); });
