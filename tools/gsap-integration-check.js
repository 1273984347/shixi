/**
 * tools/gsap-integration-check.js —— 三个动效层在**真实产物**（index.html）上的集成验收
 *
 * 与另两个工具的分工：
 *   · gsap-motion-check.js  —— 判分反馈层（内部调用路径）
 *   · gsap-flow-check.js    —— 判分反馈层（真实点击路径）
 *   · 本工具                —— 视图入场 / 结算反馈 / 背卡手势三层的**接线与降级**（真实产物）
 *
 * 覆盖：
 *   ① 三层在 index.html 里**确实就位**（window.MotionView / MotionSettle / MotionCard）；
 *   ② 视图切换真的触发入场（MotionView.plays 增加），reduce 下**零 inline 残留**；
 *   ③ 结算层真的触发反馈（MotionSettle.last.mode），reduce 下数字**直接是终值**；
 *   ④ 背卡手势可绑、可拖、方向语义正确（左=记得 / 右=忘了），reduce 下阈值判定仍生效；
 *   ⑤ 全程无 pageerror / console.error。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const APP_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const SHOT_DIR = path.join(ROOT, 'tmpe', 'gsap-motion');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok });
  console.log((ok ? '  OK ' : '  FAIL ') + name + (detail !== undefined ? '  -> ' + detail : ''));
}

async function openApp(browser, reducedMotion) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.emulateMedia({ reducedMotion: reducedMotion });
  await page.goto(APP_URL);
  await page.waitForTimeout(1200);
  return { page, errors };
}

// —— ① 三层就位 ——
async function checkLayers(page, tag) {
  const layers = await page.evaluate(() => ({
    view: typeof window.MotionView === 'object' && typeof window.MotionView.play === 'function',
    settle: typeof window.MotionSettle === 'object' && typeof window.MotionSettle.play === 'function',
    card: typeof window.MotionCard === 'object' && typeof window.MotionCard.bind === 'function',
    facade: typeof window.__motion === 'object' && typeof window.__motion.playViewTransition === 'function'
      && typeof window.__motion.playSettleFeedback === 'function'
      && typeof window.__motion.bindCardSwipe === 'function'
  }));
  check('[' + tag + '] MotionView / MotionSettle / MotionCard 三层就位',
    layers.view && layers.settle && layers.card, JSON.stringify(layers));
  check('[' + tag + '] Motion 门面三个方法齐备', layers.facade, 'facade=' + layers.facade);
}

// —— ② 视图切换入场 ——
async function checkViewTransition(page, tag, reduced) {
  const before = await page.evaluate(() => (window.MotionView ? window.MotionView.plays : -1));
  await page.evaluate(() => { if (typeof goProfile === 'function') goProfile(); else renderMain(); });
  await page.waitForTimeout(60);
  const mid = await page.evaluate(() => {
    const main = document.getElementById('app-main');
    const kids = main ? [...main.children] : [];
    return {
      plays: window.MotionView ? window.MotionView.plays : -1,
      mode: window.MotionView && window.MotionView.last ? window.MotionView.last.mode : null,
      mainInline: main ? (main.getAttribute('style') || '') : null,
      kidInline: kids.map(k => k.getAttribute('style') || '')
    };
  });
  check('[' + tag + '] 视图切换触发入场（plays 增加）', mid.plays > before, 'plays ' + before + ' -> ' + mid.plays);
  check('[' + tag + '] **容器自身零 inline style**（容器带 transform 会打红 sticky 几何守卫 W91）',
    !mid.mainInline, 'main style=' + JSON.stringify(mid.mainInline));
  if (reduced) {
    check('[' + tag + '] 降级：视图根内容零 inline 残留', mid.kidInline.every(s => !/transform|opacity/i.test(s)),
      JSON.stringify(mid.kidInline));
    check('[' + tag + '] 降级：mode=reduced', mid.mode === 'reduced', 'mode=' + mid.mode);
  } else {
    check('[' + tag + '] 动画：视图根内容拿到 inline 起始态', mid.kidInline.some(s => /transform|opacity/i.test(s)),
      JSON.stringify(mid.kidInline).slice(0, 160));
  }
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => {
    const main = document.getElementById('app-main');
    const kids = main ? [...main.children] : [];
    return { mainInline: main ? (main.getAttribute('style') || '') : null, kidInline: kids.map(k => k.getAttribute('style') || '') };
  });
  check('[' + tag + '] 入场结束：零 inline 残留（容器与子元素）',
    !after.mainInline && after.kidInline.every(s => !/transform|opacity/i.test(s)),
    'main=' + JSON.stringify(after.mainInline) + ' kids=' + JSON.stringify(after.kidInline).slice(0, 120));
}

// —— ③ 结算反馈 ——
async function checkSettle(page, tag, reduced) {
  const res = await page.evaluate(() => {
    const qs = [
      { stem: '探针题甲', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '探针解析' },
      { stem: '探针题乙', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '' }
    ];
    App.currentQuiz = { mode: 'normal', index: 1, questions: qs, correct: 1, unscored: 0, combo: 2, answered: true, selected: 'A' };
    App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
    App.currentCourse = '15043';
    showResult();
    const stars = [...document.querySelectorAll('.modal-stars .star')];
    const vals = [...document.querySelectorAll('.modal-stat-value')].map(e => e.textContent.trim());
    return {
      stars: stars.length,
      starInline: stars.map(s => s.getAttribute('style') || ''),
      vals: vals,
      mode: window.MotionSettle && window.MotionSettle.last ? window.MotionSettle.last.mode : null,
      reduced: window.MotionSettle ? window.MotionSettle.reduced : null
    };
  });
  check('[' + tag + '] 结算弹层渲染出星星', res.stars === 3, 'stars=' + res.stars);
  check('[' + tag + '] 结算反馈层被触发', res.mode !== null, 'mode=' + res.mode);
  if (reduced) {
    check('[' + tag + '] 降级：星星零 inline 残留', res.starInline.every(s => !/transform|opacity/i.test(s)), JSON.stringify(res.starInline));
    check('[' + tag + '] 降级：mode=reduced', res.mode === 'reduced', 'mode=' + res.mode);
    check('[' + tag + '] 降级：统计数字直接是终值（无 0 中间态）',
      res.vals.every(v => v !== '' && !/^0(\/|%)?$/.test(v)), JSON.stringify(res.vals));
  } else {
    check('[' + tag + '] 动画：mode=animated', res.mode === 'animated', 'mode=' + res.mode);
  }
  await page.waitForTimeout(900);
  const fin = await page.evaluate(() => {
    const stars = [...document.querySelectorAll('.modal-stars .star')];
    const vals = [...document.querySelectorAll('.modal-stat-value')].map(e => e.textContent.trim());
    return { starInline: stars.map(s => s.getAttribute('style') || ''), vals: vals };
  });
  check('[' + tag + '] 结算结束：星星零 inline 残留', fin.starInline.every(s => !/transform|opacity/i.test(s)), JSON.stringify(fin.starInline));
  check('[' + tag + '] 结算结束：数字仍是终值', fin.vals.length > 0 && fin.vals.every(v => v !== ''), JSON.stringify(fin.vals));
  await page.evaluate(() => { document.querySelectorAll('.modal-overlay').forEach(el => el.remove()); });
}

// —— ④ 背卡手势 ——
async function checkCardSwipe(page, tag, reduced) {
  const setup = await page.evaluate(() => {
    const el = document.createElement('div');
    el.id = 'card-box';
    // ⚠️ 必须浮在视口最上层：append 到 body 末尾会被 #app-main 的内容盖住 ⇒ 收不到指针事件
    el.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;width:320px;height:200px;background:#fff;';
    document.body.appendChild(el);
    window.__probe = { remember: 0, forget: 0 };
    const h = window.MotionCard.bind(el, {
      onRemember: function () { window.__probe.remember += 1; },
      onForget: function () { window.__probe.forget += 1; }
    });
    return { bound: !!h, threshold: h ? h.threshold : null, reduced: window.MotionCard.reduced };
  });
  check('[' + tag + '] 背卡手势可绑定', setup.bound, 'threshold=' + setup.threshold + ' reduced=' + setup.reduced);
  if (!setup.bound) return;
  const box = await page.$('#card-box');
  const bb = await box.boundingBox();
  const cy = bb.y + bb.height / 2;
  // 左滑（=记得）
  await page.mouse.move(bb.x + bb.width - 30, cy);
  await page.mouse.down();
  await page.mouse.move(bb.x + 20, cy, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const left = await page.evaluate(() => ({ r: window.__probe.remember, f: window.__probe.forget, inline: (document.getElementById('card-box') || {}).getAttribute ? document.getElementById('card-box').getAttribute('style') : null }));
  check('[' + tag + '] 左滑 ⇒ 触发「记得」且不误触「忘了」', left.r === 1 && left.f === 0, 'remember=' + left.r + ' forget=' + left.f);
  if (reduced) check('[' + tag + '] 降级：手势判定仍生效（不是禁用功能）', left.r === 1, 'remember=' + left.r);
  // 右滑（=忘了）—— ⚠️ 必须**重新建元素并重新绑**：一次手势结算后句柄的 settled=true 是
  //   一次性状态（防重复结算），复用同一个句柄 ⇒ 第二次手势被直接忽略（测试流程问题，非功能问题）。
  await page.evaluate(() => {
    window.__probe.remember = 0; window.__probe.forget = 0;
    const old = document.getElementById('card-box'); if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'card-box';
    el.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;width:320px;height:200px;background:#fff;';
    document.body.appendChild(el);
    window.MotionCard.bind(el, {
      onRemember: function () { window.__probe.remember += 1; },
      onForget: function () { window.__probe.forget += 1; }
    });
  });
  await page.mouse.move(bb.x + 30, cy);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width - 20, cy, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  const right = await page.evaluate(() => ({ r: window.__probe.remember, f: window.__probe.forget }));
  check('[' + tag + '] 右滑 ⇒ 触发「忘了」且不误触「记得」', right.f === 1 && right.r === 0, 'remember=' + right.r + ' forget=' + right.f);
  await page.evaluate(() => { const el = document.getElementById('card-box'); if (el) el.remove(); });
}

(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const allErrors = [];
  for (const [rm, tag] of [['no-preference', 'animated'], ['reduce', 'reduced']]) {
    const { page, errors } = await openApp(browser, rm);
    await checkLayers(page, tag);
    await checkViewTransition(page, tag, rm === 'reduce');
    await checkSettle(page, tag, rm === 'reduce');
    await checkCardSwipe(page, tag, rm === 'reduce');
    await page.screenshot({ path: path.join(SHOT_DIR, 'integration-' + tag + '.png') });
    allErrors.push(...errors.map(e => '[' + tag + '] ' + e));
    await page.close();
  }
  await browser.close();
  check('两个上下文均无 pageerror / console.error', allErrors.length === 0, allErrors.length ? allErrors.join(' | ') : '无');
  const failed = results.filter(x => !x.ok);
  console.log('\n截图产物: ' + path.relative(ROOT, SHOT_DIR) + '/integration-{animated,reduced}.png');
  console.log('集成验收: ' + (failed.length ? 'FAIL（' + failed.length + ' 项）' : 'PASS（' + results.length + '/' + results.length + ' 项）'));
  process.exit(failed.length ? 1 : 0);
})();
