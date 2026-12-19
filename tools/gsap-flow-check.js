/**
 * tools/gsap-flow-check.js —— 答题反馈动效的 **真实点击路径** 端到端验收
 *
 * 用法：node tools/gsap-flow-check.js
 *
 * 为什么要有第二个工具（与 tools/gsap-motion-check.js 互补，不重叠）：
 *   · gsap-motion-check.js：直接调内部函数（submitAnswer）验**降级等价性** —— 判据是状态与几何；
 *   · 本工具：走**真实 UI 点击**（点节点 → 点选项 → 点提交 → 点下一题）验**真实交互链路**；
 *     内部调用路径**绕过了**护盾/重渲染/事件挂载等只在真实点击下才成立的逻辑。
 *
 * 本工具钉住的三个真实风险点：
 *   ① 动效接入点是否真的在真实点击链路里被触发（mode / plays 是否变化）；
 *   ② **提交护盾（300ms，v3.42.0）与动效是否打架**：「提交答案」与答后出现的「下一题」
 *      占同一矩形 ⇒ 双击第二下会误点「下一题」；护盾用 pointer-events:none 挡 ⇒
 *      提交后该按钮必须立即处于 pointer-events:none（确定性 DOM 事实，不靠时序赌）；
 *   ③ 换题后动效状态是否干净重置（旧 tween 不得跨题残留）。
 *
 * 另：reduce / no-preference 双上下文各跑一遍 ⇒ 降级在**真实点击路径**下同样成立。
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

async function runCase(browser, reducedMotion, tag) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.emulateMedia({ reducedMotion: reducedMotion });
  await page.goto(APP_URL);
  await page.waitForTimeout(1300);

  // ① 进第一个可进入节点（真实点击地图上的知识树节点）
  const node = await page.$('.tree-node.unlocked');
  if (!node) { check('[' + tag + '] 地图上存在可进入节点', false, '未找到 .tree-node.unlocked'); return { tag, errors }; }
  await node.click();
  await page.waitForTimeout(900);
  const onQuiz = await page.evaluate(() => !!document.querySelector('.quiz-options'));
  check('[' + tag + '] 点击节点后进入答题页', onQuiz, 'quiz-options=' + onQuiz);
  if (!onQuiz) return { tag, errors };

  // ② 真实点击一个选项
  const optCount = await page.evaluate(() => document.querySelectorAll('.quiz-option').length);
  await page.click('.quiz-option');
  await page.waitForTimeout(150);
  const sel = await page.evaluate(() => { const s = document.querySelector('.quiz-option.selected'); return s ? s.getAttribute('data-ans') : null; });
  check('[' + tag + '] 点选项后进入选中态', !!sel, 'selected=' + sel + ' options=' + optCount);
  const subEnabled = await page.evaluate(() => { const s = document.querySelector('#quiz-submit'); return s ? !s.disabled : null; });
  check('[' + tag + '] 「提交答案」按钮随之解禁', subEnabled === true, 'enabled=' + subEnabled);

  // ③ 真实点击「提交答案」—— 提交后立刻读护盾状态（确定性，不靠 sleep 赌时序）
  await page.click('#quiz-submit');
  const shield = await page.evaluate(() => {
    const n = document.querySelector('#quiz-next');
    return { hasNext: !!n, pe: n ? n.style.pointerEvents : null, lockLeft: App.currentQuiz && App.currentQuiz.lockUntil ? Math.max(0, App.currentQuiz.lockUntil - Clock.now()) : null };
  });
  check('[' + tag + '] 提交后「下一题」处于护盾态（pointer-events:none，防双击误跳题）',
    shield.hasNext && shield.pe === 'none', 'pointerEvents=' + JSON.stringify(shield.pe) + ' lockLeft=' + shield.lockLeft + 'ms');

  await page.waitForTimeout(900);
  const afterSubmit = await page.evaluate(() => {
    const t = document.querySelector('.fb-title');
    const i = document.querySelector('.fb-icon');
    return {
      fb: !!document.querySelector('.quiz-footer.answered'),
      mode: window.__motion.last && window.__motion.last.mode,
      state: window.__motion.last && window.__motion.last.state,
      plays: window.__motion.plays,
      titleInline: t ? t.getAttribute('style') : null,
      iconInline: i ? i.getAttribute('style') : null
    };
  });
  check('[' + tag + '] 答后反馈条出现', afterSubmit.fb, 'footer=' + afterSubmit.fb);
  check('[' + tag + '] 真实点击链路里动效确实被触发（plays 增加）', afterSubmit.plays >= 1, 'plays=' + afterSubmit.plays + ' mode=' + afterSubmit.mode + ' state=' + afterSubmit.state);

  if (reducedMotion === 'reduce') {
    check('[' + tag + '] 降级：走 reduced 分支', afterSubmit.mode === 'reduced', 'mode=' + afterSubmit.mode);
    check('[' + tag + '] 降级：反馈文字零 inline 残留', !/transform|opacity/i.test(afterSubmit.titleInline || ''), 'fb-title style=' + JSON.stringify(afterSubmit.titleInline));
    check('[' + tag + '] 降级：图标零 inline 残留', !/transform|opacity/i.test(afterSubmit.iconInline || ''), 'fb-icon style=' + JSON.stringify(afterSubmit.iconInline));
  } else {
    check('[' + tag + '] 动画：走 animated 分支', afterSubmit.mode === 'animated', 'mode=' + afterSubmit.mode);
    check('[' + tag + '] 动画：反馈文字拿到 inline 起始态（时间轴真的跑了）', /opacity/i.test(afterSubmit.titleInline || ''), 'fb-title style=' + JSON.stringify(afterSubmit.titleInline));
  }

  // ④ 换题（等护盾过期）
  await page.waitForTimeout(450);
  const beforeIdx = await page.evaluate(() => App.currentQuiz ? App.currentQuiz.index : null);
  await page.click('#quiz-next');
  await page.waitForTimeout(700);
  const afterNext = await page.evaluate(() => ({
    idx: App.currentQuiz ? App.currentQuiz.index : null,
    answered: App.currentQuiz ? App.currentQuiz.answered : null,
    fb: !!document.querySelector('.quiz-footer.answered'),
    plays: window.__motion.plays
  }));
  check('[' + tag + '] 点「下一题」后换题成功', afterNext.idx === beforeIdx + 1, 'idx ' + beforeIdx + ' -> ' + afterNext.idx);
  check('[' + tag + '] 换题后反馈条收起（answered 复位）', afterNext.answered === false && afterNext.fb === false, 'answered=' + afterNext.answered + ' fb=' + afterNext.fb);

  await page.screenshot({ path: path.join(SHOT_DIR, 'flow-' + tag + '-after-next.png') });
  await page.close();
  return { tag, errors, mode: afterSubmit.mode };
}

(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const out = [];
  for (const [rm, tag] of [['no-preference', 'animated'], ['reduce', 'reduced']]) {
    out.push(await runCase(browser, rm, tag));
  }
  await browser.close();

  const allErrors = out.flatMap(o => o.errors || []);
  check('两个上下文均无 pageerror / console.error', allErrors.length === 0, allErrors.length ? allErrors.join(' | ') : '无');

  const failed = results.filter(x => !x.ok);
  console.log('\n截图产物: ' + path.relative(ROOT, SHOT_DIR) + '/flow-{animated,reduced}-after-next.png');
  console.log('真实点击路径验收: ' + (failed.length ? 'FAIL（' + failed.length + ' 项）' : 'PASS（' + results.length + '/' + results.length + ' 项）'));
  process.exit(failed.length ? 1 : 0);
})();
