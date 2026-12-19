/**
 * 对抗性 E2E：专打新功能边界
 * A. 错题重刷模式中答错 → wrongTimes+1 且条目保留（不是答错就消失）
 * B. 错题本为空时点入口 → 不进入答题
 * C. 冲刺模式答 3 题后手动提前交卷 → 正常结算、未答题不折算成"答对"、quiz 关闭
 * D. 冲刺模式全程不扣生命值
 * 用法: node tests/adversarial-test.js   （在项目根目录运行）
 */
const path = require('path');
const { launchApp, APP_URL } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
if (DATA_ROOT === 'sample') {
  console.log('adversarial-test: SKIP（minimal sample 样例快照不含本套件依赖的真实题库规模 / 年份卷 / 多科目数据；私有仓 资料/ 下全量运行）');
  process.exit(0);
}

(async () => {
  // stackInError: 排障需要 pageerror 带堆栈前 3 帧；autoDialog: 冲刺/交卷/退出守卫 confirm 全接受
  const { browser, page, errors } = await launchApp({ settleMs: 800, autoDialog: true, stackInError: true });
  const checks = {};
  const ctx = { browser, page, checks, errors, APP_URL };

  // ===== 域串行执行（v3.59.0 R2：原 4400 行单文件按**连续块**拆到 ./adversarial/，块序=原执行序）=====
  // ⚠️ 执行顺序索引表（W 编号 ≠ 执行顺序，状态依赖以本表为准；AGENTS 测试坑"W74/W75 排在
  // W35 之前"即此）。域成员按 checks.* 实测（v3.62.0 修订——首版表与域文件头描述失真，审查 P2-1）：
  //   d1(A,B,C,D,E,F,G,H,S) → d2(W95-98,T,U,V) → d3(W1-12,W73-75) →
  //   d4(W76-80,W13-20,W21-35,W82-85,W151) → d5(W86-87,W36-66) → d6(W67-72,W81,W88-94,W99-107) →
  //   d7(W108-132,W150,W152-154,W155-157,W158-166,W167-169,W170-172) → d8(W133-149) →
  //   d9(W_T08 报告卡模考逐条列表 + 按科目分段)
  // 已知跨块状态依赖（现算期望值防线，勿改成固定断言）：W31/W35 靠前序残留现算；
  // W83 消费 W82 的全科会话；W99 依赖 W94 的会话残留（其注释自认）；W18 的假 nodeStats/
  // 成绩单残留被 W31 快照兜住。**域内块序也不可调换**（各文件头有标注）。
  await require('./adversarial/d1-core-session')(ctx);
  await require('./adversarial/d2-srs-gaps')(ctx);
  await require('./adversarial/d3-views-dates')(ctx);
  await require('./adversarial/d4-data-today')(ctx);
  await require('./adversarial/d5-storage-ux')(ctx);
  await require('./adversarial/d6-geometry-probe')(ctx);
  await require('./adversarial/d7-interaction-review')(ctx);
  await require('./adversarial/d8-fsrs-kind-freq')(ctx);
  await require('./adversarial/d9-report-exam-groups')(ctx);
  // ==== W-END ====

  await browser.close();

  // 汇总链（v3.48.0 / TD-17）：**数据驱动**。
  // 此前是 89 行手写 `&& checks.X === true` 链，两条结构性隐患：
  //   ① 新增检查若忘了加进链 ⇒ 该检查**静默不参与判定**（W61_detail 就长期游离在链外）；
  //   ② 链上大量用 truthy 判定 ⇒ 失败的检查若返回**错误字符串**（W74/W75/W97–W128 的现行写法），
  //      那个字符串是 truthy ⇒ **误 PASS**（AGENTS.md 记的 W31 事故家族）。
  // 改为遍历 checks 对象 ⇒ 新增检查**自动进链**；判定一律**严格 === true**。
  //
  // 对象型检查（值是诊断对象而非布尔）在此**显式登记判定方式**——
  // 不能用「子项全为 true」的通用规则：E_shuffle.n / V_cards.autoCount 是诊断数据（数字）。
  const OBJECT_CHECK_RULES = {
    E_shuffle: v => v.ok === true,                                                        // 洗牌正确性
    V_cards: v => v.clean === true && v.specialOk === true && v.flow === true,            // 背卡会话清理
    W61_detail: v => Object.entries(v).filter(([k]) => /^c\d+_/.test(k)).every(([, x]) => x === true)  // 备份消毒 11 项子检查
  };
  const ok = errors.length === 0 && Object.entries(checks).every(([k, v]) => {
    if (v === true) return true;                                   // 绝大多数检查：严格布尔
    if (OBJECT_CHECK_RULES[k]) return OBJECT_CHECK_RULES[k](v) === true;
    if (v && typeof v === 'object' && !Array.isArray(v)) {          // 未登记的对象型：子项全 true（排除 _dbg 调试字段）
      const subs = Object.entries(v).filter(([sk]) => !sk.startsWith('_'));
      if (subs.length && subs.every(([, sv]) => sv === true)) return true;
    }
    console.error('✗ 检查项 ' + k + ' 未通过（值：' + JSON.stringify(v).slice(0, 120) + '）');
    return false;
  });

  console.log('检查项:', JSON.stringify(checks, null, 1));
  console.log('\n运行时错误: ' + (errors.length ? '\n  ' + errors.join('\n  ') : '无'));
  console.log('对抗测试: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
})();
