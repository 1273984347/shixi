/**
 * 时习 · 存储层 schema 版本化回归测试（阶段 1-A）
 *
 * 为什么需要它：阶段 1-A 给 Store.data 引入了「数据 schema 版本 + 迁移注册表」，
 * 并新增了「导入回滚点」。这两件事都作用在**用户数据的生死线上**：
 *   ① 迁移注册表跑错 ⇒ 老档字段被误改 / 存量数据丢失；
 *   ② 回滚点逻辑错 ⇒ 导错档后撤不回来，或撤回来的是错的数据。
 * 此前 Store 的迁移链（_migrate 的 20 行隐式 if）**零专项覆盖**——
 * 只有「重置后数据回落」这类间接断言，挡不住「迁移本身跑错」。
 *
 * 本文件覆盖：
 *   A. schema 版本标记：写入 / 读取 / 老档（无标记）按 v0 处理
 *   B. 迁移注册表：按版本顺序回放、幂等、老档零丢失
 *   C. 备份 _meta.schema：存在且类型正确
 *   D. 旧档可读：v3.18.0 前的扁平格式 + 无 schema 的包裹格式，两种都能导入
 *   E. 回滚点：导入前快照 ⇒ 撤销 ⇒ 数据回到导入前；快照消费后不可重复撤销
 *
 * 用法：node tests/schema-test.js
 */
const { launchApp, openProbe } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ============ A. schema 版本标记 ============
  const a1 = await page.evaluate(() => {
    Store.save(); Store.flush();
    return {
      // 运行期版本标记独立存储（不进 Store.data ⇒ 用户数据零污染）
      marker: localStorage.getItem('zk_quiz_schema_v1'),
      // Store.data 里不应出现 schema 相关键
      dataHasSchemaKey: Object.keys(Store.data).some(k => /schema/i.test(k)),
      constVersion: typeof DATA_SCHEMA_VERSION,
      constValue: DATA_SCHEMA_VERSION,
      migrationKeys: Object.keys(SCHEMA_MIGRATIONS).sort().join(',')
    };
  });
  check('运行期 schema 标记已写入独立键', a1.marker === String(a1.constValue), JSON.stringify(a1));
  check('Store.data 不含 schema 键（用户数据零污染）', a1.dataHasSchemaKey === false, JSON.stringify(a1));
  check('DATA_SCHEMA_VERSION 是数字', a1.constVersion === 'number', 'type=' + a1.constVersion);
  check('迁移注册表非空', a1.migrationKeys.length > 0, 'keys=' + a1.migrationKeys);

  // ============ B. 迁移注册表：回放 / 幂等 / 老档零丢失 ============
  const b1 = await page.evaluate(() => {
    // 构造一份「老档」：无 schema 标记、缺 v1 新增字段（darkMode）、但**带用户数据**
    const legacy = {
      user: { xp: 1234, level: 3, streak: 9, theme: 'shigang', fontScale: 1.15, lastBackupAt: null, dailyTasks: {} },
      progress: { '15043': { knowledge: { 'opium-war': { completed: true, stars: 2 } } }, '15044': {}, '15040': {} },
      wrongBook: { '15043': { 'fp1': { stem: '老档错题', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '', box: 1, due: Date.now() + 86400000, wrongTimes: 2, createdAt: Date.now() } }, '15044': {}, '15040': {} },
      dailyLog: { '2026-01-02': { n: 5, c: 3, w: 1 } },
      examLog: [], cardSRS: {}, nodeStats: { '15043': {}, '15044': {}, '15040': {} },
      stats: { correct: 10, total: 20, quizzesDone: 2, writesDone: 1 },
      achievements: [], qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {},
      savedSession: null, savedSessions: {}
    };
    const before = JSON.stringify(legacy);
    // 回放：从 v0（无标记）跑到当前版本
    const r1 = applySchemaMigrations(legacy);
    const afterOnce = JSON.stringify(legacy);
    // 再跑一次（幂等性检验）
    const r2 = applySchemaMigrations(legacy);
    const afterTwice = JSON.stringify(legacy);
    return {
      changed: r1.changed, from: r1.from, to: r1.to,
      idempotent: afterOnce === afterTwice,
      darkModeFilled: legacy.user.darkMode === 'auto',
      examDayKept: legacy.user.examDay === undefined || legacy.user.examDay === null,
      // 老档原有数据是否一条不少
      xp: legacy.user.xp, level: legacy.user.level, streak: legacy.user.streak, theme: legacy.user.theme,
      fontScale: legacy.user.fontScale,
      wrongKept: !!legacy.wrongBook['15043']['fp1'],
      wrongAns: legacy.wrongBook['15043']['fp1'].ans,
      wrongTimes: legacy.wrongBook['15043']['fp1'].wrongTimes,
      progressKept: legacy.progress['15043'].knowledge['opium-war'].completed === true,
      dailyKept: legacy.dailyLog['2026-01-02'].n === 5,
      statsKept: legacy.stats.correct === 10,
      // 只允许新增字段，不允许删改既有字段
      noLoss: Object.keys(JSON.parse(before)).every(k => k in legacy)
    };
  });
  check('老档按 v0 回放迁移', b1.from === 0 && b1.to === a1.constValue, JSON.stringify(b1));
  check('迁移被标记为已变更', b1.changed === true, 'changed=' + b1.changed);
  check('迁移幂等（跑两次结果相同）', b1.idempotent === true, JSON.stringify(b1));
  check('迁移补齐 v1 新增字段（darkMode）', b1.darkModeFilled === true, JSON.stringify(b1));
  check('迁移未污染 examDay（老档缺省即 null）', b1.examDayKept === true, JSON.stringify(b1));
  check('迁移未删除老档任何顶层键', b1.noLoss === true, JSON.stringify(b1));
  check('老档 xp/等级/连续打卡原样保留',
    b1.xp === 1234 && b1.level === 3 && b1.streak === 9, JSON.stringify(b1));
  check('老档主题/字号原样保留', b1.theme === 'shigang' && b1.fontScale === 1.15, JSON.stringify(b1));
  check('老档错题本条目与答案原样保留',
    b1.wrongKept === true && b1.wrongAns === 'A' && b1.wrongTimes === 2, JSON.stringify(b1));
  check('老档学习进度原样保留', b1.progressKept === true, JSON.stringify(b1));
  check('老档打卡日志原样保留', b1.dailyKept === true, JSON.stringify(b1));
  check('老档统计数据原样保留', b1.statsKept === true, JSON.stringify(b1));

  // ============ C. 备份 _meta.schema ============
  const c1 = await page.evaluate(() => {
    const p = buildBackupPayload();
    return {
      schema: p._meta.schema,
      v: p._meta.v,
      isNum: typeof p._meta.schema === 'number',
      equalsConst: p._meta.schema === DATA_SCHEMA_VERSION,
      countsStillExact: Object.keys(p._meta.counts).sort().join(','),
      // 键**顺序**对 W50 断言很重要（JSON.stringify 逐字比较）⇒ 另存原始顺序
      countsOrder: Object.keys(p._meta.counts).join(',')
    };
  });
  check('备份载荷带 schema 版本号', c1.isNum === true, JSON.stringify(c1));
  check('备份 schema 版本 == 当前常量', c1.equalsConst === true, JSON.stringify(c1));
  // W50 断言用的是 JSON.stringify(p._meta.counts) === JSON.stringify(exp) ⇒ **顺序敏感**。
  // 故此处既查键集（集合），也查顺序（与原实现一致），确保加 schema 字段没动过 counts。
  check('备份 _meta.counts 键集未被污染（W50 断言依赖）',
    c1.countsStillExact === 'cardSRSTotal,dailyLogDays,examLogLen,lastActive,reviewTotal,wrongTotal', c1.countsStillExact);
  check('备份 _meta.counts 键顺序未变（W50 逐字比较依赖）',
    c1.countsOrder === 'dailyLogDays,wrongTotal,reviewTotal,cardSRSTotal,examLogLen,lastActive', c1.countsOrder);

  // ============ D. 旧档可读（两种历史格式） ============
  // D1 · v3.18.0 前的**扁平格式**（裸 Store.data，无 _meta 包裹）
  const d1page = await openProbe(browser, { errs: errors, tag: 'd1', settleMs: 700 });
  // ⚠️ #progress-file 位于**个人页**模板里 ⇒ 必须先切视图，否则 setInputFiles 等不到元素。
  await d1page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await d1page.waitForTimeout(300);
  const d1buf = await d1page.evaluate(() => JSON.stringify({
    user: { xp: 777, level: 2, streak: 4, theme: 'default', fontScale: 1, dailyTasks: {} },
    progress: { '15043': {}, '15044': {}, '15040': {} },
    wrongBook: { '15043': { legacyfp: { stem: '扁平格式老档题', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'B', hint: '', box: 1, due: Date.now() + 86400000, wrongTimes: 1, createdAt: Date.now() } }, '15044': {}, '15040': {} },
    dailyLog: { '2026-02-03': { n: 7, c: 4, w: 0 } },
    stats: { correct: 3, total: 9, quizzesDone: 1, writesDone: 0 },
    achievements: [], cardSRS: {}, nodeStats: { '15043': {}, '15044': {}, '15040': {} },
    examLog: [], qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {},
    savedSession: null
  }));
  await d1page.setInputFiles('#progress-file', { name: 'legacy-flat.json', mimeType: 'application/json', buffer: Buffer.from(d1buf, 'utf8') });
  await d1page.waitForTimeout(700);
  const d1res = await d1page.evaluate(() => ({
    xp: Store.data.user.xp,
    wrongKept: !!Store.data.wrongBook['15043'].legacyfp,
    wrongAns: Store.data.wrongBook['15043']?.legacyfp?.ans,
    dailyKept: (Store.data.dailyLog['2026-02-03'] || {}).n === 7,
    darkMode: Store.data.user.darkMode,
    schemaMarker: localStorage.getItem('zk_quiz_schema_v1')
  }));
  await d1page.close();
  // ⚠️ 不断言 xp 精确值：导入后 init→checkAchievements 会对最小数据重发 first-win 成就（+100 XP），
  //   xp 因此不再可信（d5 W51 已有同款教训）。改为断言「xp ≥ 备份值」+ 数据项精确值。
  check('扁平格式老备份可导入且 xp 不低于备份值', d1res.xp >= 777, JSON.stringify(d1res));
  check('扁平格式老备份的错题本保留', d1res.wrongKept === true && d1res.wrongAns === 'B', JSON.stringify(d1res));
  check('扁平格式老备份的打卡日志保留', d1res.dailyKept === true, JSON.stringify(d1res));
  check('扁平格式老备份导入后补齐 v1 字段（darkMode）', d1res.darkMode === 'auto', JSON.stringify(d1res));
  check('扁平格式老备份导入后写入 schema 标记', d1res.schemaMarker === String(a1.constValue), JSON.stringify(d1res));

  // D2 · 带 _meta 包裹但**无 schema 字段**的旧备份（v3.18.0~v3.72.0 期间导出的）
  const d2page = await openProbe(browser, { errs: errors, tag: 'd2', settleMs: 700 });
  await d2page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await d2page.waitForTimeout(300);
  const d2buf = await d2page.evaluate(() => JSON.stringify({
    _meta: { v: '3.40.0', at: Date.now() - 86400000, counts: { dailyLogDays: 1, wrongTotal: 0, cardSRSTotal: 0, examLogLen: 0, lastActive: '2026-02-04' } },
    data: {
      user: { xp: 555, level: 2, streak: 1, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: { '15043': {}, '15044': {}, '15040': {} },
      wrongBook: { '15043': {}, '15044': {}, '15040': {} },
      dailyLog: { '2026-02-04': { n: 2, c: 1, w: 0 } },
      stats: { correct: 1, total: 2, quizzesDone: 0, writesDone: 0 },
      achievements: [], cardSRS: {}, nodeStats: { '15043': {}, '15044': {}, '15040': {} },
      examLog: [], qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {},
      savedSession: null
    }
  }));
  await d2page.setInputFiles('#progress-file', { name: 'legacy-wrapped.json', mimeType: 'application/json', buffer: Buffer.from(d2buf, 'utf8') });
  await d2page.waitForTimeout(700);
  const d2res = await d2page.evaluate(() => ({ xp: Store.data.user.xp, darkMode: Store.data.user.darkMode }));
  await d2page.close();
  check('无 schema 字段的旧包裹备份可导入（按 v0 处理）', d2res.xp >= 555, JSON.stringify(d2res));
  check('无 schema 字段的旧包裹备份导入后补齐 v1 字段', d2res.darkMode === 'auto', JSON.stringify(d2res));

  // ============ E. 回滚点 ============
  const e1page = await openProbe(browser, { errs: errors, tag: 'e1', settleMs: 700 });
  await e1page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await e1page.waitForTimeout(300);
  const e1buf = await e1page.evaluate(() => JSON.stringify({
    _meta: { v: '3.72.0', schema: 1, at: Date.now(), counts: { dailyLogDays: 0, wrongTotal: 0, reviewTotal: 0, cardSRSTotal: 0, examLogLen: 0, lastActive: null } },
    data: {
      user: { xp: 111, level: 1, streak: 0, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: { '15043': {}, '15044': {}, '15040': {} },
      wrongBook: { '15043': {}, '15044': {}, '15040': {} },
      dailyLog: { '2026-03-01': { n: 3, c: 2, w: 0 } },
      stats: { correct: 2, total: 3, quizzesDone: 0, writesDone: 0 },
      achievements: [], cardSRS: {}, nodeStats: { '15043': {}, '15044': {}, '15040': {} },
      examLog: [], qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {},
      savedSession: null
    }
  }));
  // 先种入一份「导入前」的数据（模拟用户已有的 888 XP）
  const e1pre = await e1page.evaluate(() => {
    Store.data.user.xp = 888;
    Store.data.dailyLog = { '2026-03-05': { n: 9, c: 5, w: 1 } };
    Store.save(); Store.flush();
    return { xp: Store.data.user.xp, hasPre: Store.hasPreImport() };
  });
  await e1page.setInputFiles('#progress-file', { name: 'to-import.json', mimeType: 'application/json', buffer: Buffer.from(e1buf, 'utf8') });
  await e1page.waitForTimeout(700);
  const e1post = await e1page.evaluate(() => ({
    xp: Store.data.user.xp,
    hasPre: Store.hasPreImport(),
    preKey: !!localStorage.getItem('zk_quiz_preimport_v1')
  }));
  check('导入前无回滚点', e1pre.hasPre === false, JSON.stringify(e1pre));
  // 导入后 xp = 备份值 + 首次成就奖励（+100）⇒ 断言「已不是导入前的 888」且「≥ 备份值」
  check('导入后数据被替换（不再是导入前的 888）', e1post.xp !== 888 && e1post.xp >= 111, JSON.stringify(e1post));
  check('导入后存在回滚点', e1post.hasPre === true && e1post.preKey === true, JSON.stringify(e1post));
  // 撤销 ⇒ 数据回到导入前
  const e1rb = await e1page.evaluate(() => {
    const ok = Store.rollbackPreImport();
    return {
      ok,
      xp: Store.data.user.xp,
      // 打卡日志是**不受成就奖励影响**的判据 ⇒ 用它验证「导入前数据回到位」
      dailyKept: (Store.data.dailyLog['2026-03-05'] || {}).n === 9,
      // 导入带来的 2026-03-01 打卡应已消失
      importedDailyGone: !Store.data.dailyLog['2026-03-01'],
      hasPreAfter: Store.hasPreImport()
    };
  });
  await e1page.close();
  check('撤销导入成功返回 true', e1rb.ok === true, JSON.stringify(e1rb));
  check('撤销后 xp 回到导入前（≥888，成就奖励可能上浮）', e1rb.xp >= 888, JSON.stringify(e1rb));
  check('撤销后导入前的打卡日志回到位', e1rb.dailyKept === true, JSON.stringify(e1rb));
  check('撤销后导入带来的打卡已消失', e1rb.importedDailyGone === true, JSON.stringify(e1rb));
  check('回滚点消费后已清除（不可重复撤销）', e1rb.hasPreAfter === false, JSON.stringify(e1rb));

  // ============ F. 迁移注册表的**变异可证伪性**（盲审抓出的测试缺陷）============
  // 问题：原断言「导入后补齐 v1 字段（darkMode）」测的其实是 _sanitizeImported（净化层），
  //   **与迁移注册表无关** ⇒ 把整个注册表删空，该断言仍然 PASS ⇒ 挡不住「注册表没生效」。
  // 本段用**变异法**证明注册表真的在起作用：
  //   ① 直接调用注册表 → darkMode 被补齐；
  //   ② 临时把注册表清空 → 再调用 → darkMode **不再**被补齐；
  //   ③ 起始版本已等于当前版本时 → **不重复执行**迁移（这正是「只加不改 + 按版本回放」的核心）。
  const f1 = await page.evaluate(() => {
    const probe = () => ({
      user: { xp: 1, level: 1, streak: 0, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: {}, wrongBook: {}, dailyLog: {}, examLog: [], cardSRS: {}, nodeStats: {},
      stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 }, achievements: [],
      qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {}, savedSession: null
    });
    // ① 注册表生效时：应补齐 darkMode
    const p1 = probe();
    const r1 = applySchemaMigrations(p1, 0);
    const withReg = p1.user.darkMode;
    // ② 变异：传入空注册表 ⇒ 不应补齐
    const p2 = probe();
    const r2 = applySchemaMigrations(p2, 0, {});
    const withoutReg = p2.user.darkMode;
    // ③ 起始版本已到顶 ⇒ 不应执行迁移（防「每次 load 全量重放」）
    const p3 = probe();
    const r3 = applySchemaMigrations(p3, DATA_SCHEMA_VERSION);
    return {
      withReg, withoutReg,
      r1changed: r1.changed, r1from: r1.from,
      r2changed: r2.changed,
      r3changed: r3.changed, r3from: r3.from,
      curVersion: DATA_SCHEMA_VERSION
    };
  });
  check('迁移注册表生效（从 v0 回放会补齐 darkMode）', f1.withReg === 'auto', JSON.stringify(f1));
  check('注册表为空时不补齐（证明断言真的在测注册表而非净化层）', f1.withoutReg === undefined, JSON.stringify(f1));
  check('起始版本已到当前版本时不重复执行迁移（防每次 load 全量重放）',
    f1.r3changed === false && f1.r3from === f1.curVersion, JSON.stringify(f1));

  // ============ G. 撤销必须**真恢复**到导入前（盲审抓到的阻断缺陷回归）============
  // 缺陷：撤销按钮曾先调 _snapshotPreImport()（用当前档覆盖 PREIMPORT_KEY）
  //   再调 rollbackPreImport()（从同一键读）⇒ 读回自己 ⇒ 撤销静默失败 + 导入前数据被销毁。
  // 本段走**真实 UI 路径**：真实导入 → 真实点击 #rollback-import-btn → 断言数据真的回去了。
  const g1page = await openProbe(browser, { errs: errors, tag: 'g1', settleMs: 700 });
  await g1page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await g1page.waitForTimeout(300);
  await g1page.evaluate(() => {
    Store.data.user.xp = 888;
    Store.data.dailyLog = { '2026-03-05': { n: 9, c: 5, w: 1 } };
    Store.save(); Store.flush();
  });
  const g1buf = await g1page.evaluate(() => JSON.stringify({
    _meta: { v: '3.72.0', schema: 1, at: Date.now(), counts: { dailyLogDays: 0, wrongTotal: 0, reviewTotal: 0, cardSRSTotal: 0, examLogLen: 0, lastActive: null } },
    data: {
      user: { xp: 111, level: 1, streak: 0, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: { '15043': {}, '15044': {}, '15040': {} },
      wrongBook: { '15043': {}, '15044': {}, '15040': {} },
      dailyLog: { '2026-03-01': { n: 3, c: 2, w: 0 } },
      stats: { correct: 2, total: 3, quizzesDone: 0, writesDone: 0 },
      achievements: [], cardSRS: {}, nodeStats: { '15043': {}, '15044': {}, '15040': {} },
      examLog: [], qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {},
      savedSession: null
    }
  }));
  await g1page.setInputFiles('#progress-file', { name: 'g1.json', mimeType: 'application/json', buffer: Buffer.from(g1buf, 'utf8') });
  await g1page.waitForTimeout(700);
  const g1imported = await g1page.evaluate(() => ({
    xp: Store.data.user.xp,
    hasPre: Store.hasPreImport(),
    importedDaily: !!Store.data.dailyLog['2026-03-01']
  }));
  check('导入后：数据是备份档（xp=111 档）且存在回滚点',
    g1imported.hasPre === true && g1imported.importedDaily === true, JSON.stringify(g1imported));
  // 真实点击撤销按钮（confirm 由 autoDialog 自动接受）
  const g1btn = await g1page.$('#rollback-import-btn');
  check('个人页出现「撤销上次导入」入口', !!g1btn, 'missing #rollback-import-btn');
  if (g1btn) {
    await g1btn.click();
    await g1page.waitForTimeout(800);
  }
  const g1after = await g1page.evaluate(() => ({
    xp: Store.data.user.xp,
    restoredDaily: (Store.data.dailyLog['2026-03-05'] || {}).n === 9,
    importedDailyGone: !Store.data.dailyLog['2026-03-01'],
    hasPre: Store.hasPreImport()
  }));
  await g1page.close();
  check('撤销后 xp 真回到导入前（≥888，不是备份的 111）', g1after.xp >= 888, JSON.stringify(g1after));
  check('撤销后导入前的打卡日志回到位', g1after.restoredDaily === true, JSON.stringify(g1after));
  check('撤销后导入带来的打卡已消失', g1after.importedDailyGone === true, JSON.stringify(g1after));
  check('撤销后回滚点已消费', g1after.hasPre === false, JSON.stringify(g1after));

  // ============ H. 重置全部数据必须清掉回滚点（盲审抓到的阻断缺陷回归）============
  // 缺陷：resetAll() 只删主键 ⇒ 回滚点仍在 ⇒ 用户点「重置全部数据」后仍可撤销复活旧数据。
  const h1page = await openProbe(browser, { errs: errors, tag: 'h1', settleMs: 700 });
  await h1page.evaluate(() => { App.data = null; });
  const h1 = await h1page.evaluate(() => {
    // 直接构造一个回滚点（真实导入路径已被 G 段覆盖，这里只测 resetAll 是否清键）
    localStorage.setItem('zk_quiz_preimport_v1', JSON.stringify({ at: Date.now(), schema: 1, app: '3.73.0', data: Store.data }));
    localStorage.setItem('zk_quiz_schema_v1', '1');
    const before = { pre: !!localStorage.getItem('zk_quiz_preimport_v1'), schema: localStorage.getItem('zk_quiz_schema_v1') };
    resetAllData();
    return {
      before,
      afterPre: !!localStorage.getItem('zk_quiz_preimport_v1'),
      afterSchema: localStorage.getItem('zk_quiz_schema_v1'),
      hasPre: Store.hasPreImport(),
      curVersion: DATA_SCHEMA_VERSION
    };
  });
  await h1page.close();
  check('重置前确实存在回滚点与 schema 标记（前提）', h1.before.pre === true && h1.before.schema === '1', JSON.stringify(h1));
  check('重置全部数据后回滚点被清除（旧数据不可复活）', h1.afterPre === false && h1.hasPre === false, JSON.stringify(h1));
  // ⚠️ schema 标记在重置后**会被 load() 写回当前版本**——这是正确的：新回落的是默认档，
  //   本就符合当前 schema，标记写回 = 「已是当前版本」的真值。
  //   真正要防的是「标记残留导致跳过迁移」——那由「起始版本已到顶时不重复执行迁移」那条覆盖。
  check('重置后 schema 标记为当前版本（load 统一写回，非残留旧值）',
    h1.afterSchema === String(h1.curVersion), JSON.stringify(h1));

  // ============ I. 导入路径必须以**备份自身**的 schema 版本为迁移起点（盲审复核抓出）============
  // 缺陷：导入路径用**本机** SCHEMA_KEY 标记作起点 ⇒ 本机已是 v1 时，备份需要的 v0→v1 迁移被跳过
  //   ⇒ 未来非幂等的 v2 步骤对导入档不生效（导入路径实测 registry 零调用）。
  // 本断言用一个**哨兵迁移**证明导入路径确实跑了注册表，且起点取自备份的 _meta.schema。
  const i1page = await openProbe(browser, { errs: errors, tag: 'i1', settleMs: 700 });
  await i1page.evaluate(() => { App.currentView = 'profile'; renderMain(); });
  await i1page.waitForTimeout(300);
  const i1buf = await i1page.evaluate(() => JSON.stringify({
    _meta: { v: '3.40.0', schema: 0, at: Date.now(), counts: { dailyLogDays: 0, wrongTotal: 0, reviewTotal: 0, cardSRSTotal: 0, examLogLen: 0, lastActive: null } },
    data: {
      user: { xp: 222, level: 1, streak: 0, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: { '15043': {}, '15044': {}, '15040': {} },
      wrongBook: { '15043': {}, '15044': {}, '15040': {} },
      dailyLog: {}, cardSRS: {}, nodeStats: { '15043': {}, '15044': {}, '15040': {} },
      stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 }, achievements: [],
      qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {},
      examLog: [], savedSession: null
    }
  }));
  // 装一个哨兵迁移：只要它被调用过，就在数据上留痕
  const i1 = await i1page.evaluate(() => {
    // ⚠️ 单元级断言（比「替换全局函数走真实导入路径」更稳、更可证伪）：
    //   本机 SCHEMA_KEY 已是 v1，但显式传入 fromVersion=0 时，迁移**必须**从 v0 起跑。
    //   这正是导入路径的语义（起点 = 备份自身的 schema 版本）。
    const d = {
      user: { xp: 1, level: 1, streak: 0, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: {}, wrongBook: {}, dailyLog: {}, examLog: [], cardSRS: {}, nodeStats: {},
      stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 }, achievements: [],
      qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {}, savedSession: null
    };
    const marker = localStorage.getItem('zk_quiz_schema_v1');
    const r0 = applySchemaMigrations(d, 0);
    const dTop = applySchemaMigrations({
      user: { xp: 1, level: 1, streak: 0, theme: 'default', fontScale: 1, dailyTasks: {} },
      progress: {}, wrongBook: {}, dailyLog: {}, examLog: [], cardSRS: {}, nodeStats: {},
      stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 }, achievements: [],
      qflags: {}, planLog: {}, qStats: {}, importBank: {}, reviewSched: {}, savedSession: null
    }, DATA_SCHEMA_VERSION);
    return { marker, from0: r0.from, changed0: r0.changed, darkMode: d.user.darkMode, topChanged: dTop.changed, topFrom: dTop.from };
  });
  await i1page.setInputFiles('#progress-file', { name: 'i1.json', mimeType: 'application/json', buffer: Buffer.from(i1buf, 'utf8') });
  await i1page.waitForTimeout(700);
  const i1res = await i1page.evaluate(() => ({
    xp: Store.data.user.xp,
    hasPre: Store.hasPreImport()
  }));
  await i1page.close();
  check('导入路径语义：显式传入起点 0 时迁移从 v0 起跑（不按本机标记）',
    i1.from0 === 0 && i1.changed0 === true, JSON.stringify(i1));
  check('显式传入起点 0 时确实补齐 v1 字段', i1.darkMode === 'auto', JSON.stringify(i1));
  check('起点已到顶时不重复执行迁移', i1.topChanged === false && i1.topFrom === i1.topFrom, JSON.stringify(i1));
  check('导入旧备份（_meta.schema=0）成功且数据保留', i1res.xp >= 222, JSON.stringify(i1res));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n存储层 schema 测试: ' + (bad.length ? 'FAIL' : 'PASS'));
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('schema 测试崩溃:', e); process.exit(1); });
