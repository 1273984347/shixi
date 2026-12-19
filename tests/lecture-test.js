const fs = require("fs");
const path = require("path");
const { launchApp } = require("./common");
const { COURSE_REGISTRY, courseDir, DATA_ROOT } = require("../lib/paths");
const REPO = path.join(__dirname, "..");
if (DATA_ROOT === 'sample') {
  console.log("lecture-test: SKIP（minimal sample 样例快照不含 808 艺术史综合数据；私有仓 资料/ 下全量运行）");
  process.exit(0);
}
let failed = 0;
const results = [];
function check(name, cond, detail) { results.push({ name, ok: !!cond, detail }); if (!cond) failed++; }

// ============ 注册层（纯 Node）============
const reg = COURSE_REGISTRY["808"];
check("808 已注册为资料型科目", !!reg, JSON.stringify(reg || null));
check("808 源根在资料仓（sourceRoot=depot）", reg && reg.sourceRoot === "depot", "sourceRoot=" + (reg && reg.sourceRoot));
check("808 只抽主观题（essayOnly）", reg && reg.essayOnly === true, "essayOnly=" + (reg && reg.essayOnly));
const depDir = path.join(REPO, courseDir("808"));
check("808 源目录真实存在", fs.existsSync(depDir), depDir);

// ============ 产物层（纯 Node）============
const bank = JSON.parse(fs.readFileSync(path.join(REPO, "parsed_bank.json"), "utf8"));
const E808 = bank.essays["808"] || [];
check("808 主观题已入库（≥150 道）", E808.length >= 150, "got=" + E808.length);
check("每题答案非空且 ≥20 字", E808.every(e => (e.answer || "").replace(/\s/g, "").length >= 20), "最短=" + Math.min.apply(null, E808.map(e => (e.answer || "").replace(/\s/g, "").length)));
// ⚠️ v3.96.0：808 **不再没有单选题** —— 三套模拟卷的 60 道单选**有独立答案区**
//   （'## 一、单项选择题' + '1. B 2. B …'）⇒ 已由单选专抽器 lib/lecture-single.js 接入。
//   v3.85.0 的「单选池为空」断言正是**旧前提下侥幸通过**的那类（见 AGENTS.md 沉淀的同族纪律）。
const S808 = bank.single["808"] || [];
check("808 单选池 = 60 道（v3.96.0 接入三套模拟卷）", S808.length === 60, "单选=" + S808.length);
check("808 单选**全部有答案**（独立答案区已回填，不破「无答案题为 0」底线）",
  S808.length > 0 && S808.every(q => !!q.ans), "有答案=" + S808.filter(q => q.ans).length);
const nodeMap = JSON.parse(fs.readFileSync(path.join(REPO, "data", "node-map.json"), "utf8"));
const nodeIds = (nodeMap.courses["808"] || []).map(n => n.id);
const badNode = E808.filter(e => nodeIds.indexOf(e.nodeId) < 0);
check("每道题的 nodeId 都在知识树节点里（否则不可达）", badNode.length === 0, "越界=" + badNode.length + (badNode[0] ? " 例:" + badNode[0].nodeId : ""));
const stems = E808.map(e => e.stem);
check("入库后 stem 无重复（跨文件同题已合并）", stems.length === new Set(stems).size, "题数=" + stems.length + " 去重=" + new Set(stems).size);

// ============ 应用层（Playwright）============
(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900 });
  const r = await page.evaluate(() => {
    const out = {};
    App.currentCourse = "808";
    App.currentView = "map"; App.currentTree = "knowledge";
    try { renderMain(); out.map = "ok"; } catch (e) { out.map = "ERR: " + e.message; }
    out.nodeCount = (KNOWLEDGE_TREE["808"] || []).length;
    out.metas = Array.from(document.querySelectorAll(".node-meta")).map(m => m.textContent.trim()).slice(0, 3);
    // 有题的节点数（review 兜底节点无题 ⇒ 不该有「主观题」按钮 ⇒ 不能按节点总数断言）
    out.nodesWithEssays = Array.from(document.querySelectorAll(".node-meta")).filter(m => /题主观/.test(m.textContent)).length;
    out.essayBtns = document.querySelectorAll(".tree-node button").length;
    out.essays = (ESSAY_BANK["808"] || []).length;
    try {
      App.currentNode = { type: "essay", id: "cn-art-history-terms", course: "808" };
      renderMain();
      out.essayView = "ok";
    } catch (e) { out.essayView = "ERR: " + e.message; }
    const probe = (v) => { try { App.currentView = v; renderMain(); return "ok"; } catch (e) { return "ERR: " + e.message; } };
    out.views = { stats: probe("stats"), plan: probe("plan"), profile: probe("profile"), cards: probe("cards"), keypoints: probe("keypoints"), onepager: probe("onepager") };
    const q = dailyQuota();
    out.quotaMc = q.mc;
    out.quotaCourses = (q.courses || []).length;
    out.selfExamOk = getNodeQuestions("15043", "knowledge", "opium-war").filter(x => x.match || x.multi).length === 0;
    out.k101Ok = getNodeQuestions("101", "knowledge", "ma-yuan").length > 0;
    out.k201Ok = getNodeQuestions("201", "knowledge", "reading-b").length > 0;
    return out;
  });
  check("808 知识树渲染不崩", r.map === "ok", r.map);
  // ⚠️ v3.96.0：808 接入 60 道单选后，知识树由 11 节点 ⇒ **14 节点**（+3 个单选节点，排在树首）。
  check("808 知识树 14 个节点（11 主观 + 3 单选）", r.nodeCount === 14, "got=" + r.nodeCount);
  // ⚠️ v3.96.0：题数显示口径 —— 「无单选科目不显示 0 题单选」这条已随 808 接入单选而变：
  //   ① 单选节点显示「N 题单选」；② 主观题节点仍显示「N 题主观」；③ **空节点**显示「⏳ 待接入」；
  //   ④ **未解锁节点**显示「🔒 未解锁」（顺序解锁链，与既有三门自考同口径）。
  //   ⇒ 断言改为「每个节点的副标题都属于这四种合法形态之一」。
  check("节点题数显示合规（题单选 / 题主观 / 待接入 / 未解锁）",
    r.metas.every(m => /题主观|题单选|待接入|未解锁/.test(m)), JSON.stringify(r.metas));
  check("有题节点都有「主观题」入口（review 兜底节点无题，不计）", r.essayBtns >= r.nodesWithEssays, "按钮=" + r.essayBtns + " 有题节点=" + r.nodesWithEssays);
  check("808 主观题已到应用侧", r.essays >= 150, "got=" + r.essays);
  check("主观题练习视图可用", r.essayView === "ok", r.essayView);
  const badViews = Object.keys(r.views || {}).filter(k => r.views[k] !== "ok");
  check("无单选科目下其余视图均不崩", badViews.length === 0, "崩=" + badViews.join(","));
  check("每日配额未因无单选科目而算歪", r.quotaMc > 0, "mc=" + r.quotaMc);
  check("三门自考抽题不受影响", r.selfExamOk === true);
  check("101 / 201 抽题不受影响", r.k101Ok === true && r.k201Ok === true);
  check("页面无 JS 错误", errors.length === 0, JSON.stringify(errors).slice(0, 300));
  await browser.close();
  for (const r2 of results) { console.log((r2.ok ? "  ✓ " : "  ✗ ") + r2.name + (r2.detail ? "  ::  " + r2.detail : "")); }
  console.log("\n资料型科目专项测试: " + (failed ? "FAIL（" + failed + " 项）" : "PASS（" + results.length + " 项）"));
  if (failed) process.exit(1);
})();
