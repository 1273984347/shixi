/**
 * tools/gsap-motion-check.js —— 答题反馈动效的 reduced-motion 降级 A/B 对照验证
 *
 * 用法：node tools/gsap-motion-check.js
 *   （需要先 npm run build；Playwright 的 chromium 已安装）
 *
 * 为什么单独一个工具而不是塞进 tests/：
 *   它验的是降级等价性（两个渲染上下文互为对照），不是单条功能断言 => 天然是工具而非套件。
 *   判据与实现分离：这里只读公开探针 window.__motion 与 DOM 实测值，不复刻任何实现逻辑。
 *
 * 核心判据（三条，缺一即 FAIL）：
 *   1) 降级上下文（prefers-reduced-motion: reduce）
 *      => Motion.last.mode === 'reduced'
 *      => 反馈条元素零 inline 残留（style 属性里没有 transform/opacity）
 *      => .fb-title 的 computed opacity 立即为 1（反馈立刻可读，不等动画）
 *   2) 动画上下文（no-preference）
 *      => Motion.last.mode === 'animated'
 *      => 判分瞬间选项上有 transform 起始态（证明时间轴真的启动了，不是什么都没发生）
 *      => 动画结束后选项的 computed animation-name 为 none（CSS 的 bounce/shake 已交由 GSAP 接管）
 *   3) 终态同构：两个上下文在动画结束后的几何（rect 宽高）+ opacity + color 必须一致
 *      注意：判据用几何/opacity/color，不用 transform 字符串——
 *         降级态是 none，动画跑完是 matrix(1,0,0,1,0,0)，字符串必然不同但视觉等价。
 *
 * 附带的降级兜底断言：CSSOM 里必须存在 .no-gsap .quiz-option.correct 规则
 *   （GSAP 缺席时的 CSS 兜底；见 src/styles/03-views-quiz.css）。
 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const APP_URL = 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/');
const SHOT_DIR = path.join(ROOT, 'tmpe', 'gsap-motion');

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? '' : String(detail) });
  console.log((ok ? '  OK ' : '  FAIL ') + name + (detail !== undefined ? '  -> ' + detail : ''));
}

// ---- 造一个确定性的答题态：2 道题（index 0 => 非末题 => 不会触发 350ms 结算弹层）----
const SETUP = () => {
  const q = {
    questions: [
      { stem: '动效验证题：下列哪项正确？', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'B', hint: '解析：本题考查反馈动效与降级通道。' },
      { stem: '占位题（避免末题触发结算）', opts: ['A. 甲', 'B. 乙'], ans: 'A', hint: '' }
    ],
    index: 0, mode: 'normal', selected: 'B', answered: false,
    answers: [], combo: 2, correct: 0, unscored: 0, _timedIdx: -1
  };
  App.currentQuiz = q;
  renderQuiz();
  submitAnswer();
};

// 判分那一刻的同步快照（GSAP 的 fromTo 默认 immediateRender => 起始态已写入 inline style）
const SNAP_ONSET = () => {
  const get = sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      inline: el.getAttribute('style'),
      opacity: cs.opacity,
      animationName: cs.animationName,
      transform: cs.transform,
      rect: el.getBoundingClientRect().toJSON()
    };
  };
  return {
    motion: window.__motion ? {
      mode: window.__motion.last && window.__motion.last.mode,
      state: window.__motion.last && window.__motion.last.state,
      reduced: window.__motion.reduced,
      plays: window.__motion.plays
    } : null,
    option: get('.quiz-option.correct'),
    title: get('.fb-title'),
    icon: get('.fb-icon'),
    hint: get('.fb-hint'),
    combo: get('.quiz-combo')
  };
};

// 动画结束后的终态快照
const SNAP_FINAL = () => {
  const get = sel => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    return {
      inline: el.getAttribute('style'),
      opacity: cs.opacity,
      color: cs.color,
      animationName: cs.animationName,
      rect: el.getBoundingClientRect().toJSON()
    };
  };
  return {
    option: get('.quiz-option.correct'),
    title: get('.fb-title'),
    icon: get('.fb-icon'),
    hint: get('.fb-hint'),
    combo: get('.quiz-combo')
  };
};

function sameGeometry(a, b) {
  if (!a || !b) return false;
  return Math.abs(a.rect.width - b.rect.width) < 0.6
    && Math.abs(a.rect.height - b.rect.height) < 0.6
    && a.opacity === b.opacity
    && a.color === b.color;
}

(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const browser = await chromium.launch();
  const cases = {};

  for (const reduced of ['reduce', 'no-preference']) {
    const tag = reduced === 'reduce' ? 'reduced' : 'animated';
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    // emulateMedia 必须在 goto 之前 => 页面加载时 matchMedia 就已是目标值
    await page.emulateMedia({ reducedMotion: reduced });
    await page.goto(APP_URL);
    await page.waitForTimeout(1000);

    await page.evaluate(SETUP);
    const onset = await page.evaluate(SNAP_ONSET);
    // 等时间轴跑完（最长 0.30s）+ 余量
    await page.waitForTimeout(700);
    const final = await page.evaluate(SNAP_FINAL);

    // 关掉可能弹出的成就层（首答会触发 first-win），避免遮住反馈条影响截图
    await page.evaluate(() => {
      document.querySelectorAll('.modal-overlay').forEach(el => el.remove());
    });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SHOT_DIR, tag + '-feedback.png'), fullPage: false });

    cases[tag] = { onset, final, errors, page };
  }

  const R = cases.reduced, A = cases.animated;

  console.log('\n[1] 降级上下文：prefers-reduced-motion: reduce');
  check('降级上下文识别到 reduced', R.onset.motion && R.onset.motion.reduced === true,
    'window.__motion.reduced=' + (R.onset.motion && R.onset.motion.reduced));
  check('走的是降级分支（mode=reduced）', R.onset.motion && R.onset.motion.mode === 'reduced',
    'mode=' + (R.onset.motion && R.onset.motion.mode));
  check('判分被记录为 correct', R.onset.motion && R.onset.motion.state === 'correct',
    'state=' + (R.onset.motion && R.onset.motion.state));
  check('反馈条零 inline 残留（无 transform/opacity）',
    R.onset.title && !/transform|opacity/i.test(R.onset.title.inline || ''),
    'fb-title style=' + JSON.stringify(R.onset.title && R.onset.title.inline));
  check('选项零 inline 残留（GSAP 未碰过元素）',
    R.onset.option && !/transform|opacity/i.test(R.onset.option.inline || ''),
    'option style=' + JSON.stringify(R.onset.option && R.onset.option.inline));
  check('解析文字立即可读（computed opacity=1，不等动画）',
    R.onset.hint && R.onset.hint.opacity === '1',
    'fb-hint opacity=' + (R.onset.hint && R.onset.hint.opacity));
  check('标题立即可读（computed opacity=1）',
    R.onset.title && R.onset.title.opacity === '1',
    'fb-title opacity=' + (R.onset.title && R.onset.title.opacity));

  console.log('\n[2] 动画上下文：no-preference');
  check('走的是动画分支（mode=animated）', A.onset.motion && A.onset.motion.mode === 'animated',
    'mode=' + (A.onset.motion && A.onset.motion.mode));
  check('时间轴真的启动（选项拿到 transform 起始态）',
    A.onset.option && /transform/i.test(A.onset.option.inline || ''),
    'option style=' + JSON.stringify(A.onset.option && A.onset.option.inline));
  check('反馈条也编排了入场（fb-icon 拿到 opacity 起始态）',
    A.onset.icon && /opacity/i.test(A.onset.icon.inline || ''),
    'fb-icon style=' + JSON.stringify(A.onset.icon && A.onset.icon.inline));
  check('CSS 的 bounce/shake 已交由 GSAP 接管（computed animation-name=none）',
    A.final.option && A.final.option.animationName === 'none',
    'animation-name=' + (A.final.option && A.final.option.animationName));
  check('连击徽标也进了时间轴（combo>=3 渲染 + 拿到起始态）',
    A.onset.combo !== null && /transform/i.test((A.onset.combo && A.onset.combo.inline) || ''),
    'combo style=' + JSON.stringify(A.onset.combo && A.onset.combo.inline));

  console.log('\n[3] 终态同构：降级态 == 动画跑完态');
  for (const sel of ['option', 'title', 'icon', 'hint', 'combo']) {
    check(sel + ' 终态同构（几何 + opacity + color 一致）',
      sameGeometry(R.final[sel], A.final[sel]),
      'reduce=' + JSON.stringify(R.final[sel] && { o: R.final[sel].opacity, c: R.final[sel].color, w: Math.round(R.final[sel].rect.width), h: Math.round(R.final[sel].rect.height) })
      + ' vs animated=' + JSON.stringify(A.final[sel] && { o: A.final[sel].opacity, c: A.final[sel].color, w: Math.round(A.final[sel].rect.width), h: Math.round(A.final[sel].rect.height) }));
  }

  console.log('\n[4] CSS 兜底：GSAP 缺席时仍有动效');
  const fallback = await A.page.evaluate(() => {
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch (e) { continue; }
      for (const rule of rules) {
        if (rule.selectorText && rule.selectorText.indexOf('.no-gsap .quiz-option.correct') >= 0) {
          return rule.style.animation || '';
        }
      }
    }
    return '';
  });
  check('CSSOM 存在 .no-gsap 兜底规则', !!fallback, 'animation=' + fallback);

  console.log('\n[5] 运行时错误');
  const allErrors = R.errors.concat(A.errors);
  check('两个上下文均无 pageerror / console.error', allErrors.length === 0,
    allErrors.length ? allErrors.join(' | ') : '无');

  await browser.close();

  const failed = results.filter(x => !x.ok);
  console.log('\n截图产物: ' + path.relative(ROOT, SHOT_DIR) + '/{reduced,animated}-feedback.png');
  console.log('GSAP 降级验证结果: ' + (failed.length ? 'FAIL（' + failed.length + ' 项）' : 'PASS（' + results.length + '/' + results.length + ' 项）'));
  process.exit(failed.length ? 1 : 0);
})();
