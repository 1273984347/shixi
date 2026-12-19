// ============ 结果弹层 ============
function showResult() {
  const q = App.currentQuiz;
  if (!q) return;   // 陈旧结算定时器守卫：末题 350ms 延时结算期间会话已被清理（退出/续答覆盖）时静默作废
  // v3.44.0：结算层与挽留层不得同时在场（两层叠加时新会话会被旧弹层盖住）
  const qg3 = document.getElementById("quit-guard");   // 阶段 2：走 closeModal 以解绑 document 监听
  if (qg3) closeModal(qg3);
  const total = q.questions.length;
  const unscored = q.unscored || 0;
  // 正确率只统计有标准答案的题，避免"待补答案"题被算成答错而拉低成绩
  const scored = Math.max(1, total - unscored);
  const accuracy = Math.round((q.correct / scored) * 100);
  // I8（v3.66.0）：全卷缺答案（导入卷答案全没认出）——原 Math.max(1,·) 兜底把 0/1 算成 0%、
  //「💪 再来一次！」+ 1 星"通关"，与题面「参考答案待录入」承诺打架；走「已记录作答 · 不判分」变体
  const allUnscored = total > 0 && unscored >= total;
  const stars = accuracy >= 90 ? 3 : accuracy >= 70 ? 2 : 1;
  const isWrongMode = App.currentNode.type === "wrong" || App.currentNode.type === "sweep";

  // 保存进度（错题重刷/冲刺模式不挂节点进度；I8（v3.66.0）：全卷无答案不写星标——__import__ 卷曾 1 星"通关"）
  if ((App.currentNode.type === "knowledge" || App.currentNode.type === "year") && !allUnscored) {
    Store.setNodeProgress(App.currentCourse, App.currentNode.type, App.currentNode.id, {
      completed: true,
      stars: Math.max(stars, 0),
      bestAccuracy: accuracy
    });
  }
  Store.recordQuizDone();
  // 今日计划 S2 计数（v3.13.0）：知识树练习命中今日目标节点时累计答对数
  const tp = Store.data.planLog[Store._today()];
  if (tp && App.currentNode.type === "knowledge" && App.currentCourse === tp.cid && App.currentNode.id === tp.nodeId) {
    tp.weakRight = (tp.weakRight || 0) + q.correct;
    Store.save();
  }
  if (App.currentNode.type !== "wrong") Store.incrementDailyTask("complete1");   // 错题重刷不计组，总扫荡计
  if (isWrongMode) Store.incrementDailyTask("due0");   // 错题重刷/总扫荡完成 → 到期复习任务达成
  // v3.43.0：只清"当前节点"的存档——此前无条件清全局单条，
  // 导致在别的节点做完一局就把这里的半程进度一起清掉（静默丢失，用户毫无察觉）。
  // 错题本/扫荡等模式本来就不产生存档，rkey 为 null ⇒ 不清任何节点。
  const rkey = (App.currentNode.type === "knowledge" || App.currentNode.type === "year")
    ? App.currentCourse + "|" + App.currentNode.type + "|" + App.currentNode.id
    : null;
  if (rkey) Store.clearResumeSession(rkey);

  // 完美通关成就
  if (accuracy === 100 && !Store.hasAchievement("perfect")) {
    Store.unlockAchievement("perfect");
  }
  // 累计答对
  if (Store.data.stats.correct >= 100 && !Store.hasAchievement("quiz-100")) {
    Store.unlockAchievement("quiz-100");
  }
  if (Store.data.stats.correct >= 500 && !Store.hasAchievement("quiz-500")) {
    Store.unlockAchievement("quiz-500");
  }
  // 全通关成就
  if (App.currentNode.type === "knowledge") {
    const tree = KNOWLEDGE_TREE[App.currentCourse];
    const allDone = tree.every(n =>
      Store.getNodeProgress(App.currentCourse, "knowledge", n.id)?.completed
    );
    if (allDone) {
      if (App.currentCourse === "15043" && !Store.hasAchievement("shigang-done")) Store.unlockAchievement("shigang-done");
      if (App.currentCourse === "15044" && !Store.hasAchievement("mayuan-done")) Store.unlockAchievement("mayuan-done");
    }
  }

  // v4.0（T-16）：练习模式的**跨题型分项汇总**（复用 B4-3 的 buildSettleTypeSummary，与冲刺卷/整卷模考同一份实现）。
  //   · 数字来源全部是**既有字段**：q.scoreGain（练习模式逐题得分，由 14-view-quiz.js 的 submitAnswer
  //     用既有 questionScore(q, cid) 累加）/ q.scoreFull（组卷时逐题 Σ questionScore 现算）/
  //     q.correct（答对题数）/ q.answers（逐题选择）。
  //   · ⚠️ 不新写分值公式、不改判分口径：权重由 questionScore 独家决定。
  //   · 三重对账守卫由 buildSettleTypeSummary 内部承担（客观合计 ≡ 卷面客观分值 /
  //     各题型满分之和 ≡ 卷面满分 / 各题型答对数之和 ≡ 答对题数）：
  //     **任一对不上 ⇒ 返回 "" 隐藏汇总区**，绝不显示自相矛盾的数字。
  //   · allUnscored（全卷缺答案 ⇒ 不判分）时不显示：此时「得分 0/满分」会误导用户。
  let practiceTypeSummary = "";
  try {
    const practiceScore = (typeof q.scoreGain === "number" && isFinite(q.scoreGain)) ? q.scoreGain : 0;
    const practiceAnswers = Array.isArray(q.answers) ? q.answers : [];
    practiceTypeSummary = allUnscored ? "" : buildSettleTypeSummary(q, buildWrongList({ questions: q.questions, answers: practiceAnswers }), {
      objectiveScore: practiceScore,
      paperScore: practiceScore,
      paperFull: q.scoreFull
    });
  } catch (e) {
    ErrLog.push({ t: Date.now(), type: "error", msg: "练习模式分项汇总失败:" + (e && e.message || e) });
    practiceTypeSummary = "";
  }

  App.currentQuiz = null;

  // 结算层 Esc 语义 = 走「🏠 返回首页」出口（阶段 2）——
  //   刻意**不是**「直接消失」：结算层承载成绩与错题回顾，直接关掉等于让用户没看到结果就走了。
  //   Esc ≡ 点「返回首页」：关闭弹层 + 回首页，与该按钮行为完全一致。
  // 用 let 而非 const：esc 回调里要引用 modal 本身（箭头函数延迟执行 ⇒ 运行时已赋值，
  //   但 let 声明让这个依赖显式化，避免读者误判为 TDZ 风险）。
  const titleId = uniqueModalId("result-modal-title");
  let modal = createModal({ id: "result-modal", labelledby: titleId, esc: () => { closeModal(modal); goHome(); } });   // v3.44.0：结算层标识（goHome 清理残留弹层时豁免它——它自带出口按钮）
  modal.innerHTML = `
    <div class="modal-sheet" style="max-height:86vh;overflow-y:auto">
      <div class="modal-header">
        <span class="modal-emoji">${allUnscored ? uiIcon("book") : accuracy >= 70 ? uiIcon("celebrate") : accuracy >= 50 ? uiIcon("thumbup") : uiIcon("strong")}</span>
        <h2 class="modal-title" id="${titleId}">${allUnscored ? "已记录作答" : accuracy === 100 ? uiIcon("crown") + " 满分大佬！" : accuracy === 70 ? uiIcon("crossmark") + " 70% 惊险过关！" : accuracy >= 70 ? "太棒了！" : accuracy >= 50 ? "继续加油！" : "再来一次！"}</h2>
        ${allUnscored ? "" : `<div class="modal-stars">
          ${starBadges(stars, 3)}
        </div>`}
        <div class="result-ring" style="--p:${allUnscored ? 0 : accuracy}"><span>${allUnscored ? "不判分" : accuracy + "%"}</span></div>
      </div>
      ${allUnscored ? `
      <div class="modal-stats">
        <div class="modal-stat">
          <div class="modal-stat-value">${total}</div>
          <div class="modal-stat-label">已作答</div>
        </div>
        <div class="modal-stat">
          <div class="modal-stat-value">${uiIcon("streak")}${q.combo}</div>
          <div class="modal-stat-label">最高连击</div>
        </div>
      </div>
      <div style="text-align:center;font-size:calc(13px*var(--fz,1));color:var(--theme-text-secondary);padding:0 12px">本卷 ${total} 题均未识别到标准答案，无法判分。<br>答案补录后重新导入同一文件即可正常判分。</div>
      ` : `
      <div class="modal-stats">
        <div class="modal-stat">
          <div class="modal-stat-value">${accuracy}%</div>
          <div class="modal-stat-label">正确率</div>
        </div>
        <div class="modal-stat">
          <div class="modal-stat-value">${q.correct}/${scored}</div>
          <div class="modal-stat-label">答对题数</div>
        </div>
        <div class="modal-stat">
          <div class="modal-stat-value">${uiIcon("streak")}${q.combo}</div>
          <div class="modal-stat-label">最高连击</div>
        </div>
      </div>`}
      ${practiceTypeSummary}
      ${isWrongMode ? (() => { const cleared = q.questions.filter(qq => Store.isGraduated(qq._course || App.currentCourse, qq.stem)).length; const okCount = q.correct; if (!okCount) return ""; const segs = [`毕业 ${cleared} 道`]; if (q.srsUp) segs.push(`升级排期 ${q.srsUp} 道`); if (q.srsEarly) segs.push(`未到期 ${q.srsEarly} 道不升级`); return `<div style="text-align:center;font-size:calc(12px*var(--fz,1));color:var(--theme-success);margin-top:-6px">🎉 本轮答对 ${okCount} 道：${segs.join(" · ")}</div>`; })() : ""}
      ${!allUnscored && unscored ? `<div style="text-align:center;font-size:calc(12px*var(--fz,1));color:var(--theme-text-secondary);margin-top:-6px">另有 ${unscored} 道题源文件缺答案，未计入统计</div>` : ""}
      <div class="modal-actions">
        <button class="btn-secondary" id="modal-home">${uiIcon("home")} 返回首页</button>
        <button class="btn-primary" id="modal-retry">重玩</button>
      </div>
    </div>
  `;
  mountModal(modal);

  // v3.99.0：结算层反馈动效（星星逐颗弹入 + 分数/正确率/连击数字滚动）交给 GSAP 时间轴编排。
  //   ⚠️ 必须在 mountModal **之后**：动画要作用于已挂载的节点。
  //   ⚠️ prefers-reduced-motion: reduce ⇒ 自动降级为「不播」（零 inline 残留、数字直接是最终值）。
  //   ⚠️ opts 里的数值仅在与页面已渲染值一致时采用（避免滚动终点与显示值打架）。
  if (window.MotionSettle) {
    window.MotionSettle.play(modal, {
      accuracy: allUnscored ? null : accuracy,   // 全卷无答案变体不判分 ⇒ 不给覆盖值
      correct: q.correct,
      total: total,
      scored: scored,
      combo: q.combo
    });
  }

  $("#modal-home").onclick = () => { closeModal(modal); goHome(); };
  $("#modal-retry").onclick = () => {
    closeModal(modal);
    if (App.currentNode) startQuiz();
    else goHome();   // 兜底：无重玩上下文时回首页，绝不静默无反应
  };
}

// ============ 热身快刷结算（v3.20.0）============
// 只 toast + 回首页：不落模考成绩（examLog）、不进结果弹层、不触发成就/任务结算
function finishDrill() {
  const q = App.currentQuiz;
  if (!q) return;   // 陈旧结算定时器守卫，与 showResult 同口径
  const correct = q.correct;
  const total = q.questions.length;
  goHome();
  showToast(`快刷完成：本轮 ${correct}/${total}`);
}

// ============ 冲刺模式交卷 ============
// ============ 结算弹层公共骨架（v3.49.0 / TD-07）============
// finishExam（冲刺卷）与 finishFullExam（整卷模考）此前各写一份**66% 重复**的结算弹层
// （sheet / header / ring / stats / 错题回顾 / actions + #modal-home / #modal-retry /
// .review-flag-btn 绑定），改一处要同步两处、极易漂移。
// 现抽到这里：两个函数只传各自的**口径数据**（分数口径/星级/主观明细/按钮），
// 骨架与三个公共绑定只此一份。
// ⚠️ 公共部分**不改变任何渲染结果**：类名、id、文本内容与改前一致（测试依赖 .modal-stat-value /
//    .exam-review-item / #modal-retry / #modal-essay / #modal-home）。
function buildWrongList(q) {
  // v3.95.0：多选题用**集合**比较（lettersEq），不再逐字比较 ——
  //   旧口径 `x.picked !== x.question.ans` 对多选是**错的**：用户选「AC」、答案写「CA」
  //   （排序/多选答案顺序不定）⇒ 逐字不等 ⇒ **答对的题被算成错题**收进回顾。
  //   单选题仍走逐字相等（与旧行为逐字等价）。
  return q.questions
    .map((question, i) => ({ question, picked: q.answers[i] }))
    .filter(x => {
      // v4.0.6：多空题（整篇 N 空）—— 作答值是**对象**、没有 question.ans 可比；
      //   口径：未**全对**才进错题回顾（19/20 的部分分题不算错题）。
      if (isClozeMultiQuestion(x.question)) return !clozeBlankScore(x.question, x.picked).correct;
      return x.question.ans && (x.question.multi === true
        ? !lettersEq(x.picked, x.question.ans)
        : x.picked !== x.question.ans);
    });
}

// v4.0.6：多空题在错题回顾里的**逐空摘要**（得分/命中数/错在哪几空）。
//   ⚠️ 不复用单选那套「你的答案 X · 正确答案 Y」—— 多空的作答值是对象，没有单一答案可比。
function clozeMultiReviewHtml(question, picked) {
  const sc = clozeBlankScore(question, picked);
  const full = questionScore(question, (question && question._course) || App.currentCourse);
  const bad = sc.perBlank.filter(p => !p.ok)
    .map(p => "第" + p.key + "空（你选 " + (p.got || "未选") + "，正确 " + (p.want || "—") + "）");
  let s = "本篇得分 <strong style=\"color:var(--theme-accent-deep)\">" + settleScoreText(sc.score) + "/" + settleScoreText(full)
    + "</strong> 分 · 命中 " + sc.okCount + "/" + sc.blankCount + " 空";
  if (bad.length) s += " · 错空：" + escapeHTML(bad.join("、"));
  return s;
}
// v3.93.0：错题回顾**取样**——保证各题型都有代表，不再简单取「前 10 道」。
//   ⚠️ 成因：原先直接 wrongList.slice(0, 10)（按答题顺序）⇒ 新题型（Part B 段落池）排在
//   整卷**最后 5 位** ⇒ 错题一多，新题型就被截在前 10 之外 ⇒ 用户在整卷模考交卷后
//   **看不到新题型的反馈条与解析**（实测：造 17 道错题，回顾里 hasMatchItem=false）。
//   ⇒ 改为：每种题型先各取前 PER_KIND 条（每类必现），再按原顺序补满名额，最后恢复原顺序。
//   ⚠️ 只有单一题型时与旧的 slice(0,10) **完全等价**（自考/101 的回顾条数不变）。
const REVIEW_CAP = 10;
// v3.94.0：回顾里的选项文本截断 —— 匹配题（新题型 Part B）的选项是**整段段落**（可达数百字），
//   全量铺开会把结算弹层撑到数千 px（实测 4541px）⇒ 标题与成绩区都被顶出视口。
//   ⇒ 回顾只展示前 N 字 + 省略号；完整原文在 💡 解析与原卷里（答题中的反馈条仍显示全文）。
const REVIEW_OPT_MAX = 80;
function reviewOptText(question, letter) {
  // v3.95.0：多字母答案（如 "ACBDF"）要**逐字母**取文本并拼接 ——
  //   旧实现把整个答案串当单字母传给 optText ⇒ 找不到匹配项 ⇒ 返回空串
  //   ⇒ 结算回顾显示「正确答案 ACBDF. 」后面没有选项内容（盲审抓出，实测复现）。
  const letters = String(letter == null ? "" : letter).split("").filter(c => /[A-H]/.test(c));
  if (!letters.length) return "";
  const t = letters.map(ch => optText(question, ch)).filter(Boolean).join(" / ");
  return t.length > REVIEW_OPT_MAX ? t.slice(0, REVIEW_OPT_MAX) + "…" : t;
}
const REVIEW_PER_KIND = 3;
function reviewKind(question) {
  if (question && question.match === true) return "match";   // 新题型（Part B 段落池）
  if (question && question.multi === true) return "multi";    // 多选
  return "single";
}
function pickReviewList(list) {
  if (!list || !list.length) return [];
  const picked = new Set();
  const out = [];
  for (const kind of ["match", "multi", "single"]) {
    let n = 0;
    for (const x of list) {
      if (picked.has(x) || reviewKind(x.question) !== kind) continue;
      picked.add(x); out.push(x);
      if (++n >= REVIEW_PER_KIND) break;
    }
  }
  for (const x of list) {
    if (out.length >= REVIEW_CAP) break;
    if (!picked.has(x)) { picked.add(x); out.push(x); }
  }
  out.sort((a, b) => list.indexOf(a) - list.indexOf(b));   // 恢复答题顺序
  return out;
}
// ============ 跨题型分项汇总（v4.0 · B4-3 · D2）============
// 只做「结算页的**呈现汇总**」：把各题型的得分在结算页汇总展示出来。
// ⚠️ 红线：不改判分口径、不改抽题逻辑、不改 questionScore ——
//    数字全部来自**既有会话状态**（q.questions 的 qt 标记 / q.answers / q.correct /
//    q.scoreGain / q.scoreFull / essayPack 的 selfScore）+ **既有 questionScore(q, cid)**。
//    正确性判定复用本文件既有的 buildWrongList（与错题回顾同一套口径），
//    得分 = Σ questionScore(答对题) ⇒ 客观合计 ≡ q.scoreGain（既有字段）。
const SETTLE_TYPE_ORDER = ["single", "multi", "match", "cloze"];
const SETTLE_TYPE_LABEL = { single: "单选", multi: "多选", match: "匹配", cloze: "填空" };

// 题型归类：优先用题对象自带的 qt 标记（05-runtime 的 _tagQuestions 合并题库时打上）；
// 缺失时（导入卷等未经打标的题）按题面既有标记回退（multi / match / fillBlank）。
function settleQuestionType(question) {
  if (!question) return "single";
  if (question.qt === "essay") return "essay";
  if (question.qt && SETTLE_TYPE_LABEL[question.qt]) return question.qt;
  if (question.multi === true) return "multi";
  if (question.match === true) return "match";
  if (question.fillBlank === true) return "cloze";
  return "single";
}

// 分值文本：与既有结算页 scoreTxt 同一口径（0.5 分这类小数要能显示）
function settleScoreText(x) { return (Math.round(x * 10) / 10).toString(); }

// 构建「跨题型分项汇总」区 HTML。
// ⚠️ 兜底：出错或与既有卷面分值对不上 ⇒ 返回 ""（结算层照常渲染，不白屏、不出矛盾数字）。
function buildSettleTypeSummary(q, wrongList, opts) {
  try {
    if (!q || !Array.isArray(q.questions)) return "";
    const o = opts || {};
    const cid = o.cid || App.currentCourse;
    const wrongSet = new Set((wrongList || []).map(x => x.question));
    const agg = {};   // qt -> { n: 题数, full: 该题型满分, got: 该题型得分 }
    for (let qi = 0; qi < q.questions.length; qi++) {
      const question = q.questions[qi];
      if (!question) continue;
      const t = settleQuestionType(question);
      const a = agg[t] || (agg[t] = { n: 0, full: 0, got: 0, ok: 0 });
      const sc = questionScore(question, question._course || cid);
      a.n += 1;
      a.full += sc;
      // v4.0.6：多空题（整篇 N 空）—— 得分是**部分分**（Σ 命中空 × blanks[i].score），不是「对/错」二分。
      //   ⚠️ 与会话口径同源：练习/模考分支累加的 q.scoreGain 就是这个部分分 ⇒ 三重对账仍成立；
      //   ⚠️ 题型归类不变（qt="cloze" ⇒ 自动进既有「填空」汇总行 ⇒ 结算层的题型口径零改动）。
      if (isClozeMultiQuestion(question)) {
        const picked = Array.isArray(q.answers) ? q.answers[qi] : null;
        const r = clozeBlankScore(question, picked);
        a.got += Math.min(r.score, sc);
        if (r.correct) a.ok += 1;
        continue;
      }
      // 正确性：复用本文件既有错题回顾口径（buildWrongList）——有标准答案且不在错题集合里 ⇒ 答对
      if (question.ans && !wrongSet.has(question)) { a.got += sc; a.ok += 1; }
    }
    // ⚠️ 合计口径 = 全部题型之和（含 essay 型题目的判分贡献）⇒ 与 q.scoreGain 同一口径
    const gotTotal = Object.keys(agg).reduce((s, t) => s + agg[t].got, 0);
    // 与既有卷面分值字段**对账**：客观合计必须等于既有 objectiveScore（= q.scoreGain 口径）
    // 对不上 ⇒ 说明口径有偏 ⇒ 不展示（宁缺勿错），避免结算页自相矛盾。
    const expect = o.objectiveScore != null ? o.objectiveScore : (q.scoreGain != null ? q.scoreGain : 0);
    if (Math.abs(gotTotal - expect) > 0.05) {
      ErrLog.push({ t: Date.now(), type: "error", msg: "结算分项汇总与卷面客观分值不一致(" + settleScoreText(gotTotal) + "≠" + settleScoreText(expect) + ")，已隐藏汇总区" });
      return "";
    }
    // 与既有客观满分字段对账：各题型满分之和必须等于 q.scoreFull（组卷时逐题 Σ questionScore 现算）
    const fullTotal = Object.keys(agg).reduce((s, t) => s + agg[t].full, 0);
    if (q.scoreFull != null && Math.abs(fullTotal - q.scoreFull) > 0.05) {
      ErrLog.push({ t: Date.now(), type: "error", msg: "结算分项汇总与卷面客观满分不一致(" + settleScoreText(fullTotal) + "≠" + settleScoreText(q.scoreFull) + ")，已隐藏汇总区" });
      return "";
    }
    // 与既有答对题数字段对账：各题型答对数之和必须等于 q.correct ⇒ 证明分项与既有判分同源
    const okTotal = Object.keys(agg).reduce((s, t) => s + agg[t].ok, 0);
    if (q.correct != null && okTotal !== q.correct) {
      ErrLog.push({ t: Date.now(), type: "error", msg: "结算分项汇总答对数与卷面答对题数不一致(" + okTotal + "≠" + q.correct + ")，已隐藏汇总区" });
      return "";
    }
    const rows = [];
    for (const t of SETTLE_TYPE_ORDER) {
      const a = agg[t];
      if (!a || !a.n) continue;   // 本卷没有该题型 ⇒ 不显示（不显示 0/0 的假行）
      rows.push({ label: SETTLE_TYPE_LABEL[t], got: a.got, full: a.full, n: a.n, ok: a.ok });
    }
    // 主观行：优先用**卷内主观题包**的自评口径（essayPack.selfScore）；
    //   若客观题列表里混入 essay 型题目（现状不会发生：主观题只走 essayPack），
    //   则以题面判分口径补一行，保证「各行之和 ≡ 卷面客观合计」不被打破。
    if (agg.essay && agg.essay.n) {
      // 主观题若走题面判分（现状不会发生）⇒ 仍用「答对」口径
      rows.push({ label: "主观（判分）", got: agg.essay.got, full: agg.essay.full, n: agg.essay.n, ok: agg.essay.ok, kind: "ok" });
    } else if (o.essayCount) {
      // ⚠️ 主观是**用户自评**（essayPack.selfScore），没有「答对/答错」概念
      //   ⇒ 用「自评」口径，不写「答对」（否则会谎报为全对）。
      rows.push({ label: "主观（自评）", got: o.essayScore || 0, full: o.essayFull || 0, n: o.essayCount, kind: "self" });
    }
    if (!rows.length) return "";
    // ⚠️ 类名只复用既有的 .fe-report / .fe-report-title / .fe-report-item（不新造 CSS 类），
    //   ⚠️ 刻意**不用** .exam-review-item —— 既有测试（tests/feature-test.js）按该类名统计错题回顾条数，
    //   汇总区若复用它会污染该计数。
    const line = (label, got, full, n, ok, kind) => {
      // ⚠️ 窄屏（320px）零横向溢出：数值分两行固定排（得分行 / 题数行），
      //   行内文本靠 CJK 自然换行兜底；不写固定宽度、不写 nowrap。
      const scoreLine = kind === "self"
        ? `自评 ${settleScoreText(got)}/${settleScoreText(full)} 分`
        : `得分 ${settleScoreText(got)}/${settleScoreText(full)} 分`;
      const countLine = kind === "self"
        ? `共 ${n} 题`
        : `答对 ${ok}/${n} 题`;
      return `<div class="fe-report-item" style="display:flex;gap:8px;align-items:baseline;justify-content:space-between">
        <span style="flex:0 0 auto">${label}</span>
        <span style="flex:1 1 auto;min-width:0;text-align:right;color:var(--theme-text-secondary)">${scoreLine}<br>${countLine}</span>
      </div>`;
    };
    const body = rows.map(r => line(r.label, r.got, r.full, r.n, r.ok, r.kind)).join("");
    const total = o.paperScore != null ? `<div class="fe-report-item" style="display:flex;gap:8px;align-items:baseline;justify-content:space-between">
        <span style="flex:0 0 auto;font-weight:700">卷面总分</span>
        <span style="flex:1 1 auto;min-width:0;text-align:right;color:var(--theme-accent-deep);font-weight:700">${settleScoreText(o.paperScore)}/${settleScoreText(o.paperFull || 0)} 分</span>
      </div>` : "";
    return `<div class="fe-report" style="padding:0 16px">
      <div class="fe-report-title">${uiIcon("stats")} 跨题型分项汇总</div>
      ${body}
      ${total}
    </div>`;
  } catch (e) {
    ErrLog.push({ t: Date.now(), type: "error", msg: "buildSettleTypeSummary失败:" + (e && e.message || e) });
    return "";
  }
}

function renderSettlementModal(cfg) {
  const {
    emoji, title, headerExtra = "", ringPct, ringText, subLine, stats,
    bodyExtra = "", wrongList, reviewTitle, allRightText, extraButton = "",
    // v4.0（B4-3 · D2）：跨题型分项汇总区（由调用方按既有口径算好后传入；
    //   默认 "" ⇒ 未传时结算层 HTML 逐字不变）
    typeSummary = ""
  } = cfg;
  // 结算层（冲刺卷/整卷共用）：Esc ≡ 「🏠 返回首页」（阶段 2）——与 result-modal 同语义。
  const titleId = uniqueModalId("settle-modal-title");
  // v3.93.0：回顾取样后的条目（保证各题型都有代表），存疑按钮的索引须与之对应
  const reviewItems = pickReviewList(wrongList);
  let modal = createModal({ labelledby: titleId, esc: () => { closeModal(modal); goHome(); } });
  modal.innerHTML = `
    <div class="modal-sheet" style="max-height:86vh;overflow-y:auto">
      <div class="modal-header">
        <span class="modal-emoji">${emoji}</span>
        <h2 class="modal-title" id="${titleId}">${title}</h2>
        ${headerExtra}
        <div class="result-ring" style="--p:${ringPct}"><span style="font-size:calc(14px*var(--fz,1))">${ringText}</span></div>
        <div style="font-size:calc(11px*var(--fz,1));color:var(--theme-text-secondary);margin-top:4px">${subLine}</div>
      </div>
      <div class="modal-stats">
        ${stats.map(s => `<div class="modal-stat">
          <div class="modal-stat-value">${s.value}${s.sub ? `<span style="font-size:calc(14px*var(--fz,1))">${s.sub}</span>` : ""}</div>
          <div class="modal-stat-label">${s.label}</div>
        </div>`).join("")}
      </div>
      ${typeSummary}
      ${bodyExtra}
      ${wrongList.length ? `
        <div class="exam-review">
          <p class="exam-review-title">${uiIcon("copy")} ${reviewTitle}（共 ${wrongList.length} 道 · 展示 ${reviewItems.length} 道）</p>
          ${reviewItems.map((x, i) => `
            <div class="exam-review-item">
              <div class="exam-review-stem">${escapeHTML(x.question.stem)}</div>
              <div class="exam-review-ans">${isClozeMultiQuestion(x.question) ? clozeMultiReviewHtml(x.question, x.picked) : `你的答案 <strong style="color:var(--theme-danger)">${x.picked ? escapeHTML(x.picked) + ". " + escapeHTML(reviewOptText(x.question, x.picked)) : "未选"}</strong> · 正确答案 <strong style="color:var(--theme-success)">${escapeHTML(x.question.ans)}. ${escapeHTML(reviewOptText(x.question, x.question.ans))}</strong>`}</div>
              ${x.question.hint ? `<div class="exam-review-hint">${uiIcon("sparkle")} ${escapeHTML(x.question.hint)}</div>` : ""}
              <button class="review-flag-btn" data-idx="${i}">${Store.isFlagged(App.currentCourse, x.question.stem) ? "✅ 已存疑" : "🚩 存疑"}</button>
            </div>
          `).join("")}
        </div>
      ` : `<div style="text-align:center;color:var(--theme-success);font-weight:600;padding:8px 0">${allRightText}</div>`}
      ${extraButton}
      <div class="modal-actions">
        <button class="btn-secondary" id="modal-home">${uiIcon("home")} 返回首页</button>
        <button class="btn-primary" id="modal-retry">再考一套</button>
      </div>
    </div>
  `;
  mountModal(modal);
  // v3.99.0：结算层反馈动效（星星逐颗弹入 + 数字滚动）交给 GSAP 时间轴编排。
  //   ⚠️ 必须在 mountModal **之后**；opts 走 cfg.motion（各调用方按自己的口径给）。
  //   ⚠️ prefers-reduced-motion: reduce ⇒ 自动降级为「不播」（零 inline 残留、数字直接是最终值）。
  if (window.MotionSettle) window.MotionSettle.play(modal, cfg.motion || {});
  $("#modal-home").onclick = () => { closeModal(modal); goHome(); };
  $("#modal-retry").onclick = () => {
    closeModal(modal);
    if (App.currentNode) startQuiz();
    else goHome();
  };
  // 错题回顾行内存疑标记（v3.12.0）：toggle 后只改按钮文案，弹层不重建（保滚动位置）
  $all(".review-flag-btn", modal).forEach(btn => {
    btn.onclick = () => {
      const item = reviewItems[parseInt(btn.dataset.idx, 10)];   // v3.93.0：用取样后的条目
      if (!item) return;
      const flagged = Store.toggleFlag(App.currentCourse, item.question.stem);
      btn.innerHTML = flagged ? uiIcon("checkmark") + " 已存疑" : uiIcon("flag") + " 存疑";
    };
  });
  return modal;
}
function finishExam() {
  stopExamTimer();
  const q = App.currentQuiz;
  const total = q.questions.length;
  const unscored = q.unscored || 0;
  const scored = total - unscored;
  // v3.83.0：分值按**体系权重**求和（自考单选 2 分；考研单选 1 分 / 多选 2 分）
  // v3.85.0：题可带**显式分值**（考研英语：完形 0.5 / 阅读 2）⇒ 满分不能再写死「题数 × 2」
  const score = q.scoreGain != null ? q.scoreGain : q.correct * 2;
  const fullScore = q.scoreFull != null ? q.scoreFull : scored * 2;
  const scoreTxt = x => (Math.round(x * 10) / 10).toString();   // 0.5 分这类小数要能显示
  const accuracy = scored ? Math.round((q.correct / scored) * 100) : 0;
  // v3.87.0：结算也要显示**实际用时**——冲刺结算原先只写满分，顶栏倒计时又被重绘
  //   回退成初始值（45:00）⇒ 用户以为还有 45 分钟。
  const mins = q.startedAt ? Math.max(1, Math.round((Clock.now() - q.startedAt) / 60000)) : 0;

  // 错题明细（结算链公共口径）
  const wrongList = buildWrongList(q);

  Store.recordQuizDone();
  Store.addXp(q.correct * 2);                     // 结算 XP：答对一题 +2
  Store.incrementDailyTask("complete1");
  // 模考成绩落盘：整卷（年份树原卷）与冲刺共用此处，学情面板成绩单/学习报告读这份流水
  Store.recordExamScore({
    course: App.currentCourse,
    type: App.currentNode.type === "year" ? "整卷" : "冲刺",
    score, scored: q.scoreFull != null ? q.scoreFull : scored * 2, correct: q.correct, total, accuracy
  });
  // 整卷/冲刺完成也记节点进度（年份树整卷模式通关有星标）
  if (App.currentNode.type === "knowledge" || App.currentNode.type === "year") {
    Store.setNodeProgress(App.currentCourse, App.currentNode.type, App.currentNode.id, {
      completed: true,
      stars: accuracy >= 90 ? 3 : accuracy >= 70 ? 2 : 1,
      bestAccuracy: accuracy
    });
  }
  // v3.87.0：「完美通关」按**本卷满分**判定（成就定义是「某节点 100% 正确」）——
  //   旧代码写死 50 分，而 101 冲刺满分是 38 ⇒ 满分也拿不到成就。
  if (score >= fullScore && !Store.hasAchievement("perfect")) Store.unlockAchievement("perfect");

  App.currentQuiz = null;

  renderSettlementModal({
    // v3.87.0：表情阈值按**本卷满分比例**（80% / 60%）——旧代码写死 40/30 分，
  //   50 分卷下与比例口径一致（无行为变化），但 38 分的 101 冲刺会永远拿不到 🎉。
    iconKey: score >= fullScore * 0.8 ? "celebrate" : score >= fullScore * 0.6 ? "thumbup" : "strong",
    title: "冲刺卷成绩",
    headerExtra: `
        <div class="modal-stars">
          ${starBadges(Math.round(score / fullScore * 3), 3)}
        </div>`,
    ringPct: fullScore ? Math.round(score / fullScore * 100) : 0,
    ringText: scoreTxt(score) + "/" + scoreTxt(fullScore),
    subLine: "用时 " + mins + " 分钟 · 仅客观题部分（本次满分 " + scoreTxt(fullScore) + " 分）",
    stats: [
      { value: scoreTxt(score), sub: "/" + scoreTxt(fullScore), label: "卷面得分" },
      { value: `${accuracy}%`, label: "正确率" },
      { value: wrongList.length, label: "错题（已入错题本）" }
    ],
    // v3.99.0：结算动效的数字口径（星星逐颗弹入 + 数字滚动；reduce 偏好下自动不播）
    motion: {
      score: score,
      fullScore: fullScore,
      accuracy: accuracy,
      wrongCount: wrongList.length,
      xp: q.correct * 2              // 与本函数里的 Store.addXp(q.correct * 2) 同口径
    },
    // v4.0（B4-3 · D2）：跨题型分项汇总（数字全部来自既有字段：q.scoreGain / q.questions 的 qt / questionScore）
    typeSummary: buildSettleTypeSummary(q, wrongList, {
      objectiveScore: score,
      paperScore: score,
      paperFull: fullScore
    }),
    wrongList,
    reviewTitle: "错题回顾",
    allRightText: uiIcon("trophy") + " 全对，稳了！"
  });
  // v3.87.0：弹层渲染**之后**才定格顶栏倒计时，否则又被重绘覆盖。
  freezeExamTimer(q);
}

// ============ 采分点自查（v3.14.0）：模考主观题自评的锚定工具 ============
// 关键词归一化子串匹配；单字关键词不参与判定也不进分母（避免单字误命中）；
// 关键词未命中 ≠ 答错，输出文案必须带免责行
function coverageNorm(s) {
  return String(s || "").toLowerCase().replace(/[\s，。、；：！？""''（）【】《》〈〉—…·,.:;()?!'"-]/g, "");
}
function coverageCheck(essay, text) {
  const nt = coverageNorm(text);
  if (!nt) return { hit: [], miss: [], pct: null, band: null, empty: true };
  const kws = (essay.keywords || []).map(k => ({ raw: k, n: coverageNorm(k) })).filter(k => k.n.length >= 2);
  const hit = kws.filter(k => nt.indexOf(k.n) !== -1).map(k => k.raw);
  const miss = kws.filter(k => nt.indexOf(k.n) === -1).map(k => k.raw);
  const pct = kws.length ? hit.length / kws.length : null;
  const band = pct == null ? null : pct >= 0.8 ? "高分档" : pct >= 0.5 ? "中档" : "低档";
  return { hit, miss, pct, band, empty: false };
}

// ============ 整卷模考（v3.11.0）：主观题自评阶段 ============
// 纸笔作答 → 对照标答 → 自己打分；类名 fe- 前缀（新语义区块，不与既有选择器互相覆盖）
function startEssayPhase() {
  const q = App.currentQuiz;
  q.phase = "essay";
  q.essayIndex = 0;
  q.selected = null;
  renderEssayPhase();
}

function renderEssayPhase() {
  const main = mainEl();
  syncTabbar();   // v3.21.0：会话中隐藏底栏
  const q = App.currentQuiz;
  const item = q.essayPack[q.essayIndex];
  const e = item.essay;
  const isLong = e.type === "essay";
  // v3.86.0：题型名按**内容**判定——201 的翻译/写作不是「简答/论述」，
  //   沿用旧名会让考生看到「简答题」以为要答名词解释。
  const typeName = e.nodeId === "translation" ? uiIcon("swap") + " 翻译题"
    : e.nodeId === "writing" ? uiIcon("pencil") + " 写作题"
    : (isLong ? uiIcon("pencil") + " 论述题" : uiIcon("question") + " 简答题");
  // v3.86.0：自评上限按**题目分值**现算（考研翻译 3 分/小题、写作 10 / 15 分）
  //   ⇒ 不再写死「论述 10 / 简答 6」。
  const max = e.score || (isLong ? 10 : 6);
  // ⚠️ >10 分的题（考研写作 Part B 15 分）用**比例档**（5 档）——
  //   0..15 的逐分按钮会挤成一行，手机上点不准。
  const scoreSteps = max > 10
    ? [0, Math.round(max * 0.25), Math.round(max * 0.5), Math.round(max * 0.75), max]
    : Array.from({ length: max + 1 }, (_, i) => i);
  const left = Math.max(0, q.deadline - Clock.now());
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);

  main.innerHTML = `
    <div class="fe-stage">
      <div class="quiz-progress">
        <span class="progress-text">${uiIcon("pencil")} 主观题 ${q.essayIndex + 1}/${q.essayPack.length}</span>
        <span class="quiz-hearts" id="exam-timer">${uiIcon("clock")} ${mm}:${String(ss).padStart(2, "0")}</span>
        <button class="exam-exit" id="exam-exit">${uiIcon("send")} 交卷</button>
      </div>
      <div class="fe-qnum">${typeName} · ${max} 分 · 写在纸上，别打字</div>
      <div class="fe-stem">${escapeHTML(e.stem)}</div>
      ${item.revealed ? `
        <div class="fe-answer">${escapeHTML(e.answer)}</div>
        ${(e.keywords || []).length ? `<div class="fe-kws">采分点：${e.keywords.map(k => `<span class="fe-kw">${escapeHTML(k)}</span>`).join("")}</div>` : ""}
        <div class="fe-selfcheck">
          <textarea id="fe-check-input" class="fe-check-input" rows="3" placeholder="${(e.keywords || []).some(k => coverageNorm(k).length >= 2) ? "凭记忆输入纸上写出的要点（打关键词即可，不必全文）" : "该题暂无采分点数据，直接对照标答自评"}">${escapeHTML(item.checkText || "")}</textarea>
          <button class="btn-secondary" id="fe-check-btn" ${(e.keywords || []).some(k => coverageNorm(k).length >= 2) ? "" : "disabled"}>🎯 对照采分点</button>
          <div class="fe-check-result" id="fe-check-result" style="${item.coverageHtml ? "" : "display:none"}">${item.coverageHtml || ""}</div>
        </div>
        <div class="fe-score-row" role="group" aria-label="自评得分">
          ${scoreSteps.map(i => `<button class="fe-score-btn${item.selfScore === i ? " on" : ""}" data-score="${i}">${i}</button>`).join("")}
        </div>
        <div class="quiz-footer">
          <button class="btn-primary" id="fe-next" ${item.selfScore == null ? "disabled" : ""}>${q.essayIndex < q.essayPack.length - 1 ? "下一题 →" : "交卷"}</button>
        </div>
      ` : `
        <div class="quiz-footer">
          <button class="btn-primary" id="fe-reveal">${uiIcon("pencil")} 写好了，对照标答</button>
        </div>
      `}
    </div>
  `;

  // v3.45.0：重绘前保存采分点自查的输入与结果——此前两者只活在 DOM 节点里，
  // 点分数按钮触发整页重绘 ⇒ 用户刚写下的要点与刚生成的对照结果一起消失（要重新默写一遍）。
  const saveFeDraft = () => {
    const ci = $("#fe-check-input");
    if (ci) item.checkText = ci.value;
    const co = $("#fe-check-result");
    if (co && co.style.display !== "none") item.coverageHtml = co.innerHTML;
  };
  const reveal = $("#fe-reveal");
  if (reveal) reveal.onclick = () => { saveFeDraft(); item.revealed = true; renderEssayPhase(); };

  // 采分点自查（v3.14.0）：命中率给参考档位，仅供参考，最终以用户对照标答判断为准
  const checkBtn = $("#fe-check-btn");
  if (checkBtn) checkBtn.onclick = () => {
    const res = coverageCheck(e, $("#fe-check-input").value);
    const out = $("#fe-check-result");
    out.style.display = "block";
    if (res.empty) { out.textContent = "未输入内容"; return; }
    item.coverage = res.pct;
    const total = res.hit.length + res.miss.length;
    out.innerHTML = `命中 ${res.hit.length}/${total}：${escapeHTML(res.hit.join("、")) || "无"}｜未命中：${escapeHTML(res.miss.join("、")) || "无"}<br>参考档位：${res.band}——关键词未命中 ≠ 答错，以你对照标答的判断为准`;
    item.coverageHtml = out.innerHTML;   // v3.45.0：存结果，重绘后可恢复
    item.checkText = $("#fe-check-input").value;
  };

  $all(".fe-score-btn", main).forEach(btn => {
    btn.onclick = () => { saveFeDraft(); item.selfScore = parseInt(btn.dataset.score, 10); renderEssayPhase(); };
  });

  const next = $("#fe-next");
  if (next) next.onclick = () => {
    saveFeDraft();
    if (q.essayIndex < q.essayPack.length - 1) {
      q.essayIndex += 1;
      renderEssayPhase();
    } else {
      finishFullExam();
    }
  };

  $("#exam-exit").onclick = () => {
    if (confirm("结束考试？未自评的主观题按 0 分计。")) finishFullExam();
  };
}

function finishFullExam() {
  stopExamTimer();
  const q = App.currentQuiz;
  // v3.83.0：客观题得分按体系权重累计（考研：单选 1 分 + 多选 2 分 ⇒ 客观满分 50）
  const mcScore = q.scoreGain != null ? q.scoreGain : q.correct * 2;
  // v3.85.0：主观题满分按**题目自带分值**（写作 Part B 15 分 / 分析题 10 分 / 简答 6 分），
  //   缺失时才回退到类型默认（老题库无 score 字段 ⇒ 行为不变）。
  const essayFull = q.essayPack.reduce((s, x) => s + (x.essay.score || (x.essay.type === "essay" ? 10 : 6)), 0);
  const essayScore = q.essayPack.reduce((s, x) => s + (x.selfScore || 0), 0);
  // v3.86.0：客观题满分改用**现算值** q.scoreFull（组卷时逐题 Σ questionScore）——
  //   旧代码用 App.examMcFull 这个手写常量 + "/50" 字面量，题目口径一变就与真实满分
  //   脱节（201 客观实际 60 = 完形 10 + 阅读 40 + 新题型 10，UI 却显示 /50）。
  //   现算值与题目永远自洽 ⇒ 改卷面口径不需要同步改这里的数字。
  const mcFull = q.scoreFull != null ? q.scoreFull : (App.examMcFull || 50);
  const paperFull = mcFull + essayFull;
  // 及格线按卷面满分 60%（自考 50 分卷 ⇒ 30 分；考研 100 分卷 ⇒ 60 分）
  //   ——旧代码写死 60，自考整卷满分才 50 ⇒ 永远显示「未过线」。
  const passLine = Math.round(paperFull * 0.6);
  const scoreTxt = x => (Math.round(x * 10) / 10).toString();   // 0.5 分这类小数要能显示
  const total = mcScore + essayScore;
  const accuracy = q.questions.length ? Math.round((q.correct / q.questions.length) * 100) : 0;
  const mins = q.startedAt ? Math.max(1, Math.round((Clock.now() - q.startedAt) / 60000)) : 0;

  // 错题明细（结算链公共口径）
  const wrongList = buildWrongList(q);

  Store.recordQuizDone();
  Store.addXp(q.correct * 2);
  Store.incrementDailyTask("complete1");
  Store.recordExamScore({
    course: App.currentCourse,
    type: "全真",
    score: total, scored: paperFull, correct: q.correct,
    total: q.questions.length, accuracy, mcScore, essayScore,
    essayCov: q.essayPack.map(x => x.coverage == null ? null : Math.round(x.coverage * 100))   // 采分点命中率沉淀，考后校准用，UI 不展示
  });

  App.currentQuiz = null;

  const modal = renderSettlementModal({
    // 表情阈值按卷面满分比例（85% / 及格线）——旧代码写死 85/60，
    //   自考整卷满分才 50 ⇒ 永远拿不到 🎉。
    iconKey: total >= paperFull * 0.85 ? "celebrate" : total >= passLine ? "thumbup" : "strong",
    title: App.examPaperYear ? (App.examPaperYear + " 年真题卷 · 整卷模考成绩") : "整卷模考成绩",
    ringPct: paperFull ? Math.round(total / paperFull * 100) : 0,
    ringText: scoreTxt(total) + "/" + scoreTxt(paperFull),
    subLine: `用时 ${mins} 分钟 · 及格线 ${passLine}${total >= passLine ? " · 已过线" : ""}`,
    stats: [
      { value: scoreTxt(mcScore), sub: "/" + scoreTxt(mcFull), label: "客观题（自动判分）" },
      { value: scoreTxt(essayScore), sub: "/" + scoreTxt(essayFull), label: "主观（自评）" },
      { value: wrongList.length, label: "错题（已入本）" }
    ],
    // v3.99.0：结算动效的数字口径（星星逐颗弹入 + 数字滚动；reduce 偏好下自动不播）
    motion: {
      score: total,
      fullScore: paperFull,
      accuracy: accuracy,
      mcScore: mcScore,
      essayScore: essayScore,
      wrongCount: wrongList.length,
      xp: q.correct * 2              // 与本函数里的 Store.addXp(q.correct * 2) 同口径
    },
    bodyExtra: `
      <div class="fe-report">
        <div class="fe-report-title">${uiIcon("pencil")} 主观题自评明细</div>
        ${q.essayPack.map((x, i) => {
          // ⚠️ v3.96.0：分母与题型名改用**题目自带分值**（x.essay.score）——
          //   旧口径写死「论述 10 / 简答 6」，而 808 现落真实分值 5/10/30 ⇒ 页面显示
          //   「自评 5/6」「自评 30/10」（300%），与同页汇总行（按 score 算，正确）自相矛盾。
          //   ⇒ 与上方 max（同一份口径）保持一致：先取 score，缺失才回退类型默认。
          const isLong = x.essay.type === "essay";
          const maxS = x.essay.score || (isLong ? 10 : 6);
          const typeNameS = x.essay.nodeId === "translation" ? uiIcon("swap") + " 翻译"
            : x.essay.nodeId === "writing" ? uiIcon("pencil") + " 写作"
            : (x.essay.score === 5 ? uiIcon("question") + " 名词解释" : (isLong ? uiIcon("pencil") + " 论述" : uiIcon("question") + " 简答"));
          const selfS = x.selfScore || 0;
          return `
          <details class="fe-report-item">
            <summary>${typeNameS}${i + 1} · 自评 <strong style="color:${selfS / maxS >= 0.6 ? "var(--theme-success)" : "var(--theme-danger)"}">${selfS}/${maxS}</strong> · ${escapeHTML(x.essay.stem.slice(0, 22))}${x.essay.stem.length > 22 ? "…" : ""}</summary>
            <div class="fe-answer" style="margin-top:6px">${escapeHTML(x.essay.answer)}</div>
          </details>
        `;}).join("")}
      </div>`,
    // v4.0（B4-3 · D2）：跨题型分项汇总（客观各题型 + 主观自评 + 卷面总分；
    //   数字全部来自既有字段：q.scoreGain / q.essayPack 的 selfScore / questionScore）
    typeSummary: buildSettleTypeSummary(q, wrongList, {
      objectiveScore: mcScore,
      essayScore: essayScore,
      essayFull: essayFull,
      essayCount: q.essayPack.length,
      paperScore: total,
      paperFull: paperFull
    }),
    wrongList,
    reviewTitle: "错题回顾",   // v3.93.0：去掉「单选」——回顾里可能有多选与新题型
    allRightText: uiIcon("trophy") + " 单选全对，稳了！",
    extraButton: `<button class="btn-secondary" id="modal-essay" style="width:100%;margin-top:12px">✍️ 背本卷主观题（${q.essayPack.length} 道）</button>`
  });
  // v3.24.0: 本轮主观题转自评会话（essayPack 随闭包存活；App.currentQuiz 已置空互不干扰）
  $("#modal-essay").onclick = () => {
    closeModal(modal);
    startEvalSession(q.essayPack.map(x => x.essay));
  };
}
