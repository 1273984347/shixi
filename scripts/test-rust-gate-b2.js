#!/usr/bin/env node
/**
 * scripts/test-rust-gate-b2.js —— B2（自托管同步服务端 Rust 化）启动条件专项自测
 *
 * 标准（与 scripts/test-rust-gate.js / test-rust-gate-b1.js 一致）
 * ----------------------------------------------------------------
 *   正负样本 + 单条件变异 + 一票否决 + fail closed，黑盒执行，零仓库写入。
 *   因当前仓库薄服务端尚未上线（B2-PREQ=NO 会短路），每个场景在 os.tmpdir() 下建
 *   独立沙箱副本，放入最小「薄服务端」骨架，使 B2 全部 9 项负载判据与 4 项验收判据
 *   都能被真实执行；判定器代码直接复制自 scripts/check-rust-gate.js（同一份判据）。
 *
 * 场景
 * ----
 *   B2-T1  全量达标证据              ⇒ ELIGIBLE（exit 2，正样本）
 *   B2-T2  变异 registeredUsers=300  ⇒ B2-1a=NO，NOT_TRIGGERED
 *   B2-T3  变异 Node RSS/CPU 未成瓶颈 ⇒ B2-2a/2b=NO，NOT_TRIGGERED
 *   B2-T4  变异 PG 慢查询未建索引     ⇒ B2-3a=NO，NOT_TRIGGERED
 *   B2-T5  变异 sharedKernelVerified=false ⇒ B2-V1b=NO，NOT_TRIGGERED
 *   B2-T6  变异 dbNotBottleneck=false ⇒ B2-V2=NO，NOT_TRIGGERED
 *   B2-T7  变异验收指标不达标         ⇒ B2-AC1/3/4=NO（验收独立于启动条件）
 *   B2-T8  变异薄服务端未上线         ⇒ B2-PREQ=NO、B2-SKIP=SKIP，NOT_TRIGGERED
 *   B2-T9  变异 CI 无 Rust 缓存       ⇒ COMMON-V2=NO，NOT_TRIGGERED（非 BLOCKED）
 *   B2-T10 非法证据 JSON             ⇒ exit 1（fail closed）
 *   B2-T11 变异考期窗口 ≤60 天        ⇒ COMMON-V1=VETO，BLOCKED
 *
 * 用法：node scripts/test-rust-gate-b2.js       退出码：0 = 全过；1 = 任一失败
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GATE = path.join(ROOT, 'scripts/check-rust-gate.js');
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'shixi-b2-gate-'));

function makeSandbox(name, opts = {}) {
  const dir = path.join(base, name, 'proj');
  const files = {
    'scripts/check-rust-gate.js': fs.readFileSync(GATE),
    'scripts/gen-shixi-core.js': "'use strict';\n",
    'packages/shixi-core/index.js': "'use strict';\n",
    'package.json': JSON.stringify({
      name: 'b2-sandbox',
      scripts: opts.noServer ? {} : { 'start:server': 'node server/index.js' },
    }),
    '.github/workflows/ci.yml': opts.noCiCache ? 'name: ci\n' : 'name: ci\n# cargo cache ready\n',
  };
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  if (!opts.noServer) {
    fs.mkdirSync(path.join(dir, 'server'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'server/index.js'), "'use strict';\n");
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
  b2: {
    registeredUsers: 700, peakConcurrency: 35, dailyEvents: 200000, days: 21,
    nodeRssBytes: 1900000000, nodeCpuPct: 85, cpuOver80Minutes: 12,
    pgSlowUnindexedMs: 0, pgCpuPct: 45,
    sharedKernelVerified: true, dbNotBottleneck: true,
    p95Ms: 1200, successRatePct: 99.95, memoryDropPct: 48, replayDiffCount: 0,
  },
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const cases = [];
function check(id, fn) {
  try { const m = fn(); if (m !== true) throw new Error(m); cases.push({ id, ok: true, detail: 'PASS' }); }
  catch (e) { cases.push({ id, ok: false, detail: e.message }); }
}

check('B2-T1 全量达标正样本', () => {
  const d = makeSandbox('t1');
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, FULL), '--json']);
  if (r.code !== 2) return 'exit=' + r.code + ' (期望 2=ELIGIBLE)';
  if (verdictOf(r.json, 'B2') !== 'ELIGIBLE') return 'verdict=' + verdictOf(r.json, 'B2');
  for (const id of ['B2-AC1', 'B2-AC2', 'B2-AC3', 'B2-AC4']) {
    if (statusOf(r.json, id) !== 'OK') return id + '=' + statusOf(r.json, id);
  }
  return true;
});

check('B2-T2 变异 真实负载不足', () => {
  const d = makeSandbox('t2');
  const e = clone(FULL); e.b2.registeredUsers = 300;
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B2-1a') !== 'NO' || verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') {
    return 'B2-1a=' + statusOf(r.json, 'B2-1a') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

check('B2-T3 变异 Node未成瓶颈', () => {
  const d = makeSandbox('t3');
  const e = clone(FULL); e.b2.nodeRssBytes = 800000000; e.b2.nodeCpuPct = 40; e.b2.cpuOver80Minutes = 0;
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, e), '--json']);
  for (const id of ['B2-2a', 'B2-2b', 'B2-2c']) {
    if (statusOf(r.json, id) !== 'NO') return id + '=' + statusOf(r.json, id) + ' (期望 NO)';
  }
  if (verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') return 'verdict=' + verdictOf(r.json, 'B2');
  return true;
});

check('B2-T4 变异 PG慢查询未建索引', () => {
  const d = makeSandbox('t4');
  const e = clone(FULL); e.b2.pgSlowUnindexedMs = 250;
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B2-3a') !== 'NO' || verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') {
    return 'B2-3a=' + statusOf(r.json, 'B2-3a') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

check('B2-T5 变异 双端内核契约未确认', () => {
  const d = makeSandbox('t5');
  const e = clone(FULL); e.b2.sharedKernelVerified = false;
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B2-V1b') !== 'NO' || verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') {
    return 'B2-V1b=' + statusOf(r.json, 'B2-V1b') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

check('B2-T6 变异 DB侧为真实瓶颈', () => {
  const d = makeSandbox('t6');
  const e = clone(FULL); e.b2.dbNotBottleneck = false;
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, e), '--json']);
  if (statusOf(r.json, 'B2-V2') !== 'NO' || verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') {
    return 'B2-V2=' + statusOf(r.json, 'B2-V2') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

check('B2-T7 变异 立项验收门槛不达标', () => {
  const d = makeSandbox('t7');
  const e = clone(FULL); e.b2.p95Ms = 3000; e.b2.memoryDropPct = 20; e.b2.replayDiffCount = 3;
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, e), '--json']);
  for (const [id, exp] of [['B2-AC1', 'NO'], ['B2-AC3', 'NO'], ['B2-AC4', 'NO']]) {
    if (statusOf(r.json, id) !== exp) return id + '=' + statusOf(r.json, id) + ' (期望 ' + exp + ')';
  }
  if (verdictOf(r.json, 'B2') !== 'ELIGIBLE') return '验收独立于启动条件，verdict=' + verdictOf(r.json, 'B2');
  return true;
});

check('B2-T8 变异 薄服务端未上线短路', () => {
  const d = makeSandbox('t8', { noServer: true });
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, FULL), '--json']);
  if (statusOf(r.json, 'B2-PREQ') !== 'NO' || statusOf(r.json, 'B2-SKIP') !== 'SKIP' ||
      verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') {
    return 'B2-PREQ=' + statusOf(r.json, 'B2-PREQ') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

check('B2-T9 变异 CI无Rust缓存属能力前置', () => {
  const d = makeSandbox('t9', { noCiCache: true });
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, FULL), '--json']);
  if (statusOf(r.json, 'COMMON-V2') !== 'NO' || verdictOf(r.json, 'B2') !== 'NOT_TRIGGERED') {
    return 'COMMON-V2=' + statusOf(r.json, 'COMMON-V2') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

check('B2-T10 非法证据 fail closed', () => {
  const d = makeSandbox('t10');
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, '{bad json'), '--json']);
  if (r.code !== 1 || !/JSON/.test(r.stderr)) return 'exit=' + r.code + ' stderr=' + r.stderr.slice(0, 100);
  return true;
});

check('B2-T11 变异 考期窗口一票否决', () => {
  const d = makeSandbox('t11');
  const r = runGate(d, ['b2', '--evidence', writeEvidence(d, FULL), '--exam-date', '2027-01-20', '--json']);
  if (statusOf(r.json, 'COMMON-V1') !== 'VETO' || verdictOf(r.json, 'B2') !== 'BLOCKED') {
    return 'COMMON-V1=' + statusOf(r.json, 'COMMON-V1') + ' verdict=' + verdictOf(r.json, 'B2');
  }
  return true;
});

let failed = 0;
for (const c of cases) {
  console.log((c.ok ? '✓ ' : '✗ ') + c.id + '  ' + c.detail);
  if (!c.ok) failed++;
}
try { fs.rmSync(base, { recursive: true, force: true }); } catch (e) { /* 忽略清理失败 */ }
console.log('--- B2 启动条件自测: ' + (cases.length - failed) + '/' + cases.length + ' PASS ---');
process.exit(failed ? 1 : 0);
