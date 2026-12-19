/**
 * 时习 · 数据 schema 2.0 回归套件（v4.0 B1 · W-A 地基）
 *
 * 覆盖三件事：
 *   ① schema 2.0 迁移：**只增不删** + **幂等**（用户学习数据一条不少、连跑两次结果逐字相同）；
 *   ② 回退配方（recipe）：回滚后与迁移前**逐字相同**，且配方**不是整档快照**（不撑爆 localStorage 5MB 配额）；
 *   ③ 身份独立键：deviceId / archiveId 存在**独立键**里，**迁移 → 回滚 → 再迁移**之后**不变**。
 *
 * 【与既有套件的关系】
 *   沿用 tests/schema-test.js 的范式：require('./common').launchApp() 打开**真实 index.html**
 *   （构建产物 ⇒ 改完 src/ 必须先 npm run build，本套件才会看到新实现），
 *   断言在 page.evaluate() 里跑在真实应用上下文中（不另造加载方式）。
 *
 * 【断言纪律】
 *   ① **不依赖真实时钟**：档内容里的时间戳全部用固定常量 FIXED_NOW 构造，
 *      并在页面里 Clock.setNow(FIXED_NOW) 注入（02-core.js 的 Clock 槽，进程级单槽 ⇒ 本套独占）。
 *   ② **期望值不得用被测实现的同一个函数算**：
 *      - 「逐字相同」类断言比较的是**迁移前后的数据**，不是「实现算出来的期望值」；
 *      - A 段（幂等）比较的是同一实现连跑两次 ⇒ 为防「实现空转」假绿，
 *        另配**非空转守卫**（events / eventSeq 必须真的被新增）+ **空注册表变异对照**；
 *      - F 段（配方不是整档）用手工构造的**特征字符串**（错题 stem / qflags raw / qStats 键）做探针，
 *        不用实现的解析函数。
 *   ③ 首跑允许红（实现尚未落地）——但**不允许**为了让测试变绿去改 src/。
 *
 * 【变异验证说明】（逐条列在下方各段的注释里；G 段有汇总表）
 *   A 幂等        → 变异：迁移里改成「每次都重置 eventSeq / events」⇒ A 红。
 *   B 只增不删    → 变异：迁移里加一句 d.wrongBook = {}（或删掉 d.qflags 的某个键）⇒ B 红。
 *   C 回滚一致    → 变异：回退配方改存整档快照但回滚时不还原 / 只删 recipe 不删新增字段 ⇒ C 红。
 *   D 旧档可读    → 变异：导入路径改成按**本机** SCHEMA_KEY 起跑（旧档被当 v2 跳过迁移）⇒ D 红。
 *   E 身份稳定    → 变异：把 deviceId 存进 Store.data（随回滚一起被删）或回滚时连带删身份键 ⇒ E 红。
 *   F 配方非快照  → 变异：回退配方改存整档 JSON（含错题 stem）⇒ F 红。
 */
const { launchApp, openProbe, wireErrors } = require('./common');

// 变异验证专用开关：设 SHIXI_APP_URL=<本地 html 路径> 时改用它当被测应用（默认走 common.js 的真实 index.html）。
// 用途：把 index.html 复制一份并注入缺陷（迁移改学习数据 / 回滚失效 / 配方存整档 / 回滚销毁身份），
//   再用本套件跑一遍 ⇒ 期望**判红**，从而证明各断言不是恒真。默认路径与既有套件完全一致。
const APP_OVERRIDE = process.env.SHIXI_APP_URL || '';
const APP_URL_OF = (p) => (APP_OVERRIDE.startsWith('file:') ? APP_OVERRIDE : 'file:///' + APP_OVERRIDE.replace(/\\/g, '/'));

async function launchTarget() {
  if (!APP_OVERRIDE) return launchApp({ settleMs: 900, autoDialog: true });
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  wireErrors(page, errors, {});
  page.on('dialog', d => d.accept());
  await page.goto(APP_URL_OF(APP_OVERRIDE));
  await page.waitForTimeout(900);
  return { browser, page, errors };
}

async function openTarget(browser, opts) {
  if (!APP_OVERRIDE) return openProbe(browser, opts);
  const { chromium } = require('playwright');
  const page = await browser.newPage();
  wireErrors(page, opts.errs || [], { label: opts.tag || '' });
  page.on('dialog', d => d.accept());
  await page.goto(APP_URL_OF(APP_OVERRIDE));
  await page.waitForTimeout(opts.settleMs || 700);
  return page;
}

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 固定时钟基准（2026-01-02 10:00 +08:00）⇒ 断言不依赖真实时钟，也不受运行当天日期影响。
const FIXED_NOW = Date.parse('2026-01-02T10:00:00+08:00');

/**
 * 在页面里安装测试脚手架（fixture 构造器 + 规范序列化器）。
 * 构造器**手工写死**档内容（含脏键 / 缺字段），不复用应用的任何解析或净化函数。
 */
function setupS2(now) {
  const T = now;
  const opts4 = ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'];
  // 一份「schema v1 老档」：含脏键（含空格的指纹键、双竖线键）、含缺字段条目。
  const fixture = function () {
    return {
      user: { xp: 4321, level: 4, streak: 6, theme: 'default', fontScale: 1, dailyTasks: {}, hearts: 5, maxHearts: 5, lastDaily: '2026-01-02' },
      progress: { '15043': { knowledge: { 'opium-war': { completed: true, stars: 2 } } } },
      wrongBook: { '15043': {
        'fp正常': { stem: '旧档错题甲', opts: opts4.slice(), ans: 'A', hint: '', box: 1, due: T + 86400000, wrongTimes: 2, createdAt: T },
        '脏键 带空格': { stem: '旧档错题乙', opts: opts4.slice(), ans: 'B', hint: '提示乙', box: 0, due: T + 172800000, wrongTimes: 1, createdAt: T }
      } },
      reviewSched: { '15043': { 'fp复习': { stem: '旧档复习丙', opts: opts4.slice(), ans: 'C', hint: '', box: 2, due: T + 259200000, okTimes: 3, firstOkAt: T } } },
      qflags: { '15043|fp存疑': { at: T, raw: '旧档存疑题干' }, '脏键||双竖线': { at: T, raw: '脏键原始' } },
      cardSRS: { '15043|fp背卡': { box: 2, due: T + 345600000 } },
      qStats: { '15043': { 'fp统计': { t: 5, c: 3, lastAt: T } } },
      nodeStats: { '15043': { 'knowledge': { 'opium-war': { c: 2, t: 3 } } } },
      dailyLog: { '2026-01-02': { n: 5, c: 3, w: 1 } },
      examLog: [], achievements: [], planLog: {}, importBank: {},
      stats: { correct: 10, total: 20, quizzesDone: 2, writesDone: 1 },
      savedSession: null, savedSessions: {}
    };
  };
  // 规范序列化（键名排序）⇒ 比较「内容」而非「键序」
  const walk = function (x) {
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') { const o = {}; Object.keys(x).sort().forEach(k => { o[k] = walk(x[k]); }); return o; }
    return x;
  };
  const canon = (v) => JSON.stringify(walk(v));
  const pick = (obj, keys) => { const o = {}; keys.forEach(k => { if (obj && Object.prototype.hasOwnProperty.call(obj, k)) o[k] = obj[k]; }); return o; };
  // 五类学习数据的「键集合 + 每键的值」快照
  const table = (d, name) => {
    const t = d && d[name];
    if (!t || typeof t !== 'object') return null;
    const keys = Object.keys(t).sort();
    return { keys, vals: keys.map(k => k + '=' + canon(t[k])) };
  };
  window.__s2 = { T, fixture, canon, pick, table, now };
}

(async () => {
  const { browser, page, errors } = await launchTarget();

  // 注入固定时钟（不依赖真实时钟）
  await page.evaluate((now) => {
    if (window.ShixiCore && window.ShixiCore.Clock) window.ShixiCore.Clock.setNow(now);
  }, FIXED_NOW);
  await page.evaluate(setupS2, FIXED_NOW);

  // ============ A. 迁移幂等 ============
  // 变异让它红：迁移里改成「每次都重置 d.eventSeq / d.events」⇒ s1 !== s2；
  //             或把 step 2 删掉 ⇒ 下面的非空转守卫（events/eventSeq 必须被新增）红。
  const a = await page.evaluate(() => {
    const d = window.__s2.fixture();
    const before = JSON.stringify(d);
    const r1 = applySchemaMigrations(d, 1);           // v1 → v2
    const s1 = JSON.stringify(d);
    const seq1 = d.eventSeq;
    const ev1 = Array.isArray(d.events) ? d.events.length : -1;
    const r2 = applySchemaMigrations(d, 1);           // 再迁一次（幂等检验：同一实现连跑两次）
    const s2 = JSON.stringify(d);
    const seq2 = d.eventSeq;
    return {
      changed1: r1.changed, from1: r1.from, to1: r1.to,
      changed2: r2.changed,
      idempotent: s1 === s2,
      grew: s1 !== before,
      seqSame: seq1 === seq2, seq1, seq2,
      evLen1: ev1,
      eventsIsArray: Array.isArray(d.events),
      eventSeqType: typeof d.eventSeq
    };
  });
  check('A1 迁移幂等：同一份档连跑两次迁移结果逐字相同', a.idempotent === true, JSON.stringify(a));
  check('A2 迁移幂等：第二次迁移不改动 eventSeq', a.seqSame === true, JSON.stringify(a));
  check('A3 非空转守卫：迁移确实新增了 events 数组', a.eventsIsArray === true, JSON.stringify(a));
  check('A4 非空转守卫：迁移确实新增了 eventSeq 数字', a.eventSeqType === 'number', JSON.stringify(a));
  check('A5 迁移注册表从给定的 v1 起跑并标记为已变更', a.from1 === 1 && a.changed1 === true, JSON.stringify(a));
  check('A6 迁移后数据确实变了（防「实现空转」假绿）', a.grew === true, JSON.stringify(a));

  // ============ B. 只增不删 ============
  // 变异让它红：迁移里加 d.wrongBook = {} / delete d.qflags[k] / d.qStats['15043']['fp统计'].c = 0 ⇒ 本段红。
  const b = await page.evaluate(() => {
    const names = ['wrongBook', 'reviewSched', 'qflags', 'cardSRS', 'qStats'];
    const d = window.__s2.fixture();
    const before = {}; names.forEach(n => { before[n] = window.__s2.table(d, n); });
    const userKeysBefore = Object.keys(d.user).sort();
    const userBefore = window.__s2.canon(d.user);
    const progressBefore = window.__s2.canon(d.progress);
    const nodeStatsBefore = window.__s2.canon(d.nodeStats);
    const topBefore = Object.keys(d).sort();
    applySchemaMigrations(d, 1);
    const after = {}; names.forEach(n => { after[n] = window.__s2.table(d, n); });
    const out = { tables: {} };
    names.forEach(n => {
      const b4 = before[n], af = after[n];
      out.tables[n] = {
        existed: !!b4 && !!af,
        keysSame: !!b4 && !!af && b4.keys.join('|') === af.keys.join('|'),
        valsSame: !!b4 && !!af && b4.vals.join('||') === af.vals.join('||'),
        beforeKeys: b4 ? b4.keys.join(',') : null,
        afterKeys: af ? af.keys.join(',') : null
      };
    });
    return {
      tables: out.tables,
      userExistingKept: window.__s2.canon(window.__s2.pick(d.user, userKeysBefore)) === userBefore,
      userKeysBefore,
      progressSame: window.__s2.canon(d.progress) === progressBefore,
      nodeStatsSame: window.__s2.canon(d.nodeStats) === nodeStatsBefore,
      noTopLevelDeleted: topBefore.every(k => Object.prototype.hasOwnProperty.call(d, k)),
      topBefore
    };
  });
  ['wrongBook', 'reviewSched', 'qflags', 'cardSRS', 'qStats'].forEach(n => {
    const t = b.tables[n];
    check('B ' + n + '：迁移前后键集合逐条相等',
      t.existed === true && t.keysSame === true, JSON.stringify(t));
    check('B ' + n + '：迁移前后每条值内容逐条相等',
      t.existed === true && t.valsSame === true, JSON.stringify(t));
  });
  check('B user：既有字段逐字不变（允许新增字段）', b.userExistingKept === true, JSON.stringify({ keys: b.userKeysBefore }));
  check('B progress：迁移前后逐字不变', b.progressSame === true, '');
  check('B nodeStats：迁移前后逐字不变', b.nodeStatsSame === true, '');
  check('B 顶层：迁移未删除任何既有顶层键', b.noTopLevelDeleted === true, JSON.stringify(b.topBefore));

  // ============ C. 回滚逐字一致 ============
  // 变异让它红：回退配方改存整档快照但回滚时不还原 / 只删配方不删迁移新增的字段 ⇒ 本段红；
  //             或把「先写配方再迁移」的顺序颠倒（配方里已是新格式）⇒ 回滚后不等于迁移前 ⇒ 红。
  const cSetup = await page.evaluate(() => {
    // 布置成「一台还在 v1 的机器」：运行期标记 = v1，无回退配方，无身份键。
    const d = window.__s2.fixture();
    const before = JSON.stringify(d);
    try { localStorage.setItem('zk_quiz_schema_v1', '1'); } catch (e) {}
    try { localStorage.removeItem('zk_quiz_schema_v2_rollback'); } catch (e) {}
    try { localStorage.removeItem('zk_quiz_device_v1'); } catch (e) {}
    try { localStorage.setItem(Store.KEY, before); } catch (e) {}
    Store.data = JSON.parse(before);
    const hasApi = typeof Store.rollbackToV1 === 'function';
    if (!hasApi) return { hasApi: false, before };
    const r = Store._applyMigrations();          // 契约：先写回退配方，再执行迁移
    return {
      hasApi: true, before,
      changed: !!(r && r.changed),
      afterMigrate: JSON.stringify(Store.data),
      recipe: localStorage.getItem('zk_quiz_schema_v2_rollback'),
      recipeExists: localStorage.getItem('zk_quiz_schema_v2_rollback') !== null
    };
  });
  check('C0 契约落地：Store.rollbackToV1 存在', cSetup.hasApi === true, 'rollbackToV1=' + typeof cSetup.hasApi);
  let c = cSetup;
  if (cSetup.hasApi) {
    let cRoll;
    try {
      cRoll = await page.evaluate(() => {
        const ok = Store.rollbackToV1();
        return {
          ok,
          mem: JSON.stringify(Store.data),
          disk: localStorage.getItem(Store.KEY),
          recipeStill: localStorage.getItem('zk_quiz_schema_v2_rollback'),
          schemaVer: typeof Store.schemaVersion === 'function' ? Store.schemaVersion() : null
        };
      });
    } catch (e) {
      // 实现若在回滚里自行 location.reload() ⇒ 上下文销毁；重载后重读一次盘上态。
      await page.waitForTimeout(900);
      cRoll = await page.evaluate(() => ({
        ok: null, reloaded: true,
        mem: JSON.stringify(Store.data),
        disk: localStorage.getItem(Store.KEY),
        recipeStill: localStorage.getItem('zk_quiz_schema_v2_rollback'),
        schemaVer: typeof Store.schemaVersion === 'function' ? Store.schemaVersion() : null
      }));
    }
    c = Object.assign({}, cSetup, cRoll);
  }
  if (cSetup.hasApi) {
    const beforeCanon = await page.evaluate((s) => {
      const walk = (x) => {
        if (Array.isArray(x)) return x.map(walk);
        if (x && typeof x === 'object') { const o = {}; Object.keys(x).sort().forEach(k => { o[k] = walk(x[k]); }); return o; }
        return x;
      };
      return JSON.stringify(walk(JSON.parse(s)));
    }, cSetup.before);
    const canonOf = (s) => {
      if (!s) return null;
      try {
        const walk = (x) => {
          if (Array.isArray(x)) return x.map(walk);
          if (x && typeof x === 'object') { const o = {}; Object.keys(x).sort().forEach(k => { o[k] = walk(x[k]); }); return o; }
          return x;
        };
        return JSON.stringify(walk(JSON.parse(s)));
      } catch (e) { return null; }
    };
    const memCanon = canonOf(c.mem);
    const diskCanon = canonOf(c.disk);
    check('C1 回滚返回 true（已按配方回退）', c.ok === true, JSON.stringify({ ok: c.ok, reloaded: c.reloaded || false }));
    check('C2 回滚后数据与迁移前逐字相同（内存态或盘上态）',
      memCanon === beforeCanon || diskCanon === beforeCanon,
      JSON.stringify({ memMatch: memCanon === beforeCanon, diskMatch: diskCanon === beforeCanon }));
    check('C3 回滚后回退配方已删除（不可重复回滚）', c.recipeStill === null, JSON.stringify({ recipeStill: c.recipeStill }));
    check('C4 回滚后运行期 schema 版本回到 1', c.schemaVer === 1, JSON.stringify({ schemaVer: c.schemaVer }));
  }

  // ============ E. 身份稳定性（迁移 → 回滚 → 再迁移 后不变）============
  // 变异让它红：把 deviceId 存进 Store.data（随回滚一起被删）/ 回滚时连带删身份键 ⇒ 本段红。
  const e = await page.evaluate(() => {
    const api = {
      deviceId: typeof Store.deviceId === 'function',
      archiveId: typeof Store.archiveId === 'function',
      rollback: typeof Store.rollbackToV1 === 'function'
    };
    if (!api.deviceId) return { api, skipped: true };
    const id1 = Store.deviceId();
    const id1again = Store.deviceId();
    const aid1 = Store.archiveId();
    const aid1again = Store.archiveId();
    // 迁移 → 回滚 → 再迁移
    try { localStorage.setItem('zk_quiz_schema_v1', '1'); } catch (e) {}
    try { localStorage.removeItem('zk_quiz_schema_v2_rollback'); } catch (e) {}
    Store.data = window.__s2.fixture();
    let migErr = null, rbErr = null;
    try { Store._applyMigrations(); } catch (e) { migErr = String(e); }
    try { if (api.rollback) Store.rollbackToV1(); } catch (e) { rbErr = String(e); }
    try { Store._applyMigrations(); } catch (e) {}
    const id2 = Store.deviceId();
    const aid2 = Store.archiveId();
    const deviceKey = (typeof DEVICE_KEY !== 'undefined' && DEVICE_KEY) ? DEVICE_KEY : 'zk_quiz_device_v1';
    const deviceRaw = localStorage.getItem(deviceKey);
    const mainRaw = localStorage.getItem(Store.KEY);
    const dataJson = JSON.stringify(Store.data);
    return {
      api, skipped: false, migErr, rbErr,
      id1, id1again, aid1, aid1again, id2, aid2,
      deviceRaw, deviceInMain: !!(mainRaw && id1 && mainRaw.indexOf(id1) >= 0),
      dataHasDeviceId: dataJson.indexOf('deviceId') >= 0,
      dataHasArchiveId: dataJson.indexOf('archiveId') >= 0
    };
  });
  check('E0 契约落地：Store.deviceId / archiveId 存在', e.skipped !== true && e.api.deviceId === true && e.api.archiveId === true,
    JSON.stringify(e.api));
  if (e.skipped !== true) {
    check('E1 deviceId 返回非空字符串', typeof e.id1 === 'string' && e.id1.length > 0, JSON.stringify({ id1: e.id1 }));
    check('E2 deviceId 多次调用返回同一个值', e.id1 === e.id1again, JSON.stringify({ id1: e.id1, again: e.id1again }));
    check('E3 archiveId 多次调用返回同一个值', e.aid1 === e.aid1again, JSON.stringify({ aid1: e.aid1, again: e.aid1again }));
    check('E4 迁移 → 回滚 → 再迁移之后 deviceId 不变', e.id1 === e.id2, JSON.stringify({ id1: e.id1, id2: e.id2, migErr: e.migErr, rbErr: e.rbErr }));
    check('E5 迁移 → 回滚 → 再迁移之后 archiveId 不变', e.aid1 === e.aid2, JSON.stringify({ aid1: e.aid1, aid2: e.aid2 }));
    check('E6 身份值不出现在主档存档里（独立键范式）', e.deviceInMain === false, JSON.stringify({ deviceInMain: e.deviceInMain }));
    check('E7 身份字段不进 Store.data（独立键范式）', e.dataHasDeviceId === false && e.dataHasArchiveId === false,
      JSON.stringify({ dataHasDeviceId: e.dataHasDeviceId, dataHasArchiveId: e.dataHasArchiveId }));
    check('E8 身份已持久化到独立键', typeof e.deviceRaw === 'string' && e.deviceRaw.length > 0, JSON.stringify({ deviceRaw: e.deviceRaw }));
  }

  // ============ F. 配方不撑爆配额（配方 ≠ 整档快照）============
  // 变异让它红：回退配方改存整档 JSON（含错题 stem / qflags raw / qStats 键）⇒ 本段红。
  const f = await page.evaluate(() => {
    try { localStorage.setItem('zk_quiz_schema_v1', '1'); } catch (e) {}
    try { localStorage.removeItem('zk_quiz_schema_v2_rollback'); } catch (e) {}
    const d = window.__s2.fixture();
    const archive = JSON.stringify(d);
    Store.data = JSON.parse(archive);
    try { Store._applyMigrations(); } catch (e) {}
    const raw = localStorage.getItem('zk_quiz_schema_v2_rollback');
    let parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
    return { archiveLen: archive.length, rawLen: raw === null ? -1 : raw.length, raw, parsed };
  });
  check('F1 迁移前已写下回退配方（独立键）', f.raw !== null, JSON.stringify({ rawLen: f.rawLen }));
  check('F2 配方不含错题条目的 stem 文本', f.raw === null ? false : f.raw.indexOf('旧档错题甲') < 0, JSON.stringify({ rawLen: f.rawLen }));
  check('F3 配方不含存疑标记的 raw 文本', f.raw === null ? false : f.raw.indexOf('脏键原始') < 0, JSON.stringify({ rawLen: f.rawLen }));
  check('F4 配方不含学习数据的键名（fp统计）', f.raw === null ? false : f.raw.indexOf('fp统计') < 0, JSON.stringify({ rawLen: f.rawLen }));
  check('F5 配方体积远小于整档（不是整档快照）', f.rawLen >= 0 && f.rawLen * 2 < f.archiveLen,
    JSON.stringify({ rawLen: f.rawLen, archiveLen: f.archiveLen }));
  check('F6 配方是结构化对象（可解析）', f.parsed !== null && typeof f.parsed === 'object', JSON.stringify({ parsed: f.parsed }));

  // ============ 变异对照（证明 A/B 断言不是恒真）============
  // 空注册表 ⇒ 迁移零改动 ⇒ 说明 A/B 的「新增 events/eventSeq」确实来自 v2 步，而不是恒真。
  const mut = await page.evaluate(() => {
    const d = window.__s2.fixture();
    const before = JSON.stringify(d);
    applySchemaMigrations(d, 1, {});    // ← 变异：把注册表换成空表
    return { unchanged: JSON.stringify(d) === before, events: typeof d.events, seq: typeof d.eventSeq };
  });
  check('G1 变异对照：空注册表时迁移零改动（证明 A/B 断言非恒真）',
    mut.unchanged === true && mut.events === 'undefined' && mut.seq === 'undefined', JSON.stringify(mut));

  // ============ D. 旧档可读（schema v1 老档，含脏键）============
  // 变异让它红：导入路径改成按**本机** SCHEMA_KEY 起跑（旧档被当 v2 跳过迁移）⇒ D4 红；
  //             或导入时把旧档内容整档丢弃（用户数据不丢）⇒ 本段红。
  const dpage = await openTarget(browser, { errs: errors, tag: 'd', settleMs: 700 });
  await dpage.evaluate(setupS2, FIXED_NOW);
  await dpage.evaluate((now) => {
    if (window.ShixiCore && window.ShixiCore.Clock) window.ShixiCore.Clock.setNow(now);
  }, FIXED_NOW);
  await dpage.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await dpage.waitForTimeout(300);
  const dbuf = await dpage.evaluate(() => JSON.stringify({
    _meta: { v: '3.120.0', schema: 1, at: Date.parse('2026-01-02T10:00:00+08:00'), counts: { dailyLogDays: 1, wrongTotal: 2, reviewTotal: 1, cardSRSTotal: 1, examLogLen: 0, lastActive: '2026-01-02' } },
    data: window.__s2.fixture()
  }));
  await dpage.setInputFiles('#progress-file', { name: 'legacy-v1-dirty.json', mimeType: 'application/json', buffer: Buffer.from(dbuf, 'utf8') });
  await dpage.waitForTimeout(900);
  const dres = await dpage.evaluate(() => {
    const wb = (Store.data.wrongBook || {})['15043'] || {};
    const rs = (Store.data.reviewSched || {})['15043'] || {};
    const cs = (Store.data.cardSRS || {})['15043|fp背卡'] || null;
    const qs = ((Store.data.qStats || {})['15043'] || {})['fp统计'] || null;
    return {
      xp: Store.data.user.xp,
      daily: (Store.data.dailyLog || {})['2026-01-02'] || null,
      wbA: wb['fp正常'] || null,
      wbDirty: wb['脏键 带空格'] || null,
      rsR: rs['fp复习'] || null,
      flagDirty: (Store.data.qflags || {})['脏键||双竖线'] || null,
      flagNormal: (Store.data.qflags || {})['15043|fp存疑'] || null,
      cardS: cs,
      qStat: qs,
      progress: ((((Store.data.progress || {})['15043'] || {}).knowledge || {})['opium-war']) || null,
      schemaMarker: localStorage.getItem('zk_quiz_schema_v1'),
      curVersion: DATA_SCHEMA_VERSION,
      eventsIsArray: Array.isArray(Store.data.events),
      eventSeqType: typeof Store.data.eventSeq
    };
  });
  await dpage.close();
  check('D1 schema v1 老档（含脏键）导入成功', dres.xp >= 4321, JSON.stringify({ xp: dres.xp }));
  check('D2 老档打卡日志保留', dres.daily && dres.daily.n === 5, JSON.stringify(dres.daily));
  check('D3 老档学习进度保留', dres.progress && dres.progress.completed === true, JSON.stringify(dres.progress));
  check('D4 老档错题本条目保留（含答案）',
    !!dres.wbA && dres.wbA.ans === 'A' && !!dres.wbDirty && dres.wbDirty.ans === 'B' && dres.wbDirty.stem === '旧档错题乙',
    JSON.stringify({ wbA: dres.wbA, wbDirty: dres.wbDirty }));
  check('D5 老档复习排期条目保留', !!dres.rsR && dres.rsR.ans === 'C', JSON.stringify(dres.rsR));
  check('D6 老档存疑标记（含脏键）保留',
    !!dres.flagDirty && dres.flagDirty.raw === '脏键原始' && !!dres.flagNormal && dres.flagNormal.raw === '旧档存疑题干',
    JSON.stringify({ flagDirty: dres.flagDirty, flagNormal: dres.flagNormal }));
  check('D7 老档背卡 SRS 条目保留', !!dres.cardS && dres.cardS.box === 2, JSON.stringify(dres.cardS));
  check('D8 老档每题统计保留', !!dres.qStat && dres.qStat.t === 5 && dres.qStat.c === 3, JSON.stringify(dres.qStat));
  check('D9 导入后运行期 schema 标记写回当前版本', dres.schemaMarker === String(dres.curVersion),
    JSON.stringify({ schemaMarker: dres.schemaMarker, curVersion: dres.curVersion }));
  check('D10 导入的旧档被迁移到当前 schema（events/eventSeq 存在）',
    dres.eventsIsArray === true && dres.eventSeqType === 'number', JSON.stringify(dres));

  // ============ H/I/J. 盲审补盲区：v0 老档回退 / 回退后重新加载 / 标记与盘上一致 ============
  // 盲审（v4.0 · B1）指出：原套件只覆盖「v1 档回退」；**v0 存量老档**路径、**回退后重新加载**、
  //   以及「标记=2 但盘上数据缺 v2 字段」这三条路径一条都没测 ⇒ 本段补上。
  // ⚠️ 变异让它红：
  //   H3 ⇒ 把 SCHEMA_MIGRATIONS[1] 改成不补 darkMode/examDay ⇒ 回退后字段仍在 ⇒ 红；
  //   H4 ⇒ 把 rollbackToV1 的标记写成 DATA_SCHEMA_VERSION-1 ⇒ 标记与形态不一致 ⇒ 红；
  //   J1 ⇒ 把 _applyMigrations 改成「先推标记后落数据」⇒ 盘上缺 events ⇒ 红；
  //   I2 ⇒ 把回退改成保留 events ⇒ 重新加载后 events 缺失 ⇒ 红。
  // ⚠️ 用 `Store.load()` 代替整页 reload：load 正是冷启动的迁移入口（init → Store.load），
  //   语义等价且不重渲染（避免测试页重渲染产生与被测无关的 console error）。
  await page.evaluate(() => {
    localStorage.removeItem('zk_quiz_schema_v1');
    localStorage.setItem('zk_quiz_app_v1', JSON.stringify(window.__s2.fixture()));
  });
  await page.evaluate(() => { Store.load(); });
  const hj1 = await page.evaluate(() => {
    const disk = JSON.parse(localStorage.getItem('zk_quiz_app_v1') || '{}');
    const pre = window.__s2.fixture();
    return {
      marker: localStorage.getItem('zk_quiz_schema_v1'),
      memEvents: Array.isArray(Store.data.events),
      memSeq: ('eventSeq' in Store.data),
      diskEvents: Array.isArray(disk.events),
      diskSeq: ('eventSeq' in disk),
      hasRecipe: Store.hasRollbackRecipe(),
      xp: (Store.data.user || {}).xp,
      wbPre: Object.keys((pre.wrongBook || {})['15043'] || {}).sort().join('|'),
      wbNow: Object.keys(((Store.data.wrongBook || {})['15043']) || {}).sort().join('|')
    };
  });
  check('H1 v0 存量老档（无 schema 标记）加载后被迁移到 schema 2（标记=2 + events 存在）',
    hj1.marker === '2' && hj1.memEvents && hj1.memSeq, JSON.stringify(hj1));
  check('J1 标记=2 ⇒ 盘上数据也已含 v2 字段（版本标记不领先于数据）',
    hj1.diskEvents && hj1.diskSeq, JSON.stringify(hj1));
  check('H1b 迁移写了回退配方（可回退能力存在）', hj1.hasRecipe === true, JSON.stringify(hj1));
  check('H5 迁移未增删错题本条目（键集合不变）', hj1.wbNow === hj1.wbPre, JSON.stringify(hj1));

  await page.evaluate(() => { Store.rollbackToV1(); });
  const hj2 = await page.evaluate(() => {
    const disk = JSON.parse(localStorage.getItem('zk_quiz_app_v1') || '{}');
    const u = Store.data.user || {};
    return {
      marker: localStorage.getItem('zk_quiz_schema_v1'),
      memEvents: ('events' in Store.data),
      memSeq: ('eventSeq' in Store.data),
      diskEvents: ('events' in disk),
      diskSeq: ('eventSeq' in disk),
      darkMode: ('darkMode' in u),
      examDay: ('examDay' in u),
      hasRecipe: Store.hasRollbackRecipe(),
      xp: u.xp,
      wbNow: Object.keys(((Store.data.wrongBook || {})['15043']) || {}).sort().join('|')
    };
  });
  check('H2 回退后本次迁移新增的字段被删除（events / eventSeq）',
    hj2.memEvents === false && hj2.memSeq === false, JSON.stringify(hj2));
  check('H3 回退后 v0 老档连 v1 步补的字段也被还原（darkMode / examDay）⇒ 与迁移前逐字相同',
    hj2.darkMode === false && hj2.examDay === false, JSON.stringify(hj2));
  check('H4 回退后运行期标记 = 迁移起点（0）⇒ 标记与实际形态一致', hj2.marker === '0', JSON.stringify(hj2));
  check('H5b 回退后错题本条目键集合不变（回退不删用户数据）', hj2.wbNow === hj1.wbPre, JSON.stringify(hj2));
  check('H6 回退后配方被消费（不能反复回退同一份配方）', hj2.hasRecipe === false, JSON.stringify(hj2));
  check('J2 回退后盘上数据也不含 v2 字段 ⇒ 标记与盘上一致',
    hj2.diskEvents === false && hj2.diskSeq === false, JSON.stringify(hj2));
  check('H7 回退后用户学习数据仍在（xp 未丢）', hj2.xp === 4321, JSON.stringify(hj2));

  // 回退后再走一次 load（= 下次冷启动）⇒ 自动重新升级（自动迁移语义）
  await page.evaluate(() => { Store.load(); });
  const hj3 = await page.evaluate(() => {
    const disk = JSON.parse(localStorage.getItem('zk_quiz_app_v1') || '{}');
    return {
      marker: localStorage.getItem('zk_quiz_schema_v1'),
      memEvents: Array.isArray(Store.data.events),
      diskEvents: Array.isArray(disk.events),
      diskSeq: ('eventSeq' in disk),
      xp: (Store.data.user || {}).xp
    };
  });
  check('I1 回退后再次加载 ⇒ 自动重新升级到 schema 2（自动迁移语义，非回退失效）',
    hj3.marker === '2' && hj3.memEvents, JSON.stringify(hj3));
  check('I2 重新升级后内存与盘上都有 v2 字段（无「标记=2 但盘上缺字段」的不一致态）',
    hj3.diskEvents && hj3.diskSeq, JSON.stringify(hj3));
  check('I3 多轮迁移/回退后用户学习数据完好', hj3.xp === 4321, JSON.stringify(hj3));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\nschema 2.0 测试: ' + (bad.length ? 'FAIL' : 'PASS') + '（共 ' + results.length + ' 项，失败 ' + bad.length + ' 项）');
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('schema2 测试崩溃:', e); process.exit(1); });
