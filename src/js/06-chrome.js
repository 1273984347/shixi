// ============ Header ============
// 考试日（人类月份 [y, m, d]）。**默认考期常量**，优先级：
//   window.EXAM_DAY（测试覆盖）> 个人页考期设置（Store.data.user.examDay）> 本常量。
//
// ⚠️ D-1 口径矛盾（阶段 4 解决）：AGENTS.md 写「2027-04 考期以考试院公告为准，公告前
//   不得硬编码进 EXAM_DAY」⇒ 当时的解法是把它定义为**默认值**（用户可在个人页改考期，
//   个人页设置优先于它），并等公告发布后再改这一个常量。
//   ⇒ v3.81.0：公告**已发布**（见下方依据）⇒ 本常量已更新为 [2027, 4, 10]。
//     语义仍为「默认值」：个人页设置（user.examDay）优先级**高于**本常量。
//   ⇒ 公告发布后要改这个常量时，只需改这一处（且可先在个人页设置过渡）。
//
// ⚠️ v3.81.0：**公告已发布**，本常量更新为 2027-04-10（考期第一天）。
//   依据（2026-11-20 核查，官方省级考试院已发公告）：
//     · 重庆市教育考试院「2027年4月高等教育自学考试」考试时间 **2027-04-10、2027-04-11**
//     · 新疆教育考试院（2026-11-02 报道）：上半年考试时间 **2027年4月10日至11日**
//     · 教育部教育考试院统一安排口径：上半年 4月10日—11日
//   ⇒ 取**首日** 4-10（与 2026-10 考期取 10-24 首日的口径一致）。
//   ⚠️ 个别省份可能因节假日调整挪动一周 ⇒ 用户可在**个人页 → 考期设置**自行覆盖（优先级高于本常量）。
const EXAM_DAY = [2027, 4, 10];
// now 可注入以便测试任意日期；两个本地午夜相减恰为整天，round 比 ceil 抗浮点误差
// ⚠️ 阶段 4：未传 now 时改走 Clock.now()（可注入时钟）；不注入时与改造前**逐字等价**
//   （Clock.now() 默认返回 Date.now()）。
function examDaysLeft(now) {
  const d = (typeof window !== "undefined" && window.EXAM_DAY)
    || (Store.data && Store.data.user && Store.data.user.examDay)
    || EXAM_DAY;
  const t = now != null ? new Date(now) : new Date(Clock.now());
  const exam = new Date(d[0], d[1] - 1, d[2]);
  const todayMid = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  return Math.round((exam - todayMid) / 86400000);
}
// 考前 14 天：毕业题自动回流错题排期，背卡毕业卡重新到期（考试当天仍算，考后关闭）
function examNear(now) { const d = examDaysLeft(now); return d <= 14 && d >= 0; }

// v3.82.0：某个考期的剩余天数（**不改变激活考期**）——考期列表里同时显示各考期的倒计时。
//   口径与 examDaysLeft 同源（人类月份 [y,m,d]、本地午夜相减取整），
//   区别只在日期来源：激活考期取 track.examDay（= user.examDay 镜像），本函数显式传入 track。
function trackDaysLeft(track, now) {
  const day = (track && Array.isArray(track.examDay) && track.examDay.length === 3) ? track.examDay : EXAM_DAY;
  const t = now != null ? new Date(now) : new Date(Clock.now());
  const exam = new Date(day[0], day[1] - 1, day[2]);
  const todayMid = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  return Math.round((exam - todayMid) / 86400000);
}

// 今日配额：把剩余题量摊进剩余天数，倒计时越少配额越重（第一性：总量 ÷ 天数）
let _quotaBankCache = null;   // v3.20.1 P1p：题库计数静态（mergeBankExt 仅启动跑一次、importBank 独立消费），会话级记忆化
let _quotaBankCacheKey = "";     // v3.82.0：缓存键 = 激活考期的科目集合（切考期 ⇒ 配额重算）
// v3.82.0：配额**跟随激活考期**——自考考期摊自考三门的题量，考研考期摊考研两门的题量。
//   老档的激活考期就是原来的单考期（自考三门）⇒ 数字与 v3.81.0 逐字一致（零回归）。
function dailyQuota(now) {
  const dLeft = examDaysLeft(now);
  const courses = Store.activeTrackCourses();
  const cacheKey = courses.join(",");
  if (!_quotaBankCache || _quotaBankCacheKey !== cacheKey) {
    const mcPerCourse = {};
    let totalMC = 0, totalEssay = 0;
    courses.forEach(cid => {
      const n = Object.values(BANK[cid]?.knowledge || {}).flat().length;
      mcPerCourse[cid] = n;
      totalMC += n;
      totalEssay += (ESSAY_BANK[cid] || []).length;
    });
    _quotaBankCache = { mcPerCourse, totalMC, totalEssay, courses };
    _quotaBankCacheKey = cacheKey;
  }
  const c = _quotaBankCache;
  // I1（v3.63.0）考后休整分支：原 Math.max(1, -N) 把剩余天数钳成 1，「总量÷1」算出全库日量
  // （实测「距考 1 天 · 史纲 471 题/天」），与考期 confirm 文案「配额与 SRS 收口全部停用」同屏矛盾。
  // 改返回 0 值配额 + postExam 标记，消费端渲染休整引导；用户设下一考期后自动恢复。
  if (dLeft < 0) {
    return {
      days: dLeft,
      mcPerCourse: c.mcPerCourse,
      totalMC: c.totalMC,
      totalEssay: c.totalEssay,
      mc: 0,
      essay: 0,
      courses: c.courses,
      postExam: true
    };
  }
  const days = Math.max(1, dLeft);
  // v3.22.0: 主观题库翻倍（138→308）后远段自然值 ceil(308/61)=6 顶满上限，"距考越近目标越高"
  // 阶梯消失（远=近=6）。上限改分阶段：远 4 / 中 5 / 近 6（近考 6/日仍是手写量人身上限，不变）。
  const essayCap = days <= 14 ? 6 : (days <= 30 ? 5 : 4);
  return {
    days,
    mcPerCourse: c.mcPerCourse,
    totalMC: c.totalMC,
    totalEssay: c.totalEssay,
    courses: c.courses,
    mc: Math.min(60, Math.max(10, Math.ceil(c.totalMC / days))),      // 单选下限 10（原静态值），上限 60
    essay: Math.min(essayCap, Math.max(1, Math.ceil(c.totalEssay / days))),  // 主观下限 1，上限随考期阶段
    postExam: false
  };
}

// 考期阶段（难度阶梯调度）：T-30 起填空默写先背后写、练习向白纸靠拢；T-14 起纸笔为主
function studyStage(now) {
  const d = examDaysLeft(now);
  if (d < 0) return { key: "after", days: d };
  if (d <= 14) return { key: "near", days: d };
  if (d <= 30) return { key: "mid", days: d };
  return { key: "far", days: d };
}

// 预计卷面分（结果指标）：按真实卷面结构加权——单选正确率×50 + 主观骨架掌握度×50。
// 单选取 nodeStats 聚合正确率；主观以骨架卡 SRS 进度估算（毕业=1、box≥3 在学=0.5）。
// 任一半区无数据记 null（显示"数据不足"），不假装能预测。
function predictScore(cid) {
  let c = 0, t = 0;
  // v3.59.0 改走统一遍历入口（v3.58.0 修复：此前只剥两层，s.c/s.t 恒 undefined ⇒ 单选半区恒"数据不足"）
  eachNodeStat(cid, s => { c += s.c || 0; t += s.t || 0; });
  const mcAcc = t > 0 ? c / t : null;

  const nsKey = cid + "/essay";
  const essayTotal = (ESSAY_BANK[cid] || []).length;
  let grad = 0, learning = 0;
  if (essayTotal) {
    Object.keys(Store.data.cardSRS).forEach(k => {
      if (!k.startsWith(nsKey + "|")) return;
      const e = Store.data.cardSRS[k];
      if (e.graduated) grad += 1;
      else if ((e.box || 0) >= 3) learning += 1;
    });
  }
  const essayReady = essayTotal ? Math.min(1, (grad + 0.5 * learning) / essayTotal) : null;

  const mc = mcAcc == null ? null : Math.round(mcAcc * 50);
  const essay = essayReady == null ? null : Math.round(essayReady * 50);
  return {
    mc, essay,
    total: (mc == null && essay == null) ? null : (mc || 0) + (essay || 0),
    mcAcc: mcAcc == null ? null : Math.round(mcAcc * 100),
    essayPct: essayReady == null ? null : Math.round(essayReady * 100),
    mcAsked: t,
    essayTotal
  };
}

// 各科过线风险（v3.12.0；v3.101.0 去掉「三科」限定）：预测分 + 最近全真模考融合，先刷排最前。
// effective 规则：T-14 起与全真模考对半融合（预测向实测收敛）；risk 分档：及格线 60，
// <70 高（不足 10 分缓冲）/ 70–79 中 / ≥80 低 / 无数据 none。
function riskBoard(now) {
  // v3.82.0：风险板只列**激活考期**的科目（自考考期 3 行 / 考研考期 2 行）
  const rows = Store.activeTrackCourses().map(cid => {
    const predict = predictScore(cid).total;
    const full = (Store.data.examLog || []).filter(e => e.course === cid && e.type === "全真").sort((a, b) => a.at - b.at);
    const last = full[full.length - 1];
    const mock = last ? { score: last.score, date: last.date } : null;
    const near = examDaysLeft(now) <= 14;
    let effective;
    if (near && mock && predict != null) effective = Math.round((predict + mock.score) / 2);
    else if (near && mock) effective = mock.score;
    else effective = predict;
    const risk = effective == null ? "none" : effective < 70 ? "high" : effective < 80 ? "mid" : "low";
    const stats = Store.data.nodeStats[cid] || {};
    const tree = KNOWLEDGE_TREE[cid] || [];
    const pick = minT => tree.map(n => {
      const st = stats.knowledge?.[n.id];   // v3.58.0：nodeStats 三层结构，薄弱节点此前恒取不到（同 predictScore）
      if (!st || !(st.t >= minT)) return null;
      return { id: n.id, name: n.name, acc: Math.round((st.c || 0) / st.t * 100) };
    }).filter(Boolean).sort((a, b) => a.acc - b.acc).slice(0, 3);
    let weakNodes = pick(5);
    if (!weakNodes.length) weakNodes = pick(1);
    return { cid, name: COURSES[cid].name, predict, mock, effective, risk, weakNodes };
  });
  const w = { high: 0, mid: 1, low: 2, none: 3 };
  return rows.sort((a, b) => (w[a.risk] - w[b.risk])
    || ((a.effective == null ? 999 : a.effective) - (b.effective == null ? 999 : b.effective)));
}

function renderHeader() {
  const root = $("#app-header");
  const user = Store.data.user;
  const examDays = examDaysLeft();
  const examLabel = examDays > 0 ? uiIcon("countdown") + " 距考 " + examDays + " 天" : examDays === 0 ? uiIcon("countdown") + " 今天考试" : uiIcon("celebrate") + " 考试顺利";
  const inSession = sessionActive();   // v3.21.0：会话中课程条置灰不可点（点它只改高亮不动视图）
  // v3.82.0：顶栏科目条 = **激活考期包含的科目**（考期决定"这一轮学哪些"；
  //   切考期即切科目集 ⇒ 顶栏不会同时堆 5 门导致挤压）。老档激活考期 = 自考三门 ⇒ 与旧版逐字一致。
  const activeCourses = Store.activeTrackCourses();
  if (activeCourses.indexOf(App.currentCourse) < 0) {
    App.currentCourse = activeCourses[0] || App.currentCourse;   // 当前科目不在本考期 ⇒ 落到第一门
  }
  root.innerHTML = `
    <div class="course-tabs${inSession ? " session-dim" : ""}">
      ${activeCourses.map(id => `
        <button class="course-tab ${id === App.currentCourse ? "active" : ""}" data-course="${id}">
          ${uiIcon(COURSES[id].iconKey, "course-tab-icon")}${COURSES[id].name}
        </button>
      `).join("")}
    </div>
    <div class="stats-bar">
      <span class="stat-item xp">${uiIcon("xp")} ${user.xp} XP</span>
      <span class="stat-item streak">连续 ${user.streak} 天</span>
      <span class="stat-item exam-countdown">${examLabel}</span>
    </div>
  `;
  $all(".course-tab", root).forEach(btn => {
    btn.onclick = () => {
      if (sessionActive()) return;
      App.currentCourse = btn.dataset.course;
      App.currentTree = "knowledge";
      renderHeader();
      renderMain();
    };
  });
}

// ============ Tabbar ============
// 会话判定（v3.21.0）：答题/背卡/自评/填空进行中 = 会话态。底栏在会话中隐藏——
// 此前底栏常驻造成三种病灶：①答题中点 Tab 只切高亮不动视图（控件说谎）；
// ②背卡会话中点「我的」弃会话而去，再点「背卡」芯片会静默清掉整轮会话；
// ③限时冲刺/整卷模考期间挂着全局导航，分散注意又是误触源。
// 会话唯一出口 = 各自的 ✕/返回按钮（全部走 goHome 统一出口）。
function sessionActive() {
  return !!(App.currentQuiz || App.currentEval || App.cloze
    || (App.currentView === "cards" && App.cardSession
      && App.cardSession.queue && App.cardSession.queue.length));
}
function syncTabbar() {
  const bar = $("#app-tabbar");
  if (bar) bar.classList.toggle("hidden", sessionActive());
  // v3.29.0：会话中底栏已隐藏，#app-main 预留的 88px 底栏 padding 同步归零——
  // 否则 sticky 反馈条/按钮槽位落位在死区上沿，与容器底缘之间隔一条空带（W91 底缝守卫）
  const main = mainEl();
  if (main) main.classList.toggle("in-session", sessionActive());
  // v3.30.2：会话中隐藏应用顶栏(课程条+学情)——答题页顶行改为多邻国 lesson 同款
  // (✕ 退出居左/进度条居中/连击居右)，退出经 goHome 统一出口恢复
  const root2 = $("#app-root");
  if (root2) root2.classList.toggle("session-live", sessionActive());
}
function renderTabbar() {
  const root = $("#app-tabbar");
  syncTabbar();
  const tabs = [
    { id: "map", icon: "map", label: "地图" },
    { id: "profile", icon: "profile", label: "我的" }
  ];
  // v3.44.0：二级视图（学情/考点速记/答题模板/一页纸/背卡）统一归入「地图」侧高亮——
  // 此前两个 tab 都不亮，用户不知道自己在哪、也不知道怎么回去。
  const activeView = App.currentView === "profile" ? "profile" : "map";
  root.innerHTML = tabs.map(t => `
    <button class="tab-item ${t.id === activeView ? "active" : ""}" data-view="${t.id}">
      <span class="tab-icon">${uiIcon(t.icon)}</span>
      <span>${t.label}</span>
    </button>
  `).join("");
  $all(".tab-item", root).forEach(btn => {
    btn.onclick = () => {
      if (sessionActive()) return;   // v3.21.0 纵深防御：会话中底栏已隐藏，程序化点击也不得污染视图状态
      App.currentView = btn.dataset.view;
      renderTabbar();
      renderMain();
      renderHeader();
    };
  });
}

// ============ 弹层统一构造 / 挂载 / 关闭（v3.47.0 / TD-07 + TD-24）============
// 动机：5 处弹层此前各写一遍 createElement + className + role + aria-modal + appendChild，
//   且挽留层（quit-guard）**漏了 role/aria-modal** ⇒ 对读屏不是模态（TD-24）。
//   另补全站此前完全没有的两件事：① 打开时**焦点移入**弹层、关闭时**归还**；
//   ② 焦点归还要求所有关闭点都走 closeModal()（直接 remove() 会丢掉 prevFocus）。
//   两段式 API（create → 设 innerHTML → mount）是为了让「设 innerHTML」发生在「移焦点」之前。
const _modalPrevFocus = new WeakMap();
// 存活的弹层集合（阶段 2 诊断用）：mountModal 加入、closeModal 移除。
//   用途：让「document 级监听泄漏」这类**没有可见症状**的缺陷可被机器断言——
//   泄漏本身不报错（只是监听器越积越多），靠肉眼与黑盒交互都发现不了。
//   暴露只读计数 `window.__modalListenerCount` 供测试查询（不改变任何产品行为）。
const _liveModals = new Set();
// I12（v3.68.0）：行元素键盘可达——此前四类核心行元素（tree-node/deck-row/stats-row/stubborn-row）
// 是 div+onclick，Tab 全程不可达（读屏用户同病）。tabindex+role+Enter/Space 触发即点；
// V5 合并后的焦点环对 [tabindex] 生效，聚焦可见。每次 innerHTML 重建后重新绑定，无监听器累积。
function rowFocusable(el, onActivate) {
  el.setAttribute("tabindex", "0");
  el.setAttribute("role", "button");
  el.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();   // Space 防页面滚动
    onActivate();
  });
}

// 弹层标题 id 的实例序号（阶段 2）：同类弹层**可能同时存在两个**（如连续两次 renderTodayPlan），
//   而 `document.getElementById` 只返回第一个 ⇒ 后一个弹层的 aria-labelledby 会指向**另一个
//   dialog 内部**的标题（ARIA 违规 + 读屏读出错误名称）。故标题 id 按实例唯一化。
let _modalSeq = 0;
function uniqueModalId(base) {
  _modalSeq += 1;
  return base + "-" + _modalSeq;
}

//   "close"  → Esc 等价于「关闭」按钮（纯信息层：今日计划 / 导入失败引导）
//   "ignore" → Esc **不关闭**（挽留层：多邻国「等等先别走」口径，Esc/遮罩均不关闭）
//   函数      → Esc 走该弹层自己的出口（结算层：Esc ≡ 「返回首页」）
// ⚠️ 默认值是 "close"（弹层语义各不相同 ⇒ 逐个显式声明；挽留层显式传 "ignore"）。
//   默认不是「全局一刀切」——各弹层都必须**显式**声明自己的语义，否则漏声明者会拿到 close 默认。
function createModal({ id = "", labelledby = "", esc = "close" } = {}) {
  const modal = document.createElement("div");
  modal.className = "modal-overlay";
  if (id) modal.id = id;
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  if (labelledby) modal.setAttribute("aria-labelledby", labelledby);
  _modalPrevFocus.set(modal, document.activeElement);   // 打开前的焦点，关闭时归还
  // Esc 语义挂到弹层上（由 mountModal 统一绑定，避免各弹层各写一遍监听）
  modal._escAction = esc;
  return modal;
}
function mountModal(modal) {
  document.body.appendChild(modal);   // ⚠️ 必须是 appendChild，不能是 mountModal(modal)（自己调自己 ⇒ 无限递归）
  // 焦点移入弹层（TD-24）：此前全站 focus() 调用 0 处 ⇒ 键盘/读屏用户开弹层后焦点仍留在背景，
  // Tab 会跑到被遮住的元素上。移入弹层内第一个可聚焦元素。
  const f = modal.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (f) {
    try { f.focus({ preventScroll: true }); } catch (e) { try { f.focus(); } catch (e2) { /* 老浏览器无 options */ } }
  }
  // I12（v3.68.0）：焦点陷阱——Tab 在弹层内循环，不再跑到被遮住的背景元素上。
  // ⚠️ 阶段 2 补一处缺口：原实现只处理「焦点已在首/末元素」的情况 ⇒ 若焦点因故落到弹层**之外**
  //   （如用户先用鼠标点了背景、或页面脚本抢焦点），Tab 键事件根本不经过弹层 ⇒ 陷阱失效、焦点跑飞。
  //   现在改为：事件挂在 **document** 上（捕获阶段），只要有弹层打开，Tab 一律被约束在弹层内。
  const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  const onKeydown = (e) => {
    if (e.key !== "Tab") return;
    // ⚠️ 只作用于**最上层**弹层（盲审抓出）：每层各注册一个陷阱时，
    //   下层处理器先把焦点拽进下层、上层再拽回上层首元素 ⇒ 上层的 Tab 永远停在首元素。
    //   判据：自己必须是 DOM 中最后一个 .modal-overlay（后开的在上面）。
    const all = [...document.querySelectorAll('.modal-overlay')];
    if (all[all.length - 1] !== modal) return;
    const items = [...modal.querySelectorAll(FOCUSABLE)]
      .filter(x => !x.disabled && x.offsetParent !== null);
    // 空弹层（无可聚焦元素）：**不拦** Tab —— 拦了会把键盘用户完全困住（只剩 Esc 可用）。
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    const ae = document.activeElement;
    const inside = modal.contains(ae);
    // 焦点不在弹层内（逃逸）⇒ 拉回弹层：**方向要跟 Shift 一致**
    //   （盲审抓出：Shift+Tab 也落到首元素 ⇒ 正反向被拉去同一个位置，方向反了）。
    if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
    if (e.shiftKey && ae === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && ae === last) { e.preventDefault(); first.focus(); }
  };
  document.addEventListener("keydown", onKeydown, true);   // 捕获阶段：焦点在弹层外时也能拦
  modal._offKeydown = () => document.removeEventListener("keydown", onKeydown, true);
  // Esc 语义（阶段 2 · TD-24 剩余）：按弹层声明处理。
  //   "ignore" ⇒ 不响应（挽留层）；"close" ⇒ 直接关层；函数 ⇒ 走该弹层自己的出口。
  //   默认值来自 createModal 的 esc="close" ⇒ **会**拦截 Esc（preventDefault + stopPropagation），
  //   以免 Esc 同时落到页面其他处理器（如答题页的 Esc=退出）造成双重响应。
  const onEsc = (e) => {
    if (e.key !== "Escape") return;
    const act = modal._escAction;
    if (act === "ignore" || !act) return;   // 明确禁止或未声明 ⇒ 不响应
    e.preventDefault();
    e.stopPropagation();
    if (typeof act === "function") { act(); return; }
    // 默认语义：直接关闭弹层（等价于该弹层「关闭/知道了」按钮的**效果**，但不 click 那个按钮）
    // ⚠️ 刻意**不**用「找第一个 .btn-secondary/.btn-primary 再 click」的写法：
    //   今日计划层的每一步都有 .btn-secondary 的 .tp-go 按钮（去冲刺/练弱项…），
    //   按「第一个匹配」会点到业务按钮上 ⇒ Esc 变成「开始冲刺」，属严重误触。
    closeModal(modal);
  };
  document.addEventListener("keydown", onEsc, true);
  modal._offEsc = () => document.removeEventListener("keydown", onEsc, true);
  // 存活弹层集合登记（阶段 2 诊断用）：mountModal 加入、closeModal 移除。
  //   ⚠️ 注意：它反映的是**弹层数**，不是 document 监听数（每弹层装 2 个 document 监听）。
  //   真正能证明「监听已解绑」的是 tests/a11y-test.js 里对 document.addEventListener 的
  //   patch 统计（真实存活监听数）——本集合只是辅助诊断，不作为判据。
  _liveModals.add(modal);
  return modal;
}
function closeModal(modal) {
  if (!modal) return;
  const prev = _modalPrevFocus.get(modal);
  // ⚠️ 必须解绑 document 级监听（阶段 2）：mountModal 为 Tab 陷阱与 Esc 各挂了一个 document 监听，
  //   若不在这里解绑 ⇒ 弹层关闭后监听器仍在（且闭包持有已移除的 modal）⇒ 累积泄漏 +
  //   Esc 键会对已关闭的弹层重复触发（AGENTS 记载的「document 级监听只注册一次」同族坑）。
  if (typeof modal._offKeydown === "function") { try { modal._offKeydown(); } catch (e) { /* 忽略 */ } }
  if (typeof modal._offEsc === "function") { try { modal._offEsc(); } catch (e) { /* 忽略 */ } }
  _liveModals.delete(modal);   // 阶段 2 诊断：存活弹层计数回落（解绑完成）
  modal.remove();
  // 焦点归还（TD-24）：回到打开弹层前所在的那个元素
  if (prev && typeof prev.focus === "function" && document.contains(prev)) {
    try { prev.focus({ preventScroll: true }); } catch (e) { try { prev.focus(); } catch (e2) { /* 同上 */ } }
  }
  _modalPrevFocus.delete(modal);
}
// ============ 统一返回首页 ============
// 所有会话出口（结算弹层/中途退出/背卡收尾/自评返回）都走这里，
// 保证无论从哪个入口（学情/错题本/背卡/整卷）离开，都落回首页地图。
// 清空全部会话状态（v3.44.0 抽出）：goHome（真回首页）与 exitSession（中途退出）共用，
// 避免两处各清一遍、漏掉新加的会话状态。
function clearSessionState() {
  if (App.pendingSettle) { clearTimeout(App.pendingSettle); App.pendingSettle = null; }
  App.settleSuspended = false;
  App.currentQuiz = null;
  App.currentEval = null;
  App.currentEvalList = null;   // v3.23.0：自评列表一并清（此前残留 harmless 但违反"出口清干净"）
  App.currentEvalIdx = 0;
  App.currentEvalScore = null;   // v3.42.0：分数随题走，出口清掉（草稿本身保留，见 saveEvalDraft 注释）
  App.currentEvalDone = null;    // v3.44.0：已评集合随会话走
  App.evalSubmitLock = false;    // v3.44.0：提交锁随会话走
  App.cardSession = null;
  App.cloze = null;   // v3.21.0：填空也是会话，统一出口一并清（此前只走 cz-exit 单点清，绕过出口会卡在填空视图）
}
function goHome() {
  // ⚠️ 走 closeModal（而非直接 .remove()）：阶段 2 起弹层在 document 上挂了 Tab/Esc 监听，
  //   直接 remove 会残留监听器（累积泄漏 + Esc 对已关闭弹层重复触发）。
  const qg = document.getElementById("quit-guard");   // v3.29.0 D5：挽留弹层兜底清（正常路径 quit-leave 已自清）
  if (qg) closeModal(qg);
  // v3.44.0：清理残留弹层（今日计划/挽留等），避免跨视图残留遮住新界面；结算层例外（它自带出口按钮）
  document.querySelectorAll(".modal-overlay").forEach(el => { if (el.id !== "result-modal") closeModal(el); });
  clearSessionState();
  App.viewBeforeSession = null;   // v3.44.0：真回首页 ⇒ 断开来源，下次进会话重新记
  App.viewBeforeTree = null;
  App.currentView = "map";
  App.currentTree = "knowledge";
  renderTabbar();
  renderHeader();
  renderMain();
}
// v3.47.0（TD-09）：**重置全部数据**的完整实现，抽成全局函数——
// 「重置全部数据」按钮与回归测试（tests/reset-test.js）共用**同一份**实现，
// 避免测试里复制一遍逻辑而测不到真实路径（复制的话，产品改了这套逻辑测试也测不出来）。
// 语义：清存储 + **连 App 会话状态一起清** + 回地图 + 重新渲染。
// v3.47.0 前只有 Store.resetAll() + init()，App.currentQuiz / currentEval / cloze / cardSession
// 全部残留 ⇒ ① 界面仍可能显示重置前的会话；② renderMain 因 currentQuiz 存在而早退，
// 个人页根本刷新不出来（用户以为"重置没生效"）。
function resetAllData() {
  Store.resetAll();
  clearSessionState();   // 与 goHome / exitSession 共用同一份清理，避免漏字段
  App.viewBeforeSession = null;
  App.viewBeforeTree = null;
  App.currentView = "map";
  App.currentTree = "knowledge";
  init();
  showToast("已重置全部数据", 2500, "reset");
}

// ============ 考季归档（v3.52.0，考后批次五：前端优化方案批次五立项落地）============
// 「🧹 考季归档」按钮与对抗测试共用同一份实现（同 resetAllData() 模式：按钮与测试不复制逻辑）。
// 语义：清跨考季失效数据——打卡日志只留最近 120 个日期键（键为零填充 YYYY-MM-DD，字符串排序
// 即时间序）、模考流水留最近 50 条、清空存疑标记与当日计划；**SRS 记忆数据一个字节不动**
// （wrongBook / cardSRS / reviewSched——铁律：毕业标记保留、wrongTimes 永久累计）。
// 守卫：考前/考试当天（examDaysLeft >= 0）一律拒绝返回 null——入口渲染隐藏是第一道防线，
// 这里是第二道；now 可注入供测试。成功返回 {freed, dailyKept, examKept}，freed 为序列化字节差。
function archiveSeason(now) {
  if (examDaysLeft(now) >= 0) return null;
  const before = JSON.stringify(Store.data).length;
  const keepKeys = new Set(Object.keys(Store.data.dailyLog).sort().slice(-120));
  Object.keys(Store.data.dailyLog).forEach(k => { if (!keepKeys.has(k)) delete Store.data.dailyLog[k]; });
  Store.data.examLog = (Store.data.examLog || []).slice(-50);
  Store.data.qflags = {};
  Store.data.planLog = {};
  Store.save();
  const after = JSON.stringify(Store.data).length;
  return { freed: before - after, dailyKept: Object.keys(Store.data.dailyLog).length, examKept: Store.data.examLog.length };
}
// 中途退出会话（v3.44.0）：回到**进入会话前的那个视图**（学情面板/考点速记/背卡…），
// 此前一律落回地图首页 ⇒ "学情→重练→退出→学情"的往返每轮被打断（多两次点击）。
// 无来源记录时退回 goHome()。
function exitSession() {
  const v = App.viewBeforeSession;
  const t = App.viewBeforeTree;
  App.viewBeforeSession = null;
  App.viewBeforeTree = null;
  const qg2 = document.getElementById("quit-guard");   // 阶段 2：走 closeModal 以解绑 document 监听
  if (qg2) closeModal(qg2);
  clearSessionState();
  if (v && v !== "map" && v !== "profile") {
    App.currentView = v;
    App.currentTree = t || "knowledge";   // v3.66.0 I13：年份树会话退出回原树，不再丢上下文
    renderTabbar();
    renderHeader();
    renderMain();
  } else {
    goHome();
    if (t === "year") {   // v3.66.0 I13：从年份树进的会话，退出回地图也保留年份树（goHome 默认知识树）
      App.currentTree = "year";
      renderMain();
    }
  }
}

// ============ Main 切换 ============
function renderMain() {
  const main = mainEl();
  syncTabbar();   // v3.21.0：任何视图切换先同步底栏可见性（非会话视图恢复显示）
  // 半会话自愈（v3.41.0）：currentQuiz 已赋值、但答题视图不在 DOM 里 = 上次渲染抛错的残状态。
  // 此前此处直接 return，等于把一次渲染异常放大成全局砖化——底栏隐藏、所有走 renderMain 的
  // 控件全部无反应（含「我的」入口 ⇒ 导不出备份、重置不了数据），刷新后再次砖化且不可自愈。
  // 判据只看答题会话的两处容器：.quiz-view（单选/冲刺/错题重刷）与 .fe-stage（整卷主观阶段）。
  // 刻意不含 eval/cloze：它们走"设状态 → renderMain 首次渲染"路径，此刻视图本就不在 DOM 里，
  // 拿"视图是否存在"当残状态判据会误清状态（v3.41.0 首版即踩：自评页填空入口被清空）。
  if (App.currentQuiz) {
    if (!main.querySelector(".quiz-view, .fe-stage")) {
      App.currentQuiz = null;   // 残状态：清掉，交给下面正常渲染（自愈，不再全局锁死）
      syncTabbar();             // 底栏可见性重算：残状态下 sessionActive() 曾为 true 而隐藏了底栏
    } else {
      return;   // 答题中保持视图不动（顶部有 ✕ 退出），防止误清空白屏
    }
  }
  main.innerHTML = "";
  // I9（v3.66.0）：视图切换复位滚动——滚动容器保留旧滚位，曾让"学情滚到深处 → 点弱项行
  // 进答题"直接落在选项区而非题干顶部（AGENTS「换题 scrollTop 归零」的视图级版本）。
  // 个人页锚点导航发生在渲染后的点击里 scrollIntoView，时序在其后，不受影响。
  main.scrollTop = 0;
  // v3.42.0：cloze 优先于 eval —— 填空是自评的下层视图。
  // 此前 eval 在前：eval 页点「🧩 填空默写此题」只设 App.cloze 再 renderMain()，
  // currentEval 仍为真 ⇒ 渲染的仍是 eval 页 ⇒ 用户看到"点了没反应"，
  // 而 App.cloze 已置位 ⇒ 之后提交自评会让填空页突然迟到弹出，把人劫持出地图。
  // I6（v3.68.0）：分派级兜底——此前 renderMap/renderProfile/renderKeyPoints/renderOnePager/
  // renderTplBook 五视图无 try/catch（对照 quiz/cards/cloze/eval/stats 五个有自愈的），任何一个被
  // 畸形数据抛错 ⇒ 内容区永久空白 + 每次点击重抛；**个人页是导出备份/重置数据的唯一出口，砖化=不可自救**
  //（首轮 P0 砖化家族的残留盲区）。只清视图态（cloze/currentView）、不碰用户数据，回 map 给出口，
  // 错误原样 rethrow——pageerror 机制继续生效，测试不丢敏感度（v3.41.0 纪律③）。
  try {
    if (App.cloze) { renderCloze(); return; }
    if (App.currentEval) { renderEval(); return; }
    if (App.currentView === "cards") { renderCards(); return; }
    if (App.currentView === "stats") { renderStats(); return; }
    if (App.currentView === "keypoints") { renderKeyPoints(); return; }
    if (App.currentView === "onepager") { renderOnePager(); return; }
    if (App.currentView === "tplbook") { renderTplBook(); return; }
    if (App.currentView === "profile") renderProfile();
    else {
      // v4.0（B4-2 · D1）：地图视图挂「学习路径」常驻区块——四段（每日目标 / 待复习 / 新知识 / 模考入口）
      // 位于 .view-header 之后，地图树与既有功能芯片全部保留在路径区下方（既有入口一个不少）。
      // ⚠️ 路径区渲染失败由本函数的 catch 统一兜底（ErrLog.push + 回首页 + rethrow）⇒ 不白屏。
      renderMap();
      mountPlanPath(main);
    }
  } catch (e) {
    ErrLog.push({ t: Date.now(), type: "error", msg: "renderMain分派失败:" + (e && e.message || e) });
    App.cloze = null;
    App.currentView = "map";
    App.currentTree = "knowledge";
    renderTabbar();
    try {
      renderHeader();
      renderMap();
      showToast("页面渲染出了点问题，已回到首页", 3000);
    } catch (e2) { /* 兜底也抛 = Store 数据真坏，包装无意义，让 e2 随下面一起冒 */ }
    throw e;
  }
}
