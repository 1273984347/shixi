/**
 * 图集全量自检门禁（diagram-design）
 *
 * 做什么：把「每张图集都要过插件自检 + bbox 零溢出」从人工记忆变成一条可复跑命令。
 *   对 docs/ 下**全部**图集 HTML 逐个跑：
 *     ① 插件自带 self_check.py（可访问性 SVG 契约 + 单文件安全 + 动效契约）
 *     ② tools/arch-shots.js（bbox 溢出量测，溢出即 exit 1）
 *   任一图集不过 ⇒ 本脚本 exit 1。
 *
 * 为什么值得单独一个脚本：图集会越攒越多（在线版 6 张 / 当前实现 5 张 / 故事地图 2 张 /
 * 技术债 2 张…），逐个手敲命令迟早漏；而"漏跑自检"恰好是图面缺陷能溜进仓库的路径。
 *
 * 用法：
 *   node scripts/check-diagrams.js            # 全量
 *   node scripts/check-diagrams.js --shot     # 附带跑截图（产物落 tmpe/arch-shots/<stem>/）
 *
 * 插件路径解析顺序：
 *   ① 环境变量 DIAGRAM_DESIGN_SKILL_DIR
 *   ② 自动探测 ~/.minimax/v2/plugin-cache 下任意层级的 skills/diagram-design
 *
 * 退出码：0 = 全部图集通过；1 = 有图集不过（打印具体文件与原因）
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WANT_SHOTS = process.argv.includes('--shot');

// ---- 找插件 ----
function findSkillDir() {
  const env = process.env.DIAGRAM_DESIGN_SKILL_DIR;
  if (env && fs.existsSync(path.join(env, 'scripts', 'self_check.py'))) return env;
  const cache = path.join(os.homedir(), '.minimax', 'v2', 'plugin-cache');
  if (!fs.existsSync(cache)) return null;
  const stack = [[cache, 0]];
  while (stack.length) {
    const [dir, depth] = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const full = path.join(dir, e.name);
      if (e.name === 'diagram-design' && fs.existsSync(path.join(full, 'scripts', 'self_check.py'))) return full;
      if (depth < 6) stack.push([full, depth + 1]);
    }
  }
  return null;
}

// ---- 收集图集 ----
function collectHtml(dir, acc) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) collectHtml(full, acc);
    else if (/\.html?$/i.test(e.name)) acc.push(full);
  }
  return acc;
}

const skillDir = findSkillDir();
if (!skillDir) {
  console.error('[FAIL] 找不到 diagram-design skill 目录');
  console.error('       设环境变量 DIAGRAM_DESIGN_SKILL_DIR 指向 skill 目录后重跑。');
  process.exit(1);
}
const selfCheck = path.join(skillDir, 'scripts', 'self_check.py');

const sets = []
  .concat(collectHtml(path.join(ROOT, 'docs', 'architecture'), []))
  .concat(collectHtml(path.join(ROOT, 'docs', 'diagrams'), []))
  .sort();

if (!sets.length) {
  console.error('[FAIL] docs/ 下没找到任何图集 HTML');
  process.exit(1);
}

console.log('skill  = ' + skillDir);
console.log('图集数 = ' + sets.length);
console.log('');

let bad = 0;
for (const f of sets) {
  const rel = path.relative(ROOT, f);
  console.log('── ' + rel);

  const r1 = spawnSync('py', ['-3', selfCheck, f], { encoding: 'utf8', cwd: ROOT });
  if (r1.error) {
    console.log('   [FAIL] self_check 启动失败：' + r1.error.message);
    bad++;
  } else if (r1.status !== 0) {
    console.log('   [FAIL] self_check exit=' + r1.status);
    console.log('   ' + String(r1.stdout || '').trim());
    console.log('   ' + String(r1.stderr || '').trim());
    bad++;
  } else {
    console.log('   [OK] self_check ' + String(r1.stdout || '').trim());
  }

  if (WANT_SHOTS) {
    const r2 = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'arch-shots.js'), rel], { encoding: 'utf8', cwd: ROOT });
    const out = String(r2.stdout || '');
    const over = (out.match(/overflow \((\d+)\)/) || [])[1];
    if (r2.status !== 0) {
      console.log('   [FAIL] arch-shots exit=' + r2.status + (over !== undefined ? ' overflow=' + over : ''));
      console.log('   ' + out.trim().split('\n').slice(-6).join('\n   '));
      bad++;
    } else {
      console.log('   [OK] arch-shots overflow=' + (over === undefined ? '?' : over) + ' errors=0');
    }
  }
}

console.log('');
if (bad) {
  console.log('FAIL  ' + bad + ' 项未通过');
  process.exit(1);
}
console.log('PASS  ' + sets.length + ' 套图集全部通过');
process.exit(0);
