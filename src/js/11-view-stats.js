// ============ 学情面板模板片段（阶段 1-B6 · 从 renderStats 提取）============
// 拆的理由：renderStats 143 代码行里，约 70 行是 5 个内联 IIFE 区块
// （预测分 / 模考成绩单 / 到期提示 / 总扫荡 / 顽固错题），每个都是独立关注点。
// 提取为具名函数后：学情面板的「五块内容」结构一眼可见，且每块可单独读。
// ⚠️ 纪律：模板内容**逐字不动**（A/B 装置 stats 视图逐字比对为准入判据）。

// 预计卷面分卡片（数据不足时给引导文案）
// v3.111.0（D2）：预测卡属**当前科目** ⇒ 挂 data-theme ⇒ 左缘色条用科目色。
function statsPredictHtml(pred, cid) {
  if (!pred.total && pred.total !== 0) {
    return `<div class="predict-card" data-theme="${COURSES[cid].theme}"><div class="quota-line">${uiIcon("countdown")} 预计卷面分：<b>数据不足</b></div><div class="quota-sub">刷几组单选 + 背几张主观骨架卡后，按「单选正确率×50 + 骨架掌握×50」自动生成预测</div></div>`;
  }
  const gap = 60 - pred.total;
  const gapText = pred.total < 15 ? "刚起步——把每日配额和骨架卡刷起来，预测会快速成型"
    : gap > 0 ? `距及格线 60 还差 <b>${gap}</b> 分` : gap === 0 ? `刚好压及格线，求稳再往上垫` : `超及格线 <b>${-gap}</b> 分，保持手感`;
  return `<div class="predict-card" data-theme="${COURSES[cid].theme}"><div class="quota-line">${uiIcon("countdown")} 预计卷面分 <b>${pred.total}</b>/100（单选 ${pred.mc == null ? "—" : pred.mc} + 主观 ${pred.essay == null ? "—" : pred.essay}）</div><div class="quota-sub">${gapText}</div><div class="quota-sub">口径：卷面 100 = 单选 50 + 简答 30 + 论述 20；单选按 ${pred.mcAcc == null ? "—" : pred.mcAcc + "%"} 正确率、主观按骨架卡掌握 ${pred.essayPct == null ? "—" : pred.essayPct + "%"} 估算（单选已答 ${pred.mcAsked} 题 / 骨架共 ${pred.essayTotal} 道）</div></div>`;
}

// 模考成绩单（最近 5 次 + 较上次升降）
function statsExamLogHtml(examAll, examLatest, examDelta) {
  if (!examAll.length) return "";
  const examList = examAll.slice(-5).reverse();
  return `
      <div class="exam-log">
        <div class="exam-log-head">${uiIcon("pencil")} 模考成绩单 · ${examAll.length} 次 · 最新 ${examLatest.score}/${examLatest.scored}${examDelta != null ? `（较上次 ${examDelta >= 0 ? "+" : ""}${examDelta}）` : ""}</div>
        ${examList.map((e, i) => {
          const prev = examAll[examAll.length - 1 - i - 1];
          const d = prev ? e.score - prev.score : null;
          const pct = e.scored ? Math.round(e.score / e.scored * 100) : 0;
          return `<div class="exam-log-row"><span class="exam-log-stem">${e.date} · ${e.type === "整卷" ? uiIcon("exam") + " 整卷" : e.type === "全真" ? uiIcon("countdown") + " 全真" : uiIcon("sprint") + " 冲刺"} · 正确率 ${e.accuracy}%</span><span class="exam-log-times" style="${pct >= 70 ? "color:var(--theme-success)" : "color:var(--theme-text-secondary)"}">${e.score}/${e.scored}${d != null ? ` ${d >= 0 ? "↑" : "↓"}${Math.abs(d)}` : ""}</span></div>`;
        }).join("")}
        <div class="stubborn-tip">每周每科一次整卷模考：分数趋势比正确率更接近考场结果</div>
      </div>`;
}
// 到期提示条（错题本到期 + 复习到期）
function statsDueHtml(cid, dueCount) {
  const dueReview = Store.dueReviewCount(cid);
  if (!dueCount && !dueReview) return "";
  const parts = [];
  if (dueCount) parts.push(`错题本到期 ${dueCount} 道`);
  if (dueReview) parts.push(`复习到期 ${dueReview} 道`);
  return `<div class="stats-due">${uiIcon("wrongbook")} ${parts.join(" + ")}（含曾做对的题），建议先去 <b>错题重刷</b></div>`;
}

// 考前总扫荡入口（历史弱项：in册 + 已毕业）
function statsSweepHtml(cid) {
  const g = Store.graduatedWrong(cid).length, a = Store.getWrongList(cid).filter(e => !e.graduated).length;
  if (!(g + a)) return "";
  return `<div class="stats-due sweep-due" id="sweep-entry">${uiIcon("countdown")} 考前总扫荡：历史弱项 <b>${g + a}</b> 道（在册 ${a} + 已毕业 ${g}）${examNear() ? " · 毕业题已自动回流" : ""}<br><button class="btn-primary" id="sweep-start" style="margin-top:8px;padding:10px">开始总扫荡</button></div>`;
}

// 顽固错题 TOP5（做错 ≥2 次，按错次降序）
function statsStubbornHtml(cid) {
  const all = Store.getWrongList(cid);
  const stubborn = all.filter(e => (e.wrongTimes || 0) >= 2)
    .sort((a, b) => (b.wrongTimes || 0) - (a.wrongTimes || 0)).slice(0, 5);
  if (!stubborn.length) return "";
  const totalW = all.reduce((s, e) => s + (e.wrongTimes || 0), 0);
  return `
          <div class="stubborn">
            <div class="stubborn-head">${uiIcon("crossmark")} 顽固错题 TOP${stubborn.length} · 全册累计做错 ${totalW} 次</div>
            ${stubborn.map(e => {
              // v3.41.0：stem 兜底——畸形导入条目（缺 stem）曾在此处 e.stem.length 抛错，
              // 与「学情面板」构成第二个砖化入口（错题本是第一个）。
              const s = String(e.stem || "");
              return `
              <div class="stubborn-row">
                <span class="stubborn-stem">${escapeHTML(s.length > 24 ? s.slice(0, 24) + "…" : s)}</span>
                <span class="stubborn-times">错 ${e.wrongTimes || 0} 次</span>
              </div>`;
            }).join("")}
            <div class="stubborn-tip">点击任意一行 → 进入错题重刷（按遗忘曲线排期）</div>
          </div>`;
}
// ============ v4.0（B4-2 批 · D3）：学习分析三块（薄弱节点 / 题型维度 / 作答趋势）============
// 聚合逻辑在 src/js/31-learning-analytics.js（纯函数层）⇒ 本文件只负责渲染。
// ⚠️ 纪律：
//   ① **只加不改**——既有五块内容与既有断言（.stats-row / .stubborn-head / .exam-log 等选择器）逐字不动；
//      新块一律用**独立的选择器契约**（.rep-card + .quota-line + .exam-log-row），
//      且**不复用 .stubborn-head / .exam-log / .stats-row**（这三类被既有测试按 class 查询，复用会串）。
//   ② **不新造色板**：只用既有 CSS 变量（var(--theme-*)）与既有类；新块不引入新色值。
//   ③ **不白屏**：每块独立 try/catch + typeof 守卫 ⇒ 聚合层缺失/抛错只少一块，不拖垮整个学情面板。
// ④ **窄屏零横向溢出**：全部用 flex + 既有类；长文本靠 CJK 换行；不写固定宽度、不写 nowrap。

// v4.0（T-15）：**空态卡** —— 零作答记录时也要把这一块渲染出来。
//   ⚠️ 起因：此前「薄弱节点」「题型维度」在无数据时**整块不渲染**（返回 ""），
//     而旁边的「作答趋势」仍渲染一张「数据积累中」卡 ⇒ 新用户打开只看到趋势卡，
//     以为另外两块功能不存在。
//   ⚠️ 口径**一律不动**（样本量阈值 / 题型歧义与未映射的排除口径原样保留），
//     这里只补「没有数据时的呈现」。
//   ⚠️ 只在**拿到聚合结果但没有可展示条目**时渲染；聚合层缺失/抛错仍返回 ""
//     （拿不到事实就不谎报「没有作答记录」）。
//   ⚠️ 样式**复用既有类**（.rep-card / .quota-line / .quota-sub）+ 既有色值
//     ⇒ 零新增色值、零新 CSS 类；文案按 CJK 换行 ⇒ 窄屏零横向溢出。
function statsWeakNodesEmptyHtml(w) {
  // 诚实口径：total>0 说明**有**作答记录、只是每个节点的样本不够（excluded>0）
  //   ⇒ 此时不能说「还没有作答记录」（那是撒谎），改说「样本不足」。
  const body = w.total > 0
    ? `已作答但样本还不足 —— ${w.excluded} 个节点作答不足 ${w.minSamples} 次（样本 ≥${w.minSamples} 次才算）`
    : `还没有作答记录 —— 答几题后这里会显示你最弱的节点（样本 ≥${w.minSamples} 题才算）`;
  return `
          <div class="rep-card" style="margin:0 16px 10px">
            <div class="quota-line">${uiIcon("diag")} 薄弱节点</div>
            <div class="quota-sub">${body}</div>
            <div class="quota-sub" style="margin-top:4px">口径：按节点本期正确率升序（正确率低的排最前），只统计作答 ≥${w.minSamples} 次的节点</div>
          </div>`;
}

// 薄弱节点 TOP N（数据源：Store.data.nodeStats[cid][knowledge|nodeId].t/.c）
function statsWeakNodesHtml(cid) {
  let w = null;
  try {
    if (typeof LearningAnalytics === "undefined") return "";
    w = LearningAnalytics.weakestNodes(Store, cid, { limit: 5 });
  } catch (e) { return ""; }
  if (!w) return "";
  if (!w.items.length) return statsWeakNodesEmptyHtml(w);
  const rows = w.items.map(it => {
    const color = it.level === "bad" ? "var(--theme-error)"
      : it.level === "weak" ? "var(--theme-warning)"
      : it.level === "mid" ? "var(--theme-star-gold)" : "var(--theme-success)";
    return `
            <div class="exam-log-row" data-weak-node="${escapeHTML(it.id)}" data-weak-type="${escapeHTML(it.nodeType || "knowledge")}" style="cursor:pointer">
              <span class="exam-log-stem">${nodeIcon(it.id, 0)} ${escapeHTML(it.name)}</span>
              <span class="exam-log-times" style="color:${color}">正确率 ${it.acc}%</span>
            </div>`;
  }).join("");
  const excludedTip = w.excluded
    ? `（另有 ${w.excluded} 个节点作答不足 ${w.minSamples} 次，样本太小未计入）`
    : "";
  return `
          <div class="rep-card" style="margin:0 16px 10px">
            <div class="quota-line">${uiIcon("diag")} 薄弱节点 TOP${w.items.length}</div>
            ${rows}
            <div class="quota-sub" style="margin-top:6px">口径：按节点本期正确率升序（正确率低的排最前），只统计作答 ≥${w.minSamples} 次的节点${excludedTip}；点击任意一行直接重练该节点</div>
          </div>`;
}

// v4.0（T-15）：**空态卡** —— 零作答记录时也要把这一块渲染出来（与薄弱节点同口径）。
//   ⚠️ 口径**一律不动**：「题型歧义/未映射排除」等既有口径原样保留，这里只补呈现。
//   ⚠️ 诚实口径：d.unmapped / d.ambiguous > 0 说明**有**作答记录、只是归不进题型
//     ⇒ 此时不说「还没有作答记录」（那是撒谎），改说「暂无法归类」。
function statsQuestionTypeEmptyHtml(d) {
  const hasRecord = (d.unmapped || 0) + (d.ambiguous || 0) > 0;
  const body = hasRecord
    ? `已作答但暂无法归类 —— 未映射 ${d.unmapped} 题次、题型歧义 ${d.ambiguous} 题次已排除，不摊到任何题型上`
    : `还没有作答记录 —— 答几题后这里会显示各题型的作答量与正确率`;
  return `
          <div class="rep-card" style="margin:0 16px 10px">
            <div class="quota-line">${uiIcon("puzzle")} 题型维度</div>
            <div class="quota-sub">${body}</div>
            <div class="quota-sub" style="margin-top:4px">口径：按题目所属题池标记题型（单选 / 多选 / 匹配 / 填空 / 主观）归类正确率，作答少于 ${d.minSamples} 次的类型显示「样本不足」</div>
          </div>`;
}

// 题型维度（数据源：Store.data.qStats[cid][fp].t/.c，按题目标记 qt 反查归类）
function statsQuestionTypeHtml(cid) {
  let d = null;
  try {
    if (typeof LearningAnalytics === "undefined") return "";
    d = LearningAnalytics.byQuestionType(Store, cid);
  } catch (e) { return ""; }
  if (!d) return "";
  if (!d.items.length) return statsQuestionTypeEmptyHtml(d);
  const rows = d.items.map(it => {
    const lv = it.acc >= 85 ? "good" : it.acc >= 70 ? "mid" : it.acc >= 50 ? "weak" : "bad";
    const txt = it.enough ? (`${it.acc}%`) : "样本不足";
    const color = it.enough
      ? (lv === "good" ? "var(--theme-success)" : lv === "mid" ? "var(--theme-star-gold)" : lv === "weak" ? "var(--theme-warning)" : "var(--theme-error)")
      : "var(--theme-text-secondary)";
    return `
            <div class="exam-log-row" style="flex-direction:column;align-items:stretch;gap:6px">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                <span class="exam-log-stem">${escapeHTML(it.label)}</span>
                <span class="exam-log-times" style="color:${color}">${txt} · ${it.t} 题次</span>
              </div>
              <div class="lv-bar" style="margin-top:0"><div class="lv-fill lv-${it.enough ? lv : "none"}" style="width:${it.enough ? it.acc : 0}%"></div></div>
            </div>`;
  }).join("");
  const dropTip = (d.unmapped || d.ambiguous)
    ? `（未映射 ${d.unmapped} 题次、题型歧义 ${d.ambiguous} 题次已排除，不摊到任何题型上）`
    : "";
  return `
          <div class="rep-card" style="margin:0 16px 10px">
            <div class="quota-line">${uiIcon("puzzle")} 题型维度</div>
            ${rows}
            <div class="quota-sub" style="margin-top:6px">口径：按题目所属题池标记题型（单选 / 多选 / 匹配 / 填空 / 主观）归类正确率，作答少于 ${d.minSamples} 次的类型显示「样本不足」${dropTip}</div>
          </div>`;
}

// 作答趋势（数据源：Store.data.events 里的 question.answered 事件，按日聚合）
// ⚠️ 事件日志是 v4.0 · B2 批才开始记录的 ⇒ 历史天然很短 ⇒ 不足时**如实说明**，不画线、不插值。
function statsAnswerTrendHtml(cid) {
  let t = null;
  try {
    if (typeof LearningAnalytics === "undefined") return "";
    t = LearningAnalytics.answerTrend(Store, cid);
  } catch (e) { return ""; }
  if (!t) return "";
  if (!t.enough) {
    return `
          <div class="rep-card" style="margin:0 16px 10px">
            <div class="quota-line">${uiIcon("stats")} 作答趋势</div>
            <div class="quota-sub">数据积累中（已记录 ${t.recorded} 次作答）</div>
            <div class="quota-sub" style="margin-top:4px">口径：按事件日志（question.answered）按日统计；需累计 ≥${t.minDays} 天且 ≥${t.minAnswers} 次作答才显示趋势——数据不足时只报已有次数，不画趋势线、不插值</div>
          </div>`;
  }
  const days = t.days.slice(-14).reverse();
  const rows = days.map(d => `
            <div class="exam-log-row">
              <span class="exam-log-stem">${escapeHTML(d.date)}</span>
              <span class="exam-log-times" style="color:var(--theme-text-secondary)">${d.n} 题次 · 正确率 ${d.acc}%</span>
            </div>`).join("");
  return `
          <div class="rep-card" style="margin:0 16px 10px">
            <div class="quota-line">${uiIcon("stats")} 作答趋势 · 近 ${days.length} 天</div>
            ${rows}
            <div class="quota-sub" style="margin-top:6px">口径：按事件日志（question.answered）按日统计，累计已记录 ${t.recorded} 次作答（其中 ${t.answered} 次可按日归属）</div>
          </div>`;
}

function renderStats() {
  const main = mainEl();
  const cid = App.currentCourse;
  try {
  const tree = KNOWLEDGE_TREE[cid] || [];
  const now = Clock.now();

  // ⚠️ 序号在**排序前**按树内位置取（v4.2.0：节点徽标改「科目色圆底 + 章节序号」）
  //   ⇒ 排序（弱项优先）打乱了顺序 ⇒ 序号必须在 map 阶段就固定下来。
  const rows = tree.map((n, nIdx) => {
    const st = Store.getNodeStat(cid, "knowledge", n.id);
    const prog = Store.getNodeProgress(cid, "knowledge", n.id);
    let acc = null, answered = 0, src = "";
    if (st && st.t > 0) {
      acc = Math.round((st.c / st.t) * 100); answered = st.t; src = "本期";
    } else if (prog && typeof prog.bestAccuracy === "number") {
      acc = prog.bestAccuracy; src = "历史";
    }
    const level = acc == null ? "none" : acc >= 85 ? "good" : acc >= 70 ? "mid" : acc >= 50 ? "weak" : "bad";
    return { id: n.id, name: n.name, iconKey: n.iconKey || "book", seq: nIdx + 1, acc, answered, src, level, completed: !!prog?.completed };
  }).sort((a, b) => {
    if (a.level === "none" && b.level !== "none") return 1;
    if (b.level === "none" && a.level !== "none") return -1;
    if (a.acc != null && b.acc != null && a.acc !== b.acc) return a.acc - b.acc;   // 弱项优先
    return 0;
  });

  const levelText = { bad: "危险", weak: "薄弱", mid: "一般", good: "扎实", none: "未作答" };
  const dueCount = Store.dueWrongCount(cid);
  const pred = predictScore(cid);
  const examAll = (Store.data.examLog || []).filter(e => e.course === cid);
  const examList = examAll.slice(-5).reverse();
  const examLatest = examAll[examAll.length - 1];
  const examDelta = examAll.length >= 2 ? examLatest.score - examAll[examAll.length - 2].score : null;

  main.innerHTML = `
    <div class="keypoints-view">
      <div class="view-header">
        <h1 class="view-title zk-display">${uiIcon("stats")} 学情面板</h1>
        <p class="view-subtitle">按知识点正确率 · 弱项排最前 · 点击直接重练</p>
      </div>
      <p class="diff-legend">题面星级 = 你的实测错误率：${starBadges(1,3)} &lt;20% 已掌握 · ${starBadges(2,3)} 20–50% 易错 · ${starBadges(3,3)} &gt;50% 优先刷（答满 2 次起算；不足显示"预估"= 出题人标注；模考中不显示）</p>
      ${statsPredictHtml(pred, cid)}
      ${statsExamLogHtml(examAll, examLatest, examDelta)}
      <div class="stats-legend">
        <span class="stats-dot lv-bad"></span>危险 &lt;50
        <span class="stats-dot lv-weak"></span>薄弱 50-69
        <span class="stats-dot lv-mid"></span>一般 70-84
        <span class="stats-dot lv-good"></span>扎实 ≥85
        <span class="stats-dot lv-none"></span>未作答
      </div>
      ${statsDueHtml(cid, dueCount)}
      ${statsSweepHtml(cid)}
      ${statsStubbornHtml(cid)}
      ${rows.map(r => `
        <div class="stats-row lv-${r.level}" data-node="${r.id}">
          <div class="stats-row-head">
            <span class="stats-row-emoji">${r.completed ? uiIcon("checkmark") : nodeSeqBadge(r.seq)}</span>
            <span class="stats-row-name">${escapeHTML(r.name)}</span>
            <span class="stats-tag lv-${r.level}">${levelText[r.level]}</span>
          </div>
          <div class="lv-bar">
            <div class="lv-fill lv-${r.level}" style="width:${r.acc == null ? 0 : r.acc}%"></div>
          </div>
          <div class="stats-row-meta">
            ${r.acc == null ? "还没有答题记录" : `正确率 ${r.acc}% · ${r.src}记录`}
            ${r.answered ? ` · 已练 ${r.answered} 题` : ""}
          </div>
        </div>
      `).join("")}
      ${statsWeakNodesHtml(cid)}
      ${statsQuestionTypeHtml(cid)}
      ${statsAnswerTrendHtml(cid)}
      <div style="height:16px"></div>
    </div>
  `;

  $all(".stats-row", main).forEach(row => {
    const go = () => {
      App.currentNode = { course: cid, type: "knowledge", id: row.dataset.node };
      startQuiz();   // 学情重练：跳过解锁顺序，直达弱项
    };
    row.onclick = go;
    rowFocusable(row, go);
  });
  // v4.0（B4-2 · D3）：薄弱节点行点击 ⇒ 直接重练该节点（与既有学情行同一入口）
  $all("[data-weak-node]", main).forEach(row => {
    const go = () => {
      App.currentNode = { course: cid, type: row.dataset.weakType || "knowledge", id: row.dataset.weakNode };
      startQuiz();
    };
    row.onclick = go;
    rowFocusable(row, go);
  });
  const sweepBtn = $("#sweep-start");
  if (sweepBtn) sweepBtn.onclick = () => {
    App.currentNode = { course: cid, type: "sweep", id: "all" };
    startQuiz();
  };
  $all(".stubborn-row", main).forEach(row => {
    const go = () => {
      App.currentNode = { course: cid, type: "wrong", id: "all" };
      startQuiz();
    };
    row.onclick = go;
    rowFocusable(row, go);
  });
  } catch (e) {
    // 渲染点自愈（v3.59.0）：学情面板无会话态，渲染抛错同样会卡死走 renderMain 的所有入口
    // （含「我的」⇒ 导不出备份）。回首页重渲染；错误原样抛出。
    ErrLog.push({ t: Date.now(), type: "error", msg: "renderStats失败:" + (e && e.message || e) });
    goHome();
    throw e;
  }
}
