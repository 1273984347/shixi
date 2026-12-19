#!/usr/bin/env node
/**
 * scripts/export-public.js —— 私有仓 → 公开仓 一键导出/同步（维护者工具，v5.0.x）
 *
 * 用途：公开仓 `shixi` 是私有开发仓（含真实题库 资料/ 与内部文档）的**过滤快照**。
 *   本脚本从当前仓库 git HEAD 导出公开白名单树 → 用 sample/ 重建 demo 产物 →
 *   临时提交并跑生成物门禁 → 输出可直接推送的快照或同步进已有的公开仓克隆。
 *
 * 用法：
 *   node scripts/export-public.js                       # 导出到系统临时目录（新仓库，含初始提交）
 *   node scripts/export-public.js --out <dir>           # 导出到指定目录（须不存在或为空 / --force 覆盖）
 *   node scripts/export-public.js --out <publicClone> --commit [--msg "release: ..."]
 *                                                      # 同步进已有公开仓克隆（保留其 .git 历史并提交）
 *
 * 约定：
 *   · 快照基于 **git HEAD** ⇒ 要求工作区干净（`--allow-dirty` 可跳过检查，但未提交内容仍不会进快照）；
 *   · 排除：资料/ · docs/ · 内部文档（AGENTS / CLAUDE / CHANGELOG 系列 / HANDOVER / RULES / STRUCTURE / TODOS 等）
 *     · 真实产物（由 sample 重新生成）· .diagram-design · answer-patch.json；
 *   · 导出后自动在临时 git 中跑 `node scripts/check-generated.js`，不通过即失败（fail-closed）。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return (i >= 0 && args[i + 1] && !args[i + 1].startsWith('--')) ? args[i + 1] : def;
};
const outArg = argVal('--out', null);
const msgArg = argVal('--msg', null);
const doCommit = args.includes('--commit');
const force = args.includes('--force');
const allowDirty = args.includes('--allow-dirty');

const EXCLUDE_DIRS = ['资料', 'docs'];
// 内部文档 / 私有工具状态 / 真实产物（产物会在快照里用 sample 重建）
const EXCLUDE_FILES = [
  'AGENTS.md', 'CLAUDE.md', 'CHANGELOG.md', 'CHANGELOG-ARCHIVE.md', 'HANDOVER.md',
  'RULES.md', 'STRUCTURE.md', 'TODOS.md', '.diagram-design', 'answer-patch.json',
  'parsed_bank.json', 'bank-ext.js', 'templates-book.js', 'src/data/lecture-cards.js',
  'index.html', 'shixi-mobile.html'
];
const isExcluded = (rel) => {
  const first = rel.split('/')[0];
  if (EXCLUDE_DIRS.includes(first)) return true;
  return EXCLUDE_FILES.includes(rel);
};

function git(argv, cwd) {
  return execFileSync('git', argv, { cwd: cwd || ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

// ---------- 0) 工作区必须干净（快照基于 git HEAD）----------
{
  const porcelain = git(['status', '--porcelain']);
  const dirty = porcelain.split(/\r?\n/).map(s => s.trim()).filter(Boolean).filter(s => {
    if (s.startsWith('?? .qoder/') || s.startsWith('?? node_modules/') || s.startsWith('?? tmpe/')) return false;
    return true;
  });
  if (dirty.length && !allowDirty) {
    fail('工作区有未提交改动，请先提交（公开快照基于 git HEAD）：\n  ' + dirty.slice(0, 12).join('\n  '));
  }
}

// ---------- 1) 目标与工作目录 ----------
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const existsRepo = !!outArg && fs.existsSync(path.join(path.resolve(outArg), '.git'));
let work;
if (existsRepo) {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-public-stage-'));
} else {
  work = outArg ? path.resolve(outArg) : path.join(os.tmpdir(), 'shixi-public-export-' + stamp);
  if (fs.existsSync(work) && fs.readdirSync(work).length) {
    if (!force) fail('目标目录非空：' + work + '（换一个目录，或加 --force 覆盖）');
    fs.rmSync(work, { recursive: true, force: true });
  }
  fs.mkdirSync(work, { recursive: true });
}

// ---------- 2) 复制 git 跟踪文件（应用白名单排除）----------
const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
let copied = 0;
for (const rel of tracked) {
  if (isExcluded(rel)) continue;
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) continue;
  const dst = path.join(work, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  copied++;
}
console.log('[export] 已导出跟踪文件 ' + copied + ' 个 → ' + work);

// ---------- 3) 用 sample/ 重建 demo 产物 ----------
console.log('[export] npm run build（SHIXI_DATA_ROOT=sample）…');
const build = spawnSync('npm', ['run', 'build'], {
  cwd: work, stdio: 'inherit', shell: process.platform === 'win32',
  env: { ...process.env, SHIXI_DATA_ROOT: 'sample' }
});
if (build.status !== 0) fail('公开快照构建失败（exit ' + build.status + '）');

// ---------- 4) 临时 git 提交 + 生成物门禁（fail-closed）----------
git(['init', '-q', '-b', 'main'], work);
git(['add', '-A'], work);
git(['-c', 'user.name=shixi-release', '-c', 'user.email=shixi-release@users.noreply.github.com',
  'commit', '-q', '-m', 'Initial public snapshot'], work);
const gate = spawnSync(process.execPath, ['scripts/check-generated.js'], { cwd: work, stdio: 'inherit' });
if (gate.status !== 0) fail('公开快照生成物门禁未通过（check-generated exit ' + gate.status + '）');

const storeSrc = fs.readFileSync(path.join(work, 'src', 'js', '03-store.js'), 'utf8');
const ver = (storeSrc.match(/VERSION:\s*"([^"]+)"/) || [])[1] || '';

// ---------- 5) 交付：新目录 或 同步进已有公开仓克隆 ----------
if (!existsRepo) {
  console.log('\n[export] 完成（新公开快照仓库）：' + work);
  console.log('  提交: ' + git(['rev-parse', '--short', 'HEAD'], work).trim() + ' · 版本 v' + ver + ' · 文件 ' + tracked.filter(r => !isExcluded(r)).length + ' 个');
  console.log('  下一步：git remote add origin <公开仓地址> && git push -u origin main');
  console.log('          git tag -a v' + ver + ' -m "v' + ver + '" && git push origin v' + ver);
  console.log('          gh release create v' + ver + ' "' + path.join(work, 'shixi-mobile.html') + '" --title "v' + ver + '" --notes "…"');
  process.exit(0);
}

// 已有克隆：先确认干净，再同步（保留副本的 .git 历史）
const target = path.resolve(outArg);
if (git(['status', '--porcelain'], target).trim()) fail('公开仓克隆工作区不干净：' + target);
for (const e of fs.readdirSync(target)) {
  if (e === '.git') continue;
  fs.rmSync(path.join(target, e), { recursive: true, force: true });
}
for (const e of fs.readdirSync(work)) {
  if (e === '.git') continue;
  fs.cpSync(path.join(work, e), path.join(target, e), { recursive: true });
}
git(['add', '-A'], target);
const status = git(['status', '--short'], target);
if (!status.trim()) {
  console.log('[export] 公开仓克隆内容无变化（无需提交）');
} else if (doCommit) {
  const msg = msgArg || ('release: sync public snapshot (v' + ver + ')');
  git(['-c', 'user.name=shixi-release', '-c', 'user.email=shixi-release@users.noreply.github.com',
    'commit', '-q', '-m', msg], target);
  console.log('[export] 已提交到公开仓克隆：' + git(['rev-parse', '--short', 'HEAD'], target).trim() + '  ' + msg);
} else {
  console.log('[export] 已同步并暂存改动（未提交，加 --commit 自动提交）：');
  console.log(status.split(/\r?\n/).slice(0, 20).join('\n'));
}
console.log('  下一步：cd "' + target + '" && git push origin main' + '（如需发版再打 tag/Release）');
fs.rmSync(work, { recursive: true, force: true });
process.exit(0);
