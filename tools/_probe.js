/**
 * tools/_probe.js —— 诊断探针共用启动样板（TD-06）
 *
 * 动机：13 个探针脚本此前各抄一份「require playwright / launch / newPage / 错误采集 /
 * dialog / goto / waitForTimeout」样板（跨文件逐字重复的样板行约 41 行）⇒
 *   ① 改应用入口路径要同步改 13 处；
 *   ② **错误采集口径各写各的**——某个探针漏采 console error 时，
 *      「跑完没报错」是**假象**（探针的结论不可信）；
 *   ③ 各探针的视口/settle 时长/自动接受弹窗策略漂移，同类问题在不同探针下结论可能不一致。
 *
 * 本模块把这三件事收敛到一处，**只做启动与错误采集**，不干预探针自身的业务逻辑。
 *
 * 用法：
 *   const { openProbe, APP_URL } = require('./_probe');
 *   const { browser, page, errors } = await openProbe({ viewport: { width: 420, height: 860 } });
 *   ...
 *   await browser.close();
 *
 * 参数：
 *   pageOpts    传给 browser.newPage() 的选项（**原样透传**，故各探针原有的
 *               { viewport: { width, height } } 与 { width, height } 两种写法都保持原样）
 *   settleMs    打开页面后的等待毫秒（默认 600）
 *   autoDialog  是否自动接受 confirm/alert（默认 true——探针不该被弹窗卡住）
 *   url         目标页面（默认应用主文件 index.html；架构图脚本可传别的）
 *   label       错误数组的来源标签（前缀，便于多探针合并排障）
 */
const path = require('path');
const { chromium } = require('playwright');
// R7（v3.60.0）：APP_URL 与错误采集并入 tests/common.js 单点——本文件保留工具侧分层 API
// （openBrowser/openPage/openProbe），口径经 common.wireErrors 同源。
const { APP_URL, wireErrors } = require('../tests/common');

/**
 * 两层 API（分开是必须的）：
 *   openBrowser()            —— 只开 browser（**多页探针**用：一个 browser 多个 page）
 *   openPage(browser, opts)  —— 在给定 browser 上开 page + 统一错误采集 + goto + 等待
 *   openProbe(opts)          —— 两者合一步（**单页探针**用）
 *
 * ⚠️ 为什么要分层：若把「一个 browser 多个 page」的探针也改成每次 openProbe，
 *   就会在循环里新建 browser、而循环外的 browser.close() 关的是另一个对象
 *   ⇒ 浏览器泄漏 + 作用域错误。⇒ 多页探针必须用 openBrowser + openPage，
 *   保持原有的 browser 生命周期。
 */
async function openBrowser() {
  return chromium.launch();
}

async function openPage(browser, opts = {}) {
  const {
    pageOpts = { viewport: { width: 420, height: 860 } },
    settleMs = 600,
    autoDialog = true,
    url = APP_URL,
    label = 'probe'
  } = opts;

  const page = await browser.newPage(pageOpts);
  const errors = [];
  // 统一错误采集口径：pageerror + console.error 都收（R7 起与 tests/common 同源实现）
  wireErrors(page, errors, { label });
  if (autoDialog) page.on('dialog', d => d.accept());

  await page.goto(url);
  await page.waitForTimeout(settleMs);
  // 同时给出 errors / errs 两个别名——历史探针里两种变量名都出现过，迁移不该强迫改名
  return { page, errors, errs: errors };
}

async function openProbe(opts = {}) {
  const browser = await openBrowser();
  const { page, errors } = await openPage(browser, opts);
  return { browser, page, errors, errs: errors, APP_URL };
}

module.exports = { openProbe, openPage, openBrowser, APP_URL };
