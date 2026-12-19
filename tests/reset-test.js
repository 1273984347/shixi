/**
 * 时习 · 数据操作回归测试（TD-09 ②）
 *
 * 为什么需要它：「重置全部数据」此前**零覆盖**——它是用户考前资产的最大单点风险
 * （一次误点就抹掉全部 SRS 进度、错题本、续答存档；AGENTS.md 铁律 1 明言"违反 = 丢数据"）。
 * 讽刺的是同一「整档替换」家族的**导入**路径测得很细（W50/W51/W61/W64/W65），而**清空**这一端完全裸奔。
 *
 * 本文件覆盖两段（都是"数据操作"）：
 *   A. 重置全部数据：种入数据 → 点「重置全部数据」→ 断言数据回落、会话清空、视图复位、落盘键已清、
 *      且 reset 后仍能导出备份（反向断言）。
 *   B. 导入卷容量上限与清理（TD-12）：超过文件数/题数上限的导入被拦并提示；「清理导入卷」可清空。
 *
 * 用法：node tests/reset-test.js
 */
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ============ A. 重置全部数据 ============
  // 种子：错题本 / 复习排期 / 题统计 / xp / 导入卷 / 打卡日志 / 续答存档 / 成就
  const seeded = await page.evaluate(() => {
    Store.data.user.xp = 777;
    Store.data.wrongBook['15043'] = { '重置探针指纹': { stem: '重置探针题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '', wrongTimes: 2, box: 1, due: Date.now() + 86400000, createdAt: Date.now() } };
    Store.data.reviewSched['15043'] = { '重置探针指纹2': { stem: '重置探针题二', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'B', hint: '', wrongTimes: 0, box: 2, due: Date.now() + 86400000, createdAt: Date.now() } };
    Store.data.qStats['15043'] = { '重置探针指纹': { t: 3, c: 1, lastAt: Date.now() } };
    Store.data.dailyLog['2026-01-01'] = { n: 5, c: 3, w: 1 };
    Store.data.importBank['f:重置探针.md'] = [{ stem: '重置探针导入题', opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' }];
    Store.data.achievements = [{ id: 'reset-probe' }];
    Store.save(); Store.flush();
    return {
      xp: Store.data.user.xp,
      wrong: Object.keys(Store.data.wrongBook['15043'] || {}).length,
      review: Object.keys(Store.data.reviewSched['15043'] || {}).length,
      qstats: Object.keys(Store.data.qStats['15043'] || {}).length,
      daily: Object.keys(Store.data.dailyLog || {}).length,
      imp: Object.keys(Store.data.importBank || {}).length,
      ls: !!localStorage.getItem(Store.KEY)
    };
  });
  check('种子数据已种入（否则后续断言无意义）',
    seeded.xp === 777 && seeded.wrong === 1 && seeded.review === 1 && seeded.qstats === 1
    && seeded.daily === 1 && seeded.imp === 1 && seeded.ls === true,
    JSON.stringify(seeded));

  // A1 · UI 路径：切个人页 → 点「重置全部数据」→ 断言数据回落 + 落盘键已清 + 视图复位
  // （此时**没有进行中的会话**——个人页渲染需要无会话态，且避免造出结构非法的假会话）
  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(400);
  await page.click('#reset-btn');
  await page.waitForTimeout(600);

  const after = await page.evaluate(() => ({
    xp: Store.data.user.xp,
    wrong: Object.keys(Store.data.wrongBook['15043'] || {}).length,
    review: Object.keys(Store.data.reviewSched['15043'] || {}).length,
    qstats: Object.keys(Store.data.qStats['15043'] || {}).length,
    daily: Object.keys(Store.data.dailyLog || {}).length,
    imp: Object.keys(Store.data.importBank || {}).length,
    ach: (Store.data.achievements || []).length,
    ls: localStorage.getItem(Store.KEY),
    view: App.currentView,
    tabbarVisible: (() => { const b = document.getElementById('app-tabbar'); return b ? getComputedStyle(b).display !== 'none' : false; })(),
    mainHasContent: (document.getElementById('app-main') || {}).childElementCount > 0
  }));

  check('重置后错题本清空', after.wrong === 0, 'wrong=' + after.wrong);
  check('重置后复习排期清空', after.review === 0, 'review=' + after.review);
  check('重置后题统计清空', after.qstats === 0, 'qstats=' + after.qstats);
  check('重置后打卡日志清空', after.daily === 0, 'daily=' + after.daily);
  check('重置后导入卷清空', after.imp === 0, 'imp=' + after.imp);
  check('重置后成就清空', after.ach === 0, 'ach=' + after.ach);
  check('重置后 xp 回落默认值', after.xp !== 777, 'xp=' + after.xp);
  // 落盘主键：resetAll 走 removeItem + load()（load 回落默认档时不写盘），
  // 但 init() 里的 checkAchievements 可能再落一次 ⇒ 最终主键**存在且内容是默认档**。
  // 故断言口径是「旧数据不可恢复」而非「键为空」。
  let lsDefault = false;
  try {
    const parsed = after.ls ? JSON.parse(after.ls) : null;
    lsDefault = !!parsed && !!parsed.user && Object.keys(parsed.wrongBook['15043'] || {}).length === 0
      && parsed.user.xp === 0 && Object.keys(parsed.importBank || {}).length === 0;
  } catch (e) { lsDefault = false; }
  check('重置后落盘主键已回落默认档（旧数据不可恢复）', lsDefault === true, 'ls=' + String(after.ls).slice(0, 120));
  check('重置后视图回到地图', after.view === 'map', 'view=' + after.view);
  check('重置后底栏恢复可见（未卡在会话态）', after.tabbarVisible === true, 'tabbar=' + after.tabbarVisible);
  check('重置后主区域有内容（未卡在脏视图）', after.mainHasContent === true, 'main=' + after.mainHasContent);

  // 反向断言：重置后仍能导出备份（不能把用户逼到「导不出、也恢复不了」的绝路）
  const backupOk = await page.evaluate(() => {
    try {
      const p = buildBackupPayload();
      return !!(p && p.data && p.data.user && p._meta && typeof p._meta.v === 'string');
    } catch (e) { return 'THREW: ' + (e && e.message); }
  });
  check('重置后仍可导出备份（反向断言）', backupOk === true, 'backup=' + backupOk);

  // A2 · 会话清理：走**真实 UI** 进一个答题会话（不用假状态——假状态会让 renderMain 崩），
  //      再执行与按钮完全相同的两行（Store.resetAll() + init()），断言会话状态被清干净。
  //      不走按钮是因为有会话时 renderMain 会早退、个人页渲染不出来、按钮点不到。
  await page.evaluate(() => { App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(400);
  const node = await page.$('[data-node="opium-war"]');
  if (node) { await node.click(); await page.waitForTimeout(700); }
  const inSession = await page.evaluate(() => !!App.currentQuiz);
  check('已进入真实答题会话（currentQuiz 非空）', inSession === true, 'currentQuiz=' + inSession);

  const cleared = await page.evaluate(() => {
    // 调**产品自己的** resetAllData()（与按钮共用同一份实现）——
    // 不在测试里复制一遍逻辑，否则产品改了实现、测试还在测旧副本（测不到真实路径）。
    resetAllData();
    return {
      quiz: App.currentQuiz, eval_: App.currentEval, cloze: App.cloze, card: App.cardSession,
      view: App.currentView,
      tabbarVisible: (() => { const b = document.getElementById('app-tabbar'); return b ? getComputedStyle(b).display !== 'none' : false; })()
    };
  });
  check('重置后进行中会话已清空（quiz/eval/cloze/card）',
    !cleared.quiz && !cleared.eval_ && !cleared.cloze && !cleared.card,
    JSON.stringify({ quiz: !!cleared.quiz, eval: !!cleared.eval_, cloze: !!cleared.cloze, card: !!cleared.card }));
  check('会话态重置后视图回到地图', cleared.view === 'map', 'view=' + cleared.view);
  check('会话态重置后底栏恢复可见', cleared.tabbarVisible === true, 'tabbar=' + cleared.tabbarVisible);

  // ============ B. 导入卷容量上限与清理（TD-12） ============
  // B1：超过文件数上限（10 份）时被拦
  const capFiles = await page.evaluate(() => {
    const bank = Store.data.importBank;
    for (let i = 0; i < 12; i++) {
      bank['f:容量探针' + i + '.md'] = [{ stem: '容量探针题' + i, opts: ['A. a', 'B. b', 'C. c', 'D. d'], ans: 'A', hint: '' }];
    }
    Store.save(); Store.flush();
    return Object.keys(bank).length;
  });
  check('容量探针：已导入 12 份（超上限）', capFiles === 12, 'files=' + capFiles);

  // 用真实的 .txt 导入路径触发上限拦截（走 parseAndImport 的真实逻辑）
  const blocked = await page.evaluate(async () => {
    const txt = '1. 上限探针题\nA. 甲\nB. 乙\nC. 丙\nD. 丁\n答案：A\n';
    const file = new File([txt], '上限探针13.txt', { type: 'text/plain' });
    await parseAndImport(file);
    await new Promise(r => setTimeout(r, 300));
    const n = Object.keys(Store.data.importBank || {}).length;
    // 取**所有** toast 的文本（页面上可能同时存在多个 toast，取第一个会漏）
    const toast = [...document.querySelectorAll('.toast')].map(t => t.textContent || '').join(' | ');
    return { files: n, toast };
  });
  check('超上限的导入被拦下（文件数未增加）', blocked.files === 12, 'files=' + blocked.files);
  check('超上限有明确提示（告知上限与清理入口）',
    /上限/.test(blocked.toast) && /清理/.test(blocked.toast), 'toast=' + JSON.stringify(blocked.toast));

  // B2：「清理导入卷」按钮存在且能清空
  await page.evaluate(() => { App.currentView = 'profile'; renderMain(); renderTabbar(); });
  await page.waitForTimeout(400);
  const hasBtn = await page.$('#clear-import-bank');
  check('个人页有「清理导入卷」入口', !!hasBtn, 'missing #clear-import-bank');
  if (hasBtn) {
    await hasBtn.click();   // confirm 由 autoDialog 自动接受
    await page.waitForTimeout(500);
    const cleared = await page.evaluate(() => Object.keys(Store.data.importBank || {}).length);
    check('「清理导入卷」清空了导入卷', cleared === 0, 'files=' + cleared);
  }

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n数据操作测试: ' + (bad.length ? 'FAIL' : 'PASS'));
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('测试异常:', e && e.stack || e); process.exit(2); });
