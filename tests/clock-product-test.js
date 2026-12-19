/**
 * 时习 · 时钟参数化的**产品级**回归（阶段 4+5 · 盲审 F3 补做）
 *
 * 背景：盲审（verifier 代理，无上下文独立审查 v3.76.0）指出核心缺陷 **F3**：
 *   `tests/core-test.js` 的 28 项断言**全部指向内核产物**（packages/shixi-core / window.ShixiCore），
 *   **零断言**触碰 Store / examDaysLeft / dailyQuota / buildReport / Clock 在**产品路径**上的实际影响。
 *   ⇒ 实证：该套件对已提交树 PASS（28/28），而 F1（reviewCorrect 同函数双时钟）与
 *   F2（6 处业务时钟漏网）**对它完全隐形** —— 套件全绿与功能未完成同时成立。
 *
 * 本文件补的就是这一层：**走真实产品代码路径**（window.Store / window.Clock / window.examDaysLeft…），
 * 断言「注入时钟 ⇒ 产品行为随固定时刻确定」。这样 F1/F2 那种漏网会被**当场判红**。
 *
 * ⚠️ 判据设计（照搬「变异验证」教训）：
 *   每条断言都必须**能被反向变异打红**，且不得「复刻逻辑」自证：
 *     ① 凡断言「随注入时刻变化」的，一律**测两个不同注入时刻**并要求产出**不同**
 *        —— 只测「等于某个常量」会被「写死常量」的假实现骗过；
 *     ② 凡断言「写入值跟随注入时刻」的，直接比对**毫秒级全等**（=== T），不做近似；
 *     ③ 断言调用的是**真实产品函数**（window.Store.* / 真实答题 UI 流程），
 *        不在测试里复刻产品的判定表达式（复刻 = 自己证明自己）。
 *
 * 覆盖（对应盲审 F1 / F2 的逐条点位）：
 *   A. Store._today()          —— 今日/配额日界/连击的「今天」口径
 *   B. examDaysLeft()          —— 考期倒计时
 *   C. dailyQuota()            —— 每日配额（动态，随距考天数变）
 *   D. buildReport('week')     —— 学习报告窗口（周报起止日）
 *   E. Store.dueWrongCount()   —— 错题本到期计数
 *   F. Store.reviewCorrect()   —— ★F1：lastReview 必须**逐毫秒等于**注入时刻
 *   G. Store.entryDue()        —— SRS 到期判定（默认分支）
 *   H. Store.gradReentry()     —— 毕业 30 天回流
 *   I. Store.cardIsDue()       —— 背卡到期判定
 *   J. 写入型时间戳同源        —— graduatedAt / unlockedAt / createdAt / lastBackupAt
 *   K. 早鸟/夜猫子小时口径     —— **走真实答题流程**，注入小时决定成就解锁
 *
 * 用法：node tests/clock-product-test.js
 */
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 两个相隔 40 天的注入时刻：用于「产出必须不同」型断言。
// 固定 UTC 时刻（跨机器可比），但**断言按本地日历语义**校验（产品口径是本地日）。
const T_A = Date.parse('2027-03-15T08:00:00Z');
const T_B = Date.parse('2027-04-24T08:00:00Z');
// 本地日历日字符串（与产品 _fmtDate 口径一致：本地时区 YYYY-MM-DD）
const localDay = t => {
  const d = new Date(t);
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
};
// 探针题干必须**含汉字/数字**：Store._qFp 只保留汉字数字并截断 40 字，
// 纯 ASCII 标点题干的指纹会归一成空串 ⇒ 条目根本进不了 book ⇒ 断言会假失败。
const STEM_SRS = '探测复习排期甲乙丙';
const STEM_WRONG = '探测错题本丁戊己';

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ============ A/B/C/D/E：读口径类（今日 / 考期 / 配额 / 报告 / 到期计数）============
  // 两轮注入用的是**同一批条目**（due 是绝对值，不随轮次重写）⇒ 差异只可能来自时钟。
  const readProbe = await page.evaluate(({ tA, tB }) => {
    const out = { a: {}, b: {} };
    Store.data = Store._default();
    const cid = '15043';
    Store.data.wrongBook[cid] = {};
    // due = T_A + 1h（绝对值）：第一轮 T_A 时**未到期**，第二轮 T_B 时**已到期**
    Store.data.wrongBook[cid]['探测甲乙丙'] = {
      stem: '探测甲乙丙', opts: ['A', 'B'], ans: 'A', hint: '', box: 1,
      wrongTimes: 1, due: tA + 3600000, createdAt: tA - 86400000
    };
    const round = (T, slot) => {
      window.Clock.setNow(T);
      out[slot].today = Store._today();
      out[slot].daysLeft = examDaysLeft();
      out[slot].quota = dailyQuota();
      const r = buildReport('week');
      out[slot].report = {
        title: r.title,
        startY: r.start.getFullYear(), startM: r.start.getMonth(), startD: r.start.getDate(),
        endY: r.end.getFullYear(), endM: r.end.getMonth(), endD: r.end.getDate()
      };
      out[slot].dueWrong = Store.dueWrongCount(cid);
      out[slot].wrongTotal = Store.wrongCount(cid);
    };
    round(tA, 'a');
    round(tB, 'b');
    window.Clock.setNow(null);
    return out;
  }, { tA: T_A, tB: T_B });

  check('A·Store._today() 随注入时刻变化（今日口径可注入）',
    readProbe.a.today !== readProbe.b.today, readProbe.a.today + ' vs ' + readProbe.b.today);
  check('A·Store._today() 等于注入时刻的**本地**日历日',
    readProbe.a.today === localDay(T_A) && readProbe.b.today === localDay(T_B),
    readProbe.a.today + '/' + readProbe.b.today + ' want ' + localDay(T_A) + '/' + localDay(T_B));
  check('B·examDaysLeft() 随注入时刻变化（考期倒计时可注入）',
    readProbe.a.daysLeft !== readProbe.b.daysLeft, readProbe.a.daysLeft + ' vs ' + readProbe.b.daysLeft);
  // ⚠️ 判据用**绝对日差**：examDaysLeft 是「距考天数」，考期固定 ⇒ 两个注入时刻都在考后，
  //   越晚的注入时刻「距考天数」越**负** ⇒ 差值是 -40 而非 +40（写成 +40 会恒红，属判据写错）。
  check('B·examDaysLeft() 的日差与两注入时刻的日历差一致（±1 容差吸收夏令时）',
    Math.abs((readProbe.b.daysLeft - readProbe.a.daysLeft) + 40) <= 1,
    readProbe.a.daysLeft + ' -> ' + readProbe.b.daysLeft + ' (期望差 -40)');
  check('C·dailyQuota() 随注入时刻变化（每日配额可注入）',
    readProbe.a.quota.days !== readProbe.b.quota.days,
    readProbe.a.quota.days + ' vs ' + readProbe.b.quota.days);
  check('C·dailyQuota().days 与 examDaysLeft() **同源**（同一注入时刻口径一致）',
    readProbe.a.quota.days === readProbe.a.daysLeft
      && readProbe.b.quota.days === readProbe.b.daysLeft,
    JSON.stringify({ qa: readProbe.a.quota.days, la: readProbe.a.daysLeft, qb: readProbe.b.quota.days, lb: readProbe.b.daysLeft }));
  check('D·buildReport("week") 窗口随注入时刻变化（报告窗口可注入）',
    readProbe.a.report.title !== readProbe.b.report.title,
    readProbe.a.report.title + ' vs ' + readProbe.b.report.title);
  check('D·buildReport("week") 的 end 等于注入时刻的本地日历日',
    readProbe.a.report.endD === new Date(T_A).getDate()
      && readProbe.a.report.endM === new Date(T_A).getMonth(),
    JSON.stringify(readProbe.a.report));
  check('E·Store.dueWrongCount() 随注入时刻变化（错题本到期判定可注入）',
    readProbe.a.dueWrong !== readProbe.b.dueWrong,
    readProbe.a.dueWrong + ' vs ' + readProbe.b.dueWrong);
  check('E·错题本总条数不随时钟变化（对照组：变的只是「到期与否」不是条目数）',
    readProbe.a.wrongTotal === readProbe.b.wrongTotal && readProbe.a.wrongTotal === 1,
    readProbe.a.wrongTotal + ' vs ' + readProbe.b.wrongTotal);

  // ============ F·G·H·I：写口径类（SRS 写入 / 到期判定 / 回流 / 背卡）============
  // 这一组是盲审 F1（reviewCorrect 同函数双时钟）与 F2（entryDue/gradReentry/cardIsDue）的**回归闸门**。
  const srsProbe = await page.evaluate(({ tA, tB, stemSrs, stemWrong }) => {
    const out = { a: {}, b: {} };
    const round = (T, slot) => {
      window.Clock.setNow(T);
      const cid = '15043';
      Store.data = Store._default();
      Store.data.reviewSched[cid] = {};
      Store.data.wrongBook[cid] = {};
      // ★F1 关键：一条**已到期**的复习排期条目（due 早于 T）⇒ 走 reviewCorrect 的正常升级路径
      Store.data.reviewSched[cid][stemSrs] = {
        stem: stemSrs, opts: ['A', 'B'], ans: 'A', hint: '', box: 1, okTimes: 1,
        due: T - 3600000, firstOkAt: T - 86400000
      };
      const res = Store.reviewCorrect(cid, { stem: stemSrs, opts: ['A', 'B'], ans: 'A' });
      const e = Store.data.reviewSched[cid][stemSrs];
      out[slot].reviewCorrect = res;
      out[slot].lastReview = e.lastReview;          // ★必须逐毫秒等于 T
      out[slot].due = e.due;
      out[slot].graduatedAt = e.graduatedAt || null;
      // F2·entryDue 默认分支（不传 now ⇒ 走 Clock.now()）
      out[slot].entryDueDefault = Store.entryDue({ due: T - 1 });     // 期望 true（已到期）
      out[slot].entryDueFuture = Store.entryDue({ due: T + 86400000 });  // 期望 false
      // F2·gradReentry：毕业时间戳早于 30 天 ⇒ 期望 true
      out[slot].gradReentry = Store.gradReentry({ graduatedAt: new Date(T - 31 * 86400000).toISOString() });
      out[slot].gradReentryRecent = Store.gradReentry({ graduatedAt: new Date(T - 3 * 86400000).toISOString() });
      // F2·cardIsDue：背卡 due 早于 T ⇒ 期望 true
      out[slot].cardIsDue = Store.cardIsDue({ due: T - 1, graduated: false });
      out[slot].cardIsDueFuture = Store.cardIsDue({ due: T + 86400000, graduated: false });
      // J·写入型时间戳同源：成就解锁时间戳
      Store.unlockAchievement('probe_achv');
      out[slot].unlockedAt = (Store.data.achievements.find(a => a.id === 'probe_achv') || {}).unlockedAt || null;
      // J·备份时间戳同源
      Store.markBackup();
      out[slot].lastBackupAt = Store.data.user.lastBackupAt;
      // J·错题本 createdAt / lastWrongAt 同源
      Store.addWrong('15043', { stem: stemWrong, opts: ['A', 'B'], ans: 'A' });
      const wb = Store.data.wrongBook['15043'][stemWrong];
      out[slot].wrongCreatedAt = wb ? wb.createdAt : null;
      out[slot].wrongLastWrongAt = wb ? wb.lastWrongAt : null;
    };
    round(tA, 'a');
    round(tB, 'b');
    window.Clock.setNow(null);
    return out;
  }, { tA: T_A, tB: T_B, stemSrs: STEM_SRS, stemWrong: STEM_WRONG });

  // ★F1 回归闸门：reviewCorrect 写入的 lastReview 必须逐毫秒等于注入时刻
  check('F·★Store.reviewCorrect 写入的 lastReview **逐毫秒等于**注入时刻（F1 回归闸门）',
    srsProbe.a.lastReview === T_A, 'got=' + srsProbe.a.lastReview + ' want=' + T_A);
  check('F·★Store.reviewCorrect 在第二个注入时刻同样逐毫秒跟随（F1 回归闸门）',
    srsProbe.b.lastReview === T_B, 'got=' + srsProbe.b.lastReview + ' want=' + T_B);
  check('F·Store.reviewCorrect 两轮产出互不相同（证明真的随注入时刻变，非写死）',
    srsProbe.a.lastReview !== srsProbe.b.lastReview,
    srsProbe.a.lastReview + ' vs ' + srsProbe.b.lastReview);
  check('F·Store.reviewCorrect 未被判为「未到期」（门控用注入时钟 ⇒ 已到期条目可升级）',
    !srsProbe.a.reviewCorrect.early, JSON.stringify(srsProbe.a.reviewCorrect));
  check('F·Store.reviewCorrect 的 due 由注入时刻推出（随时刻变化）',
    srsProbe.a.due !== srsProbe.b.due, srsProbe.a.due + ' vs ' + srsProbe.b.due);

  // ★F2 回归闸门：entryDue / gradReentry / cardIsDue
  check('F2·Store.entryDue 默认分支走注入时钟（已到期 ⇒ true）',
    srsProbe.a.entryDueDefault === true, 'got=' + srsProbe.a.entryDueDefault);
  check('F2·Store.entryDue 默认分支走注入时钟（未到期 ⇒ false）',
    srsProbe.a.entryDueFuture === false, 'got=' + srsProbe.a.entryDueFuture);
  check('F2·Store.gradReentry 走注入时钟（毕业满 30 天 ⇒ true）',
    srsProbe.a.gradReentry === true, 'got=' + srsProbe.a.gradReentry);
  check('F2·Store.gradReentry 走注入时钟（毕业未满 30 天 ⇒ false）',
    srsProbe.a.gradReentryRecent === false, 'got=' + srsProbe.a.gradReentryRecent);
  check('F2·Store.cardIsDue 走注入时钟（已到期 ⇒ true）',
    srsProbe.a.cardIsDue === true, 'got=' + srsProbe.a.cardIsDue);
  check('F2·Store.cardIsDue 走注入时钟（未到期 ⇒ false）',
    srsProbe.a.cardIsDueFuture === false, 'got=' + srsProbe.a.cardIsDueFuture);

  // J·写入型时间戳与读口径同源
  check('J·成就解锁时间戳 unlockedAt 与注入时刻同源（ISO 逐字等于）',
    srsProbe.a.unlockedAt === new Date(T_A).toISOString(),
    'got=' + srsProbe.a.unlockedAt + ' want=' + new Date(T_A).toISOString());
  check('J·备份时间戳 lastBackupAt 与注入时刻同源（逐毫秒相等）',
    srsProbe.a.lastBackupAt === T_A, 'got=' + srsProbe.a.lastBackupAt + ' want=' + T_A);
  check('J·错题本 createdAt 与注入时刻同源（逐毫秒相等）',
    srsProbe.a.wrongCreatedAt === T_A, 'got=' + srsProbe.a.wrongCreatedAt + ' want=' + T_A);
  check('J·错题本 lastWrongAt 与注入时刻同源（ISO 逐字相等）',
    srsProbe.a.wrongLastWrongAt === new Date(T_A).toISOString(),
    'got=' + srsProbe.a.wrongLastWrongAt);

  // ============ K·早鸟/夜猫子小时口径（走**真实答题流程**）============
  // ⚠️ 不复刻产品的判定表达式：直接驱动产品自己的 submitAnswer 路径
  //   （选答案 → 点提交），再看成就是否解锁。
  const answerOnce = async (hour) => {
    const r = await page.evaluate((h) => {
      const d = new Date();
      d.setHours(h, 0, 0, 0);
      window.Clock.setNow(d.getTime());
      Store.data = Store._default();
      Store.data.achievements = [];       // 每轮清空成就 ⇒ 只看本轮是否解锁
      const qs = [{ stem: '真实答题流程探测题', opts: ['A. 对', 'B. 错'], ans: 'A' }];
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'probe-node' };
      App.currentQuiz = { questions: qs, index: 0, correct: 0, unscored: 0, combo: 0, answered: false, selected: null };
      renderQuiz();
      const btn = document.querySelector('.quiz-option[data-ans="A"]');
      if (btn) btn.click();
      const submit = document.querySelector('#quiz-submit');
      if (submit) submit.click();
      return {
        hour: new Date(Clock.now()).getHours(),
        earlyBird: Store.hasAchievement('early-bird'),
        nightOwl: Store.hasAchievement('night-owl'),
        answered: !!(App.currentQuiz && App.currentQuiz.answered)
      };
    }, hour);
    await page.waitForTimeout(450);   // 让结算定时器走完，避免污染下一轮
    return r;
  };
  const k7 = await answerOnce(7);
  const k13 = await answerOnce(13);
  const k1 = await answerOnce(1);
  await page.evaluate(() => window.Clock.setNow(null));

  check('K·注入本地 7 点 ⇒ 真实答题后解锁早鸟成就（小时口径走注入时钟）',
    k7.earlyBird === true && k7.hour === 7, JSON.stringify(k7));
  check('K·注入本地 13 点 ⇒ 真实答题后**不**解锁早鸟成就',
    k13.earlyBird === false && k13.hour === 13, JSON.stringify(k13));
  check('K·注入本地 1 点 ⇒ 真实答题后解锁夜猫子成就',
    k1.nightOwl === true && k1.hour === 1, JSON.stringify(k1));

  // ============ L·默认（不注入）路径零变化 ============
  // 回归底线：不注入时产品行为与改造前一致 ⇒ Clock.now() ≡ Date.now()，写入时间戳 ≈ 真实时钟。
  const defaultProbe = await page.evaluate(({ stemSrs }) => {
    window.Clock.setNow(null);
    const t0 = Date.now();
    Store.data = Store._default();
    Store.data.reviewSched['15043'] = {};
    Store.data.reviewSched['15043'][stemSrs] = {
      stem: stemSrs, opts: ['A', 'B'], ans: 'A', hint: '', box: 1, okTimes: 1,
      due: Date.now() - 3600000, firstOkAt: Date.now() - 86400000
    };
    Store.reviewCorrect('15043', { stem: stemSrs, opts: ['A', 'B'], ans: 'A' });
    const e = Store.data.reviewSched['15043'][stemSrs];
    const t1 = Date.now();
    return { lastReview: e.lastReview, t0, t1, clockNow: Clock.now() };
  }, { stemSrs: STEM_SRS });
  check('L·默认（不注入）路径：reviewCorrect 的 lastReview 落在真实时钟区间内（零行为变化）',
    defaultProbe.lastReview >= defaultProbe.t0 && defaultProbe.lastReview <= defaultProbe.t1,
    'got=' + defaultProbe.lastReview + ' window=[' + defaultProbe.t0 + ',' + defaultProbe.t1 + ']');
  check('L·默认（不注入）路径：Clock.now() 与 Date.now() 一致',
    Math.abs(defaultProbe.clockNow - Date.now()) < 1000, 'delta=' + Math.abs(defaultProbe.clockNow - Date.now()));

  await browser.close();

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n时钟产品级回归: ' + (bad.length ? 'FAIL' : 'PASS') + '（' + results.length + ' 项）');
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('时钟产品级测试崩溃:', e); process.exit(1); });
