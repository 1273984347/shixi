/**
 * 时习 · 课程源文件 frontmatter 合规审计（诊断工具，非测试套件）
 *
 * 用途：审计报告里引用「资料仓 N 处 frontmatter 违规」这类**数字**时，
 *  必须给出**统一口径 + 可复跑的命令**，否则数字会漂（曾出现同一指标两个互斥数值）。
 *  本脚本固定口径，输出可被报告直接引用。
 *
 * 口径（写死在此，报告引用时必须同步引用本段）：
 *  - 扫描范围：各课程目录下**全部 .md**（含子目录）；课程根的 `README.md` 豁免源格式。
 *  - 必需键：course / course_name / file_type / source / updated_at
 *      （note 可选；exam 为条件必填，不计入违规）。
 *  - 计数单位：**按文件计**，一个文件最多计 1 次违规（不叠加 key/type 两类）。
 *  - 无 frontmatter 整份计 1 次。
 *
 * 用法：node tools/frontmatter-audit.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { MAT_ROOT, DEPOT_ROOT, COURSE_DIRS, DEPOT_DIRS, COURSE_REGISTRY } = require('../lib/paths');   // 资料路径唯一真相源（v3.78.0）
// ⚠️ 课程目录路径来自 lib/paths.js（唯一真相源，v3.78.0）——别在此硬编码资料目录名。
const COURSES = [
  ...DEPOT_DIRS.map(d => DEPOT_ROOT + '/' + d),
  ...Object.keys(COURSE_DIRS).map(cid => MAT_ROOT + '/' + COURSE_DIRS[cid])
];
// ⚠️ v3.113.0：原先按「MAT_ROOT + 目录名」判定是否强制 ⇒ **漏掉了源在资料仓的已接入科目**
//   （00504 / 808 的 sourceRoot='depot'）⇒ 红灯数字偏小、报「0」时其实没查全。
//   ⇒ 改为按注册表的 sourceRoot 解析**真实源路径**；再叠加「受强制集合」：
//   · 源在已接入题库目录的已接入科目（15043/15044/15040/101/201）⇒ 强制；
//   · 00504（源在资料仓，但 AGENTS「源文件格式规范」单点声明**本规范对 00504 已强制**）⇒ 强制；
//   · 808（源在资料仓，但**已接入管线且有题在库** ⇒ 单选 60 + 主观题 152）⇒ v3.114.0 已按 00504
//     同款补齐 24 份 frontmatter ⇒ **纳入强制**，AGENTS 豁免清单里的 808 同时移除（T-07 裁决）。
const COURSE_SRC_PATH = {};
for (const [cid, c] of Object.entries(COURSE_REGISTRY)) {
  if (!c.inPipeline) continue;
  const root = c.sourceRoot === 'depot' ? DEPOT_ROOT : MAT_ROOT;
  COURSE_SRC_PATH[cid] = root + '/' + c.dir;
}
//   · 808（源在资料仓，但**已接入管线且有题在库** ⇒ 60 单选 + 152 主观题）⇒ v3.113.0 已按 00504
//     同款补齐 24 份 frontmatter ⇒ **纳入强制**，AGENTS 豁免清单里的 808 同时移除（见 T-07 裁决）。
const EXEMPT_DIRS = new Set();   // v3.113.0：808 补齐后不再豁免（若将来要豁免某科目，须在此显式列出并登记待办）
const CONNECTED = new Set(Object.values(COURSE_SRC_PATH).filter(p => !EXEMPT_DIRS.has(path.basename(p))));
const REQUIRED = ['course', 'course_name', 'file_type', 'source', 'updated_at'];
// AGENTS.md「源文件格式规范」受控词表
const FILE_TYPES = new Set([
  '真题', '真题（预览版）', '真题汇编', '补充题库', '主观题库', '章节练习', '模拟试卷',
  '教材整理', '主观题答案集', '主观题合并索引', '客观题高频考点索引', '主观题答题模板', '多选题补充题库'
]);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.md')) out.push(p);
  }
  return out;
}

const rows = [];
let totalFiles = 0, totalBad = 0;

for (const c of COURSES) {
  const dir = path.join(ROOT, c);
  if (!fs.existsSync(dir)) continue;
  const list = walk(dir).filter(f => !(path.dirname(f) === dir && path.basename(f) === 'README.md'));
  let bad = 0, noFm = 0, badKey = 0, badType = 0, badShape = 0;
  for (const f of list) {
    totalFiles++;
    // ⚠️ v3.113.0：**BOM 容错** —— UTF-8 BOM（EF BB BF）会让 `/^---/` 匹配失败
    //   ⇒ 带 BOM 的文件会被误判成「无 frontmatter」（实测：808 的 24 份**全都**带 BOM 且**都有** frontmatter，
    //   却全被判「无FM」）⇒ 读入时剥掉 BOM 再判。
    const txt = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
    const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    if (!m) { bad++; noFm++; continue; }
    const fm = {};
    const fmLines = m[1].split(/\r?\n/);
    for (const line of fmLines) {
      const kv = line.match(/^([A-Za-z_]+)\s*:\s*(.*)$/);
      if (kv) fm[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
    }
    const lack = REQUIRED.filter(k => !fm[k]);
    const badFt = fm.file_type && !FILE_TYPES.has(fm.file_type);
    // v3.113.0：**畸形 frontmatter** 判据（堵「假合规」）——
    //   ⚠ 真实踩过：`note: "…"---`（结束分隔符粘在最后一行尾）⇒ 上面的惰性正则会一路吃到
    //     文中某个 `---` 分隔线才闭合 ⇒ fm 里照样能捞到 5 个必需键 ⇒ **被判成合规**，
    //     但 YAML 块根本不是合法 frontmatter。⇒ 追加判据：块内每行必须是 kv 或注释，且块长有上限。
    const malformed = fmLines.some(l => l.trim() !== '' && !/^\s*#/.test(l) && !/^[A-Za-z_]+\s*:/.test(l))
      || fmLines.length > 20;
    if (lack.length || badFt || malformed) {
      bad++;
      if (lack.length) badKey++;
      if (badFt) badType++;
      if (malformed) badShape++;
    }
  }
  totalBad += bad;
  rows.push({ course: c, connected: CONNECTED.has(c), files: list.length, bad, noFm, badKey, badType, badShape });
}

console.log('── 课程源文件 frontmatter 合规审计（按文件计）──');
console.log('课程'.padEnd(22) + '接入'.padEnd(6) + '文件'.padStart(5) + '违规'.padStart(6) +
            '无FM'.padStart(6) + '缺键'.padStart(6) + '坏type'.padStart(7) + '畸形'.padStart(6));
for (const r of rows) {
  console.log(
    r.course.padEnd(22) + (r.connected ? '是' : '否').padEnd(6) +
    String(r.files).padStart(5) + String(r.bad).padStart(6) +
    String(r.noFm).padStart(6) + String(r.badKey).padStart(6) + String(r.badType).padStart(7) +
    String(r.badShape).padStart(6));
}
const unconnectedBad = rows.filter(r => !r.connected).reduce((s, r) => s + r.bad, 0);
const connectedBad = rows.filter(r => r.connected).reduce((s, r) => s + r.bad, 0);
console.log('\n扫描 .md 共 ' + totalFiles + ' 份');
console.log('已接入科目违规：' + connectedBad + '（期望 0）');
console.log('资料仓违规：**' + unconnectedBad + ' 份文件**（按文件计，一文件最多计 1 次）');
console.log('口径：必需键 = course/course_name/file_type/source/updated_at；note 可选；exam 条件必填不计；');
console.log('      畸形 = frontmatter 块内含非 kv/注释行，或块长 > 20 行（v3.113.0 起，堵「假合规」）。');
// ⚠️ 畸形判据的**已知边界**：本仓约定 frontmatter 为**单行 kv**；若将来要写多行 YAML（折行值），
//   该块会含非 kv 行而被判「畸形」⇒ 届时先放宽此判据，别去改源文件。
//
// v5.0.x（开源计划 B2）· 空扫 fail-closed：数据根缺失 / 无任何 .md ⇒ 判红（此前 0 份文件 ⇒ 违规 0 ⇒ PASS 假绿）
if (totalFiles === 0) {
  console.error('✗ 未扫描到任何课程源 .md（数据根缺失或为空）⇒ 空输入不得放行');
  process.exit(1);
}
// `--strict`（v3.113.0）：**门禁模式**——已接入科目违规 > 0 即 exit 1（已串进 npm test）。
//   理由：诊断工具只是「看一眼」，修好的状态没有闸门 ⇒ 将来改文件可能悄悄重新引入违规。
if (process.argv.includes('--strict') && connectedBad > 0) {
  console.error('✗ 已接入科目 frontmatter 违规 ' + connectedBad + ' 处（期望 0）⇒ 跑 node tools/frontmatter-audit.js 看逐文件明细');
  process.exit(1);
}
