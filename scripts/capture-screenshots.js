#!/usr/bin/env node
/**
 * scripts/capture-screenshots.js —— 用 sample/ 构建的公开快照生成 README 截图（维护者工具）
 *
 * 用法：
 *   node scripts/capture-screenshots.js --base <公开快照目录> [--out assets/screenshots]
 *
 * 说明：
 *   · --base 指向用 `scripts/export-public.js` 导出并由 sample/ 构建好的目录
 *     （含 index.html 与 shixi-mobile.html）；不要指向私有仓根目录（私有产物含真实题库，截图会泄露内容）。
 *   · 依赖 devDependencies 里的 playwright（npm install + npx playwright install chromium）。
 *   · 输出 4 张 PNG：home-desktop.png / quiz-feedback.png / mobile-home.png / mobile-quiz.png。
 */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const argVal = (name, def) => {
  const i = args.indexOf(name);
  return (i >= 0 && args[i + 1] && !args[i + 1].startsWith('--')) ? args[i + 1] : def;
};
const baseArg = argVal('--base', null);
if (!baseArg) {
  console.error('用法: node scripts/capture-screenshots.js --base <公开快照目录> [--out assets/screenshots]');
  process.exit(2);
}
const base = path.resolve(baseArg);
const outDir = path.resolve(argVal('--out', path.join(__dirname, '..', 'assets', 'screenshots')));
const indexHtml = path.join(base, 'index.html');
const mobileHtml = path.join(base, 'shixi-mobile.html');
if (!fs.existsSync(indexHtml) || !fs.existsSync(mobileHtml)) {
  console.error('✗ 找不到 index.html / shixi-mobile.html：' + base + '（先用 export-public.js 导出并构建公开快照）');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  const browser = await chromium.launch();

  // ---- 桌面：首页 + 答题反馈 ----
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  await desktop.goto(pathToFileURL(indexHtml).href);
  await desktop.waitForTimeout(1200);
  await desktop.screenshot({ path: path.join(outDir, 'home-desktop.png') });

  await desktop.locator('.tree-node.unlocked').first().click();
  await desktop.waitForTimeout(800);
  // 从应用状态读取当前题正确答案（题目与选项顺序随机 ⇒ 不能写死选项）
  const ansLetter = await desktop.evaluate(() => {
    const qz = (window.App && window.App.currentQuiz) || null;
    const q = qz && Array.isArray(qz.questions) ? qz.questions[qz.index || 0] : null;
    const raw = q ? (q.ans != null ? q.ans : q.answer) : '';
    return String(Array.isArray(raw) ? raw[0] : (raw || '')).trim().toUpperCase();
  });
  const optIdx = /^[A-H]$/.test(ansLetter) ? ansLetter.charCodeAt(0) - 65 : -1;
  if (optIdx >= 0 && optIdx < await desktop.locator('.quiz-option').count()) {
    await desktop.locator('.quiz-option').nth(optIdx).click();
  } else {
    await desktop.locator('.quiz-option').nth(1).click();
  }
  await desktop.locator('#quiz-submit').click();
  await desktop.waitForTimeout(700);
  await desktop.screenshot({ path: path.join(outDir, 'quiz-feedback.png') });
  await desktop.close();

  // ---- 手机：首页 + 答题页 ----
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mobile.goto(pathToFileURL(mobileHtml).href);
  await mobile.waitForTimeout(1500);
  await mobile.screenshot({ path: path.join(outDir, 'mobile-home.png') });
  await mobile.locator('.tree-node.unlocked').first().click();
  await mobile.waitForTimeout(800);
  await mobile.screenshot({ path: path.join(outDir, 'mobile-quiz.png') });
  await mobile.close();

  await browser.close();
  console.log('✓ 截图已保存到 ' + outDir);
  for (const f of ['home-desktop.png', 'quiz-feedback.png', 'mobile-home.png', 'mobile-quiz.png']) {
    const p = path.join(outDir, f);
    console.log('  ' + f + '  ' + fs.statSync(p).size + ' B');
  }
})().catch(e => { console.error('✗ 截图失败: ' + e.message); process.exit(1); });
