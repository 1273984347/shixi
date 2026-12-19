// ============ 每日任务模板 ============
const DAILY_TASK_TEMPLATES = [
  { id: "quiz10", text: "答对10道单选题", reward: { xp: 50 } },
  { id: "complete1", text: "完成1组练习/交1次卷", reward: { xp: 30 } },
  { id: "write1", text: "完成1道简答/论述自评", reward: { xp: 25 } },
  { id: "due0", text: "完成 1 组错题重刷/总扫荡", reward: { xp: 40 } }   // SRS 欠账进任务口径：完成条件是做 1 组错题会话，非字面清零
];

// ============ shixi-core 内核（阶段 5 · 真相源在此）============
// ⚠️ 本段是 shixi-core 内核的**真相源**。packages/shixi-core/index.js 由
//    scripts/gen-shixi-core.js 从本段**抽取生成**（生成物，勿手改那个文件）。
//    要改内核 ⇒ 改本段 ⇒ 重跑 node scripts/gen-shixi-core.js。
// 用途：客户端与将来的服务端共用同一份排程实现（两端到期日必须逐字一致）。
// 硬约束：零依赖 · 纯函数 · 无 DOM（只经 window.ShixiCore 对外暴露）。
// ⚠️ 关于「无全局状态」的**精确口径**（v3.77.0 盲审订正）：
//   本模块**没有隐式全局状态**（不读 window/document/localStorage，不依赖宿主顺序）；
//   但**有一个显式可写的注入槽** `Clock._now`（经 `Clock.setNow()` 写）——它是**有意的**，
//   否则「确定性测试」与「服务端按请求回放」都无从谈起。
//   ⇒ 服务端**硬约束**：并发请求**禁止**依赖 setNow（进程级单槽 ⇒ 请求之间会互相串「现在」），
//     必须走内核函数的**显式 `now` 参数**（fsrsReview/fsrsMigrate/clampDueToExam 都支持）；
//     setNow 只用于「单线程、确定、独占」的测试/离线回放场景。
// shixi-core:begin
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
// shixi-core:end
// ============ FSRS 排程 → shixi-core 内核（阶段 5）============
// 原实现（v3.55.0 ~ v3.75.0）在本文件内，字面搬移；现改为**消费 packages/shixi-core**。
//
// 抽出去的理由（阶段 5）：客户端与服务端算出的「下次到期日」必须**逐字一致**，
//   否则同一道题在两端的排程会漂移（用户看到的到期日 ≠ 服务端记账的到期日）。
//   排程是最容易「两边各写一份、口径慢慢漂移」的代码 ⇒ 单一实现是唯一可靠解。
//
// ⚠️ 内核与本文件的差异（实测 20000 样本）：
//   内核算 elapsed 时用**同一个** now（原实现调了两次 Date.now()，两次取到不同时刻），
//   ⇒ stability 在 0.035% 样本上有 ~1e-10 相对差，**interval（用户可见的到期天数）零差异**。
//   这是修正而非回归（同一张卡片的 elapsed 不该取决于两次取时的间隔）。
//
// 内核零依赖、纯函数、无 DOM/无全局状态；Node 侧 require 与浏览器侧 script 双形态可用。
const FSRS = window.ShixiCore.FSRS;
const Clock = window.ShixiCore.Clock;
// 到期日钳制（排程内核的一部分）：原 Store._clampDueToExam 的纯函数版。
//   Store 侧的 _clampDueToExam 保留为薄封装（保持既有调用点与签名不变）。
const clampDueToExam = window.ShixiCore.clampDueToExam;

// ============ 数据 schema 版本与迁移注册表（阶段 1-A · v3.73.0）============
// 为什么要有这一层：此前 Store._migrate() 是 20 行隐式 if 链，把两种语义混在一起——
//   ①「补默认值」（幂等，每次 load 都该跑，如缺 stats 就补 stats）
//   ②「一次性迁移」（只该跑一次，如 savedSession v1→v2 胖转瘦）
// 两者混着写 ⇒ 无法回答「这份档是哪个数据格式产的、该跑哪些迁移」，也无法按版本回放。
//
// 三个概念必须分开：
//   · Store.VERSION      = **应用版本**（每次发版都变，与数据格式无关）
//   · DATA_SCHEMA_VERSION= **数据 schema 版本**（只在存储结构变化时 +1）
//   · SCHEMA_MIGRATIONS  = 迁移注册表（按版本追加，**只加不改**，老档回放路径永不变）
//
// ⚠️ schema 版本**不进 Store.data**：Store.data 是用户数据，加键会①改备份文件内容（用户可见）
// ②触发 W50 对 _meta.counts 的逐字相等断言 ③让「数据内容」与「数据格式版本」耦合。
// 故它只存在于「运行期独立键」与「备份的 _meta」两处元数据层，均不污染用户数据。
// v4.0（2026-11-27 · B1 批）：1 → 2。v2 的迁移**只增字段**，不动任何既有用户数据。
//   纪律不变：schema 版本**只加不改**，迁移注册表**只加不改**，老档回放路径永不变。
const DATA_SCHEMA_VERSION = 2;
// 导入前快照（回滚点）：导入是破坏性整档覆盖，此前无 undo ⇒ 用户导错档只能靠「之前导出过」碰运气。
// 快照存独立键，不进备份、不进 Store.data。
// ⚠️ 键名**刻意不与主键前缀重叠**（主键是 zk_quiz_app_v1）——若用 zk_quiz_app_v1_preimport，
//   将来任何按「zk_quiz_app_v1 前缀」批量清理的脚本都会误伤这两个键。
const PREIMPORT_KEY = "zk_quiz_preimport_v1";
// （无 redo 键：撤销即消费快照，不留第二份整档副本——避免白占 5MB 配额）
const SCHEMA_KEY = "zk_quiz_schema_v1";
// ============ v4.0（B1）：设备/档案身份 + schema 回退配方 ============
// ① 身份存**独立键**（DEVICE_KEY），不进 Store.data、不进备份、不进回退配方：
//    理由：身份必须在「迁移 → 回滚 → 再迁移」之后**保持不变**（多设备同步靠它认设备）。
//    若把身份放进 Store.data 并由迁移生成，回滚就会连身份一起销毁 ⇒ 再迁移生成新身份
//    ⇒ 设备被当成新设备（原 advisor 抓到的阻断项）。
//    ⚠️ 键名同样**不与主键前缀 `zk_quiz_app_v1` 重叠**（理由同 PREIMPORT_KEY）。
const DEVICE_KEY = "zk_quiz_device_v1";
// 事件日志的**计数基线**快照（v4.0 · B2 批）：独立键，不进 Store.data、不进备份。
//   为什么需要：老用户既有的 qStats / wrongBook / nodeStats / xp 是「自起源累计」，
//   而事件 fold 只是「装日志之后产生的增量」⇒ 两者直接相比**必然恒红**。
//   ⇒ 启用事件日志时快照一次基线，对账时把基线加到期望值上（内核 reconcile 会合并）。
//   ⚠️ 键名同样不与主键前缀 `zk_quiz_app_v1` 重叠。
const EVENTBASE_KEY = "zk_quiz_eventbase_v1";
// ② 回退配方存**独立键**（SCHEMA_ROLLBACK_KEY），存的是「哪个 schema 版本新增了哪些字段路径」，
//    **不是整档快照**——整档快照与主档同量级（用户已有 48 天学习数据），两份并存会撑爆
//    localStorage 5MB 配额（备份导入上限同值）。配方体积 O(字段数)，回滚 = 按路径删除。
const SCHEMA_ROLLBACK_KEY = "zk_quiz_schema_v2_rollback";
// MIGRATION_ADDED_PATHS：键 = schema 版本，值 = 该版本迁移**可能新增**的字段路径（点号路径）。
//   ⚠️ 与 ROLLBACK_PATHS 的区别（v4.0 · B1 盲审后修订）：
//     这里声明的是「**这一步可能**加什么」，回退配方里记的是「**这一步实际**加了什么」
//     —— 实际与否取决于迁移前该路径是否已存在（盲审抓到的中项④：档里已有同名键时，
//     原实现会把它**改写**成默认值 ⇒ 原值被销毁 ⇒ 回退后连键都没了 ⇒ 永久丢失）。
//     ⇒ 迁移步骤改为「已存在则原样保留」，配方只记真正新增的路径 ⇒ 回退后与迁移前**逐字相同**。
//   ⚠️ 纪律：SCHEMA_MIGRATIONS 加一个版本 ⇒ MIGRATION_ADDED_PATHS **必须**同时加一条
//     （门禁 scripts/check-schema2.js 校验两表键集合一致）⇒ 防「迁移了但回不回去」。
const MIGRATION_ADDED_PATHS = {
  1: ["user.darkMode", "user.examDay"],
  2: ["events", "eventSeq"],
};

// 迁移注册表：键 = 目标 schema 版本；值为 (data) => void 的迁移步骤（from = 键-1 → to = 键）。
// 纪律：
//   ① **只加不改**——已发布的条目永不修改（否则老档回放结果会随时间漂移）；
//   ② 每步**幂等**——同一份档重复迁移结果相同（迁移可能被 load 与导入两条路径各跑一次）；
//   ③ 每步**只加字段/改结构，不删用户数据**（删数据一律走 exclude/用户显式操作）。
const SCHEMA_MIGRATIONS = {
  // v0 → v1：补齐 v1 结构新增的字段。存量老档（无 schema 标记）全部走这一步。
  // 幂等：字段已存在则跳过。
  1: (d) => {
    const u = d.user;
    if (u) {
      // v3.69.0 V9 深色模式三态：老档无此字段 ⇒ 补 "auto"（跟随系统）
      if (u.darkMode === undefined) u.darkMode = "auto";
      // 考期设置（v3.30 起）：老档无此字段 ⇒ null = 用默认考期
      if (u.examDay === undefined) u.examDay = null;
    }
  },
  // v1 → v2（v4.0 · B1 批）：**只增字段**，不删不改任何既有用户数据。
  //   · events   —— v4.0 的影子事件日志（W-A/B2 用；本批只建结构，事件写入在后续批次）
  //   · eventSeq —— 事件序号（单调递增，用于跨设备全序与幂等去重）
  //   ⚠️ 设备/档案身份**不在这里生成**（在独立键 DEVICE_KEY，见上）——
  //     迁移生成身份会被回滚销毁 ⇒ 设备身份漂移（阻断项）。
  //   ⚠️ 绝不触碰 wrongBook / reviewSched / qflags / cardSRS / qStats / nodeStats / progress
  //     （门禁 scripts/check-schema2.js 用禁止词表静态扫描本函数体）。
  //   幂等：字段已存在则跳过（load 与 import 两条路径各跑一次，结果相同）。
  2: (d) => {
    // ⚠️ 「已存在则原样保留」——**不规范化**（v4.0 · B1 盲审中项④）：
    //   原实现是 `if (!Array.isArray(d.events)) d.events = []`，对**同名既有键**是「改写」
    //   （用户手改档 / 未来版本档里的 events 会被强制改成 [] ⇒ 原值销毁 ⇒ 回退后连键都没了
    //   ⇒ 永久丢失）。契约是「只增不删不覆盖」⇒ 已存在就一个字都不动。
    if (!("events" in d)) d.events = [];
    if (!("eventSeq" in d)) d.eventSeq = 0;
  },
};

// 读取数据档自带的 schema 版本：缺失/非法一律按 0（= 存量老档，跑全部迁移）。
// ⚠️ 兜底用途：**主判据是运行期标记 SCHEMA_KEY**（见 _applyMigrations）——
//   schema 不进 Store.data（用户数据零污染），所以数据档里通常**没有**这个字段。
function dataSchemaVersion(d) {
  const v = d && d.__schema;
  return (typeof v === "number" && isFinite(v) && v >= 0) ? v : 0;
}

// 按注册表把一份数据档从其当前版本迁移到 DATA_SCHEMA_VERSION。
// 返回 { changed, from, to }。纯函数语义：不写盘（调用方决定何时 save）。
//
// ⚠️ fromVersion 参数是**必须的**（盲审抓到的严重缺陷）：
//   原实现只用 d.__schema 取起始版本，而全仓从不写这个字段 ⇒ 起始版本恒为 0
//   ⇒ 迁移注册表**永远从 v0 全量重放** ⇒ 一旦加入非幂等的 v2 步骤，
//   每次 load/import/rollback 都会对所有用户重复执行——正是本机制要防的灾难。
//   正确用法：_applyMigrations 传入从 SCHEMA_KEY 读到的运行期版本。
function applySchemaMigrations(d, fromVersion, registry) {
  const from = (typeof fromVersion === "number" && isFinite(fromVersion) && fromVersion >= 0)
    ? fromVersion
    : dataSchemaVersion(d);   // 未给起始版本 ⇒ 兜底读数据档自带标记
  // registry 可覆盖（**仅供测试做变异验证**：传空表可证明断言真的在测注册表）
  const reg = registry || SCHEMA_MIGRATIONS;
  let changed = false;
  for (let v = from + 1; v <= DATA_SCHEMA_VERSION; v++) {
    const step = reg[v];
    if (!step) continue;   // 无该版本迁移步骤 = 该版本无结构变化，跳过
    step(d);
    changed = true;
  }
  return { changed, from, to: DATA_SCHEMA_VERSION };
}

// ============ v4.0（B1）：schema 回退配方 ============
// 按**配方里记录的路径**删除字段，把数据档退回「迁移前」形态。
// 纯函数语义：不写盘（调用方决定何时 save）。
//
// ⚠️ 为什么用「配方」而不是「整档快照」：整档快照与主档同量级，两份并存会撑爆
//   localStorage 5MB 配额（导入上限同值）⇒ 用户反而回退不了。配方体积 O(字段数)。
// ⚠️ 只删「本次迁移链**实际新增**的路径」⇒ 用户在迁移期间产生的新数据（学习记录等）
//   **不会**被误删 —— 回退的是**格式**，不是用户数据。
// ⚠️ 参数是**路径数组**而不是版本号（v4.0 · B1 盲审后修订）：
//   实际新增哪些路径**依赖迁移前的数据**（同名键已存在 ⇒ 那一步不会新增），
//   静态表说不准 ⇒ 由 _writeRollbackRecipe 按当时的档现算并写进配方。
function applyRollbackRecipe(d, paths) {
  const removed = [];
  for (const p of (Array.isArray(paths) ? paths : [])) {
    if (deletePath(d, p)) removed.push(p);
  }
  return removed;
}

// 点号路径的存在性判断（如 "events"、"user.darkMode"）。
// ⚠️ 用 `in` 而不是 `!== undefined`：字段存在但值为 undefined 时，JSON 序列化后它并不在盘上
//   ⇒ 这种「内存里有、盘上没有」的字段，迁移会覆盖它 ⇒ 必须记进配方才能回退干净。
function hasPath(d, path) {
  if (!d || typeof path !== "string" || !path) return false;
  const parts = path.split(".");
  let cur = d;
  for (const p of parts) {
    if (!cur || typeof cur !== "object") return false;
    if (!(p in cur)) return false;
    cur = cur[p];
  }
  return true;
}

// 按点号路径删除一个字段（如 "events"、"user.deviceId"）。返回是否真的删掉了东西。
// ⚠️ 只删**自己这一层**的键，不碰用户数据：路径表由 ROLLBACK_PATHS 白名单驱动。
function deletePath(d, path) {
  if (!d || typeof path !== "string" || !path) return false;
  const parts = path.split(".");
  let cur = d;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur || typeof cur !== "object") return false;
    cur = cur[parts[i]];
  }
  if (!cur || typeof cur !== "object") return false;
  const last = parts[parts.length - 1];
  if (!(last in cur)) return false;
  delete cur[last];
  return true;
}
