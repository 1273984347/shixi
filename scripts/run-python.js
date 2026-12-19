#!/usr/bin/env node
/**
 * scripts/run-python.js —— 跨平台 Python 启动器（v5.0.x · 开源计划阶段 B5）
 *
 * 背景：`package.json` 曾直接写 `py -3 scripts/optimize-*.py`（Windows 专属启动器），
 *   Linux / macOS / 未安装 py launcher 的机器上 `npm run build` 会直接失败。
 *
 * 行为：
 *   ① 按顺序探测可用解释器：`SHIXI_PYTHON`（环境变量，可含参数）→ `python3` → `python` → `py -3`；
 *   ② 只接受能 `import PIL`（Pillow）的解释器——两步素材优化都依赖 Pillow；
 *   ③ 找不到可用解释器时**跳过**并打印原因（素材优化产物已入库且幂等，属可选步）；
 *   ④ 找到后原样执行脚本并透传退出码（脚本真出错仍判红，不静默吞错）。
 *
 * 用法：node scripts/run-python.js scripts/optimize-icons.py
 */
const { spawnSync } = require('child_process');
const path = require('path');

const script = process.argv[2];
const extraArgs = process.argv.slice(3);
if (!script) {
  console.error('用法: node scripts/run-python.js <script.py> [args...]');
  process.exit(2);
}

const ROOT = path.resolve(__dirname, '..');
const candidates = [];
if (process.env.SHIXI_PYTHON) candidates.push(process.env.SHIXI_PYTHON.trim().split(/\s+/));
candidates.push(['python3'], ['python'], ['py', '-3']);

let chosen = null;
for (const c of candidates) {
  if (!c[0]) continue;
  const probe = spawnSync(c[0], c.slice(1).concat(['-c', 'import PIL']), { stdio: 'ignore' });
  if (!probe.error && probe.status === 0) { chosen = c; break; }
}

if (!chosen) {
  console.log('· 跳过可选 Python 步（' + script + '）：未找到可用的 Python 3 + Pillow'
    + '（素材优化产物已入库且幂等；安装方式见 DEVELOPMENT.md）');
  process.exit(0);
}

const r = spawnSync(chosen[0], chosen.slice(1).concat([script], extraArgs), { stdio: 'inherit', cwd: ROOT });
if (r.error) {
  console.error('✗ 运行 Python 失败: ' + r.error.message);
  process.exit(1);
}
process.exit(r.status == null ? 1 : r.status);
