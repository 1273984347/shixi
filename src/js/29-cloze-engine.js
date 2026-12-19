/**
 * 时习 · 填空题判分引擎（v4.0 · B3 批 · W-C 新题型 · C2 独立填空的判分引擎）
 *
 * 【定位】
 *   填空题在本项目里有**两条并存的机制**，本文件只管第一条的**判分**：
 *   ① 独立填空池 BANK_CLOZE / window.BANK_CLOZE_EXT（00504 艺术概论「填空选词」，
 *      题对象形如 { stem, opts: ["A. 克罗齐", ...], ans: "A", fillBlank: true, score: 1 }）
 *      —— 它在 v3.97.0 已经是一等题型（src/js/05-runtime.js 的 getNodeQuestions()
 *      已把单选+多选+匹配+填空合并进答题路径），**本批不需要重做一等化**；
 *      缺的是判分能力：多空题 / 数值题 / 同义词**都没有**，故本文件提供独立引擎，
 *      未来题源侧可直接接入。
 *   ② 主观题挖空（src/js/16-view-essay.js 的 buildCloze(essay)，用 essay.keywords）——
 *      「🧩 填空默写此题」按钮用，**不在本批范围**。
 *
 * 【契约】
 *   顶层暴露**一个**函数（与 Store 同级作用域；构建脚本把 src/js/*.js 拼进同一 <script>）：
 *     judgeCloze(question, answer) → {
 *       correct: boolean,          // 整体是否全对
 *       perBlank: Array,           // 逐空判定结果
 *       detail: string             // 人类可读说明（中文）
 *     }
 *
 *   形态①（现有 98 题，单选式）：
 *     question = { stem, opts: string[], ans: "A", fillBlank: true }
 *     answer   = 选项**字母**（大小写不敏感）或选项**文本**（"克罗齐" / "A. 克罗齐" 都收）
 *     ⇒ 单选式判分，perBlank 恒一项 { key: "", ok, got, want }。
 *
 *   形态②（多空 · 新）：
 *     question = { stem, blanks: [ { key, accept: string[], type: "text"|"number", tolerance? } ] }
 *     answer   = **对象** { [key]: 值 }（契约规定用对象传入，避免换行/制表符/"|" 的分隔符歧义）
 *     ⇒ 逐空判定：
 *        type "text"   归一化后等于 accept 中任一 ⇒ 命中；
 *        type "number" |用户值 − 标准值| <= (tolerance ?? 0) ⇒ 命中（无 tolerance 即精确数值相等，
 *                      "1.5" 与 "1.50" 数值相等 ⇒ 视为相等）；
 *        accept 缺省 / 空 ⇒ 该空**自动判对**（没有标准答案的填空不扣分），detail 里说明。
 *
 * 【与现有应用判分口径的对齐（v4.0 B3 核对记录）】
 *   现有单选判分：src/js/14-view-quiz.js 的 renderFeedback()：
 *     const isOk = question.multi === true ? lettersEq(selected, question.ans)
 *                                          : selected === question.ans;   // 逐字相等
 *   ⇒ 本引擎对单选式填空**只做单选判定**（集合相等是单选的特例，结果一致）：
 *     * 正确答案字母判定 = 逐字相等的同一口径（大小写不敏感属**宽容扩展**，
 *       不改变「选对了字母 ⇒ 判对、选错字母 ⇒ 判错」的既有结论）；
 *     * 另接受「选项文本」作为输入（应用 UI 目前只会传字母 ⇒ 这是**放宽**，不收紧）。
 *   ⚠️ 本文件**不改动任何渲染/抽题路径** ⇒ 界面零变化（UI 接入在 B4）。
 *
 * 【鲁棒性】
 *   任何畸形输入（question 为 null / blanks 缺失 / answer 类型不对 …）**不得抛异常**，
 *   一律返回 { correct: false, perBlank: [], detail: "…" } 形态的安全结果。
 *
 * 【顶层符号】（v4.0.6 起共三个，名字跨文件唯一 ⇒ 拼接成同一 <script> 不互相覆盖）
 *   judgeCloze(question, answer)        —— 判分（形态①单选式 / 形态②多空）
 *   clozeBlankScore(question, answers)  —— 多空**部分分**（Σ 命中空的 blanks[i].score，上限 question.score）
 *   isClozeMultiQuestion(question)      —— 形态判定（type==="clozeMulti" 或带非空 blanks 数组）
 *   其余辅助逻辑全部是嵌套函数 ⇒ 不占顶层作用域。
 */
function judgeCloze(question, answer) {
  // ---- 私有工具（嵌套函数：不污染顶层作用域）----
  // 归一化用标点集合：中英文常见标点 + 空白（含全角空格）⇒ 比较时只看实质字符。
  const PUNCT = "，。、；：？！“”‘’（）《》【】—…·,.;:?!()[]{}\"'`~～－—–_、　 \t\n\r";

  // 文本归一化：去空白与常见标点 + 忽略大小写。
  function normText(s) {
    if (s === null || s === undefined) return "";
    const t = String(s).toLowerCase();
    let out = "";
    for (const ch of t) if (PUNCT.indexOf(ch) < 0) out += ch;
    return out;
  }

  // 选项的字母前缀："A. 克罗齐" ⇒ "A"；无前缀 ⇒ ""。
  function optLetter(o) {
    const m = String(o === null || o === undefined ? "" : o).trim().match(/^([A-H])[.、．)）:：]?\s*/);
    return m ? m[1].toUpperCase() : "";
  }

  // 选项正文（去掉字母前缀后归一化）："A. 克罗齐" ⇒ "克罗齐"。
  function optBody(o) {
    const s = String(o === null || o === undefined ? "" : o).replace(/^[A-H][.、．)）:：]?\s*/, "");
    return normText(s);
  }

  // 数值解析：空串 / 非法 ⇒ NaN。
  function toNum(v) {
    if (typeof v === "number") return isFinite(v) ? v : NaN;
    const t = String(v === null || v === undefined ? "" : v).trim();
    if (t === "") return NaN;
    const n = Number(t);
    return isFinite(n) ? n : NaN;
  }

  function safe(detail) {
    return { correct: false, perBlank: [], detail: detail };
  }

  // ============ 形态①：单选式填空（现有 98 题）============
  function judgeByOption(q, ans) {
    // answer 类型不对（对象/数组/null/undefined）⇒ 契约要求的**安全结果**（perBlank 置空）。
    if (ans === null || ans === undefined || (typeof ans !== "string" && typeof ans !== "number")) {
      return safe("判分失败：单选式答案类型不对（收到 " + (ans === null ? "null" : typeof ans) + "）");
    }
    const want = String(q.ans === null || q.ans === undefined ? "" : q.ans).trim().toUpperCase();
    const opts = Array.isArray(q.opts) ? q.opts : [];
    let got = "";
    let ok = false;
    // v4.0.6：数值型分支下 perBlank/detail 显示的「正确答案」= 标准值（既有题 wantShown === want ⇒ 逐字不变）
    let wantShown = want;

    if (ans === null || ans === undefined || (typeof ans !== "string" && typeof ans !== "number")) {
      // 未作答 / 类型不对 ⇒ 判错
    } else {
      got = String(ans).trim();
      // v4.0.6：**数值型判据**（题带 blankType:"number"，如 00504「卢浮宫…1793」）——
      //   仅当**用户输入能被解析成数字**时启用：|用户值 − 标准值| <= (blankTolerance ?? 0)。
      //   输入字母（单选式的正常输入）⇒ 数值分支**不触发** ⇒ 完全走原有单选判定，既有行为一字不改。
      //   畸形输入（NaN / 空串 / 非数）⇒ 数值分支不触发 ⇒ 落回原判定（判错），**不抛异常**。
      //   标准值 blankAnswer 缺失或不可解析为数字 ⇒ 数值分支不触发（落回原判定）。
      let numJudged = false;
      if (q && q.blankType === "number") {
        const std = toNum(q.blankAnswer);
        const v = toNum(got);
        if (!isNaN(std) && !isNaN(v)) {
          const tol = (typeof q.blankTolerance === "number" && isFinite(q.blankTolerance)) ? Math.abs(q.blankTolerance) : 0;
          ok = Math.abs(v - std) <= tol + 1e-9;
          wantShown = String(q.blankAnswer);
          numJudged = true;
        }
      }
      if (!numJudged && want !== "") {
        if (/^[A-H]$/i.test(got)) {
          // 字母形态（口径：与 renderFeedback 的 selected === question.ans 同一「相等」语义）
          ok = got.toUpperCase() === want;
        } else {
          // 选项文本形态：先按「去前缀的正文」匹配，再按「整条选项」匹配。
          const g = normText(got);
          let hit = "";
          if (g !== "") {
            for (const o of opts) {
              if (optBody(o) === g) { hit = optLetter(o); break; }
            }
            if (!hit) {
              for (const o of opts) {
                if (normText(o) === g) { hit = optLetter(o); break; }
              }
            }
          }
          ok = hit !== "" && hit.toUpperCase() === want;
        }
      }
    }

    // v4.0.6：wantShown 取代 want（既有题两者恒等 ⇒ perBlank/detail 逐字不变；数值型显示标准值）
    const perBlank = [{ key: "", ok: ok, got: got, want: wantShown }];
    const detail = ok
      ? "填空选词判定：答对（你的答案「" + (got || "未选") + "」，正确答案 " + wantShown + "）"
      : "填空选词判定：答错（你的答案「" + (got || "未选") + "」，正确答案 " + wantShown + "）";
    return { correct: ok, perBlank: perBlank, detail: detail };
  }

  // ============ 形态②：多空逐空判定 ============
  function judgeByBlanks(q, ans) {
    const blanks = q.blanks;
    if (!blanks.length) return safe("多空判定失败：blanks 为空（没有可判的空）");
    // answer 必须是 { key: 值 } 对象（契约规定，避免分隔符歧义）⇒ 类型不对 ⇒ 安全结果。
    if (!ans || typeof ans !== "object" || Array.isArray(ans)) {
      return safe("多空判定失败：答案须为 { 空名: 答案 } 对象（收到 " + (ans === null ? "null" : typeof ans) + "）");
    }
    const perBlank = [];
    let allOk = true;
    let autoCount = 0;
    let okCount = 0;

    blanks.forEach(function (b, i) {
      const key = String(b && b.key !== null && b.key !== undefined ? b.key : (i + 1));
      const type = b && b.type === "number" ? "number" : "text";
      const acceptRaw = b && b.accept !== null && b.accept !== undefined ? b.accept : [];
      const accept = Array.isArray(acceptRaw) ? acceptRaw : [acceptRaw];
      const raw = ans[key];
      const gotStr = raw === null || raw === undefined ? "" : String(raw);

      if (!accept.length) {
        // 没有标准答案的填空 ⇒ 自动判对（不扣分）
        perBlank.push({ key: key, ok: true, got: gotStr, want: "", auto: true });
        autoCount++;
        return;
      }

      let ok = false;
      let wantTxt = accept.map(function (x) { return String(x); }).join(" / ");
      if (type === "number") {
        const tol = b && typeof b.tolerance === "number" && isFinite(b.tolerance) ? Math.abs(b.tolerance) : 0;
        const v = toNum(gotStr);
        if (!isNaN(v)) {
          for (const a of accept) {
            const av = toNum(a);
            if (isNaN(av)) continue;
            if (Math.abs(v - av) <= tol + 1e-9) { ok = true; break; }
          }
        }
      } else {
        const g = normText(gotStr);
        if (g !== "") {
          for (const a of accept) {
            if (normText(a) === g) { ok = true; break; }
          }
        }
      }
      if (ok) okCount++;
      else allOk = false;
      perBlank.push({ key: key, ok: ok, got: gotStr, want: wantTxt, auto: false });
    });

    let detail;
    if (allOk) {
      detail = "多空判定：全部正确（" + perBlank.length + " 空"
        + (autoCount ? "，其中 " + autoCount + " 空无标准答案、不扣分" : "") + "）";
    } else {
      const bad = perBlank.filter(function (p) { return !p.ok; })
        .map(function (p) { return p.key; }).join("、");
      detail = "多空判定：" + perBlank.length + " 空中 " + okCount + " 空正确、"
        + (perBlank.length - okCount - autoCount) + " 空错误（错误空：" + bad + "）";
    }
    return { correct: allOk, perBlank: perBlank, detail: detail };
  }

  // ============ 入口 ============
  try {
    if (!question || typeof question !== "object" || Array.isArray(question)) {
      return safe("判分失败：题目为空或不是对象");
    }
    if (Array.isArray(question.blanks)) return judgeByBlanks(question, answer);
    if (question.opts || question.ans) return judgeByOption(question, answer);
    return safe("判分失败：题目既无 blanks（多空），也无 opts/ans（单选式）");
  } catch (e) {
    return safe("判分异常：" + (e && e.message ? e.message : String(e)));
  }
}

// ============ v4.0.6：形态判定（多空题识别）============
// 一道题是不是「整篇多空」：题对象带 type === "clozeMulti"，或带**非空 blanks 数组**。
//   ⚠️ 与引擎内部的分派口径一致（judgeCloze：Array.isArray(question.blanks) ⇒ 形态②多空）
//     ⇒ 判分与 UI 认的是同一道题，不会出现「UI 走多空、判分走单选」的错位。
//   ⚠️ 既有单空填空题（fillBlank:true + opts + ans）**没有 blanks 数组** ⇒ 一律判 false，
//     既有路径逐字不变。
function isClozeMultiQuestion(question) {
  if (!question || typeof question !== "object" || Array.isArray(question)) return false;
  if (question.type === "clozeMulti") return true;
  return Array.isArray(question.blanks) && question.blanks.length > 0;
}

// ============ v4.0.6：多空**部分分**（唯一真相源）============
// 得分 = Σ「命中空」的 blanks[i].score（题库给 0.5 分/空 ⇒ 20 空 = 10 分），上限 = question.score。
//   · 判对错仍以 judgeCloze（形态②）为准 ⇒ 部分分与对错**同一份判定**，不会分叉。
//   · blanks[i].score 缺省 ⇒ 按整篇满分均分（防御：题库漏标 score 时不至于整篇 0 分）。
//   · accept 缺省的无标答题（引擎记 auto）⇒ **不加分**（无标准答案不扣分，也不给分）。
//   · 纯函数：不写 Store、不改全局；畸形输入返回安全结果（score 0 / correct false）。
function clozeBlankScore(question, answers) {
  const res = { score: 0, full: 0, okCount: 0, blankCount: 0, correct: false, perBlank: [], detail: "" };
  try {
    const blanks = (question && Array.isArray(question.blanks)) ? question.blanks : [];
    if (!blanks.length) return res;
    const j = judgeCloze(question, answers);
    res.perBlank = Array.isArray(j.perBlank) ? j.perBlank : [];
    res.detail = String(j.detail || "");
    res.blankCount = blanks.length;
    // 整篇满分：题对象显式 score 优先（真实卷面 10 分）⇒ 缺省才按空均分
    const total = (question && typeof question.score === "number" && question.score > 0) ? question.score : null;
    const fallback = total != null ? total / blanks.length : 0;
    let s = 0, ok = 0;
    for (let i = 0; i < blanks.length; i++) {
      const b = blanks[i] || {};
      const p = res.perBlank[i] || { ok: false, auto: false };
      const per = (typeof b.score === "number" && isFinite(b.score)) ? b.score : fallback;
      res.full += per;
      if (p.ok && !p.auto) { s += per; ok++; }
    }
    res.score = total != null ? Math.min(s, total) : s;
    res.okCount = ok;
    res.correct = res.perBlank.length > 0 && res.perBlank.every(p => p && p.ok);
    return res;
  } catch (e) {
    return res;
  }
}
