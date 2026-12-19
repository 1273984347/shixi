/**
 * 时习 · v4.0 B1 批 · 变异验证脚本（可复跑的「判据是否假绿」证伪器）
 *
 * 为什么需要它：门禁与回归套件**自己也会失真** —— 判据写得太宽或提取逻辑有洞时，
 *   真相源被破坏它仍报绿。本脚本在**副本**上注入 13 种缺陷，逐个确认对应判据会判红。
 *
 * 用法：node tools/mutation-verify.js
 *   · 全程只写 tmp 目录（仓库根下的 tmpe/mut/），**不碰真实 src/ 与 index.html**。
 *   · 门禁变异：复制门禁 + 两个源文件到副本 ⇒ 注入缺陷 ⇒ 跑副本门禁 ⇒ 期望 exit ≠ 0。
 *   · 套件变异：复制 index.html ⇒ 注入缺陷 ⇒ 用 SHIXI_APP_URL 指向副本跑套件 ⇒ 期望 exit ≠ 0。
 *
 * ⚠️ 新增判据时**必须**在这里补一条对应变异 —— 否则「判据恒绿」没人能发现。
 */
const fs = require("fs");
const path = require("path");
const { execSync, execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const MUT = path.join(ROOT, "tmpe", "mut");
const APP = path.join(MUT, "index.html").replace(/\\/g, "/");

function cp(src, dst) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
function readSrc(rel) { return fs.readFileSync(path.join(ROOT, rel), "utf8"); }

const gateCases = [
  { name: "G1 改 _qFp（判据① 应红）",
    core: null, store: (s) => s.replace('.replace(/[^\\u4e00-\\u9fff\\d]/g, "").slice(0, 40);', '.replace(/[^\\u4e00-\\u9fff\\d]/g, "").slice(0, 41);') },
  { name: "G2 改 SCHEMA_MIGRATIONS[1]（判据② 应红）",
    core: (s) => s.replace("if (u.examDay === undefined) u.examDay = null;", "if (u.examDay === undefined) u.examDay = undefined;"), store: null },
  { name: "G3 迁移[2] 写 d.user.xp（判据③ 词表补全后应红）",
    core: (s) => s.replace("if (!(\"eventSeq\" in d)) d.eventSeq = 0;", "if (!(\"eventSeq\" in d)) d.eventSeq = 0;\n    d.user.xp = 0;"), store: null },
  { name: "G4 迁移[2] 写未登记路径 d.user.deviceId（判据⑥ 应红）",
    core: (s) => s.replace("if (!(\"eventSeq\" in d)) d.eventSeq = 0;", "if (!(\"eventSeq\" in d)) d.eventSeq = 0;\n    d.user.deviceId = \"x\";"), store: null },
  { name: "G5 迁移[2] 里 delete d.qflags（判据③ 词表应红）",
    core: (s) => s.replace("if (!(\"eventSeq\" in d)) d.eventSeq = 0;", "if (!(\"eventSeq\" in d)) d.eventSeq = 0;\n    delete d.qflags;"), store: null },
  { name: "G6 DATA_SCHEMA_VERSION 改成 3（判据④ 应红）",
    core: (s) => s.replace("const DATA_SCHEMA_VERSION = 2;", "const DATA_SCHEMA_VERSION = 3;"), store: null },
  { name: "G7 独立键蹭主键前缀（判据⑤ 应红）",
    core: (s) => s.replace('const DEVICE_KEY = "zk_quiz_device_v1";', 'const DEVICE_KEY = "zk_quiz_app_v1_device";'), store: null },
  { name: "G9 迁移[2] 里 delete d.events（词表不覆盖 ⇒ 只有判据⑥ 的 delete 形态能抓到）",
    core: (s) => s.replace("if (!(\"eventSeq\" in d)) d.eventSeq = 0;", "if (!(\"eventSeq\" in d)) d.eventSeq = 0;\n    delete d.events;"), store: null },
  { name: "G8 回退路径表漏一个版本（判据⑥ 键集合应红）",
    core: (s) => s.replace("const MIGRATION_ADDED_PATHS = {\n  1: [\"user.darkMode\", \"user.examDay\"],", "const MIGRATION_ADDED_PATHS = {"), store: null }
];

function runGateCase(c) {
  cp(path.join(ROOT, "scripts", "check-schema2.js"), path.join(MUT, "scripts", "check-schema2.js"));
  let core = readSrc("src/js/02-core.js");
  let store = readSrc("src/js/03-store.js");
  if (c.core) core = c.core(core);
  if (c.store) store = c.store(store);
  cp(path.join(ROOT, "src", "js", "02-core.js"), path.join(MUT, "src", "js", "02-core.js"));
  cp(path.join(ROOT, "src", "js", "03-store.js"), path.join(MUT, "src", "js", "03-store.js"));
  fs.writeFileSync(path.join(MUT, "src", "js", "02-core.js"), core, "utf8");
  fs.writeFileSync(path.join(MUT, "src", "js", "03-store.js"), store, "utf8");
  try {
    execFileSync("node", [path.join(MUT, "scripts", "check-schema2.js")], { stdio: "pipe" });
    return { name: c.name, caught: false };
  } catch (e) {
    return { name: c.name, caught: true };
  }
}

const suiteCases = [
  { name: "S1 回退不删 events（H2 应红）",
    apply: (s) => s.replace("applyRollbackRecipe(this.data, recipe.paths);", "applyRollbackRecipe(this.data, []);") },
  { name: "S2 回退不删 user.* 路径（H3 应红）",
    apply: (s) => s.replace("applyRollbackRecipe(this.data, recipe.paths);", "applyRollbackRecipe(this.data, recipe.paths.filter(function(p){ return p.indexOf('user.') !== 0; }));") },
  { name: "S3 回退标记写死 1（H4 应红）",
    apply: (s) => s.replace("localStorage.setItem(SCHEMA_KEY, String(from));", "localStorage.setItem(SCHEMA_KEY, String(DATA_SCHEMA_VERSION - 1));") },
  { name: "S4 迁移后不落盘（J1 应红）",
    apply: (s) => s.replace("try { this.save(); this.flush(); } catch (e) { /* 忽略 */ }\n      // 版本标记回写", "/* 变异：不落盘 */\n      // 版本标记回写") }
];

function runSuiteCase(c) {
  const html = readSrc("index.html");
  const out = c.apply(html);
  if (out === html) return { name: c.name, caught: false, note: "替换未命中（源码形态已变 ⇒ 该变异需更新）" };
  fs.mkdirSync(MUT, { recursive: true });
  fs.writeFileSync(path.join(MUT, "index.html"), out, "utf8");
  try {
    execFileSync("node", [path.join(ROOT, "tests", "schema2-test.js")], { stdio: "pipe", env: { ...process.env, SHIXI_APP_URL: "file:///" + APP } });
    return { name: c.name, caught: false };
  } catch (e) {
    return { name: c.name, caught: true };
  }
}

const all = gateCases.map(runGateCase).concat(suiteCases.map(runSuiteCase));
all.forEach(r => console.log((r.caught ? "✓ 捕获 " : "✗ 漏网 ") + r.name + (r.note ? " (" + r.note + ")" : "")));
const missed = all.filter(r => !r.caught);
console.log("\n变异验证：" + (missed.length ? "FAIL（漏网 " + missed.length + " 项）" : "PASS（" + all.length + " 项全部被捕获）"));
process.exit(missed.length ? 1 : 0);
