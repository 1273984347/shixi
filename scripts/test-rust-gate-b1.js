#!/usr/bin/env node
/**
 * scripts/test-rust-gate-b1.js —— B1（题库解析器 Rust 化）启动条件专项自测
 *
 * 标准（与 scripts/test-rust-gate.js 一致）
 * ----------------------------------------
 *   正负样本 + 单条件变异 + 一票否决 + fail closed，黑盒执行，零仓库写入。
 *   每个场景在 os.tmpdir() 下建独立沙箱副本（复制 scripts/check-rust-gate.js），
 *   用快速 stub 的 parse_bank.js 与 4 道门禁，秒级验证 B1 全部判据。
 *
 * 场景
 * ----
 *   B1-T1  快解析 + 无证据            ⇒ 人工项 MANUAL，B1-1a=NO，NOT_TRIGGERED（防假绿）
 *   B1-T2  人工证据全达标但耗时未达标  ⇒ 仍 NOT_TRIGGERED（主条件不可绕过）
 *   B1-T3  变异 jsRootCauseOptimized=false ⇒ B1-3=NO，NOT_TRIGGERED
 *   B1-T4  变异 delays4w=2            ⇒ B1-2=NO，NOT_TRIGGERED
 *   B1-T5  变异 repeatMedianMs=9500   ⇒ B1-1c=NO，NOT_TRIGGERED
 *   B1-T6  变异 ioDominant=true       ⇒ B1-V2=VETO，BLOCKED
 *   B1-T7  变异考期窗口 ≤60 天         ⇒ COMMON-V1=VETO，BLOCKED
 *   B1-T8  变异产物字节漂移            ⇒ B1-0=FAIL（测量确定性 fail closed）
 *   B1-T9  变异 CI 无 Rust 缓存        ⇒ COMMON-V2=NO，NOT_TRIGGERED（非 BLOCKED）
 *   B1-T10 非法证据 JSON              ⇒ exit 1（fail closed）
 *   B1-T11 可选 --with-slow-positive  ⇒ 5×10.2s 忙等 + 全证据达标 ⇒ ELIGIBLE（exit 2）
 *         默认不跑，避免本机持续 CPU 满载；需正样本实测时显式加参数。
 *
 * 用法：node scripts/test-rust-gate-b1.js [--with-slow-positive]
 * 退出码：0 = 全过；1 = 任一失败或沙箱异常
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GATE = path.join(ROOT, 'scripts/check-rust-gate.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-b1-gate-'));
const withSlowPositive = process.argv.includes('--with-slow-positive');

const PASS_STUB = "'use strict'; console.log('mock gate PASS');\n";
const PARSE_MOCK = [
  "'use strict';",
  'const fs = require("fs");',
  'if (process.env.SHIXI_SLOW_MOCK === "1") {',
  '  const t0 = Date.now(); while (Date.now() - t0 < 10200) { /* 单线程忙等，仅正样本使用 */ }',
  '}',
  'const tag = process.env.SHIXI_DRIFT_MOCK === "1" ? String(Date.now()) : "stable";',
  'fs.writeFileSync("parsed_bank.json", JSON.stringify({ single: {}, tag: tag }));',
  'fs.writeFileSync("bank-ext.js", "// " + tag + "\\n");',
  '',
].join('\n');

function makeSandbox(name, opts = {}) {
  const dir = path.join(base, name, 'proj');
  const files = {
    'scripts/check-rust-gate.js': fs.readFileSync(GATE),
    'scripts/check-generated.js': PASS_STUB,
    'scripts/check-pool-decode.js': PASS_STUB,
    'scripts/check-qid-coverage.js': PASS_STUB,
    'tests/parse-bank-test.js': PASS_STUB,
    'parse_bank.js': PARSE_MOCK,
    'package.json': JSON.stringify({ name: 'b1-sandbox', scripts: { test: '' } }),
    '.github/workflows/ci.yml': opts.noCiCache ? 'name: ci\n' : 'name: ci\n# cargo cache ready\n',
    'parsed_bank.json': JSON.stringify({ single: {}, tag: 'stable' }),
    'bank-ext.js': '// stable\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}
function writeEvidence(dir, obj) {
  const p = path.join(dir, 'evidence.json');
  fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2));
  return p;
}
function runGate(dir, args, extraEnv = {}) {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts/check-rust-gate.js'), ...args], {
    cwd: dir, encoding: 'utf8', timeout: 600000, maxBuffer: 8 * 1024 * 1024,
    env: Object.assign({}, process.env, extraEnv),
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* 非 JSON 或 fail closed */ }
  return { code: r.status, stderr: r.stderr || '', json };
}
const statusOf = (j, id) => ((j && j.rows || []).find(x => x.id === id) || {}).status || '<missing>';
const verdictOf = (j, g) => ((j && j.results || []).find(x => x.gate === g) || {}).verdict || '<missing>';

const FULL = {
  common: { thermalGuardReady: true },
  b1: { cpuSharePct: 88, repeatMedianMs: 12000, delays4w: 4, jsRootCauseOptimized: true, ioDominant: false },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const cases = [];
function check(id, fn) {
  try { const m = fn(); if (m !== true) throw new Error(m); cases.push({ id, ok: true, detail: 'PASS' }); }
  catch (e) { cases.push({ id, ok: false, detail: e.message }); }
}

check('B1-T1 快解析无证据不假绿', () => {
  const d = makeSandbox('t1');
  const r = runGate(d, ['b1', '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  if (statusOf(r.json, 'B1-1a') !== 'NO') return 'B1-1a=' + statusOf(r.json, 'B1-1a') + ' (期望 NO)';
  for (const id of ['B1-1b', 'B1-1c', 'B1-2', 'B1-3']) {
    if (statusOf(r.json, id) !== 'MANUAL') return id + '=' + statusOf(r.json, id) + ' (期望 MANUAL)';
  }
  if (verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') return 'verdict=' + verdictOf(r.json, 'B1');
  return true;
});

check('B1-T2 证据全达标但耗时未达标仍不触发', () => {
  const d = makeSandbox('t2');
  const ev = writeEvidence(d, FULL);
  const r = runGate(d, ['b1', '--evidence', ev, '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  if (statusOf(r.json, 'B1-1a') !== 'NO') return 'B1-1a=' + statusOf(r.json, 'B1-1a');
  if (verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') return 'verdict=' + verdictOf(r.json, 'B1');
  return true;
});

check('B1-T3 变异 JS根因未排除', () => {
  const d = makeSandbox('t3');
  const e = clone(FULL); e.b1.jsRootCauseOptimized = false;
  const r = runGate(d, ['b1', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B1-3') !== 'NO' || verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') {
    return 'B1-3=' + statusOf(r.json, 'B1-3') + ' verdict=' + verdictOf(r.json, 'B1');
  }
  return true;
});

check('B1-T4 变异 4周推迟次数不足', () => {
  const d = makeSandbox('t4');
  const e = clone(FULL); e.b1.delays4w = 2;
  const r = runGate(d, ['b1', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B1-2') !== 'NO' || verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') {
    return 'B1-2=' + statusOf(r.json, 'B1-2') + ' verdict=' + verdictOf(r.json, 'B1');
  }
  return true;
});

check('B1-T5 变异 独立复测中位数不足', () => {
  const d = makeSandbox('t5');
  const e = clone(FULL); e.b1.repeatMedianMs = 9500;
  const r = runGate(d, ['b1', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B1-1c') !== 'NO' || verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') {
    return 'B1-1c=' + statusOf(r.json, 'B1-1c') + ' verdict=' + verdictOf(r.json, 'B1');
  }
  return true;
});

check('B1-T6 变异 I/O主导一票否决', () => {
  const d = makeSandbox('t6');
  const e = clone(FULL); e.b1.ioDominant = true;
  const r = runGate(d, ['b1', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B1-V2') !== 'VETO' || verdictOf(r.json, 'B1') !== 'BLOCKED') {
    return 'B1-V2=' + statusOf(r.json, 'B1-V2') + ' verdict=' + verdictOf(r.json, 'B1');
  }
  return true;
});

check('B1-T7 变异 考期窗口一票否决', () => {
  const d = makeSandbox('t7');
  const r = runGate(d, ['b1', '--evidence', writeEvidence(d, FULL), '--exam-date', '2027-01-20', '--json']);
  if (statusOf(r.json, 'COMMON-V1') !== 'VETO' || verdictOf(r.json, 'B1') !== 'BLOCKED') {
    return 'COMMON-V1=' + statusOf(r.json, 'COMMON-V1') + ' verdict=' + verdictOf(r.json, 'B1');
  }
  return true;
});

check('B1-T8 变异 产物字节漂移 fail closed', () => {
  const d = makeSandbox('t8');
  const r = runGate(d, ['b1', '--json'], { SHIXI_DRIFT_MOCK: '1' });
  if (statusOf(r.json, 'B1-0') !== 'FAIL') return 'B1-0=' + statusOf(r.json, 'B1-0') + ' (期望 FAIL)';
  return true;
});

check('B1-T9 变异 CI无Rust缓存属能力前置', () => {
  const d = makeSandbox('t9', { noCiCache: true });
  const r = runGate(d, ['b1', '--evidence', writeEvidence(d, FULL), '--json']);
  if (statusOf(r.json, 'COMMON-V2') !== 'NO' || verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') {
    return 'COMMON-V2=' + statusOf(r.json, 'COMMON-V2') + ' verdict=' + verdictOf(r.json, 'B1');
  }
  return true;
});

check('B1-T10 非法证据 fail closed', () => {
  const d = makeSandbox('t10');
  const r = runGate(d, ['b1', '--no-measure', '--evidence', writeEvidence(d, '{bad json'), '--json']);
  if (r.code !== 1 || !/JSON/.test(r.stderr)) return 'exit=' + r.code + ' stderr=' + r.stderr.slice(0, 100);
  return true;
});

if (withSlowPositive) {
  check('B1-T11 正样本 5×10.2s+全证据达标', () => {
    const d = makeSandbox('t11');
    const r = runGate(d, ['b1', '--evidence', writeEvidence(d, FULL), '--json'], { SHIXI_SLOW_MOCK: '1' });
    if (r.code !== 2) return 'exit=' + r.code + ' (期望 2=ELIGIBLE)';
    if (statusOf(r.json, 'B1-1a') !== 'OK' || statusOf(r.json, 'B1-1c') !== 'OK' ||
        statusOf(r.json, 'B1-1c-ratio') !== 'OK' || verdictOf(r.json, 'B1') !== 'ELIGIBLE') {
      return 'B1-1a=' + statusOf(r.json, 'B1-1a') + ' verdict=' + verdictOf(r.json, 'B1');
    }
    return true;
  });
} else {
  cases.push({ id: 'B1-T11 正样本（可选 --with-slow-positive）', ok: true, detail: 'SKIP（避免本机持续 51s 忙等）' });
}

let failed = 0, skipped = 0;
for (const c of cases) {
  if (c.detail.startsWith('SKIP')) skipped++;
  console.log((c.ok ? (skipped && c.detail.startsWith('SKIP') ? '○ ' : '✓ ') : '✗ ') + c.id + '  ' + c.detail);
  if (!c.ok) failed++;
}
try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { /* 忽略清理失败 */ }
const ran = cases.length - skipped;
console.log('--- B1 启动条件自测: ' + (ran - failed) + '/' + ran + ' PASS' + (skipped ? '（' + skipped + ' SKIP）' : '') + ' ---');
process.exit(failed ? 1 : 0);
