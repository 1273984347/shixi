/**
 * 对抗断言 · 域⑧：FSRS / 认知标注 / 频次加权（W133–W137 对拍/迁移/毕业语义/保持率/体积、
 * W138–W140 kind 筛选与对比、W141–W149 频次索引/归一化/降级/分布/边界/模式守护/
 * year 练习原序/读写契约）。
 * v3.59.0（R2）自 adversarial-test.js 连续块拆出，执行序严格保持。
 */
const { openProbe } = require('../common');   // E3（v3.60.0）：独立 newPage 统一入口
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  // W133（方案 3.4 B1 对拍）：页面内 FSRS 跑方案指定的三类序列，与真 ts-fsrs@4.7.1
  // （enable_short_term=false）冻结的 oracle 值逐点比对——oracle 由 tmpe/gen-b1-oracle.js
  // 从真库产出（stability ±0.01、interval ±1 天允许差）。同步 monkey-patch Date.now 驱动
  // 固定时序，evaluate 同步执行安全，finally 还原。
  const w133 = await page.evaluate(() => {
    const DAY = 86400000, t0 = Date.UTC(2026, 10, 1);
    const realNow = Date.now;
    const ORACLE = {
      goodX3: { steps: [[0, 3], [3, 3], [3, 3]], exp: [[3.173, 3], [10.7389, 11], [17.7728, 18]] },
      wrongThenGood: { steps: [[0, 3], [3, 1], [1, 3], [3, 3]], exp: [[3.173, 3], [1.0556, 1], [3.169, 3], [8.7527, 9]] },
      gap30: { steps: [[0, 3], [30, 3]], exp: [[3.173, 3], [45.4457, 45]] }
    };
    try {
      const run = steps => {
        let card = { stability: null, difficulty: null, lastReview: null };
        let day = 0;
        return steps.map(([gap, r]) => {
          day += gap;
          Date.now = () => t0 + day * DAY;
          const res = FSRS.fsrsReview(card, r);
          card = { stability: res.stability, difficulty: res.difficulty, lastReview: t0 + day * DAY };
          return [res.stability, res.interval];
        });
      };
      const bad = [];
      for (const k of Object.keys(ORACLE)) {
        const got = run(ORACLE[k].steps);
        ORACLE[k].exp.forEach(([os, oi], i) => {
          const [ms, mi] = got[i];
          if (Math.abs(os - ms) > 0.01 || Math.abs(oi - mi) > 1) bad.push(k + '[' + i + '] oracle ' + os + '/' + oi + ' vs ' + ms + '/' + mi);
        });
      }
      return { ok: bad.length === 0, bad: bad.slice(0, 3) };
    } finally { Date.now = realNow; }
  });
  console.log('W133 raw:', JSON.stringify(w133));
  checks.W133_fsrsOracleParity = w133.ok === true;

  // W134（方案 3.4 B2 迁移+幂等）：独立 page 预置 box 0/2/5/graduated 四种记录 → load 后
  // 全部含 stability 且符合 3.3 表（box0→1、box2→4、box5→15、graduated→21）；再次 load 值不变
  const pM = await openProbe(browser, { errs: errors, tag: 'pM', settleMs: 600 });
  await pM.evaluate(() => {
    // 直接改内存态 + 立即落盘（不能 setItem 后靠 reload：pagehide flush 会用旧内存档覆盖注入）。
    // opts 必须是真实 4 项——_sanitizeSrsEntry 要求 opts.length ≥ 2，空数组记录会在 load 时被剔除。
    // graduated 记录的键必须 = Store._qFp(题干)——srsCorrect 按指纹寻址，字面键找不到（W135 首版教训）
    const O4 = ['甲. 选项一', '乙. 选项二', '丙. 选项三', '丁. 选项四'];
    const fpG = Store._qFp('xg');
    Store.data.wrongBook = { '15043': {
      k0: { box: 0, due: 1, wrongTimes: 1, stem: 'x0', opts: O4, ans: 'A' },
      k2: { box: 2, due: 1, wrongTimes: 2, stem: 'x2', opts: O4, ans: 'A' },
      k5: { box: 5, due: 1, wrongTimes: 5, stem: 'x5', opts: O4, ans: 'A' },
      [fpG]: { box: 5, graduated: true, due: 0, graduatedAt: '2026-10-01T00:00:00.000Z', wrongTimes: 9, stem: 'xg', opts: O4, ans: 'A' }
    }, '15044': {}, '15040': {} };
    Store.data.reviewSched = { '15043': { r3: { box: 3, due: 1, okTimes: 3, stem: 'r3', opts: O4, ans: 'A' } } };
    Store.data.cardSRS = { '15043|c1': { box: 4, due: 1 } };
    Store.save(); Store.flush();
  });
  await pM.reload();
  await pM.waitForTimeout(700);
  const w134a = await pM.evaluate(() => {
    const fpG = Store._qFp('xg');
    const wb = Store.data.wrongBook['15043'];
    return {
      k0: wb.k0.stability, k2: wb.k2.stability, k5: wb.k5.stability, kg: wb[fpG].stability,
      r3: Store.data.reviewSched['15043'].r3.stability, c1: Store.data.cardSRS['15043|c1'].stability,
      kgStillGrad: wb[fpG].graduated === true && wb[fpG].wrongTimes === 9,
      kgDueKept: wb[fpG].due === 0
    };
  });
  await pM.reload();
  await pM.waitForTimeout(700);
  const w134b = await pM.evaluate(() => {
    const fpG = Store._qFp('xg');
    const wb = Store.data.wrongBook['15043'];
    return { k0: wb.k0.stability, k2: wb.k2.stability, k5: wb.k5.stability, kg: wb[fpG].stability };
  });
  console.log('W134 raw:', JSON.stringify({ w134a, w134b }));
  checks.W134_fsrsMigration = w134a.k0 === 1 && w134a.k2 === 4 && w134a.k5 === 15 && w134a.kg === 21
    && w134a.r3 === 7 && w134a.c1 === 15 && w134a.kgStillGrad === true && w134a.kgDueKept === true
    && w134b.k0 === w134a.k0 && w134b.k2 === w134a.k2 && w134b.k5 === w134a.k5 && w134b.kg === w134a.kg;

  // W135（方案 3.4 B3 毕业语义）：迁移后遍历全量错题记录——graduated 标记与 wrongTimes 零变化；
  // 毕业记录经 srsCorrect（毕业刷新路径）仍保持毕业且 wrongTimes 不减
  const w135 = await pM.evaluate(() => {
    const fpG = Store._qFp('xg');
    const snap = Object.values(Store.data.wrongBook).flatMap(b => Object.values(b))
      .map(e => ({ g: !!e.graduated, w: e.wrongTimes || 0, s: e.stability }));
    const kg = Store.data.wrongBook['15043'][fpG];
    const r1 = Store.srsCorrect('15043', { stem: 'xg' });
    const after = Object.values(Store.data.wrongBook).flatMap(b => Object.values(b))
      .map(e => ({ g: !!e.graduated, w: e.wrongTimes || 0, s: e.stability }));
    const same = snap.every((x, i) => x.g === after[i].g && x.w === after[i].w);
    return { same, kgStill: kg.graduated === true && kg.wrongTimes === 9, refreshed: r1.graduated === true };
  });
  console.log('W135 raw:', JSON.stringify(w135));
  checks.W135_fsrsGraduatedSemantics = w135.same === true && w135.kgStill === true && w135.refreshed === true;

  // W136（方案 3.4 B4 保持率口径）：stability=1 答对 → 间隔 ≤3；stability=21 答对 → ≥21
  const w136 = await pM.evaluate(() => ({
    low: FSRS.fsrsInterval({ stability: 1, difficulty: 5, lastReview: Date.now() }, 3),
    high: FSRS.fsrsInterval({ stability: 21, difficulty: 5, lastReview: Date.now() }, 3)
  }));
  console.log('W136 raw:', JSON.stringify(w136));
  checks.W136_fsrsRetentionScale = w136.low <= 3 && w136.high >= 21;

  // W137（体积判据，方案 3.4）：迁移把 stability/difficulty/lastReview/retr 写进全量记录后，
  // storeUsage 百分比仍在 5MB 配额的安全低位（远小于 +2pp 判据；硬上限 8% 防记录膨胀回归）
  const w137 = await pM.evaluate(() => ({ pct: storeUsage().pct, bytes: JSON.stringify(Store.data).length }));
  console.log('W137 raw:', JSON.stringify(w137));
  checks.W137_fsrsStorageBudget = w137.pct < 8;
  await pM.close();

  // ==== W138–W140（v3.56.0 工作包 B：认知筛选 E3 / 统计口径 E4 / 零调度外溢 E5）====
  // 独立 page。预设错题用真实 BANK 题干（kind 由 parse 词表打标，Store 记录不带 kind、入队现查）
  const pK = await openProbe(browser, { errs: errors, tag: 'pK', settleMs: 600 });
  // W138（E3）：三支真实题干（apply/recall/未标注）入错题本 → 切档开队列 →
  //   apply 档 = apply+未标注、recall 档 = recall+未标注、全部档 = 三类齐；切档前后 Store.data 深比较零变化
  const w138 = await pK.evaluate(() => {
    const flat = Object.values(BANK['15043'].knowledge).flat();
    const pickKind = k => flat.find(q => q.kind === k);
    const qa = pickKind('apply'), qr = pickKind('recall'), qu = flat.find(q => !q.kind);
    if (!qa || !qr || !qu) return { err: '样本不足' };
    Store.data.wrongBook['15043'] = {}; Store.save();
    [qa, qr, qu].forEach(q => Store.addWrong('15043', q));
    App.currentCourse = '15043';
    const startWith = kind => {
      App.wrongKind = kind;
      App.currentView = 'map'; App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
      startQuiz();
      const kinds = App.currentQuiz.questions.map(q => kindOfStem(q.stem));
      exitSession();
      return kinds;
    };
    const snapBefore = JSON.stringify(Store.data);
    const applyKinds = startWith('apply');
    const recallKinds = startWith('recall');
    const allKinds = startWith('all');
    const snapAfter = JSON.stringify(Store.data);
    const okApply = applyKinds.every(k => k === 'apply' || k === '');
    const okRecall = recallKinds.every(k => k === 'recall' || k === '');
    const allHasAll = allKinds.includes('apply') && allKinds.includes('recall') && allKinds.includes('');
    // 自清理：错题本清空（独立 page，不污染其他用例）
    Store.data.wrongBook['15043'] = {}; Store.save();
    return { okApply, okRecall, allHasAll, storeSame: snapBefore === snapAfter };
  });
  console.log('W138 raw:', JSON.stringify(w138));
  checks.W138_kindFilter = w138.okApply === true && w138.okRecall === true && w138.allHasAll === true && w138.storeSame === true;

  // W139（E4）：kindAccuracy 分母只含已标注题；样本 <2 显示"样本不足"而非 0%。
  // 选样必须**身份感知**（题干即身份）：未标注样本的指纹族里不得有任何已标kind的孪生副本
  // （种子题库与 bank-ext 存在同指纹双副本，一版带 kind 一版不带——W139 首版即栽在这里）
  const w139 = await pK.evaluate(() => {
    const flat = Object.values(BANK['15043'].knowledge).flat();
    const fpKind = new Map();
    COURSE_ORDER.forEach(cid => {
      Object.values(BANK[cid]?.knowledge || {}).flat().forEach(q => {
        if (q.kind) { const f = Store._qFp(q.stem); if (!fpKind.has(f)) fpKind.set(f, q.kind); }
      });
      Object.values(window.YEAR_BANK_EXT?.[cid] || {}).forEach(items => (items || []).forEach(q => {
        if (q.kind) { const f = Store._qFp(q.stem); if (!fpKind.has(f)) fpKind.set(f, q.kind); }
      }));
    });
    const qr = flat.find(q => q.kind === 'recall');
    const qa = flat.find(q => q.kind === 'apply');
    const qu = flat.find(q => !q.kind && !fpKind.has(Store._qFp(q.stem)));
    if (!qr || !qa || !qu) return { err: '样本不足（找不到身份干净的三类样本）' };
    const fpR = Store._qFp(qr.stem), fpA = Store._qFp(qa.stem), fpU = Store._qFp(qu.stem);
    Store.data.qStats = {
      '15043': {                            // v3.58.0：真实两层形状 [cid][fp]——假单层曾匹配 kindAccuracy 按层遍历前的 bug
        [fpR]: { t: 5, c: 4, lastAt: 1 },   // recall：80%
        [fpA]: { t: 1, c: 1, lastAt: 1 },   // apply：样本 1 → 样本不足
        [fpU]: { t: 9, c: 0, lastAt: 1 }    // 未标注：不得计入任何一类
      }
    };
    Store.save();
    const ka = kindAccuracy();
    Store.data.qStats = {}; Store.save();
    return { recall: ka.recall, apply: ka.apply, recallN: ka.recallN, applyN: ka.applyN };
  });
  console.log('W139 raw:', JSON.stringify(w139));
  checks.W139_kindAccuracy = w139.recall === '80%' && w139.apply === '样本不足'
    && w139.recallN === 5 && w139.applyN === 1;
  await pK.close();

  // W140（E5 零调度外溢）：同一题在"筛选会话"与"普通会话"各答错一次 → SRS 记录逐字段一致；
  // dailyQuota 与筛选无关；两次会话前后 Store.data（清理后）完全一致
  const pE = await openProbe(browser, { errs: errors, tag: 'pE', settleMs: 600 });
  const w140 = await pE.evaluate(() => {
    const flat = Object.values(BANK['15043'].knowledge).flat();
    const q = flat.find(x => x.kind === 'apply');
    const fp = Store._qFp(q.stem);
    const quota0 = JSON.stringify(dailyQuota());
    const snap0 = JSON.stringify(Store.data);
    // 会话一：筛选=apply 开队列（队列构建经过筛选分支），答错走同一 addWrong 路径
    App.wrongKind = 'apply';
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    App.currentQuiz = null;   // 断开会话（队列构建路径已走过）
    Store.addWrong('15043', q);
    const recA = Store.data.wrongBook['15043'][fp];
    // 会话二：普通（all）开队列，先清记录再答错
    Store.data.wrongBook['15043'] = {}; Store.save();
    App.wrongKind = 'all';
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    App.currentQuiz = null;
    Store.addWrong('15043', q);
    const recB = Store.data.wrongBook['15043'][fp];
    const quota1 = JSON.stringify(dailyQuota());
    // 自清理
    Store.data.wrongBook['15043'] = {}; Store.save();
    // 结构字段逐一对等（due/lastReview/lastWrongAt/createdAt/retr 是时间戳类字段，两次调用
    // 毫秒不同属正常——E5 比的是"筛选不改变 SRS 语义"，比结构不比钟表）
    const structural = r => JSON.stringify({
      stem: r.stem, opts: r.opts, ans: r.ans, hint: r.hint, box: r.box,
      stability: r.stability, difficulty: r.difficulty, wrongTimes: r.wrongTimes
    });
    return { recSame: structural(recA) === structural(recB), quotaSame: quota0 === quota1 };
  });
  console.log('W140 raw:', JSON.stringify(w140));
  checks.W140_kindNoSpillover = w140.recSame === true && w140.quotaSame === true;
  await pE.close();

  // ==== W141–W146（v3.57.0 频次加权抽题：数据层/归一化/降级/分布/边界/模式守护）====
  // W141（方案 W81）：QFREQ_EXT 结构 + years 现算 + 权值抽查 + 题库对象零污染
  const w141 = await page.evaluate(() => {
    if (!window.QFREQ_EXT) return { err: 'no QFREQ_EXT' };
    const keys = Object.keys(QFREQ_EXT);
    // v3.82.0：频次层的「真年份节点」口径 = 自考「年-月」+ 考研「年-考研」（与管线 FREQ_YEAR_RE 同源）
    const YEAR_KEY_RE = /^(\d{4})-(\d{1,2}|考研)$/;
    // 期望科目集合现算（凡有真年份卷的科目都应进 QFREQ）⇒ 接新学科不再需要改死名单
    const expectKeys = Object.keys(YEAR_BANK_EXT).filter(cid =>
      Object.keys(YEAR_BANK_EXT[cid] || {}).some(id => YEAR_KEY_RE.test(id))).sort();
    if (JSON.stringify(keys.slice().sort()) !== JSON.stringify(expectKeys)) return { err: 'keys ' + keys.join(',') + ' vs ' + expectKeys.join(',') };
    // years 现算（不硬编码——批次四导入新卷后增长）
    const yearsCalc = cid => Object.keys(YEAR_BANK_EXT[cid] || {}).filter(id => YEAR_KEY_RE.test(id)).length;
    for (const cid of keys) {
      if (QFREQ_EXT[cid].years !== yearsCalc(cid)) return { err: cid + ' years mismatch' };
    }
    // 权值抽查：opium-war 节点任一题 === 1 + 2×(该题干的最高节点覆盖/years)，期望现算。
    // 同题干横跨多节点时索引取 max 合并（buildFreqIndex 语义），期望按同口径扫描现算
    const q = BANK['15043'].knowledge['opium-war'][0];
    const ns = freqNorm(q.stem);
    let maxNf = 0;
    for (const nodeId of Object.keys(BANK['15043'].knowledge)) {
      if ((BANK['15043'].knowledge[nodeId] || []).some(x => freqNorm(x.stem) === ns)) {
        maxNf = Math.max(maxNf, QFREQ_EXT['15043'].nodes[nodeId] || 0);
      }
    }
    const expect = 1 + 2 * (maxNf / QFREQ_EXT['15043'].years);
    const before = JSON.stringify(BANK['15043'].knowledge['opium-war'][0]);
    buildFreqIndex();
    const w = qWeight('15043', q);
    const after = JSON.stringify(BANK['15043'].knowledge['opium-war'][0]);
    return { ok: Math.abs(w - expect) < 1e-9, w, expect, clean: before === after };
  });
  console.log('W141 raw:', JSON.stringify(w141));
  checks.W141_qfreqIndex = w141.ok === true && w141.clean === true;

  // W142（方案 W82）：norm 双实现一致——复现题键命中 stems 表 + fixture 向量写死
  const w142 = await page.evaluate(() => {
    const fx1 = freqNorm('《海国图志》（1842年）&ldquo;测&nbsp;试&rdquo;ABC') === '海国图志1842年测试abc';
    const fx2 = freqNorm('“ＡＢ”１２３') === 'ab123';
    const fx3 = freqNorm('（ ）？！') === '';
    // 复现题：年份卷中任取一道 stems 表内题干，运行时 norm 必须命中
    let hit = null;
    outer: for (const cid of Object.keys(QFREQ_EXT)) {
      for (const ns of Object.keys(QFREQ_EXT[cid].stems)) {
        for (const nodeId of Object.keys(YEAR_BANK_EXT[cid] || {})) {
          for (const q of YEAR_BANK_EXT[cid][nodeId] || []) {
            if (freqNorm(q.stem) === ns) { hit = { cid, ns: ns.slice(0, 16) }; break outer; }
          }
        }
      }
    }
    return { fx1, fx2, fx3, hit: !!hit };
  });
  console.log('W142 raw:', JSON.stringify(w142));
  checks.W142_normParity = w142.fx1 === true && w142.fx2 === true && w142.fx3 === true && w142.hit === true;

  // W143（方案 W83）：等权恒等降级——delete QFREQ_EXT 后权恒 1（含 15040）；drill 200 次每次 10 题。
  // 结束后**完整还原**（QFREQ_EXT 引用 + 重建索引）——同页后续 W144 有分布断言，不还原会连坐
  const w143 = await page.evaluate(() => {
    const savedQ = window.QFREQ_EXT;
    delete window.QFREQ_EXT;
    buildFreqIndex();
    const samples = ['15043', '15044', '15040'].map(cid => {
      const q = Object.values(BANK[cid].knowledge).flat()[0];
      return qWeight(cid, q);
    });
    let drills = 0, bad = 0;
    try {
      for (let i = 0; i < 200; i++) {
        App.currentCourse = '15043';
        App.currentNode = { course: '15043', type: 'drill', id: 'drill' };
        startQuiz();
        if (!App.currentQuiz || App.currentQuiz.questions.length !== 10) bad++;
        App.currentQuiz = null;
        drills++;
      }
    } catch (e) { return { err: String(e) }; }
    window.QFREQ_EXT = savedQ;
    buildFreqIndex();
    return { allOne: samples.every(w => w === 1), drills, bad };
  });
  console.log('W143 raw:', JSON.stringify(w143));
  checks.W143_equalWeightFallback = w143.allOne === true && w143.drills === 200 && w143.bad === 0;

  // W144（方案 W84）：加权分布正确性——单元级 4000 次重加权 P(权4居首)∈4/7±0.04；
  // 集成级 15043 drill 真实 rng 500 次，选中题平均权值显著高于全库均值
  const w144 = await page.evaluate(() => {
    // mulberry32（Math.imul 系，照抄 rebalance-options）
    const mulberry = seed => () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pool = [{ w: 4 }, { w: 1 }, { w: 1 }, { w: 1 }];
    let first4 = 0;
    const N = 4000;
    for (let i = 0; i < N; i++) {
      const o = weightedOrder(pool, x => x.w, mulberry(20261024 + i));
      if (o[0].w === 4) first4++;
    }
    const p = first4 / N;
    const unitOk = Math.abs(p - 4 / 7) <= 0.04;
    // 集成级：15043 全库真实权重，drill 抽 500×10
    const all = Object.values(BANK['15043'].knowledge).flat();
    const ws = all.map(q => qWeight('15043', q));
    const mean = ws.reduce((a, b) => a + b, 0) / ws.length;
    const sd = Math.sqrt(ws.reduce((a, b) => a + (b - mean) ** 2, 0) / ws.length);
    let sum = 0, cnt = 0;
    for (let i = 0; i < 500; i++) {
      weightedSample(all, 10, q => qWeight('15043', q), Math.random).forEach(q => { sum += qWeight('15043', q); cnt++; });
    }
    const pickedMean = sum / cnt;
    const threshold = mean + 2 * (sd / Math.sqrt(cnt));
    return { p, unitOk, mean, pickedMean, threshold, integOk: pickedMean >= threshold };
  });
  console.log('W144 raw:', JSON.stringify(w144));
  checks.W144_weightedDistribution = w144.unitOk === true && w144.integOk === true;

  // W145（方案 W85）：weightedSample 边界——k=0/k≥len/len=0/同 seed 确定性
  const w145 = await page.evaluate(() => {
    const mulberry = seed => () => {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const items = [1, 2, 3, 4, 5];
    const id = x => x.w;
    const w = () => 1;
    const k0 = weightedSample(items, 0, w).length === 0;
    const full = weightedSample(items, 99, w);
    const fullOk = full.length === 5 && new Set(full).size === 5 && [...full].sort().join() === '1,2,3,4,5';
    const empty = weightedSample([], 3, w).length === 0;
    const a = weightedOrder(items, id, mulberry(42)).join();
    const b = weightedOrder(items, id, mulberry(42)).join();
    return { k0, fullOk, empty, det: a === b && a.length > 0 };
  });
  console.log('W145 raw:', JSON.stringify(w145));
  checks.W145_sampleBounds = w145.k0 === true && w145.fullOk === true && w145.empty === true && w145.det === true;

  // W146（方案 W86）：模式守护矩阵——wrong 序 === srsOrder 现算；year+yearExamMode 原序；__import__ 可作答
  const w146 = await page.evaluate(() => {
    const DAY = 86400000;
    // wrong：预置 3 道错题（不同 box/due），期望序 = srsOrder 现算
    const q1 = { stem: 'W146 守护甲（）', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'A', hint: '' };
    const q2 = { stem: 'W146 守护乙（）', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'B', hint: '' };
    const q3 = { stem: 'W146 守护丙（）', opts: ['A. 1', 'B. 2', 'C. 3', 'D. 4'], ans: 'C', hint: '' };
    Store.data.wrongBook['15043'] = {}; Store.save();
    Store.addWrong('15043', q1);
    Store.addWrong('15043', q2);
    Store.addWrong('15043', q3);
    const e1 = Store.data.wrongBook['15043'][Store._qFp(q1.stem)];
    const e2 = Store.data.wrongBook['15043'][Store._qFp(q2.stem)];
    const e3 = Store.data.wrongBook['15043'][Store._qFp(q3.stem)];
    e1.box = 2; e1.due = Date.now() - 2 * DAY; e2.box = 1; e2.due = Date.now() - DAY; e3.box = 0; e3.due = Date.now() - 3 * DAY;
    Store.save();
    App.currentCourse = '15043';
    App.wrongKind = 'all';
    App.currentNode = { course: '15043', type: 'wrong', id: 'all' };
    startQuiz();
    const gotWrong = App.currentQuiz.questions.map(q => q.stem);
    App.currentQuiz = null;
    // srsOrder 是 startQuiz 内部函数（不外露）——按同比较器现算期望序：
    // 首键到期深度（due 早的在前），次键 box 升序，末键 wrongTimes 降序
    const nowW146 = Date.now();
    const expWrong = Store.activeWrongList('15043')
      .concat(Store.activeReviewList('15043').filter(e => (e.due || 0) <= nowW146))
      .slice()
      .sort((a, b) => {
        const oa = (a.due || 0) <= nowW146 ? 0 : 1, ob = (b.due || 0) <= nowW146 ? 0 : 1;
        if (oa !== ob) return oa - ob;
        if (oa === 0 && (a.due || 0) !== (b.due || 0)) return (a.due || 0) - (b.due || 0);
        if ((a.box || 0) !== (b.box || 0)) return (a.box || 0) - (b.box || 0);
        return (b.wrongTimes || 0) - (a.wrongTimes || 0);
      })
      .map(e => e.stem);
    const wrongOk = JSON.stringify(gotWrong) === JSON.stringify(expWrong);
    Store.data.wrongBook['15043'] = {}; Store.save();
    // year+yearExamMode：原卷题集与顺序逐元素相等
    const yid = Object.keys(YEAR_BANK_EXT['15043']).find(id => /^\d{4}-\d{1,2}$/.test(id));
    App.currentNode = { course: '15043', type: 'year', id: yid };
    App.yearExamMode = true;
    startQuiz();
    const gotYear = App.currentQuiz.questions.map(q => q.stem);
    const expYear = (YEAR_BANK_EXT['15043'][yid] || []).map(q => q.stem);
    App.currentQuiz = null;
    App.yearExamMode = false;
    const yearOk = JSON.stringify(gotYear) === JSON.stringify(expYear);
    return { wrongOk, yearOk };
  });
  console.log('W146 raw:', JSON.stringify(w146));
  checks.W146_modeGuards = w146.wrongOk === true && w146.yearOk === true;

  // W147（v3.58.0）：year 练习模式（yearExamMode=false）零加权——原卷顺序逐元素相等。
  // 此前 normal 分支对年份卷套 weightedOrder，而 qWeight 按题干指纹查 FREQ_INDEX、与节点无关，
  // 年份卷题干与主库 100% 重叠 ⇒ 原卷顺序被非均匀重排（违反「wrong/sweep/year 原卷不加权」契约）。
  // 样本选「含频次≥2 题干的年份卷」，保证若回归（重新加权）本检查必红。
  const w147 = await page.evaluate(() => {
    const yids = Object.keys(YEAR_BANK_EXT['15043'] || {}).filter(id => /^\d{4}-\d{1,2}$/.test(id));
    const yid = yids.find(id => (YEAR_BANK_EXT['15043'][id] || []).some(q => qWeight('15043', q) > 1));
    if (!yid) return 'no-weighted-year-paper';
    App.currentCourse = '15043';
    App.currentNode = { course: '15043', type: 'year', id: yid };
    App.yearExamMode = false;   // 练习模式（非整卷）——正是此前被加权穿透的分支
    startQuiz();
    const got = App.currentQuiz.questions.map(q => q.stem);
    const exp = (YEAR_BANK_EXT['15043'][yid] || []).map(q => q.stem);
    App.currentQuiz = null;
    const weighted = (YEAR_BANK_EXT['15043'][yid] || []).filter(q => qWeight('15043', q) > 1).length;
    return { same: JSON.stringify(got) === JSON.stringify(exp), weighted, yid };
  });
  console.log('W147 raw:', JSON.stringify(w147));
  checks.W147_yearPracticeRaw = w147.same === true && w147.weighted >= 1;

  // W148（v3.58.0）：predictScore/riskBoard 弱项 与 recordNodeAnswer 三层写入的读写契约——
  // 经**真实写入函数**造数。此前 W18/W31/W32/W35 的两层假形状恰好匹配「只剥两层」的错误读取，
  // 假绿掩盖了「预计卷面分单选半区恒数据不足」；本检查钉死写入形状，再犯即红。
  const w148 = await page.evaluate(() => {
    const snap = JSON.stringify(Store.data.nodeStats);
    try {
      const nid = KNOWLEDGE_TREE['15043'].map(n => n.id).find(id => (BANK['15043'].knowledge[id] || []).length);
      Store.data.nodeStats['15043'] = {};
      Store.recordNodeAnswer('15043', 'knowledge', nid, true);
      Store.recordNodeAnswer('15043', 'knowledge', nid, true);
      Store.recordNodeAnswer('15043', 'knowledge', nid, true);
      Store.recordNodeAnswer('15043', 'knowledge', nid, false);
      const p = predictScore('15043');
      // ⚠️ v3.81.0：日期基于 EXAM_DAY 动态计算（硬编码日期会随考期翻转而失去语义）
      const _ed = window.EXAM_DAY || [2027, 4, 10];
      const wk = riskBoard(new Date(_ed[0], _ed[1] - 1, _ed[2] - 150)).find(r => r.cid === '15043').weakNodes;
      return { mcAcc: p.mcAcc, mc: p.mc, weakOk: wk.length > 0 && wk[0].id === nid && wk[0].acc === 75 };
    } finally {
      Store.data.nodeStats = JSON.parse(snap); Store.save();
    }
  });
  console.log('W148 raw:', JSON.stringify(w148));
  checks.W148_predictShape = w148.mcAcc === 75 && w148.mc === 38 && w148.weakOk === true;

  // W149（v3.58.0）：kindAccuracy 与 recordAnswer 两层写入的读写契约——经真实写入函数造数。
  // 此前 W139 的单层假形状掩盖了「认知对比区块在真实数据下从未渲染」。
  const w149 = await page.evaluate(() => {
    const snap = JSON.stringify(Store.data.qStats);
    try {
      Store.data.qStats = {};
      const q = Object.values(BANK['15043'].knowledge).flat().find(x => x.kind === 'recall');
      if (!q) return 'no-recall-sample';
      for (let i = 0; i < 4; i++) Store.recordAnswer('15043', q, true);
      Store.recordAnswer('15043', q, false);
      const ka = kindAccuracy();
      return { recall: ka.recall, recallN: ka.recallN };
    } finally {
      Store.data.qStats = JSON.parse(snap); Store.save();
    }
  });
  console.log('W149 raw:', JSON.stringify(w149));
  checks.W149_kindShape = w149.recall === '80%' && w149.recallN === 5;

};
