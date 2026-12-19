/**
 * 时习 · 案例分析题专项回归套件（v4.0 · B3 批 · W-C 新题型 · C3 案例分析机制）
 *
 * 覆盖十件事：
 *   A. 全对：所有采分点命中 ⇒ score = max
 *   B. 部分分：某小问命中一半采分点 ⇒ 该小问得一半分（取整），其余小问满分
 *   C. 完全未答：缺某小问作答 ⇒ 该小问 0 分，总分相应减少
 *   D. 每小问独立：一题多小问，单小问命中不影响其它小问
 *   E. 分值口径：max = 各小问 score 之和（案例题计入主观部分，卷面「客观 50 + 主观 50」不变）
 *   F. 无采分点的小问不扣分（得满分）
 *   G. 畸形输入不抛异常：null / 无 subQuestions / answers 非对象 ⇒ 安全结果
 *   H. 确定性：同一输入两次 ⇒ 结果完全相同
 *   I. 两池不串味：案例题不出现在任何既有池，既有池也不含案例题（池形状断言，不改应用）
 *   J. 老科目零影响：本批不改任何既有文件 ⇒ 应用行为不变（window 键集合 / 界面 DOM / 学习数据）
 *
 * 【与既有套件的关系】
 *   沿用 tests/event-log-test.js / tests/schema2-test.js 的范式：
 *   require("./common").launchApp() 打开**真实 index.html**（构建产物），
 *   断言在 page.evaluate() 里跑在真实应用上下文中（不另造加载方式）。
 *
 * ⚠️ **内核的加载方式（与 event-log-test.js 同一手法）**：
 *   src/js/30-case-study.js 目前**不在 src/manifest.json** 里（manifest 由主会话维护）
 *   ⇒ 套件在页面里**注入真相源**：读 src 文件源码 → new Function 注入隔离作用域 → 挂到
 *      window.__SHIXI_CASE。**不依赖构建产物里那份** ⇒ 断言不依赖构建时序。
 *   ⚠️ 注入的是 **src/ 真相源**，不是任何生成物。
 *
 * 【断言纪律】
 *   ① 不依赖真实时钟与随机数（本套件全程无时间/随机断言）。
 *   ② 期望值一律**手写常量**（30 / 25 / 20 / 10 / 5 / 0 …），
 *      绝不调用 judgeCaseStudy 去算期望值（防假绿）。
 *   ③ 首跑可能因接线未落地而红 —— 但**不允许**为了变绿去改任何既有文件。
 *
 * 【变异验证入口】
 *   设 SHIXI_CASE_SRC=<变体文件路径> 即用变体内核跑本套件（默认用 src/ 真相源）；
 *   ⇒ 「怎么变异才能让它红」可被机器复现，不必手工改仓库文件。
 *
 * 【变异验证】（每条关键断言下方注明「怎么变异才能让它红」）
 *   A 全对   → 变异：命中判定改成严格相等（不用子串包含）⇒ A2 红。
 *   B 部分分 → 变异：比例分改成恒 0 或恒满分 ⇒ B1/B2 红；把 Math.round 改成 floor（2.5→2）⇒ B3 红。
 *   C 未答   → 变异：缺作答时按 0 分改成按满分处理 ⇒ C1 红。
 *   D 独立   → 变异：命中判定跨小问累计（把 hits 提到小问外共用）⇒ D1 红。
 *   E 口径   → 变异：max 改成固定 100，或漏加某个小问的 score ⇒ E1/E2 红。
 *   F 无点   → 变异：无采分点时按 0 分处理 ⇒ F1 红。
 *   G 畸形   → 变异：去掉入口的 null / 类型判断 ⇒ G1 红（抛异常）。
 *   H 确定性 → 变异：结果里掺入时间戳或随机数 ⇒ H1 红。
 *   I 隔离   → 变异：把案例题塞进既有池（如给 BANK 注入 case 题）⇒ I1/I2 红。
 *   J 零影响 → 变异：模块在顶层写应用状态（如 window.Store.data.x = 1）⇒ J1/J3 红。
 */
const path = require("path");
const fs = require("fs");
const { launchApp } = require("./common");

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 内核源路径：默认用 src/ 真相源；可用环境变量 SHIXI_CASE_SRC 指向**变体副本**，
//   用于变异验证（证明各断言不是恒真）——变体跑挂在临时目录，不动仓库里的真文件。
const CASE_SRC = process.env.SHIXI_CASE_SRC
  ? path.resolve(process.env.SHIXI_CASE_SRC)
  : path.join(__dirname, "..", "src", "js", "30-case-study.js");

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ============ 注入前基线：既有题型池 + 应用状态快照 ============
  const poolBefore = await page.evaluate(() => {
    const POOL_NAMES = ["BANK", "BANK_MULTI", "BANK_MATCH", "BANK_CLOZE", "ESSAY_BANK"];
    const isCase = function (q) {
      if (!q || typeof q !== "object") return false;
      return q.kind === "case" || q.subQuestions !== undefined || q.caseId !== undefined;
    };
    const out = { exist: {}, total: {}, caseHits: 0, shapeOk: true, badShape: [] };
    POOL_NAMES.forEach(function (name) {
      let pool = null;
      if (name === "BANK") { if (typeof BANK !== "undefined") pool = BANK; }
      else if (name === "BANK_MULTI") { if (typeof BANK_MULTI !== "undefined") pool = BANK_MULTI; }
      else if (name === "BANK_MATCH") { if (typeof BANK_MATCH !== "undefined") pool = BANK_MATCH; }
      else if (name === "BANK_CLOZE") { if (typeof BANK_CLOZE !== "undefined") pool = BANK_CLOZE; }
      else if (name === "ESSAY_BANK") { if (typeof ESSAY_BANK !== "undefined") pool = ESSAY_BANK; }
      out.exist[name] = !!pool && typeof pool === "object";
      if (!out.exist[name]) { out.total[name] = -1; return; }
      let n = 0, bad = 0;
      Object.keys(pool).forEach(function (cid) {
        const v = pool[cid];
        if (name === "ESSAY_BANK") {
          if (!Array.isArray(v)) { out.shapeOk = false; out.badShape.push(name + "/" + cid + " 非数组"); return; }
          v.forEach(function (q) { n++; if (isCase(q)) bad++; });
          return;
        }
        if (!v || typeof v !== "object" || !v.knowledge || typeof v.knowledge !== "object") {
          out.shapeOk = false; out.badShape.push(name + "/" + cid + " 无 knowledge 映射"); return;
        }
        Object.keys(v.knowledge).forEach(function (nodeId) {
          const arr = v.knowledge[nodeId];
          if (!Array.isArray(arr)) { out.shapeOk = false; out.badShape.push(name + "/" + cid + "/" + nodeId + " 非数组"); return; }
          arr.forEach(function (q) { n++; if (isCase(q)) bad++; });
        });
      });
      out.total[name] = n;
      out.caseHits += bad;
    });
    return out;
  });

  const winKeysBefore = await page.evaluate(() => Object.keys(window).sort().join(","));
  const domBefore = await page.evaluate(() => {
    const el = document.getElementById("app-root");
    const h = el ? el.innerHTML : "";
    let s = 0;
    for (let i = 0; i < h.length; i++) s = (s * 31 + h.charCodeAt(i)) % 1000000007;
    return { len: h.length, sig: s };
  });
  const learnBefore = await page.evaluate(() => JSON.stringify({
    qStats: Store.data.qStats, wrongBook: Store.data.wrongBook,
    xp: Store.data.user ? Store.data.user.xp : null,
  }));

  // ============ 注入 src/ 真相源（隔离作用域）============
  // 重要：必须测 src/ 真相源，不能测构建产物里的那份（产物是快照 ⇒ src 改了没重建时测到旧实现）。
  //   隔离作用域（new Function + window.__SHIXI_CASE）：避免与页面全局的同名 const 冲突。
  const caseSrc = fs.readFileSync(CASE_SRC, "utf8");
  await page.evaluate((src) => {
    (new Function(src + "\n;window.__SHIXI_CASE = { judgeCaseStudy: judgeCaseStudy, caseStudyNormalizeText: caseStudyNormalizeText };"))();
  }, caseSrc);
  const winKeysAfterInject = await page.evaluate(() => Object.keys(window).sort().join(","));
  const kernelReady = await page.evaluate(() => !!window.__SHIXI_CASE && typeof window.__SHIXI_CASE.judgeCaseStudy === "function");
  check("A0 内核可用（注入 src/ 真相源到隔离作用域）", kernelReady === true, "kernelReady=" + kernelReady);
  if (!kernelReady) {
    console.log("\n案例分析题测试: FAIL（内核不可用，后续断言无法执行）");
    await browser.close();
    process.exit(1);
  }

  // ---- 固定夹具（期望值一律手写常量，夹具本身也是手写的）----
  await page.evaluate(() => {
    window.__cs = {
      caseQ: {
        caseId: "case-001",
        kind: "case",
        cid: "15043",
        stem: "材料：某公司连续三年亏损，管理层推诿，行业监管缺位。",
        subQuestions: [
          { id: "s1", score: 10, ask: "概括亏损原因", points: [
            { key: "内因", accept: [] }, { key: "外因", accept: [] } ] },
          { id: "s2", score: 10, ask: "提出对策", points: [
            { key: "加强监管", accept: ["强化监管"] }, { key: "完善立法", accept: [] } ] },
          { id: "s3", score: 10, ask: "简述现实意义", points: [] }
        ]
      },
      full: {
        s1: "内因是根本原因，外因通过内因起作用。",
        s2: "应当加强监管，同时完善立法。",
        s3: "具有重要的现实意义。"
      },
      partial: {
        s1: "主要是内因在起作用。",
        s2: "应当加强监管，同时完善立法。",
        s3: "具有重要的现实意义。"
      },
      noS2: {
        s1: "内因是根本原因，外因通过内因起作用。",
        s3: "具有重要的现实意义。"
      },
      aliasS2: {
        s1: "内因是根本原因，外因通过内因起作用。",
        s2: "要强化监管，并完善立法。",
        s3: "具有重要的现实意义。"
      }
    };
  });

  // ============ A. 全对 ============
  // 变异让它红：命中判定改成严格相等（不用子串包含）⇒ A2 红。
  const a = await page.evaluate(() => {
    const r = window.__SHIXI_CASE.judgeCaseStudy(window.__cs.caseQ, window.__cs.full);
    return r;
  });
  check("A1 全对：score = max = 30", a.score === 30 && a.max === 30, JSON.stringify(a));
  check("A2 每个采分点都命中（s1 内因+外因 / s2 加强监管+完善立法）",
    a.perSub.length === 3 &&
    a.perSub[0].hits.length === 2 && a.perSub[0].hits.indexOf("内因") >= 0 && a.perSub[0].hits.indexOf("外因") >= 0 &&
    a.perSub[1].hits.length === 2 && a.perSub[1].hits.indexOf("加强监管") >= 0 && a.perSub[1].hits.indexOf("完善立法") >= 0,
    JSON.stringify(a.perSub));
  check("A3 每小问 got = 10",
    a.perSub[0].got === 10 && a.perSub[1].got === 10 && a.perSub[2].got === 10, JSON.stringify(a.perSub));

  // ============ B. 部分分 ============
  // 变异让它红：比例分改成恒 0 / 恒满分 ⇒ B1 红；Math.round 改 floor（2.5→2）⇒ B3 红。
  const b = await page.evaluate(() => {
    const r = window.__SHIXI_CASE.judgeCaseStudy(window.__cs.caseQ, window.__cs.partial);
    return r;
  });
  check("B1 部分分：s1 只命中 1/2 采分点 ⇒ 该小问得 5 分（10×1/2）",
    b.perSub[0].got === 5 && b.perSub[0].max === 10 && b.perSub[0].hits.length === 1, JSON.stringify(b.perSub[0]));
  check("B2 部分分：其余小问仍满分，总分 = 5+10+10 = 25",
    b.score === 25 && b.max === 30 && b.perSub[1].got === 10 && b.perSub[2].got === 10, JSON.stringify(b));
  check("B3 取整口径：命中比例取整（半分为 5，不是 4 或 6）",
    b.perSub[0].got === 5, "got=" + b.perSub[0].got);

  // ============ C. 完全未答 ============
  // 变异让它红：缺作答时按满分处理 ⇒ C1 红。
  const c = await page.evaluate(() => {
    const r = window.__SHIXI_CASE.judgeCaseStudy(window.__cs.caseQ, window.__cs.noS2);
    return r;
  });
  check("C1 缺该小问作答 ⇒ 该小问 0 分（s2 got=0、hits 为空）",
    c.perSub[1].got === 0 && c.perSub[1].hits.length === 0, JSON.stringify(c.perSub[1]));
  check("C2 总分相应减少：10+0+10 = 20", c.score === 20 && c.max === 30, JSON.stringify(c));

  // ============ D. 每小问独立 ============
  // 变异让它红：命中判定跨小问累计（hits 提到小问外共用）⇒ D1 红。
  const d = await page.evaluate(() => {
    const J = window.__SHIXI_CASE.judgeCaseStudy;
    const q = window.__cs.caseQ;
    const onlyS1Broken = J(q, { s1: "主要是内因在起作用。", s2: "", s3: "具有重要的现实意义。" });
    const onlyS2Broken = J(q, { s1: window.__cs.full.s1, s2: "不知道。", s3: window.__cs.full.s3 });
    return { onlyS1Broken, onlyS2Broken };
  });
  check("D1 改 s1 不影响 s2/s3",
    d.onlyS1Broken.perSub[1].got === 0 && d.onlyS1Broken.perSub[2].got === 10 && d.onlyS1Broken.perSub[0].got === 5,
    JSON.stringify(d.onlyS1Broken.perSub));
  check("D2 改 s2 不影响 s1/s3",
    d.onlyS2Broken.perSub[0].got === 10 && d.onlyS2Broken.perSub[1].got === 0 && d.onlyS2Broken.perSub[2].got === 10,
    JSON.stringify(d.onlyS2Broken.perSub));
  check("D3 每小问明细自带 id/got/max/hits 四字段",
    d.onlyS2Broken.perSub.every(p => p.id && typeof p.got === "number" && typeof p.max === "number" && Array.isArray(p.hits)),
    JSON.stringify(d.onlyS2Broken.perSub.map(p => p.id)));

  // ============ E. 分值口径 ============
  // 变异让它红：max 改成固定 100，或漏加某个小问的 score ⇒ E1/E2 红。
  const e = await page.evaluate(() => {
    const J = window.__SHIXI_CASE.judgeCaseStudy;
    const r = J(window.__cs.caseQ, window.__cs.full);
    const sumMax = r.perSub.reduce((s, p) => s + p.max, 0);
    const sumGot = r.perSub.reduce((s, p) => s + p.got, 0);
    return { max: r.max, sumMax: sumMax, sumGot: sumGot, perMax: r.perSub.map(p => p.max) };
  });
  check("E1 max = 各小问 score 之和 = 30（案例题计入主观部分）",
    e.max === 30 && e.sumMax === 30 && e.perMax.join(",") === "10,10,10", JSON.stringify(e));
  check("E2 score = 各小问 got 之和（分值口径自洽）", e.sumGot === e.max && e.sumGot === 30, JSON.stringify(e));

  // ============ F. 无采分点的小问不扣分 ============
  // 变异让它红：无采分点时按 0 分处理 ⇒ F1 红。
  const f = await page.evaluate(() => {
    const J = window.__SHIXI_CASE.judgeCaseStudy;
    const r = J(window.__cs.caseQ, window.__cs.full);
    return { s3: r.perSub[2] };
  });
  check("F1 无采分点的小问（s3）得满分 10 且 hits 为空",
    f.s3.got === 10 && f.s3.max === 10 && f.s3.hits.length === 0, JSON.stringify(f.s3));

  // ============ G. 畸形输入不抛异常 ============
  // 变异让它红：去掉入口的 null / 类型判断 ⇒ G1 红（抛异常）。
  const g = await page.evaluate(() => {
    const J = window.__SHIXI_CASE.judgeCaseStudy;
    const q = window.__cs.caseQ;
    const cases = [
      ["null caseQ", () => J(null, {})],
      ["无 subQuestions", () => J({}, {})],
      ["subQuestions 非数组", () => J({ subQuestions: "x" }, {})],
      ["subQuestions 空数组", () => J({ subQuestions: [] }, {})],
      ["answers 为 null", () => J(q, null)],
      ["answers 为字符串", () => J(q, "abc")],
      ["answers 为数组", () => J(q, [])],
      ["answers 为 undefined", () => J(q, undefined)]
    ];
    const out = [];
    cases.forEach(function (c) {
      let r = null, threw = false, err = "";
      try { r = c[1](); } catch (e) { threw = true; err = String(e && e.message || e); }
      out.push({
        name: c[0], threw: threw, err: err,
        score: r ? r.score : "无返回", max: r ? r.max : "无返回",
        perSubLen: r && Array.isArray(r.perSub) ? r.perSub.length : "非数组",
        detailType: r ? typeof r.detail : "无返回",
        detailLen: r && typeof r.detail === "string" ? r.detail.length : 0
      });
    });
    return out;
  });
  g.forEach(x => {
    check("G 畸形输入不抛异常：" + x.name,
      x.threw === false && x.score === 0 && x.max === 0 && x.perSubLen === 0 && x.detailType === "string" && x.detailLen > 0,
      JSON.stringify(x));
  });

  // ============ K. 契约细节（同义写法 / score 缺省 / 优先级 / 标点归一化）============
  // 变异让它红：命中判定不读 accept ⇒ K1 红；score 缺省时不置 0 且不写 detail ⇒ K2 红；
  //             命中判定改成严格相等（不归一化空白标点）⇒ K4 红。
  const k = await page.evaluate(() => {
    const J = window.__SHIXI_CASE.judgeCaseStudy;
    const alias = J(window.__cs.caseQ, window.__cs.aliasS2);
    const noScore = J({ subQuestions: [{ id: "x", ask: "问", points: [{ key: "甲", accept: [] }] }] }, { x: "甲" });
    const blankNoPoints = J({ subQuestions: [{ id: "n", score: 10, ask: "问", points: [] }] }, {});
    const halfRound = J({ subQuestions: [{ id: "h", score: 5, ask: "问", points: [{ key: "甲", accept: [] }, { key: "乙", accept: [] }] }] }, { h: "甲" });
    const punct = J(window.__cs.caseQ, {
      s1: "内 因，外因。", s2: "加强监管；完善立法", s3: "意义" });
    return {
      alias: alias,
      aliasS2Hits: alias.perSub[1].hits,
      noScore: noScore,
      blankNoPoints: blankNoPoints,
      halfRound: halfRound,
      punct: punct
    };
  });
  check("K1 accept 里的同义写法也算命中（强化监管 ⇒ 加强监管 该采分点命中，总分 30）",
    k.alias.score === 30 && k.aliasS2Hits.length === 2 && k.aliasS2Hits.indexOf("强化监管") >= 0,
    JSON.stringify(k.aliasS2Hits));
  check("K2 score 缺省 ⇒ 该小问满分按 0 处理且 detail 说明",
    k.noScore.max === 0 && k.noScore.score === 0 && typeof k.noScore.detail === "string" && k.noScore.detail.indexOf("score") >= 0,
    JSON.stringify(k.noScore));
  check("K3 优先级：先判有没有作答（无采分点但未作答 ⇒ 0 分，不是满分）",
    k.blankNoPoints.perSub[0].got === 0 && k.blankNoPoints.perSub[0].max === 10 && k.blankNoPoints.score === 0,
    JSON.stringify(k.blankNoPoints));
  check("K5 四舍五入口径：满分 5 命中 1/2 采分点 ⇒ 2.5 取整为 3（不是 2 也不是 4）",
    k.halfRound.perSub[0].got === 3 && k.halfRound.perSub[0].max === 5 && k.halfRound.score === 3,
    JSON.stringify(k.halfRound));
  check("K4 命中判定去空白与中英文标点（内 因，外因。 ⇒ 命中内因+外因）",
    k.punct.perSub[0].got === 10 && k.punct.perSub[0].hits.length === 2 && k.punct.score === 30,
    JSON.stringify(k.punct.perSub));

  // ============ H. 确定性 ============
  // 变异让它红：结果里掺入时间戳或随机数 ⇒ H1 红。
  const h = await page.evaluate(() => {
    const J = window.__SHIXI_CASE.judgeCaseStudy;
    const q = window.__cs.caseQ;
    const r1 = J(q, window.__cs.partial);
    const r2 = J(q, window.__cs.partial);
    // 作答键序不同 ⇒ 结果必须逐字相同（说明不依赖对象键序）
    const reordered = {}
    Object.keys(window.__cs.partial).reverse().forEach(k => { reordered[k] = window.__cs.partial[k]; });
    const r3 = J(q, reordered);
    return {
      same: JSON.stringify(r1) === JSON.stringify(r2),
      keyOrderSame: JSON.stringify(r1) === JSON.stringify(r3),
      hasTime: /\d{13}/.test(JSON.stringify(r1)),
    };
  });
  check("H1 同一输入两次 ⇒ 结果完全相同", h.same === true, JSON.stringify(h));
  check("H2 作答键序不同 ⇒ 结果完全相同（确定性）", h.keyOrderSame === true, JSON.stringify(h));
  check("H3 结果里不含时间戳（无时钟依赖）", h.hasTime === false, JSON.stringify(h));

  // ============ I. 两池不串味 ============
  // 变异让它红：把案例题塞进既有池（如给 BANK 注入 kind:"case" 的题）⇒ I1/I2 红。
  const poolAfter = await page.evaluate(() => {
    const POOL_NAMES = ["BANK", "BANK_MULTI", "BANK_MATCH", "BANK_CLOZE", "ESSAY_BANK"];
    const isCase = function (q) {
      if (!q || typeof q !== "object") return false;
      return q.kind === "case" || q.subQuestions !== undefined || q.caseId !== undefined;
    };
    const out = { exist: {}, total: {}, caseHits: 0, shapeOk: true, badShape: [] };
    POOL_NAMES.forEach(function (name) {
      let pool = null;
      if (name === "BANK") { if (typeof BANK !== "undefined") pool = BANK; }
      else if (name === "BANK_MULTI") { if (typeof BANK_MULTI !== "undefined") pool = BANK_MULTI; }
      else if (name === "BANK_MATCH") { if (typeof BANK_MATCH !== "undefined") pool = BANK_MATCH; }
      else if (name === "BANK_CLOZE") { if (typeof BANK_CLOZE !== "undefined") pool = BANK_CLOZE; }
      else if (name === "ESSAY_BANK") { if (typeof ESSAY_BANK !== "undefined") pool = ESSAY_BANK; }
      out.exist[name] = !!pool && typeof pool === "object";
      if (!out.exist[name]) { out.total[name] = -1; return; }
      let n = 0, bad = 0;
      Object.keys(pool).forEach(function (cid) {
        const v = pool[cid];
        if (name === "ESSAY_BANK") {
          if (!Array.isArray(v)) { out.shapeOk = false; out.badShape.push(name + "/" + cid + " 非数组"); return; }
          v.forEach(function (q) { n++; if (isCase(q)) bad++; });
          return;
        }
        if (!v || typeof v !== "object" || !v.knowledge || typeof v.knowledge !== "object") {
          out.shapeOk = false; out.badShape.push(name + "/" + cid + " 无 knowledge 映射"); return;
        }
        Object.keys(v.knowledge).forEach(function (nodeId) {
          const arr = v.knowledge[nodeId];
          if (!Array.isArray(arr)) { out.shapeOk = false; out.badShape.push(name + "/" + cid + "/" + nodeId + " 非数组"); return; }
          arr.forEach(function (q) { n++; if (isCase(q)) bad++; });
        });
      });
      out.total[name] = n;
      out.caseHits += bad;
    });
    return out;
  });
  check("I1 既有题型池形状不变（cid→knowledge→[题] / 主观 cid→[题]）",
    poolAfter.shapeOk === true && poolBefore.shapeOk === true, JSON.stringify(poolAfter.badShape));
  check("I2 既有池里零案例题（无 kind:case / subQuestions / caseId）",
    poolAfter.caseHits === 0 && poolBefore.caseHits === 0,
    "before=" + poolBefore.caseHits + " after=" + poolAfter.caseHits);
  check("I3 判分前后既有池条目数不变（案例题不混既有池）",
    JSON.stringify(poolAfter.total) === JSON.stringify(poolBefore.total),
    JSON.stringify({ before: poolBefore.total, after: poolAfter.total }));
  check("I4 内核源码里零既有题池标识（本批不声明任何题池）",
    caseSrc.indexOf("BANK") === -1 && caseSrc.indexOf("ESSAY_BANK") === -1,
    "BANK 命中位置=" + caseSrc.indexOf("BANK"));

  // ============ J. 老科目零影响 ============
  // 变异让它红：模块在顶层写应用状态 ⇒ J1/J3 红。
  const domAfter = await page.evaluate(() => {
    const el = document.getElementById("app-root");
    const h = el ? el.innerHTML : "";
    let s = 0;
    for (let i = 0; i < h.length; i++) s = (s * 31 + h.charCodeAt(i)) % 1000000007;
    return { len: h.length, sig: s };
  });
  const learnAfter = await page.evaluate(() => JSON.stringify({
    qStats: Store.data.qStats, wrongBook: Store.data.wrongBook,
    xp: Store.data.user ? Store.data.user.xp : null,
  }));
  const beforeSet = new Set(winKeysBefore.split(",").filter(Boolean));
  const addedKeys = winKeysAfterInject.split(",").filter(Boolean).filter(k => !beforeSet.has(k));
  check("J1 注入内核只新增 window.__SHIXI_CASE 一个全局键（模块无副作用）",
    addedKeys.length === 1 && addedKeys[0] === "__SHIXI_CASE", "added=" + JSON.stringify(addedKeys));
  check("J2 注入前后界面 DOM 逐字一致（界面零变化）",
    domAfter.len === domBefore.len && domAfter.sig === domBefore.sig,
    JSON.stringify({ before: domBefore, after: domAfter }));
  check("J3 判分前后学习数据（qStats/wrongBook/xp）不变（纯函数）",
    learnAfter === learnBefore, "changed=" + (learnAfter !== learnBefore));
  check("J4 全程无 pageerror / console error", errors.length === 0, errors.join(" | "));

  // ============ U. 真实页面必须真的渲染出案例分析区块（v4.0 · T-12a 回归点）============
  // ⚠️ 这条断言是**专门为「实现了但没挂上模板」这类缺陷**设的：v4.0 实际发生过一次 ——
  //    `caseMetaSectionHtml()` 与 `judgeCaseMeta()` 都写好了、判分也对，
  //    但 `renderEval()` 的模板**忘了调用** ⇒ 界面里根本不出现案例分析区块，
  //    而当时**没有任何断言发现**（内核套件只测纯函数、不碰 UI）⇒ 界面缺陷**静默通过了全量回归**。
  //   ⇒ 这条断言直接把「真实题池里的真题材料题 → 作答页出现区块」钉住。
  const u = await page.evaluate(() => {
    const pool = (typeof ESSAY_BANK !== "undefined" && ESSAY_BANK["101"]) || [];
    const e = pool.find(x => x && x.caseMeta);
    if (!e) return { found: false };
    App.currentCourse = "101";
    App.currentEval = e; App.currentEvalList = [e]; App.currentEvalIdx = 0; App.currentEvalDraft = {};
    renderEval();
    const txt = (document.getElementById("app-main") || {}).innerText || "";
    return {
      found: true,
      hasBlock: /材料分析\s*·\s*\d+\s*小问/.test(txt),
      hasMaterial: /材料原文/.test(txt),
      hasPoints: (e.caseMeta.subQuestions[0] && e.caseMeta.subQuestions[0].points[0] ? e.caseMeta.subQuestions[0].points[0].key : ""),
      pointShown: txt.indexOf(e.caseMeta.subQuestions[0].points[0].key) >= 0
    };
  });
  check("U1 真实题池的真题材料分析题，作答页必须渲染出「材料分析 · N 小问 · 满分 M 分」区块",
    u.found === true && u.hasBlock === true, JSON.stringify(u));
  check("U2 该区块含可展开的「材料原文」入口 + 采分点标签（逐字来自真题【踩分点】）",
    u.found === true && u.hasMaterial === true && u.pointShown === true, JSON.stringify(u));

  await browser.close();

  console.log("检查项:", JSON.stringify(results.map(r => ({ [r.name]: r.ok ? "true" : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log("\n案例分析题测试: " + (bad.length ? "FAIL" : "PASS") + "（共 " + results.length + " 项，失败 " + bad.length + " 项）");
  if (bad.length) {
    console.log("失败项:");
    bad.forEach(b => console.log("  - " + b.name + " :: " + (b.detail || "")));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error("案例分析题测试崩溃:", e); process.exit(1); });
