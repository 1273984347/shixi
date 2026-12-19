// ============ 选项乱序 ============
// 中和源文件答案字母分布偏斜；锚定项（含"以上"）固定末位，纯数字/百分比选项保持升序。
// 只改位置不改内容，答案字母同步重映射。
// 按给定排列重排选项并重映射答案字母（克隆语义，不碰 BANK）。
// 克隆上挂 _order 供断点续答存档复现排布（v3.15.0）；_order 只存在会话克隆上，不进 BANK。
// v3.94.0：字母表扩到 A~H（导入卷放开到 5~8 个选项）。
const OPT_LETTERS_8 = "ABCDEFGH";
function shuffleOptionsWithOrder(question, order) {
  // v3.95.0：**order 长度必须等于选项数**——否则直接放弃重排（返回原题，不做任何字母重映射）。
  //   旧实现不校验 ⇒ order 比选项短时 `order.map` 只产出 order.length 个选项 ⇒
  //   **选项被静默截短**（8 选项题只剩 4 个），且 `order.indexOf(...)` 返回 -1 ⇒
  //   `OPT_LETTERS_8[-1]` = undefined ⇒ **答案字母变成字符串 "undefined"** ⇒ 该题永远判错。
  //   触发路径：续答存档里的排列 p 与题库当前选项数不一致（题库更新/选项数变化）。
  // ⚠️ 早退时返回**克隆**（Object.assign({}, question)）而非原对象引用 ——
  //   文件头承诺「只改位置不改内容，克隆语义，不碰 BANK」⇒ 返回原引用会把 BANK 里的题
  //   对象直接放进会话，后续任何对会话题的写入都会污染题库（盲审抓出，当前不可观测）。
  if (!Array.isArray(order) || order.length !== question.opts.length) return Object.assign({}, question);
  const texts = question.opts.map(o => String(o).replace(/^[A-H]\s*[\.、．]\s*/, ""));
  const q = Object.assign({}, question, {
    opts: order.map((oldIdx, newIdx) => OPT_LETTERS_8[newIdx] + ". " + texts[oldIdx])
  });
  if (question.ans) {
    // 答案字母重映射：单字母（单选）与**多字母（多选题，如 "AC"）都要逐字母映射**。
    // ⚠️ v3.94.0 顺带修既有缺陷：多选题的 ans 是多字母，旧代码只处理单字母 ⇒
    //   多选题选项被乱序后**答案字母没跟着换**（选项位置变了、答案没变）⇒ 判分必错。
    const remap = ch => OPT_LETTERS_8[order.indexOf(OPT_LETTERS_8.indexOf(ch))];
    if (/^[A-H]$/.test(question.ans)) q.ans = remap(question.ans);
    else if (/^[A-H]{2,}$/.test(question.ans)) q.ans = question.ans.split("").map(remap).join("");
  }
  q._order = order.slice();
  return q;
}
function shuffleOptions(question) {
  // v3.94.0：匹配题（match:true）的选项是**段落池**（顺序本身就是题目内容）⇒ 绝不乱序；
  //   选项数放宽到 4~8（导入卷的新题型有 7~8 个候选项）。
  if (!question.opts || question.match === true) return question;
  if (question.opts.length < 4 || question.opts.length > 8) return question;
  const texts = question.opts.map(o => String(o).replace(/^[A-H]\s*[\.、．]\s*/, ""));
  const allNumeric = texts.every(t => /^[\d.,%％]+$/.test(t.trim()));
  let order;
  if (allNumeric) {
    order = texts.map((_, i) => i).sort((a, b) => parseFloat(texts[a]) - parseFloat(texts[b]));
  } else {
    const movable = [], anchored = [];
    texts.forEach((t, i) => (/以上/.test(t) ? anchored : movable).push(i));
    for (let k = movable.length - 1; k > 0; k--) {
      const r = Math.floor(Math.random() * (k + 1));
      [movable[k], movable[r]] = [movable[r], movable[k]];
    }
    order = movable.concat(anchored);
  }
  return shuffleOptionsWithOrder(question, order);
}

// ============ 开始答题 ============
// 错题本空状态：给出去处而不是一句 toast 死胡同（Empty State 模式）
// ============ 今日计划（v3.13.0）：核对清单式调度器（不发奖、不改任务口径） ============
// S1 清到期错题 → S2 弱项练对 10 题 → S3 补足今日单选配额；完成条件全部复用既有口径
function todayPlanData() {
  const today = Store._today();
  const dueAll = Store.dueAllCount();   // v3.35.0：错题本 + 复习排期合并口径，与全科清到期队列严格一致
  const quota = dailyQuota();
  const mcDone = Math.min(Store.data.user.dailyTasks.quiz10?.count || 0, quota.mc);
  let p = Store.data.planLog[today];
  if (!p) {
    const board = riskBoard().find(r => r.cid === App.currentCourse);
    const wn = board && board.weakNodes[0];
    if (wn) {
      p = { cid: App.currentCourse, nodeId: wn.id, nodeName: wn.name, weakRight: 0 };
    } else {
      // 无弱项数据：退 review 综合节点，review 无题再退首个有题节点
      const tree = KNOWLEDGE_TREE[App.currentCourse] || [];
      const hasQ = id => (BANK[App.currentCourse]?.knowledge?.[id] || []).length > 0;
      const fb = tree.find(n => n.id === "review" && hasQ("review")) || tree.find(n => hasQ(n.id));
      p = fb ? { cid: App.currentCourse, nodeId: fb.id, nodeName: fb.name, weakRight: 0 } : null;
    }
    if (p) { Store.data.planLog[today] = p; Store.save(); }
  }
  const weakRight = Math.min((p && p.weakRight) || 0, 10);
  return { today, dueAll, quota, mcDone, plan: p, weakRight };
}

function renderTodayPlan() {
  const d = todayPlanData();
  const steps = [
    { done: d.dueAll === 0, title: `清偿到期错题/复习（全科共 ${d.dueAll} 道）`, btn: "全科清到期", act: "wrong" },
    { done: d.weakRight >= 10, title: d.plan ? `弱项「${d.plan.nodeName}」练对 10 题（已完成 ${d.weakRight}/10）` : "暂无可定位的弱项节点（做几组题后自动出现）", btn: d.plan ? "去练弱项" : "", act: "plan-weak" },   // I7（v3.66.0）：无弱项数据不再渲染死按钮
    // I1（v3.63.0）：考后 S3 改休整项——mc=0 时 0>=0 恒"完成"，显示「补足配额（0/0）」是假完成
    d.quota.postExam
      ? { done: true, title: "考后休整 · 每日配额已停用（设置下一考期后恢复）", btn: "", act: "" }
      : { done: d.mcDone >= d.quota.mc, title: `补足今日单选配额（${d.mcDone}/${d.quota.mc}）`, btn: "去冲刺", act: "exam" }
  ];
  const titleId = uniqueModalId("tp-modal-title");   // 阶段 2：可访问名称（id 按实例唯一化）
  const modal = createModal({ labelledby: titleId });
  modal.innerHTML = `
    <div class="modal-sheet">
      <div class="modal-header">
        <span class="modal-emoji">${uiIcon("plan")}</span>
        <h2 class="modal-title" id="${titleId}">今日计划</h2>
      </div>
      <div class="tp-plan">
        ${steps.map((s, i) => `
          <div class="tp-step ${s.done ? "tp-done" : ""}">
            <div class="tp-check">${s.done ? uiIcon("checkmark") : i + 1}</div>
            <div class="tp-body">
              <div class="tp-title">${escapeHTML(s.title)}</div>
              ${s.done || !s.btn ? "" : `<button class="btn-secondary tp-go" data-act="${s.act}">${s.btn}</button>`}
            </div>
          </div>`).join("")}
      </div>
      <div class="quota-sub" style="text-align:center">完成顺序建议 1→2→3；每步可独立做，完成后自动打勾。</div>
      <div class="modal-actions">
        <button class="btn-secondary" id="tp-close">关闭</button>
      </div>
    </div>
  `;
  mountModal(modal);
  $("#tp-close").onclick = () => closeModal(modal);
  $all(".tp-go", modal).forEach(btn => {
    btn.onclick = () => {
      const act = btn.dataset.act;
      closeModal(modal);
      if (act === "wrong") {
        // 全科清到期（v3.27.0）：id=due-all 跨科收集全部科目的到期错题，计数/会话/完成条件同口径
        App.currentNode = { course: App.currentCourse, type: "wrong", id: "due-all" };
        startQuiz();
      } else if (act === "exam") {
        // v3.43.0：与首页「冲刺」共用同一确认层（限时 45 分钟 + 计入成绩单 + 答错进错题本）
        if (!confirmStartExam()) return;
        App.currentNode = { course: App.currentCourse, type: "exam", id: "all" };
        startQuiz();
      } else if (act === "plan-weak" && d.plan) {
        App.currentCourse = d.plan.cid;
        renderHeader();
        App.currentNode = { course: d.plan.cid, type: "knowledge", id: d.plan.nodeId };
        startQuiz();
      }
    };
  });
}

// ============ 学习路径首页（v4.0 · B4-2 · D1）============
// 常驻区块：挂在地图视图 .view-header 之后，按「每日目标 → 待复习 → 新知识 → 模考入口」四段组织，
// 把既有「今日计划」升级为**打开应用即见**的首页路径（原今日计划弹层保持不动，路径区只是它的入口）。
// 纪律（只复用既有口径与既有入口，不另起炉灶）：
//   ① 数字只取既有口径：dailyQuota / Store.dueAllCount / Store.wrongCount / Store.dueWrongCount /
//      Store.dueReviewCount / Store.getNodeProgress / examPaperDesc / fullExamPaperDesc —— 不新造统计公式；
//   ② 动作只走既有入口：今日计划弹层（renderTodayPlan）、全科清到期队列（type:"wrong" id:"due-all"）、
//      知识点会话（type:"knowledge"）、冲刺与整卷的确认层（confirmStartExam / fullExamPaperDesc().confirm），
//      与地图同名芯片（mapHandleFeature）同一分支语义；
//   ③ 不复用 tp-* / data-feat 选择器（既有对抗测试硬断言其数量与文案）⇒ 本区块一律用 data-plan-act；
//   ④ 视觉只用既有类（quota-card / quota-line / quota-bar / quota-sub / feature-row / feature-chip），不引入新色值。
function planPathData() {
  const cid = App.currentCourse;
  const q = dailyQuota();
  const user = (Store.data && Store.data.user) || {};
  const dt = user.dailyTasks || {};
  const mcDone = Math.min(dt.quiz10?.count || 0, q.mc);
  const esDone = Math.min(dt.write1?.count || 0, q.essay);
  const dueAll = Store.dueAllCount();                    // 全科口径：错题本 + 复习排期合并
  const wrongN = Store.wrongCount(cid);
  const dueWrong = Store.dueWrongCount(cid);
  const dueReview = Store.dueReviewCount(cid);
  const tree = KNOWLEDGE_TREE[cid] || [];
  const openNode = n => isNodeUnlocked(cid, "knowledge", n.id)
    && !Store.getNodeProgress(cid, "knowledge", n.id)?.completed;
  // 新知识下一节：与地图高亮同一判据（已解锁 + 未完成）；**优先挑有客观题的节点**——
  // 只有主观题的节点走 startQuiz 会落到「本模块只有主观题」引导，与「去学这节」的承诺不符。
  const nextNode = tree.find(n => openNode(n) && nodeHasObjectiveQuestions(cid, n.id))
    || tree.find(openNode) || null;
  return {
    cid, q, mcDone, esDone, dueAll, wrongN, dueWrong, dueReview, nextNode,
    examDesc: examPaperDesc(cid),
    fullDesc: fullExamPaperDesc(cid)
  };
}
// 挂载签名：同一批数字 ⇒ 路径块内容不变 ⇒ 重复挂载不重排（避免双次挂载抖动）。
function planPathSig(d) {
  const x = d || planPathData();
  return [
    x.cid,
    x.q.postExam ? "post" : x.q.days + "/" + x.q.mc + "/" + x.q.essay,
    x.mcDone, x.esDone,
    x.dueAll, x.wrongN, x.dueWrong, x.dueReview,
    x.nextNode ? x.nextNode.id : "-"
  ].join("|");
}
// v4.3.0（P1-2）：配额进度行 —— **进度为 0 时不画空进度条**。
// ⚠️ 旧形态：0 进度仍渲染一条近空白灰条 ⇒ 视觉上像「坏掉的加载条」（实测桌面端首屏）。
// ⇒ 改为「数量 + 未开始」文本态；有进度才画条。
function quotaProgressRow(label, done, total, extraClass) {
  const d = done || 0, t = total || 0;
  const pct = t > 0 ? Math.round(d / t * 100) : 0;
  const bar = pct > 0
    ? `<div class="quota-bar"><span class="${extraClass}" style="width:${pct}%"></span></div>`
    : "";
  const state = pct <= 0 ? " · 未开始" : "";
  return `${bar}<div class="quota-sub">${label} ${d}/${t}${state}</div>`;
}

function planPathHtml(d) {
  const x = d || planPathData();
  // ① 每日目标：数字口径与个人页配额卡同源（dailyQuota + dailyTasks）；考后不显示配额数字
  const goal = x.q.postExam
    ? `<div class="quota-line">① ${uiIcon("countdown")} 今日目标 · 考后休整</div>
       <div class="quota-sub">每日配额与 SRS 收口已停用；练习、错题本与背卡照常可用。</div>`
    : `<div class="quota-line">① ${uiIcon("countdown")} 今日目标 · 距考 <b>${x.q.days}</b> 天</div>
       ${quotaProgressRow("单选", x.mcDone, x.q.mc, "")}
       ${quotaProgressRow("主观", x.esDone, x.q.essay, "es")}`;
  // ② 待复习：到期数用全科口径（与今日计划 S1 同一队列），分科明细用既有 SRS 计数
  const reviewLine = x.wrongN
    ? `本科错题本 ${x.wrongN} 题${x.dueWrong ? " · 到期 " + x.dueWrong : ""}`
    : "本科暂无在册错题";
  const review = `
    <div class="quota-line">② ${uiIcon("wrongbook")} 待复习 · 全科到期 <b>${x.dueAll}</b> 道</div>
    <div class="quota-sub">${reviewLine}${x.dueReview ? " · 复习到期 " + x.dueReview : ""}</div>
    ${x.dueAll ? `
    <div class="quota-actions">
      <button class="feature-chip" data-plan-act="due">
        <span class="chip-top">${uiIcon("wrongbook")} 去清到期</span>
        <span class="chip-sub">全科到期一次清偿</span>
      </button>
    </div>` : ""}`;
  // ③ 新知识：下一节 = 已解锁且未完成（与地图高亮同一判据）
  const learn = x.nextNode
    ? `
    <div class="quota-line">③ ${uiIcon("newlearn")} 新知识 · 下一节：${escapeHTML(x.nextNode.name)}</div>
    <div class="quota-sub">按章节推进 · 完成一节自动解锁下一节</div>
    <div class="quota-actions">
      <button class="feature-chip" data-plan-act="learn" data-plan-node="${escapeHTML(x.nextNode.id)}">
        <span class="chip-top">${uiIcon("book")} 去学这节</span>
        <span class="chip-sub">继续推进未完成的章节</span>
      </button>
    </div>`
    : `
    <div class="quota-line">③ ${uiIcon("newlearn")} 新知识</div>
    <div class="quota-sub">${(KNOWLEDGE_TREE[x.cid] || []).length ? "本轮知识点已全部完成" : "暂无知识点章节"}</div>`;
  // ④ 模考入口：卷面说明取既有 examPaperDesc / fullExamPaperDesc（按科目）
  const exam = `
    <div class="quota-line">④ ${uiIcon("exam")} 模考入口</div>
    <div class="quota-sub">冲刺：${escapeHTML(x.examDesc.chip)}</div>
    <div class="quota-actions">
      <button class="feature-chip" data-plan-act="exam">
        <span class="chip-top">${uiIcon("sprint")} 冲刺</span>
        <span class="chip-sub">限时 45 分钟 · 计入成绩单</span>
      </button>
      <button class="feature-chip" data-plan-act="fullexam">
        <span class="chip-top">${uiIcon("exam")} 整卷模考</span>
        <span class="chip-sub">${escapeHTML(x.fullDesc.chip)}</span>
      </button>
    </div>`;
  return `
    <div id="plan-path" data-plan-sig="${escapeHTML(planPathSig(x))}" style="padding:0 16px 12px">
      <div class="quota-card">
        ${goal}
        <div class="quota-actions">
          <button class="feature-chip" data-plan-act="plan">
            <span class="chip-top">${uiIcon("plan")} 今日计划</span>
            <span class="chip-sub">3 步核对清单</span>
          </button>
        </div>
      </div>
      <div class="quota-card">${review}</div>
      <div class="quota-card">${learn}</div>
      <div class="quota-card">${exam}</div>
    </div>`;
}
// 路径区动作绑定：四个动作全部转既有入口（与地图同名芯片同一分支语义）。
function planPathBind(host) {
  $all("[data-plan-act]", host).forEach(btn => {
    btn.onclick = () => {
      const act = btn.dataset.planAct;
      if (act === "plan") {
        renderTodayPlan();          // 既有弹层（3 步核对清单）——路径区不复制其内容
      } else if (act === "due") {
        // 全科清到期：与今日计划 S1 同一队列（错题本 + 到期复习排期，跨科收集）
        App.currentNode = { course: App.currentCourse, type: "wrong", id: "due-all" };
        startQuiz();
      } else if (act === "learn") {
        const nodeId = btn.dataset.planNode;
        if (!nodeId) return;
        App.currentNode = { course: App.currentCourse, type: "knowledge", id: nodeId };
        startQuiz();
      } else if (act === "exam") {
        // 与地图「⏱️ 冲刺」同一确认层（限时 45 分钟 + 计入成绩单 + 答错进错题本）
        if (!confirmStartExam()) return;
        App.currentNode = { course: App.currentCourse, type: "exam", id: "all" };
        startQuiz();
      } else if (act === "fullexam") {
        if (!confirm("开始整卷模考？\n" + fullExamPaperDesc(App.currentCourse).confirm)) return;
        App.currentNode = { course: App.currentCourse, type: "full", id: "all" };
        startQuiz();
      }
    };
  });
}
// 挂载（幂等）：地图视图 .view-header 之后插一个常驻路径块；重复调用只更新内容、不重复插入。
function mountPlanPath(main) {
  if (!main) return;
  const anchor = main.querySelector(".view-header");
  if (!anchor) return;               // 非地图视图（个人页/学情页…）⇒ 不挂
  const d = planPathData();
  const sig = planPathSig(d);
  const old = main.querySelector("#plan-path");
  if (old && old.dataset.planSig === sig) return;   // 同数据 ⇒ 不重排
  if (old) old.remove();
  const tmp = document.createElement("div");
  tmp.innerHTML = planPathHtml(d);
  const node = tmp.firstElementChild;
  if (!node) return;
  anchor.insertAdjacentElement("afterend", node);
  planPathBind(node);
}
// 包装全局 renderMap：地图每次重绘（切知识点/历年真题 tab、放弃续答、整卷模式开关…）后把路径块补回。
// 范式同 installViewMotion（既有先例）：包装一次、幂等、防重复包装。
// ⚠️ 路径块挂载失败**不许**掀翻地图视图：地图本体此时已渲染完成，记录诊断日志即可（不会白屏）。
function installPlanPath() {
  if (installPlanPath._done) return;
  installPlanPath._done = true;
  if (typeof renderMap !== "function") return;
  if (renderMap.__planPathWrapped) return;
  const orig = renderMap;
  const wrapped = function () {
    const ret = orig.apply(this, arguments);
    try {
      mountPlanPath(mainEl());
    } catch (e) {
      ErrLog.push({ t: Date.now(), type: "error", msg: "学习路径挂载失败:" + (e && e.message || e) });
    }
    return ret;
  };
  wrapped.__planPathWrapped = true;
  renderMap = wrapped;
}
installPlanPath();

function renderWrongEmpty(kind) {
  // I3（v3.63.0）三态分流——此前签名是 filtered 布尔，且唯一调用点硬传 true：
  // 无筛选的空态也显示「该筛选下没有到期错题」并让用户「换个筛选试试」——屏上根本没有筛选控件，
  // v3.45 做好的「🎉 错题本清空啦！」庆祝态从未可达。
  //   "filtered" = 用户选了认知筛选，该档位无到期题（标题如实，toast 另行引导）
  //   "clear"    = 无在册错题/复习（庆祝态）
  //   "waitlist" = 有在册错题但都未到期（说明排期，不再误导去换筛选）
  App.currentQuiz = null;
  const main = mainEl();
  const V = {
    filtered: { icon: "filter", title: "该筛选下没有到期错题", desc: `${COURSES[App.currentCourse].name}该认知类型下暂时没有待复习的错题。答错的题会自动收进错题本，并按遗忘曲线自动排期提醒。` },
    clear: { icon: "celebrate", title: "错题本清空啦！", desc: `${COURSES[App.currentCourse].name}暂时没有待复习的错题。答错的题会自动收进错题本，并按遗忘曲线自动排期提醒。` },
    waitlist: (() => {
      const n = Store.activeWrongList(App.currentCourse).length + Store.activeReviewList(App.currentCourse).length;
      return { icon: "moon", title: "错题都在复习间隔里", desc: `在册 ${n} 道错题/复习还没到排期时间——遗忘曲线说现在复习是浪费。想现在练可去「快刷」或「冲刺」，到期的题会出现在错题本里。` };
    })()
  }[kind || "clear"];
  main.innerHTML = `
    <div class="empty-state">
      <!-- v4.4.0：3:2 插画（空白笔记本 + 铅笔）作装饰层。
           ⚠️ 路径是**字面量**：手机单文件版构建脚本在源码文本层内联 assets/materials/light/*。
           ⚠️ 走 <img> 而非 CSS url()：CSS 里的 url() 不在内联正则覆盖范围 ⇒ 手机端会破图。
           ⚠️ 语义图标 .empty-icon **保留**——三种空态（筛选无 / 清空 / 未到期）各有其图标语义，
             插画只是氛围层，不承担状态区分。 -->
      <img class="empty-state__art" src="assets/materials/light/zk-empty-state.jpg" alt="" width="1200" height="800" decoding="async" aria-hidden="true">
      <div class="empty-icon">${uiIcon(V.icon)}</div>
      <h2 class="empty-title">${V.title}</h2>
      <p class="empty-desc">${V.desc}</p>
      <button class="btn-primary" id="empty-go">去刷题</button>
    </div>
  `;
  // v3.45.0：按钮叫「去刷题」就该真的去刷——此前只回首页（文案与行为不符）。
  $("#empty-go").onclick = () => {
    const tree = KNOWLEDGE_TREE[App.currentCourse] || [];
    const first = tree.find(n => isNodeUnlocked(App.currentCourse, "knowledge", n.id));
    if (first) {
      App.currentNode = { course: App.currentCourse, type: "knowledge", id: first.id };
      startQuiz();
    } else {
      goHome();
    }
  };
}

// ============ 断点续答重建（v3.15.0 savedSession v2）============
// 课程级指纹索引：知识树 + 年份树两个题目来源（年份卷真题来自独立的 YEAR_BANK_EXT，不在 BANK 内）。
// 同指纹取先见者，与错题本/SRS 以 _qFp 为身份的既有口径一致。
function buildStemIndex(cid) {
  const idx = new Map();
  const bank = BANK[cid] || {};
  for (const node of Object.values(bank.knowledge || {})) {
    for (const q of node) { const f = Store._qFp(q.stem); if (f && !idx.has(f)) idx.set(f, q); }
  }
  for (const node of Object.values((window.YEAR_BANK_EXT || {})[cid] || {})) {
    for (const q of node) { const f = Store._qFp(q.stem); if (f && !idx.has(f)) idx.set(f, q); }
  }
  return idx;
}

// 从 v2 items 重建会话题目（克隆 + 复现存档时的选项排布）。返回长度与 items 不等 = 有指纹失配，
// 调用方必须整体放弃续答（错位续答比重做更伤）。
function rebuildResumedQuestions(cid, items) {
  const idx = buildStemIndex(cid);
  return items.map(it => {
    const src = idx.get(it.f);
    if (!src) return null;
    // v3.94.0：选项数放宽到 4~8（与 shuffleOptions 同口径）—— 否则 8 选项题恢复时
    //   存档里的选项排布被丢弃 ⇒ 用户看到的位置与存档时不一致。
    const texts = (src.opts || []).map(o => String(o).replace(/^[A-H]\s*[\.、．]\s*/, ""));
    if (!it.p || texts.length < 4 || texts.length > 8) return Object.assign({}, src);
    return shuffleOptionsWithOrder(src, it.p);
  }).filter(Boolean);
}

function startQuiz() {
  let questions;
  let mode = "normal";
  // v3.44.0：记录进入会话前的视图——中途退出回到它（此前一律落回地图首页）
  if (!App.viewBeforeSession) {
    App.viewBeforeSession = App.currentView;
    App.viewBeforeTree = App.currentTree;   // v3.66.0 I13：树上下文一并记
  }
  // SRS 排期统一排序：逾期最久 → 等级最低 → 错得最多
  const srsOrder = arr => {
    const now = Clock.now();
    return arr.slice().sort((a, b) => {
      const oa = (a.due || 0) <= now ? 0 : 1, ob = (b.due || 0) <= now ? 0 : 1;
      if (oa !== ob) return oa - ob;
      if (oa === 0 && (a.due || 0) !== (b.due || 0)) return (a.due || 0) - (b.due || 0);
      if ((a.box || 0) !== (b.box || 0)) return (a.box || 0) - (b.box || 0);
      return (b.wrongTimes || 0) - (a.wrongTimes || 0);
    });
  };
  // 错题重刷模式：SRS 排期优先（考前 14 天毕业题自动回流，毕业满 30 天重入）
  if (App.currentNode.type === "wrong") {
    if (App.currentNode.id === "due-all") {
      // 全科清到期（v3.27.0）：今日计划 S1 专属——全部科目的到期错题一次清偿。
      // v3.35.0：队列与完成条件共用 dueAllQuestions 口径，复习排期到期题一并清偿。
      // 条目克隆挂 _course，答题全程按题记账（SRS/错题本/难度统计/存疑），
      // 口径与计划 S1 的完成条件（全科 dueAll===0）严格一致。
      questions = srsOrder(Store.dueAllQuestions());
      if (!questions.length) { showToast("当前没有到期的错题/复习，去刷别的吧"); return; }
    } else {
      // 在册错题全量（到期优先），追加本科到期复习题（首次答对题的排期，v3.35.0）
      const nowR = Clock.now();
      questions = srsOrder(Store.activeWrongList(App.currentCourse)
        .concat(Store.activeReviewList(App.currentCourse).filter(e => Store.entryDue(e, nowR))));
      // 认知筛选（v3.56.0 工作包 B）：kind 未标注（""）的题任何档位都可见（方案 3.6）；
      // kind 现查 BANK（Store 记录不带 kind，见 kindOfStem）；不触及 SRS/配额（E5 零调度外溢）
      if (App.wrongKind && App.wrongKind !== "all") {
        questions = questions.filter(q => { const k = kindOfStem(q.stem); return !k || k === App.wrongKind; });
      }
      if (!questions.length) {
        // I3（v3.63.0）：筛选空 → 如实标题 + toast 引导；无筛选空 → 分「真清空」与「都在间隔里」，
        // 去掉与页面空态同义的 toast（反馈去重，呼应 V2）
        if (App.wrongKind && App.wrongKind !== "all") {
          showToast("该认知类型下暂无到期错题，换个筛选试试");
          renderWrongEmpty("filtered");
        } else {
          const stocked = Store.activeWrongList(App.currentCourse).length + Store.activeReviewList(App.currentCourse).length;
          renderWrongEmpty(stocked ? "waitlist" : "clear");
        }
        return;
      }
    }
  } else if (App.currentNode.type === "sweep") {
    // 考前总扫荡：在册错题（不限到期）+ 历届毕业题，单轮最多 30 道
    const grads = Store.graduatedWrong(App.currentCourse)
      .slice()
      .sort((a, b) => String(a.graduatedAt || "").localeCompare(String(b.graduatedAt || "")));   // 毕业最久的先复习
    questions = srsOrder(Store.getWrongList(App.currentCourse).filter(e => !e.graduated))
      .concat(grads)
      .slice(0, 30);
    if (!questions.length) { showToast("暂无可扫荡的弱项，先去刷题吧"); return; }
    mode = "sweep";   // 不参与断点续答/节点进度，其余按练习模式走
  } else if (App.currentNode.type === "drill") {
    // 热身快刷（v3.20.0）：随机 10 题单选，即时判分，不挂节点进度/配额/冲刺统计
    const all = Object.values(BANK[App.currentCourse]?.knowledge || {}).flat();
    questions = weightedSample(all, 10, q => qWeight(App.currentCourse, q));   // v3.57.0 频次加权
    if (questions.length < 5) { showToast("题量不足，无法快刷"); return; }
    mode = "drill";
  } else if (App.currentNode.type === "exam") {
    // 考前冲刺：限时 45 分钟的客观题突击（v3.57.0 频次加权）
    // v3.83.0：**按考试体系组卷**——考研政治含多选（真题比例 16 单选 : 17 多选 ⇒ 冲刺取 12 + 13）
    // v3.87.0：201 考研英语（一）口径 = **阅读 20×2 + 新题型 5×2 = 25 题 / 50 分**
    //   （此前 201 走「政治口径」12 单选 + 13 多选，而 **201 的多选池 0 题** ⇒ 实际只抽到
    //    12 道单选（12 分），与确认文案「25 题 50 分」严重不符；
    //    且完形若拆散抽会变成一堆「第 N 空」碎片 ⇒ 完形只在整卷模考里整篇练）
    const all = Object.values(BANK[App.currentCourse]?.knowledge || {}).flat();
    if (App.currentCourse === "201") {
      // ⚠️ 完形与阅读同在单选池 ⇒ 靠 **cloze 标记**排除完形（不靠题号，题号随卷面变化）。
      const reading = all.filter(q => q.cloze !== true);
      const matchAll = (typeof BANK_MATCH !== "undefined" && BANK_MATCH["201"])
        ? Object.values(BANK_MATCH["201"].knowledge).flat() : [];
      const r20 = weightedSample(reading, 20, q => qWeight(App.currentCourse, q));
      const m5 = weightedSample(matchAll, 5, q => qWeight(App.currentCourse, q));
      // 兜底：新题型不足 5 道时用**阅读**补足（两者都是 2 分/题 ⇒ 满分仍是 50 分）
      const need = 25 - r20.length - m5.length;
      const extra = need > 0 ? weightedSample(reading, need, q => qWeight(App.currentCourse, q)) : [];
      questions = r20.concat(m5).concat(extra);
    } else if (App.currentCourse === "808") {
      // v3.96.0：**808 艺术史综合真实卷面** —— 冲刺 = 20 道单选（1 分/题 = 20 分）。
      //   ⚠️ 此前走「自考通用口径 25 道单选」⇒ 与真实卷面（20 道 1 分）不符，且 808 只有 60 道单选，
      //   抽 25 道会把三套模拟卷混成一张（同一考点的重复题），且分值算成 2 分/道 = 50 分。
      const s20 = weightedSample(all, 20, q => qWeight(App.currentCourse, q));
      questions = s20;
    } else if (App.currentCourse === "00504") {
      // v3.97.0：**00504 艺术概论真实卷面客观部分** = 13 单选×2 + 4 多选×3 + 10 填空选词×1 = 27 题 / 48 分
      // ⚠️ 多选是 **3 分/题**（不是通用的 2 分）⇒ 卷面满分 48 分（不是 50）。
      const s13 = weightedSample(all, 13, q => qWeight(App.currentCourse, q));
      const multiPool = (typeof BANK_MULTI !== "undefined" && BANK_MULTI[App.currentCourse]?.knowledge)
        ? Object.values(BANK_MULTI[App.currentCourse].knowledge).flat() : [];
      const m4 = weightedSample(multiPool, 4, q => qWeight(App.currentCourse, q));
      const clozePool = (typeof BANK_CLOZE !== "undefined" && BANK_CLOZE[App.currentCourse]?.knowledge)
        ? Object.values(BANK_CLOZE[App.currentCourse].knowledge).flat() : [];
      const c10 = weightedSample(clozePool, 10, q => qWeight(App.currentCourse, q));
      if (s13.length < 13 || m4.length < 4 || c10.length < 10) { showToast("00504 题量不足，无法组冲刺卷"); return; }
      questions = s13.concat(m4, c10);
    } else if (courseKindOf(App.currentCourse) === "postgrad") {
      const multiAll = (typeof BANK_MULTI !== "undefined" && BANK_MULTI[App.currentCourse]?.knowledge)
        ? Object.values(BANK_MULTI[App.currentCourse].knowledge).flat() : [];
      const s12 = weightedSample(all, 12, q => qWeight(App.currentCourse, q));
      const m13 = weightedSample(multiAll, 13, q => qWeight(App.currentCourse, q));
      questions = s12.concat(m13);
    } else {
      questions = weightedSample(all, 25, q => qWeight(App.currentCourse, q));
    }
    if (questions.length < 5) { showToast("题量不足，无法组卷"); return; }
    mode = "exam";
  } else if (App.currentNode.type === "full") {
    // v3.86.0：真题年份标记（仅 201 整卷模考有）—— 先清残留，
    //   否则换科目/换体系后结算标题会带着上一场卷的年份。
    App.examPaperYear = null;
    // 整卷模考（v3.11.0）：**按考试体系的真卷口径**
    //   自考：25 单选 + 5 简答 + 2 论述，限时 150 分钟（v3.57.0 频次加权）—— 逻辑逐字不变
    //   考研：16 单选 + 17 多选 + 5 分析题，限时 180 分钟（考研政治卷面：客观 50 + 主观 50 = 100 分）
    const all = Object.values(BANK[App.currentCourse]?.knowledge || {}).flat();
    const multiAll = (typeof BANK_MULTI !== "undefined" && BANK_MULTI[App.currentCourse]?.knowledge)
      ? Object.values(BANK_MULTI[App.currentCourse].knowledge).flat() : [];
    if (courseKindOf(App.currentCourse) === "postgrad") {
      if (App.currentCourse === "201") {
        // 考研英语（一）**真实卷面**（100 分制 / 180 分钟）：
        //   客观 60 = 完形 20×0.5 + 阅读 20×2 + 新题型 5×2
        //   主观 40 = 翻译 5×3 + 写作 Part A 10 + Part B 15
        // ⚠️ 整卷 = **同一年的完整真题卷**（v3.86.0 修正）：跨卷拼凑会让完形 20 空来自
        //   不同文章、阅读/新题型跨卷、主观与客观还可能不同年 ⇒ 那不是一张卷，
        //   只是 45 道题的集合（用户看到的「第 N 空」编号会全是重复的 1..20）。
        //   ⇒ 先筛出「可组完整卷」的年份，再随机取一年，客观与主观全部来自该年。
        // ⚠️ 完形与阅读同在单选池 ⇒ 靠 **cloze 标记**区分（不靠题号，题号随卷面变化）。
        const yearPool = (window.YEAR_BANK_EXT && window.YEAR_BANK_EXT["201"]) || {};
        const matchYears = (window.YEAR_BANK_MATCH_EXT && window.YEAR_BANK_MATCH_EXT["201"]) || {};
        const esByYear = {};
        (ESSAY_BANK["201"] || []).forEach(e => {
          const ym = String(e.src || "").match(/^(\d{4})/);
          if (ym) (esByYear[ym[1]] = esByYear[ym[1]] || []).push(e);
        });
        // 可组完整卷的年份：完形≥20 + 阅读≥20 + 新题型≥5 + 翻译≥5 + 写作≥2
        const paperYears = Object.keys(yearPool).filter(yid => {
          const arr = yearPool[yid] || [];
          const es = esByYear[yid.slice(0, 4)] || [];
          return arr.filter(q => q.cloze === true).length >= 20
            && arr.filter(q => q.cloze !== true).length >= 20
            && (matchYears[yid] || []).length >= 5
            && es.filter(e => e.nodeId === "translation").length >= 5
            && es.filter(e => e.nodeId === "writing").length >= 2;
        });
        if (!paperYears.length) { showToast("真题卷数据不足，无法组考研英语整卷"); return; }
        // 年份随机 ⇒ 每次模考都是一张不同的卷（整卷模拟要的是「换卷」体验；
        //   频次加权留给日常刷题，那里才需要避开做过的题）。
        const pickYear = paperYears[Math.floor(Math.random() * paperYears.length)];
        const byIdx = (a, b) => (a.idx || 0) - (b.idx || 0);
        const yObj = yearPool[pickYear] || [];
        const c20 = yObj.filter(q => q.cloze === true).sort(byIdx).slice(0, 20);
        const r20 = yObj.filter(q => q.cloze !== true).sort(byIdx).slice(0, 20);
        const m5 = (matchYears[pickYear] || []).slice().sort(byIdx).slice(0, 5);
        questions = c20.concat(r20).concat(m5);
        // 主观题取**同一年**：翻译 5 小题 + 写作 A/B 两道
        const es = esByYear[pickYear.slice(0, 4)] || [];
        const translations = es.filter(e => e.nodeId === "translation").sort(byIdx).slice(0, 5);
        const writings = es.filter(e => e.nodeId === "writing").sort(byIdx).slice(0, 2);
        // ⚠️ 卷面分值取**真实考研口径**（题库里的源文件把 Part B 作文标成 20 分，真实是 15 分）
        const pack = translations.map(e => ({ essay: Object.assign({}, e, { score: 3 }), revealed: false, selfScore: null }))
          .concat(writings.map((e, i) => ({ essay: Object.assign({}, e, { score: i === 0 ? 10 : 15 }), revealed: false, selfScore: null })));
        App.currentQuiz = null;   // 防串卷：full 的主观题包挂在 quiz 对象上，先清残留
        mode = "full";
        App.fullEssayPack = pack;
        App.examMinutes = 180;        // 考研卷面 180 分钟
        App.examMcFull = 60;          // 客观题满分 60（完形 10 + 阅读 40 + 新题型 10）
        App.examPaperYear = pickYear.slice(0, 4);   // 本次模拟的真题年份（结算页标题用；只留 4 位数字）
      } else {
      const s16 = weightedSample(all, 16, q => qWeight(App.currentCourse, q));
      const m17 = weightedSample(multiAll, 17, q => qWeight(App.currentCourse, q));
      questions = s16.concat(m17);
      if (questions.length < 20) { showToast("题量不足，无法组卷"); return; }
      const es = shuffle((ESSAY_BANK[App.currentCourse] || []).slice());
      const analyses = es.filter(e => e.type === "essay");   // 考研政治的主观题是**分析题**
      const pack = analyses.slice(0, 5);
      if (pack.length < 5) { showToast("分析题不足 5 道，无法组考研整卷"); return; }
      App.currentQuiz = null;   // 防串卷：full 的主观题包挂在 quiz 对象上，先清残留
      mode = "full";
      App.fullEssayPack = pack.map(e => ({ essay: e, revealed: false, selfScore: null }));
      App.examMinutes = 180;          // 考研卷面 180 分钟
      App.examMcFull = 16 + 17 * 2;    // 客观题满分 50（单选 1 分 + 多选 2 分）
      }
    } else if (App.currentCourse === "808") {
      // v3.96.0：**808 艺术史综合真实卷面**（150 分 / 150 分钟）——
      //   客观 20 = 单选 20×1；主观 130 = 名词解释 6×5 + 简答 4×10 + 论述 2×30。
      //   ⚠️ 主观题**按节点抽**（节点即题型：*_terms=名词 / *_essays=简答 / *_discussions=论述）——
      //   不能按 src 抽：模拟卷的主观题已被「主观题答案集」同题覆盖（去重后 src 只剩答案集那份），
      //   按 src 挑不出成套的卷（实测模拟卷一 12/12 题干都在主库）。
      //   ⚠️ 分值取**题目自带 score**（v3.96.0 已落库：5/10/30）⇒ 缺 score 的题回退到类型默认。
      const s20 = weightedSample(all, 20, q => qWeight(App.currentCourse, q));
      const es = ESSAY_BANK["808"] || [];
      const byNode = id => es.filter(e => e.nodeId === id);
      // ⚠️ v3.96.0：**优先挑带 score 的副本**——同一道名词解释在主库可能有两条（模拟卷版带分值 /
      //   答案集版无分值，去重时因题干细微差异未合并）⇒ 不挑就会随机抽到无分值的那条 ⇒
      //   卷面里「名词解释 5 分」变成「按类型默认 6 分」，口径随机漂移。
      //   ⇒ 同类目内先按「有 score」降序排，再随机 ⇒ 保证抽到带真实分值的副本。
      const pickWithScore = arr => {
        const withS = arr.filter(e => typeof e.score === 'number' && e.score > 0);
        const rest = arr.filter(e => !(typeof e.score === 'number' && e.score > 0));
        return shuffle(withS).concat(shuffle(rest));
      };
      const terms = byNode("cn-art-history-terms").concat(byNode("western-art-history-terms"), byNode("cn-western-aesthetics-terms"));
      const shorts = byNode("cn-art-history-essays").concat(byNode("western-art-history-essays"), byNode("cn-western-aesthetics-essays"));
      const longs = byNode("cn-art-history-discussions").concat(byNode("western-art-history-discussions"), byNode("cn-western-aesthetics-discussions"));
      const pack = pickWithScore(terms).slice(0, 6)
        .concat(pickWithScore(shorts).slice(0, 4))
        .concat(pickWithScore(longs).slice(0, 2));
      if (s20.length < 20) { showToast("单选不足 20 道，无法组 808 整卷"); return; }
      if (pack.length < 12) { showToast("主观题不足，无法组 808 整卷"); return; }
      questions = s20;
      App.currentQuiz = null;   // 防串卷：full 的主观题包挂在 quiz 对象上，先清残留
      mode = "full";
      App.fullEssayPack = pack.map(e => ({ essay: e, revealed: false, selfScore: null }));
      App.examMinutes = 150;
      App.examMcFull = 20;          // 客观题满分 20（20 道单选 × 1 分）
    } else if (App.currentCourse === "00504") {
      // v3.97.0：**00504 真实卷面整卷**（100 分 / 150 分钟）——
      //   客观 48 = 13 单选×2 + 4 多选×3 + 10 填空选词×1；主观 52 = 4 简答×7 + 2 论述×12。
      // ⚠️ **取同一年的完整真题卷**（与 201/101 的「同卷」口径一致）：混年份抽会把
      //   「同一考点连续两年考过」的题混进一张卷 ⇒ 与真实考试形态不符。
      //   2025-10 是**考友回忆版**（缺多选 2 道 + 填空 10 道）⇒ 该年不完整 ⇒ 排除。
      const yb = window.YEAR_BANK_EXT?.["00504"] || {};
      const fullYears = Object.keys(yb).filter(y =>
        (yb[y] || []).length >= 13
        && ((window.YEAR_BANK_MULTI_EXT?.["00504"]?.[y] || []).length) >= 4
        && ((window.YEAR_BANK_CLOZE_EXT?.["00504"]?.[y] || []).length) >= 10);
      if (!fullYears.length) { showToast("00504 没有完整真题卷，无法组整卷"); return; }
      const yid = fullYears[Math.floor(Math.random() * fullYears.length)];
      const ySingle = yb[yid] || [];
      const yMulti = window.YEAR_BANK_MULTI_EXT?.["00504"]?.[yid] || [];
      const yCloze = window.YEAR_BANK_CLOZE_EXT?.["00504"]?.[yid] || [];
      const yEssays = window.YEAR_ESSAY_EXT?.["00504"]?.[yid] || [];
      const shorts = yEssays.filter(e => e.type === "short").slice(0, 4);
      const longs = yEssays.filter(e => e.type === "essay").slice(0, 2);
      if (shorts.length < 4 || longs.length < 2) { showToast("该年主观题不全，无法组整卷"); return; }
      App.currentQuiz = null;   // 防串卷
      mode = "full";
      App.fullEssayPack = shorts.concat(longs).map(e => ({ essay: e, revealed: false, selfScore: null }));
      App.examMinutes = 150;
      App.examMcFull = 48;         // 客观题满分 48（13×2 + 4×3 + 10×1）
      App.examPaperYear = yid;     // 结算标题显示「2026年4月 真题卷」
      questions = ySingle.concat(yMulti, yCloze).sort((a, b) => (a.idx || 0) - (b.idx || 0));
    } else {
      questions = weightedSample(all, 25, q => qWeight(App.currentCourse, q));
      if (questions.length < 5) { showToast("题量不足，无法组卷"); return; }
      const es = shuffle((ESSAY_BANK[App.currentCourse] || []).slice());
      const shorts = es.filter(e => e.type !== "essay");
      const longs = es.filter(e => e.type === "essay");
      const pack = shorts.slice(0, 5).concat(longs.slice(0, 2));
      if (longs.length < 2 && shorts.length > 5) pack.push(...shorts.slice(5, 5 + (2 - Math.min(longs.length, 2))));
      if (!pack.length) { showToast("主观题库为空，无法组整卷"); return; }
      App.currentQuiz = null;   // 防串卷：full 的主观题包挂在 quiz 对象上，先清残留
      mode = "full";
      App.fullEssayPack = pack.map(e => ({ essay: e, revealed: false, selfScore: null }));
      App.examMinutes = 150;
      App.examMcFull = 50;
    }
  } else {
    questions = getNodeQuestions(App.currentCourse, App.currentNode.type, App.currentNode.id);
    // 年份树 + 整卷模式：该年份真题原卷，限时判分
    if (App.currentNode.type === "year" && App.yearExamMode) mode = "exam";
  }
  // 防御（v3.41.0）：剔除缺题干的畸形条目（畸形导入数据）——它们在渲染期会抛错，
  // 并被会话守卫放大成全局砖化。正常题库题干恒非空，此过滤不影响常规路径。
  questions = (questions || []).filter(q => q && typeof q.stem === "string" && q.stem.trim());
  if (!questions.length) {
    // v3.120.0：**只有主观题的节点**（00504 简答/论述、808 名词解释、201 翻译/写作…）
    //   客观题池为空、主观题池有题 ⇒ 此前一律弹「该节点暂无题目」，与事实不符
    //   （节点上有 ✍️ 主观题入口、题是有的）⇒ 改为准确引导。
    //   ⚠️ 此处是**兜底**（今日计划/统计页等入口直接走 startQuiz）；
    //     地图点击路径在 12-view-map.js 更早拦截，并把 ✍️ 按钮滚进视野。
    const essayOnly = App.currentNode.type === "knowledge"
      && (ESSAY_BANK[App.currentCourse] || []).some(e => e && e.nodeId === App.currentNode.id);
    // ⚠️ 与地图引导**同一个 key** ⇒ 同一时刻只存在一条引导，不会两条并存
    showToast(essayOnly ? "本模块只有主观题，请点「主观题」进入" : "该节点暂无题目", 1500, essayOnly ? "essay-only-guide" : null);
    return;
  }

  // 断点续答：同节点存在存档则从上次位置继续（含当时的题目顺序与选项排布，v2 指纹+排列重建）
  let resumed = null;
  if (mode === "normal") {
    const key = App.currentCourse + "|" + App.currentNode.type + "|" + App.currentNode.id;
    const saved = Store.getResumeSession(key);
    if (saved && saved.v === 2 && saved.key === key && Array.isArray(saved.items) && saved.items.length
        && saved.index > 0 && saved.index < saved.items.length) {
      const rebuilt = rebuildResumedQuestions(App.currentCourse, saved.items);
      if (rebuilt.length !== saved.items.length) {   // 指纹失配（题库更新等）：清档重做
        // I5（v3.64.0）：必须按 key 清——无参全清曾把其他节点的完好存档连坐删光
        //（v3.43「按 key 精确清」改造的漏网点，全文件唯此一处没传 key）
        Store.clearResumeSession(key);
        // v3.43.0：失配必须明示——此前静默清档，地图上「⏯️ 上次练到…第 N/M 题」的承诺
        // 无声退化为"从头再来"，用户只会以为 App 吃了他的进度（还会反复重刷同一批题）。
        showToast("上次进度与当前题库不匹配，已从第 1 题重新开始", 3000);
      } else {
        resumed = saved;
        questions = rebuilt;
      }
    }
  }

  if (mode === "normal" && !resumed && App.currentNode.type === "knowledge") {
    // v3.57.0 频次加权：知识节点练习乱序改为频次加权排列（接线契约：normal/drill/exam/full 加权）。
    // v3.58.0 修正：条件从 !== "wrong" 收窄为 === "knowledge"——qWeight 按题干指纹查 FREQ_INDEX、
    // 与节点无关，年份卷题干与主库 100% 重叠 ⇒ 权重非恒 1，原卷顺序被非均匀重排，
    // 违反「wrong/sweep/year 原卷不加权」契约（导入真题节点 data-type 同为 year）。
    questions = weightedOrder(questions, q => qWeight(App.currentCourse, q));
  }
  if (!resumed) questions = questions.map(shuffleOptions);

  // v3.120.0：清掉上一条「只有主观题」的引导提示 —— 用户已点到别的入口，
  //   让旧引导与新视图并存会误导（实测：答题视图上仍挂着「本模块只有主观题」）。
  const essayGuideToast = document.querySelector('.toast[data-toast-key="essay-only-guide"]');
  if (essayGuideToast) essayGuideToast.remove();

  App.currentQuiz = {
    questions,
    index: resumed ? resumed.index : 0,
    correct: resumed ? (resumed.correct || 0) : 0,
    unscored: resumed ? (resumed.unscored || 0) : 0,
    combo: resumed ? (resumed.combo || 0) : 0,
    answered: false,
    selected: null,
    answers: [],      // 冲刺模式记录每题选择
    mode,
    phase: mode === "full" ? "mc" : null,           // 整卷模考：mc 单选阶段 / essay 主观自评阶段
    // v3.83.0：客观题满分（按体系权重求和）——结算百分制与"未作答按错计"共用同一分母
    scoreFull: (questions || []).reduce((s, qq) => s + questionScore(qq, qq._course || App.currentCourse), 0),
    essayPack: mode === "full" ? App.fullEssayPack : null,
    startedAt: mode === "exam" || mode === "full" ? Clock.now() : 0,
    deadline: mode === "exam" ? Clock.now() + 45 * 60 * 1000
            : mode === "full" ? Clock.now() + (App.examMinutes || 150) * 60 * 1000 : 0
  };
  // v4.0（T-19）：**续答局还原「逐题答案 + 累计得分」**——续答局看不到跨题型分项汇总的根因修复。
  //   结算层的分项汇总（15-view-settle.js 的 buildSettleTypeSummary）靠 q.answers 重建错题集合，
  //   并与 q.correct / q.scoreGain 做**三重对账**；而 v3.15.0 起的瘦存档只存「指纹 + 排列 + correct」
  //   ⇒ 续答局恢复出来的 q.answers 是空的 ⇒ 对账必然不一致 ⇒ **整个汇总区被守卫隐藏**
  //   （守卫本身是对的：宁缺勿错；但续答局就永远看不到汇总）。
  //   ⇒ 存档侧（03-store.js 的 saveResumeSession）已增存 answers / scoreGain ⇒ 此处还原 ⇒ 守卫对得上 ⇒ 汇总出现。
  //   ⚠️ **只在 resumed 时写**：非续答局保持 q.scoreGain 为 undefined（既有语义不许动——模考/整卷的
  //     结算分走 `q.scoreGain != null ? q.scoreGain : q.correct * 2`，非续答局若被写成 0 会把卷面分算成 0）。
  //   ⚠️ 旧档兼容：旧存档没有 answers / scoreGain ⇒ 降级为空数组 + 0 得分
  //     （**不抛异常、不丢用户数据**）⇒ 守卫照旧隐藏汇总（宁缺勿错，这是正确表现，不是回归）。
  if (resumed) {
    App.currentQuiz.answers = Array.isArray(resumed.answers) ? resumed.answers.slice() : [];
    App.currentQuiz.scoreGain = (typeof resumed.scoreGain === "number" && isFinite(resumed.scoreGain))
      ? resumed.scoreGain : 0;
  }
  if (mode === "full") delete App.fullEssayPack;    // 已移交 quiz 对象，清掉挂载点防残留
  if (mode === "exam" || mode === "full") startExamTimer();   // v3.20.1 修复：full 此前漏启定时器，150 分钟限时从不生效
  if (resumed) showToast(`已续答：从第 ${resumed.index + 1} 题继续`);

  renderQuiz();
}
