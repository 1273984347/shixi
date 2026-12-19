/**
 * diagram-design 皮肤一致性门禁
 *
 * 为什么需要它：
 *   ① 项目根 `.diagram-design` marker 的语法极严 —— 必须是**恰好一行** `profile: <slug>`。
 *      多一行注释/前言 ⇒ 整个 marker 被判非法 ⇒ 插件静默回退到出厂默认橘色皮肤，
 *      而图已经生成完毕 ⇒ **图与项目品牌分叉且无人察觉**。这是「以为套了皮肤其实没套」的根因。
 *   ② profile 里存的是 token **副本**，而应用真值在 `src/styles/01-design-system.css` 的 `:root`。
 *      应用改主题色后若不同步 profile ⇒ 图用旧色、应用用新色 ⇒ 视觉分叉。
 *      本脚本把「副本 vs 真值」变成可执行判据，而不是靠记性。
 *   ③ 人读版 `docs/architecture/diagram-style.md` 与机读版 profile 是两份 ⇒ 也会分叉 ⇒ 一并校验。
 *
 * 用法：node scripts/check-diagram-profile.js
 * 退出码：0 = 全部一致；1 = 有不一致（打印具体项）
 *
 * 注：profile 位于**用户目录** `~/.diagram-design/profiles/`（不在插件安装目录里），
 *     故插件被托管更新不会丢皮肤；本脚本只读不写。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const MARKER = path.join(ROOT, '.diagram-design');
const PROFILE_DIR = path.join(os.homedir(), '.diagram-design', 'profiles');
const CSS_PATH = path.join(ROOT, 'src', 'styles', '01-design-system.css');
const DOC_PATH = path.join(ROOT, 'docs', 'architecture', 'diagram-style.md');

// 插件当前 schema 要求的语义角色（references/style-guide.md 的 Semantic roles 表）
const SEMANTIC_ROLES = ['paper', 'paper-2', 'ink', 'muted', 'soft', 'rule', 'rule-solid', 'accent', 'accent-tint', 'link'];
// 插件当前 schema 要求的排版角色（Typography 表）
const TYPO_ROLES = ['title', 'node-name', 'sublabel', 'eyebrow', 'arrow-label', 'callout'];

// 语义角色 → 应用 CSS 变量（薄荷绿系为 accent 深色的真值：--theme-success-deep）
const CSS_MAP = {
  'paper': '--theme-bg',
  'paper-2': '--theme-surface',
  'ink': '--theme-text',
  'muted': '--theme-text-secondary',
  'soft': '--theme-text-light',
  'rule-solid': '--theme-border',
  'accent': '--theme-primary',
  'accent-deep': '--theme-success-deep',
  'link': '--theme-accent'
};
// 由「另一个 CSS 变量的 rgb 三元组」派生的两个角色
const CSS_RGB_MAP = {
  'accent-tint': '--theme-primary-rgb',
  'rule': '--theme-text'
};

let fail = 0;
const ok = (m) => console.log('[OK] ' + m);
const bad = (m) => { fail++; console.log('[FAIL] ' + m); };

function normHex(v) {
  if (v == null) return null;
  let h = String(v).trim().toLowerCase();
  const m = h.match(/^#([0-9a-f]{3})$/);
  if (m) h = '#' + m[1].split('').map((c) => c + c).join('');
  return h;
}
function normRgb(v) {
  if (v == null) return null;
  const s = String(v).trim();
  // CSS 侧可能是 hex（--theme-text = #3c3c3c），profile 侧是 rgba(...) ⇒ 统一归一到三元组
  const h = normHex(s);
  if (h && /^#[0-9a-f]{6}$/.test(h)) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  const m = s.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
// 从 markdown 表里取「role → 值」映射：行首 | `role` | ... | `值` |
function roleMap(text, valueCol) {
  const map = {};
  const re = new RegExp('^\\|\\s*\`([a-z0-9-]+)\`\\s*\\|([^|]*)\\|([^|]*)\\|', 'gm');
  let m;
  while ((m = re.exec(text)) !== null) {
    const role = m[1];
    const cell = valueCol === 2 ? m[2] : m[3];
    const vm = cell.match(/\`([^\`]+)\`/);
    if (vm) map[role] = vm[1];
  }
  return map;
}

// ---- ① marker ----
let slug = null;
if (!fs.existsSync(MARKER)) {
  bad('marker 缺失：' + MARKER + '（内容须恰好一行 `profile: <slug>`）');
} else {
  const raw = fs.readFileSync(MARKER, 'utf8');
  const m = raw.match(/^profile: ([a-z0-9][a-z0-9-]{0,63})\r?\n$/);
  if (!m) {
    bad('marker 语法非法（必须恰好一行 `profile: <slug>`）：' + JSON.stringify(raw));
  } else {
    slug = m[1];
    ok('marker 语法通过，slug = ' + slug);
  }
}

// ---- ② profile ----
let profile = '';
if (slug) {
  const p = path.join(PROFILE_DIR, slug + '.md');
  if (!fs.existsSync(p)) {
    bad('profile 缺失：' + p);
  } else {
    profile = fs.readFileSync(p, 'utf8');
    const hc = (profile.match(/diagram-design-profile/g) || []).length;
    if (hc !== 1) bad('profile header 数量异常 = ' + hc + '（应恰好 1）');
    else ok('profile header 唯一');
    if (!profile.includes('slug: ' + slug)) bad('profile header 的 slug 与 marker 指向不一致');
    if (!profile.includes('### Semantic roles')) bad('profile 缺 `### Semantic roles` 表');
    else ok('profile 含 Semantic roles 表');
    if (!profile.includes('## Typography')) bad('profile 缺 `## Typography` 表');
    else ok('profile 含 Typography 表');
    const missS = SEMANTIC_ROLES.filter((r) => !profile.includes('| \`' + r + '\` |'));
    const missT = TYPO_ROLES.filter((r) => !profile.includes('| \`' + r + '\` |'));
    if (missS.length) bad('profile 缺语义角色行：' + missS.join(', '));
    else ok('profile 语义角色齐全（' + SEMANTIC_ROLES.length + '/' + SEMANTIC_ROLES.length + '）');
    if (missT.length) bad('profile 缺排版角色行：' + missT.join(', '));
    else ok('profile 排版角色齐全（' + TYPO_ROLES.length + '/' + TYPO_ROLES.length + '）');
    if (/fonts\.googleapis\.com/.test(profile)) bad('profile 含 Google Fonts 外链（本项目禁外链硬约束）');
    else ok('profile 无外链字体');
  }
}

// ---- ③ CSS 真值 → profile ----
if (profile && fs.existsSync(CSS_PATH)) {
  const css = fs.readFileSync(CSS_PATH, 'utf8');
  const block = css.match(/^:root\s*\{([\s\S]*?)\n\}/m);
  if (!block) {
    bad('未在 ' + path.relative(ROOT, CSS_PATH) + ' 里找到首个 :root 块');
  } else {
    const vars = {};
    for (const line of block[1].split('\n')) {
      const m = line.match(/^\s*(--[a-z0-9-]+)\s*:\s*([^;]+);/);
      if (m) vars[m[1]] = m[2].trim();
    }
    const pMap = roleMap(profile, 3);
    for (const [role, cssVar] of Object.entries(CSS_MAP)) {
      const pv = pMap[role];
      const cv = vars[cssVar];
      if (pv == null) { bad('profile 里没有角色 ' + role); continue; }
      if (cv == null) { bad('CSS 里没有变量 ' + cssVar); continue; }
      const a = normHex(pv), b = normHex(cv);
      if (a !== b) bad('token 漂移 ' + role + '：profile=' + pv + ' vs CSS ' + cssVar + '=' + cv);
      else ok('token 一致 ' + role + ' = ' + a + ' (' + cssVar + ')');
    }
    for (const [role, cssVar] of Object.entries(CSS_RGB_MAP)) {
      const pv = pMap[role];
      const cv = vars[cssVar];
      if (pv == null) { bad('profile 里没有角色 ' + role); continue; }
      if (cv == null) { bad('CSS 里没有变量 ' + cssVar); continue; }
      const a = normRgb(pv), b = normRgb(cv);
      if (!a || !b) { bad('无法解析 rgb：' + role + ' profile=' + pv + ' CSS ' + cssVar + '=' + cv); continue; }
      if (a.join(',') !== b.join(',')) bad('token 漂移 ' + role + '：profile=' + pv + ' vs CSS ' + cssVar + '=' + cv);
      else ok('token 一致 ' + role + ' = rgb(' + a.join(',') + ') (' + cssVar + ')');
    }
  }
}

// ---- ④ 安装版工作副本未被污染（marker-first 语义）----
// marker-first 直读 profile，**不把 profile 覆盖到插件安装目录的工作副本**。
// 若工作副本被 copy-over 污染（带 profile header 或 accent 已被改成项目绿），
// 说明有人用过 `load/switch` 而非 marker 流程 ⇒ 插件托管更新会冲掉皮肤，且多工作区会互相串味。
const INSTALLED = path.join(
  process.env.DIAGRAM_DESIGN_SKILL_DIR || '',
  'references', 'style-guide.md'
);
if (process.env.DIAGRAM_DESIGN_SKILL_DIR && fs.existsSync(INSTALLED)) {
  const inst = fs.readFileSync(INSTALLED, 'utf8');
  const headed = /diagram-design-profile/.test(inst);
  const acc = inst.match(/\|\s*\`accent\`\s*\|[^|]*\|\s*\`([^\`]+)\`/);
  if (headed) bad('插件安装目录的工作副本被 copy-over 污染（带 profile header）⇒ 应改用 marker 流程');
  else ok('插件安装目录的工作副本未被污染（无 profile header）');
  if (acc && normHex(acc[1]) === '#58cc02') bad('插件工作副本的 accent 已被改成项目绿 ⇒ 皮肤被 copy-over 覆盖');
  else ok('插件工作副本 accent 仍是出厂默认（' + (acc ? acc[1] : '未识别') + '）⇒ 皮肤隔离存放');
} else {
  console.log('[SKIP] 未提供 DIAGRAM_DESIGN_SKILL_DIR ⇒ 跳过安装目录污染检查');
}

// ---- ⑤ 人读版文档 ↔ profile ----
if (profile && fs.existsSync(DOC_PATH)) {
  const doc = fs.readFileSync(DOC_PATH, 'utf8');
  const dMap = roleMap(doc, 2);
  const pMap = roleMap(profile, 3);
  const watched = Object.keys(CSS_MAP).concat(Object.keys(CSS_RGB_MAP));
  let mismatch = 0;
  for (const role of watched) {
    if (dMap[role] == null) continue;      // 文档未列该角色 ⇒ 跳过
    if (pMap[role] == null) continue;
    const a = normHex(dMap[role]), b = normHex(pMap[role]);
    if (a !== b) { bad('文档与 profile 不一致 ' + role + '：doc=' + dMap[role] + ' vs profile=' + pMap[role]); mismatch++; }
  }
  if (!mismatch) ok('人读版文档与 profile 的 token 一致');
} else if (profile) {
  bad('人读版文档缺失：' + DOC_PATH);
}

console.log('');
if (fail) {
  console.log('FAIL  ' + fail + ' 项不一致');
  process.exit(1);
}
console.log('PASS  diagram-design 皮肤与项目设计系统完全一致');
process.exit(0);
