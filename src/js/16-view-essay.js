// ============ 自评视图 ============
function startEssay(nodeId) {
  const list = ESSAY_BANK[App.currentCourse]?.filter(e => e.nodeId === nodeId) || [];
  if (!list.length) { showToast("该节点暂无主观题"); return; }
  startEvalSession(list);
}

// v3.23.0: 年份卷主观题自评——YEAR_ESSAY_EXT[课程][年份节点] 即该卷真题简答/论述。
// 走与知识点主观题完全相同的自评会话（App.currentEvalList/renderEval），SRS 同键
// ns=cid+'/essay'|stem，与全局主观卡共用进度（题干即身份）。
function startEssayYear(yid) {
  const list = window.YEAR_ESSAY_EXT?.[App.currentCourse]?.[yid] || [];
  if (!list.length) { showToast("该卷暂无主观题"); return; }
  startEvalSession(list);
}

function startEvalSession(list) {
  App.currentEvalList = list;
  App.currentEvalIdx = 0;
  App.currentEval = list[0];
  App.currentEvalDone = {};   // v3.44.0：新会话重置"已自评"集合
  App.evalSubmitLock = false;
  renderEval();
}

// ============ 主观题填空默写：选词填空 = 提取练习，逼"写"而非"读" ============
// 挖空 v2：位置切片 + 长词优先去重叠。
// 旧实现用 replace 挖词，包含关系关键词（"社会主义"⊂"中国特色社会主义"）会被短词吞掉长词的
// 命中位置，长词的空永远渲染不出来 → 检查按钮永久禁用。改为记录命中区间、按区间切片渲染。
function buildCloze(essay) {
  const points = String(essay.answer || "").split(/\n+/).map(s => s.trim()).filter(Boolean);
  const cands = [];
  (essay.keywords || []).forEach(kw => {
    if (!kw) return;
    // 每个关键词在其命中的每个分点都登记候选：首个命中可能位于长词内部被吞掉，
    // 但该词在后续分点的独立出现仍应成为有效挖空
    points.forEach((p, pi) => {
      if (!p.includes(kw) || cands.some(c => c.kw === kw && c.pi === pi)) return;
      const start = p.indexOf(kw);
      cands.push({ pi, kw, start, end: start + kw.length });
    });
  });
  const holes = [];
  for (let pi = 0; pi < points.length; pi++) {
    // 同一分点内区间重叠时保留更长的词（短词让位），避免互相吞并
    const inPoint = cands.filter(c => c.pi === pi)
      .sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
    const taken = [];
    inPoint.forEach(c => {
      if (taken.some(t => c.start < t.end && t.start < c.end)) return;
      taken.push(c);
    });
    taken.sort((a, b) => a.start - b.start).forEach(c => holes.push({ pi, kw: c.kw, fill: null, ok: null }));
  }
  holes.sort((a, b) => a.pi - b.pi || a.start - b.start);
  if (holes.length < 2) return null;   // 关键词命不中正文 → 不适合填空，入口置灰
  // 难度阶梯：T-30 起默认「先背后写」——先看完整标答背诵，再进入挖空自检
  const st = studyStage();
  return { stem: essay.stem, points, holes, order: shuffle(holes.map((_, i) => i)), checked: false, right: 0, peek: st.key === "mid" || st.key === "near" };
}

// 分点渲染：按命中区间切片，段内各自转义，洞按钮精确插位
function czPointHtml(cz, pi) {
  const raw = cz.points[pi];
  const hs = cz.holes.filter(h => h.pi === pi);
  if (!hs.length) return escapeHTML(raw);
  let out = "";
  let pos = 0;
  hs.forEach(h => {
    const start = raw.indexOf(h.kw, pos);
    if (start < 0) { out += escapeHTML(raw.slice(pos)); pos = raw.length; return; }
    out += escapeHTML(raw.slice(pos, start));
    const gi = cz.holes.indexOf(h);
    const cls = h.fill ? (cz.checked ? (h.ok ? " good" : " bad") : " filled") : "";
    out += `<button class="cz-hole${cls}" data-hi="${gi}">${h.fill ? escapeHTML(h.fill) : "＿＿＿"}</button>`;
    pos = start + h.kw.length;
  });
  out += escapeHTML(raw.slice(pos));
  return out;
}


function renderCloze() {
  const main = mainEl();
  syncTabbar();   // v3.21.0：会话中隐藏底栏
  try {
  const c = App.cloze;
  const cid = App.currentCourse;
  const allFilled = c.cz.holes.every(h => h.fill);
  main.innerHTML = `
    <div class="cards-view">
      <div class="quiz-progress">
        <span class="progress-text">${uiIcon("pencil")} 填空默写</span>
        <button class="exam-exit" id="cz-exit">${uiIcon("exit")} 退出</button>
      </div>
      <div class="card-box" style="cursor:default">
        <div class="card-label">先自己回想要点，再把关键词放回骨架</div>
        <div class="card-front" style="font-size:calc(15px*var(--fz,1));text-align:left">${escapeHTML(c.cz.stem)}</div>
      </div>
      ${c.cz.peek ? `
        <div class="cz-points">
          ${c.cz.points.map(text => `<div class="cz-point">${escapeHTML(text)}</div>`).join("")}
        </div>
        <div class="modal-actions" style="padding:0 16px">
          <button class="btn-primary" id="cz-start" style="flex:1">${uiIcon("diag")} 背好了，开始默写（藏起标答）</button>
        </div>
      ` : `
      <div class="cz-points">
        ${c.cz.points.map((text, pi) => `<div class="cz-point">${czPointHtml(c.cz, pi)}</div>`).join("")}
      </div>
      ${c.cz.checked ? `
        <div class="cz-result ${c.cz.right / c.cz.holes.length >= 0.8 ? "good" : ""}">得分 ${c.cz.right}/${c.cz.holes.length} · ${c.cz.right / c.cz.holes.length >= 0.8 ? uiIcon("celebrate") + " 已记入「记得」" : "已排入「忘了」，明天再来"}</div>
        <div class="modal-actions" style="padding:0 16px;gap:10px">
          <button class="btn-secondary" id="cz-retry" style="flex:1">${uiIcon("review")} 换个词库再来</button>
          <button class="btn-primary" id="cz-back" style="flex:1">返回</button>
        </div>
      ` : `
        <div class="cz-bank">
          ${c.cz.order.map(i => {
            const h = c.cz.holes[i];
            return `<button class="cz-chip ${h.fill ? "used" : ""}" data-hi="${i}">${escapeHTML(h.kw)}</button>`;
          }).join("")}
        </div>
        <div class="modal-actions" style="padding:0 16px;gap:10px">
          <button class="btn-primary" id="cz-check" ${allFilled ? "" : "disabled"}>${uiIcon("checkmark")} 检查答案</button>
        </div>
      `}
      `}
    </div>
  `;

  // v3.44.0：填空退出也要挽留——已填的关键词未提交就丢弃，且不进 SRS（用户白填）
  $("#cz-exit").onclick = () => {
    const filled = c.cz.holes.filter(h => h.fill).length;
    if (!filled) { App.cloze = null; renderMain(); return; }   // 一个字没填 ⇒ 直接退，不打扰
    showQuitGuard({
      body: `已填 ${filled}/${c.cz.holes.length}，提交后才会计入「主观骨架」记忆曲线。`,
      onLeave: () => { App.cloze = null; renderMain(); }
    });
  };
  const backTo = () => { App.cloze = null; renderMain(); };
  const startBtn = $("#cz-start");
  if (startBtn) startBtn.onclick = () => { c.cz.peek = false; renderCloze(); };
  if (c.cz.checked) {
    $("#cz-retry").onclick = () => { c.cz = buildCloze(c.essay); renderCloze(); };
    $("#cz-back").onclick = backTo;
    return;
  }
  // 词库点击 → 填入第一个空位；空位点击 → 退回词库
  $all(".cz-chip", main).forEach(chip => {
    chip.onclick = () => {
      const h = c.cz.holes[+chip.dataset.hi];
      if (h.fill) return;
      const target = c.cz.holes.find(x => !x.fill);
      if (!target) return;
      target.fill = h.kw;
      renderCloze();
    };
  });
  $all(".cz-hole", main).forEach(hole => {
    hole.onclick = () => {
      c.cz.holes[+hole.dataset.hi].fill = null;
      renderCloze();
    };
  });
  const checkBtn = $("#cz-check");
  if (checkBtn) checkBtn.onclick = () => {
    if (!c.cz.holes.every(h => h.fill)) return;
    c.cz.checked = true;
    c.cz.right = c.cz.holes.filter(h => h.fill === h.kw).length;
    // 默写结果直接进主观骨架 SRS：≥80% 记得升级，否则明天再来
    const ns = cid + "/essay";
    if (c.cz.right / c.cz.holes.length >= 0.8) Store.cardRemember(ns, c.essay.stem);
    else Store.cardForget(ns, c.essay.stem);
    Store.incrementDailyTask("write1", 1, dailyQuota().essay);   // 默写也算主观练习量
    renderCloze();
  };
  } catch (e) {
    // 渲染点自愈（v3.59.0）：填空渲染抛错时 App.cloze 残留 ⇒ 卡在填空视图（此前绕过
    // 单点出口就出不去的砖化模式）。清态回首页；错误原样抛出。
    ErrLog.push({ t: Date.now(), type: "error", msg: "renderCloze失败:" + (e && e.message || e) });
    App.cloze = null;
    goHome();
    throw e;
  }
}

// v3.42.0：自评作答草稿（题干即身份，跨换题/进填空/中途退出都保留）。
// 动机：textarea 内容此前只活在 DOM 里，renderEval() 重建 innerHTML 即清零——
// 换一题、进填空、误点退出都会静默丢掉用户已写的答案（主观题答案是本应用最"贵"的用户资产）。
// 草稿是内存态（不落盘）：提交自评后删除该题草稿，其余保留供下次进入时续写。
function saveEvalDraft() {
  if (!App.currentEval) return;
  if (!App.currentEvalDraft) App.currentEvalDraft = {};
  const inp = $("#eval-input");
  const prev = App.currentEvalDraft[App.currentEval.stem] || {};
  App.currentEvalDraft[App.currentEval.stem] = {
    text: inp ? inp.value : (prev.text || ""),
    score: App.currentEvalScore != null ? App.currentEvalScore : (prev.score != null ? prev.score : null)
  };
}

// 自评提交处理（阶段 1-B7 · 从 renderEval 提取）
// 拆的理由：提交分支有防重入锁、XP 映射、成就解锁、草稿清理、推进下一题、末题收尾六段，
// 约 45 行挤在 onclick 里 ⇒ 与「选分/存稿/换题」这些轻量交互混在一起，读主线要跳读。
// 提取后：提交这条「计分主线」独立可审，交互件各自独立。
// ⚠️ 纪律：逻辑与顺序**逐字不动**（A/B 装置 + 自评相关对抗断言为准入判据）。
function evalSubmit(evalList) {
  if (!App.currentEval) return;   // v3.20.1 Q3：防重入——双击会重复发 XP/配额
  if (App.evalSubmitLock) return; // v3.44.0：提交后 currentEval 会推进到下一题（不再为 null）⇒ 需显式提交锁
  if (!App.currentEvalScore) { showToast("请先选一个分数"); return; }
  App.evalSubmitLock = true;
  const xpMap = { 3: 60, 2: 40, 1: 20 };
  const gainedXp = xpMap[App.currentEvalScore] || 0;   // v3.58.0：先存——下方置 null 后再读恒 undefined，toast 恒报 +0
  Store.addXp(gainedXp);
  Store.incrementDailyTask("write1", 1, dailyQuota().essay);   // 动态配额：距考越近要求越多道
  Store.recordWriteDone();
  if (Store.data.stats.writesDone >= 10 && !Store.hasAchievement("write-10")) {
    Store.unlockAchievement("write-10");
  }
  // v3.42.0：已评分的题清草稿（未评分的保留，下次进来可续写）
  if (App.currentEvalDraft) delete App.currentEvalDraft[App.currentEval.stem];
  // v3.44.0：提交后推进到**下一道未自评**的题——此前提交即终止整场，
  // 列表里其余题（按钮写着「📝 换一题（1/11）」）在本次会话中根本不可达：
  // 11 题要开 11 次会话、第 1 题被反复重评。
  if (!App.currentEvalDone) App.currentEvalDone = {};
  App.currentEvalDone[App.currentEval.stem] = true;
  const next = evalList.find(x => !App.currentEvalDone[x.stem]);
  if (next) {
    App.currentEval = next;
    App.currentEvalIdx = evalList.indexOf(next);
    App.currentEvalScore = null;
    App.evalSubmitLock = false;
    renderEval();
    const left = evalList.filter(x => !App.currentEvalDone[x.stem]).length;
    showToast(`+${gainedXp} XP 已记入，继续下一题（剩 ${left} 道待评）`, 2000, "eval");
  } else {
    App.currentEval = null;
    App.currentEvalList = null;
    App.currentEvalDone = null;
    App.evalSubmitLock = false;
    // I13（v3.66.0）：末题提交后 800ms 零反馈（有题分支有 toast、无题分支静默，口径不对称）
    showToast(`+${gainedXp} XP 全部评完`, 2500, "eval");
    setTimeout(() => renderMain(), 800);
  }
}
// ============ v4.0（T-12a）：材料分析题（essay.caseMeta）——UI 接入与判分消费 ============
// ⚠️ **只在题带 caseMeta 时生效**：其余主观题走原路径，渲染结果**逐字不变**（A/B 基线依赖这一点）。
// ⚠️ 分值与采分点**逐字取自 caseMeta**（卷面【踩分点】标注），本层**不推断、不编造**任何分值。
// ⚠️ 判分内核在 src/js/30-case-study.js 的 judgeCaseMeta（纯函数，可单测）。

// 小问/材料区块：材料可折叠（<details>，避免首屏过长）+ 每小问的设问、满分与采分点标签。
// 样式**全部复用既有类**（.eval-section / .answer-display / .keyword-list / .keyword / .eval-template），
// **零新增色值、零新 CSS 类**；窄屏下材料与设问均自然换行，无横向溢出。
function caseMetaSectionHtml(caseMeta) {
  try {
    if (!caseMeta || typeof caseMeta !== "object") return "";
    const subs = Array.isArray(caseMeta.subQuestions) ? caseMeta.subQuestions : [];
    if (!subs.length) return "";
    const material = (typeof caseMeta.material === "string") ? caseMeta.material : "";
    let total = 0;
    const lines = [];
    subs.forEach(function (sub, i) {
      const s = (sub && typeof sub === "object" && !Array.isArray(sub)) ? sub : {};
      const id = escapeHTML(String(s.id != null ? s.id : (i + 1)));
      const ask = escapeHTML(String(s.ask || ""));
      const sc = (typeof s.score === "number" && isFinite(s.score)) ? s.score : 0;
      total += sc;
      const pts = Array.isArray(s.points) ? s.points : [];
      const chips = pts.map(function (p) {
        const key = (p && typeof p.key === "string") ? p.key.trim() : "";
        if (!key) return "";
        const ps = (p && typeof p.score === "number" && isFinite(p.score)) ? p.score : 0;
        // ⚠️ 标签文本**只用 key 原文**（不含分值）⇒ autoCheckKeywords 的命中高亮
        //    与 judgeCaseMeta 的命中判定同源（两者都按 key 子串包含）。
        //    分值放 title（悬停可见），不污染高亮匹配。
        return '<span class="keyword" title="' + escapeHTML("本题该采分点 " + ps + " 分") + '">' + escapeHTML(key) + "</span>";
      }).join("");
      lines.push('          <div class="answer-display" style="margin-top:12px">（' + id + "）" + ask + "　·　满分 " + sc + " 分</div>");
      if (chips) lines.push('          <div class="keyword-list">' + chips + "</div>");
    });
    let out = '\n        <div class="eval-section">\n'
      + '          <p class="eval-section-title">材料分析 · ' + subs.length + " 小问 · 满分 " + total + " 分</p>\n";
    if (material) {
      out += '          <details class="eval-template" style="margin:0 0 12px">\n'
        + "            <summary>材料原文（点开看）</summary>\n"
        + '            <div class="answer-display" style="margin:12px">' + escapeHTML(material) + "</div>\n"
        + "          </details>\n";
    }
    out += lines.join("\n") + "\n        </div>";
    return out;
  } catch (err) {
    return "";   // 渲染失败 ⇒ 不出区块（绝不因附加区块让整个自评视图挂掉）
  }
}

// 材料分析题的「自动估分」分支：按**各小问采分点**算部分分 ⇒ 参考档位。
// ⚠️ 与 C1（关键词估分）**同一口径**：只给参考档位，**自评优先**——用户已选过档位时不覆盖。
// ⚠️ 档位映射复用 28-essay-scoring.js 的 essayScoringBand（实得/满分 ⇒ 0|1|2|3），
//    与 C1 关键词估分**同一套阈值** ⇒ 两条路径永远不会给出互相矛盾的档位。
function caseMetaAutoEstimate(essay, text, main) {
  const hint = $("#eval-auto-hint");
  const r = judgeCaseMeta(essay.caseMeta, text || "");
  // essayScoringBand(got, max)：实得/满分 ⇒ 档位；未命中（got<=0）⇒ 0 = 不给分。
  const band = essayScoringBand(r.score, r.max);
  if (!band) {
    if (hint) hint.innerHTML = "未命中任何采分点（或本题没有采分点）——<b>采分点未命中 ≠ 答错</b>，请对照参考答案自评。";
    return;
  }
  const bands = { 3: "全中", 2: "部分命中", 1: "框架" };
  const detail = r.perSub.map(function (s) {
    const hit = s.hits.map(function (h) { return h.key; }).join("、") || "无";
    return "（" + s.id + "）" + s.got + "/" + s.max + " 分｜命中：" + hit;
  }).join("　");
  if (hint) {
    hint.innerHTML = "采分点命中：" + escapeHTML(detail)
      + "｜合计 " + r.score + "/" + r.max + " 分｜<b>参考档位：" + (bands[band] || "") + "</b>——采分点未命中 ≠ 答错，以你对照标答的判断为准。";
  }
  // 自评优先：用户**没**手动选过档位时，才用参考档位预选（用户选过则一律不覆盖）
  if (App.currentEvalScore == null && band > 0) {
    $all(".score-btn", main).forEach(function (b) {
      if (parseInt(b.dataset.score, 10) === band) b.classList.add("selected");
    });
    App.currentEvalScore = band;
    saveEvalDraft();
  }
}

// 提交时的材料分析题参考分（**只作提示**）：各小问实得/满分 + 合计。
// ⚠️ **绝不改写 App.currentEvalScore** ⇒ 用户自评记录始终优先（自评优先）。
function caseMetaSubmitNote(essay) {
  if (!essay || !essay.caseMeta) return "";
  try {
    const input = $("#eval-input");
    const text = (input && input.value) || "";
    const r = judgeCaseMeta(essay.caseMeta, text);
    if (!r.max) return "";
    const detail = r.perSub.map(function (s) { return "（" + s.id + "）" + s.got + "/" + s.max; }).join("、");
    return "｜材料采分 " + r.score + "/" + r.max + " 分（" + detail + "）";
  } catch (err) {
    return "";
  }
}

function renderEval() {
  const main = mainEl();
  syncTabbar();   // v3.21.0：会话中隐藏底栏
  try {
  const e = App.currentEval;
  const evalList = App.currentEvalList || [e];
  const evalIdx = App.currentEvalIdx || 0;
  // v3.42.0：草稿回填——此前 textarea 无 value 绑定、内容只活在 DOM 里，
  // renderEval() 重建 innerHTML 即清零 ⇒ 换一题/进填空/误退出都会静默丢掉已写的作答。
  const draft = (App.currentEvalDraft && App.currentEvalDraft[e.stem]) || { text: "", score: null };
  App.currentEvalScore = draft.score != null ? draft.score : null;
  main.innerHTML = `
    <div class="eval-view">
      <div class="eval-question">
        <div>${escapeHTML(e.stem)}</div>
        <div style="margin-top:8px;text-align:right">
          <button class="exam-exit" id="eval-cloze" ${buildCloze(e) ? "" : "disabled"} title="${buildCloze(e) ? "" : "这道题的关键词命不中参考答案，直接对照下方答案自评即可"}">${uiIcon("puzzle")} 填空默写此题</button>
          ${buildCloze(e) ? "" : `<div class="btn-why">这道题的关键词命不中参考答案，填空出不了——直接对照下方答案自评即可</div>`}
          ${evalList.length > 1 ? `
            <button class="exam-exit" id="eval-next-q">${uiIcon("pencil")} 换一题（${evalIdx + 1}/${evalList.length}）</button>` : ""}
        </div>
      </div>
      <details class="eval-template">
        <summary>${uiIcon("chalkboard")} 没教材也能答好：通用答题模板（点开看）</summary>
        <div class="eval-tpl-body">
          <p><b>简答三板斧</b>：① 一句话判断/总起 → ② 分点作答，每点 = 原理/史实 + 一句展开 → ③ 可选一句收尾。</p>
          <p><b>论述五步法</b>：① 亮明观点（是什么） ② 定义/背景（为什么重要） ③ 3-5 个分论点，每点"原理 + 展开" ④ 意义/启示 ⑤ 总结升华。</p>
          <p>采分点就是关键词——下方"关键点"标签即阅卷给分点，作答务必落到这些词上。</p>
        </div>
      </details>
      <div class="eval-body">
        <div class="eval-section">
          <p class="eval-section-title">${uiIcon("edit")} 你的答案</p>
          <textarea class="eval-textarea" id="eval-input" placeholder="在这里写出你的答案...">${escapeHTML(draft.text || "")}</textarea>
        </div>
        <div class="eval-section">
          <p class="eval-section-title">${uiIcon("copy")} 参考答案 & 关键点</p>
          <div class="answer-display">${escapeHTML(e.answer)}</div>
          <div class="keyword-list">
            ${(e.keywords || []).map(k => `<span class="keyword">${escapeHTML(k)}</span>`).join("")}
          </div>
        </div>
        ${caseMetaSectionHtml(e.caseMeta)}
        <div class="eval-section">
          <p class="eval-section-title">${uiIcon("countdown")} 自评打分</p>
          <div class="score-options">
            <button class="score-btn" data-score="3">${uiIcon("happy")} 5-6分（全中）</button>
            <button class="score-btn" data-score="2">${uiIcon("typeface")} 3-4分（部分命中）</button>
            <button class="score-btn" data-score="1">${uiIcon("typeface")} 1-2分（框架）</button>
          </div>
          <div class="btn-why" id="eval-auto-hint">写完答案后可点「自动估分」按关键点对照参考档位——<b>关键词未命中 ≠ 答错</b>，最终以你对照标答的判断为准。</div>
          <div class="eval-actions" style="margin-top:8px">
            <button class="btn-secondary" id="eval-auto">${uiIcon("calculator")} 自动估分（按关键点）</button>
          </div>
          <div class="eval-actions">
            <button class="btn-secondary" id="eval-back">${uiIcon("home")} 返回首页</button>
            <button class="btn-primary" id="eval-submit">提交自评</button>
          </div>
        </div>
      </div>
    </div>
  `;

  $all(".score-btn", main).forEach(btn => {
    btn.onclick = () => {
      $all(".score-btn", main).forEach(b => b.classList.remove("selected"));
      btn.classList.add("selected");
      App.currentEvalScore = parseInt(btn.dataset.score);
      saveEvalDraft();
    };
    // v3.42.0：恢复草稿里已选的分数（此前 selectedScore 是闭包变量，重渲染即丢）
    if (App.currentEvalScore != null && parseInt(btn.dataset.score) === App.currentEvalScore) btn.classList.add("selected");
  });

  // ---- 自动估分（v4.0 · B4：把 B3 的 C1 引擎接到主观题自评界面）----
  // ⚠️ 产品立场与既有「采分点自查」一致（15-view-settle.js:465）：**关键词未命中 ≠ 答错**。
  //   ⇒ 自动估分只给「参考档位」，**自评优先**：用户手动选过档位时**不覆盖**。
  // ⚠️ 引擎是纯函数（28-essay-scoring.js），口径与既有 coverageCheck 同源（≥0.8/≥0.5、单字要点不进分母）。
  const autoBtn = $("#eval-auto");
  if (autoBtn) autoBtn.onclick = () => {
    const input = $("#eval-input");
    const text = (input && input.value) || "";
    const hint = $("#eval-auto-hint");
    const r = scoreEssayByKeywords(e, text);
    if (!r.covered) {
      if (hint) hint.innerHTML = "未命中任何关键点（或本题没有关键点）——<b>关键词未命中 ≠ 答错</b>，请对照参考答案自评。";
      return;
    }
    const bands = { 3: "5-6分（全中）", 2: "3-4分（部分命中）", 1: "1-2分（框架）" };
    const missed = (e.keywords || []).filter(k => r.hits.indexOf(k) < 0);
    if (hint) {
      hint.innerHTML = "命中 " + r.hits.length + "/" + r.total + "：" + (escapeHTML(r.hits.join("、")) || "无")
        + "｜未命中：" + (escapeHTML(missed.join("、")) || "无")
        + "｜<b>参考档位：" + (bands[r.score] || "") + "</b>——关键词未命中 ≠ 答错，以你对照标答的判断为准。";
    }
    // 自评优先：用户**没**手动选过档位时，才用参考档位预选（用户选过则一律不覆盖）
    if (App.currentEvalScore == null && r.score > 0) {
      $all(".score-btn", main).forEach(b => {
        if (parseInt(b.dataset.score, 10) === r.score) b.classList.add("selected");
      });
      App.currentEvalScore = r.score;
      saveEvalDraft();
    }
  };

  $("#eval-back").onclick = () => { saveEvalDraft(); goHome(); };   // v3.42.0：草稿保留——误点退出不丢稿
  $("#eval-cloze").onclick = () => {
    saveEvalDraft();                    // v3.42.0：进填空前先存稿（DOM 即将被重建）
    const cz = buildCloze(e);
    if (!cz) { showToast("这道题关键词命不中答案，直接对照参考答案自评即可"); return; }
    App.cloze = { essay: e, cz };
    renderMain();
  };
  const nextQ = $("#eval-next-q");
  if (nextQ) nextQ.onclick = () => {
    saveEvalDraft();                    // v3.42.0：换题前先存旧题草稿
    App.currentEvalIdx = (evalIdx + 1) % evalList.length;
    App.currentEval = evalList[App.currentEvalIdx];
    renderEval();
  };
  $("#eval-submit").onclick = () => evalSubmit(evalList);

  // 关键词自动检测
  setTimeout(autoCheckKeywords, 300);
  } catch (e) {
    // 渲染点自愈（v3.59.0）：自评渲染抛错时 currentEval 族残留 ⇒ 卡死在自评视图
    // （草稿字典保留——它是内存态用户资产，非残状态）。清态回首页；错误原样抛出。
    ErrLog.push({ t: Date.now(), type: "error", msg: "renderEval失败:" + (e && e.message || e) });
    App.currentEval = null; App.currentEvalList = null; App.currentEvalDone = null; App.evalSubmitLock = false;
    goHome();
    throw e;
  }
}

function autoCheckKeywords() {
  const input = $("#eval-input");
  const keywordEls = $all(".keyword");
  if (!input || !keywordEls.length) return;
  input.addEventListener("input", () => {
    const text = input.value.toLowerCase();
    keywordEls.forEach(el => {
      const kw = el.textContent.toLowerCase();
      if (text.includes(kw)) {
        el.classList.add("found");
        el.classList.remove("missing");
      } else {
        el.classList.remove("found");
        el.classList.add("missing");
      }
    });
    // v3.42.0：输入即存草稿——换题/进填空/误退出都不丢已写的答案
    if (App.currentEval && App.currentEvalDraft) {
      const prev = App.currentEvalDraft[App.currentEval.stem] || {};
      App.currentEvalDraft[App.currentEval.stem] = {
        text: input.value,
        score: prev.score != null ? prev.score : null
      };
    }
  });
}
