// ============ Store: localStorage 层 ============
// v3.95.0：导入卷净化用的选项字母表（A~H）——与解析器 20-import-exam-parser.js 的 OPT_LETTERS 同源。
//   ⚠️ 两处必须一致：净化按「第 i 项首字母 === 字母表[i]」判连续唯一，
//   解析器按同一口径产出 ⇒ 解析出来的题必能通过净化，解析器放过的坏题必被净化挡住。
const OPT_LETTERS_IMPORT = "ABCDEFGH";
// 本机 ID 生成（v4.0 · B1）：deviceId / archiveId。
// ⚠️ 不用 crypto.randomUUID：① 老 WebView 未必有 ② 测试要可控可复现。
//   碰撞概率对本场景（单设备单档案）足够。
function genLocalId(prefix) {
  // ⚠️ **不得使用 Math.random()**（v4.0 · B2 实测踩坑）：影子日志在装载期就要生成 deviceId，
  //   而 A/B 逐字对照的基线捕获会**固定 Math.random 的调用序列** ⇒ 任何新增的随机调用都会
  //   改变后续抽题结果 ⇒ 界面逐字对照假红（实测 6/14 项差异，差异内容是「抽到了不同的题」）。
  //   ⇒ 唯一性改用 crypto.randomUUID（可用时，不消耗 Math.random 序列）+ 时间戳 + 自增计数。
  try {
    if (typeof crypto !== "undefined" && crypto && typeof crypto.randomUUID === "function") {
      return prefix + "-" + crypto.randomUUID();
    }
  } catch (e) { /* 老 WebView / 非安全上下文 ⇒ 走下面的兜底 */ }
  _idSeq = (_idSeq || 0) + 1;
  return prefix + "-" + Date.now().toString(36) + "-" + _idSeq.toString(36);
}
// 本机 ID 的自增序号（genLocalId 兜底路径用；不消耗 Math.random ⇒ 不影响 A/B 基线）。
let _idSeq = 0;
// 设备身份的**会话级缓存**（v4.0 · B1 盲审低项⑧）：写盘失败时也不重新生成
// ⇒ deviceId() 在同一会话内恒定 ⇒ 事件归属不漂移。
let _deviceIdsCache = null;

// ============ v4.0（B2 批）：事件打点登记表 ============
// ⚠️ 背景：影子事件日志是**写路径打点、读路径零改动**（界面必须逐字不变）。
//   事件内核 EventLog（顶层 const，与 Store 同级作用域）负责落盘；
//   本表只声明「哪个写方法打哪种事件」，判定口径供门禁逐条审计。
// ⚠️ 身份口径：题目身份三元组 = cid + qid + qtype（跨设备对齐用）；
//   fp **只是本地落盘键**（重放要写回既有表），**不得**当作身份。
// EVENT_SOURCES：学习动作写方法 → 该方法打的事件类型（数组）
const EVENT_SOURCES = {
  recordAnswer: ['question.answered'],
  addWrong: ['question.answered'],
  recordNodeAnswer: ['node.answered'],
  addXp: ['xp.gained'],
  toggleFlag: ['flag.set'],
  cardRemember: ['card.reviewed'],
  cardForget: ['card.reviewed'],
  setNodeProgress: ['progress.set'],
  unlockAchievement: ['achievement.unlocked'],
  incrementDailyTask: ['daily.task'],
  recordExamScore: ['exam.submitted'],
  clearWrongBook: ['wrong.cleared'],
  reviewEnroll: ['review.enrolled'],
  reviewCorrect: ['review.correct'],
  srsCorrect: ['srs.promoted'],
  saveResumeSession: ['session.saved'],
  clearResumeSession: ['session.cleared'],
  setActiveTrack: ['track.changed'],
  addTrack: ['track.changed'],
  updateTrack: ['track.changed'],
  removeTrack: ['track.changed'],
  markBackup: ['profile.changed'],
  logSpeed: ['profile.changed'],
  recordCorrect: ['profile.changed'],
  recordWrong: ['profile.changed'],
  recordQuizDone: ['profile.changed'],
  recordWriteDone: ['profile.changed'],
  clearFlags: ['profile.changed'],
  _syncExamDayMirror: ['profile.changed']
};
// EVENT_EXEMPT：基础设施写方法 → 豁免理由（**理由必须非空**；门禁会逐条打印供审计）
const EVENT_EXEMPT = {
  load: '读取与装配数据，不是用户学习动作',
  _migrate: '字段补默认值（幂等），不是用户学习动作',
  _sanitizeImported: '导入净化（改的是用户数据本身，不是学习行为）',
  _applyMigrations: '数据格式迁移，不是用户学习动作',
  rollbackPreImport: '撤销导入（恢复旧档），不是用户学习动作',
  rollbackToV1: '回退数据格式，不是用户学习动作',
  _fsrsMigrateAll: 'FSRS 旧字段迁移（幂等），不是用户学习动作',
  _checkDailyReset: '每日重置（streak/每日任务由本地日期派生，跨设备语义另议）'
};

// ============ v4.0（B2 批）：事件身份辅助 ============
// 题目对象的身份：cid + qid + qtype + fp。
//   · qid 优先取题对象自带值（题库管线 / 05-runtime 的 _tagQuestions 已补），
//     缺失时按 qidOf(cid, stem) 现算（同一算法 ⇒ 与服务端寻址口径一致）。
//   · qtype 取题对象的 qt 标记（single/multi/match/cloze/essay），缺失按 'single'。
//   · fp 取本文件既有的 _qFp（本地落盘键，**不是**身份）。
// ⚠️ qidOf 定义在 05-runtime.js（同一拼接作用域，运行时才调用 ⇒ 不受加载顺序影响）。
function eventIdentityOf(cid, question) {
  const q = question || {};
  const stem = q.stem || "";
  return {
    cid: cid == null ? null : cid,
    qid: q.qid || (cid ? qidOf(cid, stem) : null),
    qtype: q.qt || "single",
    fp: Store._qFp(stem)
  };
}
// 只有题干/文本（无题对象）的身份：同上，但 qid 由文本现算、qtype 取默认单选。
function eventIdentityByStem(cid, stem) {
  const s = stem || "";
  return {
    cid: cid == null ? null : cid,
    qid: cid ? qidOf(cid, s) : null,
    qtype: "single",
    fp: Store._qFp(s)
  };
}

const Store = {
  KEY: "zk_quiz_app_v1",  // ⚠️ 历史键名保留（v5.0.0 改名「时习 / shixi」后不改键名 ⇒ 已有学习数据可直接继续用）
  VERSION: "5.0.0",  // v5.0.0：项目改名「时习 / shixi」（产物 shixi-mobile.html、内核 shixi-core、展示文案统一换新名）
  DATA_SCHEMA_VERSION,
  data: null,
  // 间隔梯度（v3.55.0 起不再是排程依据）：FSRS 接管到期日计算后，梯度仅作
  // 存档迁移（fsrsMigrate box→stability）与 box 上限（srsCorrect/reviewCorrect/cardRemember
  // 以其长度封顶）引用——注意它仍是现役常量，不是纯展示。历史注释保留备查。
  SRS_INTERVALS: [1, 2, 4, 7, 15],
  // 毕业稳定性阈值（天）：v3.55.0 起「毕业 = 稳定性 ≥ 21 天且本次答对」。
  // v3.60.0（R4）收进常量——此前 21 硬编码三处（srsCorrect/reviewCorrect/cardRemember），调参要同步三处。
  SRS_GRAD_STABILITY: 21,
  // 毕业题重入间隔（v3.35.0）：梯度末档 15 天的下一跳。毕业满 30 天自动回流日常排期，
  // 不再干等考前 14 天线——长间隔段恰是遗忘最快、最需要维持复现的时段
  SRS_GRAD_GAP_DAYS: 30,

  load() {
    let raw = null;
    try { raw = localStorage.getItem(this.KEY); } catch (e) { raw = null; }
    let parsed = null;
    if (raw) {
      try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
      // 结构校验：JSON 合法但不是本应用数据（写错 key / 外部污染）与损坏同路处理
      if (!parsed || typeof parsed !== "object" || !parsed.user || !parsed.progress) parsed = null;
      if (parsed === null) {
        // 损坏隔离（v3.18.0）：原 raw 挪独立键保存，绝不让默认档覆盖后无迹可寻；
        // 键形如 zk_quiz_app_v1_corrupt_<epochMs>，用户在置顶告警条确认处置后才清除
        try { localStorage.setItem("zk_quiz_app_v1_corrupt_" + Date.now(), String(raw).slice(0, 200000)); } catch (e) {}
      }
    }
    this.data = parsed || this._default();
    // 数据 schema 迁移（阶段 1-A）：按注册表把数据档迁移到当前 schema 版本。
    // 存量老档（无 schema 标记）按 v0 处理 ⇒ 跑全部迁移 ⇒ **老档零丢失**（硬约束 C-1）。
    // 迁移注册表只加不改 ⇒ 老档的回放路径永远稳定。
    this._applyMigrations();
    this._migrate();
    this._fsrsMigrateAll();
    this._checkDailyReset();
    // 防抖窗口兜底（v3.15.0）：页面卸载/切后台时立即落盘。pagehide 是移动端 WebView 可靠的
    // 卸载必经点（beforeunload 不可靠）；load 会被 init 重复调用，须防重复注册。
    if (!this._flushBound) {
      this._flushBound = true;
      window.addEventListener("pagehide", () => this.flush());
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") this.flush(); });
    }
    // v4.0（B2 批）：绑定事件日志内核。
    // ⚠️ 放在 load() 末尾（不是 boot 里调一次）：导入 / 回滚会**整体替换** this.data
    //   ⇒ 每次 load 都要重新绑定，否则事件会写进已废弃的旧 data。
    // ⚠️ EventLog 是顶层 const（定义在 27-event-log.js，排在 21-boot.js 之前）
    //   ⇒ 执行到这里时已初始化，无 TDZ 问题。
    try { EventLog.init(this); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    // v4.0（B2）：首次启用事件日志时快照一次**计数基线**（幂等：已有基线不覆盖）。
    //   ⇒ 老用户装上日志后，事件增量 + 基线 == 现在的派生计数 ⇒ 对账才可能为绿。
    try { this._snapshotEventBaseline(); } catch (e) { /* 基线缺失只影响对账，不影响功能 */ }
  },

  // ============ 导入回滚点（阶段 1-A · 硬约束 C-3）============
  // 导入是**破坏性整档覆盖**：此前无 undo ⇒ 用户导错档只能靠「之前导出过」碰运气。
  // 导入前把当前整档快照到独立键 PREIMPORT_KEY，导入后可一键撤销回导入前状态。
  // 快照存独立键（不进 Store.data、不进备份）⇒ 对用户数据零污染。
  _snapshotPreImport() {
    try {
      const payload = JSON.stringify({
        at: Date.now(),
        schema: DATA_SCHEMA_VERSION,
        app: this.VERSION,
        data: this.data
      });
      localStorage.setItem(PREIMPORT_KEY, payload);
      return true;
    } catch (e) {
      // 配额不足/隐私模式 ⇒ 快照失败**不阻断导入**（导入本身有 confirm 二次确认兜底）
      ErrLog.push({ t: Date.now(), type: "error", msg: "回滚点快照失败:" + (e && e.message || e) });
      return false;
    }
  },

  // 是否存在可用的回滚点
  hasPreImport() {
    try { return !!localStorage.getItem(PREIMPORT_KEY); } catch (e) { return false; }
  },

  // 撤销上一次导入：把数据恢复到导入前的快照。返回 true=已恢复，false=无快照或恢复失败。
  // ⚠️ 顺序纪律（盲审抓到的阻断缺陷）：**必须先读出快照**，再恢复。
  //   若在恢复前把「当前档」写回 PREIMPORT_KEY，「导入前」快照会被覆盖 ⇒ 撤销读回自己
  //   ⇒ 静默失败（toast 还报成功）+ 导入前的数据被彻底销毁。
  // 设计取舍（盲审复核指出 redo 键是「死代码 + 配额泄漏」）：**不做 redo 机制**——
  //   撤销即消费快照，不留第二份整档副本（副本体积与主档相当，白占 5MB 配额）。
  //   用户若撤销后想回到导入后的状态，重新导入刚才那份备份文件即可（文件在用户手里）。
  rollbackPreImport() {
    let payload = null;
    try { payload = JSON.parse(localStorage.getItem(PREIMPORT_KEY) || "null"); } catch (e) { payload = null; }
    if (!payload || !payload.data || !payload.data.user || !payload.data.progress) return false;
    this.data = payload.data;
    // ⚠️ 用**快照自带**的 schema 起跑（v4.0 · B1 盲审严重③同类）：本机运行期标记可能与
    //   快照的实际形态不一致 ⇒ 恢复后从错误版本起跑 ⇒ 迁移与标记错位。
    try { if (typeof payload.schema === "number" && isFinite(payload.schema)) localStorage.setItem(SCHEMA_KEY, String(payload.schema)); } catch (e) { /* 忽略 */ }
    // 恢复的档可能来自更早的 schema 版本 ⇒ 照样跑一遍迁移（幂等）
    this._applyMigrations();
    this._migrate();
    this._fsrsMigrateAll();
    this._checkDailyReset();
    this.save();
    this.flush();
    // 快照已消费 ⇒ 清掉，避免「撤销」按钮反复点出同一份旧档，也避免占配额
    try { localStorage.removeItem(PREIMPORT_KEY); } catch (e) { /* 忽略 */ }
    return true;
  },
  // 数据 schema 迁移（阶段 1-A）：读运行期版本标记 → 按注册表迁移 → 回写版本标记。
  // 独立键 SCHEMA_KEY 存的是「本机这份数据是什么格式」，与 Store.data（用户数据）分开。
  // 标记缺失 = 存量老档 = v0 ⇒ 跑全部迁移（不丢任何字段，因为迁移只加不删）。
  _applyMigrations(fromVersion) {
    // 起始版本：显式传入优先（导入路径用**备份自身的** schema 版本）；
    // 否则读本机运行期标记（load / 撤销路径用）。
    let v;
    if (typeof fromVersion === "number" && isFinite(fromVersion) && fromVersion >= 0) {
      v = fromVersion;
    } else {
      v = 0;
      try {
        const raw = localStorage.getItem(SCHEMA_KEY);
        const n = raw === null ? 0 : parseInt(raw, 10);
        if (typeof n === "number" && isFinite(n) && n >= 0) v = n;
      } catch (e) { v = 0; }
    }
    // ⚠️ v4.0（B1）：**迁移前**写回退配方（顺序纪律：必须在 applySchemaMigrations 之前）。
    //   配方记录「这次迁移新增了哪些字段路径」+ 起始版本 ⇒ 回滚时按路径删除，与迁移前逐字相同。
    //   顺序反了 ⇒ 配方描述的是迁移后的形态 ⇒ 回滚无效（静默失败，最坏的一种）。
    this._writeRollbackRecipe(v);
    // 把起始版本传进迁移函数（盲审复核抓出：原实现丢弃了它，导致注册表永远从 v0 全量重放）
    const r = applySchemaMigrations(this.data, v);
    // ⚠️ 顺序纪律（v4.0 · B1 盲审严重③）：**先落数据、后推版本标记**。
    //   反过来（先推标记后落盘）会留下「标记=2 但盘上数据缺 v2 字段」的**持久不一致态**：
    //   下次 load 读到标记=2 ⇒ 跳过迁移 ⇒ 数据永久缺 events/eventSeq，而标记声称 schema 2。
    if (r.changed || v !== DATA_SCHEMA_VERSION) {
      try { this.save(); this.flush(); } catch (e) { /* 忽略 */ }
      // 版本标记回写（迁移后）——写入失败不影响本次会话（下次 load 会重跑，幂等）。
      try { localStorage.setItem(SCHEMA_KEY, String(DATA_SCHEMA_VERSION)); } catch (e) { /* 配额/隐私模式：忽略 */ }
    }
    return r;
  },

  // ============ v4.0（B1）：schema 回退配方 + 设备身份 ============
  // 运行期 schema 版本（读 SCHEMA_KEY；缺失/非法 = 0 = 存量老档）。
  schemaVersion() {
    try {
      const raw = localStorage.getItem(SCHEMA_KEY);
      const n = raw === null ? 0 : parseInt(raw, 10);
      return (typeof n === "number" && isFinite(n) && n >= 0) ? n : 0;
    } catch (e) { return 0; }
  },

  // 写回退配方：记录「本次迁移链**实际**新增的字段路径」。
  // 配方 = { from, to, paths[], at }：from = 迁移前版本；to = 目标版本；paths = 实际新增路径。
  // ⚠️ 「实际」而非静态表（v4.0 · B1 盲审中项④）：同名键**已存在**时迁移不会新增它
  //   （也不该改写它）⇒ 若把它写进配方，回退时会把用户原有的键删掉 ⇒ 原值永久丢失。
  // ⚠️ 覆盖写而非「已有则不覆盖」（盲审低项⑨）：配方描述的是**当前档**的这次迁移；
  //   导入新档后旧配方已失效（对应的是被覆盖掉的旧档）⇒ 必须重写，否则语义失配。
  // ⚠️ 配额不足时**不阻断迁移**（回退能力降级而已，学习功能不能因此瘫掉）。
  _writeRollbackRecipe(fromVersion) {
    const paths = [];
    for (let v = fromVersion + 1; v <= DATA_SCHEMA_VERSION; v++) {
      for (const p of (MIGRATION_ADDED_PATHS[v] || [])) {
        if (paths.indexOf(p) < 0 && !hasPath(this.data, p)) paths.push(p);
      }
    }
    if (!paths.length) return false;   // 本次迁移不新增字段 ⇒ 无需回退配方
    try {
      // ⚠️ **同一 from 版本不覆盖**（v4.0 · B4 修）：页面初始化会多次走 load() ⇒
      //   第一次写配方时数据还没有 v1 步补的字段（user.examDay 等）⇒ 算出的路径**最全**；
      //   第二次 load 时那些字段已存在 ⇒ 算出的路径**更少** ⇒ 若覆盖，第一次的完整记录就丢了
      //   ⇒ 回退后「与迁移前逐字相同」不成立（少删了几个字段）。
      //   ⇒ 同一 from ⇒ 保留先写的那份（更全的）；只有 from 变了（导入旧档）才重写。
      try {
        const old = JSON.parse(localStorage.getItem(SCHEMA_ROLLBACK_KEY) || "null");
        if (old && old.from === fromVersion) return false;
      } catch (e) { /* 旧配方损坏 ⇒ 覆盖 */ }
      localStorage.setItem(SCHEMA_ROLLBACK_KEY, JSON.stringify({
        from: fromVersion, to: DATA_SCHEMA_VERSION, paths: paths, at: Date.now()
      }));
      return true;
    } catch (e) { return false; }
  },

  // 是否存在可用的 schema 回退配方（个人页按钮据此显示）。
  hasRollbackRecipe() {
    try {
      const r = JSON.parse(localStorage.getItem(SCHEMA_ROLLBACK_KEY) || "null");
      return !!(r && Array.isArray(r.paths) && r.paths.length);
    } catch (e) { return false; }
  },

  // 回退到上一个 schema 版本（v4.0 · B1）：按配方删除「v2 新增的字段路径」⇒ 与迁移前**逐字相同**。
  // 返回 true = 已回退；false = 无配方（从未迁移过 / 已回退过）。
  // ⚠️ 必须同时把运行期版本标记写回起始版本 —— 否则下次 load 会把档又迁回 v2 ⇒ 回退形同虚设。
  // ⚠️ 只删「迁移新增的路径」⇒ 用户在迁移期间新产生的学习数据**不会**被误删（回退的是格式，不是数据）。
  rollbackToV1() {
    let recipe = null;
    try { recipe = JSON.parse(localStorage.getItem(SCHEMA_ROLLBACK_KEY) || "null"); } catch (e) { recipe = null; }
    if (!recipe || !Array.isArray(recipe.paths) || !recipe.paths.length) return false;
    // ⚠️ 只删「本次迁移链**实际新增**的路径」⇒ 与迁移前**逐字相同**。
    //   （含 v0 存量老档：v1 步补的 user.darkMode / user.examDay 也在配方里 ⇒ 一并还原
    //     ⇒ 连老档都能回到迁移前逐字相同；这正是盲审严重①指出的缺口。）
    applyRollbackRecipe(this.data, recipe.paths);
    const from = (typeof recipe.from === "number" && isFinite(recipe.from) && recipe.from >= 0) ? recipe.from : 0;
    // ⚠️ 落盘顺序同 _applyMigrations：先落数据、后写标记 ⇒ 标记与盘上形态始终一致
    //   （否则会出现「标记=2 但盘上缺 v2 字段」的持久不一致态 —— 盲审严重③）。
    this.save();
    this.flush();
    try { localStorage.setItem(SCHEMA_KEY, String(from)); } catch (e) { /* 配额/隐私模式：忽略 */ }
    try { localStorage.removeItem(SCHEMA_ROLLBACK_KEY); } catch (e) { /* 忽略 */ }
    return true;
  },

  // 设备身份 / 档案身份（v4.0 · B1）：存**独立键** DEVICE_KEY，不进 Store.data、不进备份。
  // ⚠️ 为什么独立键：身份必须在「迁移 → 回滚 → 再迁移」之后**保持不变**（多设备同步靠它认设备）。
  //   若放进 Store.data 并由迁移生成，回滚会连身份一起销毁 ⇒ 再迁移生成新身份 ⇒ 设备被当成新设备。
  _deviceIds() {
    // ⚠️ 模块级缓存（v4.0 · B1 盲审低项⑧）：写盘失败（隐私模式 / 配额满）时若每次都重新生成
    //   ⇒ 同一会话内 deviceId() 每次都变 ⇒ 事件归属漂移 ⇒ 生成一次就缓存住。
    if (_deviceIdsCache) return _deviceIdsCache;
    let v = null;
    try { v = JSON.parse(localStorage.getItem(DEVICE_KEY) || "null"); } catch (e) { v = null; }
    if (!v || typeof v !== "object" || Array.isArray(v)) v = {};
    let changed = false;
    if (typeof v.deviceId !== "string" || !v.deviceId) { v.deviceId = genLocalId("d"); changed = true; }
    if (typeof v.archiveId !== "string" || !v.archiveId) { v.archiveId = genLocalId("a"); changed = true; }
    if (changed) {
      try { localStorage.setItem(DEVICE_KEY, JSON.stringify(v)); } catch (e) { /* 配额/隐私模式：忽略 */ }
    }
    _deviceIdsCache = v;
    return v;
  },
  deviceId() { return this._deviceIds().deviceId; },

  // ============ v4.0（B2 批）：事件日志的**计数基线** ============
  // 老用户既有的 qStats / wrongBook / nodeStats / xp 是「自起源累计」，而事件 fold 只是
  // 「装日志之后产生的增量」⇒ 两者直接相比**必然恒红**。
  // ⇒ 启用事件日志时快照一次基线（独立键，不进用户数据/不进备份），对账时由内核合并。
  // ⚠️ 基线必须**固定**（不能每次现算）⇒ 读独立键。
  // ⚠️ 重置全部数据后基线会过期（对账会红）⇒ 已修（v4.0 · T-09）：
  //   resetAll() 现在会**一并清掉基线独立键** ⇒ 重置后派生计数归零、基线重新快照为 0 ⇒ 对账仍绿。
  eventLogBaseline() {
    try {
      const raw = localStorage.getItem(EVENTBASE_KEY);
      if (!raw) return null;
      const b = JSON.parse(raw);
      return (b && typeof b === 'object') ? b : null;
    } catch (e) { return null; }
  },
  // 首次启用事件日志时快照一次基线（幂等：已有基线不覆盖）。
  _snapshotEventBaseline() {
    try {
      if (localStorage.getItem(EVENTBASE_KEY)) return;
      const d = this.data || {};
      const base = { qStats: {}, wrongBook: {}, nodeStats: {}, xp: 0 };
      const qStats = d.qStats || {};
      for (const cid of Object.keys(qStats)) {
        const byFp = qStats[cid] || {};
        for (const fp of Object.keys(byFp)) {
          const q = byFp[fp] || {};
          base.qStats[cid] = base.qStats[cid] || {};
          base.qStats[cid][fp] = { t: q.t || 0, c: q.c || 0 };
        }
      }
      const wrongBook = d.wrongBook || {};
      for (const cid of Object.keys(wrongBook)) {
        const byFp = wrongBook[cid] || {};
        for (const fp of Object.keys(byFp)) {
          const w = byFp[fp] || {};
          base.wrongBook[cid] = base.wrongBook[cid] || {};
          base.wrongBook[cid][fp] = { wrongTimes: w.wrongTimes || 0 };
        }
      }
      const nodeStats = d.nodeStats || {};
      for (const cid of Object.keys(nodeStats)) {
        const byType = nodeStats[cid] || {};
        for (const ty of Object.keys(byType)) {
          const byNode = byType[ty] || {};
          for (const nid of Object.keys(byNode)) {
            const n = byNode[nid] || {};
            base.nodeStats[cid] = base.nodeStats[cid] || {};
            base.nodeStats[cid][ty] = base.nodeStats[cid][ty] || {};
            base.nodeStats[cid][ty][nid] = { t: n.t || 0, c: n.c || 0 };
          }
        }
      }
      base.xp = (d.user && typeof d.user.xp === 'number') ? d.user.xp : 0;
      localStorage.setItem(EVENTBASE_KEY, JSON.stringify(base));
    } catch (e) { /* 配额/隐私模式：基线缺失只影响对账，不影响学习功能 */ }
  },
  archiveId() { return this._deviceIds().archiveId; },

  // 字段迁移：导入旧备份/新增字段时补默认值
  _migrate() {
    if (!this.data.user.theme) this.data.user.theme = "default";
    if (!this.data.user.fontScale) this.data.user.fontScale = 1;
    if (this.data.user.lastBackupAt === undefined) this.data.user.lastBackupAt = null;
    if (this.data.user.examDay === undefined) this.data.user.examDay = null;   // 人类月份 [y,m,d]；null = 用默认考期
    if (!this.data.achievements) this.data.achievements = [];
    if (!this.data.stats) this.data.stats = { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 };
    if (!this.data.wrongBook) this.data.wrongBook = {};
    if (!this.data.reviewSched) this.data.reviewSched = {};   // 复习排期（v3.35.0）：首次答对的知识点排期
    if (!this.data.nodeStats) this.data.nodeStats = {};
    // v3.82.0：按科目分桶的三张表（progress / wrongBook / nodeStats）**补齐新科目空桶**。
    //   只增不删 ⇒ 老档三门自考的数据逐字不动（老档零影响）；新科目（101/201）先空着。
    COURSE_ORDER.forEach(cid => {
      if (!this.data.progress[cid]) this.data.progress[cid] = {};
      if (!this.data.wrongBook[cid]) this.data.wrongBook[cid] = {};
      if (!this.data.nodeStats[cid]) this.data.nodeStats[cid] = {};
    });
    if (!this.data.cardSRS) this.data.cardSRS = {};
    if (!this.data.dailyLog) this.data.dailyLog = {};
    if (!this.data.examLog) this.data.examLog = [];   // 模考/整卷成绩流水（学习报告数据源）
    if (!this.data.qflags) this.data.qflags = {};   // 存疑题标记（v3.12.0）：cid|指纹 → {at, raw}，随备份导出
    if (!this.data.planLog) this.data.planLog = {};   // 今日计划（v3.13.0）：日期 → {cid, nodeId, nodeName, weakRight}，跨天自然失效
    if (this.data.savedSession === undefined) this.data.savedSession = null;
    if (!this.data.savedSessions) this.data.savedSessions = {};   // v3.43.0：按节点索引的存档字典（多节点并存）
    if (!this.data.importBank) this.data.importBank = {};   // v3.20.1 Q5：旧备份缺该字段，补齐防后续导入裸解引用
    if (!this.data.qStats) this.data.qStats = {};   // 每题作答统计（v3.25.0）：实测错误率 = 题面难度 + 考后 FSRS 数据源
    this._sanitizeImported();
    // 升级当天补齐新任务模板（否则 incrementDailyTask 静默丢弃当日进度）
    DAILY_TASK_TEMPLATES.forEach(t => {
      if (!this.data.user.dailyTasks[t.id]) this.data.user.dailyTasks[t.id] = { done: false, count: 0 };
    });
    // 断点续答存档 v1→v2（v3.15.0）：胖格式（questions 整题数组）转瘦格式（items 指纹+排列）。
    // 任一题指纹/排列反推失败 → 整档丢弃：宁重做一次练习，不错位续答。
    if (this.data.savedSession && Array.isArray(this.data.savedSession.questions)) {
      this.data.savedSession = this._convertSessionV1(this.data.savedSession);
    }
    // ---------- v3.82.0：多考期并存（tracks）----------
    // 老档只有**一个**考期（user.examDay 或默认常量）⇒ 迁移成**一个**默认考期 track。
    //   只增不删 ⇒ 老档的进度/错题/排期/统计**逐字不动**（硬约束：老数据零影响）。
    if (!Array.isArray(this.data.user.tracks)) this.data.user.tracks = [];
    if (!this.data.user.tracks.length) {
      const t = this._makeTrack({
        kind: "selfexam",
        label: "自考",
        examDay: this.data.user.examDay || null,
        courses: (EXAM_KINDS.selfexam ? EXAM_KINDS.selfexam.courses : ["15043", "15044", "15040"]).slice()
      });
      this.data.user.tracks.push(t);
      this.data.user.activeTrackId = t.id;
    } else {
      // 激活 id 失效（导入的旧备份 / 手工删过）⇒ 回落到第一个未归档考期
      const ts = this.data.user.tracks.filter(x => x && typeof x === "object");
      if (!ts.some(x => x.id === this.data.user.activeTrackId)) {
        const pick = ts.find(x => !x.archived) || ts[0];
        this.data.user.activeTrackId = pick ? pick.id : null;
      }
    }
    this._syncExamDayMirror();
  },

  // ---------- v3.82.0：考期（track）存取层 ----------
  // 设计要点：
  //   ① 考期挂在**用户目标**上，不挂在科目上（同一门题可同时出现在多个考期）。
  //   ② 答题记录仍按科目存 ⇒ 切换/新增考期不动任何历史数据。
  //   ③ user.examDay 保留为**镜像字段**（老读点零改动），由激活考期单向同步。

  // 造一个考期对象（id 唯一化：同体系同日期重复时加序号后缀）
  _makeTrack(opts) {
    const o = opts || {};
    const kind = EXAM_KINDS[o.kind] ? o.kind : "selfexam";
    const day = (Array.isArray(o.examDay) && o.examDay.length === 3
      && o.examDay.every(n => typeof n === "number" && isFinite(n))) ? o.examDay.slice() : null;
    const base = kind + (day ? "-" + day.join("-") : "");
    let id = base, n = 2;
    const taken = this.data.user.tracks || [];
    while (taken.some(t => t && t.id === id)) { id = base + "-" + n; n++; }
    const kindDef = EXAM_KINDS[kind];
    return {
      id: id,
      kind: kind,
      label: o.label || (kindDef ? kindDef.shortName : kind),
      examDay: day,
      courses: (Array.isArray(o.courses) ? o.courses.slice()
        : (kindDef && kindDef.courses ? kindDef.courses.slice() : [])),
      createdAt: (typeof Clock !== "undefined" && Clock.now) ? Clock.now() : Date.now(),
      archived: o.archived === true
    };
  },

  // user.examDay ⇄ 激活考期的**单向镜像**（老读点零改动的关键）
  _syncExamDayMirror() {
    const t = this.getActiveTrack();
    this.data.user.examDay = t && t.examDay ? t.examDay.slice() : null;
    // v4.0（B2）：影子事件打点（⚠️ 本方法也被 _migrate 调用于装载路径 ⇒ 装载期也会记一条，属影子日志噪声）
    try { EventLog.append("profile.changed", { keys: ["examDay"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },

  getTracks() {
    return (this.data.user.tracks || []).filter(t => t && typeof t === "object");
  },

  getActiveTrack() {
    const ts = this.getTracks();
    if (!ts.length) return null;
    return ts.find(t => t.id === this.data.user.activeTrackId)
      || ts.find(t => !t.archived)
      || ts[0];
  },

  // 激活考期（切期 ⇒ 倒计时/配额/任务/归档全部跟随）
  setActiveTrack(id) {
    const t = this.getTracks().find(x => x.id === id);
    if (!t) return false;
    this.data.user.activeTrackId = id;
    this._syncExamDayMirror();
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("track.changed", { action: "activate", trackId: id }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return true;
  },

  // 新增考期（并激活它）
  addTrack(opts) {
    const t = this._makeTrack(opts);
    if (!this.data.user.tracks) this.data.user.tracks = [];
    this.data.user.tracks.push(t);
    this.data.user.activeTrackId = t.id;
    this._syncExamDayMirror();
    this.save();
    // v4.0（B2）：影子事件打点（trackId 取新建考期的 id）
    try { EventLog.append("track.changed", { action: "add", trackId: t.id }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return t;
  },

  // 改考期（日期/名称/科目集合/归档标记）
  updateTrack(id, patch) {
    const t = this.getTracks().find(x => x.id === id);
    if (!t) return null;
    const p = patch || {};
    if (Array.isArray(p.examDay) && p.examDay.length === 3) t.examDay = p.examDay.slice();
    if (typeof p.label === "string" && p.label.trim()) t.label = p.label.trim().slice(0, 40);
    if (Array.isArray(p.courses)) t.courses = p.courses.filter(c => COURSE_ORDER.indexOf(c) >= 0);
    if (typeof p.archived === "boolean") t.archived = p.archived;
    this._syncExamDayMirror();
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("track.changed", { action: "update", trackId: id }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return t;
  },

  // 删除考期（至少保留一个；删掉激活考期时顺位到下一个）
  removeTrack(id) {
    const ts = this.getTracks();
    if (ts.length <= 1) return false;
    const i = ts.findIndex(x => x.id === id);
    if (i < 0) return false;
    this.data.user.tracks = (this.data.user.tracks || []).filter(t => !t || t.id !== id);
    if (this.data.user.activeTrackId === id) {
      const rest = this.getTracks();
      const pick = rest.find(t => !t.archived) || rest[0];
      this.data.user.activeTrackId = pick ? pick.id : null;
    }
    this._syncExamDayMirror();
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("track.changed", { action: "remove", trackId: id }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return true;
  },

  // 激活考期包含的科目（配额/任务/风险卡按它算；无激活考期时回退全部科目）
  activeTrackCourses() {
    const t = this.getActiveTrack();
    if (!t) return COURSE_ORDER.slice();
    const cs = (t.courses || []).filter(c => COURSE_ORDER.indexOf(c) >= 0);
    return cs.length ? cs : COURSE_ORDER.slice();
  },

  // 存量数据 FSRS 迁移（v3.55.0，方案 3.3）：缺 stability 字段的 SRS 记录按表回填，幂等。
  // 在 _migrate（含净化）之后执行：净化白名单保留既有 FSRS 字段（见 _sanitizeSrsEntry），
  // 这里只为缺字段的老记录补齐。三张同形表共用一个迁移循环——同形表一个函数（AGENTS 纪律）。
  // 只增字段不改语义：box/due/graduated/wrongTimes 全部原样保留。
  _fsrsMigrateAll() {
    let changed = false;
    const conv = e => {
      if (!e || typeof e !== "object" || e.stability !== undefined) return;
      const m = FSRS.fsrsMigrate(e.box, e.due, e.wrongTimes, e.graduated === true);
      e.stability = m.stability;
      e.difficulty = m.difficulty;
      e.lastReview = m.lastReview;
      e.retr = m.retr;
      changed = true;
    };
    Object.values(this.data.wrongBook || {}).forEach(b => Object.values(b || {}).forEach(conv));
    Object.values(this.data.reviewSched || {}).forEach(b => Object.values(b || {}).forEach(conv));
    Object.values(this.data.cardSRS || {}).forEach(conv);
    if (changed) this.save();
  },

  // 同形表净化（v3.41.0）：错题本 wrongBook 与复习排期 reviewSched 结构同形
  // （stem/opts/ans/hint/box/due/graduated/graduatedAt），共用同一套白名单强转。
  // 曾因只给 reviewSched 写净化、漏掉 wrongBook ⇒ 畸形条目放行 ⇒ 渲染期抛错 ⇒
  // 一次渲染异常被会话守卫放大成全局砖化（刷新后再次砖化，不可自愈）。
  // minBox：错题本答错回 0 级（允许 0）；复习排期首次入排期从 1 级起（沿用既有口径）。
  // v3.55.0：白名单补 FSRS 四字段（stability/difficulty/lastReview/retr）——
  // 净化在每次 load 都跑，漏了它们 ⇒ 刚迁移的排程状态被剥掉 ⇒ 稳定性每次 load 归零重算
  // （B2 幂等断言必红；W134 首版即栽在这里）。
  // 返回 null = 该条目不合格，调用方直接剔除。
  _sanitizeSrsEntry(v, minBox) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    if (typeof v.stem !== "string" || !v.stem.trim()) return null;
    // v3.83.0：答案允许**多字母**（多选题，如 "ABD"）——此前只认单字母 ⇒
    //   多选错题条目在每次 load 的净化里被整条丢弃（return null）⇒ 用户的多选错题凭空消失。
    // v3.92.0：**放宽到 A-H** —— 考研新题型（Part B 段落池）的选项是 A–G/A–H（7~8 个），
    //   答案可以是 G/H ⇒ 只认 A-D 时，**答案落在 G/H 的匹配题错题每次 load 都被整条丢弃**
    //   （与 v3.83.0 修过的「多选错题消失」同一类缺陷）。
    // v3.95.0：字母数上限 4 ⇒ **8** —— 导入链本批已支持 5~8 选项（字母 A~H），
    //   排序题答案形如「ACBDF」（5 字母）⇒ 旧上限把这类错题**每次 load 整条丢弃**
    //   （实测：addWrong 存入成功 → _sanitizeImported 后条目数 0 ⇒ 错题凭空消失）。
    //   ⇒ 上限与导入链口径一致（A~H 至多 8 字母）。
    const ansRaw = String(v.ans || "");
    if (!/^[A-H]{1,8}$/.test(ansRaw)) return null;
    // v3.92.0：选项上限 6 ⇒ 8 —— 匹配题有 7~8 个选项，截到 6 会让**正确项本身不在选项里**
    //   ⇒ 用户在错题本重做该题永远判错。
    const opts = Array.isArray(v.opts) ? v.opts.map(o => String(o).slice(0, 200)).slice(0, 8) : [];
    if (opts.length < 2) return null;
    // v3.95.0：答案字母必须**都在本题选项里**——否则该错题在错题本重做时**永远判错**
    //   （例：ans="ABCDE" 但只有 4 个选项 ⇒ E 不存在）。
    //   ⚠️ **只在选项首字符确实是字母时**才校验 —— 异形前缀（老档/测试里的「甲. 选项一」）
    //     的首字符不是字母，此时答案字母与选项无对应关系 ⇒ 按既有口径放行，
    //     否则会把这类**合法老档错题整条丢弃**（对抗测试 W134 用「甲./乙.」前缀，
    //     实测曾因此崩溃：wb.k0 为 undefined）。
    const optLetters = opts.map(o => String(o).charAt(0));
    const allLetterOpts = optLetters.every(ch => /[A-H]/.test(ch));
    if (allLetterOpts && !ansRaw.split("").every(ch => optLetters.indexOf(ch) >= 0)) return null;
    const e = {
      stem: v.stem.slice(0, 500), opts, ans: String(v.ans),
      hint: typeof v.hint === "string" ? v.hint.slice(0, 2000) : "",
      box: Math.min(5, Math.max(minBox, Number(v.box) || minBox)),
      due: Number(v.due) || 0,
      graduated: v.graduated === true,
      graduatedAt: typeof v.graduatedAt === "string" ? v.graduatedAt.slice(0, 40) : ""
    };
    // FSRS 四字段（v3.55.0）：有合法值才带上，缺失/垃圾值留空——由 _fsrsMigrateAll 兜底回填
    const st = Number(v.stability);
    if (Number.isFinite(st) && st > 0) e.stability = Math.min(st, 36500);
    const df = Number(v.difficulty);
    if (Number.isFinite(df)) e.difficulty = Math.min(10, Math.max(1, df));
    const lr = Number(v.lastReview);
    if (Number.isFinite(lr) && lr > 0) e.lastReview = lr;
    const rt = Number(v.retr);
    if (Number.isFinite(rt) && rt >= 0 && rt <= 1) e.retr = rt;
    // v3.83.0：多选标记进净化白名单（否则每次 load 都被剥掉 ⇒ 老档里的多选错题重刷会变单选）
    // ⚠️ v3.95.0 二轮（盲审 N2）：**从答案长度反推 multi** —— 备份里若只带 `ans='AC'`
    //   而没带 multi 标记，旧口径只留答案不补标记 ⇒ 该错题被渲染成**单选**（只能选一个字母）
    //   ⇒ **永远判错**。⇒ 与 importBank 净化同口径（答案字母数 > 1 ⇒ 补 multi 标记）。
    if (v.multi === true || ansRaw.length > 1) e.multi = true;
    return e;
  },
  // v3.20.1（S1）：导入 JSON 不可信——渲染层会裸插值 streak/level/examLog 等字段，
  // 统一在此做类型白名单强转后再放行。只净化不迁移，撤销本函数即回到 v3.20.0 行为。
  _sanitizeImported() {
    const u = this.data.user;
    if (typeof u.streak !== "number" || !isFinite(u.streak) || u.streak < 0) u.streak = 0;
    if (typeof u.level !== "number" || !isFinite(u.level) || u.level < 1) u.level = 1;
    if (typeof u.hearts !== "number" || !isFinite(u.hearts) || u.hearts < 0 || u.hearts > 5) u.hearts = 5;
    if (u.maxHearts !== 5) u.maxHearts = 5;   // 缺失会让每日重置 hearts = maxHearts 产 undefined（W61 实测抓到）
    if (!u.dailyTasks || typeof u.dailyTasks !== "object") u.dailyTasks = {};   // 缺失会让 _migrate 模板循环崩（pFix 监听实测抓到）
    if (!Array.isArray(u.examDay) || u.examDay.length !== 3 || !u.examDay.every(n => typeof n === "number" && isFinite(n))) u.examDay = null;
    if (["auto", "light", "dark"].indexOf(u.darkMode) < 0) u.darkMode = "auto";   // v3.69.0 V9：深色三态规范化
    this.data.examLog = (Array.isArray(this.data.examLog) ? this.data.examLog : [])
      .filter(e => e && typeof e === "object").slice(-200).map(e => ({
        at: typeof e.at === "number" && isFinite(e.at) ? e.at : Clock.now(),
        date: typeof e.date === "string" ? e.date.replace(/[^\d-]/g, "").slice(0, 10) : "",
        course: typeof e.course === "string" ? e.course.slice(0, 8) : "",
        type: (typeof e.type === "string" && ["全真", "整卷", "冲刺"].indexOf(e.type) >= 0) ? e.type : "冲刺",
        score: Number(e.score) || 0, scored: Number(e.scored) || 0,
        correct: Number(e.correct) || 0, total: Number(e.total) || 0,
        accuracy: Number(e.accuracy) || 0,
        mcScore: Number(e.mcScore) || 0, essayScore: Number(e.essayScore) || 0,
        essayCov: Array.isArray(e.essayCov) ? e.essayCov.map(v => Number(v) || 0) : null
      }));
    const dl = (this.data.dailyLog && typeof this.data.dailyLog === "object" && !Array.isArray(this.data.dailyLog)) ? this.data.dailyLog : {};
    Object.keys(dl).forEach(k => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) { delete dl[k]; return; }   // 键必须是内部日期格式，顺带剔除 __proto__ 类键
      const v = dl[k];
      dl[k] = (v && typeof v === "object") ? { n: Number(v.n) || 0, c: Number(v.c) || 0, w: Number(v.w) || 0 } : { n: 0, c: 0, w: 0 };
    });
    this.data.dailyLog = dl;
    // qStats（v3.25.0）：每题只允许 {t 总次数, c 答对次数, lastAt}；垃圾键/垃圾值直接丢弃，
    // 星级与百分比在 diffBadge 里由数值现算，杜绝脏字符串进渲染
    const qs = (this.data.qStats && typeof this.data.qStats === "object" && !Array.isArray(this.data.qStats)) ? this.data.qStats : {};
    Object.keys(qs).forEach(cid => {
      if (!/^\w{1,12}$/.test(cid) || !qs[cid] || typeof qs[cid] !== "object" || Array.isArray(qs[cid])) { delete qs[cid]; return; }
      const book = qs[cid];
      Object.keys(book).forEach(fp => {
        const v = book[fp];
        if (!v || typeof v !== "object" || Array.isArray(v)) { delete book[fp]; return; }
        const t = Number(v.t) || 0, c = Number(v.c) || 0;
        if (t <= 0 || c < 0 || c > t) { delete book[fp]; return; }
        book[fp] = { t, c, lastAt: Number(v.lastAt) || 0 };
      });
      if (!Object.keys(book).length) delete qs[cid];
    });
    this.data.qStats = qs;
    // wrongBook（v3.41.0）：错题本白名单强转——与 reviewSched 同形，共用 _sanitizeSrsEntry。
    // 顺序：先净化错题本，再净化复习排期（互斥检查须基于净化后的错题本）。
    const wb = (this.data.wrongBook && typeof this.data.wrongBook === "object" && !Array.isArray(this.data.wrongBook)) ? this.data.wrongBook : {};
    Object.keys(wb).forEach(cid => {
      if (!/^\w{1,12}$/.test(cid) || !wb[cid] || typeof wb[cid] !== "object" || Array.isArray(wb[cid])) { delete wb[cid]; return; }
      const book = wb[cid];
      Object.keys(book).forEach(fp => {
        // 危险键（原型污染）与超长键直接剔除；应用内指纹是中文数字串，不误伤存量
        if (fp === "__proto__" || fp === "constructor" || fp === "prototype" || fp.length > 60) { delete book[fp]; return; }
        const raw = book[fp];
        const e = this._sanitizeSrsEntry(raw, 0);
        if (!e) { delete book[fp]; return; }
        e.wrongTimes = Math.max(1, Number(raw.wrongTimes) || 1);
        e.createdAt = Number(raw.createdAt) || Clock.now();
        e.lastWrongAt = typeof raw.lastWrongAt === "string" ? raw.lastWrongAt.slice(0, 40) : "";
        book[fp] = e;
      });
      if (!Object.keys(book).length) delete wb[cid];
    });
    this.data.wrongBook = wb;
    // reviewSched（v3.35.0）：复习排期白名单强转，口径同 qStats——垃圾键/垃圾值直接丢弃
    const rs = (this.data.reviewSched && typeof this.data.reviewSched === "object" && !Array.isArray(this.data.reviewSched)) ? this.data.reviewSched : {};
    Object.keys(rs).forEach(cid => {
      if (!/^\w{1,12}$/.test(cid) || !rs[cid] || typeof rs[cid] !== "object" || Array.isArray(rs[cid])) { delete rs[cid]; return; }
      const book = rs[cid];
      Object.keys(book).forEach(fp => {
        // 与错题本按指纹互斥（v3.35.1）：应用内路径靠 addWrong/enroll 维持，导入路径在此强制
        if (this.data.wrongBook?.[cid]?.[fp]) { delete book[fp]; return; }
        const e = this._sanitizeSrsEntry(book[fp], 1);
        if (!e) { delete book[fp]; return; }
        const v = book[fp];
        e.okTimes = Math.max(1, Number(v.okTimes) || 1);
        e.firstOkAt = Number(v.firstOkAt) || 0;
        book[fp] = e;
      });
      if (!Object.keys(book).length) delete rs[cid];
    });
    this.data.reviewSched = rs;
    // importBank（v3.46.0）：用户导入真题的**白名单强转**——此前**完全未净化**。
    // 攻击链（TD-03，已实测复现）：恶意备份 JSON → importBank[].ans = '<img onerror=…>'
    //   → getNodeQuestions("__import__") 原样吐出 → ${question.ans} 裸插值进 innerHTML → 任意 JS 执行。
    // 口径：键=文件名（限长 + 剔原型键）；每题只留 stem/opts/ans/hint/diff 五个字段；
    //   ans 必须匹配 /^[A-H]$/ **且落在本题选项范围内**，否则置空串（与运行时导入解析器一致
    //   ⇒ 该题不判分、不显示「正确答案」）；
    //   opts 必须 4~8 项且每项首字母为 A–H（顺带封死 data-ans 属性提前闭合那条面）；文本一律截长。
    //   v3.94.0：选项数 4→4~8、字母表 A–D→A–H（导入考研新题型卷有 7~8 个候选项）。
    const ib = (this.data.importBank && typeof this.data.importBank === "object" && !Array.isArray(this.data.importBank)) ? this.data.importBank : {};
    Object.keys(ib).forEach(fileKey => {
      if (fileKey === "__proto__" || fileKey === "constructor" || fileKey === "prototype" || fileKey.length > 120) { delete ib[fileKey]; return; }
      const list = ib[fileKey];
      if (!Array.isArray(list)) { delete ib[fileKey]; return; }
      const kept = [];
      for (const q of list) {
        if (!q || typeof q !== "object" || Array.isArray(q)) continue;
        const stem = typeof q.stem === "string" ? q.stem.slice(0, 2000) : "";
        if (!stem) continue;
        // 选项数 4~8：**超上限整题丢弃**（不静默截断 —— 截断会让第 9 项凭空消失，
        //   而用户看不出被截；解析器本身最多产出 8 项，故此条只挡损坏/恶意的备份）。
        const rawOpts = Array.isArray(q.opts) ? q.opts : [];
        if (rawOpts.length < 4 || rawOpts.length > 8) continue;
        const opts = rawOpts.map(o => (typeof o === "string" ? o.slice(0, 500) : ""));
        if (opts.some(o => !/^[A-H]/.test(o))) continue;
        // v3.95.0：选项字母必须**连续且唯一**（第 i 项首字母 === 'ABCDEFGH'[i]）——
        //   旧口径只按**位置**判答案范围（charCodeAt(0)-65 < opts.length）⇒ 两类坏题可存活：
        //     ① 字母重复（如 A,B,C,D,E,F,G,G）+ ans:'H' ⇒ 位置校验放行，但**无任何选项是 H**
        //        ⇒ 该题永远判错、且用户点不到正确答案；
        //     ② 字母重复 ⇒ 两个按钮共用同一 data-ans ⇒ 点一个高亮两个。
        //   ⇒ 字母不连续/重复 ⇒ 整题丢弃（宁可少一题，不留一道坏题）。
        let lettersOk = true;
        for (let i = 0; i < opts.length; i++) {
          if (opts[i].charAt(0) !== OPT_LETTERS_IMPORT[i]) { lettersOk = false; break; }
        }
        if (!lettersOk) continue;
        // v3.95.0：答案**逐字母**校验落在本题实际选项字母里（不再按位置范围）——
        //   多字母答案（multi 题）逐个字母都要命中。
        const ansRaw = typeof q.ans === "string" ? q.ans : "";
        let ans = "";
        if (/^[A-H]{1,8}$/.test(ansRaw)) {
          const ansLetters = ansRaw.split("");
          if (ansLetters.every(ch => opts.some(o => o.charAt(0) === ch))) ans = ansRaw;
        }
        const hint = typeof q.hint === "string" ? q.hint.slice(0, 4000) : "";
        const diff = typeof q.diff === "string" ? q.diff.slice(0, 40) : "";
        // v3.95.0：保留 multi 标记（多选/排序题）——否则净化后按**单选**语义判分：
        //   ① 集合判分失效（用户选对多个字母却被判错）；② 渲染只允许单选一个字母。
        //   ⚠️ v3.95.0（盲审抓出）：**从答案长度反推** —— 备份里若只有 ans='AC' 而没带 multi 标记，
        //   旧口径只留答案不补标记 ⇒ 该题被渲染成**单选**（只能选一个字母）⇒ 永远判错。
        //   ⇒ 判据：ans 字母数 > 1 ⇒ 该题必是多选/排序题 ⇒ 补 multi 标记。
        const item = { stem, opts, ans, hint, diff };
        if (q.multi === true || ans.length > 1) item.multi = true;
        kept.push(item);
      }
      if (kept.length) ib[fileKey] = kept; else delete ib[fileKey];
    });
    this.data.importBank = ib;
    // cardSRS（v3.58.0）：背卡 SRS 表此前是导入净化唯一的漏网同构表——畸形条目放行后
    // cardRemember 会在 NaN 上累加 box 并落盘。注意它与 wrongBook/reviewSched **不同形**
    // （纯排程状态，无 stem/opts/ans，键=课程id|卡面指纹），不能复用 _sanitizeSrsEntry
    // （那条白名单要求 stem ⇒ 会把整张表清空），单独白名单；排程字段增删须同步此处。
    const cs = (this.data.cardSRS && typeof this.data.cardSRS === "object" && !Array.isArray(this.data.cardSRS)) ? this.data.cardSRS : {};
    Object.keys(cs).forEach(k => {
      if (k === "__proto__" || k === "constructor" || k === "prototype" || k.length > 100) { delete cs[k]; return; }
      const v = cs[k];
      if (!v || typeof v !== "object" || Array.isArray(v)) { delete cs[k]; return; }
      const e = {
        box: Math.min(5, Math.max(0, Number(v.box) || 0)),
        due: Number(v.due) || 0,
        graduated: v.graduated === true,
        graduatedAt: typeof v.graduatedAt === "string" ? v.graduatedAt.slice(0, 40) : ""
      };
      const st = Number(v.stability);
      if (Number.isFinite(st) && st > 0) e.stability = Math.min(st, 36500);
      const df = Number(v.difficulty);
      if (Number.isFinite(df)) e.difficulty = Math.min(10, Math.max(1, df));
      const lr = Number(v.lastReview);
      if (Number.isFinite(lr) && lr > 0) e.lastReview = lr;
      const rt = Number(v.retr);
      if (Number.isFinite(rt) && rt >= 0 && rt <= 1) e.retr = rt;
      cs[k] = e;
    });
    this.data.cardSRS = cs;
  },

  // v1 胖存档 → v2 瘦存档。排列 p 从克隆题 opts 文本在源题中的位置反推（同题选项文本唯一，
  // 解析器已去重）；返回 null 表示放弃迁移（调用方将存档置 null）。
  _convertSessionV1(old) {
    try {
      const idx = buildStemIndex(old.course);
      const items = [];
      for (const qq of old.questions || []) {
        const f = this._qFp(qq.stem);
        const src = idx.get(f);
        if (!src) return null;
        const texts = (qq.opts || []).map(o => String(o).replace(/^[A-D]\.\s*/, ""));
        const srcTexts = (src.opts || []).map(o => String(o).replace(/^[A-D]\.\s*/, ""));
        if (texts.length !== 4 || srcTexts.length !== 4) { items.push({ f }); continue; }
        const p = texts.map(t => srcTexts.indexOf(t));
        if (p.some(i => i < 0)) return null;
        items.push({ f, p });
      }
      if (!items.length) return null;
      return { v: 2, key: old.key, course: old.course, type: old.type, id: old.id,
               index: old.index, correct: old.correct || 0, unscored: old.unscored || 0,
               combo: old.combo || 0, savedAt: old.savedAt || Date.now(), items };
    } catch (e) {
      return null;
    }
  },

  _default() {
    return {
      user: {
        xp: 0, level: 1, hearts: 5, maxHearts: 5,
        lastDaily: null, streak: 0, theme: "default", fontScale: 1,
        lastBackupAt: null, examDay: null,
        dailyTasks: {},
        // v3.82.0：多考期并存（tracks）+ 当前激活考期。
        //   tracks = 用户的目标考期列表（自考 / 考研各自独立进度与配额）；
        //   答题记录仍**按科目存**（progress/wrongBook/nodeStats），天然跨考期共享，
        //   考期只决定「倒计时 / 配额 / 任务 / 归档」跟随哪一个。
        tracks: [],
        activeTrackId: null
      },
      // ⚠️ v3.82.0：三张按科目分桶的表改为**按 COURSE_ORDER 动态生成**——
      //   接新科目只改 COURSE_ORDER 一处，不必再逐个手写科目码（漏一个就静默丢进度）。
      progress: COURSE_ORDER.reduce((o, c) => (o[c] = {}, o), {}),
      wrongBook: COURSE_ORDER.reduce((o, c) => (o[c] = {}, o), {}),
      reviewSched: {},
      nodeStats: COURSE_ORDER.reduce((o, c) => (o[c] = {}, o), {}),
      cardSRS: {},
      savedSession: null,
      dailyLog: {},
      examLog: [],
      qflags: {},
      planLog: {},
      qStats: {},
      achievements: [],
      stats: { correct: 0, total: 0, quizzesDone: 0, writesDone: 0 },
      importBank: {}
    };
  },

  _checkDailyReset() {
    const today = this._today();
    if (this.data.user.lastDaily !== today) {
      const prev = this.data.user.lastDaily;
      if (prev) {
        const prevDate = new Date(prev);
        const todayDate = new Date(today);
        const diff = Math.round((todayDate - prevDate) / 86400000);
        if (diff === 1) {
          this.data.user.streak += 1;
        } else if (diff > 1) {
          this.data.user.streak = 1;
        }
      } else {
        this.data.user.streak = 1;
      }
      this.data.user.lastDaily = today;
      if (this.data.user.maxHearts == null) this.data.user.maxHearts = 5;   // 旧档/导入档缺省防 undefined 污染
      this.data.user.hearts = this.data.user.maxHearts;
      // 重置每日任务
      this.data.user.dailyTasks = {};
      DAILY_TASK_TEMPLATES.forEach(t => {
        this.data.user.dailyTasks[t.id] = { done: false, count: 0 };
      });
      this.save();
    }
  },

  _today(now) {
    // v3.46.0：本地 pad 副本已删除，统一走 _fmtDate；now 可注入（测试可改「今天」）
    // ⚠️ v3.77.0（阶段 4 补漏）：未传 now 时走 Clock.now()（可注入时钟）⇒ 今日配额/每日任务
    //   重界/连击的「今天」口径与排期、报告窗口同源；不注入时与改造前逐字等价。
    return _fmtDate(now ? new Date(now) : new Date(Clock.now()));
  },

  save() {
    // 防抖落盘（v3.15.0）：save 只标脏，300ms 窗口合并；答一题原触发 4-7 次全量序列化，现合并为 1 次。
    // 约定：save() 后不得立刻读 localStorage 断言内容——读内存态用 Store.data，读落盘态先 flush()。
    this._dirty = true;
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(() => this.flush(), 300);
  },
  flush() {
    if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
    if (!this._dirty) return;
    try {
      localStorage.setItem(this.KEY, JSON.stringify(this.data));
      this._dirty = false;   // 写成功才清脏；失败保持 true 等重试（v3.20.1 Q4）
      if (this._flushRetry) { clearTimeout(this._flushRetry); this._flushRetry = null; }   // I13（v3.66.0）：成功撤销定时重试
    } catch (e) {
      ErrLog.push({ t: Date.now(), type: "error", msg: "flush失败:" + (e && e.message || e) });   // 顶层 const，不在 window 上
      // I13（v3.66.0）：兑现「自动重试」承诺——此前重试只挂在下一次 save()，用户停手就永远不落盘。
      // 3 秒定时重试直到成功；toast 只在突发首轮弹，持续故障由常驻横幅兜底
      if (!this._flushRetry) {
        showToast("存储写入失败（空间可能已满），3 秒后自动重试");
        showStorageWarnBanner();   // v3.44.0：存储写满是**持续性故障**（每次 flush 都失败）⇒ 必须常驻告警
        this._flushRetry = setTimeout(() => { this._flushRetry = null; this.flush(); }, 3000);
      }
    }
  },

  // XP 相关
  addXp(amount) {
    this.data.user.xp += amount;
    // 升级检查
    const newLevel = Math.floor(this.data.user.xp / 500) + 1;
    if (newLevel > this.data.user.level) {
      this.data.user.level = newLevel;
    }
    this.save();
    // v4.0（B2）：影子事件打点（amount 取本次增量，不是累加后的 user.xp）
    try { EventLog.append("xp.gained", { amount: amount }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },

  // 生命值
  // 进度
  getNodeProgress(courseId, nodeType, nodeId) {
    return this.data.progress[courseId]?.[nodeType]?.[nodeId] || null;
  },

  setNodeProgress(courseId, nodeType, nodeId, progress) {
    if (!this.data.progress[courseId]) this.data.progress[courseId] = {};
    if (!this.data.progress[courseId][nodeType]) this.data.progress[courseId][nodeType] = {};
    this.data.progress[courseId][nodeType][nodeId] = progress;
    this.save();
    // v4.0（B2）：影子事件打点（done = 该节点进度标记为 completed）
    try { EventLog.append("progress.set", { nodeType: nodeType, nodeId: nodeId, done: !!(progress && progress.completed) }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },

  // 成就
  hasAchievement(id) {
    return this.data.achievements.some(a => a.id === id);
  },

  unlockAchievement(id) {
    if (!this.hasAchievement(id)) {
      // ⚠️ v3.77.0：写入端归口 Clock（此前用真实时钟）⇒ 与报告窗口（基于 Clock.now()）同源。
      this.data.achievements.push({ id, unlockedAt: new Date(Clock.now()).toISOString() });
      this.addXp(100);
      this.save();
      // v4.0（B2）：影子事件打点（仅首次解锁才有事件）
      try { EventLog.append("achievement.unlocked", { id: id }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
      return true;
    }
    return false;
  },

  // 统计
  // R5（v3.60.0）：dailyLog「取日账→改→存回」唯一入口——_recordDaily/recordWriteDone/logSpeed
  // 三处各写一遍 {n,c,w} 取存范式，新增字段（t/q 曾各改各的）只改这一处。
  _touchDaily(mut) {
    const t = this._today();
    const e = this.data.dailyLog[t] || { n: 0, c: 0, w: 0 };
    mut(e);
    this.data.dailyLog[t] = e;
    return e;
  },
  // 按日练习量（贡献图/学习报告数据源）：n=答题数，c=答对数，w=主观自评/默写数
  _recordDaily(correct) {
    this._touchDaily(e => { e.n += 1; if (correct) e.c += 1; });
  },
  recordCorrect() {
    this.data.stats.correct += 1; this.data.stats.total += 1; this._recordDaily(true); this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["correct"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  recordWrong() {
    this.data.stats.total += 1; this._recordDaily(false); this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["wrong"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  recordQuizDone() {
    this.data.stats.quizzesDone += 1; this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["quizzesDone"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  recordWriteDone() {
    this.data.stats.writesDone += 1;
    this._touchDaily(e => { e.w = (e.w || 0) + 1; });   // 旧档无 w 字段按 0 起算，不造假回填
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["writesDone"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  // 做题速度（v3.13.0）：dailyLog 增量字段 t=累计秒 / q=计秒题数，旧档缺字段按 0 起算；
  // 封顶在数据层统一执行（Q_TIME_CAP），调用点传什么都不会撑爆日累计
  logSpeed(sec) {
    const s = Math.min(Q_TIME_CAP, Math.max(0, sec));
    this._touchDaily(e => { e.t = (e.t || 0) + s; e.q = (e.q || 0) + 1; });
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["speed"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  // 模考成绩落盘（学习报告/成绩单数据源）：整卷与冲刺共用 finishExam，按节点类型区分
  recordExamScore(entry) {
    this.data.examLog.push({
      at: Clock.now(),
      date: this._today(),
      course: entry.course,
      type: entry.type,            // "全真" | "整卷" | "冲刺"
      score: entry.score,          // 卷面得分（按题库分值现算：自考 2 / 考研单选 1 / 多选 2 / 显式 score）
      scored: entry.scored,        // 满分（组卷时逐题 Σ questionScore 现算 ⇒ 与题目口径永远一致）
      correct: entry.correct,
      total: entry.total,
      accuracy: entry.accuracy,
      mcScore: entry.mcScore,      // 全真模考：单选/主观分项（用于成绩单分项回看）
      essayScore: entry.essayScore,
      essayCov: entry.essayCov || null   // 全真模考：各主观题采分点命中率 0-100（null=未自查），考后校准预测分用
    });
    if (this.data.examLog.length > 200) this.data.examLog = this.data.examLog.slice(-200);
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("exam.submitted", { score: entry.score, total: entry.total }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  // 备份时间戳：导出成功即刷新，个人页据此显示"上次备份 N 天前"
  markBackup() {
    // ⚠️ v3.77.0：写入端归口 Clock ⇒ 与个人页「上次备份 N 天前」（读端用 Clock.now()）同源。
    this.data.user.lastBackupAt = Clock.now();
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["lastBackupAt"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },

  // 存疑题标记（v3.12.0）：刷题中发现可疑答案一键标记；raw 存题干原文（不归一化），
  // 引号码位核对留给代理侧核实流程（AGENTS 铁律 2 引号教训）
  toggleFlag(cid, stem) {
    const k = cid + "|" + this._qFp(stem);
    if (this.data.qflags[k]) {
      delete this.data.qflags[k];
      this.save();
      // v4.0（B2）：影子事件打点（取消标记 ⇒ on=false）
      try { EventLog.append("flag.set", Object.assign(eventIdentityByStem(cid, stem), { on: false })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
      return false;
    }
    this.data.qflags[k] = { at: Date.now(), raw: (stem || "").slice(0, 50) };
    this.save();
    // v4.0（B2）：影子事件打点（打上标记 ⇒ on=true）
    try { EventLog.append("flag.set", Object.assign(eventIdentityByStem(cid, stem), { on: true })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return true;
  },
  isFlagged(cid, stem) { return !!this.data.qflags[cid + "|" + this._qFp(stem)]; },
  flagCount() { return Object.keys(this.data.qflags).length; },
  flagList() {
    return Object.entries(this.data.qflags)
      .map(([key, v]) => ({ key, cid: key.split("|")[0], at: v.at, raw: v.raw }))
      .sort((a, b) => b.at - a.at);
  },
  clearFlags() {
    this.data.qflags = {}; this.save(); this.flush();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("profile.changed", { keys: ["qflags"] }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },

  // 错题本（SRS 遗忘曲线排期）
  // 梯度：答错回到第 0 级（明天再见）；答对由 FSRS 推进（间隔自动拉长），稳定性 ≥21 天且本次答对毕业移出（v3.55.0 起）。
  _qFp(stem) {
    return (stem || "").replace(/（[^）]*）/g, "").replace(/[^\u4e00-\u9fff\d]/g, "").slice(0, 40);
  },
  // 错次是永久记录：毕业只标记不删除；数据层 clearWrongBook 由个人页「清空错题本」入口调用（v3.61.0 接通），
  // 清空即删除条目（含错次与排期进度，confirm 已明示），qStats 独立不受影响
  addWrong(courseId, question) {
    const fp = this._qFp(question.stem);
    if (!fp) return 0;
    const book = this.data.wrongBook[courseId] || (this.data.wrongBook[courseId] = {});
    const prev = book[fp];
    // v3.55.0 FSRS：答错 = Again（稳定性走遗忘衰减，难度上升）；due 仍保底"明天再见"契约
    const e = {
      stem: question.stem, opts: question.opts, ans: question.ans, hint: question.hint || "",
      wrongTimes: (prev?.wrongTimes || 0) + 1,
      box: 0,                                    // 答错回到第 0 级
      createdAt: prev?.createdAt || Clock.now(),  // 首次入本时间（学习报告"新入错题"数据源，旧档无此字段）
      lastWrongAt: new Date(Clock.now()).toISOString()
    };
    // v3.83.0：多选题标记随条目落盘（错题重刷时才能按多选渲染 + 集合判分）
    //   ⚠️ 条件添加而非写 undefined —— 净化/序列化会保留 undefined 键，影响字段集合断言。
    if (question.multi === true || (prev && prev.multi === true)) e.multi = true;
    if (prev) { e.stability = prev.stability; e.difficulty = prev.difficulty; e.lastReview = prev.lastReview; }
    this._fsrsApply(e, 1, Clock.now());
    e.due = Clock.now() + 86400000;               // 明天再见
    book[fp] = e;
    if (this.data.reviewSched?.[courseId]?.[fp]) delete this.data.reviewSched[courseId][fp];   // 答错转入错题本，复习排期让位（互斥不变式）
    this.save();
    // v4.0（B2）：影子事件打点（答错入本 ⇒ correct 恒为 false）
    // ⚠️ 事件类型是 `wrong.recorded` 而不是 `question.answered`（v4.0 · B2 实测修正）：
    //   ① 普通答题的答错分支**不调 recordAnswer**（只有模考分支调）⇒ 若这里也发 question.answered，
    //      qStats.t 会**虚增**（真实答题统计没有这次）⇒ 对账必红；
    //   ② 模考分支 recordAnswer 与 addWrong **成对**⇒ 若都发 question.answered ⇒ 计数双倍 ⇒ 必红。
    //   ⇒ 错次只由 wrong.recorded 表达（内核折叠：wrong.recorded ⇒ wrongBook.wrongTimes += 1）。
    try { EventLog.append("wrong.recorded", eventIdentityOf(courseId, question)); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return book[fp].wrongTimes;
  },
  // 查询某题历史累计做错次数（不含本次）
  wrongTimesOf(courseId, question) {
    const fp = this._qFp(question.stem);
    return (fp && this.data.wrongBook[courseId]?.[fp]?.wrongTimes) || 0;
  },
  // ---- 每题作答统计（v3.25.0）----
  // 唯一写入点是 submitAnswer（全部单选模式共用），答对也记——错误率需要分母。
  // 独立于错题本：clearWrongBook 不碰它，显式清空错题不丢难度数据；
  // 原始计数落盘、星级只是派生视图，考后 FSRS 的 D 参数接管展示层时换源即可。
  qStatsOf(courseId, question) {
    const fp = this._qFp(question.stem);
    return (fp && this.data.qStats[courseId]?.[fp]) || null;
  },
  recordAnswer(courseId, question, correct) {
    const fp = this._qFp(question.stem);
    if (!fp || !question.ans) return;   // 无标准答案的题不判分也不进统计
    const book = this.data.qStats[courseId] || (this.data.qStats[courseId] = {});
    const prev = book[fp];
    book[fp] = { t: (prev?.t || 0) + 1, c: (prev?.c || 0) + (correct ? 1 : 0), lastAt: Clock.now() };
    this.save();
    // v4.0（B2）：影子事件打点（写路径；读路径零改动）
    try { EventLog.append("question.answered", Object.assign(eventIdentityOf(courseId, question), { correct: !!correct })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  // 实测难度徽标：1星<20% · 2星 20–50% · 3星 >50%（按答错次数占比）。
  // 样本 <2 次不足以估比率 → 回退作者预估标注；连预估都没有 → 空串（不显示）。
  // v4.2.0：星级改 **SVG 星形**（emoji 禁令）⇒ 这里返回 HTML 片段而非纯文本。
  // ⚠️ **两种数据形态都认**：diff 可能是新数据（数字等级）或旧备份里的星串 "⭐⭐⭐" ⇒ 走 diffLevel() 归一化。
  diffBadge(courseId, question) {
    const s = this.qStatsOf(courseId, question);
    if (s && s.t >= 2) {
      const err = Math.round((s.t - s.c) / s.t * 100);
      const lv = err > 50 ? 3 : err >= 20 ? 2 : 1;
      return starBadges(lv, 3) + " 错误率 " + err + "%";
    }
    const lv = diffLevel(question.diff);
    return lv ? "预估 " + starBadges(lv, 5) : "";
  },
  // 毕业态只读查询（v3.17.0）：结算"毕业 N 道"计数用，取代挂在题库对象上的毕业标记字段
  isGraduated(cid, stem) {
    const fp = this._qFp(stem);
    return !!(fp && this.data.wrongBook[cid]?.[fp]?.graduated);
  },
  // 复习到期日钳制：梯度 1/2/4/7/15 天（艾宾浩斯近似），但落点永不晚于考试当天——
  // 考后才复习毫无意义，越到考前越自动"收口"（与 examNear 的毕业回流配合）
  // 阶段 5：实现已下沉到 shixi-core（与服务端同源）；此处保留薄封装以维持既有调用点与签名不变。
  //   ⚠️ 行为等价：内核 clampDueToExam(due, daysLeft, now) 在 now 未传时取 Clock.now()，
  //   其 midnight(now) 与原「new Date() + setHours(0,0,0,0)」**逐字等价**。
  _clampDueToExam(due, now) {
    return clampDueToExam(due, examDaysLeft(now), now);
  },

  // FSRS 评一次并落字段（v3.55.0）：rating 3=答对/1=答错。box 仅作展示层级照旧升降；
  // due 由 FSRS 稳定性推出（保底 1 天——"明天再见"是用户裁决过的文案契约，不因排程缩短破坏）；
  // 毕业判据 = 稳定性 ≥ 21 天且本次答对（v3.55.0 起，替代"第 6 次答对"），graduated 语义不变。
  _fsrsApply(e, rating, now) {
    const elapsed = Math.max(0, (now - (e.lastReview || now)) / 86400000);
    // ⚠️ now 传入 FSRS（阶段 4）：此前 fsrsReview 内部自取 Date.now()，与本函数的 now 可能差几毫秒
    //   ⇒ elapsed（这里算）与 stability（内核算）基于不同时刻。统一传 now 后两者同源。
    const r = FSRS.fsrsReview({ stability: e.stability, difficulty: e.difficulty, lastReview: e.lastReview }, rating, now);
    e.retr = e.stability != null ? FSRS.retrievability(elapsed, e.stability) : 1;   // 本次复习时的 R 快照（诊断用）
    e.stability = r.stability;
    e.difficulty = r.difficulty;
    e.lastReview = now;
    e.due = this._clampDueToExam(now + Math.max(1, r.interval) * 86400000, now);
    return r.stability;
  },
  // R4（v3.60.0）：FSRS「答对评一次 + box 升级 + 毕业判定」唯一出口——此前
  // srsCorrect/reviewCorrect/cardRemember 三处各写一遍本段。Again 路径（addWrong/cardForget）
  // 直调 _fsrsApply 不经此。返回是否毕业；调用方保留各自的门控与返回形状。
  _fsrsPromote(e, now) {
    const stability = this._fsrsApply(e, 3, now);
    e.box = Math.min((e.box || 0) + 1, this.SRS_INTERVALS.length);
    if (stability >= this.SRS_GRAD_STABILITY) {
      e.graduated = true;
      e.due = 0;
      e.graduatedAt = new Date(Clock.now()).toISOString();
      return true;
    }
    return false;
  },
  // 答对：升级排期；毕业 = 标记保留（供考前总扫荡/临近回流），不再物理删除。
  // v3.35.0 到期门控：未到期答对不升级——间隔没真正拉开，"答对"不构成保持证据，
  // 照样升级会让连刷整本错题本在两天内凑满假毕业（毕业即忘）。
  // v3.55.0 FSRS：到期日由稳定性推出；毕业 = 稳定性 ≥ 21 天且本次答对。
  srsCorrect(courseId, question) {
    const fp = this._qFp(question.stem);
    const book = this.data.wrongBook[courseId] || (this.data.wrongBook[courseId] = {});
    const e = book[fp];
    if (!e) return { graduated: false, removed: false };
    if (e.graduated) {   // 总扫荡/回流中再答对的毕业题：刷新毕业时间（下一次重入从现在起算），保持毕业态
      e.graduatedAt = new Date(Clock.now()).toISOString();
      this.save();
      // v4.0（B2）：影子事件打点
      try { EventLog.append("srs.promoted", Object.assign(eventIdentityOf(courseId, question), { box: e.box, graduated: true })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
      return { graduated: true, removed: false };
    }
    if ((e.due || 0) > Clock.now()) return { graduated: false, removed: false, early: true };
    const now = Clock.now();
    const graduated = this._fsrsPromote(e, now);
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("srs.promoted", Object.assign(eventIdentityOf(courseId, question), { box: e.box, graduated: !!graduated })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return { graduated, removed: false };
  },
  getWrongList(courseId) {
    return Object.values(this.data.wrongBook[courseId] || {});
  },
  clearWrongBook(courseId) {
    // v4.0（B2）：影子事件打点用——清空**前**的条目（数量 + 逐条 fp）
    //   ⚠️ 必须带 fps（不只是 count）：内核要按 fps **逐条归零** wrongTimes，
    //   只给 count ⇒ 无法归属到具体条目 ⇒ 归零不到 ⇒ 对账红。
    const _evFps = Object.keys(this.data.wrongBook[courseId] || {});
    const _evCount = _evFps.length;
    this.data.wrongBook[courseId] = {};
    this.save();
    this.flush();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("wrong.cleared", { cid: courseId, count: _evCount, fps: _evFps }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  wrongCount(courseId) {
    return this.activeWrongList(courseId).length;
  },
  dueWrongCount(courseId) {
    const now = Clock.now();
    return this.activeWrongList(courseId).filter(e => (e.due || 0) <= now).length;
  },
  // 毕业题重入判定（v3.35.0）：毕业满 30 天自动回流日常排期。无 graduatedAt 的存量毕业档
  // （v3.17 前毕业）保持老行为——仅考前 14 天回流，不做数据迁移
  gradReentry(e) {
    const t = e && typeof e.graduatedAt === "string" ? Date.parse(e.graduatedAt) : 0;
    // ⚠️ v3.77.0：走 Clock.now() ⇒ 毕业回流判定可注入（此前读真实时钟）。
    return !!t && Clock.now() - t >= this.SRS_GRAD_GAP_DAYS * 86400000;
  },
  // R5（v3.60.0）：SRS 条目谓词唯一出口——「活跃」（未毕业/考前回流/毕业重入）与「活跃且到期」。
  // 此前四份手写（activeWrongList/activeReviewList/dueAllQuestions/wrong 队列拼装），
  // 改一处漏一处会让队列口径与计数口径分叉。
  entryActive(e) { return !e.graduated || examNear() || this.gradReentry(e); },
  // ⚠️ v3.77.0：默认分支走 Clock.now() ⇒ SRS 到期判定可注入（此前读真实时钟）。
  entryDue(e, now) { return (e.due || 0) <= (now == null ? Clock.now() : now); },
  // 在册（未毕业）题 + 毕业满 30 天的重入题；考前 14 天内毕业题全员回流
  activeWrongList(courseId) {
    return this.getWrongList(courseId).filter(e => this.entryActive(e));
  },
  graduatedWrong(courseId) {
    return this.getWrongList(courseId).filter(e => e.graduated);
  },

  // ---- 复习排期（v3.35.0）：首次答对的知识点同样按遗忘曲线排期 ----
  // 动机：旧机制只有答错才入排期，一次答对的题永远不再被安排——遗忘曲线对答对的题同样生效。
  // 与错题本按指纹互斥：同题要么错题本管、要么这里管；答错即迁入错题本（addWrong 内清理此表）。
  // 条目形状与错题本对齐（stem/opts/ans/hint/box/due），另记 okTimes（累计答对次数）。
  // v3.55.0 FSRS：首次排期稳定性 = S0(Good)，due 由稳定性推出。
  reviewEnroll(courseId, question) {
    const fp = this._qFp(question.stem);
    if (!fp || !question.ans) return false;
    if (this.data.wrongBook[courseId]?.[fp]) return false;   // 已由错题本管理
    const book = this.data.reviewSched[courseId] || (this.data.reviewSched[courseId] = {});
    if (book[fp]) return false;
    const e = {
      stem: question.stem, opts: question.opts, ans: question.ans, hint: question.hint || "",
      box: 1, okTimes: 1, firstOkAt: Clock.now()
    };
    this._fsrsApply(e, 3, Clock.now());
    book[fp] = e;
    this.save();
    // v4.0（B2）：影子事件打点（box = 入排期后的档位）
    try { EventLog.append("review.enrolled", Object.assign(eventIdentityOf(courseId, question), { box: e.box })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return true;
  },
  // 复习排期答对升级：与 srsCorrect 同到期门控（未到期答对不升级）、同毕业判据（稳定性≥21 天）
  reviewCorrect(courseId, question) {
    const fp = this._qFp(question.stem);
    const book = this.data.reviewSched[courseId] || {};
    const e = book[fp];
    if (!e) return { graduated: false };
    if (e.graduated) {   // 回流/扫荡中再答对：刷新毕业时间，保持毕业态
      e.graduatedAt = new Date(Clock.now()).toISOString();
      this.save();
      // v4.0（B2）：影子事件打点
      try { EventLog.append("review.correct", Object.assign(eventIdentityOf(courseId, question), { box: e.box })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
      return { graduated: true };
    }
    if ((e.due || 0) > Clock.now()) return { graduated: false, early: true };
    // ⚠️ v3.77.0（F1 修复）：此前门控用 Clock.now() 而写入用 Date.now() ⇒ 同一函数两个时钟源，
    //   注入时钟时 lastReview 不跟随注入（排期落点漂移）。现两处同源（与 srsCorrect 一致）。
    const now = Clock.now();
    e.okTimes = (e.okTimes || 1) + 1;
    const graduated = this._fsrsPromote(e, now);
    this.save();
    // v4.0（B2）：影子事件打点
    try { EventLog.append("review.correct", Object.assign(eventIdentityOf(courseId, question), { box: e.box })); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    return { graduated };
  },
  getReviewList(courseId) {
    return Object.values(this.data.reviewSched[courseId] || {});
  },
  activeReviewList(courseId) {
    return this.getReviewList(courseId).filter(e => this.entryActive(e));
  },
  dueReviewCount(courseId) {
    const now = Clock.now();
    return this.activeReviewList(courseId).filter(e => (e.due || 0) <= now).length;
  },
  // 统一答对入口：错题本条目升级 / 复习排期升级 / 首次答对入排期（三选一，按指纹分流）
  srsResolveCorrect(courseId, question) {
    const fp = this._qFp(question.stem);
    if (!fp || !question.ans) return;
    if (this.data.wrongBook[courseId]?.[fp]) return this.srsCorrect(courseId, question);
    if (this.data.reviewSched[courseId]?.[fp]) return this.reviewCorrect(courseId, question);
    this.reviewEnroll(courseId, question);
  },
  // 全科到期清单（今日计划 S1 的会话队列与完成条件共用口径）：错题本 + 复习排期
  dueAllQuestions() {
    const now = Clock.now();
    const ok = e => this.entryActive(e) && this.entryDue(e, now);
    return COURSE_ORDER.flatMap(cid =>
      this.getWrongList(cid).filter(ok).map(e => Object.assign({}, e, { _course: cid }))
        .concat(this.getReviewList(cid).filter(ok).map(e => Object.assign({}, e, { _course: cid })))
    );
  },
  dueAllCount() {
    return COURSE_ORDER.reduce((s, c) => s + this.dueWrongCount(c) + this.dueReviewCount(c), 0);
  },

  // 按知识点累计正确率（学情面板数据源；只在知识树/年份节点会话中记录）
  recordNodeAnswer(courseId, nodeType, nodeId, correct) {
    const ns = this.data.nodeStats[courseId] || (this.data.nodeStats[courseId] = {});
    if (!ns[nodeType]) ns[nodeType] = {};
    const s = ns[nodeType][nodeId] || (ns[nodeType][nodeId] = { c: 0, t: 0 });
    s.t += 1;
    if (correct) s.c += 1;
    this.save();
    // v4.0（B2）：影子事件打点（节点级聚合 ⇒ 无题目身份三元组）
    try { EventLog.append("node.answered", { cid: courseId, correct: !!correct, nodeType: nodeType, nodeId: nodeId }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  getNodeStat(courseId, nodeType, nodeId) {
    return this.data.nodeStats?.[courseId]?.[nodeType]?.[nodeId] || null;
  },

  // 背卡 SRS（v3.55.0 起 due 由 FSRS 推出：答错明天再见（保底 1 天），答对按稳定性排期，稳定性≥21 天毕业）
  cardState(cid, front) {
    return this.data.cardSRS[cid + "|" + this._qFp(front)] || null;
  },
  cardRemember(cid, front) {
    const k = cid + "|" + this._qFp(front);
    const e = this.data.cardSRS[k] || { box: 0 };
    this._fsrsPromote(e, Clock.now());   // R4：评一次+毕业判定走唯一出口
    this.data.cardSRS[k] = e;
    this.save();
    // v4.0（B2）：影子事件打点（卡片不是题库题目 ⇒ 不编造 qid/qtype）
    try { EventLog.append("card.reviewed", { cid: cid, remember: true }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  cardForget(cid, front) {
    const k = cid + "|" + this._qFp(front);
    const e = this.data.cardSRS[k] || { box: 0 };
    e.box = 0;
    this._fsrsApply(e, 1, Clock.now());
    e.due = Clock.now() + 86400000;   // 明天再见（文案契约）
    e.graduated = false;
    delete e.graduatedAt;
    this.data.cardSRS[k] = e;
    this.save();
    // v4.0（B2）：影子事件打点（卡片不是题库题目 ⇒ 不编造 qid/qtype）
    try { EventLog.append("card.reviewed", { cid: cid, remember: false }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  // 背卡到期判定（v3.35.0 单一出口，选牌两处口径共用）：毕业卡考前 14 天回流，或毕业满 30 天重入
  cardIsDue(st) {
    if (!st) return true;
    if (st.graduated) return examNear() || this.gradReentry(st);
    return (st.due || 0) <= Clock.now();
  },

  // 断点续答：练习会话自动存档（仅知识树/年份节点）
  // v3.43.0：存档按节点 key 索引进 savedSessions 字典，**多节点并存**——
  // 此前是全局单条，切到别的节点就互相顶掉（A 的半程进度无声消失）。
  // savedSession 保留为"最近一条"镜像：既有读点/导出格式零改动。
  saveResumeSession(session) {
    if (!session || !session.key) return;
    // v4.0（T-19）：补存「逐题答案 + 累计得分」（见 _enrichResumeSession 注释）
    const sess = this._enrichResumeSession(session);
    if (!this.data.savedSessions) this.data.savedSessions = {};
    this.data.savedSessions[sess.key] = sess;
    this.data.savedSession = sess;
    this.save();
    // v4.0（B2）：影子事件打点（count = 本次存档的题目条目数）
    try { EventLog.append("session.saved", { count: Array.isArray(sess.items) ? sess.items.length : 0 }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },
  // v4.0（T-19）：续答存档**补存逐题答案与累计得分**。
  //   动机：结算层的「跨题型分项汇总」（15-view-settle.js 的 buildSettleTypeSummary）
  //   靠 q.answers 重建错题集合，并与 q.correct / q.scoreGain 做**三重对账**；
  //   而 v3.15.0 起的瘦存档只存「指纹 + 排列 + correct」⇒ 续答局恢复出来的 q.answers 是空的
  //   ⇒ 对账必然不一致 ⇒ 汇总区被整体隐藏（守卫本身是对的，但续答局就永远看不到汇总）。
  //   ⇒ 这里把**已答题的逐题选择**（只存字母）与**累计得分** scoreGain 一并落盘，
  //     恢复时由 13-view-plan.js 还原进 App.currentQuiz ⇒ 守卫对得上 ⇒ 汇总出现。
  //   ⚠️ 只增不改：判分函数、判分口径、抽题、模考流程一律不动；存档只多两个可选字段。
  //   ⚠️ 旧档兼容：老存档没有这两个字段 ⇒ 读取端按「空答案 + 0 得分」安全降级
  //     （见 13-view-plan.js：绝不抛异常、绝不丢用户数据）；旧档续答时守卫仍会隐藏汇总
  //     （宁缺勿错，这是**正确表现**，不是回归）。
  //   ⚠️ 数据源只有**既有字段**：App.currentQuiz.answers（练习模式逐题选择，v4.0 T-16 起才有）
  //     与 App.currentQuiz.scoreGain（练习模式逐题得分累计）；此处只搬运、不新算分值。
  _enrichResumeSession(session) {
    let out = null;   // null = 这次没补成（⇒ 原样返回 session，连对象引用都不变）
    try {
      if (typeof App === "undefined" || !App) return session;   // 单文件加载/测试环境无 App ⇒ 原样降级
      const q = App.currentQuiz;
      const node = App.currentNode || {};
      // 只认「当前会话 ↔ 当前节点」一致的存档（防串卷：别的节点的存档被误补数据）
      if (!q || q.mode !== "normal" || !Array.isArray(q.questions) || !Array.isArray(q.answers)) return session;
      const key = (App.currentCourse || "") + "|" + (node.type || "") + "|" + (node.id || "");
      if (key !== session.key) return session;
      // session.index = 已答题数（存档存的是"下一题"位置）⇒ 只取已答前缀，天然与 items 前缀对齐
      const n = Math.max(0, Math.min(Number(session.index) || 0, q.questions.length));
      if (!n) return session;
      const ans = [];
      for (let i = 0; i < n; i++) {
        const v = q.answers[i];
        ans.push(typeof v === "string" && v ? v : null);   // 未作答/异常值 ⇒ null（读端当"没答"处理）
      }
      out = Object.assign({}, session);
      out.answers = ans;
      out.scoreGain = (typeof q.scoreGain === "number" && isFinite(q.scoreGain)) ? q.scoreGain : 0;
    } catch (e) {
      // 补存失败**绝不影响存档主流程**（进度照存，只是没有逐题答案 ⇒ 汇总仍旧隐藏）
      ErrLog.push({ t: Date.now(), type: "error", msg: "续答存档补存逐题答案失败:" + (e && e.message || e) });
    }
    return out || session;
  },
  // 取指定 key 的存档；镜像为 null = 已被明确放弃全部（兜底：外部直接置空时以镜像为准）
  getResumeSession(key) {
    const mirror = this.data.savedSession;
    if (!mirror) return null;
    if (!key) return mirror;
    if (mirror.key === key) return mirror;
    const ss = this.data.savedSessions;
    return (ss && ss[key]) || null;
  },
  // 当前课程下所有待续存档（按保存时间倒序）——地图续答芯片按节点分别展示
  resumeListFor(cid) {
    const mirror = this.data.savedSession;
    if (!mirror) return [];
    const ss = this.data.savedSessions || {};
    const all = Object.values(ss);
    if (!all.some(s => s && s.key === mirror.key)) all.push(mirror);
    return all
      .filter(s => s && s.v === 2 && s.course === cid && Array.isArray(s.items) && s.items.length)
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  },
  // 清存档：不传 key = 全清（防御性保留，v3.64.0 起无调用方——I5：失配清档也曾走无参
  // 连坐清光全科存档，现全部路径按 key）；传 key = 只清该节点（v3.43.0）
  clearResumeSession(key) {
    if (!key) {
      if (this.data.savedSession || (this.data.savedSessions && Object.keys(this.data.savedSessions).length)) {
        // v4.0（B2）：影子事件打点用——清空前各存档的题目条目数之和
        const _evCount = Object.values(this.data.savedSessions || {}).reduce((n, s) => n + (s && Array.isArray(s.items) ? s.items.length : 0), 0);
        this.data.savedSession = null;
        this.data.savedSessions = {};
        this.save();
        // v4.0（B2）：影子事件打点
        try { EventLog.append("session.cleared", { count: _evCount }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
      }
      return;
    }
    let changed = false;
    const ss = this.data.savedSessions || {};
    // v4.0（B2）：影子事件打点用——被清存档的题目条目数（清空前取）
    const _evCount = ss[key] && Array.isArray(ss[key].items) ? ss[key].items.length : 0;
    if (ss[key]) { delete ss[key]; changed = true; }
    if (this.data.savedSession && this.data.savedSession.key === key) {
      // 镜像指向被清的那条 → 改指剩余最近一条
      const rest = Object.values(ss);
      this.data.savedSession = rest.length ? rest.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0] : null;
      changed = true;
    }
    if (changed) {
      this.save();
      // v4.0（B2）：影子事件打点
      try { EventLog.append("session.cleared", { count: _evCount }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
    }
  },

  // 每日任务进度
  incrementDailyTask(taskId, amount = 1, threshold = null) {
    const task = this.data.user.dailyTasks[taskId];
    if (!task) return;
    task.count += amount;
    if (!task.done) {
      let shouldDone = false;
      // I1（v3.63.0）：threshold 0 = 考后配额停用——只计数不触发完成（0 >= 0 恒真会让答题
      // 一次就"完成任务"，与休整文案矛盾）；null/undefined 阈值（complete1/due0 类）保持原语义
      if (threshold === 0) shouldDone = false;
      else if (threshold) shouldDone = task.count >= threshold;
      else shouldDone = true;
      if (shouldDone) {
        task.done = true;
        const tmpl = DAILY_TASK_TEMPLATES.find(t => t.id === taskId);
        if (tmpl?.reward?.xp) this.addXp(tmpl.reward.xp);
        // D1（v3.60.0）：生命值僵尸族清场——reward.hearts 从未在任务模板中存在过（全 reward.xp），
        // 此分支永假；addHeart/loseHeart 已删。hearts/maxHearts 字段本身保留（净化/每日重置/
        // 存档兼容仍引用，铁律 8 的 UI 裁决不变）。
      }
      this.save();
    }
    // v4.0（B2）：影子事件打点（key=任务键，delta=本次增量）
    try { EventLog.append("daily.task", { key: taskId, delta: amount }); } catch (e) { /* 影子日志失败绝不影响学习功能 */ }
  },

  resetAll() {
    localStorage.removeItem(this.KEY);
    // ⚠️ 必须一并清掉回滚点与 schema 标记（盲审抓到的阻断缺陷）：
    //   只删主键时，PREIMPORT_KEY 里的「导入前」档仍留着 ⇒ 用户点「⚠️ 重置全部数据」
    //   （文案承诺不可撤销）后回到个人页，「撤销上次导入」按钮仍在 ⇒ 点一下旧数据复活。
    //   同理 schema 标记残留会让重置后的空档带着「已迁移到当前版本」的假标记。
    try { localStorage.removeItem(PREIMPORT_KEY); } catch (e) { /* 忽略 */ }

    // schema 标记**删掉即可**：下面 this.load() 会走 _applyMigrations()，
    // 它检测到标记缺失（v=0）会跑一遍迁移并把标记写回 —— 这是**正确**的：
    // 回落后的默认档本来就符合当前 schema，标记写回 = 「已是当前版本」的真值。
    // （刻意不在这里写 SCHEMA_KEY：由 load 统一写，避免两处口径。）
    try { localStorage.removeItem(SCHEMA_KEY); } catch (e) { /* 忽略 */ }

    // v4.0（T-09）：清掉事件日志的**计数基线**快照（独立键 zk_quiz_eventbase_v1）。
    //   背景：基线是「启用事件日志时快照一次」的一次性值（见 _snapshotEventBaseline）⇒
    //   用户「重置全部数据」后派生计数（qStats / wrongBook / nodeStats / xp）归零，
    //   而基线仍是重置前的旧值 ⇒ 事件对账（EventLog.reconcile）**永久红**且无法自愈。
    //   ⇒ 重置时同步清掉基线键，让下面的 this.load() 重新快照（此时计数已归零 ⇒ 基线 = 0）。
    //   ⚠️ 只加这一条清除动作，不改 resetAll() 的其它行为（既有测试按 class/字段断言其效果）。
    //   ⚠️ 事件数组本身**无需另清**：load() 会把 this.data 回落为 _default()（其中没有 events 字段）
    //   ⇒ EventLog.init(this) 重新绑定时自动建出空数组 ⇒ 事件随重置一并清空。
    try { localStorage.removeItem(EVENTBASE_KEY); } catch (e) { /* 忽略 */ }

    this.load();
  }
};
