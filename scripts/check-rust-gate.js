#!/usr/bin/env node
/**
 * scripts/check-rust-gate.js —— 语言栈决策门（方案 C / A / B1 / B2）可执行判定器
 *
 * 背景
 * ----
 * 见 docs/reports/2026-12-25-Rust重写可行性调研报告.md §六、§十一：
 *   方案 C = 维持现有 JS 单文件架构 + 三步走；
 *   方案 A = 全量 Rust 重写（结构性前提：放弃单文件离线硬约束）；
 *   方案 B1 = 题库解析器 / 构建管线 Rust 化；
 *   方案 B2 = 自托管同步服务端 Rust 化。
 *
 * 设计原则（防「空输入假绿」，本仓踩过多次）
 * --------------------------------------------
 *   1. 机器可判项一律实跑现成门禁，不靠文字声明；
 *   2. 需人工取证项（4 周推迟次数、JS 根因已排除、生产压测读数等）**绝不默认当作满足**
 *      ——没有 --evidence 即输出 MANUAL，整体结论保持 NOT_TRIGGERED；
 *   3. 区分「一票否决 VETO（考期窗口 / I/O 主导）⇒ BLOCKED」与
 *      「能力前置未就绪 NO（rustc/cargo/CI 缓存缺失）⇒ NOT_TRIGGERED」，不得混为一谈；
 *      C 健康检查门禁失败即 DEGRADED；
 *   4. fail closed：子进程异常 / 证据文件 JSON 非法 ⇒ 退出码 1，不静默放行。
 *
 * 用法
 * ----
 *   node scripts/check-rust-gate.js all                 # 判 C + A + B1 + B2（默认）
 *   node scripts/check-rust-gate.js a                   # 仅方案 A 结构性决策门（含字节预算余量）
 *   node scripts/check-rust-gate.js b1                  # 仅 B1（含 parse_bank 5 次实测）
 *   node scripts/check-rust-gate.js b1 --no-measure     # 仅 B1 静态/证据检查，不重跑解析器
 *   node scripts/check-rust-gate.js b2                  # 仅 B2
 *   node scripts/check-rust-gate.js c                   # 仅 C 健康检查（--quick 跳过 Playwright 重套件）
 *   node scripts/check-rust-gate.js all --quick --json  # 机器可读输出
 *   node scripts/check-rust-gate.js b1 --evidence D:/zk-quiz/tmpe/rust-gate-evidence.json
 *
 * 退出码
 * ------
 *   0 = 判定完成（含 NOT_TRIGGERED / HEALTHY / PARTIAL / BLOCKED / DEGRADED / SWITCH，脚本本身无异常）
 *   2 = 门被触发（A/B1/B2 ELIGIBLE 或 C 需换向 SWITCH）——供 CI/人工复核拦截
 *   1 = 脚本异常 / 证据文件非法 / 关键文件缺失（fail closed）
 *
 * 证据文件示例（JSON；只填确实取得的实测读数，不填猜测值）
 * --------------------------------------------------------
 *   {
 *     "common": { "thermalGuardReady": true },
 *     "b1": {
 *       "cpuSharePct": 88,
 *       "repeatMedianMs": 12000,
 *       "delays4w": 4,
 *       "jsRootCauseOptimized": true,
 *       "ioDominant": false
 *     },
 *     "b2": {
 *       "registeredUsers": 700,
 *       "peakConcurrency": 35,
 *       "dailyEvents": 200000,
 *       "days": 21,
 *       "nodeRssBytes": 1900000000,
 *       "nodeCpuPct": 85,
 *       "cpuOver80Minutes": 12,
 *       "pgSlowUnindexedMs": 0,
 *       "pgCpuPct": 45,
 *       "sharedKernelVerified": true,
 *       "p95Ms": 1200,
 *       "successRatePct": 99.95,
 *       "memoryDropPct": 48,
 *       "replayDiffCount": 0
 *     },
 *     "a": {
 *       "productDecisionSignedOff": true,
 *       "wasmInlineBytes": 200000,
 *       "lcpMs": 1200,
 *       "cls": 0.005,
 *       "costBenefitSignedOff": true,
 *       "hardwareGuardReady": true,
 *       "suite41Parity": true,
 *       "abParity14": true,
 *       "legacyDataZeroLoss": true
 *     }
 *   }
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

// ---------- 参数解析 ----------
const argv = process.argv.slice(2);
const opts = {
  mode: 'all',
  quick: false,
  json: false,
  noMeasure: false,
  runs: 5,
  evidence: null,
  examDate: '2027-04-01', // 公告前保守口径；公告确认后用 --exam-date 覆盖
};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === 'a' || a === 'b1' || a === 'b2' || a === 'c' || a === 'all') opts.mode = a;
  else if (a === '--quick') opts.quick = true;
  else if (a === '--json') opts.json = true;
  else if (a === '--no-measure') opts.noMeasure = true;
  else if (a === '--evidence') opts.evidence = path.resolve(ROOT, argv[++i] || '');
  else if (a === '--runs') opts.runs = Math.max(1, parseInt(argv[++i], 10) || 3);
  else if (a === '--exam-date') opts.examDate = argv[++i] || opts.examDate;
  else {
    console.error('未知参数: ' + a);
    process.exit(1);
  }
}

// ---------- 基础设施 ----------
function run(cmd, args, timeoutMs = 300000) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  const out = ((r.stdout || '') + '\n' + (r.stderr || '')).trim();
  return { code: r.status === null ? -1 : r.status, out: out.slice(-1600), ms: 0 };
}
function runTimed(cmd, args, timeoutMs = 300000) {
  const t0 = Date.now();
  const r = run(cmd, args, timeoutMs);
  r.ms = Date.now() - t0;
  return r;
}
function sha256(file) {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) return null;
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}
function median(arr) {
  const s = arr.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
function daysToExam() {
  const target = Date.parse(opts.examDate + 'T00:00:00Z');
  if (Number.isNaN(target)) throw new Error('无效 --exam-date: ' + opts.examDate);
  return Math.ceil((target - Date.now()) / 86400000);
}

const rows = [];
function rec(id, status, detail) {
  rows.push({ id, status, detail: String(detail || '').replace(/\s+/g, ' ').trim().slice(0, 300) });
}
const OK = 'OK', NO = 'NO', MANUAL = 'MANUAL', FAIL = 'FAIL', VETO = 'VETO', SKIP = 'SKIP';

function gateStep(id, cmd, args, detailOk = 'PASS') {
  const r = runTimed(cmd, args);
  rec(id, r.code === 0 ? OK : FAIL, (r.code === 0 ? detailOk : 'exit ' + r.code + ': ' + r.out.split('\n').slice(-2).join(' | ')) + ' (' + r.ms + 'ms)');
  return r.code === 0;
}
function requireEvidence(ev, section, key, label, predicate) {
  const val = ev && ev[section] ? ev[section][key] : undefined;
  if (val === undefined || val === null) {
    rec(label, MANUAL, '未提供 --evidence 中的 ' + section + '.' + key + '，不默认为满足');
    return null;
  }
  const ok = predicate(val);
  rec(label, ok ? OK : NO, JSON.stringify(val));
  return ok;
}
function vetoWindow() {
  const d = daysToExam();
  const hit = d <= 60;
  rec('COMMON-V1', hit ? VETO : OK,
    hit ? '距目标考期 ' + opts.examDate + ' = ' + d + ' 天（≤60 天，一票否决命中）'
      : '距目标考期 ' + opts.examDate + ' = ' + d + ' 天（>60 天，未命中）');
  return hit;
}
function vetoToolchain() {
  const rustc = run('rustc', ['--version']).code === 0;
  const cargo = run('cargo', ['--version']).code === 0;
  const ci = fs.existsSync(path.join(ROOT, '.github/workflows/ci.yml'))
    ? fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8') : '';
  const ciCache = /cargo|rust/i.test(ci);
  const ok = rustc && cargo && ciCache;
  // 能力前置未就绪记 NO（不触发），不是「一票否决 VETO」；两者语义必须分开
  rec('COMMON-V2', ok ? OK : NO, 'rustc=' + rustc + ' cargo=' + cargo + ' CI缓存=' + ciCache + (ok ? '' : '（能力前置未就绪）'));
  return ok;
}
let commonVetoCache = null;
function commonVetoes(ev) {
  if (commonVetoCache) return commonVetoCache; // 单次记录，all 模式下 B1/B2 共享，避免重复行
  const windowHit = vetoWindow();
  const toolReady = vetoToolchain();
  const src = (ev && ev.common && ev.common.thermalGuardReady !== undefined) ? ev.common
    : (ev && ev.b1 ? ev.b1 : {});
  const thermal = src.thermalGuardReady;
  rec('COMMON-V3', thermal === true ? OK : MANUAL,
    thermal === true ? 'CPU 限流与冷却方案已就绪' : '需人工确认 CPU 限流/冷却方案（防 Kernel-Power 41）');
  commonVetoCache = { hardVeto: windowHit, windowHit, toolReady, thermal };
  return commonVetoCache;
}

// ---------- B1：解析器 / 构建管线 Rust 化 ----------
function evalB1(ev) {
  let medianMs = null, deterministic = null;
  if (opts.noMeasure) {
    rec('B1-1a', SKIP, '--no-measure：未执行 parse_bank 三次实测');
  } else {
    const targets = ['parsed_bank.json', 'bank-ext.js'];
    const before = Object.fromEntries(targets.map(f => [f, sha256(f)]));
    if (Object.values(before).some(v => v === null)) {
      rec('B1-0', FAIL, '生成物缺失：' + targets.join(', '));
    } else {
      const runs = [];
      let aborted = false;
      for (let i = 0; i < opts.runs; i++) {
        const r = runTimed(process.execPath, ['parse_bank.js'], 300000);
        if (r.code !== 0) {
          rec('B1-0', FAIL, 'parse_bank.js 第 ' + (i + 1) + ' 次失败 exit ' + r.code + ': ' + r.out.split('\n').slice(-2).join(' | '));
          aborted = true;
          break;
        }
        runs.push(r.ms);
      }
      if (!aborted) {
        const after = Object.fromEntries(targets.map(f => [f, sha256(f)]));
        deterministic = JSON.stringify(before) === JSON.stringify(after);
        medianMs = median(runs);
        const minMs = Math.min(...runs), maxMs = Math.max(...runs);
        const spread = minMs > 0 ? +(maxMs / minMs).toFixed(2) : Infinity;
        const stable = spread <= 2;
        rec('B1-0', deterministic ? OK : FAIL,
          'runs_ms=' + JSON.stringify(runs) + ' median=' + medianMs + 'ms spread=' + spread +
          ' 产物前后字节一致=' + deterministic);
        rec('B1-1a', stable ? (medianMs > 10000 ? OK : NO) : MANUAL,
          stable ? '中位数 ' + medianMs + 'ms（门槛 >10000ms，离散比 ≤2 可信）'
            : '离散比 ' + spread + ' >2：机器负载噪声，测量不可信 ⇒ 须空闲时复测');
      }
    }
  }
  requireEvidence(ev, 'b1', 'cpuSharePct', 'B1-1b', v => v >= 60);
  const repeat = requireEvidence(ev, 'b1', 'repeatMedianMs', 'B1-1c', v => v > 10000);
  if (repeat === true && medianMs !== null) {
    const rm = ev.b1.repeatMedianMs;
    const ratio = +(Math.max(medianMs, rm) / Math.min(medianMs, rm)).toFixed(2);
    rec('B1-1c-ratio', ratio <= 1.4 ? OK : NO,
      '两次独立中位数 ' + medianMs + ' / ' + rm + 'ms，偏差比 ' + ratio + '（门槛 ≤1.40）');
  }
  requireEvidence(ev, 'b1', 'delays4w', 'B1-2', v => v >= 3);
  requireEvidence(ev, 'b1', 'jsRootCauseOptimized', 'B1-3', v => v === true);

  const ioDom = ev && ev.b1 ? ev.b1.ioDominant : undefined;
  rec('B1-V2', ioDom === true ? VETO : (ioDom === false ? OK : MANUAL),
    ioDom === undefined ? '未确认是否 I/O 主导（需 --evidence b1.ioDominant）' : 'ioDominant=' + ioDom);

  commonVetoes(ev);
  const gates = [
    'tests/parse-bank-test.js',
    'scripts/check-pool-decode.js',
    'scripts/check-qid-coverage.js',
    'scripts/check-generated.js',
  ];
  gates.forEach((g, i) => gateStep('B1-AC' + (i + 1), process.execPath, [g], g + ' PASS'));

  const hasFail = rows.some(r => r.status === FAIL || r.status === VETO);
  const commonReady = (rows.find(x => x.id === 'COMMON-V2') || {}).status === OK;
  const allOk = commonReady && ['B1-1a', 'B1-1b', 'B1-1c', 'B1-1c-ratio', 'B1-2', 'B1-3'].every(id => {
    const r = rows.find(x => x.id === id);
    return r && r.status === OK;
  });
  const verdict = hasFail ? 'BLOCKED' : (allOk ? 'ELIGIBLE' : 'NOT_TRIGGERED');
  return { gate: 'B1', verdict, medianMs, deterministic };
}

// ---------- B2：自托管同步服务端 Rust 化 ----------
function evalB2(ev) {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const serverPresent = fs.existsSync(path.join(ROOT, 'server')) ||
    fs.existsSync(path.join(ROOT, 'src/server')) ||
    Object.keys(pkg.scripts || {}).some(k => /server|start:server/.test(k));
  rec('B2-PREQ', serverPresent ? OK : NO,
    serverPresent ? '检测到服务端实现' : '薄服务端未上线（三步走前置未满足）⇒ B2 不评估');
  commonVetoes(ev);
  if (!serverPresent) {
    rec('B2-SKIP', SKIP, '前置未满足：跳过 B2 负载与验收项，NOT_TRIGGERED');
    return { gate: 'B2', verdict: 'NOT_TRIGGERED', serverPresent };
  }

  const fields = [
    ['B2-1a', 'registeredUsers', v => v >= 600],
    ['B2-1b', 'peakConcurrency', v => v >= 30],
    ['B2-1c', 'dailyEvents', v => v >= 180000],
    ['B2-1d', 'days', v => v >= 14],
    ['B2-2a', 'nodeRssBytes', v => v > 1.5 * 1024 * 1024 * 1024],
    ['B2-2b', 'nodeCpuPct', v => v > 80],
    ['B2-2c', 'cpuOver80Minutes', v => v >= 10],
    ['B2-3a', 'pgSlowUnindexedMs', v => v === 0],
    ['B2-3b', 'pgCpuPct', v => v < 70],
  ];
  fields.forEach(([id, key, pred]) => requireEvidence(ev, 'b2', key, id, pred));

  const coreOk = fs.existsSync(path.join(ROOT, 'packages/shixi-core/index.js')) &&
    fs.existsSync(path.join(ROOT, 'scripts/gen-shixi-core.js'));
  rec('B2-V1a', coreOk ? OK : VETO, 'shixi-core 单一内核生成链存在=' + coreOk);
  requireEvidence(ev, 'b2', 'sharedKernelVerified', 'B2-V1b', v => v === true);
  requireEvidence(ev, 'b2', 'dbNotBottleneck', 'B2-V2', v => v === true);

  const accept = [
    ['B2-AC1', 'p95Ms', v => v <= 2000, '≤2000ms'],
    ['B2-AC2', 'successRatePct', v => v >= 99.9, '≥99.9%'],
    ['B2-AC3', 'memoryDropPct', v => v >= 40, '≥40%'],
    ['B2-AC4', 'replayDiffCount', v => v === 0, '=0'],
  ];
  accept.forEach(([id, key, pred, desc]) => {
    if (ev && ev.b2 && ev.b2[key] !== undefined) requireEvidence(ev, 'b2', key, id, pred);
    else rec(id, SKIP, '未提供验收读数 ' + desc + '（仅立项后验收）');
  });

  const hasFail = rows.some(r => r.status === FAIL || r.status === VETO);
  const commonReady = (rows.find(x => x.id === 'COMMON-V2') || {}).status === OK;
  const mainIds = ['B2-1a', 'B2-1b', 'B2-1c', 'B2-1d', 'B2-2a', 'B2-2b', 'B2-2c', 'B2-3a', 'B2-3b', 'B2-V1b', 'B2-V2'];
  const allOk = commonReady && serverPresent && mainIds.every(id => {
    const r = rows.find(x => x.id === id);
    return r && r.status === OK;
  });
  const verdict = hasFail ? 'BLOCKED' : (allOk ? 'ELIGIBLE' : 'NOT_TRIGGERED');
  return { gate: 'B2', verdict, serverPresent };
}

// ---------- C：维持现状健康检查 ----------
function evalC() {
  if (!opts.quick) {
    // 逐条执行 package.json 的 scripts.test（shell 命令行按空白分词，逐条用 process.execPath 跑）
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const cmds = String(pkg.scripts.test || '').split(' && ').map(s => s.trim()).filter(Boolean);
    let okCount = 0, firstFail = null;
    for (let i = 0; i < cmds.length; i++) {
      const tokens = cmds[i].split(/\s+/);
      if (tokens[0] !== 'node') { firstFail = '#' + (i + 1) + ' 非 node 命令，无法直跑: ' + cmds[i]; break; }
      const r = runTimed(process.execPath, tokens.slice(1));
      if (r.code !== 0) {
        firstFail = '#' + (i + 1) + ' ' + cmds[i] + ' exit ' + r.code + ': ' + r.out.split('\n').slice(-3).join(' | ');
        break;
      }
      okCount++;
    }
    rec('C-G1', firstFail ? FAIL : OK, firstFail || ('npm test ' + okCount + ' 条全绿'));
    // 等价展开 npm run ab:check（Windows 下直接 spawn npm 会 ENOENT）
    const ab1 = runTimed(process.execPath, ['tools/ab-snapshot.js', 'capture', 'index.html', 'tmpe/ab/current.json']);
    const ab2 = ab1.code === 0
      ? runTimed(process.execPath, ['tools/ab-snapshot.js', 'compare', 'tests/ab-baseline.json', 'tmpe/ab/current.json'])
      : null;
    const abOk = ab1.code === 0 && ab2 && ab2.code === 0;
    rec('C-G4', abOk ? OK : FAIL,
      abOk ? 'A/B 14/14 逐字一致' : ('A/B 失败: ' + (ab1.code !== 0 ? ab1.out : (ab2 ? ab2.out : ''))));
  } else {
    rec('C-G1', SKIP, '--quick：跳过 npm test 41 条（发版判定须完整运行）');
    rec('C-G4', SKIP, '--quick：跳过 A/B 14 场景逐字对照');
  }
  gateStep('C-G2', process.execPath, ['scripts/check-generated.js'], '12 生成物 + 真相源自证 + 版本三方同源');
  gateStep('C-G3', process.execPath, ['scripts/check-perf-budget.js'], '性能预算 A 层硬门槛');
  gateStep('C-G5', process.execPath, ['scripts/check-qid-coverage.js'], 'qid 全池覆盖（三步走前置）');
  gateStep('C-G6', process.execPath, ['scripts/check-event-coverage.js'], '事件层打点覆盖（三步走前置）');

  // 单文件形态不变量（零外部脚本/样式请求 + 内联样式与脚本）
  const files = ['index.html', 'shixi-mobile.html'];
  let shapeOk = true, detail = [];
  for (const f of files) {
    const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const ext = /<(?:script|link)[^>]+(?:src|href)\s*=\s*["']https?:/i.test(txt);
    const inline = /<style/i.test(txt) && /<script/i.test(txt);
    const ok = !ext && inline;
    if (!ok) shapeOk = false;
    detail.push(f + '=' + (ok ? 'OK' : 'FAIL'));
  }
  rec('C-G7', shapeOk ? OK : FAIL, '单文件离线形态: ' + detail.join(', '));

  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const singleFileProduct = /单文件/.test(readme) && /离线/.test(readme);
  rec('C-V1', singleFileProduct ? OK : VETO, 'README 仍声明单文件离线产品定位=' + singleFileProduct);
  const d = daysToExam();
  rec('C-V2', d <= 60 ? VETO : OK,
    d <= 60 ? '距考期 ≤60 天：C 强制生效，禁止语言层大手术' : '距考期 ' + d + ' 天（>60）');

  const fail = rows.some(r => r.status === FAIL || r.status === VETO);
  // quick 跳过重套件 ⇒ 不得判 HEALTHY（防「空输入假绿」），完整健康检查须不带 --quick
  const verdict = fail ? 'DEGRADED' : (opts.quick ? 'PARTIAL' : 'HEALTHY');
  return { gate: 'C', verdict };
}

// ---------- A：全量 Rust 重写（结构性决策门） ----------
function evalA(ev) {
  // 结构性判据源必须是机器可读契约，不从 README 自然语言猜测（「不再要求单文件离线」会误判）
  const constraintPath = path.join(ROOT, 'data/constraints.json');
  if (!fs.existsSync(constraintPath)) throw new Error('缺失结构性判据源 data/constraints.json（fail closed）');
  const constraints = JSON.parse(fs.readFileSync(constraintPath, 'utf8'));
  if (typeof constraints.singleFileOffline !== 'boolean') {
    throw new Error('data/constraints.json 的 singleFileOffline 必须为 boolean（fail closed）');
  }
  const stillSingleFile = constraints.singleFileOffline;
  rec('A-V1', stillSingleFile ? VETO : OK,
    stillSingleFile
      ? 'data/constraints.json singleFileOffline=true ⇒ 单文件离线硬约束仍生效，方案 A 全量重写结构性不成立'
      : 'data/constraints.json singleFileOffline=false ⇒ 产品约束已翻转（须有书面决策记录）');

  // 预算余量来自判据源 tests/perf-baseline.json（非构建产物）
  const bl = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/perf-baseline.json'), 'utf8'));
  const budget = bl.thresholds.byteBudget || {};
  const bytes = bl.bytes || {};
  const headroom = (budget['index.html'] || 0) - (bytes['index.html'] || 0);
  const mobileHeadroom = (budget['shixi-mobile.html'] || 0) - (bytes['shixi-mobile.html'] || 0);
  rec('A-0', OK, 'A7 字节预算余量：index.html=' + headroom + ' B, shixi-mobile.html=' + mobileHeadroom +
    ' B（判据源 tests/perf-baseline.json）');

  requireEvidence(ev, 'a', 'productDecisionSignedOff', 'A-1', v => v === true && !stillSingleFile);
  requireEvidence(ev, 'a', 'wasmInlineBytes', 'A-2a', v => v <= headroom);
  requireEvidence(ev, 'a', 'lcpMs', 'A-2b', v => v <= (bl.thresholds.lcpMaxMs || 2500));
  requireEvidence(ev, 'a', 'cls', 'A-2c', v => v <= (bl.thresholds.clsMax || 0.005));
  gateStep('A-3a', process.execPath, ['scripts/check-generated.js'], '12 产物黄金基准');
  gateStep('A-3b', process.execPath, ['scripts/check-qid-coverage.js'], 'qid 全池契约');
  gateStep('A-3c', process.execPath, ['scripts/check-event-coverage.js'], '事件层契约');
  if (!opts.quick) {
    const ab1 = runTimed(process.execPath, ['tools/ab-snapshot.js', 'capture', 'index.html', 'tmpe/ab/current.json']);
    const ab2 = ab1.code === 0
      ? runTimed(process.execPath, ['tools/ab-snapshot.js', 'compare', 'tests/ab-baseline.json', 'tmpe/ab/current.json'])
      : null;
    rec('A-3d', ab1.code === 0 && ab2 && ab2.code === 0 ? OK : FAIL, 'A/B 14 场景逐字黄金基准');
  } else {
    rec('A-3d', SKIP, '--quick：跳过 A/B 14 场景黄金基准');
  }
  requireEvidence(ev, 'a', 'costBenefitSignedOff', 'A-4a', v => v === true);
  requireEvidence(ev, 'a', 'hardwareGuardReady', 'A-4b', v => v === true);
  commonVetoes(ev);
  for (const [id, key] of [['A-AC1', 'suite41Parity'], ['A-AC2', 'abParity14'], ['A-AC3', 'legacyDataZeroLoss']]) {
    if (ev && ev.a && ev.a[key] !== undefined) requireEvidence(ev, 'a', key, id, v => v === true);
    else rec(id, SKIP, '立项后验收项未提供：' + key);
  }
  const hasVeto = rows.some(r => r.status === VETO);
  const commonReady = (rows.find(x => x.id === 'COMMON-V2') || {}).status === OK;
  const mainIds = ['A-1', 'A-2a', 'A-2b', 'A-2c', 'A-3a', 'A-3b', 'A-3c', 'A-3d',
    'A-4a', 'A-4b', 'A-AC1', 'A-AC2', 'A-AC3'];
  const mainOk = mainIds.every(id => (rows.find(x => x.id === id) || {}).status === OK);
  const verdict = hasVeto ? 'BLOCKED' : (commonReady && mainOk ? 'ELIGIBLE' : 'NOT_TRIGGERED');
  return { gate: 'A', verdict, headroomBytes: headroom, mobileHeadroomBytes: mobileHeadroom };
}

// ---------- 执行与输出 ----------
let evidence = null;
if (opts.evidence) {
  if (!fs.existsSync(opts.evidence)) {
    console.error('证据文件不存在: ' + opts.evidence);
    process.exit(1);
  }
  try { evidence = JSON.parse(fs.readFileSync(opts.evidence, 'utf8')); }
  catch (e) { console.error('证据文件 JSON 非法: ' + e.message); process.exit(1); }
}

let results = [];
try {
  if (opts.mode === 'a') results.push(evalA(evidence));
  else if (opts.mode === 'b1') results.push(evalB1(evidence));
  else if (opts.mode === 'b2') results.push(evalB2(evidence));
  else if (opts.mode === 'c') results.push(evalC());
  else {
    results.push(evalC());
    results.push(evalA(evidence));
    results.push(evalB1(evidence));
    results.push(evalB2(evidence));
  }
} catch (e) {
  console.error('判定器异常（fail closed）: ' + e.stack);
  process.exit(1);
}

if (opts.mode === 'all' && results.some(r => (r.gate === 'A' || r.gate === 'B1' || r.gate === 'B2') && r.verdict === 'ELIGIBLE')) {
  const c = results.find(r => r.gate === 'C');
  if (c && c.verdict !== 'DEGRADED') c.verdict = 'SWITCH';
}
const triggered = results.some(r => r.verdict === 'ELIGIBLE' || r.verdict === 'SWITCH');
if (opts.json) {
  console.log(JSON.stringify({ mode: opts.mode, quick: opts.quick, rows, results }, null, 2));
} else {
  console.log('=== 语言栈决策门判定 (' + opts.mode + (opts.quick ? ' --quick' : '') + ') ===');
  const w = Math.max(12, ...rows.map(r => r.id.length));
  for (const r of rows) {
    console.log(r.id.padEnd(w) + '  ' + r.status.padEnd(7) + '  ' + r.detail);
  }
  console.log('--- 结论 ---');
  for (const r of results) console.log(r.gate + ': ' + r.verdict);
  console.log('建议: ' + (triggered
    ? '达到触发门槛，进入人工复核与立项流程（本报告门仅为必要条件，非充分条件）'
    : '维持方案 C；未触发 Rust 局部重写'));
}
process.exit(triggered ? 2 : 0);
