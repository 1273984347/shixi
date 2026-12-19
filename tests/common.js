/**
 * tests/common.js —— 四套测试共用的启动样板。
 *
 * 各套差异只有三个参数，全部显式传入（默认值取最保守：不自动接受弹窗、
 * pageerror 不带堆栈——与 smoke/flow 的历史行为一致）：
 *   settleMs      打开页面后的等待毫秒数
 *   autoDialog    是否自动接受 confirm/alert（冲刺交卷、退出守卫等路径需要）
 *   stackInError  pageerror 是否附带堆栈前 3 帧（对抗套排障用）
 *
 * 用法：const { launchApp } = require('./common');
 *       const { browser, page, errors } = await launchApp({ settleMs: 800, autoDialog: true });
 * 注意：套内另开的独立 newPage（真实交互断言用）不走本函数，保持各自完整上下文。
 */
const path = require('path');
const { chromium } = require('playwright');

const APP_URL = 'file:///' + path.join(__dirname, '..', 'index.html').replace(/\\/g, '/');

// 统一错误采集口径（R7 v3.60.0）：launchApp 与 tools/_probe.openPage 共用一份——
// 此前两份实现并存且默认值不同（autoDialog false vs true），TD-06 消灭样板的结果造了第二份。
// label 作前缀（多页/多探针合并排障时区分来源），stackInError 给 pageerror 附堆栈前 3 帧。
function wireErrors(page, errors, { stackInError = false, label = '' } = {}) {
  const tag = label ? label + ' ' : '';
  page.on('pageerror', e => errors.push(tag + 'pageerror: ' + e.message
    + (stackInError ? '\n' + String(e.stack || '').split('\n').slice(1, 4).join('\n') : '')));
  page.on('console', m => { if (m.type() === 'error') errors.push(tag + 'console: ' + m.text()); });
}

async function launchApp(opts = {}) {
  const { settleMs = 800, autoDialog = false, stackInError = false } = opts;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  wireErrors(page, errors, { stackInError });
  if (autoDialog) page.on('dialog', d => d.accept());
  await page.goto(APP_URL);
  await page.waitForTimeout(settleMs);
  return { browser, page, errors };
}

// E3（v3.60.0）：套内独立 newPage 统一入口——对抗套 8 个域文件此前复制约 40 份
// 「newPage + pageerror/console/dialog 三 on + goto + settle」样板，前缀/视口/settle 各写各的。
//   viewport   传给 newPage 的视口（缺省不传参，与原 `browser.newPage()` 等价）
//   errs       错误收集数组（传套件共享的 errors 或本块自有数组；不收集传 []）
//   tag        错误前缀（保持原 'pX pageerror: ' 形态，失败输出可读性不变）
//   dialog     自定义弹窗策略（记录文案/dismiss 等；缺省按 autoDialog 全接受）
//   settleMs   goto 后等待（缺省 600 = 旧样板主流值；原样板没等就传 0）
async function openProbe(browser, { viewport, settleMs = 600, autoDialog = true, dialog, errs, tag = '', stackInError = false } = {}) {
  const page = await browser.newPage(viewport ? { viewport } : undefined);
  wireErrors(page, errs || [], { stackInError, label: tag });
  if (dialog) page.on('dialog', dialog);
  else if (autoDialog) page.on('dialog', d => d.accept());
  await page.goto(APP_URL);
  await page.waitForTimeout(settleMs);
  return page;
}

module.exports = { launchApp, openProbe, wireErrors, APP_URL };
