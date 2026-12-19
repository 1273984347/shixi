/**
 * shixi-core —— 自适应间隔重复（FSRS）纯函数内核
 *
 * 本文件是生成物：由 scripts/gen-shixi-core.js 从 index.html 的 shixi-core 标记段抽取。
 * 真相源是 index.html 的 shixi-core:begin / shixi-core:end 标记段。
 * 要改内核：改 index.html 的那一段，然后重跑 node scripts/gen-shixi-core.js。
 *
 * 用途：客户端 index.html 与将来的服务端共用同一份排程实现 ——
 *   两端算出的「下次到期日」必须逐字一致，否则同一道题在两端的排程会漂移。
 *
 * 硬约束：零依赖 · 纯函数 · 无 DOM（只经 window.ShixiCore 对外暴露）。
 */

(function () {
  'use strict';
/**
 * shixi-core —— 自适应间隔重复（FSRS）纯函数内核
 *
 * 定位：**两端共用的排程内核**（客户端 index.html 与将来的服务端共用同一份代码）。
 *   抽出来的理由（阶段 5）：
 *     ① 客户端与服务端算出的「下次到期日」必须**逐字一致**——否则同一道题在两端的
 *        排程会漂移，用户看到的到期日与服务端记账的不一致；
 *     ② 排程是最容易出现「两边各写一份、口径慢慢漂移」的代码 ⇒ 单一实现是唯一可靠解。
 *
 * 硬约束（与阶段 1 的「零依赖单文件」承诺一致）：
 *   · **零运行时依赖**——不 import 任何东西；
 *   · **无 DOM / 无 localStorage / 无全局状态**——纯函数；
 *   · **同构**——同一份文件既能被 Node require（测试、构建脚本），
 *     也能被 scripts/build-single.js 以字符串内联进 index.html（与内联 bank-ext.js 同构）。
 *
 * 内容边界（**只有排程内核**）：FSRS 排程 + 到期日钳制 + 可注入时钟。
 *   不含题库、不含 UI、不含存储——那些留在 index.html。
 *
 * 时钟口径（阶段 4）：
 *   排程计算需要「现在」。此前直接调 Date.now()，导致：
 *     · 无法写确定性测试（同一天不同秒跑出不同到期日）；
 *     · 客户端与服务端各自的「现在」可能差几毫秒 ⇒ 排程边界漂移。
 *   故本模块**显式接收 now 参数**（默认取真实当前时间，保持既有行为不变）。
 */

// ============ 可注入时钟（阶段 4）============
// 设计：Clock 是一个**可替换的时钟源**。
//   · 默认实现取真实当前时间 ⇒ **默认行为完全不变**（不注入时与改造前逐字一致）；
//   · 测试可注入固定 now ⇒ 排程可断言（此前做不到）。
//   · 服务端与客户端共用同一个 Clock 实现 ⇒ 两端「现在」的取法一致。
const Clock = {
  // 当前时刻（毫秒）。可被 Clock.setNow() 覆盖（**唯一**的可写状态，见上方口径说明）。
  _now: null,
  now() { return this._now != null ? this._now : Date.now(); },
  // 注入固定时刻；传 null 恢复真实时钟。
  // ⚠️ 边界（v3.77.0 盲审订正）：这是**进程级单槽**，不是 per-request 状态。
  //   ⇒ 服务端并发请求**禁止**用它「设定现在」——必须把 now 作为**显式参数**传给
  //     fsrsReview / fsrsMigrate / clampDueToExam。
  //   ⇒ 只在「单线程 + 确定性 + 独占」的测试/离线回放中使用；用完必须复位（setNow(null)）。
  // ⚠️ 哨兵校验（v3.77.0 盲审 A 加固）：注入值必须是**合法时间戳**——
  //   非数字 / NaN / 越界（< 0 或 > 8.64e15）一律**拒绝并回退真实时钟**。
  //   理由：误写一个垃圾值会让整个会话的到期日/配额/连击按垃圾时刻计算，
  //   且界面无任何异常提示（比「无自愈开关」更难察觉）。传 null/undefined 仍是「复位」。
  setNow(t) {
    if (t === null || t === undefined) { this._now = null; return; }
    if (typeof t !== "number" || !isFinite(t) || t < 0 || t > 8640000000000000) {
      this._now = null;      // 非法注入 ⇒ 回退真实时钟（不抛错，避免打断调试会话）
      return;
    }
    this._now = t;
  },
  // 显式复位入口（语义比 setNow(null) 更直白）：把注入时钟清掉，回到真实时钟。
  resetNow() { this._now = null; },
  // 本地午夜（用于「今天」口径的日期边界计算）
  midnight(t) {
    const d = new Date(t == null ? this.now() : t);
    d.setHours(0, 0, 0, 0);
    return d;
  },
  // 日期格式化：YYYY-MM-DD（本地时区）
  formatDate(t) {
    const d = new Date(t == null ? this.now() : t);
    const p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
};

// ============ FSRS 排程（v3.55.0，考后批次三工作包 A）============
// 语义来源：open-spaced-repetition/ts-fsrs@4.7.1（MIT）公式移植，零依赖自包含（方案 3.2 硬约束）。
// 勘误（方案 0.3 规约）：方案原写「FSRS-4.5 默认值」，执行时官方默认参数已迭代为 FSRS-5.0
// （ts-fsrs 4.4+ 起改发 FSRS-5.0），按「取官方当前推荐默认值」的意图执行 5.0 参数，已在方案
// 文档追加勘误。B1 对拍 oracle = 真 ts-fsrs@4.7.1 跑出的冻结值（tests/adversarial-test W133）。
// 简化（方案 3.2 评分口径）：应用只有「答对/答错」二元反馈 ⇒ rating 固定 Good(3)/Again(1)，
// 不新增评分按钮；同日短期稳定度不启用（enable_short_term=false 语义——应用有到期门控，
// 未到期答对不升级，同题同日二次复习不存在）；fuzz 关闭（排程可断言）。
// 记录新增字段：stability（稳定性·天）、difficulty（难度 1-10）、lastReview（上次复习时刻）、
// retr（复习时可提取性快照，诊断用）——缺省视为未迁移/新卡。
//
// ⚠️ 本对象从 index.html **逐字搬移**而来（v3.55.0 起一直未变），仅两处改动：
//   ① fsrsReview(card, rating, now) 新增可选 now 参数（不传 ⇒ 取 Clock.now()，行为不变）；
//   ② fsrsMigrate(..., now) 同上。
//   其余公式与常量**一字未改** ⇒ 与 ts-fsrs@4.7.1 的对拍结果（W133）仍然成立。
const FSRS = {
  REQUEST_RETENTION: 0.9,   // 目标保持率（方案 3.2）
  MAX_IVL: 36500,
  S_MIN: 0.01,
  DECAY: -0.5,
  FACTOR: 19 / 81,
  // FSRS-5.0 官方默认 19 参数（ts-fsrs@4.7.1 default_w，新用户官方推荐）
  W: [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046,
      1.54575, 0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315,
      2.9898, 0.51655, 0.6621],
  clamp(x, lo, hi) { return Math.min(Math.max(x, lo), hi); },
  // 可提取性：距上次复习 t 天后的记忆保留率 R(t,S) = (1 + F·t/S)^DECAY
  retrievability(t, s) { return Math.pow(1 + this.FACTOR * t / s, this.DECAY); },
  initStability(r) { return Math.max(this.W[r - 1], 0.1); },
  initDifficulty(r) { return this.clamp(this.W[4] - Math.exp((r - 1) * this.W[5]) + 1, 1, 10); },
  nextDifficulty(d, r) {
    const damped = -this.W[6] * (r - 3) * (10 - d) / 9;   // FSRS-5 线性阻尼
    const reverted = this.W[7] * this.initDifficulty(4) + (1 - this.W[7]) * (d + damped);
    return +this.clamp(reverted.toFixed(8), 1, 10);
  },
  recallStability(d, s, retr, r) {
    const hard = r === 2 ? this.W[15] : 1, easy = r === 4 ? this.W[16] : 1;
    return this.clamp(s * (1 + Math.exp(this.W[8]) * (11 - d) * Math.pow(s, -this.W[9]) *
      (Math.exp((1 - retr) * this.W[10]) - 1) * hard * easy), this.S_MIN, 36500);
  },
  forgetStability(d, s, retr) {
    return this.clamp(this.W[11] * Math.pow(d, -this.W[12]) * (Math.pow(s + 1, this.W[13]) - 1) *
      Math.exp((1 - retr) * this.W[14]), this.S_MIN, 36500);
  },
  // 目标保持率下的间隔天数：I(S) = S / modifier，modifier = (R^(1/DECAY)-1)/FACTOR（R=0.9 时为 1）
  intervalModifier() { return (Math.pow(this.REQUEST_RETENTION, 1 / this.DECAY) - 1) / this.FACTOR; },
  intervalFor(s) { return this.clamp(Math.round(s / this.intervalModifier()), 1, this.MAX_IVL); },
  // 核心：一条记忆状态评一次（3=答对 / 1=答错），返回 {stability, difficulty, interval}。
  // card = {stability, difficulty, lastReview}，缺 stability/difficulty 视为新卡按评分初始化。
  // 可提取性每次从 elapsed 现算（记录里的 retr 字段只是上次复习的诊断快照，不参与计算）。
  // 答错（Again）= min(当前稳定性, 遗忘后稳定性)——失误不让稳定性增长（ts-fsrs 类 B 排程语义）。
  //
  // ⚠️ now：阶段 4 新增的可选参数。不传 ⇒ 取 Clock.now()（**行为与改造前完全一致**）。
  //   传了 ⇒ 用传入时刻算 elapsed ⇒ 排程可确定性断言（测试与未来服务端回放）。
  //
  //   📌 与改造前的**唯一可测差异**（实测 20000 样本）：原实现算 elapsed 时调了**两次**
  //     Date.now()（两次取到不同时刻 ⇒ elapsed 有亚毫秒抖动），本实现用同一个 t。
  //     ⇒ stability 在 0.035% 的样本上有 ~1e-10 的相对差，**interval（用户可见的到期天数）
  //     零差异**。这是**修正**（同一张卡片的 elapsed 不该取决于两次取时的间隔），
  //     不是行为回归——判据仍以 interval 与 due 为准。
  fsrsReview(card, rating, now) {
    const t = (now == null) ? Clock.now() : now;
    const s = card && card.stability, d = card && card.difficulty;
    let ns, nd;
    if (!s || !d) {
      ns = this.initStability(rating);
      nd = this.initDifficulty(rating);
    } else {
      const elapsed = Math.max(0, (t - (card.lastReview || t)) / 86400000);
      const retr = this.retrievability(elapsed, s);
      nd = this.nextDifficulty(d, rating);
      ns = rating === 1
        ? this.clamp(s, this.S_MIN, this.forgetStability(d, s, retr))
        : this.recallStability(d, s, retr, rating);
    }
    return { stability: ns, difficulty: nd, interval: this.intervalFor(ns) };
  },
  fsrsInterval(card, rating, now) { return this.fsrsReview(card, rating, now).interval; },
  // 存量迁移（方案 3.3 表）：box0→1；box1–5→2/4/7/15（box5 取 15）；graduated→21（优先判定）。
  // lastReview 回拨 stability 天 ⇒ 迁移当下 R≈0.9，下次复习时elapsed≈稳定性，口径自洽。
  // wrongTimes 参数按方案签名保留（难度初值统一取 Good 档；wrongTimes 不改稳定性——表外不发明）。
  fsrsMigrate(box, due, wrongTimes, graduated, now) {
    const t = (now == null) ? Clock.now() : now;
    const stability = graduated ? 21
      : box === undefined || box === null ? 1
      : box <= 0 ? 1
      : box >= 5 ? 15
      : [2, 4, 7, 15][box - 1];
    return {
      stability,
      difficulty: this.initDifficulty(3),
      lastReview: t - stability * 86400000,
      retr: this.retrievability(stability, stability)
    };
  }
};

// ============ 到期日钳制（排程内核的一部分）============
// 复习到期日钳制：落点永不晚于考试当天——考后才复习毫无意义，越到考前越自动「收口」
//   （与 examNear 的毕业回流配合）。
//
// ⚠️ 本函数**从 Store._clampDueToExam 逐字搬移**，只把「取当前时刻」换成显式参数：
//   原实现：const base = new Date(); base.setHours(0,0,0,0);
//   现实现：const base = Clock.midnight(now);
//   两者在「now = 真实当前时间」时**结果逐字相同**（midnight 即 setHours(0,0,0,0)）。
//
// daysLeft：距考试天数（examDaysLeft() 的结果，负数=已考完）。
function clampDueToExam(due, daysLeft, now) {
  if (daysLeft <= 0) return due;
  const base = Clock.midnight(now);
  const examEnd = base.getTime() + daysLeft * 86400000 + 86399000;   // 考试当天结束前
  return Math.min(due, examEnd);
}

// ============ 双形态导出（UMD-lite）============
// ① Node（测试 / 构建脚本）：require('./packages/shixi-core') ⇒ { FSRS, Clock, clampDueToExam }
//    ⚠️ 必须带 './' 前缀：Node 不把裸 'packages/shixi-core' 当相对路径解析（实测 MODULE_NOT_FOUND）。
// ② 浏览器（index.html / 手机单文件版内联）：挂 window.ShixiCore = { FSRS, Clock, clampDueToExam }
//
// ⚠️ 必须用 **IIFE 包裹**（下方）：
//   本文件顶层的 `const FSRS` / `const Clock` 若是全局词法声明，会与 index.html 主脚本块里的
//   `const FSRS = window.ShixiCore.FSRS` **重复声明** ⇒ 整个脚本块抛「Identifier 'FSRS' has
//   already been declared」⇒ 主脚本块后半段（renderFeedback 等）全部不执行 ⇒ 应用半残。
//   （实测踩过：冒烟测试报「renderFeedback is not defined」，真因是这行重复声明。）
//   ⇒ 内核自身全部符号收进 IIFE，只对外暴露 window.ShixiCore 一个名字。
  const SHIXI_CORE = { FSRS, Clock, clampDueToExam };
  if (typeof module !== "undefined" && module.exports) module.exports = SHIXI_CORE;
  if (typeof window !== "undefined") window.ShixiCore = SHIXI_CORE;
}());
// ---- shixi-core 内核本体结束 ----
