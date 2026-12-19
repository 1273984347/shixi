/**
 * 六套回归 · 文件级并行跑（v3.59.0 E2/R2）：六套是独立进程 × 独立浏览器 × 独立临时目录，
 * 零状态共享 ⇒ 并行安全；墙钟从六套串行压到最长单套（adversarial）。
 * **套内不并行**：W82→W83 是会话链、主页面百余检查隐式顺序是状态耦合（见各域文件头）。
 * 用法: node scripts/test-parallel.js   （npm run test:par）
 * 注意：这是**本地迭代加速器**；发版门槛仍以 `npm test`（串行、日志顺序可读）为准，CI 同。
 */
const { spawn } = require('child_process');
const os = require('os');
const fs = require('fs');
const path = require('path');

const SUITES = [
  'smoke-test.js', 'flow-test.js', 'feature-test.js',
  'adversarial-test.js', 'parse-bank-test.js', 'reset-test.js'
];
const t0 = Date.now();
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-test-par-'));
const procs = SUITES.map(s => new Promise(resolve => {
  const out = fs.openSync(path.join(tmpDir, s + '.log'), 'w');
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'tests', s)], { stdio: ['ignore', out, out] });
  p.on('close', code => { fs.closeSync(out); resolve({ s, code }); });
}));
Promise.all(procs).then(results => {
  let failed = 0;
  for (const { s, code } of results) {
    const log = fs.readFileSync(path.join(tmpDir, s + '.log'), 'utf8');
    const verdict = log.trim().split('\n').filter(l => /结果|测试|PASS|FAIL/.test(l)).pop() || ('exit=' + code);
    console.log((code === 0 ? '✓' : '✗') + ' ' + s + ' :: ' + verdict);
    if (code !== 0) {
      failed++;
      console.log('  ---- ' + s + ' 输出尾部 ----');
      log.trim().split('\n').slice(-25).forEach(l => console.log('  ' + l));
    }
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('\n并行回归(' + SUITES.length + ' 套): ' + (failed ? 'FAIL（' + failed + ' 套红）' : 'PASS') + '，墙钟 ' + Math.round((Date.now() - t0) / 1000) + 's');
  process.exit(failed ? 1 : 0);
});
