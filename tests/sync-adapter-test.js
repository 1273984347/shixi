/**
 * 时习 · 同步适配层专项回归套件（v4.0 · B5 批 · W-B 同步层）
 *
 * 覆盖三组：
 *   A. 契约与默认实现：NullAdapter 的四个方法行为 + 「绝不丢事件」
 *   B. 纯函数性质：幂等 / 顺序无关 / 去重 / 全序（Lamport）
 *   C. 硬约束：零网络 + 顶层结构（无顶层 'use strict'、顶层符号唯一）
 *
 * 【与既有套件的关系】
 *   沿用 tests/event-log-test.js / tests/schema2-test.js 的范式：
 *   require('./common').launchApp() 打开真实 index.html（构建产物），
 *   断言在 page.evaluate() 里跑在真实应用上下文中（不另造加载方式）。
 *
 * ⚠️ **加载方式（与其它套件一致的「注入真相源」手法）**：
 *   本套件对应的 src/js/32-sync-adapter.js 目前**不在 src/manifest.json** 里
 *   （manifest 由主会话在收口时统一维护）⇒ 构建产物 index.html 暂时还没有它。
 *   ⇒ 套件读 **src/ 真相源**源码，用 new Function 注入**隔离作用域**（挂 window.__SHIXI_SYNC），
 *      避免与产物里的顶层 const 撞名产生 SyntaxError（污染整页）。
 *   ⇒ 断言**不依赖构建时序**：src 改了没重建，本套件照样测的是新代码。
 *
 * 【断言纪律】
 *   ① **不依赖真实时钟与随机数**：事件 at 为写死常量，排序断言只看全序键。
 *   ② **期望值必须是手写常量**：不得调用被测函数算期望（防假绿）。
 *      例：orderKey 的期望写成字面量 [0, 'dev-a', 1]，不是 orderKey(ev) 再与自己比。
 *   ③ **每条关键断言在注释里写明「怎么变异才能让它红」**。
 *
 * 【变异验证入口】
 *   设 SHIXI_SYNC_ADAPTER_SRC=<变体文件路径> 即用变体适配层跑本套件（默认用 src/ 真相源）。
 *   ⇒ 「怎么变异才能让它红」可被机器复现，不必手工改仓库文件。
 */
const path = require('path');
const fs = require('fs');
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 适配层源路径：默认用 src/ 真相源；可用 SHIXI_SYNC_ADAPTER_SRC 指向**变体副本**做变异验证。
const ADAPTER_PATH = process.env.SHIXI_SYNC_ADAPTER_SRC
  ? path.resolve(process.env.SHIXI_SYNC_ADAPTER_SRC)
  : path.join(__dirname, '..', 'src', 'js', '32-sync-adapter.js');
const adapterSrc = fs.readFileSync(ADAPTER_PATH, 'utf8');

// ---- 期望值（全部手写常量，不调用被测实现计算）----
const EV_A1 = { v: 1, id: 'dev-a:1', seq: 1, at: 1700000001000, t: 'question.answered', cid: '15043', qid: 'q0000000000000001', qtype: 'single', fp: 'fp-a1', p: { correct: true } };
const EV_A2 = { v: 1, id: 'dev-a:2', seq: 2, at: 1700000002000, t: 'question.answered', cid: '15043', qid: 'q0000000000000002', qtype: 'single', fp: 'fp-a2', p: { correct: false } };
const EV_B1 = { v: 1, id: 'dev-b:1', seq: 1, at: 1700000003000, t: 'flag.set', cid: '15043', qid: 'q0000000000000003', qtype: 'single', fp: 'fp-b1', p: {} };
// 手写期望的合并后 id 顺序（按全序键 [lamport, deviceId, seq]：dev-a:1 < dev-a:2 < dev-b:1）
const EXPECTED_ID_ORDER = ['dev-a:1', 'dev-a:2', 'dev-b:1'];
// 手写期望的全序键
const EXPECTED_KEY_A1 = [0, 'dev-a', 1];
const EXPECTED_KEY_B1 = [0, 'dev-b', 1];

// 去掉注释后再做静态扫描（避免注释里的说明文字造成假阳性）
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
}

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ---- 注入 src/ 真相源（隔离作用域）----
  // 重要：产物里可能已有顶层 const SyncAdapter（日后 manifest 收录后）⇒ 直接 addScriptTag
  //   会抛「Identifier 'SyncAdapter' has already been declared」SyntaxError（污染整页）。
  //   ⇒ 用 new Function 造独立作用域，再挂 window.__SHIXI_SYNC。
  await page.evaluate((src) => {
    (new Function(src + ';window.__SHIXI_SYNC = SyncAdapter;'))();
  }, adapterSrc);
  const ready = await page.evaluate(() => !!window.__SHIXI_SYNC);
  check('A0 适配层可用（注入 src/ 真相源到隔离作用域）', ready === true, 'ready=' + ready);
  if (!ready) {
    console.log('\n同步适配层测试: FAIL（适配层不可用，后续断言无法执行）');
    await browser.close();
    process.exit(1);
  }

  // ============ A. 契约与默认实现（NullAdapter）============
  // 变异让它红：describe 里把 name 改成 'http' 或 offline 改成 false ⇒ A1 红；
  //             pull 里返回 events: [] 但 cursor 给了非 null 值 ⇒ A2 红；
  //             bind 里返回 { ok: true } ⇒ A4 红。
  const a = await page.evaluate(async (payload) => {
    const ev1 = payload.ev1, ev2 = payload.ev2;
    const S = window.__SHIXI_SYNC;
    const ad = S.createNullAdapter();
    const d = ad.describe();
    const pulled = await ad.pull(null);
    const pushed = await ad.push([ev1, ev2]);
    const bound = await ad.bind('CODE-123');
    return {
      describe: d,
      describeKeys: Object.keys(d).sort().join(','),
      pullIsArray: Array.isArray(pulled.events),
      pullLen: pulled.events.length,
      pullCursorNull: pulled.cursor === null,
      pullHasEventsKey: 'events' in pulled && 'cursor' in pulled,
      pushAcceptedIsArray: Array.isArray(pushed.accepted),
      pushAcceptedLen: pushed.accepted.length,
      pushHasAcceptedKey: 'accepted' in pushed,
      bindOk: bound.ok,
      bindDeviceId: 'deviceId' in bound,
      contract: S.checkContract(ad)
    };
  }, { ev1: EV_A1, ev2: EV_A2 });
  check('A1 describe() 返回 { name: "null", offline: true }',
    a.describe.name === 'null' && a.describe.offline === true && a.describeKeys === 'name,offline',
    JSON.stringify(a.describe));
  check('A2 pull(since) 返回 { events: [], cursor: null }',
    a.pullIsArray && a.pullLen === 0 && a.pullCursorNull && a.pullHasEventsKey,
    JSON.stringify(a));
  check('A3 push(events) 返回 { accepted: [] }（空数组 = 没有适配器消费）',
    a.pushAcceptedIsArray && a.pushAcceptedLen === 0 && a.pushHasAcceptedKey,
    JSON.stringify(a));
  check('A4 bind(code) 返回 { ok: false }（离线无法绑定，且不伪造 deviceId）',
    a.bindOk === false && a.bindDeviceId === false, JSON.stringify(a));
  check('A5 适配器满足契约四方法（checkContract.ok === true，missing 为空）',
    a.contract && a.contract.ok === true && a.contract.missing.length === 0, JSON.stringify(a.contract));

  // 不丢事件：单独一次 evaluate，直接观察调用方数组是否被改动
  // 变异让它红：NullAdapter.prototype.push 里改成 events.length = 0（清空入参）⇒ A6 红；
  //             或改成 events.splice(0, 1) ⇒ A6 红。
  const a6 = await page.evaluate(async (payload) => {
    const ev1 = payload.ev1, ev2 = payload.ev2;
    const S = window.__SHIXI_SYNC;
    const ad = S.createNullAdapter();
    const local = [ev1, ev2];
    const before = JSON.stringify(local);
    const res = await ad.push(local);
    return {
      before, after: JSON.stringify(local), len: local.length,
      acceptedLen: res.accepted.length,
      firstIdStill: local.length ? local[0].id : null
    };
  }, { ev1: EV_A1, ev2: EV_A2 });
  check('A6 push 后本地事件**仍在**（数组长度 2、内容逐字节不变、accepted 为空）',
    a6.len === 2 && a6.before === a6.after && a6.acceptedLen === 0 && a6.firstIdStill === 'dev-a:1',
    JSON.stringify(a6));

  // ============ B. 纯函数性质 ============
  // 变异让它红：
  //   去掉 dedupeById 的 id 归并 ⇒ B1/B4 红（条数变多）；
  //   把 compareEvents 改成只比 at（墙上时钟）⇒ B3 红（顺序随参数顺序变）；
  //   把 orderKey 的 lamport 缺省改成 -1 ⇒ B5 红；
  //   nextLamport 写成 Math.max(local, remote) （不加 1）⇒ B6 红。
  const b = await page.evaluate((payload) => {
    const ev1 = payload.ev1, ev2 = payload.ev2, ev3 = payload.ev3;
    const S = window.__SHIXI_SYNC;
    const A = [ev1, ev2];
    const B = [ev3];
    const both = [ev1, ev2, ev3];

    const mAA = S.mergeEvents(A, A);
    const mAB = S.mergeEvents(A, B);
    const mBA = S.mergeEvents(B, A);
    const mAA2 = S.mergeEvents(A, A);

    // 同 id 脏数据：同 id 但内容不同
    const dupA = { v: 1, id: 'dev-a:1', seq: 1, at: 1700000001000, t: 'question.answered', cid: '15043', qid: 'q0000000000000001', qtype: 'single', fp: 'fp-a1', p: { correct: false } };
    const dupB = { v: 1, id: 'dev-a:1', seq: 1, at: 1700000001000, t: 'question.answered', cid: '15043', qid: 'q0000000000000001', qtype: 'single', fp: 'fp-a1', p: { correct: true } };
    const merged = S.mergeEvents([dupA], [dupB]);

    const idsOf = arr => arr.map(e => e.id);
    const mapOf = arr => {
      const m = {};
      for (const e of arr) m[e.id] = JSON.stringify(e);
      return m;
    };
    const keyA1 = S.orderKey(ev1);
    const keyB1 = S.orderKey(ev3);
    const keyNoLamport = S.orderKey({ v: 1, id: 'dev-z:9', seq: 9, t: 'flag.set' });

    // 相邻全序键严格递增检查
    let strictUp = true;
    for (let i = 1; i < mAB.length; i++) {
      const k1 = S.orderKey(mAB[i - 1]), k2 = S.orderKey(mAB[i]);
      const cmp = (k1[0] < k2[0]) || (k1[0] === k2[0] && (k1[1] < k2[1] || (k1[1] === k2[1] && k1[2] < k2[2])));
      if (!cmp) { strictUp = false; break; }
    }

    return {
      // 幂等
      mAACount: mAA.length,
      mAA2Same: JSON.stringify(mAA) === JSON.stringify(mAA2),
      aCount: A.length,
      mAAMapEq: JSON.stringify(mapOf(mAA)) === JSON.stringify(mapOf(A)),
      // 顺序无关
      mABJson: JSON.stringify(mAB),
      mBAJson: JSON.stringify(mBA),
      // 去重
      mergedLen: merged.length,
      mergedId: merged.length ? merged[0].id : null,
      // 全序键
      keyA1, keyB1, keyNoLamport,
      // 排序稳定
      idsAB: idsOf(mAB),
      idsAB2: idsOf(S.mergeEvents(A, B)),
      strictUp,
      // Lamport
      nl36: S.nextLamport(3, 5),
      nl53: S.nextLamport(5, 3),
      nl00: S.nextLamport(0, 0),
      nl72: S.nextLamport(7, 2),
      nlBoth: [S.nextLamport(3, 5), S.nextLamport(5, 3)],
      // 合并集合（用于「合并后只剩一条」）
      bothLen: both.length
    };
  }, { ev1: EV_A1, ev2: EV_A2, ev3: EV_B1 });

  check('B1 幂等：mergeEvents(a, a) 条数与内容与 a 等价（条数不变 + 按 id 的内容映射相同）',
    b.mAACount === b.aCount && b.mAAMapEq === true && b.mAA2Same === true,
    JSON.stringify({ n: b.mAACount, mapEq: b.mAAMapEq, same: b.mAA2Same }));

  check('B2 顺序无关：mergeEvents(a, b) 与 mergeEvents(b, a) 结果完全相同（含顺序）',
    b.mABJson === b.mBAJson, JSON.stringify({ ab: b.mABJson, ba: b.mBAJson }));

  check('B3 去重：两个数组含相同 id 的事件，合并后只剩一条',
    b.mergedLen === 1 && b.mergedId === 'dev-a:1', JSON.stringify({ len: b.mergedLen, id: b.mergedId }));

  check('B4 全序键：orderKey = [lamport, deviceId, seq]，缺 lamport 视为 0',
    JSON.stringify(b.keyA1) === JSON.stringify(EXPECTED_KEY_A1) &&
    JSON.stringify(b.keyB1) === JSON.stringify(EXPECTED_KEY_B1) &&
    JSON.stringify(b.keyNoLamport) === JSON.stringify([0, 'dev-z', 9]),
    JSON.stringify({ a1: b.keyA1, b1: b.keyB1, noLamport: b.keyNoLamport }));

  check('B5 nextLamport = max(local, remote) + 1，结果严格大于两个入参',
    b.nl36 === 6 && b.nl53 === 6 && b.nl00 === 1 && b.nl72 === 8 &&
    b.nl36 > 3 && b.nl36 > 5 && b.nl72 > 7 && b.nl72 > 2,
    JSON.stringify({ nl36: b.nl36, nl53: b.nl53, nl00: b.nl00, nl72: b.nl72 }));

  check('B6 排序稳定且为全序：同输入两次合并结果一致，输出 id 顺序 = 手写常量，相邻全序键严格递增',
    b.idsAB.join(',') === EXPECTED_ID_ORDER.join(',') &&
    b.idsAB2.join(',') === EXPECTED_ID_ORDER.join(',') &&
    b.strictUp === true,
    JSON.stringify({ ids: b.idsAB, ids2: b.idsAB2, strictUp: b.strictUp }));

  // ============ C. 硬约束（静态扫描，跑在 Node 侧）============
  const code = stripComments(adapterSrc);
  const netHits = [];
  const netPatterns = [
    ['fetch 调用', /\bfetch\s*\(/],
    ['XMLHttpRequest', /XMLHttpRequest/],
    ['WebSocket', /WebSocket/],
    ['sendBeacon', /sendBeacon/],
    ['EventSource', /EventSource/],
    ['importScripts', /importScripts/]
  ];
  for (const [label, re] of netPatterns) {
    if (re.test(code)) netHits.push(label);
  }
  // 变异让它红：在本文件里加一行网络调用（如请求远端端点）⇒ C1 红。
  check('C1 零网络：源码（去注释后）不含任何浏览器网络 API 调用',
    netHits.length === 0, '命中=' + netHits.join(','));

  // 变异让它红：把文件顶层的 'use strict' 提到最前一行（顶层）⇒ C2 红
  //   （src/js/*.js 会被拼进同一个 <script> ⇒ 顶层严格指令会影响整个应用）
  const topStrict = adapterSrc.split(/\r?\n/).some(l => /^\s*['"]use strict['"]\s*;?\s*$/.test(l) && !/^\s{2,}/.test(l));
  check('C2 顶层无 \'use strict\' 指令（不会影响同一 <script> 内的其它模块）',
    topStrict === false, 'topStrict=' + topStrict);

  // 变异让它红：再在顶层加一个 const Foo = ... ⇒ C3 红
  const topNames = [];
  adapterSrc.split(/\r?\n/).forEach((ln, i) => {
    let m = ln.match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (!m) m = ln.match(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
    if (m) topNames.push(m[1]);
  });
  check('C3 顶层符号唯一且为 SyncAdapter（不与其它 src/js 模块重名）',
    topNames.length === 1 && topNames[0] === 'SyncAdapter',
    'topNames=' + topNames.join(','));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n同步适配层测试: ' + (bad.length ? 'FAIL' : 'PASS') + '（共 ' + results.length + ' 项，失败 ' + bad.length + ' 项）');
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('同步适配层测试崩溃:', e); process.exit(1); });
