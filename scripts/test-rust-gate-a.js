#!/usr/bin/env node
/**
 * scripts/test-rust-gate-a.js —— 方案 A（全量 Rust 重写）结构性决策门专项自测
 *
 * 标准（与 test-rust-gate.js / test-rust-gate-b1.js / test-rust-gate-b2.js 一致）
 * ------------------------------------------------------------------------------
 *   正负样本 + 单条件变异 + 一票否决 + fail closed，黑盒执行，零仓库写入。
 *   每个场景在 os.tmpdir() 建独立沙箱，复制同一份判定器与真实 tests/perf-baseline.json
 *   （保证 A7 字节余量口径与生产一致）；结构性判据读沙箱 data/constraints.json
 *   （不依赖 README 自然语言），通过 singleFileOffline 布尔模拟「约束翻转」前后两态。
 *
 * 场景
 * ----
 *   A-T1  单文件离线硬约束仍生效    ⇒ A-V1=VETO，BLOCKED（结构性不成立）
 *   A-T2  翻转约束但无证据          ⇒ 人工项 MANUAL，NOT_TRIGGERED（防假绿）
 *   A-T3  翻转 + 全量达标           ⇒ ELIGIBLE（exit 2，正样本）
 *   A-T4  变异 wasmInlineBytes 超余量 ⇒ A-2a=NO，NOT_TRIGGERED
 *   A-T5  变异 lcpMs=3000           ⇒ A-2b=NO，NOT_TRIGGERED
 *   A-T6  变异 cls=0.02             ⇒ A-2c=NO，NOT_TRIGGERED
 *   A-T7  变异 costBenefitSignedOff=false ⇒ A-4a=NO，NOT_TRIGGERED
 *   A-T8  变异考期窗口 ≤60 天        ⇒ COMMON-V1=VETO，BLOCKED
 *   A-T9  变异 CI 无 Rust 缓存       ⇒ COMMON-V2=NO，NOT_TRIGGERED
 *   A-T10 非法证据 JSON             ⇒ exit 1（fail closed）
 *   A-T11 变异老档零丢失未确认       ⇒ A-AC3=NO，NOT_TRIGGERED（A 验收与启动同门）
 *   A-T12 变异结构性判据源缺失        ⇒ exit 1（fail closed，禁止退回自然语言猜测）
 *
 * 用法：node scripts/test-rust-gate-a.js      退出码：0 = 全过；1 = 任一失败
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GATE = path.join(ROOT, 'scripts/check-rust-gate.js');
const BASELINE = path.join(ROOT, 'tests/perf-baseline.json');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-a-gate-'));
const bl = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
const headroom = bl.thresholds.byteBudget['index.html'] - bl.bytes['index.html'];

const PASS_STUB = "'use strict'; console.log('mock gate PASS');\n";
const AB_STUB = "'use strict'; console.log('mock ab PASS');\n";
const README_SINGLE = '# 时习\n\n单文件、离线可用：打开一个 HTML 文件就能开始学。\n';
const README_FLIPPED = '# 时习 Online\n\n多用户在线服务 + 独立客户端；不再要求单文件离线分发。\n';

function makeSandbox(name, opts = {}) {
  const dir = path.join(base, name, 'proj');
  const files = {
    'scripts/check-rust-gate.js': fs.readFileSync(GATE),
    'scripts/check-generated.js': PASS_STUB,
    'scripts/check-qid-coverage.js': PASS_STUB,
    'scripts/check-event-coverage.js': PASS_STUB,
    'tools/ab-snapshot.js': AB_STUB,
    'tests/ab-baseline.json': '{}\n',
    'tests/perf-baseline.json': fs.readFileSync(BASELINE),
    'index.html': '<!doctype html><title>mock</title>\n',
    'package.json': JSON.stringify({ name: 'a-sandbox', scripts: { test: '' } }),
    '.github/workflows/ci.yml': opts.noCiCache ? 'name: ci\n' : 'name: ci\n# cargo cache ready\n',
    'README.md': opts.flipped ? README_FLIPPED : README_SINGLE,
    'data/constraints.json': opts.noConstraints ? undefined
      : JSON.stringify({ singleFileOffline: !opts.flipped }, null, 2),
  };
  for (const [rel, content] of Object.entries(files)) {
    if (content === undefined) continue;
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
function runGate(dir, args) {
  const r = spawnSync(process.execPath, [path.join(dir, 'scripts/check-rust-gate.js'), ...args], {
    cwd: dir, encoding: 'utf8', timeout: 600000, maxBuffer: 8 * 1024 * 1024,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* 非 JSON 或 fail closed */ }
  return { code: r.status, stderr: r.stderr || '', json };
}
const statusOf = (j, id) => ((j && j.rows || []).find(x => x.id === id) || {}).status || '<missing>';
const verdictOf = (j, g) => ((j && j.results || []).find(x => x.gate === g) || {}).verdict || '<missing>';

const FULL = {
  common: { thermalGuardReady: true },
  a: {
    productDecisionSignedOff: true,
    wasmInlineBytes: Math.max(1, headroom - 1000),
    lcpMs: 1200,
    cls: 0.0049,
    costBenefitSignedOff: true,
    hardwareGuardReady: true,
    suite41Parity: true,
    abParity14: true,
    legacyDataZeroLoss: true,
  },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const cases = [];
function check(id, fn) {
  try { const m = fn(); if (m !== true) throw new Error(m); cases.push({ id, ok: true, detail: 'PASS' }); }
  catch (e) { cases.push({ id, ok: false, detail: e.message }); }
}

check('A-T1 单文件硬约束仍生效即结构性否决', () => {
  const d = makeSandbox('t1');
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, FULL), '--json']);
  if (statusOf(r.json, 'A-V1') !== 'VETO' || verdictOf(r.json, 'A') !== 'BLOCKED') {
    return 'A-V1=' + statusOf(r.json, 'A-V1') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T2 约束翻转但无证据不假绿', () => {
  const d = makeSandbox('t2', { flipped: true });
  const r = runGate(d, ['a', '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  if (statusOf(r.json, 'A-V1') !== 'OK') return 'A-V1=' + statusOf(r.json, 'A-V1');
  for (const id of ['A-1', 'A-2a', 'A-4a']) {
    if (statusOf(r.json, id) !== 'MANUAL') return id + '=' + statusOf(r.json, id) + ' (期望 MANUAL)';
  }
  if (verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') return 'verdict=' + verdictOf(r.json, 'A');
  return true;
});

check('A-T3 约束翻转+全量达标正样本', () => {
  const d = makeSandbox('t3', { flipped: true });
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, FULL), '--json']);
  if (r.code !== 2) return 'exit=' + r.code + ' (期望 2=ELIGIBLE)';
  if (verdictOf(r.json, 'A') !== 'ELIGIBLE') return 'verdict=' + verdictOf(r.json, 'A');
  const a0 = (r.json.rows.find(x => x.id === 'A-0') || {}).detail || '';
  if (!a0.includes(String(headroom))) return 'A-0 未报出真实字节余量: ' + a0;
  return true;
});

check('A-T4 变异 WASM内联超字节余量', () => {
  const d = makeSandbox('t4', { flipped: true });
  const e = clone(FULL); e.a.wasmInlineBytes = headroom + 1;
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'A-2a') !== 'NO' || verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') {
    return 'A-2a=' + statusOf(r.json, 'A-2a') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T5 变异 LCP 超 CWV 阈值', () => {
  const d = makeSandbox('t5', { flipped: true });
  const e = clone(FULL); e.a.lcpMs = 3000;
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'A-2b') !== 'NO' || verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') {
    return 'A-2b=' + statusOf(r.json, 'A-2b') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T6 变异 CLS 超硬门槛', () => {
  const d = makeSandbox('t6', { flipped: true });
  const e = clone(FULL); e.a.cls = 0.02;
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'A-2c') !== 'NO' || verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') {
    return 'A-2c=' + statusOf(r.json, 'A-2c') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T7 变异 成本收益未签字', () => {
  const d = makeSandbox('t7', { flipped: true });
  const e = clone(FULL); e.a.costBenefitSignedOff = false;
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'A-4a') !== 'NO' || verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') {
    return 'A-4a=' + statusOf(r.json, 'A-4a') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T8 变异 考期窗口一票否决', () => {
  const d = makeSandbox('t8', { flipped: true });
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, FULL), '--exam-date', '2027-01-20', '--json']);
  if (statusOf(r.json, 'COMMON-V1') !== 'VETO' || verdictOf(r.json, 'A') !== 'BLOCKED') {
    return 'COMMON-V1=' + statusOf(r.json, 'COMMON-V1') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T9 变异 CI无Rust缓存属能力前置', () => {
  const d = makeSandbox('t9', { flipped: true, noCiCache: true });
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, FULL), '--json']);
  if (statusOf(r.json, 'COMMON-V2') !== 'NO' || verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') {
    return 'COMMON-V2=' + statusOf(r.json, 'COMMON-V2') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T10 非法证据 fail closed', () => {
  const d = makeSandbox('t10', { flipped: true });
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, '{bad json'), '--json']);
  if (r.code !== 1 || !/JSON/.test(r.stderr)) return 'exit=' + r.code + ' stderr=' + r.stderr.slice(0, 100);
  return true;
});

check('A-T11 变异 老档零丢失未确认', () => {
  const d = makeSandbox('t11', { flipped: true });
  const e = clone(FULL); e.a.legacyDataZeroLoss = false;
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'A-AC3') !== 'NO' || verdictOf(r.json, 'A') !== 'NOT_TRIGGERED') {
    return 'A-AC3=' + statusOf(r.json, 'A-AC3') + ' verdict=' + verdictOf(r.json, 'A');
  }
  return true;
});

check('A-T12 结构性判据源缺失 fail closed', () => {
  const d = makeSandbox('t12', { flipped: true, noConstraints: true });
  const r = runGate(d, ['a', '--evidence', writeEvidence(d, FULL), '--json']);
  if (r.code !== 1 || !/constraints\.json/.test(r.stderr + r.stdout)) {
    return 'exit=' + r.code + ' 未指明 data/constraints.json 缺失';
  }
  return true;
});

let failed = 0;
for (const c of cases) {
  console.log((c.ok ? '✓ ' : '✗ ') + c.id + '  ' + c.detail);
  if (!c.ok) failed++;
}
try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { /* 忽略清理失败 */ }
console.log('--- A 结构性决策门自测: ' + (cases.length - failed) + '/' + cases.length + ' PASS ---');
process.exit(failed ? 1 : 0);
