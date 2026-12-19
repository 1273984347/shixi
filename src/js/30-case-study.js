/**
 * ============================================================
 * 案例分析题（kind:"case"）——题型契约 + 判分机制
 * 时习 v4.0 · B3 批 · W-C 新题型 · C3 案例分析机制
 * ============================================================
 *
 * 【本批定位】
 *   本批**只交付纯函数与数据契约**：
 *     · 案例题对象的数据契约（caseId / kind / cid / stem / subQuestions）
 *     · 判分机制（部分分 + 采分点命中）
 *   ⚠️ **题库里目前没有案例分析题的真题源**（资料/已接入题库/** 零命中）
 *      ⇒ 本批**不造题源、不改题库管线**；题源接入由主会话另立待办。
 *   ⚠️ 本批**不改任何既有渲染 / 抽题路径** ⇒ **界面零变化**。
 *
 * 【为什么独立池】
 *   现有题型各自走独立池（单选 / 多选 / 匹配 / 填空 / 主观）⇒ 案例题**另起独立池**，
 *   不与既有池混编；本文件**不声明任何题池**（题池在「题源接入」批次里另行落地），
 *   因此对既有池结构零影响（见 tests/question-type-case-test.js 的 I 段断言）。
 *
 * 【卷面分值口径（只读对齐，本批未改动任何既有文件）】
 *   卷面分值由 questionScore(q, cid) 取权（真相源：src/js/05-runtime.js 的
 *   function questionScore(q, cid) 一带，被 src/js/13-view-plan.js 的 scoreFull 汇总
 *   与 src/js/14-view-quiz.js 的 q.scoreGain 累计调用），口径为：
 *     · 显式分值优先：q.score 为正数 ⇒ 直接用 q.score
 *     · 00504 艺术概论：填空 1 分 / 多选 3 分 / 单选 2 分
 *     · 考研（postgrad）单选 1 分；自考通用单选 2 分；多选 2 分；匹配 2 分；808 单选 1 分
 *   ⇒ **案例题的卷面分值 = 各小问 score 之和 ⇒ 计入主观部分**；
 *     卷面「客观 50 + 主观 50」的结构不变。
 *   ⇒ 将来接入答题路径时，questionScore 需要为 kind:"case" 增加这一分支
 *     （**B4 批**做；本批**不改** questionScore——那是既有文件）。
 *
 * 【数据契约】
 *   {
 *     caseId: string,               // 案例题唯一 id
 *     kind: "case",                 // 题型标记
 *     cid: string,                  // 所属课程（判分与分值口径要用）
 *     stem: string,                 // 材料正文
 *     subQuestions: [
 *       { id: string,               // 小问 id
 *         score: number,            // 该小问满分
 *         ask: string,              // 小问设问
 *         points: [ { key: string, accept: string[] } ]   // 采分点（命中即得分）
 *       }
 *     ]
 *   }
 *
 * 【判分口径（judgeCaseStudy）】
 *   · 单小问得分 = 该小问满分 × (命中采分点数 / 可判采分点数)，**四舍五入到整数**（Math.round）
 *   · 该小问**无采分点** ⇒ 得满分（无采分点不扣分）
 *   · 该小问**缺作答**（无该 id / 非字符串 / 纯空白）⇒ 该小问 0 分
 *     （优先级：先判「有没有作答」，再判「有没有采分点」）
 *   · score 缺省或非数 ⇒ 该小问满分按 0 处理，并在 detail 里说明
 *   · 命中判定：采分点 key（以及 accept 里的同义写法）与用户作答
 *     **都去掉空白与常见中英文标点**后做**子串包含**判定（答案里出现该要点即命中）
 *   · 采分点缺 key / key 归一化后为空 ⇒ **不可判**，不计入分母，并在 detail 里说明
 *   · answers 形态：{ [小问id]: "用户作答文本" }
 *   · 畸形输入（caseQ 为 null / subQuestions 缺失 / answers 不是对象…）⇒ 返回
 *     { score: 0, max: 0, perSub: [], detail: "…" } 形态的安全结果，**不抛异常**
 *   · 确定性：同一 (caseQ, answers) ⇒ 同一结果（不含随机 / 时间）
 *
 * 【顶层符号】
 *   顶层符号一律带 caseStudy 前缀（judgeCaseStudy / caseStudyNormalizeText /
 *   CASE_STUDY_*）⇒ 与 src/js/*.js 既有顶层名不重名（scripts/check-top-level-names.js 把关）。
 */

// 题型标记（供后续批次识别案例题；本批不做池化、不改任何既有路径）。
const CASE_STUDY_KIND = "case";

// 归一化时剔除的标点字符集：常见中文标点 + 常见英文标点/符号（含反引号）。
const CASE_STUDY_PUNCT = "，。、；：？！…—·「」『』《》〈〉【】〔〕（）" +
  ".,;:?![]{}<>" + String.fromCharCode(34) + String.fromCharCode(39) +
  String.fromCharCode(96) + "|~-_+*&^%$#@\\";

// 空白字符判定（全角空格 U+3000 也被 \s 覆盖）。
const CASE_STUDY_WS_RE = /\s/;

/**
 * 文本归一化：去掉所有空白与常见中英文标点。
 * 命中判定用它把「采分点 key」与「用户作答」压到同一形状再比子串。
 */
function caseStudyNormalizeText(s) {
  if (s === null || s === undefined) return "";
  const str = String(s);
  let out = "";
  for (let i = 0; i < str.length; i++) {
    const ch = str.charAt(i);
    if (CASE_STUDY_WS_RE.test(ch)) continue;
    if (CASE_STUDY_PUNCT.indexOf(ch) >= 0) continue;
    out += ch;
  }
  return out;
}

/**
 * 畸形输入的安全结果（统一形态，永不抛异常）。
 * @param {string} detail 人类可读的原因说明
 */
function caseStudySafeResult(detail) {
  return { score: 0, max: 0, perSub: [], detail: String(detail || "输入畸形") };
}

/**
 * 判分：案例题 ⇒ 部分分。
 *
 * @param {object} caseQ   案例题对象（契约见文件头）
 * @param {object} answers { [小问id]: "用户作答文本" }
 * @returns {{score:number, max:number, perSub:Array, detail:string}}
 *   score  实得总分（各小问得分之和）
 *   max    满分（各小问 score 之和）
 *   perSub 每小问明细 [{ id, got, max, hits: string[] }]
 *   detail 异常说明（正常时为空串）
 */
function judgeCaseStudy(caseQ, answers) {
  if (!caseQ || typeof caseQ !== "object" || Array.isArray(caseQ)) {
    return caseStudySafeResult("caseQ 缺失或不是对象");
  }
  const subs = caseQ.subQuestions;
  if (!Array.isArray(subs)) {
    return caseStudySafeResult("subQuestions 缺失或不是数组");
  }
  if (!subs.length) {
    return caseStudySafeResult("subQuestions 为空数组");
  }
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
    return caseStudySafeResult("answers 缺失或不是对象");
  }

  const details = [];
  const perSub = [];
  let gotTotal = 0;
  let maxTotal = 0;

  for (let i = 0; i < subs.length; i++) {
    const rawSub = subs[i];
    const sub = (rawSub && typeof rawSub === "object" && !Array.isArray(rawSub)) ? rawSub : {};
    const id = (typeof sub.id === "string" && sub.id !== "") ? sub.id
      : (sub.id !== undefined && sub.id !== null ? String(sub.id) : ("小问" + (i + 1)));

    // 满分：score 缺省或非数 ⇒ 按 0 处理并说明。
    let max = 0;
    if (typeof sub.score === "number" && isFinite(sub.score) && sub.score > 0) {
      max = sub.score;
    } else if (!(typeof sub.score === "number" && isFinite(sub.score))) {
      details.push("小问 " + id + " 的 score 缺失或非数 ⇒ 满分按 0 处理");
    }

    // 作答：缺该小问 / 非字符串 / 纯空白 ⇒ 未作答（0 分）。
    const hasAnswer = Object.prototype.hasOwnProperty.call(answers, id);
    const rawAnswer = hasAnswer ? answers[id] : undefined;
    const answered = (typeof rawAnswer === "string" && rawAnswer.trim() !== "");
    if (hasAnswer && !answered) {
      details.push("小问 " + id + " 的作答为空或非字符串 ⇒ 记 0 分");
    }

    // 采分点：缺 key / key 归一化后为空 ⇒ 不可判，不计入分母。
    const rawPoints = Array.isArray(sub.points) ? sub.points : [];
    const judged = [];
    for (let j = 0; j < rawPoints.length; j++) {
      const p = rawPoints[j];
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        details.push("小问 " + id + " 的第 " + (j + 1) + " 个采分点畸形 ⇒ 不计入分母");
        continue;
      }
      const variants = [];
      if (typeof p.key === "string" && p.key.trim() !== "") variants.push(p.key);
      if (Array.isArray(p.accept)) {
        for (let k = 0; k < p.accept.length; k++) {
          const a = p.accept[k];
          if (typeof a === "string" && a.trim() !== "") variants.push(a);
        }
      }
      const norms = [];
      for (let k = 0; k < variants.length; k++) {
        const n = caseStudyNormalizeText(variants[k]);
        if (n !== "") norms.push({ raw: variants[k], norm: n });
      }
      if (!norms.length) {
        details.push("小问 " + id + " 的第 " + (j + 1) + " 个采分点缺 key ⇒ 不计入分母");
        continue;
      }
      judged.push(norms);
    }

    // 命中判定：归一化后的 key（accept 同义写法同理）是作答归一化文本的子串。
    const hits = [];
    const ansNorm = answered ? caseStudyNormalizeText(rawAnswer) : "";
    if (answered) {
      for (let j = 0; j < judged.length; j++) {
        const variants = judged[j];
        let matched = null;
        for (let k = 0; k < variants.length; k++) {
          if (ansNorm.indexOf(variants[k].norm) >= 0) { matched = variants[k].raw; break; }
        }
        if (matched !== null) hits.push(matched);
      }
    }

    // 单小问得分。
    let got = 0;
    if (!answered) {
      got = 0;                                   // 没作答 ⇒ 0 分
    } else if (!judged.length) {
      got = max;                                 // 无采分点 ⇒ 不扣分，得满分
    } else {
      got = Math.round(max * hits.length / judged.length);
      if (got > max) got = max;
      if (got < 0) got = 0;
    }

    gotTotal += got;
    maxTotal += max;
    perSub.push({ id: id, got: got, max: max, hits: hits });
  }

  return { score: gotTotal, max: maxTotal, perSub: perSub, detail: details.join("；") };
}

// ---------- v4.0（T-12a）：真题「材料分析题」案例元数据（essay.caseMeta）判分 ----------
// ⚠️ 与既有 judgeCaseStudy **并存、互不影响**：judgeCaseStudy 服务 C3 的 kind:"case" 契约
//    （points[].accept 同义写法 + 比例分取整）；本组函数服务**真题材料分析题**的 caseMeta
//    （材料 + 小问 + 每小问采分点**逐字分值**）。两者数据形状不同、语义互不覆盖。
//    ⚠️ 既有 judgeCaseStudy 的行为**一字未改**（39 项既有断言依赖它）。
//
// 【caseMeta 数据契约】（真相源：lib/bank-parsers.js 的 buildCaseMeta）
//   {
//     material: "<材料正文，段落用 \n 连接>",
//     subQuestions: [
//       { id: "1", ask: "<设问文本>", score: 5,
//         points: [ { key: "哲学原理", score: 2 }, { key: "原理内容", score: 1 }, ... ] }
//     ]
//   }
//   ⚠️ 分值与采分点**逐字来自卷面【踩分点】标注**，本模块**不推断、不编造**任何分值。
//
// 【判分口径 judgeCaseMeta(caseMeta, answers)】
//   · 每小问得分 = Σ 命中采分点的 score（**上限 = 该小问 score**）
//   · 总得分 = 各小问得分之和；满分 = 各小问 score 之和
//   · 命中判定：采分点 key 与作答文本**都去空白与标点**后做**子串包含**
//     （归一口径与 src/js/28-essay-scoring.js 的 essayScoringNorm 一致：同字符集 + 转小写）
//   · 档位映射：与 essayScoringBand **同阈值**（≥0.80 高分 / ≥0.50 中档 / 其余低档 / 0 = 未命中）
//   · 作答切分：按「（n）」小问标记切段；未出现标记的小问按**整篇作答**兜底
//   · answers 可为整篇作答字符串，或 { [小问id]: 作答文本 } 映射
//   · 畸形输入 ⇒ 安全结果 { score:0, max:0, band:0, covered:false, perSub:[], detail }，绝不抛异常
//   · 确定性：同一输入两次 ⇒ 同一结果（不含随机数 / 时间戳）

// 归一化字符集：与 src/js/28-essay-scoring.js 的 essayScoringStripRe **同口径**（逐字对齐）。
// ⚠️ 独立声明而非跨文件引用：30-case-study.js 必须能**单独注入**运行
//    （tests/question-type-case-test.js 的注入手法依赖这一点），跨文件取 28 的符号会 ReferenceError。
const CASE_META_NORM_RE = /[\s\u3000\u00a0，。、；：？！“”‘’（）《》〈〉【】〔〕—–…·「」『』,.\;:?!()\[\]{}<>"'`~￥%#@&*+=|\\/]/g;

/**
 * 归一化：去空白 + 去常见中英文标点 + 转小写（口径同 essayScoringNorm）。
 * @param {*} s 任意值
 * @returns {string}
 */
function caseMetaNorm(s) {
  if (s === null || s === undefined) return "";
  return String(s).toLowerCase().replace(CASE_META_NORM_RE, "");
}

/**
 * 按「（n）」小问标记把作答切成各小问的作答文本。
 * · 标记正则：（1）（2）…（半角 (1) 亦可）
 * · 同号标记只取首次；段尾到**下一个不同号**标记为止
 * · 首个标记之前的文字（用户的引子）并入首个被标记的小问
 * · 未出现标记的小问 ⇒ 整篇作答兜底（用户没按小问分段时，不漏判）
 * @param {string} text 用户作答全文
 * @param {object} caseMeta caseMeta（取 subQuestions 的 id）
 * @returns {Object} { [小问id]: 作答文本 }
 */
function caseMetaSplitAnswers(text, caseMeta) {
  const out = {};
  const subs = (caseMeta && Array.isArray(caseMeta.subQuestions)) ? caseMeta.subQuestions : [];
  const str = (text === null || text === undefined) ? "" : String(text);
  const marks = [];
  const re = /[（(]\s*(\d{1,2})\s*[）)]/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    marks.push({ id: m[1], start: m.index, end: m.index + m[0].length });
  }
  const segs = {};
  for (let i = 0; i < marks.length; i++) {
    const mk = marks[i];
    if (Object.prototype.hasOwnProperty.call(segs, mk.id)) continue;   // 同号只取首次
    let end = str.length;
    for (let j = i + 1; j < marks.length; j++) {
      if (marks[j].id !== mk.id) { end = marks[j].start; break; }
    }
    segs[mk.id] = str.slice(mk.end, end);
  }
  if (marks.length) {
    const first = segs[marks[0].id] || "";
    segs[marks[0].id] = str.slice(0, marks[0].start) + first;   // 引子并入首个小问
  }
  for (let i = 0; i < subs.length; i++) {
    const sub = (subs[i] && typeof subs[i] === "object" && !Array.isArray(subs[i])) ? subs[i] : {};
    const id = (sub.id === undefined || sub.id === null) ? String(i + 1) : String(sub.id);
    out[id] = Object.prototype.hasOwnProperty.call(segs, id) ? segs[id] : str;   // 未分段 ⇒ 整篇兜底
  }
  return out;
}

/**
 * 判分：材料分析题（essay.caseMeta）⇒ 逐小问**部分分**（只给原始分，不给档位）。
 * ⚠️ **档位不在本模块算**：档位由调用方用 28-essay-scoring.js 的 essayScoringBand
 *    按「实得/满分」映射（同一套阈值 ⇒ 与 C1 关键词估分**永不打架**）。
 * @param {object} caseMeta { material, subQuestions:[{id, ask, score, points:[{key,score}]}] }
 * @param {object|string} answers 整篇作答字符串，或 { [小问id]: 作答文本 } 映射
 * @returns {{score:number, max:number, perSub:Array, detail:string}}
 *   score    实得总分（各小问得分之和）
 *   max      满分（各小问 score 之和，逐字来自 caseMeta）
 *   perSub   [{ id, ask, got, max, pointCount, hits:[{key,score}] }]
 *   detail   异常说明（正常时为空串）
 */
function judgeCaseMeta(caseMeta, answers) {
  const safe = { score: 0, max: 0, band: 0, covered: false, perSub: [], detail: "" };
  if (!caseMeta || typeof caseMeta !== "object" || Array.isArray(caseMeta)) {
    safe.detail = "caseMeta 缺失或不是对象";
    return safe;
  }
  const subs = Array.isArray(caseMeta.subQuestions) ? caseMeta.subQuestions : [];
  if (!subs.length) {
    safe.detail = "subQuestions 缺失或为空";
    return safe;
  }
  let bySub;
  if (typeof answers === "string") {
    bySub = caseMetaSplitAnswers(answers, caseMeta);
  } else if (answers && typeof answers === "object" && !Array.isArray(answers)) {
    bySub = answers;
  } else {
    bySub = {};
  }
  const details = [];
  const perSub = [];
  let gotTotal = 0;
  let maxTotal = 0;
  for (let i = 0; i < subs.length; i++) {
    const raw = subs[i];
    const sub = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
    const id = (sub.id === undefined || sub.id === null) ? String(i + 1) : String(sub.id);
    let max = 0;
    if (typeof sub.score === "number" && isFinite(sub.score) && sub.score > 0) {
      max = sub.score;
    } else {
      details.push("小问 " + id + " 的 score 缺失或非数 ⇒ 满分按 0 处理");
    }
    const ansRaw = bySub[id];
    const ansNorm = caseMetaNorm(typeof ansRaw === "string" ? ansRaw : "");
    const pts = Array.isArray(sub.points) ? sub.points : [];
    const hits = [];
    let got = 0;
    let pointCount = 0;
    for (let j = 0; j < pts.length; j++) {
      const p = pts[j];
      if (!p || typeof p !== "object" || Array.isArray(p)) {
        details.push("小问 " + id + " 的第 " + (j + 1) + " 个采分点畸形 ⇒ 跳过");
        continue;
      }
      const rawKey = (typeof p.key === "string") ? p.key : "";
      const keyNorm = caseMetaNorm(rawKey);
      if (keyNorm.length < 2) {
        details.push("小问 " + id + " 的第 " + (j + 1) + " 个采分点归一后不足 2 字 ⇒ 不可判，不计分");
        continue;
      }
      pointCount++;
      const pScore = (typeof p.score === "number" && isFinite(p.score) && p.score > 0) ? p.score : 0;
      if (ansNorm.indexOf(keyNorm) !== -1) {
        hits.push({ key: rawKey, score: pScore });
        got += pScore;
      }
    }
    if (got > max) got = max;   // 上限 = 该小问满分（逐字来自 caseMeta）
    if (got < 0) got = 0;
    gotTotal += got;
    maxTotal += max;
    perSub.push({
      id: id,
      ask: (typeof sub.ask === "string") ? sub.ask : "",
      got: got,
      max: max,
      pointCount: pointCount,
      hits: hits
    });
  }
  return {
    score: gotTotal,
    max: maxTotal,
    perSub: perSub,
    detail: details.join("；")
  };
}
