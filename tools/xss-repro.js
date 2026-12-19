/**
 * 时习 · 备份导入 XSS 复现/回归检查（诊断工具，非测试套件）
 *
 * 背景（2026-10-25 技术债盘点 TD-03）：
 *   用户导入的进度备份 JSON → Store.data 整档替换 → _sanitizeImported() 未净化 importBank
 *   → getNodeQuestions("__import__") 原样吐出 → index.html:5591 的 ${question.ans} 未转义
 *   → 事件处理器执行（任意 JS）。
 *   本仓实测复现：window.__XSS_ANS__ === 1。
 *
 * 用法：
 *   node tools/xss-repro.js                  对当前仓库 index.html 跑一遍，报告「是否仍可利用」
 *   node tools/xss-repro.js --expect-blocked  断言「必须已被堵住」，退出码 0=已堵 / 1=仍可利用
 *                                            （修完 TD-03 后用这个口径验收）
 *
 * 只读：不修改仓库任何文件；恶意备份以内存 buffer 喂给 file input，不落盘。
 * 依赖：playwright（仓库 devDependency）
 */
const { openProbe } = require('./_probe');
const path = require('path');

const APP_URL = 'file:///' + path.join(__dirname, '..', 'index.html').split(path.sep).join('/');
const EXPECT_BLOCKED = process.argv.includes('--expect-blocked');

// 恶意备份：importBank 的 ans 字段带 onerror 事件处理器
const PAYLOAD = {
  _meta: { v: 'probe', at: 0, counts: {} },
  data: {
    user: { xp: 1, level: 1, streak: 0 },
    progress: {},
    importBank: {
      'f:xss-probe.md': [{
        stem: '探测题干',
        opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'],
        ans: '<img src=x onerror="window.__XSS_ANS__=1">',
        hint: '探测解析'
      }]
    }
  }
};

(async () => {

  try {
  const { browser, page, errors } = await openProbe({ pageOpts: { viewport: { width: 420, height: 860 } }, settleMs: 800, url: APP_URL, label: "xss-repro" });

    // 走真实 UI：个人页 → 导入进度备份
    await page.click('.tab-item[data-view="profile"]');
    await page.waitForTimeout(300);
    await page.setInputFiles('#progress-file', {
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(PAYLOAD), 'utf8')
    });
    await page.waitForTimeout(1200);

    // 个人页 → 「去练已导入的真题」直达入口（年份树）
    const go = await page.$('#go-imported');
    if (go) {
      await go.click();
    } else {
      await page.evaluate(() => {
        App.currentView = 'map'; App.currentTree = 'year';
        renderHeader(); renderTabbar(); renderMain();
      });
    }
    await page.waitForTimeout(600);

    // 点「已导入真题」节点 → 开始练习
    const node = await page.$('[data-node="__import__"]');
    if (!node) {
      console.log('❌ 未找到「已导入真题」节点，无法完成探测链');
      process.exit(2);
    }
    await node.click();
    await page.waitForTimeout(800);

    // 选 A（与 ans 不同 ⇒ 走「答错了」分支，该分支渲染 question.ans）
    const opt = await page.$('.quiz-option');
    if (opt) { await opt.click(); await page.waitForTimeout(200); }
    const submit = await page.$('#quiz-submit');
    if (submit) { await submit.click(); await page.waitForTimeout(600); }

    const outcome = await page.evaluate(() => ({
      xssAns: window.__XSS_ANS__ === undefined ? 0 : window.__XSS_ANS__,
      imgsInDom: document.querySelectorAll('img').length,
      fbSubHtml: (document.querySelector('.fb-sub') || {}).innerHTML || ''
    }));

    const exploitable = outcome.xssAns === 1 || outcome.imgsInDom > 0;
    console.log('── 备份导入 XSS 探测 ──');
    console.log('  事件处理器执行 :', outcome.xssAns);
    console.log('  DOM 中注入元素 :', outcome.imgsInDom);
    console.log('  反馈区 HTML    :', outcome.fbSubHtml);
    console.log('  页面运行时错误 :', errors.length ? errors.join(' | ') : '无');
    console.log('  判定           :', exploitable ? '❌ 仍可利用（注入已执行）' : '✅ 已被堵住（注入未执行）');

    if (EXPECT_BLOCKED) {
      if (exploitable) { console.log('  期望：已堵住 —— 未通过'); process.exit(1); }
      console.log('  期望：已堵住 —— 通过');
      process.exit(0);
    }
    process.exit(0);
  } catch (e) {
    console.error('探测失败：', e && e.message);
    process.exit(2);
  } finally {
    await browser.close();
  }
})();
