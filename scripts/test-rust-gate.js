#!/usr/bin/env node
/**
 * scripts/test-rust-gate.js —— 语言栈决策门（B1 / B2 / C）的自测套件
 *
 * 目的
 * ----
 * `scripts/check-rust-gate.js` 本身是判据，判据必须有「正负样本 + 变异验证」才能证明它不是
 * 永远判红、也不是空输入假绿。本套件用 6 个场景对判定器做黑盒自测，全部零仓库写入
 * （证据临时文件写 os.tmpdir()，跑完即删）。
 *
 * 场景
 * ----
 *   T1  B1 无证据                ⇒ 所有人工项 MANUAL，verdict NOT_TRIGGERED（防假绿）
 *   T2  B1 证据齐备              ⇒ 人工项全 OK；COMMON-V2 就绪则 ELIGIBLE，否则 NOT_TRIGGERED
 *   T3  B2 服务端未上线          ⇒ B2-SKIP，verdict NOT_TRIGGERED（前置短路）
 *   T4  C --quick                ⇒ C-G1 SKIP 且 verdict PARTIAL（快检不冒充 HEALTHY）
 *   T5  all --quick --json       ⇒ rows 无重复 ID，含 C / A / B1 / B2 四结论（输出契约）
 *   T6  非法证据 JSON            ⇒ exit 1（fail closed，不静默放行）
 *
 * 用法：node scripts/test-rust-gate.js        退出码 0 = 全过，1 = 任一失败
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GATE = path.join(ROOT, 'scripts/check-rust-gate.js');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-rust-gate-'));
const goodEvidence = path.join(tmpDir, 'good.json');
const badEvidence = path.join(tmpDir, 'bad.json');

fs.writeFileSync(goodEvidence, JSON.stringify({
  common: { thermalGuardReady: true },
  b1: { cpuSharePct: 88, repeatMedianMs: 12000, delays4w: 4, jsRootCauseOptimized: true, ioDominant: false },
  b2: { registeredUsers: 700, peakConcurrency: 35, dailyEvents: 200000, days: 21 },
}, null, 2), 'utf8');
fs.writeFileSync(badEvidence, '{not valid json', 'utf8');

function runGate(args) {
  const r = spawnSync(process.execPath, [GATE, ...args], {
    cwd: ROOT, encoding: 'utf8', timeout: 600000, maxBuffer: 8 * 1024 * 1024,
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (e) { /* 非 JSON 模式或 fail closed */ }
  return { code: r.status, stdout: r.stdout || '', stderr: r.stderr || '', json };
}
function findRow(json, id) {
  return json && Array.isArray(json.rows) ? json.rows.find(x => x.id === id) : null;
}
function statusOf(json, id) {
  const r = findRow(json, id);
  return r ? r.status : '<missing>';
}
function verdictOf(json, gate) {
  return json && Array.isArray(json.results) ? ((json.results.find(x => x.gate === gate) || {}).verdict || '<missing>') : '<missing>';
}

const tests = [];
function test(id, fn) {
  try {
    const msg = fn();
    if (msg !== true) throw new Error(msg);
    tests.push({ id, ok: true, detail: 'PASS' });
  } catch (e) {
    tests.push({ id, ok: false, detail: e.message });
  }
}

test('T1 B1无证据不假绿', () => {
  const r = runGate(['b1', '--no-measure', '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  for (const id of ['B1-1b', 'B1-1c', 'B1-2', 'B1-3']) {
    if (statusOf(r.json, id) !== 'MANUAL') return id + '=' + statusOf(r.json, id) + ' (期望 MANUAL)';
  }
  if (verdictOf(r.json, 'B1') !== 'NOT_TRIGGERED') return 'verdict=' + verdictOf(r.json, 'B1');
  return true;
});

test('T2 B1证据齐备与否决优先级', () => {
  const r = runGate(['b1', '--no-measure', '--evidence', goodEvidence, '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  for (const id of ['B1-1b', 'B1-1c', 'B1-2', 'B1-3']) {
    if (statusOf(r.json, id) !== 'OK') return id + '=' + statusOf(r.json, id) + ' (期望 OK)';
  }
  const ready = statusOf(r.json, 'COMMON-V2') === 'OK';
  const expected = ready ? 'ELIGIBLE' : 'NOT_TRIGGERED';
  if (verdictOf(r.json, 'B1') !== expected) return 'verdict=' + verdictOf(r.json, 'B1') + ' (期望 ' + expected + ')';
  return true;
});

test('T3 B2前置短路', () => {
  const r = runGate(['b2', '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  if (statusOf(r.json, 'B2-PREQ') !== 'NO') return '当前仓库薄服务端已上线？B2-PREQ=' + statusOf(r.json, 'B2-PREQ') + '（本样本仅适用于前置未上线态）';
  if (statusOf(r.json, 'B2-SKIP') !== 'SKIP') return 'B2-SKIP=' + statusOf(r.json, 'B2-SKIP');
  if (verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') return 'verdict=' + verdictOf(r.json, 'B2');
  return true;
});

test('T4 C快检不冒充HEALTHY', () => {
  const r = runGate(['c', '--quick', '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  if (statusOf(r.json, 'C-G1') !== 'SKIP') return 'C-G1=' + statusOf(r.json, 'C-G1');
  if (verdictOf(r.json, 'C') !== 'PARTIAL') return 'verdict=' + verdictOf(r.json, 'C') + ' (期望 PARTIAL)';
  return true;
});

test('T5 all输出契约无重复行', () => {
  const r = runGate(['all', '--quick', '--json']);
  if (r.code !== 0) return 'exit=' + r.code;
  const ids = (r.json.rows || []).map(x => x.id);
  const dup = ids.filter((v, i) => ids.indexOf(v) !== i);
  if (dup.length) return '重复 id: ' + dup.join(', ');
  for (const g of ['C', 'A', 'B1', 'B2']) {
    if (!r.json.results.some(x => x.gate === g)) return '缺少 ' + g + ' 结论';
  }
  return true;
});

test('T6 非法证据fail closed', () => {
  const r = runGate(['b1', '--no-measure', '--evidence', badEvidence, '--json']);
  if (r.code !== 1) return 'exit=' + r.code + ' (期望 1)';
  if (!/JSON/.test(r.stderr)) return 'stderr 未指明 JSON 非法: ' + r.stderr.slice(0, 120);
  return true;
});

let failed = 0;
for (const t of tests) {
  console.log((t.ok ? '✓ ' : '✗ ') + t.id + '  ' + t.detail);
  if (!t.ok) failed++;
}
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* 忽略清理失败 */ }
console.log('--- 决策门自测: ' + (tests.length - failed) + '/' + tests.length + ' PASS ---');
process.exit(failed ? 1 : 0);
