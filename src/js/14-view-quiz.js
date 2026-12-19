// ============ 冲刺模式倒计时 ============
function startExamTimer() {
  stopExamTimer();
  App.examTimer = setInterval(() => {
    const q = App.currentQuiz;
    if (!q || (q.mode !== "exam" && q.mode !== "full")) { stopExamTimer(); return; }
    const left = Math.max(0, q.deadline - Clock.now());
    const el = $("#exam-timer");
    if (el) {
      const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
      el.textContent = `${m}:${String(s).padStart(2, "0")}`;
      el.style.color = left < 5 * 60 * 1000 ? "var(--theme-danger)" : "";
    }
    if (left <= 0) {
      stopExamTimer();
      showToast("时间到，自动交卷");
      if (q.mode === "full") finishFullExam();   // 整卷模考到期：未自评的主观题按 0 分
      else finishExam();
    }
  }, 1000);
}
function stopExamTimer() {
  if (App.examTimer) { clearInterval(App.examTimer); App.examTimer = null; }
}

// v3.87.0：结算时**定格**顶栏倒计时。
//   ⚠️ 结算弹层弹出时顶栏会被重绘 ⇒ 模板里的初始值（冲刺 45:00 / 整卷 180:00）会重新显示，
//   而用户仍能在弹层上方看到它 ⇒ 看起来像「时间还剩很多」。停表后必须再定格一次实际剩余。
//   ⚠️ 不用「模板现算剩余时间」——A/B 快照要确定性（Clock.now() 会让基线不稳定）。
function freezeExamTimer(q) {
  const el = $("#exam-timer");
  if (!el || !q || !q.deadline) return;
  const left = Math.max(0, q.deadline - Clock.now());
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  el.textContent = m + ":" + String(s).padStart(2, "0");
}

// ============ 答题视图 ============
// ============ 答题视图模板片段（阶段 1-B2 · 从 renderQuiz 提取）============
// 拆的理由：renderQuiz 140 代码行里，约 60 行是**纯模板字符串**（反馈条 / 题干区 / 选项区），
// 与「会话状态」「事件挂载」两类逻辑交织在同一函数里 ⇒ 想改任何一处都得通读全函数。
// 提取为具名纯函数后：模板可单独审阅、单独对比；状态逻辑不再被模板淹没。
// ⚠️ 纪律：模板内容**逐字不动**（A/B 装置 11 视图逐字比对为准入判据）。

// 反馈条（已答态）：判分图标/标题/副文/解析/存疑按钮 + 下一题按钮
// ⚠️ 返回值**以换行开头**（与原内联 footerHtml 变量同构）：原模板在 footer 前有一行空行，
//   那是 footerHtml 以 \n 开头造成的 ⇒ 这里必须保留该前导换行，否则少一行空白。
function quizFooterHtml(q, question, fb, isLast) {
  return `
      <div class="quiz-footer answered ${fb.cls}">
        <div class="fb-head">
          <span class="fb-icon">${fb.icon}</span>
          <div class="fb-head-text">
            <div class="fb-title">${fb.title}</div>
            ${fb.sub || ""}
            ${fb.note || ""}
            ${fb.flag ? flagBtnHtml(question) : ""}
          </div>
        </div>
        ${fb.body || ""}
        ${isLast ? "" : `<button class="btn-primary" id="quiz-next">下一题 →</button>`}
      </div>`;
}

// 反馈条（未答态）：仅一个提交按钮（文案随模式变化：练习=提交答案 / 冲刺=下一题或交卷）
// ⚠️ 返回值以换行开头（同 quizFooterHtml）。
function quizSubmitFooterHtml(q, examLike) {
  return `
      <div class="quiz-footer">
        <button class="btn-primary" id="quiz-submit" disabled>${examLike ? (q.index < q.questions.length - 1 ? "下一题" : q.mode === "full" ? "进入主观题 →" : "交卷") : "提交答案"}</button>
      </div>`;
}

// 题干区：难度标签 + 课程标签 + 无答案提示 + 题干正文（空括号转 span）
// ⚠️ 返回值**不以换行开头**（直接以 <div> 开头）——调用点那行自带缩进，
//   若此处再带前导换行 ⇒ 渲染结果多出一行空白（A/B 装置判红实测过）。
function quizStemHtml(q, question, examLike) {
  return `<div>
        <div class="quiz-difficulty">${q.mode === "exam" ? uiIcon("pencil") + " 模拟卷 · 交卷统一判分" : q.mode === "full" ? uiIcon("exam") + " 整卷模考 · 客观部分，交完进主观题" : ""}${!examLike && question._course ? `<span class="quiz-course-tag">${uiIcon("book")} ${escapeHTML(COURSES[question._course].name)}</span>` : ""}${!examLike ? Store.diffBadge(question._course || App.currentCourse, question) : ""}${
          !examLike && !question.ans && !isClozeMultiQuestion(question) ? '<span class="quiz-noans">参考答案待录入</span>' : ""
        }</div>
        <div class="quiz-stem">${(() => {
          // v4.0.6：多空题（整篇 N 空）—— 题干里的 `__N__` 占位换成**下拉控件**（逐空作答）。
          //   ⚠️ 既有单空填空题（fillBlank:true）不走本分支 ⇒ 渲染逐字不变。
          if (isClozeMultiQuestion(question)) return clozeMultiStemHtml(q, question);
          let h = escapeHTML(question.stem).replace(/（\s*）/g, m => `<span class="stem-paren">${m}</span>`);
          // v3.84.0：匹配题（新题型）的题干是**结构化多行文本**（题型说明 / 文章排布 / 各段全文）
          //   ⇒ 换行必须保留，否则被 HTML 折叠成一整块连续文字，完全不可读（截图实测）。
          //   ⚠️ 只对匹配题生效 ⇒ 单选/多选题干渲染逐字不变（A/B 基线不漂）。
          if (question.match === true) h = h.replace(/\n/g, '<br>');
          // v3.97.0：**填空选词**（00504 新题型）—— 题干里的挖空 `______` 要醒目，
          //   否则用户看不出这是「填空」还是「题干里本来就有的下划线」。
          if (question.fillBlank === true) h = h.replace(/_{3,}|＿{2,}/g, '<span class="stem-blank">______</span>');
          return h;
        })()}</div>
      </div>`;
}

// v3.97.0：填空选词题的**正确答案文本**（选项形如 'A. 卢浮宫' ⇒ 取字母后的正文）
//   ⚠️ 填空题只显示字母（「正确答案 B」）对用户毫无意义——他要的是「填的是哪个词」。
function ansWordOf(question) {
  const letter = String((question && question.ans) || "").charAt(0);
  const opts = (question && question.opts) || [];
  for (const o of opts) {
    const s = String(o);
    if (s.charAt(0) === letter) return s.replace(/^[A-H][.、．]\s*/, "").trim();
  }
  return letter;
}

// 选项区：逐选项渲染 + 状态类名（correct/pending/wrong/selected/disabled）
// ⚠️ 同上：返回值不以换行开头。
// v3.83.0：多选题判分 —— **全对得分**（漏选/错选均不得分；考研政治标准口径）。
//   单选走 === 路径（逐字不变）；多选比较**排序后的字母集合**（用户选择顺序无关）。
function lettersEq(a, b) {
  // v3.95.0：字母表 **[A-H]**（原 [A-D]）——导入卷放开到 5~8 选项后，多选题的答案
  //   可能含 E~H（如「AC」「AE」）。旧口径只保留 A~D ⇒ 「AE」被归一成「A」⇒
  //   用户只选 A 也会被判为**答对**（实测 lettersEq('AE','A') === true）⇒ 判分失真。
  const norm = s => String(s == null ? "" : s).split("").filter(c => /[A-H]/.test(c)).sort().join("");
  return norm(a) === norm(b);
}

// v3.84.0：匹配题（新题型）选项的**摘要化**——排序题的选项是一整段文章，
//   直接渲染会让 7~8 个选项各占几百像素（实测每个 256px 高）⇒ 页面长到没法用。
//   ⇒ 选项只显示**首句**，全文在**题干**里（题干含【A段】…【H段】全文）⇒ 读题干、选项只作选择。
function matchOptionText(opt) {
  let t = String(opt || "").substring(3).trim();
  const stop = t.search(/[.。!?！？]\s/);
  if (stop > 24) t = t.slice(0, stop + 1) + ' …';
  else if (t.length > 90) t = t.slice(0, 90) + ' …';
  return t;
}

function quizOptionsHtml(q, question) {
  const multi = question.multi === true;
  const selLetters = multi ? String(q.selected || "").split("") : [];
  const ansLetters = multi ? String(question.ans || "").split("") : [];
  return `<div class="quiz-options">
        ${question.opts.map((opt, i) => {
          const letter = opt[0];
          let cls = "quiz-option";
          if (q.answered) {
            if (multi) {
              // 多选：正确项全标绿，选错的标红（未选但正确的项也算"漏选"，同样标绿提示）
              if (ansLetters.indexOf(letter) >= 0) cls += " correct";
              else if (selLetters.indexOf(letter) >= 0) cls += " wrong";
            } else {
              if (question.ans && letter === question.ans) cls += " correct";
              else if (!question.ans && q.selected === letter) cls += " pending";
              else if (q.selected === letter) cls += " wrong";
            }
            cls += " disabled";
          } else if (multi) {
            if (selLetters.indexOf(letter) >= 0) cls += " selected";
          } else if (q.selected === letter) {
            cls += " selected";
          }
          return `
            <button class="${cls}" data-ans="${letter}">
              <span class="option-letter"><span class="option-letter-text">${letter}</span></span>
              <span class="option-text">${escapeHTML(question.match === true ? matchOptionText(opt) : optBody(opt))}</span>
            </button>
          `;
        }).join("")}
      </div>`;
}
// ============ v4.0.6：多空题（整篇 N 空）—— 作答 UI ============
// 【定位】形态③：一整篇短文 + N 个空（考研英语完形 = 20 空）⇒ 逐空作答后**一次提交**，
//   按命中空数给**部分分**（0.5 分/空）。与形态①（单空单选式）、形态②（多空纯判分）并存。
// 【契约】题目对象：{ type:"clozeMulti", stem:"<整篇原文，含 __1__..__20__>",
//   blanks:[{key,accept,opts,score}], score:10 }；作答值 = **对象** { [key]: 值 }。
// 【为什么用下拉而不是输入框】真题是 4 选 1；且 accept 同时含**字母与选项正文**⇒ 提交字母即可命中，
//   用户不必手打单词（打错字 ⇒ 判错 ⇒ 假阴性）。
//   ⚠️ 选项**不打乱**：打乱会打乱「字母 ↔ accept」的对应关系（accept 里存的是原卷字母）。
// 【样式纪律】不新增 CSS 类/色值：复用既有 .stem-blank（挖空占位样式）与主题令牌。

// 多空题的题干渲染：`__N__` 占位 → 该空自己的下拉控件（选项来自该空 opts）。
function clozeMultiStemHtml(q, question) {
  const blanks = (question && Array.isArray(question.blanks)) ? question.blanks : [];
  const byKey = {};
  blanks.forEach(b => { if (b && b.key !== null && b.key !== undefined) byKey[String(b.key)] = b; });
  const answered = (q && q.selected && typeof q.selected === "object" && !Array.isArray(q.selected)) ? q.selected : {};
  const locked = (q && q.answered) ? " disabled" : "";
  // 单空的下拉控件（题干内嵌用；fallback 用）
  function selHtml(b, key, cur) {
    const opts = Array.isArray(b.opts) ? b.opts : [];
    let inner = '<option value="">—</option>';
    opts.forEach(function (o) {
      const t = String(o);
      const mm = t.match(/^\s*([A-H])[.、．)）:：]?\s*/);
      // 提交值 = 字母（无字母前缀则用整条文本）⇒ 与 accept 里的「字母/正文」对得上
      const val = mm ? mm[1] : t.trim();
      const sel = (cur && cur === val) ? " selected" : "";
      inner += '<option value="' + escapeHTML(val) + '"' + sel + ">" + escapeHTML(t) + "</option>";
    });
    // v4.0.7：追加**人工标注的同义写法**（accept[2..]）⇒ 用户可**直接点选**，不必手打单词。
    //   ⚠️ 必需：作答控件是下拉（只能选原卷候选）⇒ 不把近义词加进选项，标注就**永远命中不了**
    //   （实测过图：填近义词仍判错 ⇒ 9.5/10）。选项文字带「（同义写法）」⇒ 用户一眼知它不是原卷选项。
    const syns = (Array.isArray(b.accept) ? b.accept.slice(2) : []);
    syns.forEach(s => {
      const t = String(s || "").trim();
      if (!t) return;
      const sel = (cur && cur === t) ? " selected" : "";
      inner += '<option value="' + escapeHTML(t) + '"' + sel + ">" + escapeHTML(t) + "（同义写法）</option>";
    });
    // max-width:100% ⇒ 窄屏（320/390px）零横向溢出（长选项在框内截断）
    return '<select class="stem-blank" data-blank="' + escapeHTML(key) + '"' + locked
      + ' style="max-width:100%;font-size:calc(13px*var(--fz,1))">' + inner + "</select>";
  }
  let h = escapeHTML(question.stem || "");
  // 整篇文章的换行必须保留（否则被 HTML 折叠成一整块连续文字，完全不可读）
  h = h.replace(/\r?\n/g, "<br>");
  let matched = 0;
  h = h.replace(/__(\d+)__/g, function (m, n) {
    const b = byKey[n];
    if (!b) return m;   // 没有对应空 ⇒ 原样保留（不吞占位、不静默丢内容）
    matched++;
    const cur = (answered[n] === null || answered[n] === undefined) ? "" : String(answered[n]);
    return selHtml(b, n, cur);
  });
  // 兜底：题干占位与 blanks 对不上（数据格式意外）⇒ 文末补一份逐空下拉，
  //   保证用户**永远能作答**（否则提交按钮永远禁用 ⇒ 卡死在这一题出不去）。
  if (!matched && blanks.length) {
    h += "<br>" + blanks.map(function (b, i) {
      const key = String((b && b.key !== null && b.key !== undefined) ? b.key : (i + 1));
      const cur = (answered[key] === null || answered[key] === undefined) ? "" : String(answered[key]);
      return selHtml(b || {}, key, cur);
    }).join(" ");
  }
  return h;
}

// 多空题：是否**每一空都已作答**（决定「提交答案」按钮的可点状态）。
// ⚠️ v4.0.6 修**卡死缺陷**：某空若**没有可选选项**（opts 为空/畸形数据），用户永远填不了它
//   ⇒ 若仍要求「每空都作答」，提交按钮会**永久 disabled** ⇒ 用户卡在这一题出不去（只能退出）。
//   ⇒ 口径改为：**有选项的空必须作答**；无选项的空**跳过**（该空按未答判错，但不阻塞提交）。
function clozeMultiAllAnswered(question, answers) {
  const blanks = (question && Array.isArray(question.blanks)) ? question.blanks : [];
  if (!blanks.length) return true;   // 畸形题（无空）⇒ 不卡死提交按钮
  const a = (answers && typeof answers === "object" && !Array.isArray(answers)) ? answers : {};
  for (const b of blanks) {
    const k = String((b && b.key !== null && b.key !== undefined) ? b.key : "");
    const hasOpts = !!(b && Array.isArray(b.opts) && b.opts.length);
    if (hasOpts && !a[k]) return false;
  }
  return true;
}

// 多空题的判分反馈条：**逐空对错** + **本篇得分/满分**（0.5 分粒度）。
function clozeMultiFeedback(question, answers) {
  const sc = clozeBlankScore(question, answers);
  const full = questionScore(question, (question && question._course) || App.currentCourse);
  const got = Math.min(sc.score, full);
  // 逐空明细：**行内流式**排版（不是 20 个块级 div）⇒ 窄屏只占几行、不撑高底部反馈槽。
  const lines = sc.perBlank.map(function (p) {
    const txt = p.ok
      ? ("第" + p.key + "空 ✓")
      : ("第" + p.key + "空 ✗（你选 " + (p.got || "未选") + "，正确 " + (p.want || "—") + "）");
    return '<span style="color:' + (p.ok ? "var(--theme-success)" : "var(--theme-danger)") + '">' + escapeHTML(txt) + "</span>";
  }).join("　");
  const perBlankScore = (question && Array.isArray(question.blanks) && question.blanks[0] && typeof question.blanks[0].score === "number")
    ? question.blanks[0].score : 0;
  // v4.0.9（T-25）：整篇多空题的 `hint` = **真题校注 + 20 条逐空解析**
  //   （此前整篇多空题只产 stem/blanks/score ⇒ `hint` 恒为 undefined ⇒ 反馈条里**从无解析**）
  const hint = question.hint || "";
  // ⚠️ 解析文本很长（20 空逐空解析 ≈ 数千字）⇒ 必须走既有 .fb-hint（max-height:34vh + 内部滚动）
  //   ⇒ 不会撑破底部固定槽位、也不会把「下一题」按钮顶出屏外。
  const hintHtml = hint ? '<div class="fb-hint">' + escapeHTML(hint) + "</div>" : "";
  return {
    cls: sc.correct ? "fb-correct" : "fb-wrong",
    icon: sc.correct ? FB_ICONS.ok : FB_ICONS.no,
    title: sc.correct ? "全对！" : "部分正确",
    sub: '<div class="fb-sub">本篇得分 <strong class="s">' + (Math.round(got * 10) / 10) + "/" + (Math.round(full * 10) / 10)
      + "</strong> 分 · 命中 " + sc.okCount + "/" + sc.blankCount + " 空"
      + (perBlankScore ? "（每空 " + perBlankScore + " 分）" : "") + "</div>",
    note: "",
    // 逐空明细 + 解析（v4.0.9：解析接进 body —— 此前 hintHtml 算了却没用 ⇒ 解析从不显示）
    // ⚠️ 顺序：**先逐空明细、后解析** ⇒ 用户先看到「哪几空错了」，再往下翻解析。
    body: (lines ? '<div class="fb-hint">' + lines + "</div>" : "") + hintHtml,
    flag: !sc.correct
  };
}
function renderQuiz() {
  const main = mainEl();
  const q = App.currentQuiz;
  syncTabbar();   // v3.21.0：会话中隐藏底栏
  const question = q.questions[q.index];
  const progress = Math.round((q.index / q.questions.length) * 100);
  const user = Store.data.user;
  const examLike = q.mode === "exam" || q.mode === "full";

  // 做题速度计时（v3.13.0）：仅换题时重置，选项点选重渲染不重置
  if (q._timedIdx !== q.index) {
    App.qStart = Clock.now();
    q._timedIdx = q.index;
  }

  // v3.29.0 D1：判分反馈进驻底部槽位（多邻国式语义条），不再往页面流插反馈卡。
  // 末题判分后无下一题按钮（350ms 自动结算口径不变），反馈条仍完整展示
  const isLast = q.index >= q.questions.length - 1;
  // 渲染点自愈（v3.41.0）：模板求值抛错（畸形数据缺 stem/opts 等）时赋值不会发生，
  // main 保持旧内容而 App.currentQuiz 已被赋值 ⇒ 会话守卫把一次渲染异常放大成全局砖化
  // （底栏隐藏、所有导航失效、刷新后再次砖化且不可自愈）。
  // 此处捕获 → 清会话状态并回首页；错误原样抛出（pageerror 机制继续生效，测试不丢敏感度）。
  let footerHtml, quizHtml;
  try {
  if (q.answered) {
    const fb = renderFeedback(question, q.selected);
    footerHtml = quizFooterHtml(q, question, fb, isLast);
  } else {
    footerHtml = quizSubmitFooterHtml(q, examLike);
  }

    quizHtml = `
    <div class="quiz-view">
      <div class="quiz-progress">
        ${examLike
          ? `<button class="quiz-exit" id="quiz-exit" aria-label="放弃本次（不计分）">${EXIT_X_SVG}</button><div class="progress-bar"><div class="progress-fill" style="width: ${progress}%"></div></div><span class="progress-text">${examLike && q.mode === "full" ? `客观题 ${q.index + 1}/${q.questions.length}` : `${q.index + 1}/${q.questions.length}`}</span><span class="quiz-hearts" id="exam-timer">${uiIcon("clock")} ${q.mode === "full" ? (App.examMinutes || 150) + ":00" : "45:00"}</span><button class="exam-exit" id="exam-exit">${uiIcon("send")} 交卷</button>`
          // ⚠️ v3.101.0（A2）：普通练习分支**也补上题号**——原先只有整卷模考分支有「客观题 N/M」，
          //   练习模式下用户看不到「第几题/还剩几题」，顶部只剩一条无语义进度条。
          //   样式沿用既有 .progress-text（exam 分支已在用）⇒ 不新增 CSS、不动版式。
          : `<button class="quiz-exit" id="quiz-exit" aria-label="退出">${EXIT_X_SVG}</button><div class="progress-bar"><div class="progress-fill" style="width: ${progress}%"></div></div><span class="progress-text">${q.index + 1}/${q.questions.length}</span>${q.combo >= 3 ? `<span class="quiz-combo">${uiIcon("streak")} x${q.combo}</span>` : ""}`}
      </div>
      ${quizStemHtml(q, question, examLike)}
      ${isClozeMultiQuestion(question) ? "" : quizOptionsHtml(q, question)}
      ${footerHtml}
    </div>
  `;
  } catch (e) {
    // ⚠️ v3.77.0（M1 修复）：诊断日志时间戳**刻意保持真实时钟**（与其它 8 处 ErrLog 一致）——
    //   诊断记录的是「真实发生时刻」，不应被注入时钟改写。
    ErrLog.push({ t: Date.now(), type: "error", msg: "renderQuiz失败:" + (e && e.message || e) });
    App.currentQuiz = null; App.currentEval = null; App.cloze = null;
    goHome();
    throw e;
  }
  main.innerHTML = quizHtml;

  // 选项点击（v3.16.0 局部更新）：选中态只切 class + 启用提交按钮，不整屏重渲染
  // （.quiz-option.selected 样式已存在；q.selected 对未答题的渲染影响仅此两处，等价替换）
  $all(".quiz-option", main).forEach(btn => {
    if (btn.classList.contains("disabled")) return;
    btn.onclick = () => {
      if (question.multi === true) {
        // 多选：toggle 字母集合；q.selected 存**排序后的字母串** ⇒ 判分可直接与答案串比较
        const set = new Set(String(q.selected || "").split("").filter(Boolean));
        const L = btn.dataset.ans;
        if (set.has(L)) set.delete(L); else set.add(L);
        q.selected = Array.from(set).sort().join("");
        $all(".quiz-option", main).forEach(b => b.classList.toggle("selected", set.has(b.dataset.ans)));
      } else {
        q.selected = btn.dataset.ans;
        $all(".quiz-option", main).forEach(b => b.classList.toggle("selected", b === btn));
      }
      const sb = $("#quiz-submit");
      if (sb) sb.disabled = !q.selected;   // 单选时 q.selected 必非空 ⇒ 与旧行为等价
    };
  });

  // v4.0.6：多空题的**逐空作答**收集 —— 作答值是**对象** { [key]: 字母 }（存在 q.selected 里，
  //   ⇒ q.answers[index] 也是对象 ⇒ 存档/错题本/结算看到的都是新形态）。
  //   ⚠️ 只有 change 事件改状态（不整屏重渲染）⇒ 与既有单选「点选只切 class」同一节奏。
  if (isClozeMultiQuestion(question)) {
    $all("select[data-blank]", main).forEach(sel => {
      sel.onchange = () => {
        const key = sel.dataset.blank;
        if (!key) return;
        if (!q.selected || typeof q.selected !== "object" || Array.isArray(q.selected)) q.selected = {};
        if (sel.value) q.selected[key] = sel.value; else delete q.selected[key];
        const sb = $("#quiz-submit");
        if (sb) sb.disabled = !clozeMultiAllAnswered(question, q.selected);
      };
    });
  }

  // 存疑标记（v3.12.0）：点击切换，只改按钮内容不重渲染整题（跨科会话按题归属科目记账）
  const flagBtn = $(".quiz-flag-btn", main);
  if (flagBtn) flagBtn.onclick = () => {
    Store.toggleFlag(question._course || App.currentCourse, question.stem);
    const flagged = Store.isFlagged(question._course || App.currentCourse, question.stem);
    flagBtn.classList.toggle("flagged", flagged);
    flagBtn.innerHTML = flagBtnInner(question);
  };

  // 提交（v3.16.0：onclick 无条件挂载——点选改为局部更新后不再经重渲染补挂处理器；
  // 未选中时按钮 disabled，点击事件本身不会触发）
  const submit = $("#quiz-submit");
  if (submit) {
    // v4.0.6：多空题 —— 可提交条件是「每一空都作答」（单选是「选中任一即可交」⇒ 既有分支不变）
    if (isClozeMultiQuestion(question)) submit.disabled = !clozeMultiAllAnswered(question, q.selected);
    else if (q.selected) submit.disabled = false;
    submit.onclick = () => submitAnswer();
  }

  // 下一题（v3.21.0 固定槽位：按钮常驻 .quiz-footer，不再由 showNextBtn 答后追加）
  const next = $("#quiz-next");
  if (next) {
    next.onclick = () => {
      App.currentQuiz.index += 1;
      App.currentQuiz.answered = false;
      App.currentQuiz.selected = null;
      renderQuiz();
      mainEl().scrollTop = 0;   // v3.20.2：换题回顶部，清掉答后滚位残留（否则新题干被截在可视区外）
    };
    // v3.42.0：真实指针护盾（300ms）——「提交答案」与答后「下一题」占**同一矩形**
    // （桌面端两态槽高均 160px、按钮居中，实测 rect 完全一致），双击的第二下正好落在
    // 「下一题」上 ⇒ 刚答那题的判分条与解析从未显示，而题目已计入统计 ⇒ 学习闭环被吞。
    // 用 pointer-events:none（而非 disabled）拦这一下：pointer-events 只挡**真实指针事件**，
    // 程序化 click() 与键盘 Enter 仍能触发（键盘路径另在 keydown 处理器里显式守防抖窗）。
    if (q.lockUntil) {
      next.style.pointerEvents = "none";
      setTimeout(() => { if (next.isConnected) next.style.pointerEvents = ""; }, Math.max(0, q.lockUntil - Clock.now()));
    }
  }

  // 冲刺模式手动交卷
  const examExit = $("#exam-exit");
  if (examExit) examExit.onclick = () => {
    if (q.mode === "full" && q.phase === "mc") {
      if (confirm("交客观部分，进入主观题自评？未作答的题按答错计。")) startEssayPhase();
    } else if (q.mode === "full") {
      if (confirm("结束考试？未自评的主观题按 0 分计。")) finishFullExam();
    } else {
      if (confirm("确认交卷？未作答的题按答错计。")) finishExam();
    }
  };

  // 中途退出（v3.29.0 D5）：原生 confirm 改挽留弹层——留下是主题色大按钮、
  // 离开是弱化文字链（不对称设计）；最终出口走 exitSession() 回来源视图（v3.44.0）。
  // I2（v3.64.0）：限时类会话（冲刺/整卷/模拟卷）此前顶栏只有「📤 交卷」——唯一出口
  // 是 confirm 交卷后写永久成绩，被 45/150 分钟绑架或留 0 分脏成绩二选一。✕ 语义 =
  // 中断会话（V4 图标口径）：放弃整场不落任何记录（成绩单/错题本/节点星标全部写入
  // 集中在 finishExam，放弃路径跳过它即零落盘），确认文案如实写明后果。
  const quizExit = $("#quiz-exit");
  if (quizExit) quizExit.onclick = () => {
    if (examLike) {
      showQuitGuard({
        body: "现在放弃的话，本次作答全部作废：成绩不会记录，答错的题也不会收进错题本。",
        stayText: uiIcon("strong") + " 继续作答",
        leaveText: uiIcon("exit") + " 放弃本次（不计分）",
        onLeave: () => { stopExamTimer(); exitSession(); }
      });
    } else {
      showQuitGuard();
    }
  };

  // 已答完：非末题的「下一题」已在固定槽位渲染；末题稍留反馈展示时间再结算，不做人为等待
  scheduleSettle();   // v3.44.0：延时结算统一走调度器（挽留层可挂起它，见 scheduleSettle 注释）
}

// 末题延时结算调度（v3.44.0 抽出）：渲染时调度；挽留层打开时**挂起**（避免结算弹层与挽留层
// 叠加——两层同框时新会话会被旧弹层盖住，用户以为"点了没反应"）；「继续努力」后重新计时。
function scheduleSettle() {
  if (App.pendingSettle) { clearTimeout(App.pendingSettle); App.pendingSettle = null; }
  const q = App.currentQuiz;
  if (!q || !q.answered || q.index < q.questions.length - 1) return;
  App.pendingSettle = setTimeout(() => {
    App.pendingSettle = null;
    if (q.mode === "drill") finishDrill(); else showResult();
  }, 350);
}

// showNextBtn 已删除（v3.21.0 固定槽位）：「下一题」常驻 .quiz-footer（sticky 钉底），
// 不再答后追加 + 滚到底——反馈多长按钮都不动，v3.20.2/3 的按钮可视性问题从根上消失

// 退出挽留弹层（v3.29.0 D5，对标多邻国「等等，先别走！」不对称设计）：
// 主按钮=留下（主题色实底大按钮），文字链=离开（语义红弱化项）。
// 弹层只是确认层，最终出口仍走 goHome() 单一原则；Esc/遮罩不关闭，与多邻国一致
function showQuitGuard(opts = {}) {
  const old = document.getElementById("quit-guard");
  if (old) closeModal(old);   // 阶段 2：走 closeModal 以解绑 document 监听
  // v3.44.0：打开挽留层时挂起待定结算（末题 350ms 延时交卷）——
  // 否则结算弹层会盖上来与挽留层叠加，两层语义互相矛盾。
  if (App.pendingSettle) { clearTimeout(App.pendingSettle); App.pendingSettle = null; App.settleSuspended = true; }
  // ⚠️ esc: "ignore" —— 挽留层**刻意**不响应 Esc（多邻国「等等，先别走！」口径：
  //   Esc/遮罩不关闭，只有点「💪 继续努力」或「🚪 退出」两个出口）。
  //   这里显式声明而非依赖默认值，是为了让「不响应 Esc」成为**可读的契约**而不是隐含行为。
  const titleId = uniqueModalId("quit-guard-title");
  const ov = createModal({ id: "quit-guard", labelledby: titleId, esc: "ignore" });
  const body = opts.body || "现在离开的话，本次练习就结束了；已答题目仍会计入统计。";
  ov.innerHTML = `
    <div class="modal-sheet quit-sheet">
      <div class="quit-title" id="${titleId}">${uiIcon("sad")} 等等，先别走！</div>
      <div class="quit-body">${escapeHTML(body)}</div>
      <button class="btn-primary" id="quit-stay">${opts.stayText || (uiIcon("strong") + " 继续努力")}</button>
      <button class="quit-leave" id="quit-leave">${opts.leaveText || (uiIcon("exit") + " 退出")}</button>
    </div>`;
  mountModal(ov);   // P3-4（v3.60.0）：走统一挂载——TD-24 焦点移入契约此前对挽留层不生效（裸 appendChild 绕过）
  $("#quit-stay").onclick = () => {
    closeModal(ov);
    if (App.settleSuspended) { App.settleSuspended = false; scheduleSettle(); }   // v3.44.0：继续努力 ⇒ 恢复被挂起的结算
  };
  // v3.44.0：退出回到**进入会话前的视图**（此前一律落回地图首页，"学情→重练→退出"被打断）
  $("#quit-leave").onclick = () => { closeModal(ov); (opts.onLeave || exitSession)(); };
}

// 做题速度单题计时上限（秒）：防挂机/切屏把单题时间撑爆（v3.13.0）
const Q_TIME_CAP = 300;

function submitAnswer() {
  const q = App.currentQuiz;
  const question = q.questions[q.index];
  // v3.42.0：提交护盾窗（300ms）——「提交答案」与答后出现的「下一题 →」渲染在同一个
  // sticky 槽位、**同一矩形**（桌面端两态槽高均 160px、按钮居中，实测 rect 完全一致），
  // 双击的第二下正好落在「下一题」上 ⇒ 刚答那题的判分条与解析（hint）从未显示，
  // 而题目已计入统计 ⇒ 学习闭环被吞。
  // 护盾只作用于**真实指针事件**（renderQuiz 里用 pointer-events:none 挡），
  // 程序化 click() 与键盘 Enter 各自另设判定，避免误伤正常推进。
  q.lockUntil = Clock.now() + 300;

  // 做题速度打点（v3.13.0）：每题渲染即计时，提交即结算；全部单选模式共用此唯一提交口
  const qSec = App.qStart != null ? Math.min(Q_TIME_CAP, Math.max(0, Math.round((Clock.now() - App.qStart) / 1000))) : null;
  App.qStart = null;
  if (qSec != null) Store.logSpeed(qSec);

  // v4.0.6：多空题（整篇 N 空）—— **独立提交分支**（既有单选/多选/匹配/单空路径一字不改）。
  //   ⚠️ 位置在「模考分支」之前 ⇒ 多空题在练习/模考/整卷三种模式下都走这一条。
  if (isClozeMultiQuestion(question)) { submitClozeMulti(q, question, q.selected); return; }

  // 冲刺/整卷模考：不判分不反馈，记录选择直接前进；答错的题记入错题本
  if (q.mode === "exam" || q.mode === "full") {
    const qcid = question._course || App.currentCourse;
    // v3.83.0：多选题判分用**字母集合相等**（全对得分）；单选路径逐字不变
    const isOk = question.ans
      ? (question.multi === true ? lettersEq(q.selected, question.ans) : q.selected === question.ans)
      : false;
    q.answers[q.index] = q.selected;
    Store.recordAnswer(qcid, question, question.ans && isOk);   // v3.25.0 实测难度数据源（模考也累计）
    if (question.ans && !isOk) {
      Store.addWrong(qcid, question);
    }
    if (question.ans && isOk) {
      q.scoreGain = (q.scoreGain || 0) + questionScore(question, qcid);   // v3.83.0：按体系权重累计得分
      q.correct += 1;
      Store.srsResolveCorrect(qcid, question);   // 模考答对同样入排期（答错上方已 addWrong，两路对称）
      Store.incrementDailyTask("quiz10", 1, dailyQuota().mc);   // v3.27.0：冲刺/整卷的单选作答计入今日配额（此前 S3 的按钮推不动自己的计数器）
    }
    // v3.58.0：模考/整卷作答补记 lifetime 统计与当日练习量（recordCorrect/Wrong）——
    // 此前只记 qStats/错题本/配额，热图与学习报告对冲刺 25 题显示为零，两套计数器打架。
    // 无标准答案的题与练习模式口径一致：不判分不计数。
    if (question.ans) {
      if (isOk) Store.recordCorrect(); else Store.recordWrong();
      checkAchievements();   // v3.58.0：first-win 等成就此前只在 init 检查，首答在模考里要等刷新才弹
    }
    if (!question.ans) q.unscored = (q.unscored || 0) + 1;
    if (q.index < q.questions.length - 1) {
      q.index += 1;
      q.selected = null;
      renderQuiz();
      mainEl().scrollTop = 0;   // v3.20.2：换题回顶部，同 showNextBtn 的滚位残留问题
    } else if (q.mode === "full") {
      startEssayPhase();   // 整卷模考：单选完 → 主观题自评阶段
    } else {
      finishExam();
    }
    return;
  }

  q.answered = true;
  // v4.0（T-16）：练习模式**逐题作答记录**（模考/整卷分支早已记 q.answers，练习模式此前不记
  //   ⇒ 结算层拿不到「哪题选了什么」⇒ 算不出跨题型分项汇总）。
  //   ⚠️ 只**记录**，不参与任何判分/计分逻辑（判分函数与判分口径一律不动）。
  if (!Array.isArray(q.answers)) q.answers = [];
  q.answers[q.index] = q.selected;

  // 源文件未提供标准答案：只记录选择，不判对错、不扣生命、不计入正确率
  if (!question.ans) {
    q.unscored = (q.unscored || 0) + 1;
    // P3-4（v3.62.0）：无答案**末题**同样是"会话做完"——提前清档防僵尸芯片（有答案末题
    // 在下方续答块清；当前库无答案归零属潜伏缺口，导入卷 __import__ 本就不存续答）
    // ⚠️ v3.83.0：App.currentNode 可能为 null（无来源上下文时）⇒ 读 .type 会抛错并中断渲染
    const cnType = App.currentNode ? App.currentNode.type : null;
    if (q.mode === "normal" && (cnType === "knowledge" || cnType === "year")
      && App.currentNode.id !== "__import__" && q.index >= q.questions.length - 1) {
      Store.clearResumeSession(App.currentCourse + "|" + cnType + "|" + App.currentNode.id);
    }
    renderQuiz();
    // v3.98.0：无标准答案 ⇒ 只记录选择，但反馈条照样出现（"已记录你的选择"）
    //   ⇒ 仍走判分动效通道（pending 态）；reduced-motion 偏好下自动不播（见 src/js/23-motion.js）。
    Motion.playQuizFeedback(mainEl(), { state: "pending", selected: q.selected });
    return;
  }

  // v3.83.0：多选题判分用**字母集合相等**（全对得分；漏选/错选均不得分）
  const correct = question.multi === true ? lettersEq(q.selected, question.ans) : q.selected === question.ans;
  const qcid = question._course || App.currentCourse;   // 跨科清到期会话：SRS/错题本/难度统计按题归属科目
  Store.recordAnswer(qcid, question, correct);   // v3.25.0 实测难度数据源：答对也记，错误率要有分母

  if (correct) {
    q.correct += 1;
    // v4.0（T-16）：练习模式**逐题得分**——复用既有分值函数 questionScore（与模考分支同一口径，
    //   不新写分值公式；权重仍由 questionScore 独家决定）。
    //   ⇒ 结算层的跨题型分项汇总（buildSettleTypeSummary）与冲刺卷/整卷模考**完全同源**。
    q.scoreGain = (q.scoreGain || 0) + questionScore(question, qcid);
    q.combo += 1;
    Store.recordCorrect();
    Store.addXp(calcXp(q.combo));
    if (q.combo === 5 || q.combo === 10 || q.combo === 20) {   // v3.32.0 连击里程碑彩蛋
      showToast(`连击 ${q.combo}！${q.combo === 20 ? "登峰造极" : q.combo === 10 ? "势不可挡" : "手感来了"}`);
    }
    if (q.mode !== "drill") Store.incrementDailyTask("quiz10", 1, dailyQuota().mc);   // 动态配额：距考越近目标越高；快刷不计配额
    // SRS 统一答对入口：错题本条目升级 / 复习排期升级 / 首次答对入排期（v3.35.0 三选一分流）。
    // v3.17.0：老错题翻案/毕业计数不再挂题库对象——反馈与结算统一渲染时查 Store
    // （wrongTimes 永久累计，渲染时刻查询值与答题时刻缓存值恒等）。
    // v3.35.1：分流结果记全会话账（毕业/升级/未到期不升级），结算页文案按真实数报
    const srs = Store.srsResolveCorrect(qcid, question);
    if (srs && srs.graduated) q.srsGrad = (q.srsGrad || 0) + 1;
    else if (srs && srs.early) q.srsEarly = (q.srsEarly || 0) + 1;
    else if (srs) q.srsUp = (q.srsUp || 0) + 1;

    // 早鸟/夜猫子
    const h = new Date(Clock.now()).getHours();
    if (!Store.hasAchievement("early-bird") && h >= 6 && h < 8) Store.unlockAchievement("early-bird");
    if (!Store.hasAchievement("night-owl") && (h === 0 || h < 2)) Store.unlockAchievement("night-owl");

    if (!Store.hasAchievement("combo-20") && q.combo >= 20) Store.unlockAchievement("combo-20");
    checkAchievements();   // v3.58.0：first-win/streak 系成就此前只在 init 检查，首答要等下次刷新才弹
  } else {
    q.combo = 0;
    Store.recordWrong();
    Store.addWrong(qcid, question);      // 答错，收进错题本（SRS 明天再见）
  }

  // 按知识点累计正确率（冲刺/错题重刷为跨节点混合，不计入）
  const cnType2 = App.currentNode ? App.currentNode.type : null;
  if ((cnType2 === "knowledge" || cnType2 === "year") && App.currentNode.id !== "__import__") {
    Store.recordNodeAnswer(App.currentCourse, cnType2, App.currentNode.id, correct);
  }

  // 断点续答存档（仅练习模式的知识树/年份节点；答完清档）。
  // v3.15.0 瘦格式：指纹+选项排列（每题 ≤160B），续答时按指纹从 BANK/YEAR_BANK_EXT 重建；
  // 整题数组不再落盘（20 题会话从 ≈4.1KB 降到 <2.5KB，且不再随 hint 增长）。
  if (q.mode === "normal" && (cnType2 === "knowledge" || cnType2 === "year") && App.currentNode.id !== "__import__") {
    const rk = App.currentCourse + "|" + cnType2 + "|" + App.currentNode.id;
    if (q.index >= q.questions.length - 1) {
      // P3-5（v3.61.0）：末题答完**立即清档**——此前存"指向末题"的存档，结算前 350ms 窗口内
      // 退出会留下「重做末题」的僵尸芯片（showResult 随后也会清，这里把窗口关死）。
      // 会话已完整做完，没有任何"下次续答"可言。
      Store.clearResumeSession(rk);
    } else {
      Store.saveResumeSession({
        v: 2,
        key: rk,
        course: App.currentCourse, type: cnType2, id: App.currentNode.id,
        index: q.index + 1,   // 存"下一题"位置，续答不重做已答题（末题分支不会走到这里，无需 min 钳制）
        correct: q.correct, unscored: q.unscored || 0, combo: q.combo, savedAt: Clock.now(),
        items: q.questions.map(qq => {
          const it = { f: Store._qFp(qq.stem) };
          if (qq._order) it.p = qq._order.slice();
          return it;
        })
      });
    }
  }

  renderQuiz();
  renderHeader();
  // v3.98.0：判分反馈时间轴（GSAP 编排）——「选项反馈 → 图标弹入 → 标题 → 副文 → 解析」一条链。
  //   ⚠️ 必须在 renderQuiz() **之后**：renderQuiz 是 innerHTML 全量替换，动画要作用于新节点。
  //   ⚠️ 时间预算 ≤300ms：末题判分后 350ms 就弹结算层（scheduleSettle），超了用户看不到解析。
  //   ⚠️ prefers-reduced-motion: reduce ⇒ 本调用自动降级为「不播」（零 inline 残留）。
  Motion.playQuizFeedback(mainEl(), { state: correct ? "correct" : "wrong", selected: q.selected, combo: q.combo });
}

// v4.0.6：多空题（整篇 N 空）的提交与记账 —— 与既有单选分支**完全并行**的新分支。
//   · 得分：部分分（引擎 clozeBlankScore：Σ 命中空 × blanks[i].score，上限 question.score = 10）。
//   · 事件：**一篇 = 一次作答 = 一条事件**（Store.recordAnswer 写 qStats + question.answered，
//     身份三元组 (cid, qid, qtype) 取题对象自身 ⇒ 20 个空不会各写一条事件）。
//     ⚠️ 多空题**没有 question.ans** ⇒ Store.recordAnswer 的「有标准答案」门控会直接 return
//        ⇒ 这里传一个**只用于记账的代理**（同 stem / 同 qid / 同 qt + 一个 ans 标记），
//        **不改题库对象**（不往题上补 ans 字段）⇒ 事件身份与真实题完全一致。
//   · 错题本 / 复习排期：**多空题不入**（条目形状只有 stem/opts/ans，装不下 20 个空
//        ⇒ 重刷时会退化成「没有选项的题」）。故多空题只记 qStats（难度统计）+ 事件。
//        （顺带：Store.srsResolveCorrect 也因 question.ans 为空而自然不生效 ⇒ 无需额外挡）
function submitClozeMulti(q, question, answers) {
  try {
    const qcid = question._course || App.currentCourse;
    const sc = clozeBlankScore(question, answers);
    const full = questionScore(question, qcid);
    const got = Math.min(sc.score, full);
    const allOk = sc.correct;
    if (!Array.isArray(q.answers)) q.answers = [];
    q.answers[q.index] = (answers && typeof answers === "object") ? answers : {};   // **对象型作答值**
    // 记账代理：字段与真实题同源（stem/qid/qt），只多一个 ans 标记（recordAnswer 的门控要它非空）
    const proxy = { stem: question.stem, ans: "multi", qid: question.qid, qt: question.qt };

    if (q.mode === "exam" || q.mode === "full") {
      // 模考/整卷：不判分不反馈，记录选择直接前进（与既有单选分支同口径）
      Store.recordAnswer(qcid, proxy, allOk);
      // ⚠️ 部分分：**命中就有分**（0.5 分/空）⇒ 19/20 也计 9.5 分（不能只在全对时给分）
      q.scoreGain = (q.scoreGain || 0) + got;
      if (allOk) {
        q.correct += 1;
        Store.incrementDailyTask("quiz10", 1, dailyQuota().mc);
      }
      if (allOk) Store.recordCorrect(); else Store.recordWrong();
      checkAchievements();
      if (q.index < q.questions.length - 1) {
        q.index += 1;
        q.selected = null;
        renderQuiz();
        mainEl().scrollTop = 0;
      } else if (q.mode === "full") {
        startEssayPhase();
      } else {
        finishExam();
      }
      return;
    }

    // 练习模式
    q.answered = true;
    Store.recordAnswer(qcid, proxy, allOk);
    // ⚠️ 部分分：**命中就有分**（0.5 分/空）⇒ 19/20 也计 9.5 分（不能只在全对时给分）
    q.scoreGain = (q.scoreGain || 0) + got;
    if (allOk) {
      q.correct += 1;
      q.combo += 1;
      Store.recordCorrect();
      Store.addXp(calcXp(q.combo));
      if (q.combo === 5 || q.combo === 10 || q.combo === 20) {
        showToast(`连击 ${q.combo}！${q.combo === 20 ? "登峰造极" : q.combo === 10 ? "势不可挡" : "手感来了"}`);
      }
      if (q.mode !== "drill") Store.incrementDailyTask("quiz10", 1, dailyQuota().mc);
    } else {
      q.combo = 0;
      Store.recordWrong();
      // ⚠️ 不入错题本（见函数头注释：条目形状装不下 20 空 ⇒ 重刷会退化成无选项题）
    }

    // 按知识点累计正确率（与既有分支同口径：只有知识树/年份节点计入）
    const cnType = App.currentNode ? App.currentNode.type : null;
    if ((cnType === "knowledge" || cnType === "year") && App.currentNode.id !== "__import__") {
      Store.recordNodeAnswer(App.currentCourse, cnType, App.currentNode.id, allOk);
    }

    // 断点续答存档（仅练习模式的知识树/年份节点；答完清档）——与既有分支同口径
    if (q.mode === "normal" && (cnType === "knowledge" || cnType === "year") && App.currentNode.id !== "__import__") {
      const rk = App.currentCourse + "|" + cnType + "|" + App.currentNode.id;
      if (q.index >= q.questions.length - 1) {
        Store.clearResumeSession(rk);
      } else {
        Store.saveResumeSession({
          v: 2,
          key: rk,
          course: App.currentCourse, type: cnType, id: App.currentNode.id,
          index: q.index + 1,   // 存「下一题」位置（与既有分支同口径）
          correct: q.correct, unscored: q.unscored || 0, combo: q.combo, savedAt: Clock.now(),
          items: q.questions.map(qq => {
            const it = { f: Store._qFp(qq.stem) };
            if (qq._order) it.p = qq._order.slice();
            return it;
          })
        });
      }
    }

    renderQuiz();
    renderHeader();
    // v3.98.0：判分反馈时间轴（与既有分支同口径；多空题没有 .quiz-option ⇒ 选项层动效自然为空转）
    Motion.playQuizFeedback(mainEl(), { state: allOk ? "correct" : "wrong", selected: null, combo: q.combo });
  } catch (e) {
    ErrLog.push({ t: Date.now(), type: "error", msg: "submitClozeMulti失败:" + (e && e.message || e) });
  }
}
function calcXp(combo) {
  const base = 20;
  if (combo >= 10) return 32;
  if (combo >= 7) return 28;
  if (combo >= 4) return 24;
  return base;
}

// 字母 → 选项全文（"B" → "B. 选项内容"），错题回顾/反馈显示用
// 选项正文（剥掉「字母 + 分隔符」前缀）—— v3.94.0：
//   旧实现是 opt.substring(3).trim()（**硬切 3 个字符**）⇒ 只能吃「A. 文本」一种格式，
//   「A、文本」「A 文本」会切掉正文首字；且选项数一旦超过 4 就得另开一条路。
//   现按「字母 + 可选分隔符 + 可选空白」剥离 ⇒ 对现有题库（2280 道全是「A. 文本」）逐字等价。
function optBody(opt) {
  const s = String(opt == null ? "" : opt);
  const m = s.match(/^[A-H]\s*[\.、．]?\s*/);
  return m ? s.slice(m[0].length) : s.substring(3).trim();
}

function optText(question, letter) {
  const o = (question.opts || []).find(o => o.trim().startsWith(letter + ".") || o.trim().startsWith(letter + "．") || o.trim().startsWith(letter + "、"));
  // v3.93.0：字母前缀剥离放宽到 **A-H** —— 新题型（Part B 段落池）选项是 A–G/A–H，
  //   只剥 A-D 会让 E~H 的文本在错题回顾里带着字母前缀（与 A~D 格式不一致）。
  return o ? o.trim().replace(/^[A-H]\s*[\.、．]\s*/, "") : "";
}

// 退出 ✕(答题页顶行左位):复刻多邻国 quit 灰 X 资产路径(20vb);v3.65.0 V7 起色改 currentColor(随 .quiz-exit 令牌)
const EXIT_X_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.62126 0.792893C2.23074 0.402369 1.59757 0.402369 1.20705 0.792893C0.816525 1.18342 0.816525 1.81658 1.20705 2.20711L8.58588 9.58594L0.793137 17.3787C0.402613 17.7692 0.402613 18.4024 0.793137 18.7929C1.18366 19.1834 1.81683 19.1834 2.20735 18.7929L10.0001 11.0002L17.7928 18.7929C18.1834 19.1834 18.8165 19.1834 19.207 18.7929C19.5976 18.4024 19.5976 17.7692 19.207 17.3787L11.4143 9.58594L18.7931 2.20711C19.1837 1.81658 19.1837 1.18342 18.7931 0.792893C18.4026 0.402369 17.7694 0.402369 17.3789 0.792893L10.0001 8.17172L2.62126 0.792893Z" fill="currentColor"/></svg>';   /* v3.65.0 V7：#afafaf 游离改 currentColor，色随 .quiz-exit 的 text-secondary */
// 存疑标记按钮（v3.12.0）：答错/无答案题显示，点击入 Store.qflags，随备份导出、个人页可复制清单
// v3.30.2: 文案改 SVG 图标+文字(多邻国小链接口径);点击后绿色确认态
function flagBtnInner(question) {
  const flagged = Store.isFlagged(question._course || App.currentCourse, question.stem);
  // v3.67.0 V4（规则 2）：按钮行内一律 emoji——SVG 只留判分反馈大图标（.fb-icon）。
  // 存疑标记两处（答题页按钮 / 模考回顾行）统一 🚩/✅ 一对，FLAG_SVG 退役
  return flagged ? uiIcon("checkmark") + " 已存疑" : uiIcon("flag") + " 这题有疑问";
}
function flagBtnHtml(question) {
  return `<button class="quiz-flag-btn${Store.isFlagged(question._course || App.currentCourse, question.stem) ? " flagged" : ""}">${flagBtnInner(question)}</button>`;
}

// 判分条图标（v3.29.1 去廉价感）：粗描 SVG，禁字符/emoji——字符描边粗细不可控、跨 DPI 发虚
const FB_ICONS = {
  /* ✕/✓ 复刻多邻国浅色插画口径:白底圆内粗填充图形;✕ 路径与多邻国资产同源,色 #EA2B2B/#58CC02 */
  ok: '<svg viewBox="0 0 30 30" aria-hidden="true"><path d="M6.5 16l6 6L24.5 8.5" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>',   /* v3.65.0 V7：硬编码绿改 currentColor（色由 .fb-correct .fb-icon 令牌给） */
  no: '<svg viewBox="0 0 30 30" aria-hidden="true"><path fill-rule="evenodd" clip-rule="evenodd" d="M28.5355 8.53553C30.4882 6.58291 30.4882 3.41709 28.5355 1.46447C26.5829 -0.488155 23.4171 -0.488155 21.4645 1.46447L14.9995 7.92942L8.53602 1.46593C6.5834 -0.486691 3.41758 -0.486691 1.46495 1.46593C-0.487667 3.41855 -0.487667 6.58438 1.46495 8.537L7.92844 15.0005L1.46447 21.4645C-0.488155 23.4171 -0.488155 26.5829 1.46447 28.5355C3.41709 30.4882 6.58291 30.4882 8.53553 28.5355L14.9995 22.0716L21.465 28.537C23.4176 30.4896 26.5834 30.4896 28.536 28.537C30.4886 26.5844 30.4886 23.4186 28.536 21.4659L22.0706 15.0005L28.5355 8.53553Z" fill="currentColor"/></svg>',   /* v3.65.0 V7：硬编码红改 currentColor */
  note: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.8"/><path d="M12 8.2h.01M12 11.5V16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>'
};

function renderFeedback(question, selected) {
  // v4.0.6：多空题（整篇 N 空）—— 独立反馈分支（逐空对错 + 本篇得分/满分）。
  //   ⚠️ 既有单选/多选/匹配/单空填空的反馈路径一字不改（多空题走本分支，其余题照旧往下走）。
  if (isClozeMultiQuestion(question)) return clozeMultiFeedback(question, selected);
  // v3.29.0 D1/D2：反馈进驻底部槽位——返回 {cls,icon,title,sub,note,body,flag} 由 renderQuiz 装配。
  // 答错行不再整句回显两段选项全文（选项列表已用红绿标注，字母徽标常驻作对照锚点），
  // 改「你选 A · 正确答案 C」短行，把首屏让给解析（学习闭环的核心内容）。
  // v3.29.1：语义只落在字上（deep 深色标题/强调），行文去 emoji
  const hint = question.hint || "";
  const wt = Store.wrongTimesOf(question._course || App.currentCourse, question);   // v3.17.0 渲染时查询（不再读题库对象上的缓存字段）
  const hintHtml = hint ? `<div class="fb-hint">${escapeHTML(hint)}</div>` : "";
  if (!question.ans) {
    return {
      cls: "fb-pending", icon: FB_ICONS.note,
      title: "已记录你的选择",
      sub: `<div class="fb-sub">你选了 <b>${selected || "未选"}</b> · 本题源文件未提供标准答案，不判对错、不计入正确率。</div>`,
      note: "",
      body: hintHtml,
      flag: true
    };
  }
  // v3.83.0：多选题判分用**字母集合相等**（全对得分）；单选路径逐字不变
  const isOk = question.multi === true ? lettersEq(selected, question.ans) : selected === question.ans;
  if (isOk) {
    return {
      cls: "fb-correct", icon: FB_ICONS.ok,
      title: "答对了！",
      // v3.97.0：填空选词答对时**回显填的那个词**（否则用户不知道填了啥）
      sub: question.fillBlank === true
        ? `<div class="fb-sub">${escapeHTML(ansWordOf(question))}</div>`
        : (wt >= 1 ? `<div class="fb-sub">曾做错 <b>${wt}</b> 次</div>` : ""),
      note: "",
      body: hintHtml,
      flag: false
    };
  }
  return {
    cls: "fb-wrong", icon: FB_ICONS.no,
    title: "答错了",
    sub: question.fillBlank === true
      ? `<div class="fb-sub">你选 <strong class="d">${escapeHTML(selected || "未选")}</strong> · 正确答案 <strong class="s">${escapeHTML(ansWordOf(question))}</strong></div>`
      : (question.multi === true
      ? `<div class="fb-sub">你选 <strong class="d">${escapeHTML(selected || "未选")}</strong> · 正确答案 <strong class="s">${escapeHTML(question.ans)}</strong>（多选需全对方得分）</div>`
      : `<div class="fb-sub">你选 <strong class="d">${escapeHTML(selected || "未选")}</strong> · 正确答案 <strong class="s">${escapeHTML(question.ans)}</strong></div>`),
    note: wt > 1 ? `<div class="fb-note">累计第 <b>${wt}</b> 次做错</div>`
      : wt === 1 ? `<div class="fb-note">已收进错题本 · 明天再见</div>` : "",
    body: hintHtml,
    flag: true
  };
}
