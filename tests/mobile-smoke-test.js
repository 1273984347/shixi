/**
 * 手机单文件版冒烟（T-38 验收④ · 2026-12-04）：shixi-mobile.html 是**发给手机、浏览器打开即用**
 *   的独立产物（内联题库/字体/图片），此前所有 Playwright 套件只测桌面版 index.html ⇒
 *   产物层任何改造（如 T-38 P1 池化序列化）桌面全绿 ≠ 手机不破 ⇒ 必须有自己的探针。
 *
 * 三条冒烟路径（对应验收口径④）：
 *   ① 首屏渲染：#app-main 非空 + 池化解码器重建 window.BANK_EXT（课程码 ≥5）+ App/Store 就绪；
 *   ② 答题判分走通：进 15043 review 节点 → 选正确答案 → 提交 → 反馈条进驻槽位（answered）+「下一题」在位；
 *   ③ 切个人页走通：profile 视图渲染非空。
 * ⚠️ fail closed：pageerror / console.error 非空 ⇒ FAIL（与 smoke 同口径）。
 * 用法: node tests/mobile-smoke-test.js
 */
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TARGET = path.join(ROOT, 'shixi-mobile.html');

(async () => {
  if (!require('fs').existsSync(TARGET)) {
    console.error('✗ shixi-mobile.html 不存在 ⇒ 先 npm run build');
    process.exit(1);
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 860 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('file:///' + TARGET.split(path.sep).join('/'));
  await page.waitForTimeout(1000);

  let failed = 0;
  const check = (name, cond, detail) => {
    console.log((cond ? '  ✓ ' : '  ✗ ') + name + (cond ? '' : '  -> ' + detail));
    if (!cond) failed++;
  };

  // ① 首屏
  const boot = await page.evaluate(() => {
    const main = document.querySelector('#app-main');
    return {
      hasMain: !!main,
      mainChildren: main ? main.children.length : 0,
      bankCids: (typeof window.BANK_EXT === 'object' && window.BANK_EXT) ? Object.keys(window.BANK_EXT).length : 0,
      yearCids: (typeof window.YEAR_BANK_EXT === 'object' && window.YEAR_BANK_EXT) ? Object.keys(window.YEAR_BANK_EXT).length : 0,
      appOk: typeof window.App === 'object' && !!window.App,
      storeOk: typeof window.Store === 'object' && !!window.Store,
      version: (window.Store && Store.VERSION) || ''
    };
  });
  check('首屏：#app-main 渲染非空', boot.hasMain && boot.mainChildren > 0, JSON.stringify(boot));
  check('首屏：池化解码器重建 BANK_EXT（课程码 ≥5）', boot.bankCids >= 5, 'bankCids=' + boot.bankCids);
  check('首屏：年份卷池 YEAR_BANK_EXT 同步重建（课程码 ≥5）', boot.yearCids >= 5, 'yearCids=' + boot.yearCids);
  check('首屏：App/Store 就绪（零半残）', boot.appOk && boot.storeOk, JSON.stringify(boot));

  // ② 答题判分走通（真实 UI 点击路径：选项 click → #quiz-submit click）
  try {
    await page.evaluate(() => {
      App.currentCourse = '15043';
      App.currentView = 'map';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'review' };
      startQuiz();
    });
    await page.waitForTimeout(350);
    const q = await page.evaluate(() => {
      const quiz = App.currentQuiz;
      if (!quiz || !quiz.questions || !quiz.questions.length) return null;
      return { ans: quiz.questions[0].ans, hasSubmit: !!document.querySelector('#quiz-submit') };
    });
    check('答题：会话建立且提交按钮在位', !!q && q.hasSubmit, JSON.stringify(q));
    await page.evaluate(ans => {
      const quiz = App.currentQuiz;
      quiz.selected = ans;
      document.querySelector('.quiz-option[data-ans="' + ans + '"]').click();
      document.querySelector('#quiz-submit').click();
    }, q.ans);
    await page.waitForTimeout(350);
    const fb = await page.evaluate(() => {
      const foot = document.querySelector('.quiz-footer');
      return {
        answered: !!(foot && foot.classList.contains('answered')),
        btnNext: !!document.querySelector('#quiz-next')
      };
    });
    check('判分：反馈条进驻槽位（.quiz-footer.answered）且「下一题」在位', fb.answered && fb.btnNext, JSON.stringify(fb));
  } catch (e) {
    check('答题判分流程', false, String(e && e.message ? e.message : e).slice(0, 120));
  }

  // ③ 切个人页走通（先清会话，与 goHome 同口径的出口；再渲染 profile）
  await page.evaluate(() => {
    App.currentQuiz = null;
    App.currentView = 'profile';
    renderMain();
  });
  await page.waitForTimeout(350);
  const prof = await page.evaluate(() => {
    const main = document.querySelector('#app-main');
    return { children: main ? main.children.length : 0, hasNav: !!document.querySelector('.profile-nav, .profile-section') };
  });
  check('个人页：视图渲染非空', prof.children > 0 && prof.hasNav, JSON.stringify(prof));

  await browser.close();

  const allOk = failed === 0 && errors.length === 0;
  console.log('\n页面运行时错误: ' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
  console.log('手机版冒烟结果: ' + (allOk ? 'PASS' : 'FAIL') + '（版本 ' + boot.version + '）');
  process.exit(allOk ? 0 : 1);
})();
