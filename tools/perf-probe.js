#!/usr/bin/env node
/**
 * tools/perf-probe.js —— 首屏性能采集器（实验室合成测量 · 非 RUM）
 *
 * 为什么存在：
 *   本项目是**本地 file:// 双击打开的单文件应用**（无服务端、无 CDN、无外联）
 *   ⇒ 插件 skill 里「TTFB / CDN / HTTP2 / Early Hints / Cache-Control / Service Worker /
 *     Speculation Rules / web-vitals 上报」全部**不适用**；唯一成立的性能口径是
 *     **实验室合成测量**：用浏览器原生 PerformanceObserver 采 LCP / INP / CLS / 长任务。
 *   ⇒ 本工具是那个测量装置，且是**唯一实现**（守卫 scripts/check-perf-budget.js 只 require
 *     本文件的采集函数，**不复刻**任何采集逻辑 —— AGENTS 铁律「别在门禁里复刻一份」）。
 *
 * ⚠️ 三个必须做对的口径（都是实测踩出来的，不是想当然）：
 *   ① **首屏指标必须在进入答题流程之前读**。LCP/CLS 是**持续更新**的：
 *      若先走答题流程再读，LCP 元素会变成答题页的题干块（DIV.quiz-stem）而不是首屏
 *      的 IMG.hero__img ⇒ 测到的不是首屏。故：**首屏快照**与**交互快照**两段分离。
 *   ② **必须采两个动效上下文**。默认用户走 no-preference（GSAP 时间轴真的播），
 *      少数用户走 reduce（降级通道，一个 tween 都不播）—— 两者的启动开销不同
 *      ⇒ 主口径取 **no-preference**。
 *   ③ **视图切换必须单独测**（v4.0.12 补上）：切「我的」曾实测出 **168ms 的 click**
 *      （≈ CWV INP 上限 200ms），而首版探针只测答题路径 ⇒ 完全看不见这条最重的交互。
 *      切换测量**独立采样**（新开页面、不与答题路径共用状态，避免互相污染）。
 *
 * 确定性保障（照抄 tools/ab-snapshot.js 的口径，否则跨次采集不可比）：
 *   ① 固定时钟（Date.now / new Date() → 2026-03-15T08:00:00Z）；
 *   ② 固定随机源（Math.random → LCG，种子 20260315）⇒ 抽题与选项乱序稳定；
 *   ③ 固定种子数据（Store.data = Store._default() + 一个自考考期）⇒ 不吃持久化残留；
 *   ④ 固定视口 412×915（主场景：手机）；
 *   ⑤ **多次采样取中位数** ⇒ 单次离群值不改变结论。
 *
 * 采集面（**只读浏览器原生指标，不读项目任何常量** —— 避免「审计工具与被测对象同口径」的假绿）：
 *   首屏段：fcp / lcp(+元素) / cls(+归因) / longtask / dcl / load / 首屏内容出现时刻
 *   答题段：选项点击、**判分提交**的 event duration（⇒ INP 近似）+ 处理/呈现分段
 *   切换段：切「我的」的 event duration + 切换期长任务（**独立采样**）
 *   体积段：index.html / bank-ext.js / templates-book.js / shixi-mobile.html 的字节数（**确定性**）
 *
 * 用法：
 *   node tools/perf-probe.js capture <html> <out.json>     # 采集并写出
 *   node tools/perf-probe.js refresh <html> <baseline.json> # 刷新基线实测水位（保留 thresholds）
 *   node tools/perf-probe.js compare <baseline.json> <current.json>
 *
 * 退出码：0 = 成功；2 = 用法错误 / 采集失败
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const FIXED_NOW = Date.parse('2026-03-15T08:00:00Z');
const DEFAULT_SAMPLES = 3;
const SWITCH_SAMPLES = 2;          // 视图切换采样次数（确定性高，2 次取均值即可）
const VIEWPORT = { width: 412, height: 915 };
const CONTEXTS = ['no-preference', 'reduce'];
const PRIMARY_CONTEXT = 'no-preference';
const BYTE_TARGETS = ['index.html', 'bank-ext.js', 'templates-book.js', 'shixi-mobile.html'];
const SWITCH_TARGET = '[data-view="profile"]';   // 底栏「我的」（自考态底栏：地图 / 我的）

function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/**
 * 注入到页面上下文：确定性时钟 + 确定性随机源 + 指标收集器。
 * 必须在 goto 之前注入（addInitScript）⇒ 连 boot 阶段的 Date.now 都被固定。
 */
function initScript() {
  const FIXED = Date.parse('2026-03-15T08:00:00Z');
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length === 0) super(FIXED); else super(...args); }
    static now() { return FIXED; }
  }
  // eslint-disable-next-line no-global-assign
  Date = FixedDate;
  let seed = 20260315;
  Math.random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  window.__perf = { lcp: 0, lcpTag: '', cls: 0, shifts: [], long: [], events: [], paints: {} };
  const p = window.__perf;
  const safe = (fn) => { try { fn(); } catch (e) { /* 浏览器不支持该类型 ⇒ 跳过 */ } };
  safe(() => new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      p.lcp = e.startTime;
      p.lcpTag = e.element
        ? (e.element.tagName + (e.element.className ? '.' + String(e.element.className).trim().split(/\s+/)[0] : ''))
        : '';
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true }));
  safe(() => new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      if (e.hadRecentInput) continue;
      p.cls += e.value;
      p.shifts.push({
        v: Number(e.value.toFixed(5)),
        t: Math.round(e.startTime),
        src: (e.sources || []).map((s) => (s.node ? s.node.tagName + '.' + String(s.node.className || '').trim().split(/\s+/)[0] : '?'))
      });
    }
  }).observe({ type: 'layout-shift', buffered: true }));
  safe(() => new PerformanceObserver((l) => {
    for (const e of l.getEntries()) p.long.push({ t: Math.round(e.startTime), d: Math.round(e.duration), name: e.name });
  }).observe({ type: 'longtask', buffered: true }));
  safe(() => new PerformanceObserver((l) => {
    for (const e of l.getEntries()) {
      if (e.duration <= 0) continue;
      p.events.push({
        n: e.name,
        d: Math.round(e.duration),
        delay: Math.round(e.processingStart - e.startTime),
        proc: Math.round(e.processingEnd - e.processingStart),
        pres: Math.round((e.startTime + e.duration) - e.processingEnd)
      });
    }
  }).observe({ type: 'event', buffered: true, durationThreshold: 16 }));
  safe(() => new PerformanceObserver((l) => {
    for (const e of l.getEntries()) p.paints[e.name] = Math.round(e.startTime);
  }).observe({ type: 'paint', buffered: true }));
}

/** 首屏段快照：必须在进入答题流程之前读（LCP/CLS 会持续更新）。 */
function readFirstScreen() {
  const p = window.__perf;
  return {
    lcp: Math.round(p.lcp),
    lcpTag: p.lcpTag,
    cls: Number(p.cls.toFixed(5)),
    shifts: p.shifts.slice(),
    long: p.long.slice(),
    paints: Object.assign({}, p.paints)
  };
}

async function openPage(browser, url, contextName) {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push('console: ' + m.text().slice(0, 200)); });
  await page.emulateMedia({ reducedMotion: contextName });
  await page.addInitScript(initScript);
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  return { page, pageErrors };
}

/** 采样 1：首屏 + 答题路径（选项点击 / 判分提交）。 */
async function sampleOnce(browser, url, contextName, sampleIndex) {
  const { page, pageErrors } = await openPage(browser, url, contextName);

  // 等首屏内容真正出现（boot 之后）
  const boot = await page.evaluate(async () => {
    const main = document.getElementById('app-main');
    let firstContent = null;
    for (let i = 0; i < 160; i++) {
      if (main && main.innerHTML.trim().length > 0) { firstContent = performance.now(); break; }
      await new Promise((r) => setTimeout(r, 25));
    }
    const nav = performance.getEntriesByType('navigation')[0] || {};
    return {
      firstContent: firstContent === null ? null : Math.round(firstContent),
      dcl: Math.round(nav.domContentLoadedEventEnd || 0),
      load: Math.round(nav.loadEventEnd || 0),
      mainLen: main ? main.innerHTML.length : -1
    };
  });

  // ★ 首屏快照（进入答题之前 —— 否则 LCP 会变成答题页元素）
  //   ⚠️ 必须先等 LCP 条目入队：LCP 要等元素 **paint 之后**才进 PerformanceObserver，
  //      读太早会拿到 0（实测：3 次采样里 1 次读到 0 ⇒ 采样抖动，基线中位数被拉歪）。
  //      等不到就如实记 0 ⇒ 由守卫的 A1 判红（真问题，不掩盖）。
  await page.waitForFunction(() => window.__perf && window.__perf.lcp > 0, null, { timeout: 1500 }).catch(() => {});
  await page.waitForTimeout(120);
  const fs1 = await page.evaluate(readFirstScreen);

  // ---- 真实答题路径：走产品真实入口 startQuiz()（照抄 tools/ab-snapshot.js 的 quiz 场景口径）----
  const quizEntered = await page.evaluate(() => {
    try {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
      startQuiz();
      return !!document.querySelector('.quiz-option');
    } catch (e) { return false; }
  });
  await page.waitForSelector('.quiz-option', { timeout: 8000 }).catch(() => {});

  const longBefore = fs1.long.length;

  // 选项点击
  let optionClick = null;
  const opt = await page.$('.quiz-option');
  if (opt) {
    const mark = await page.evaluate(() => window.__perf.events.length);
    await opt.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
    optionClick = await page.evaluate((m) => {
      const evs = window.__perf.events.slice(m).filter((e) => e.n === 'click');
      return evs.length ? evs[evs.length - 1] : null;
    }, mark);
  }

  // 判分提交（真实点击「提交答案」）⇒ INP 的核心路径
  let submitClick = null;
  const submit = await page.$('#app-main .quiz-footer .btn-primary, #app-main .btn-primary');
  if (submit) {
    const mark = await page.evaluate(() => window.__perf.events.length);
    await submit.click({ timeout: 5000 }).catch(() => {});
    await page.waitForSelector('.fb-title', { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(300);
    submitClick = await page.evaluate((m) => {
      const evs = window.__perf.events.slice(m).filter((e) => e.n === 'click');
      return evs.length ? evs[evs.length - 1] : null;
    }, mark);
  }
  const feedbackShown = await page.evaluate(() => !!document.querySelector('.fb-title'));
  // v4.0.15：**结构判据**（跨机器稳）—— 底栏是否预留了高度（字体替换引起的位移的「手段还在不在」）
  const tabbarMinHeight = await page.evaluate(() => {
    const b = document.getElementById('app-tabbar');
    return b ? getComputedStyle(b).minHeight : '';
  });
  const fs2 = await page.evaluate(readFirstScreen);

  await page.close();

  const bootLong = fs1.long;
  const quizLong = fs2.long.slice(longBefore);
  const clsTop = fs1.shifts.slice().sort((a, b) => b.v - a.v).slice(0, 3);

  return {
    index: sampleIndex,
    context: contextName,
    fcpMs: fs1.paints['first-paint'] != null ? fs1.paints['first-paint'] : null,
    lcpMs: fs1.lcp,
    lcpTag: fs1.lcpTag,
    cls: fs1.cls,
    clsTop,
    longTaskCount: bootLong.length,
    longTaskMaxMs: bootLong.length ? Math.max.apply(null, bootLong.map((t) => t.d)) : 0,
    bootLongTaskCount: bootLong.length,
    bootLongTaskMaxMs: bootLong.length ? Math.max.apply(null, bootLong.map((t) => t.d)) : 0,
    quizLongTaskCount: quizLong.length,
    quizLongTaskMaxMs: quizLong.length ? Math.max.apply(null, quizLong.map((t) => t.d)) : 0,
    dclMs: boot.dcl,
    loadMs: boot.load,
    firstMainContentMs: boot.firstContent,
    mainLen: boot.mainLen,
    optionClickMs: optionClick ? optionClick.d : null,
    submitClickMs: submitClick ? submitClick.d : null,
    submitProcessingMs: submitClick ? submitClick.proc : null,
    submitPresentationMs: submitClick ? submitClick.pres : null,
    quizEntered,
    feedbackShown,
    tabbarMinHeight,
    pageErrors
  };
}

/**
 * 采样 2：**视图切换**（独立采样 ⇒ 不与答题路径共用状态，避免互相污染）。
 * 切「我的」（个人页：报告卡 + 事件日志 + 存储用量 ⇒ 全站最重的视图）。
 */
async function sampleSwitchOnce(browser, url, contextName, sampleIndex) {
  const { page, pageErrors } = await openPage(browser, url, contextName);
  await page.waitForTimeout(500);
  const mark = await page.evaluate(() => window.__perf.events.length);
  const longMark = await page.evaluate(() => window.__perf.long.length);
  let switched = false;
  try {
    await page.click(SWITCH_TARGET, { timeout: 8000 });
    switched = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      return !!(el && String(el.className).indexOf('active') >= 0);
    }, SWITCH_TARGET);
  } catch (e) { /* 点不到（底栏结构变化）⇒ switched 保持 false ⇒ 守卫判红 */ }
  await page.waitForTimeout(800);
  const res = await page.evaluate((arg) => {
    const evs = window.__perf.events.slice(arg.m).filter((e) => e.n === 'click');
    const c = evs.length ? evs[evs.length - 1] : null;
    const longs = window.__perf.long.slice(arg.l);
    // v4.0.13：**结构判据**（跨机器稳、不受性能波动影响）—— 个人页区块是否真的启用了
    //   content-visibility（屏幕外布局优化的「手段还在不在」，而非「数值有没有变」）
    const secs = [...document.querySelectorAll('#app-main .profile-section')];
    const cv = secs.length ? getComputedStyle(secs[0]).contentVisibility : '';
    return {
      click: c,
      longCount: longs.length,
      longMax: longs.length ? Math.max.apply(null, longs.map((t) => t.d)) : 0,
      profileSectionCount: secs.length,
      profileContentVisibility: cv
    };
  }, { m: mark, l: longMark });
  await page.close();
  return {
    index: sampleIndex,
    context: contextName,
    switchMs: res.click ? res.click.d : null,
    switchProcessingMs: res.click ? res.click.proc : null,
    switchPresentationMs: res.click ? res.click.pres : null,
    switchLongTaskCount: res.longCount,
    switchLongTaskMaxMs: res.longMax,
    profileSectionCount: res.profileSectionCount,
    profileContentVisibility: res.profileContentVisibility,
    switched,
    pageErrors
  };
}

/** 采集 N 次 × 每个上下文，并求中位数。 */
async function capture(htmlPath, sampleCount) {
  const n = sampleCount || DEFAULT_SAMPLES;
  const abs = path.resolve(htmlPath);
  if (!fs.existsSync(abs)) throw new Error('待测文件不存在：' + abs);
  const url = 'file:///' + abs.replace(/\\/g, '/');

  const browser = await chromium.launch();
  const contexts = {};
  const allErrors = [];
  try {
    for (const ctx of CONTEXTS) {
      const samples = [];
      for (let i = 0; i < n; i++) {
        const s = await sampleOnce(browser, url, ctx, i);
        allErrors.push.apply(allErrors, s.pageErrors);
        samples.push(s);
      }
      // 视图切换：独立采样
      const swSamples = [];
      for (let i = 0; i < SWITCH_SAMPLES; i++) {
        const s = await sampleSwitchOnce(browser, url, ctx, i);
        allErrors.push.apply(allErrors, s.pageErrors);
        swSamples.push(s);
      }
      const pick = (key) => median(samples.map((s) => s[key]).filter((v) => typeof v === 'number'));
      const pickSw = (key) => median(swSamples.map((s) => s[key]).filter((v) => typeof v === 'number'));
      contexts[ctx] = {
        metrics: {
          fcpMs: pick('fcpMs'),
          lcpMs: pick('lcpMs'),
          cls: Number((median(samples.map((s) => s.cls)) || 0).toFixed(5)),
          dclMs: pick('dclMs'),
          loadMs: pick('loadMs'),
          firstMainContentMs: pick('firstMainContentMs'),
          longTaskCount: median(samples.map((s) => s.longTaskCount)),
          longTaskMaxMs: median(samples.map((s) => s.longTaskMaxMs)),
          bootLongTaskCount: median(samples.map((s) => s.bootLongTaskCount)),
          bootLongTaskMaxMs: median(samples.map((s) => s.bootLongTaskMaxMs)),
          quizLongTaskCount: median(samples.map((s) => s.quizLongTaskCount)),
          quizLongTaskMaxMs: median(samples.map((s) => s.quizLongTaskMaxMs)),
          optionClickMs: pick('optionClickMs'),
          submitClickMs: pick('submitClickMs'),
          submitProcessingMs: pick('submitProcessingMs'),
          submitPresentationMs: pick('submitPresentationMs'),
          viewSwitchMs: pickSw('switchMs'),
          viewSwitchProcessingMs: pickSw('switchProcessingMs'),
          viewSwitchPresentationMs: pickSw('switchPresentationMs'),
          viewSwitchLongTaskCount: median(swSamples.map((s) => s.switchLongTaskCount)),
          viewSwitchLongTaskMaxMs: median(swSamples.map((s) => s.switchLongTaskMaxMs))
        },
        lcpTags: Array.from(new Set(samples.map((s) => s.lcpTag).filter(Boolean))),
        sampleSpread: {
          lcpMs: samples.map((s) => s.lcpMs),
          cls: samples.map((s) => s.cls),
          bootLongTaskMaxMs: samples.map((s) => s.bootLongTaskMaxMs),
          submitClickMs: samples.map((s) => s.submitClickMs),
          viewSwitchMs: swSamples.map((s) => s.switchMs)
        },
        samples,
        switchSamples: swSamples
      };
    }
  } finally {
    await browser.close();
  }

  const bytes = {};
  for (const f of BYTE_TARGETS) {
    const p = path.join(ROOT, f);
    bytes[f] = fs.existsSync(p) ? fs.statSync(p).size : null;
  }

  return {
    meta: {
      capturedAt: new Date().toISOString(),
      target: path.relative(ROOT, abs).replace(/\\/g, '/'),
      samples: n,
      switchSamples: SWITCH_SAMPLES,
      contexts: CONTEXTS,
      primaryContext: PRIMARY_CONTEXT,
      viewport: VIEWPORT,
      fixedNow: new Date(FIXED_NOW).toISOString(),
      node: process.version,
      platform: process.platform + ' ' + process.arch,
      pageErrors: allErrors
    },
    contexts,
    bytes
  };
}

module.exports = { capture, median, BYTE_TARGETS, ROOT, CONTEXTS, PRIMARY_CONTEXT };

if (require.main === module) {
  (async () => {
    const [cmd, a, b] = process.argv.slice(2);
    try {
      if (cmd === 'capture') {
        if (!a || !b) { console.error('用法：node tools/perf-probe.js capture <html> <out.json>'); process.exit(2); }
        const out = await capture(a);
        fs.writeFileSync(b, JSON.stringify(out, null, 2), 'utf8');
        console.log('[perf-probe] 已采集 → ' + b);
        for (const c of CONTEXTS) console.log('[perf-probe] ' + c + '：' + JSON.stringify(out.contexts[c].metrics));
      } else if (cmd === 'refresh') {
        if (!a || !b) { console.error('用法：node tools/perf-probe.js refresh <html> <baseline.json>'); process.exit(2); }
        const out = await capture(a);
        // ⚠️ refresh 只更新**实测水位**（contexts / bytes / meta），
        //   **保留人工维护的 thresholds**（门槛与容差）⇒ 刷新基线不会悄悄放宽判据。
        let base = { thresholds: {}, notes: '' };
        if (fs.existsSync(b)) {
          try { base = JSON.parse(fs.readFileSync(b, 'utf8')); } catch (e) { base = { thresholds: {}, notes: '' }; }
        }
        // ⚠️ **显式构造**（不是 Object.assign 旧文件）⇒ 刷新后不残留旧结构键
        //   （v1 的顶层 metrics/samples 会被清掉，否则基线里躺着两套结构 ⇒ 判据读错字段）。
        const merged = {
          thresholds: base.thresholds || {},
          notes: base.notes || '',
          meta: out.meta,
          contexts: out.contexts,
          bytes: out.bytes
        };
        fs.writeFileSync(b, JSON.stringify(merged, null, 2), 'utf8');
        console.log('[perf-probe] 已刷新基线实测水位 → ' + b);
        for (const c of CONTEXTS) console.log('[perf-probe] ' + c + '：' + JSON.stringify(out.contexts[c].metrics));
      } else if (cmd === 'compare') {
        if (!a || !b) { console.error('用法：node tools/perf-probe.js compare <baseline.json> <current.json>'); process.exit(2); }
        const A = JSON.parse(fs.readFileSync(a, 'utf8'));
        const B = JSON.parse(fs.readFileSync(b, 'utf8'));
        const lines = [];
        for (const c of CONTEXTS) {
          const am = (A.contexts && A.contexts[c] && A.contexts[c].metrics) || {};
          const bm = (B.contexts && B.contexts[c] && B.contexts[c].metrics) || {};
          for (const k of Object.keys(am)) {
            if (typeof am[k] === 'number' && typeof bm[k] === 'number' && am[k] !== bm[k]) {
              lines.push(c + '.' + k + ': ' + am[k] + ' → ' + bm[k]);
            }
          }
        }
        if (lines.length) console.log('[perf-probe] 指标差异：\n  ' + lines.join('\n  '));
        else console.log('[perf-probe] 指标逐项一致');
      } else {
        console.error('用法：node tools/perf-probe.js capture|refresh|compare ...');
        process.exit(2);
      }
    } catch (e) {
      console.error('[perf-probe] 失败：' + ((e && e.stack) || e));
      process.exit(2);
    }
  })();
}
