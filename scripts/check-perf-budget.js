#!/usr/bin/env node
/**
 * scripts/check-perf-budget.js —— 性能预算与基线守卫（已串进 npm test）
 *
 * 判据分三层，**刻意分层**（因为本项目的 CI 跑在三种机器上：本机 Windows /
 *   托管 Linux / 自托管 Windows ⇒ 纯时间数值**跨机器不可比**）：
 *
 *   【A 层 · 硬失败 · 跨机器稳定】
 *     A1 采集成功且页面健康（LCP 元素存在 + #app-main 非空 + 无 pageerror）
 *        ⇒ **空/零指标不得放行**（否则「页面崩了 ⇒ 所有指标为 0」会假绿）
 *     A2 判分路径走通（提交后必须出现 .fb-title）⇒ 否则红
 *     A3 CLS ≤ 0.1（Core Web Vitals 阈值，比例量 ⇒ 跨机器可比）
 *     A4 LCP ≤ 2500ms（CWV 阈值）
 *     A5 判分提交交互 ≤ 200ms（CWV 的 INP 阈值）
 *     A6 首屏内容出现 ≤ 2000ms
 *     A7 体积预算（**字节精确比**，跨机器绝对稳定）：index.html / bank-ext.js /
 *        templates-book.js / shixi-mobile.html 各自 ≤ 阈值
 *     ⚠️ **两个动效上下文都查**（no-preference = 默认用户；reduce = 降级通道）⇒
 *        降级路径不得比默认路径更差。
 *
 *   【B 层 · 相对基线漂移 · 默认只告警】
 *     与 tests/perf-baseline.json 的实测水位（主上下文 no-preference）逐项比，
 *     超容差打印 ⚠️（含 Δ 与百分比）。
 *     ⚠️ **默认不判红**：时间类指标跨机器差异可达数倍（慢 CI 机器必然「变慢」）。
 *     ⇒ 用 --strict 开启判红（等两条 CI 路径都实测过水位后再收紧）。
 *
 *   【C 层 · fail closed】
 *     Playwright/Chromium 不可用 ⇒ **判红**（不是跳过）：本仓 CI 两条 job 都装了 chromium，
 *     装不上说明环境坏了 ⇒ 静默跳过 = 假绿。
 *
 * ⚠️ 本门禁**不比对 git HEAD**（对比 scripts/check-generated.js 的做法）：
 *   基线文件是**判据源**（像 tests/*.json），不是构建产物 ⇒ 工作区文件就是判据
 *   ⇒ 避免「产物入库型门禁在提交前必然红」这个坑（AGENTS 铁律）。
 *
 * 用法：node scripts/check-perf-budget.js [--strict]
 * 退出码：0 = 通过；1 = 有硬失败项
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASELINE = path.join(ROOT, 'tests', 'perf-baseline.json');
const TARGET = path.join(ROOT, 'index.html');
const STRICT = process.argv.includes('--strict');

function fmtBytes(n) {
  if (n === null || n === undefined) return '缺失';
  if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(2) + ' MB';
  return (n / 1024).toFixed(1) + ' KB';
}

(async () => {
  const fails = [];
  const warns = [];

  if (!fs.existsSync(BASELINE)) {
    console.error('✗ 性能基线缺失：' + path.relative(ROOT, BASELINE));
    console.error('  ⇒ 生成：node tools/perf-probe.js refresh index.html tests/perf-baseline.json');
    process.exit(1);
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  const th = base.thresholds || {};
  const PRIMARY = (base.meta && base.meta.primaryContext) || 'no-preference';

  // ---- 采集（唯一实现来自 tools/perf-probe.js，本门禁不复刻采集逻辑）----
  let current;
  try {
    const probe = require(path.join(ROOT, 'tools', 'perf-probe.js'));
    current = await probe.capture(TARGET);
  } catch (e) {
    console.error('✗ 性能采集失败 ⇒ 判红（fail closed，不静默跳过）');
    console.error('  原因：' + ((e && e.message) || e));
    console.error('  若是缺浏览器：npx playwright install chromium');
    process.exit(1);
  }

  const allErrors = current.meta.pageErrors || [];

  // ============ A 层：硬失败（每个上下文各查一遍）============
  for (const ctxName of Object.keys(current.contexts)) {
    const ctx = current.contexts[ctxName];
    const m = ctx.metrics;
    const s0 = (ctx.samples && ctx.samples[0]) || {};

    // A1 采集成功性 + 页面健康（**空指标不得放行** —— 页面崩了会全为 0 ⇒ 必须红）
    if (!(typeof m.lcpMs === 'number' && m.lcpMs > 0)) fails.push('A1[' + ctxName + '] LCP 未采集到（页面可能没起来）');
    if (!((ctx.lcpTags && ctx.lcpTags.length))) fails.push('A1[' + ctxName + '] LCP 元素缺失（首屏没有可测量的大元素）');
    if (!(typeof s0.mainLen === 'number' && s0.mainLen > 0)) fails.push('A1[' + ctxName + '] #app-main 为空（首屏没渲染出内容）');
    if (!(s0.quizEntered)) fails.push('A2[' + ctxName + '] 未能进入答题视图（startQuiz 入口异常）');
    if (!(s0.feedbackShown)) fails.push('A2[' + ctxName + '] 提交答案后未出现 .fb-title（判分路径断了）');
    // v4.0.12：视图切换是全站最重的交互（个人页）⇒ 切换必须真的发生，否则下面的 A8 无从谈起
    const sw0 = (ctx.switchSamples && ctx.switchSamples[0]) || {};
    if (!(sw0.switched)) fails.push('A2[' + ctxName + '] 视图切换未生效（点不到「我的」或未切成功）');
    // A9（v4.0.13 · **结构判据**）：个人页长页面靠 content-visibility 跳过屏幕外区块布局
    //   （实测：切个人页 120ms → 92ms、切换期长任务 1 个 → 0 个）。
    //   ⚠️ 这条优化**数值上守不住硬门槛**（差异仅 ~24ms，跨机器波动同量级 ⇒ 阈值不可用），
    //   ⇒ 改守「**手段还在不在**」：computed content-visibility 必须仍是 auto（跨机器零误红）。
    if (!(sw0.profileSectionCount >= 5)) {
      fails.push('A9[' + ctxName + '] 个人页 .profile-section 数量异常（' + sw0.profileSectionCount + '）⇒ 个人页结构变了，结构判据需同步更新');
    }
    if (sw0.profileContentVisibility !== 'auto') {
      fails.push('A9[' + ctxName + '] 个人页区块未启用 content-visibility（computed=' + (sw0.profileContentVisibility || '(空)') + '）⇒ 屏幕外布局优化已丢失');
    }
    // A10（v4.0.15 · **结构判据**）：底栏必须**预留高度** —— 否则「字体就绪后底栏变高 3px」
    //   ⇒ 底栏顶边上移 ⇒ CLS 回弹（实测该位移值 0.00494，占当时 CLS 的 65%）。
    //   ⚠️ 数值上 CLS 0.00253 与 0.005 门槛只差 2 倍余量 ⇒ 跨机器不保险 ⇒ 这里守「手段还在不在」。
    const t0 = (ctx.samples && ctx.samples[0]) || {};
    const tmh = t0.tabbarMinHeight;
    if (!tmh || tmh === 'auto' || tmh === '0px') {
      fails.push('A10[' + ctxName + '] 底栏未预留高度（computed min-height=' + (tmh || '(空)') + '）⇒ 字体替换引起的底栏位移会回来');
    }

    // A3~A6 CWV / 时延门槛
    const gates = [
      ['A3 CLS', m.cls, th.clsMax, 'CLS ≤ ' + th.clsMax],
      ['A4 LCP(ms)', m.lcpMs, th.lcpMaxMs, 'LCP ≤ ' + th.lcpMaxMs + 'ms'],
      ['A5 判分提交(ms)', m.submitClickMs, th.inpMaxMs, 'INP(判分提交) ≤ ' + th.inpMaxMs + 'ms'],
      ['A6 首屏内容(ms)', m.firstMainContentMs, th.firstMainContentMaxMs, '首屏内容 ≤ ' + th.firstMainContentMaxMs + 'ms'],
      ['A8 视图切换(ms)', m.viewSwitchMs, th.viewSwitchMaxMs, 'INP(视图切换) ≤ ' + th.viewSwitchMaxMs + 'ms']
    ];
    for (const [label, val, lim, desc] of gates) {
      if (typeof val !== 'number') { fails.push(label + '[' + ctxName + ']：未采集到该指标'); continue; }
      if (typeof lim !== 'number') { warns.push(label + '[' + ctxName + ']：基线未登记门槛值，跳过该门槛'); continue; }
      if (val > lim) fails.push(label + '[' + ctxName + '] = ' + val + ' 超门槛（' + desc + '）');
    }
  }

  if (allErrors.length) {
    fails.push('A1 采集期有 ' + allErrors.length + ' 条页面错误：' + allErrors.slice(0, 3).join(' | '));
  }

  // A7 体积预算（字节精确比）
  const budget = th.byteBudget || {};
  const bytes = current.bytes || {};
  for (const f of Object.keys(budget)) {
    const cur = bytes[f];
    if (cur === null || cur === undefined) { fails.push('A7 体积：' + f + ' 读不到（产物缺失？）'); continue; }
    if (cur > budget[f]) fails.push('A7 体积：' + f + ' = ' + fmtBytes(cur) + ' 超预算 ' + fmtBytes(budget[f]));
  }

  // ============ B 层：相对基线漂移（仅主上下文；默认告警，--strict 判红）============
  const tol = th.tolerance || {};
  const bctx = base.contexts && base.contexts[PRIMARY];
  const cctx = current.contexts[PRIMARY];
  const bm = (bctx && bctx.metrics) || {};
  const cm = (cctx && cctx.metrics) || {};
  const rel = (k, limKey, unit) => {
    const lim = tol[limKey];
    const b = bm[k], c = cm[k];
    if (typeof lim !== 'number') return;
    if (typeof b !== 'number' || typeof c !== 'number') return;
    const diff = c - b;
    if (Math.abs(diff) <= lim) return;
    const pct = b !== 0 ? Math.round((diff / b) * 100) : 0;
    const msg = 'B 漂移 ' + k + '：基线 ' + b + ' → 当前 ' + c + '（Δ ' + (diff > 0 ? '+' : '') + diff + (unit || '') + '，' + (pct > 0 ? '+' : '') + pct + '%，容差 ±' + lim + (unit || '') + '）';
    if (STRICT) fails.push(msg); else warns.push(msg);
  };
  rel('lcpMs', 'lcpAbsMs', 'ms');
  rel('fcpMs', 'fcpAbsMs', 'ms');
  rel('cls', 'clsAbs', '');
  rel('submitClickMs', 'inpAbsMs', 'ms');
  rel('bootLongTaskMaxMs', 'longTaskAbsMs', 'ms');
  rel('viewSwitchMs', 'viewSwitchAbsMs', 'ms');
  if (typeof tol.longTaskCountAbs === 'number'
      && typeof bm.bootLongTaskCount === 'number' && typeof cm.bootLongTaskCount === 'number') {
    const diff = cm.bootLongTaskCount - bm.bootLongTaskCount;
    if (Math.abs(diff) > tol.longTaskCountAbs) {
      const msg = 'B 漂移 bootLongTaskCount：基线 ' + bm.bootLongTaskCount + ' → 当前 ' + cm.bootLongTaskCount + '（容差 ±' + tol.longTaskCountAbs + ' 个）';
      if (STRICT) fails.push(msg); else warns.push(msg);
    }
  }

  // ============ 输出 ============
  console.log('[perf-budget] 本机实测（中位数，首屏/答题 ' + current.meta.samples + ' 次 + 切换 ' + current.meta.switchSamples + ' 次 × ' + Object.keys(current.contexts).length + ' 上下文，' + current.meta.platform + '）：');
  for (const ctxName of Object.keys(current.contexts)) {
    const ctx = current.contexts[ctxName];
    const m = ctx.metrics;
    const tag = ctxName === PRIMARY ? '（主口径）' : '';
    console.log('  [' + ctxName + ']' + tag +
      ' FCP ' + m.fcpMs + 'ms · LCP ' + m.lcpMs + 'ms（' + ((ctx.lcpTags || []).join('/') || '?') + '）· CLS ' + m.cls);
    console.log('  [' + ctxName + '] 首屏内容 ' + m.firstMainContentMs + 'ms · DCL ' + m.dclMs + 'ms · load ' + m.loadMs + 'ms' +
      ' · 启动长任务 ' + m.bootLongTaskCount + ' 个（最长 ' + m.bootLongTaskMaxMs + 'ms）· 交互期长任务 ' + m.quizLongTaskCount + ' 个');
    console.log('  [' + ctxName + '] 选项点击 ' + m.optionClickMs + 'ms · 判分提交 ' + m.submitClickMs + 'ms（处理 ' + m.submitProcessingMs + 'ms / 呈现 ' + m.submitPresentationMs + 'ms）');
    console.log('  [' + ctxName + '] 视图切换（切个人页）' + m.viewSwitchMs + 'ms（处理 ' + m.viewSwitchProcessingMs + 'ms / 呈现 ' + m.viewSwitchPresentationMs + 'ms）· 切换期长任务 ' + m.viewSwitchLongTaskCount + ' 个（最长 ' + m.viewSwitchLongTaskMaxMs + 'ms）');
    console.log('  [' + ctxName + '] 样本离散度：LCP ' + JSON.stringify(ctx.sampleSpread.lcpMs) + ' · 启动长任务 ' + JSON.stringify(ctx.sampleSpread.bootLongTaskMaxMs) + ' · CLS ' + JSON.stringify(ctx.sampleSpread.cls));
  }
  console.log('  体积：' + Object.keys(bytes).map((f) => f + ' ' + fmtBytes(bytes[f])).join(' · '));

  if (warns.length) {
    console.log('\n[perf-budget] ⚠️ 漂移告警 ' + warns.length + ' 项（--strict 下判红）：');
    warns.forEach((w) => console.log('  ⚠ ' + w));
  }

  if (fails.length) {
    console.error('\n[perf-budget] ❌ 硬失败 ' + fails.length + ' 项：');
    fails.forEach((f) => console.error('  ✗ ' + f));
    process.exit(1);
  }
  console.log('\n[perf-budget] ✅ 性能预算与基线守卫通过' + (STRICT ? '（--strict）' : ''));
  process.exit(0);
})().catch((e) => {
  console.error('✗ 性能守卫执行异常 ⇒ 判红：' + ((e && e.stack) || e));
  process.exit(1);
});
