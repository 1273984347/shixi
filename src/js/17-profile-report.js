// ============ 个人视图 ============
// ============ 学习报告引擎（周报/月报/年报 = 同一引擎不同窗口）============
// 纯查询不落盘：dailyLog（量/对/主观 w）+ examLog（模考）+ wrongBook 时间戳（毕业/入本）
// + achievements.unlockedAt（里程碑）。旧档缺字段按 0 处理，不造假回填（沿用贡献图惯例）。
function _weekStart(d) {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - (s.getDay() + 6) % 7);   // 周一为一周起点
  return s;
}
// 日期格式化统一走 shixi-core 的 Clock.formatDate（阶段 5 口径同源：客户端与服务端逐字一致）。
//   ⚠️ 行为等价：内核 formatDate 用同一套本地时区 YYYY-MM-DD 口径，与原实现逐字相同
//   （含 Invalid Date ⇒ 同样产出 "NaN-NaN-NaN"）。
function _fmtDate(d) {
  return Clock.formatDate(d.getTime());
}
function buildReport(kind, now) {
  // ⚠️ 阶段 4：未传 now 时走 Clock.now()（可注入时钟）；不注入时与改造前逐字等价。
  const t = now != null ? new Date(now) : new Date(Clock.now());
  const todayMid = new Date(t.getFullYear(), t.getMonth(), t.getDate());
  let start, prevStart = null, prevEnd = null, title;
  if (kind === "week") {
    start = _weekStart(todayMid);
    prevEnd = new Date(start.getTime() - 86400000);
    prevStart = new Date(prevEnd.getTime() - 6 * 86400000);
    title = `周报 · ${_fmtDate(start).slice(5)} → ${_fmtDate(todayMid).slice(5)}`;
  } else if (kind === "month") {
    start = new Date(todayMid.getFullYear(), todayMid.getMonth(), 1);
    prevEnd = new Date(start.getTime() - 86400000);
    prevStart = new Date(prevEnd.getFullYear(), prevEnd.getMonth(), 1);
    title = `${todayMid.getFullYear()} 年 ${todayMid.getMonth() + 1} 月报 · ${_fmtDate(start).slice(5)} → ${_fmtDate(todayMid).slice(5)}`;
  } else {
    // 年报 = 全程战役视角：从最早记录日起（上限 365 天），考后即全程复盘
    const dates = Object.keys(Store.data.dailyLog || {}).sort();
    const earliest = dates.length ? new Date(dates[0] + "T00:00:00") : todayMid;
    const cap = new Date(todayMid.getTime() - 364 * 86400000);
    start = earliest < cap ? cap : earliest;
    title = `全程报告 · ${_fmtDate(start)} → ${_fmtDate(todayMid)}`;
  }
  const endMs = todayMid.getTime() + 86399000;

  // 练习量聚合：n 答题 / c 答对 / w 主观 / 活跃天数 / 配额达标天数（按当天的动态配额口径）
  const agg = (s, e) => {
    const sMs = s.getTime(); const eMs = e ? e.getTime() + 86399000 : endMs;
    let n = 0, c = 0, w = 0, active = 0, quotaDays = 0, t = 0, q = 0;
    Object.keys(Store.data.dailyLog || {}).forEach(k => {
      const d = new Date(k + "T00:00:00");
      const dMs = d.getTime();
      if (dMs < sMs || dMs > eMs) return;
      const rec = Store.data.dailyLog[k];
      if (!rec || (!rec.n && !rec.q)) return;
      n += rec.n; c += rec.c || 0; w += rec.w || 0; t += rec.t || 0; q += rec.q || 0; active += 1;
      // I1（v3.63.0）：考后日配额停用（mc=0），不计入「配额达标天数」——否则任何活跃日都算达标
      const dq = dailyQuota(d);
      if (!dq.postExam && rec.n >= dq.mc) quotaDays += 1;
    });
    // 做题速度（v3.13.0）：样本 <20 题不出数，不假装有统计意义
    const speed = q >= 20 ? Math.round(t / q) : null;
    return { n, c, w, t, q, active, quotaDays, speed, acc: n ? Math.round(c / n * 100) : null };
  };
  const cur = agg(start, null);
  const prev = prevStart ? agg(prevStart, prevEnd) : null;

  // 模考（窗口内升序，取最新；环比取上一窗口最新）
  const inWin = (at, s, e) => at >= s.getTime() && (e ? at <= e.getTime() + 86399000 : at <= endMs);
  const exams = (Store.data.examLog || []).filter(e => inWin(e.at, start, null)).sort((a, b) => a.at - b.at);
  const prevLatest = prevStart ? (Store.data.examLog || []).filter(e => inWin(e.at, prevStart, prevEnd)).sort((a, b) => a.at - b.at).pop() : null;
  const latest = exams[exams.length - 1] || null;

  // SRS 战果（全课程合计；v3.35.1 起错题与复习排期分账统计，到期建议取合计）
  let graduated = 0, newWrong = 0, activeTotal = 0, dueTotal = 0, reviewActive = 0, reviewDue = 0;
  COURSE_ORDER.forEach(cid => {
    activeTotal += Store.activeWrongList(cid).length;
    dueTotal += Store.dueWrongCount(cid);
    reviewActive += Store.activeReviewList(cid).length;
    reviewDue += Store.dueReviewCount(cid);
    Store.getWrongList(cid).forEach(e => {
      if (e.graduatedAt && inWin(new Date(e.graduatedAt).getTime(), start, null)) graduated += 1;
      if (e.createdAt && inWin(e.createdAt, start, null)) newWrong += 1;
    });
  });

  // 里程碑
  const achv = (Store.data.achievements || []).filter(a => a.unlockedAt && inWin(new Date(a.unlockedAt).getTime(), start, null));

  // 一句话建议（数据驱动，优先级从高到低）
  const elapsed = Math.max(1, Math.round((todayMid - start) / 86400000) + 1);
  const dueSum = dueTotal + reviewDue;
  let advice;
  if (dueSum > 0) advice = `到期复习积压 ${dueSum} 道（错题+曾做对的题）——先「错题重刷」清零再开新练习，欠账滚到考前会压垮总扫荡`;
  else if (prev && cur.acc != null && prev.acc != null && cur.acc < prev.acc - 3) advice = `正确率环比回落 ${prev.acc}% → ${cur.acc}%，去学情面板从置顶弱项回练`;
  else if (kind === "week" && !exams.length) advice = `本周还没整卷模考——每科一次「整卷模式」，分数趋势比正确率更接近考场结果`;
  else if (prev && prev.n > cur.n && cur.active / elapsed < 0.6) advice = `出勤 ${cur.active}/${elapsed} 天偏少——连续小量比单日爆量更符合遗忘曲线`;
  else if (latest) advice = `节奏健康（最新模考 ${latest.score}/${latest.scored}）——保持配额，考前 14 天毕业错题自动回流`;
  else advice = `保持每日配额节奏；有整卷成绩后这里会给出分差诊断`;

  return { kind, title, start, end: todayMid, cur, prev, exams, latest, prevLatest, examGroups: groupExamsByCourse(exams), graduated, newWrong, activeTotal, dueTotal, reviewActive, reviewDue, achv, advice, streak: Store.data.user.streak };
}

// 模考按科目分段（T-08 · v3.116.0）：报告卡此前只给一行模考汇总 ⇒ 用户看不出「哪科、考了几次、走势如何」。
// 分段口径（三条，都是产品决策，不是实现细节）：
//   ① 组顺序 = COURSE_ORDER（稳定可预期；只列本期确有模考的科目）⇒ 不因时间波动而跳动；
//   ② 组内倒序（最新在前）⇒ 与学情面板的模考列表（slice(-5).reverse()）同款，用户先看到最近一次；
//   ③ **未知科目不挂行级 data-theme**：导入档可能带已下线/外部 cid，若也挂行级作用域，
//      组内会**继承用户主题色**（--theme-primary）⇒ 读作「某科的专属模考」⇒ 误导（C-08 同族问题）。
//      未知组因此保持中性灰边（CSS 兜底），与已知科目组视觉可区分。
function groupExamsByCourse(exams) {
  const byCid = new Map();
  (exams || []).forEach(e => {
    if (!e || typeof e !== "object") return;
    const cid = typeof e.course === "string" ? e.course : "";
    if (!byCid.has(cid)) byCid.set(cid, []);
    byCid.get(cid).push(e);
  });
  const known = COURSE_ORDER.filter(cid => byCid.has(cid));
  const unknown = [...byCid.keys()].filter(cid => !COURSES[cid]);
  return known.concat(unknown).map(cid => {
    const c = COURSES[cid];
    const items = byCid.get(cid).slice().reverse();      // ② 最新在前
    return {
      cid,
      theme: c ? c.theme : null,                          // ③ 未知科目 ⇒ null（渲染时不挂 data-theme）
      name: c ? c.name : (cid || "未标注科目"),
      icon: "book",
      count: items.length,
      items
    };
  });
}

// 报告转纯文本（复制留档用，可直接贴进 分析报告/）
function reportToText(r) {
  const L = [];
  L.push(`【时习 ${r.title}】`);
  L.push(`练习：${r.cur.n} 题 · 正确率 ${r.cur.acc == null ? "—" : r.cur.acc + "%"}${r.prev && r.prev.acc != null && r.cur.acc != null ? `（环比 ${r.cur.acc >= r.prev.acc ? "+" : ""}${r.cur.acc - r.prev.acc}pp）` : ""} · 主观 ${r.cur.w} 道${r.cur.speed != null ? ` · 速度 ${r.cur.speed} 秒/题（整卷节奏 54 秒/题）` : ""}`);
  L.push(`出勤：${r.cur.active} 天（配额达标 ${r.cur.quotaDays} 天）· 连续打卡 ${r.streak} 天`);
  if (r.exams.length) {
    L.push(`模考：${r.exams.length} 次 · 最新 ${r.latest.score}/${r.latest.scored}（${r.latest.date} ${r.latest.type}）`);
    r.exams.forEach(e => L.push(`  - ${e.date} ${e.type} ${e.course}：${e.score}/${e.scored}（正确率 ${e.accuracy}%）`));
  } else L.push(`模考：本期无`);
  L.push(`错题：毕业 ${r.graduated} · 新入 ${r.newWrong} · 在册 ${r.activeTotal} · 到期 ${r.dueTotal}`);
  if (r.reviewActive || r.reviewDue) L.push(`复习排期（曾做对的题）：在册 ${r.reviewActive} · 到期 ${r.reviewDue}`);
  if (r.achv.length) L.push(`成就：${r.achv.length} 枚`);
  L.push(`建议：${r.advice}`);
  return L.join("\n");
}

// ---------- 个人页分区渲染器 ----------
// renderProfile 模板里较重的四个区块抽成具名渲染器；区块 id（sec-*）与导航芯片
// data-target 一一对应（W72 断言此契约）。返回 HTML 片段，事件绑定统一在 renderProfile 末尾。

// 科目封面网格区（v4.1.0 · E 档）：7 张 1:1 学科封面，底部 25% 文字带叠科目名。
// ⚠️ 素材走**字面量文件路径**（assets/cards/light/*.jpg）——**不走** COURSE_ICONS 那套 data URI 常量。
//   原因（实测归因）：把 165 KB 封面 base64 内联进 index.html ⇒ **LCP 260ms → 528ms（+102%）**；
//   对照实验（摘掉内联重建）⇒ LCP 292ms / FCP 56ms，确认是内联拖累首屏。
//   而封面**只在个人页用**、首屏根本不需要 ⇒ 桌面端走外部相对路径（与 Hero 同一机制）首屏零负担；
//   手机单文件版由 scripts/build-single.js 在打包时把字面量路径换成 data URI ⇒ 手机端仍零外链。
// ⚠️ **必须是字面量**：src 里若写 `${...}` 模板表达式，build-single 的正则匹配不到 ⇒ 手机端破图。
// ⚠️ 底图本身的底部 25% 是**纯净文字带**（实测饱和像素 0.00%）⇒ 科目名叠上去不会压住插画。
// ⚠️ 只列**激活考期**的科目（与顶栏科目条同口径）⇒ 切考期时网格跟着换。
// ⚠️ 返回值**不以换行开头**——调用点那行自带缩进。
// ⚠️ 每个科目的 <img src> 必须是**完整字面量**（不能是模板表达式）——
//    scripts/build-single.js 的内联正则要求源码里出现 `assets/cards/light/xxx.jpg` 字面量，
//    写成 `${...}` 模板表达式 ⇒ 正则匹配不到 ⇒ 手机单文件版保留相对路径 ⇒ 破图。
//    ⇒ 这里刻意「啰嗦」地逐科目展开 img 标签，不抽公共函数。
function profileCourseCardsHtml() {
  const cids = Store.activeTrackCourses();
  if (!cids.length) return "";
  const has = cid => cids.indexOf(cid) >= 0;
  const cur = cid => cid === App.currentCourse;
  const nm = cid => escapeHTML(COURSES[cid].name);
  const fn = cid => escapeHTML(COURSES[cid].fullName);
  let items = "";
  if (has("15043")) items += `
          <button class="course-cover${cur("15043") ? " is-current" : ""}" data-cover-cid="15043"
                  aria-label="${nm("15043")} 科目封面${cur("15043") ? "（当前科目）" : ""}"
                  ${cur("15043") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-shigang.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("15043")}</b>
              <span>${fn("15043")}</span>
            </span>
          </button>`;
  if (has("15044")) items += `
          <button class="course-cover${cur("15044") ? " is-current" : ""}" data-cover-cid="15044"
                  aria-label="${nm("15044")} 科目封面${cur("15044") ? "（当前科目）" : ""}"
                  ${cur("15044") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-mayuan.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("15044")}</b>
              <span>${fn("15044")}</span>
            </span>
          </button>`;
  if (has("15040")) items += `
          <button class="course-cover${cur("15040") ? " is-current" : ""}" data-cover-cid="15040"
                  aria-label="${nm("15040")} 科目封面${cur("15040") ? "（当前科目）" : ""}"
                  ${cur("15040") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-xigai.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("15040")}</b>
              <span>${fn("15040")}</span>
            </span>
          </button>`;
  if (has("101")) items += `
          <button class="course-cover${cur("101") ? " is-current" : ""}" data-cover-cid="101"
                  aria-label="${nm("101")} 科目封面${cur("101") ? "（当前科目）" : ""}"
                  ${cur("101") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-sizheng.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("101")}</b>
              <span>${fn("101")}</span>
            </span>
          </button>`;
  if (has("808")) items += `
          <button class="course-cover${cur("808") ? " is-current" : ""}" data-cover-cid="808"
                  aria-label="${nm("808")} 科目封面${cur("808") ? "（当前科目）" : ""}"
                  ${cur("808") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-yishi.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("808")}</b>
              <span>${fn("808")}</span>
            </span>
          </button>`;
  if (has("00504")) items += `
          <button class="course-cover${cur("00504") ? " is-current" : ""}" data-cover-cid="00504"
                  aria-label="${nm("00504")} 科目封面${cur("00504") ? "（当前科目）" : ""}"
                  ${cur("00504") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-yigai.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("00504")}</b>
              <span>${fn("00504")}</span>
            </span>
          </button>`;
  if (has("201")) items += `
          <button class="course-cover${cur("201") ? " is-current" : ""}" data-cover-cid="201"
                  aria-label="${nm("201")} 科目封面${cur("201") ? "（当前科目）" : ""}"
                  ${cur("201") ? 'aria-current="true"' : ""}>
            <img class="course-cover__img" src="assets/cards/light/zk-card-yingyu.jpg" alt="" width="512" height="512" decoding="async">
            <span class="course-cover__cap">
              <b>${nm("201")}</b>
              <span>${fn("201")}</span>
            </span>
          </button>`;
  if (!items) return "";
  return `<div class="profile-section" id="sec-covers">
      <h3 class="profile-section-title">${uiIcon("cover")} 科目封面</h3>
      <div class="course-cover-grid">
        ${items}
      </div>
      <div class="quota-sub" style="margin-top:8px">点封面切科目；当前科目高亮。</div>
    </div>`;
}

// 各科过线风险（v3.101.0：原文写「三科」是接入 00504/808 前留下的，与实际科目数矛盾 ⇒ 不写数字）：
//   风险高者排前；T-14 内预测分与模考分融合（标「含模考」）；弱项按钮直达知识节点
function profileRiskSectionHtml() {
  const board = riskBoard();
  const badge = { high: "高", mid: "中", low: "低", none: "数据不足" };   // v3.67.0 V4：⚪ 白圆白底不可见 → 🔘 带环
  const fused = examDaysLeft() <= 14;
  return `
      <div class="profile-section" id="sec-risk">
        <h3 class="profile-section-title">${uiIcon("risk")} 过线风险（先刷排最前）</h3>
        <div class="rk-board">
          ${board.map(r => `
            <div class="rk-row" data-theme="${COURSES[r.cid].theme}">
              <div class="rk-head">
                <span class="rk-name">${courseIconHtml(r.cid)}${COURSES[r.cid].name}</span>
                <span class="rk-badge">${badge[r.risk]}</span>
              </div>
              <div class="rk-score"><span class="rk-score-num">${r.effective == null ? "—" : r.effective}</span><span class="rk-score-unit">${r.effective == null ? "" : " 分"}</span>${fused && r.mock && r.effective != null ? '<span class="rk-fused">含模考</span>' : ""}</div>
              <div class="rk-sub"><span class="rk-sub-i">预测 ${r.predict == null ? "—" : r.predict + " 分"}</span><span class="rk-sub-i">全真模考 ${r.mock ? r.mock.score + " 分（" + r.mock.date + "）" : "未模考"}</span></div>
              ${r.weakNodes.map(wn => `<button class="rk-weak" data-rcid="${r.cid}" data-rnode="${wn.id}">弱：${escapeHTML(wn.name)} ${wn.acc}%</button>`).join("")}
            </div>`).join("")}
        </div>
      </div>`;
}

// 报告卡 · 模考逐条列表（T-08）：按科目分组，每组挂**行级 data-theme**（与风险卡 .rk-row 同款）。
// ⚠ 着色边界（承接 C-08 / T-01）：**跨科目的外层**（报告卡壳、汇总行、建议行）仍是固定信息色/中性色；
//   只有「一组 = 一科」的组内才允许科目色 ⇒ 用户不会把整张跨科报告误读成某科的专属报告。
// ⚠ 模板字符串内的注释若含反引号会**提前闭合字符串** ⇒ 页面半残且无报错（v3.115.0 踩过）：本函数注释全在模板外。
function profileReportExamListHtml(r) {
  const groups = (r && r.examGroups) || [];
  if (!groups.length) return "";
  const num = (v) => (typeof v === "number" && isFinite(v)) ? v : null;
  return `
        <div class="rep-exams">
          ${groups.map(g => `
            <div class="rep-exam-group"${g.theme ? ` data-theme="${g.theme}"` : ""}>
              <div class="rep-exam-group-title">${courseIconHtml(g.cid) || `<span class="rep-exam-glyph">${uiIcon(g.icon)}</span>`}${escapeHTML(g.name)}<span class="rep-exam-count">${g.count} 次</span></div>
              ${g.items.map(e => {
                const sc = num(e.score), tot = num(e.scored), acc = num(e.accuracy);
                return `<div class="rep-exam-row">
                  <span class="rep-exam-date">${escapeHTML(e.date || "—")}</span>
                  <span class="rep-exam-type">${escapeHTML(e.type || "")}</span>
                  <span class="rep-exam-score">${sc == null ? "—" : sc}${tot == null ? "" : "/" + tot}</span>
                  <span class="rep-exam-acc">${acc == null ? "—" : acc + "%"}</span>
                </div>`;
              }).join("")}
            </div>`).join("")}
        </div>`;
}

// 学习报告卡片：周/月/年切换（App.reportKind），含环比、模考、错题本/复习排期合并口径与建议
// v3.115.0（T-01）：报告卡是**跨科目聚合器**（练习/模考/错题全站合计）⇒ 建议行**不用会随用户主题/
// 科目变化的色**：--theme-primary 是**用户主题偏好色**（个人页「主题切换」），选「史纲暗红」⇒ 整张跨科目
// 报告卡变暗红 ⇒ 读作「史纲的专属报告」⇒ 误导。改用**固定信息色**（见 .quota-advice）。
// 顺带把颜色从 inline style 收进 CSS ⇒ 后续改色只有一处，且不再有「随手写 inline 主题色」的机会。
// ⚠⚠ **注释放模板字符串外**：模板字符串内的注释若含反引号（\`）⇒ 会**提前闭合字符串** ⇒ 语法错误 ⇒
// 整个拼接块不执行 ⇒ 页面半残（App 未定义）且**没有任何运行时报错提示**。
function profileReportCardHtml() {
  const r = buildReport(App.reportKind || "week");
  const delta = r.prev && r.cur.acc != null && r.prev.acc != null ? r.cur.acc - r.prev.acc : null;
  return `
        <div class="rep-card">
          <div class="quota-line">${r.title}</div>
          <div class="quota-sub">${uiIcon("pencil")} 练习 <b>${r.cur.n}</b> 题 · 正确率 <b>${r.cur.acc == null ? "—" : r.cur.acc + "%"}</b>${delta != null ? `（环比 ${delta >= 0 ? "+" : ""}${delta}pp）` : ""} · 主观 ${r.cur.w} 道 · 出勤 ${r.cur.active} 天（配额达标 ${r.cur.quotaDays} 天）${r.cur.speed != null ? ` · 做题速度 <b>${r.cur.speed}</b> 秒/题${r.prev && r.prev.speed != null ? `（上期 ${r.prev.speed}）` : ""}（整卷节奏 54 秒/题）` : ""}</div>
          <div class="quota-sub">${uiIcon("exam")} 模考：${r.exams.length ? `${r.exams.length} 次 · 最新 ${r.latest.score}/${r.latest.scored}（${r.latest.date} ${r.latest.type}）` : "本期无"}</div>
          ${profileReportExamListHtml(r)}
          <div class="quota-sub">${uiIcon("wrongbook")} 错题：毕业 <b>${r.graduated}</b> · 新入 ${r.newWrong} · 在册 ${r.activeTotal} · 到期 <b>${r.dueTotal}</b>${(r.reviewActive || r.reviewDue) ? `<br>${uiIcon("calendar")} 复习排期（曾做对的题）：在册 ${r.reviewActive} · 到期 <b>${r.reviewDue}</b>` : ""}</div>
          ${(() => {
            // 认知对比（v3.56.0 工作包 B，消费点②）：qStats 按 kind 聚合的实测正确率；
            // 分母只含已标注题、样本 <2 显示"样本不足"（E4）。零调度联动（方案 3.6 禁令）。
            const ka = kindAccuracy();
            if (!ka.recallN && !ka.applyN) return "";
            return `<div class="quota-sub">${uiIcon("brain")} 认知对比（自动标注 · 仅供参考）：死记 <b>${ka.recall}</b>（作答 ${ka.recallN}） · 灵活 <b>${ka.apply}</b>（作答 ${ka.applyN}）</div>`;
          })()}
          ${r.achv.length ? `<div class="quota-sub">${uiIcon("trophy")} 期内解锁成就 ${r.achv.length} 枚</div>` : ""}
          <div class="quota-sub quota-advice">${uiIcon("sparkle")} ${r.advice}</div>
        </div>`;
}

// 今日任务·配额卡：单选/主观两条进度条 + 距考与分科每天建议量
function profileTasksQuotaHtml() {
  const q = dailyQuota();
  // I1（v3.63.0）：考后渲染休整引导——原卡在考后会显示「距考 1 天 · 全库题量摊成日量」的荒谬数字
  if (q.postExam) {
    return `
        <div class="quota-card">
          <div class="quota-line">${uiIcon("exam")} 考季已结束 · 考后休整</div>
          <div class="quota-sub">每日配额与 SRS 收口已停用；练习、错题本与背卡照常可用。</div>
          <div class="quota-sub">${uiIcon("calendar")} 在下方「考期」设置下一考期后，每日计划自动恢复。</div>
        </div>`;
  }
  const dt = Store.data.user.dailyTasks;
  const mcDone = Math.min(dt.quiz10?.count || 0, q.mc);
  const esDone = Math.min(dt.write1?.count || 0, q.essay);
  return `
        <div class="quota-card">
          <div class="quota-line">距考 <b>${q.days}</b> 天 · 今日建议：<b>单选 ${q.mc}</b> 题 + 主观 <b>${q.essay}</b> 道</div>
          <div class="quota-bar"><span style="width:${Math.round(mcDone / q.mc * 100)}%"></span></div>
          <div class="quota-sub">单选 ${mcDone}/${q.mc}（${(q.courses || COURSE_ORDER).map(cid => `${COURSES[cid].name} ${Math.ceil((q.mcPerCourse[cid] || 0) / q.days)}`).join(" · ")} 题/天）</div>
          <div class="quota-bar"><span class="es" style="width:${Math.round(esDone / q.essay * 100)}%"></span></div>
          <div class="quota-sub">主观 ${esDone}/${q.essay}（全库 ${q.totalEssay} 道 ÷ 剩余天数）</div>
        </div>`;
}

// 今日任务·打卡清单：due0 文案随全科到期数动态改写（W84 断言该文案条件优先于默认文案）
function profileDailyTasksHtml() {
  const dueAll = Store.dueAllCount();   // v3.35.0：错题本 + 复习排期合并口径
  const q = dailyQuota();
  return DAILY_TASK_TEMPLATES.map(t => {
    const done = Store.data.user.dailyTasks[t.id]?.done;
    const text = t.id === "quiz10" ? (q.postExam ? "考后休整 · 单选无配额要求" : `答对${q.mc}道单选题（距考 ${q.days} 天）`)
      : t.id === "write1" ? (q.postExam ? "考后休整 · 主观无配额要求" : `完成${q.essay}道主观自评/默写`)
      : t.id === "due0" ? (dueAll ? `完成 1 组错题重刷/总扫荡（待清到期 ${dueAll} 道）` : t.text)
      : t.text;
    return `
            <div class="task-item ${done ? "done" : ""}">
              <div class="task-check">${uiIcon("checkmark")}</div>
              <div class="task-content">
                <div class="task-text">${text}</div>
                <div class="task-reward">奖励：${t.reward.xp ? `+${t.reward.xp} XP` : `+ 生命`}</div>
              </div>
            </div>
          `;
  }).join("");
}

// 个人页：单页平铺十区块（导航芯片锚点滚动定位），模板渲染后统一绑定区块事件；
// 复制类按钮统一走 copyText（带 execCommand 降级回退）。
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileNavHtml() {
  return (() => {
  
        // v3.21.0 锚点导航：个人页十余区块单页平铺，低频区（备份/考期）滚动成本高
        const navs = [
          // v4.1.0（E 档）：新增「科目封面」区块（7 张 1:1 学科封面网格，点封面切科目）
          // v4.2.0：chip 文字前的 emoji 退役 ⇒ 改用插画图标（[id, 文字, 图标 key]）
          ["sec-covers", "封面", "cover"],
          ["sec-risk", "风险", "risk"], ["sec-heat", "热度", "heat"], ["sec-flags", "存疑", "flag"],
          ["sec-report", "报告", "report"], ["sec-tasks", "任务", "task"], ["sec-achv", "成就", "trophy"],
          ["sec-appearance", "外观", "palette"], ["sec-examday", "考期", "calendar"], ["sec-import", "备份", "folder"]
        ];
        return `<div class="profile-nav" id="profile-nav">${navs.map(([id, label, iconKey]) =>
          `<button class="pn-chip" data-target="${id}">${uiIcon(iconKey)} ${label}</button>`).join("")}</div>`;
      
  })();
}
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileFlagsHtml() {
  return (() => {
  
          const list = Store.flagList();
          if (!list.length) return `<div class="quota-sub">暂无存疑题。答题中点「这题有疑问」即可标记可疑答案，导出备份会自动携带。</div>`;
          return `<div class="flag-list">${list.map(f =>
            `<div class="flag-row"><span class="flag-stem">[${f.cid}] ${escapeHTML(f.raw)}</span><span class="flag-date">${_fmtDate(new Date(f.at))}</span></div>`
          ).join("")}</div>`;
        
  })();
}
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileExamDayValueHtml() {
  return (() => {
  
            const d = (Store.data.user.examDay) || EXAM_DAY;
            // v3.46.0：本地 pad 副本已删除，统一走 _fmtDate。examDay 是 [y,m,d] **人类月份**，
            // Date 构造需 m-1；越界月（如 13）会滚到下一年、越界日会滚月 ⇒ 先校验再构造，
            // 非法时回落默认考期（原写法会产出 "2026-13-45" 这种 date input 认不出的值）。
            const y = d[0], m = d[1], dd = d[2];
            const ed = EXAM_DAY;
            if (!(m >= 1 && m <= 12) || !(dd >= 1 && dd <= 31)) return _fmtDate(new Date(ed[0], ed[1] - 1, ed[2]));
            return _fmtDate(new Date(y, m - 1, dd));
          
  })();
}
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileExamDayHintHtml() {
  return (() => {
  
          const d = (Store.data.user.examDay) || EXAM_DAY;
          return `${d[0]} 年 ${d[1]} 月 ${d[2]} 日 · 距考 ${examDaysLeft()} 天`;
        
  })();
}
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileImportEntryHtml() {
  return (() => {
  
            // v3.44.0：导入后的直达入口——题目在「历年真题 → 已导入真题」节点里，
            // 此前只有一个 1.5 秒 toast 指路，用户多半根本不知道去哪找。
            const files = Object.keys(Store.data.importBank || {});
            if (!files.length) return "";
            const n = files.length, cnt = Object.values(Store.data.importBank).reduce((a, b) => a + b.length, 0);
            // v3.47.0（TD-12）：清理入口——导入卷占 localStorage 配额，导多了要能删。
            return `<button class="btn-primary" id="go-imported" style="width:100%;margin-top:10px">${uiIcon("import")} 去练已导入的真题（${n} 份 · ${cnt} 题）</button>`
              + `<button class="btn-secondary" id="clear-import-bank" style="width:100%;margin-top:8px">${uiIcon("trashcan2")} 清理导入卷（${n} 份 · ${cnt} 题）</button>`;
          
  })();
}
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileBackupHintHtml() {
  return (() => {
          // ⚠️ v3.50.0：提取成独立函数后不再有 renderProfile 的局部 `user` ⇒ 这里显式取一次
          //    （否则报 ReferenceError；A/B 逐字比对抓到的）。
          const user = Store.data.user;
            const bk = user.lastBackupAt;
            const bkDays = bk ? Math.floor((Clock.now() - bk) / 86400000) : null;
            const stale = bkDays == null ? Store.data.stats.total >= 30 : bkDays >= 7;
            return `<div class="quota-sub" style="margin:0 0 10px;color:${stale ? "var(--theme-danger)" : "inherit"}">${stale ? uiIcon("crossmark") + " " : uiIcon("checkmark") + " "}${bkDays == null ? "从未备份——SRS 进度只存在本机浏览器，清缓存即全部丢失，建议现在导出一次" : `上次备份 ${bkDays} 天前——本地 HTML 的 localStorage 可能被系统清理，建议每周导出一次`}</div>`;
          
  })();
}
// v3.50.0（TD-08）：从 renderProfile 模板中提取的独立区块（逐字搬运，渲染结果不变）
function profileStorageUsageHtml() {
  return (() => {
   const u = storeUsage(); return `<div class="quota-sub" id="storage-usage" style="margin:0 0 10px;${u.pct >= 60 ? "color:var(--theme-danger)" : ""}">${uiIcon("storage")} 当前数据 ${u.kb} KB · 占 localStorage 常见配额约 ${u.pct}%${u.pct >= 60 ? " · 接近配额，请立即导出备份" : ""}</div>`; 
  })();
}