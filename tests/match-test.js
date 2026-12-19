/**
 * 时习 · 考研新题型（Part B 匹配题）专项回归测试（v3.84.0）
 *
 * 为什么需要独立套件：
 *   匹配题走**第三个题池**（BANK_MATCH / YEAR_BANK_MATCH）—— 选项池 7~8 项，
 *   与单选池（选项恰 4 项）、多选池（答案多字母）都不同 ⇒ 既有套件遍历前两个池时
 *   **根本碰不到它** ⇒ 「匹配题坏了」不会被任何既有断言发现。
 *
 * 覆盖：
 *   ① 入库：12 卷 × 5 道（另 5 卷源文件缺题面 ⇒ 0 道，已登记边界）
 *   ② 形态：选项数 7~8、答案单字母、题干自带上下文
 *   ③ 抽题：年份真题卷 = 45 题（完形 20 + 阅读 20 + 匹配 5）＝ 考研英语卷面
 *   ④ 交互：7~8 个选项渲染、点击选中、判分（全对/错）
 *   ⑤ 分值：匹配题 2 分（考研新题型 10 分 / 5 题）
 *   ⑥ 三门自考 + 101 零影响（不污染既有池）
 *
 * 用法: node tests/match-test.js
 */
const fs = require('fs');
const path = require('path');
const { launchApp } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
const SAMPLE = DATA_ROOT === 'sample';

const REPO = path.join(__dirname, '..');
let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// ============ 产物层（纯 Node）============
const bank = JSON.parse(fs.readFileSync(path.join(REPO, 'parsed_bank.json'), 'utf8'));
const extSrc = fs.readFileSync(path.join(REPO, 'bank-ext.js'), 'utf8');
// T-38 P1：产物已池化（window.__SHIXI_BANK_POOLED + 尾部解码器重建 window.*）⇒
//   正则文本抓取抓不到赋值语句了，改 vm 沙箱执行（与浏览器加载路径同源）
const vm = require('vm');
let __pools = null;
function grab(name) {
  if (!__pools) {
    __pools = { console };
    __pools.window = __pools;
    vm.createContext(__pools);
    vm.runInContext(extSrc, __pools, { filename: 'bank-ext.js' });
  }
  return __pools[name];
}
const BANK_MATCH_EXT = grab('BANK_MATCH_EXT');
const YEAR_BANK_MATCH_EXT = grab('YEAR_BANK_MATCH_EXT');

check('匹配题产物存在（BANK_MATCH_EXT / YEAR_BANK_MATCH_EXT）',
  !!BANK_MATCH_EXT && !!YEAR_BANK_MATCH_EXT,
  'ext=' + !!BANK_MATCH_EXT + ' year=' + !!YEAR_BANK_MATCH_EXT);

const yMatch = (YEAR_BANK_MATCH_EXT && YEAR_BANK_MATCH_EXT['201']) || {};
const yKeys = Object.keys(yMatch);
check('真题年份卷有匹配题（201）', SAMPLE || yKeys.length >= 10, '卷数=' + yKeys.length + (SAMPLE ? '（sample 模式跳过）' : ''));
const perYear = yKeys.map(k => yMatch[k].length);
check('每卷匹配题 5 道（考研新题型 Part B）',
  SAMPLE || (perYear.length > 0 && perYear.every(n => n === 5)), '各卷=' + perYear.join(',') + (SAMPLE ? '（sample 模式跳过）' : ''));
const allItems = [];
Object.keys(yMatch).forEach(k => allItems.push.apply(allItems, yMatch[k]));
check('匹配题选项数 7~8（段落池 A-G / A-H）',
  allItems.every(q => Array.isArray(q.opts) && q.opts.length >= 7 && q.opts.length <= 8),
  '样本=' + (allItems[0] ? allItems[0].opts.length : '-'));
check('匹配题答案恒为单个字母',
  allItems.every(q => /^[A-H]$/.test(String(q.ans))), '样本=' + allItems.slice(0, 4).map(q => q.ans).join(','));
check('匹配题题干自带上下文（不含空号占位）',
  allItems.every(q => typeof q.stem === 'string' && q.stem.length > 20),
  '样本长度=' + (allItems[0] ? allItems[0].stem.length : '-'));
check('匹配题带 match 标记（走独立池而非单选池）',
  allItems.every(q => q.match === true), '样本=' + (allItems[0] ? allItems[0].match : '-'));

// 单选池不得被污染（选项数恰 4 的既有判据 W24 不能被打破）
let badSingle = 0;
for (const cid of Object.keys(bank.single || {})) {
  for (const q of bank.single[cid]) {
    // ⚠️ v3.96.0：选项数口径 4 ⇒ **4~8**（A–H）——808 的模拟卷含**1 道 5 选项题**
    //   （「清代四王不包括以下哪位画家？」答案 E「以上都是四王」——4 选项时用户选不到 E ⇒ 错答案）。
    //   ⇒ 判据放宽到 4~8；「选项字母与答案一致」的守卫由 W24（字母连续唯一 + 答案在选项里）承担。
    if (!Array.isArray(q.opts) || q.opts.length < 4 || q.opts.length > 8) badSingle++;
  }
}
check('单选池未被污染（每题选项数落在 4~8）', badSingle === 0, '异常=' + badSingle);

// ============ 应用层（Playwright）============
(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900 });

  const r3 = await page.evaluate(() => {
    const yq = getNodeQuestions('201', 'year', '2020-考研');
    const kn = getNodeQuestions('201', 'knowledge', 'reading-b');
    const self = getNodeQuestions('15043', 'knowledge', 'opium-war');
    return {
      yTotal: yq.length,
      yMatch: yq.filter(q => q.match).length,
      yIdxTail: yq.slice(-5).map(q => q.idx).join(','),
      kTotal: kn.length,
      kMatch: kn.filter(q => q.match).length,
      selfMatch: self.filter(q => q.match).length,
      selfTotal: self.length
    };
  });
  check('年份真题卷 = 45 题（完形 20 + 阅读 20 + 匹配 5）= 考研英语卷面',
    SAMPLE || (r3.yTotal === 45 && r3.yMatch === 5),
    '总=' + r3.yTotal + ' 匹配=' + r3.yMatch + (SAMPLE ? '（sample 模式跳过）' : ''));
  check('真题卷末 5 题题号为 41-45', SAMPLE || r3.yIdxTail === '41,42,43,44,45',
    r3.yIdxTail + (SAMPLE ? '（sample 模式跳过）' : ''));
  check('知识树 reading-b 节点含匹配题', r3.kMatch > 0, '匹配=' + r3.kMatch + '/' + r3.kTotal);
  check('三门自考节点抽题不含匹配题（老路径零影响）', r3.selfMatch === 0, '匹配=' + r3.selfMatch);

  const r5 = await page.evaluate(() => ({
    match: questionScore({ stem: 'x', opts: [], ans: 'C', match: true }, '201'),
    single: questionScore({ stem: 'x', opts: [], ans: 'C' }, '201'),
    multi: questionScore({ stem: 'x', opts: [], ans: 'AB', multi: true }, '101')
  }));
  check('分值：匹配题 2 分（考研新题型 10 分 / 5 题）', r5.match === 2, 'got=' + r5.match);
  check('分值：考研单选 1 分 / 多选 2 分（回归保护）', r5.single === 1 && r5.multi === 2,
    'single=' + r5.single + ' multi=' + r5.multi);

  // ④ 交互：7~8 个选项渲染 + 点击选中 + 判分
  const r4 = await page.evaluate(() => {
    const mq = (BANK_MATCH['201'].knowledge['reading-b'] || [])[0];
    if (!mq) return { err: 'no match question' };
    const filler = Object.assign({}, BANK['201'].knowledge['reading-a'][0], { stem: '占位题（避免末题触发结算）' });
    App.currentQuiz = {
      questions: [mq, filler], index: 0, mode: 'normal', selected: null, answered: false,
      answers: [], combo: 0, correct: 0, unscored: 0, _timedIdx: -1
    };
    renderQuiz();
    const btns = Array.from(document.querySelectorAll('.quiz-option'));
    const out = { optCount: btns.length, ans: mq.ans };
    btns[0].click();
    out.selected = App.currentQuiz.selected;
    out.highlighted = document.querySelectorAll('.quiz-option.selected').length;
    out.submitEnabled = !document.querySelector('#quiz-submit').disabled;
    // 改成正确答案 ⇒ 应判对
    const right = btns.find(b => b.dataset.ans === mq.ans);
    if (right) right.click();
    out.selectedRight = App.currentQuiz.selected;
    document.querySelector('#quiz-submit').click();
    out.fbTitle = (document.querySelector('.fb-title') || {}).textContent || '(none)';
    return out;
  });
  check('匹配题渲染全部选项（7~8 个）', r4.optCount >= 7, 'got=' + r4.optCount);
  check('匹配题单选式选中（一个字母 + 高亮 1 个）',
    /^[A-H]$/.test(String(r4.selected)) && r4.highlighted === 1,
    'selected=' + r4.selected + ' 高亮=' + r4.highlighted);
  check('匹配题选中后提交按钮可用', r4.submitEnabled === true, 'got=' + r4.submitEnabled);
  check('匹配题选对 ⇒ 判对', /答对/.test(r4.fbTitle || ''), 'got=' + r4.fbTitle);

  // v3.92.0：匹配题错题的**存档净化** —— 此前答案正则只认 A-D 且选项上限 6，
  //   ⇒ 答案落在 G/H 的匹配题在每次 load 时被整条丢弃（用户做错的新题型题凭空消失），
  //   且 7~8 个选项被截到 6 ⇒ 重做时正确项不在选项里 ⇒ 永远判错。
  const r6 = await page.evaluate(() => {
    const P = (typeof BANK_MATCH !== 'undefined') ? BANK_MATCH : {};
    let sample = null;
    for (const cid of Object.keys(P || {})) {
      const bag = P[cid].knowledge || P[cid];
      for (const node of Object.keys(bag || {})) {
        const arr = Array.isArray(bag[node]) ? bag[node] : [];
        for (const q of arr) {
          if ((q.opts || []).length >= 7 && /^[G-H]$/.test(String(q.ans || ''))) { sample = { q: q, cid: cid }; break; }
        }
        if (sample) break;
      }
      if (sample) break;
    }
    if (!sample) return { err: 'no sample（答案 G/H 的 7+ 选项匹配题）' };
    const q = sample.q;
    Store.addWrong(sample.cid, q);
    const book = Store.data.wrongBook[sample.cid];
    const key = Store._qFp(q.stem);
    const stored = book ? book[key] : null;
    const san = stored ? Store._sanitizeSrsEntry(stored, 0) : null;
    return {
      ans: q.ans, optsLen: (q.opts || []).length,
      kept: !!san, sanOptsLen: san ? (san.opts || []).length : null,
      ansPresent: san ? (san.opts || []).some(o => String(o).charAt(0) === q.ans) : null
    };
  });
  check('匹配题（答案 G/H）错题进错题本后不被 load 净化丢弃', r6.kept === true, JSON.stringify(r6));
  check('匹配题错题选项完整（7~8 个不被截到 6 ⇒ 正确项仍在选项里）',
    r6.kept === true && r6.sanOptsLen >= 7 && r6.ansPresent === true, JSON.stringify(r6));

  check('页面无 JS 错误', errors.length === 0, JSON.stringify(errors).slice(0, 300));

  await browser.close();

  for (const r of results) {
    console.log((r.ok ? '  ✓ ' : '  ✗ ') + r.name + (r.detail ? '  ::  ' + r.detail : ''));
  }
  console.log('\n匹配题专项测试: ' + (failed ? 'FAIL（' + failed + ' 项）' : 'PASS（' + results.length + ' 项）'));
  if (failed) process.exit(1);
})();
