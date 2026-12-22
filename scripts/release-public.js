#!/usr/bin/env node
/**
 * scripts/release-public.js —— 一键发布公开仓（维护者工具，v5.0.x）
 *
 * 流程（按 Store.VERSION 自动取版本号）：
 *   ① 校验公开仓本地克隆（--clone）存在、干净、有 origin；
 *   ② 调用 export-public.js 同步快照并提交（如无变化则跳过提交）；
 *   ③ 推送 main；创建并推送 tag vX.Y.Z（本地已有该 tag 则复用）；
 *   ④ 用 gh 创建/更新 GitHub Release，并上传 demo 单文件 shixi-mobile.html；
 *   ⑤ 打印 Release 链接与 CI 查询命令。
 *
 * 用法：
 *   node scripts/release-public.js --clone <public-clone-dir> [--msg "release: vX.Y.Z …"]
 *                                  [--notes "发布说明"] [--repo owner/name] [--dry-run]
 *
 * 注意：gh 与 git push 使用当前环境的 GitHub 凭据；若环境里 GH_TOKEN 受限，请先清空它改用本机 keyring 凭据。
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return (i >= 0 && args[i + 1] && !args[i + 1].startsWith('--')) ? args[i + 1] : def;
};
const cloneArg = argVal('--clone', null);
const dryRun = args.includes('--dry-run');
const notesArg = argVal('--notes', null);
const repoArg = argVal('--repo', null);

if (!cloneArg) {
  console.error('用法: node scripts/release-public.js --clone <公开仓本地克隆目录> [--msg ...] [--notes ...] [--repo owner/name] [--dry-run]');
  process.exit(2);
}
const clone = path.resolve(cloneArg);
if (!fs.existsSync(path.join(clone, '.git'))) {
  console.error('✗ --clone 不是 git 仓库：' + clone);
  process.exit(1);
}

const storeSrc = fs.readFileSync(path.join(ROOT, 'src', 'js', '03-store.js'), 'utf8');
const ver = (storeSrc.match(/VERSION:\s*"([^"]+)"/) || [])[1];
if (!ver) { console.error('✗ 未能从 src/js/03-store.js 解析 Store.VERSION'); process.exit(1); }
const tag = 'v' + ver;

const run = (cmd, argv, opts = {}) => {
  const r = spawnSync(cmd, argv, { stdio: opts.stdio || 'inherit', cwd: opts.cwd || ROOT, env: opts.env || process.env });
  if (r.error) { console.error('✗ ' + cmd + ' 执行失败: ' + r.error.message); process.exit(1); }
  return r.status == null ? 1 : r.status;
};
const runOut = (cmd, argv, opts = {}) => {
  const r = spawnSync(cmd, argv, { encoding: 'utf8', cwd: opts.cwd || ROOT, env: opts.env || process.env });
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
};

// ① 校验克隆
const dirty = runOut('git', ['-C', clone, 'status', '--porcelain']).out;
if (dirty) { console.error('✗ 公开仓克隆工作区不干净：\n' + dirty); process.exit(1); }
const remoteUrl = runOut('git', ['-C', clone, 'remote', 'get-url', 'origin']).out;
if (!remoteUrl) { console.error('✗ 公开仓克隆缺少 origin 远端'); process.exit(1); }
let slug = repoArg;
if (!slug) {
  const m = remoteUrl.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?$/i);
  if (!m) { console.error('✗ 无法从 origin 解析 owner/repo，请用 --repo 指定：' + remoteUrl); process.exit(1); }
  slug = m[1] + '/' + m[2];
}
const demoAsset = path.join(clone, 'shixi-mobile.html');

console.log('[release] 版本 ' + tag + ' → ' + slug + '（克隆：' + clone + '）');
if (dryRun) {
  console.log('[dry-run] 将执行：');
  console.log('  1) node scripts/export-public.js --out "' + clone + '" --commit --msg "release: ' + tag + ' …"');
  console.log('  2) git -C "' + clone + '" push origin main');
  console.log('  3) git -C "' + clone + '" tag -a ' + tag + ' -m "' + tag + '" && git push origin refs/tags/' + tag + '（tag 已存在则跳过）');
  console.log('  4) gh release create ' + tag + ' "' + demoAsset + '" --repo ' + slug + ' --title "' + tag + ' · 时习（shixi）" --notes …（已存在则 release upload --clobber）');
  process.exit(0);
}

// ② 导出并同步提交
const msg = argVal('--msg', null) || ('release: ' + tag + ' —— 公开快照同步');
const exp = run(process.execPath, [path.join(__dirname, 'export-public.js'), '--out', clone, '--commit', '--msg', msg], { cwd: ROOT, stdio: 'inherit' });
if (exp !== 0) { console.error('✗ export-public 失败，已中止发布'); process.exit(1); }

// ③ 推送 main + tag
if (run('git', ['-C', clone, 'push', 'origin', 'main'], { stdio: 'inherit' }) !== 0) { console.error('✗ 推送 main 失败'); process.exit(1); }
const tagExists = runOut('git', ['-C', clone, 'rev-parse', '-q', '--verify', 'refs/tags/' + tag]).status === 0;
if (!tagExists) {
  if (run('git', ['-C', clone, 'tag', '-a', tag, '-m', tag], { stdio: 'inherit' }) !== 0) { console.error('✗ 创建 tag 失败'); process.exit(1); }
}
if (run('git', ['-C', clone, 'push', 'origin', 'refs/tags/' + tag], { stdio: 'inherit' }) !== 0) { console.error('✗ 推送 tag 失败'); process.exit(1); }

// ④ Release（存在则补传/覆盖 demo 附件）
if (!fs.existsSync(demoAsset)) { console.error('✗ 找不到 demo 单文件：' + demoAsset); process.exit(1); }
const notes = notesArg || ('时习（shixi）' + tag + ' 发布\n\n- demo 单文件：shixi-mobile.html（由 sample/ 示例数据构建，可直接用手机浏览器打开）\n- 代码许可：MIT（第三方组件/字体许可见 THIRD-PARTY-NOTICES.md）');
const relExists = runOut('gh', ['release', 'view', tag, '--repo', slug]).status === 0;
if (relExists) {
  if (run('gh', ['release', 'upload', tag, demoAsset, '--repo', slug, '--clobber'], { stdio: 'inherit' }) !== 0) { console.error('✗ 上传 Release 附件失败'); process.exit(1); }
} else {
  if (run('gh', ['release', 'create', tag, demoAsset, '--repo', slug, '--title', tag + ' · 时习（shixi）', '--notes', notes], { stdio: 'inherit' }) !== 0) { console.error('✗ 创建 Release 失败'); process.exit(1); }
}

// ⑤ 结果
console.log('\n[release] 完成：https://github.com/' + slug + '/releases/tag/' + tag);
console.log('  CI 查询：gh run list --repo ' + slug + ' --branch main --limit 1');
process.exit(0);
