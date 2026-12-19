/**
 * 时习 · 主观题自动评分引擎专项回归套件（v4.0 · B3 批 · W-C 新题型 · C1 主观题自动评分）
 *
 * 覆盖 src/js/28-essay-scoring.js 的 scoreEssayByKeywords()：
 *   A. 全中      ⇒ score=3、hits 数量 = 要点数、covered=true
 *   B. 部分命中  ⇒ score=2（恰好 50% 命中）
 *   C. 少量命中  ⇒ score=1
 *   D. 全不命中  ⇒ score=0 且 covered=false（**不给分**）
 *   E. keywords 缺失 / 空数组 ⇒ score=0、covered=false（34 题无采分点的兜底）
 *   F. userText 为空 / 非字符串 ⇒ score=0、covered=false
 *   G. 确定性    ⇒ 同一输入调用两次结果完全相同
 *   H. 可区分    ⇒ 命中要点数不同 ⇒ 分数不同（防止「恒给同一分」的假实现）
 *   I. 归一化    ⇒ 答案里要点前后带标点 / 空格 ⇒ 仍命中
 *   J. 老题零影响 ⇒ 本批只交付纯函数，不改任何既有文件 ⇒ 应用行为不变
 *
 * 【与既有套件的关系】
 *   沿用 tests/event-log-test.js 的范式：require('./common').launchApp() 打开**真实
 *   index.html**，断言在 page.evaluate() 里跑在真实应用上下文中（不另造加载方式）。
 *
 * ⚠️ **引擎的加载方式（与 event-log-test.js 完全同款）**：
 *   src/js/28-essay-scoring.js 尚未（或尚未）收录进 src/manifest.json（manifest 由主会话
 *   在 B4 批接线时维护）⇒ 构建产物 index.html 里**暂时还没有**这份引擎。
 *   ⇒ 套件**读 src/ 真相源**（fs.readFileSync）并用 new Function 注入到**隔离作用域**
 *     （window.__SHIXI_ES），**不依赖构建产物里那份**（构建产物是快照 ⇒ src 改了没重建时
 *     套件会测到旧实现，这个坑 event-log-test.js 已经踩过）。
 *   ⇒ 若日后 manifest 收录了它，注入的仍是 src/ 真相源 ⇒ 断言不依赖构建时序。
 *   ⇒ 隔离作用域还有一个额外好处：页面里若已有同名顶层声明（未来 manifest 收录后），
 *     注入不会抛「Identifier has already been declared」SyntaxError 污染整页。
 *
 * 【断言纪律】
 *   ① **不依赖真实时钟与随机数**：引擎是纯函数，套件也不读 Date.now()。
 *   ② **期望值必须是手写常量**：所有期望的 score / hits / total 都直接写死，
 *      **绝不**调用被测函数算期望（防假绿）。例如「部分命中 ⇒ 2」里的 2 是常量。
 *   ③ 首跑可能因「主会话尚未接线」而红 ⇒ **不允许**为了变绿去改 src/js/16-view-essay.js
 *      或任何其它既有文件；本套件只读 src/js/28-essay-scoring.js。
 *
 * 【变异验证入口】
 *   设 SHIXI_ESSAY_SCORING_SRC=<变体文件路径> 即用变体引擎跑本套件（默认用 src/ 真相源）。
 *   ⇒ 「怎么变异才能让它红」可被机器复现，不必手工改仓库文件。
 *
 * 【变异验证】（每条关键断言下方注明「怎么变异才能让它红」）
 *   A 全中   → 变异：把 band 的 0.99 阈值改成 1.01（或 hits 判定恒 false）⇒ A1/A2 红。
 *   B 部分   → 变异：把 0.50 阈值改成 0.60 ⇒ B1 红（2/4 = 0.5 掉到 1 档）。
 *   C 少量   → 变异：把命中数 > 0 的判定写成恒 2 ⇒ C1 红。
 *   D 全不中 → 变异：让 score = 0 时 covered 仍返回 true ⇒ D2 红。
 *   E 无要点 → 变异：keywords 为空时仍走命中循环并 score=1 ⇒ E1 红。
 *   F 空答案 → 变异：空 userText 也返回 score=1 ⇒ F1 红。
 *   G 确定性 → 变异：在引擎里掺入 Math.random() / Date.now()（如命中里插随机项）⇒ G1 红。
 *   H 可区分 → 变异：score 恒返回 2 ⇒ H1 红。
 *   I 归一化 → 变异：归一化时不剥标点/空格 ⇒ I1/I2 红。
 *   J 老题   → 变异：引擎里写 document/localStorage/Store 等副作用 ⇒ J2 红。
 */
const fs = require('fs');
const path = require('path');
const { launchApp } = require('./common');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 引擎源路径：默认用 src/ 真相源；可用环境变量 SHIXI_ESSAY_SCORING_SRC 指向**变体副本**，
//   用于变异验证（证明各断言不是恒真）——变体跑挂在临时目录，不动仓库里的真文件。
const ENGINE_PATH = process.env.SHIXI_ESSAY_SCORING_SRC
  ? path.resolve(process.env.SHIXI_ESSAY_SCORING_SRC)
  : path.join(__dirname, '..', 'src', 'js', '28-essay-scoring.js');

// 测试夹具：一道 4 要点的主观题（要点取自题库真实风格：新时代主要矛盾）。
const FIXTURE_ESSAY = {
  id: 'e-test-1',
  type: 'essay',
  nodeId: 'new-era',
  stem: '简述新时代我国社会主要矛盾的变化。',
  keywords: ['美好生活', '不平衡', '不充分', '初级阶段'],
  answer: '人民美好生活需要日益广泛……发展不平衡不充分……社会主义初级阶段。'
};

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ---- 注入 src/ 真相源（隔离作用域）----
  // 与 tests/event-log-test.js 同款手法：读 src/ 文件源码 → new Function 注入 →
  // 挂到 window.__SHIXI_ES ⇒ 不依赖构建产物、不污染页面全局。
  const engineSrc = fs.readFileSync(ENGINE_PATH, 'utf8');
  const injected = await page.evaluate((src) => {
    let threw = null;
    try {
      (new Function(src + ';window.__SHIXI_ES = scoreEssayByKeywords;'))();
    } catch (e) {
      threw = String((e && e.message) || e);
    }
    return { threw, ready: typeof window.__SHIXI_ES === 'function' };
  }, engineSrc);
  check('A0 引擎可用（注入 src/ 真相源到隔离作用域）',
    injected.ready === true && injected.threw === null,
    JSON.stringify(injected));
  if (!injected.ready) {
    console.log('\n主观题自动评分测试: FAIL（引擎不可用，后续断言无法执行）');
    await browser.close();
    process.exit(1);
  }

  // ============ A. 全中 ⇒ score=3 ============
  // 变异让它红：band 里 0.99 阈值改成 1.01 ⇒ A1 红（4/4 = 1 掉到 2 档）。
  const a = await page.evaluate((essay) => {
    const f = window.__SHIXI_ES;
    // 答案覆盖全部 4 个要点（顺序打乱 ⇒ 证明判定与出现顺序无关）。
    const text = '我国仍处于社会主义初级阶段，人民对美好生活的需要更高，同时发展不平衡不充分。';
    const r = f(essay, text);
    return { score: r.score, hits: r.hits, hitCount: r.hits.length, total: r.total, covered: r.covered };
  }, FIXTURE_ESSAY);
  check('A1 全中 ⇒ score = 3', a.score === 3, JSON.stringify(a));
  check('A2 全中 ⇒ hits 数量 = 要点数（4）且 total = 4', a.hitCount === 4 && a.total === 4, JSON.stringify(a));
  check('A3 全中 ⇒ covered = true', a.covered === true, JSON.stringify(a));
  check('A4 hits 为要点原文且按 essay.keywords 顺序',
    JSON.stringify(a.hits) === JSON.stringify(['美好生活', '不平衡', '不充分', '初级阶段']),
    JSON.stringify(a.hits));

  // ============ B. 部分命中 ⇒ score=2（恰好 50%）============
  // 变异让它红：0.50 阈值改成 0.60 ⇒ B1 红（2/4 = 0.5 掉到 1 档）。
  const b = await page.evaluate((essay) => {
    const f = window.__SHIXI_ES;
    // 只写 2 个要点 ⇒ 命中率 = 2/4 = 0.50（恰好落在 ≥0.5 那一档）。
    // ⚠️ 文本里必须**字面**出现「不平衡」（写「不够平衡」就只命中 1 个要点 ⇒ 假红）。
    const text = '人民对美好生活的需要日益增长，但发展仍不平衡。';
    const r = f(essay, text);
    return { score: r.score, hitCount: r.hits.length, total: r.total, covered: r.covered };
  }, FIXTURE_ESSAY);
  check('B1 部分命中（2/4 = 50%）⇒ score = 2', b.score === 2, JSON.stringify(b));
  check('B2 部分命中 ⇒ 命中数 2、total 4、covered = true',
    b.hitCount === 2 && b.total === 4 && b.covered === true, JSON.stringify(b));

  // ============ C. 少量命中 ⇒ score=1 ============
  // 变异让它红：命中数 > 0 的判定写成恒 2（或 band 末档返回 2）⇒ C1 红。
  const c = await page.evaluate((essay) => {
    const f = window.__SHIXI_ES;
    // 只写 1 个要点 ⇒ 命中率 = 1/4 = 0.25 ⇒ 落「框架」档。
    const text = '关键是要满足人民对美好生活的需要。';
    const r = f(essay, text);
    return { score: r.score, hitCount: r.hits.length, covered: r.covered };
  }, FIXTURE_ESSAY);
  check('C1 少量命中（1/4 = 25%）⇒ score = 1', c.score === 1, JSON.stringify(c));
  check('C2 少量命中 ⇒ 命中数 1、covered = true', c.hitCount === 1 && c.covered === true, JSON.stringify(c));

  // ============ D. 全不命中 ⇒ score=0 且不给分 ============
  // 变异让它红：score = 0 时 covered 仍返回 true ⇒ D2 红。
  const d = await page.evaluate((essay) => {
    const f = window.__SHIXI_ES;
    const r = f(essay, '这段话和采分点完全没有关系，讲的是别的内容。');
    return { score: r.score, hits: r.hits, hitCount: r.hits.length, covered: r.covered };
  }, FIXTURE_ESSAY);
  check('D1 全不命中 ⇒ score = 0', d.score === 0, JSON.stringify(d));
  check('D2 全不命中 ⇒ covered = false（不给分，调用方保留用户自评）',
    d.covered === false, JSON.stringify(d));
  check('D3 全不命中 ⇒ hits 为空数组', Array.isArray(d.hits) && d.hitCount === 0, JSON.stringify(d));

  // ============ E. keywords 缺失 / 空数组 ⇒ 不给分 ============
  // 变异让它红：keywords 为空时仍走命中循环并给 score=1 ⇒ E1 红。
  const e = await page.evaluate(() => {
    const f = window.__SHIXI_ES;
    const noKw = { id: 'e-test-2', type: 'short', stem: '没有采分点的题', answer: '略' };
    const emptyKw = { id: 'e-test-3', type: 'short', stem: '采分点为空', keywords: [], answer: '略' };
    const r1 = f(noKw, '随便写点什么');
    const r2 = f(emptyKw, '随便写点什么');
    let threw = null;
    let r3 = null;
    try { r3 = f(null, '随便写点什么'); } catch (err) { threw = String((err && err.message) || err); }
    return {
      r1: { score: r1.score, total: r1.total, covered: r1.covered, hitCount: r1.hits.length },
      r2: { score: r2.score, total: r2.total, covered: r2.covered, hitCount: r2.hits.length },
      nullThrew: threw, nullScore: r3 ? r3.score : null, nullCovered: r3 ? r3.covered : null
    };
  });
  check('E1 keywords 缺失 ⇒ score=0 / covered=false / total=0（34 题无采分点的兜底）',
    e.r1.score === 0 && e.r1.covered === false && e.r1.total === 0 && e.r1.hitCount === 0,
    JSON.stringify(e.r1));
  check('E2 keywords 为空数组 ⇒ score=0 / covered=false / total=0',
    e.r2.score === 0 && e.r2.covered === false && e.r2.total === 0 && e.r2.hitCount === 0,
    JSON.stringify(e.r2));
  check('E3 essay 为 null ⇒ 不抛异常且不给分',
    e.nullThrew === null && e.nullScore === 0 && e.nullCovered === false, JSON.stringify(e));

  // ============ F. userText 为空 / 非字符串 ⇒ 不给分 ============
  // 变异让它红：空 userText 也返回 score=1（或对非字符串不判类型）⇒ F1/F3 红。
  const f = await page.evaluate((essay) => {
    const s = window.__SHIXI_ES;
    const out = {};
    out.empty = s(essay, '');
    out.space = s(essay, '   \n\t  ');
    out.punctOnly = s(essay, '，。！？');
    let threw = null, num = null;
    try { num = s(essay, 12345); } catch (err) { threw = String((err && err.message) || err); }
    out.numThrew = threw;
    out.num = num;
    let threw2 = null, undef = null;
    try { undef = s(essay, undefined); } catch (err) { threw2 = String((err && err.message) || err); }
    out.undefThrew = threw2;
    out.undef = undef;
    return {
      empty: { score: out.empty.score, covered: out.empty.covered, total: out.empty.total },
      space: { score: out.space.score, covered: out.space.covered },
      punctOnly: { score: out.punctOnly.score, covered: out.punctOnly.covered },
      numThrew: out.numThrew, num: out.num ? { score: out.num.score, covered: out.num.covered } : null,
      undefThrew: out.undefThrew, undef: out.undef ? { score: out.undef.score, covered: out.undef.covered } : null
    };
  }, FIXTURE_ESSAY);
  check('F1 userText 为空串 ⇒ score=0 / covered=false',
    f.empty.score === 0 && f.empty.covered === false && f.empty.total === 0, JSON.stringify(f.empty));
  check('F2 userText 只有空白 ⇒ score=0 / covered=false',
    f.space.score === 0 && f.space.covered === false, JSON.stringify(f.space));
  check('F3 userText 只有标点 ⇒ score=0 / covered=false',
    f.punctOnly.score === 0 && f.punctOnly.covered === false, JSON.stringify(f.punctOnly));
  check('F4 userText 为非字符串（数字 / undefined）⇒ 不抛异常且不给分',
    f.numThrew === null && f.undefThrew === null &&
    f.num.score === 0 && f.num.covered === false &&
    f.undef.score === 0 && f.undef.covered === false,
    JSON.stringify({ num: f.num, undef: f.undef, numThrew: f.numThrew, undefThrew: f.undefThrew }));

  // ============ G. 确定性 ============
  // 变异让它红：引擎里掺入 Math.random() / Date.now() ⇒ G1 红。
  const g = await page.evaluate((essay) => {
    const s = window.__SHIXI_ES;
    const text = '人民对美好生活的需要更高，发展不平衡不充分，仍在初级阶段。';
    const r1 = s(essay, text);
    const r2 = s(essay, text);
    return {
      same: JSON.stringify(r1) === JSON.stringify(r2),
      sameScore: r1.score === r2.score,
      sameHits: JSON.stringify(r1.hits) === JSON.stringify(r2.hits),
      // 再取一份「同样输入」的全新夹具对象 ⇒ 结构性结果也必须一致
      clone: JSON.stringify(s({ id: 'x', keywords: essay.keywords.slice() }, text)) === JSON.stringify(r1)
    };
  }, FIXTURE_ESSAY);
  check('G1 同一输入调用两次 ⇒ 结果完全相同（确定性）',
    g.same === true && g.sameScore === true && g.sameHits === true, JSON.stringify(g));
  check('G2 同要点、不同 essay 对象 ⇒ 结果结构一致（不依赖 essay 其它字段）',
    g.clone === true, JSON.stringify(g));

  // ============ H. 可区分（防「恒给同一分」的假实现）============
  // 变异让它红：score 恒返回 2（或恒返回 1）⇒ H1 红。
  const h = await page.evaluate((essay) => {
    const s = window.__SHIXI_ES;
    const texts = [
      '完全无关的内容。',                                             // 0 命中
      '关键是要满足人民对美好生活的需要。',                          // 1 命中
      '人民对美好生活的需要日益增长，但发展仍不平衡。',            // 2 命中
      '人民对美好生活的需要更高，发展不平衡不充分，仍在初级阶段。'    // 4 命中
    ];
    const scores = texts.map(t => s(essay, t).score);
    const uniq = Array.from(new Set(scores)).sort();
    return { scores: scores, uniq: uniq };
  }, FIXTURE_ESSAY);
  check('H1 命中数不同 ⇒ 分数不同（0/1/2/4 命中 ⇒ 0/1/2/3）',
    JSON.stringify(h.scores) === JSON.stringify([0, 1, 2, 3]), JSON.stringify(h.scores));
  check('H2 四个档位互不相同（无重复分）', h.uniq.length === 4, JSON.stringify(h.uniq));

  // ============ I. 归一化（标点 / 空白）============
  // 变异让它红：归一化时不剥标点或空白 ⇒ I1/I2 红。
  const i = await page.evaluate((essay) => {
    const s = window.__SHIXI_ES;
    // 要点前后带标点与空格 ⇒ 仍应命中
    const r1 = s(essay, '这是开头，美好生活 ，这是结尾。');
    // 要点内部被空白拆开 ⇒ 剥空白后仍应命中
    const r2 = s(essay, '我国处于社会主 义初级阶段阶段。');
    // 要点被换行/制表分隔 ⇒ 仍应命中
    const r3 = s(essay, '发展\n不\t充分。');
    // 未命中项不因标点被误判为命中（答案里只有「不平衡」三个字不含「不充分」）
    const r4 = s(essay, '发展不平衡。');
    return {
      r1: { score: r1.score, hits: r1.hits },
      r2: { score: r2.score, hits: r2.hits },
      r3: { score: r3.score, hits: r3.hits },
      r4: { score: r4.score, hits: r4.hits }
    };
  }, FIXTURE_ESSAY);
  check('I1 要点前后带标点/空格 ⇒ 仍命中',
    i.r1.hits.indexOf('美好生活') >= 0, JSON.stringify(i.r1));
  check('I2 要点内部被空白拆开 ⇒ 剥空白后仍命中',
    i.r2.hits.indexOf('初级阶段') >= 0, JSON.stringify(i.r2));
  check('I3 要点被换行/制表分隔 ⇒ 仍命中',
    i.r3.hits.indexOf('不充分') >= 0, JSON.stringify(i.r3));
  check('I4 只有「不平衡」时不得误命中「不充分」',
    i.r4.hits.length === 1 && i.r4.hits[0] === '不平衡', JSON.stringify(i.r4));

  // ---- I5–I8：归一化必须**两侧都做**（要点自带标点/空格/大小写）----
  // 变异让它红：归一化只做答案侧（要点侧不剥）⇒ I5/I6 红；不转小写 ⇒ I7 红。
  const i2 = await page.evaluate(() => {
    const s = window.__SHIXI_ES;
    // 要点自带标点：答案写成「半殖民地半封建」也应命中要点「半殖民地,半封建」
    const essPunct = { id: 'e-n1', keywords: ['半殖民地,半封建'] };
    const rPunct = s(essPunct, '鸦片战争后中国沦为半殖民地半封建社会。');
    // 要点自带空格：答案写成「城乡统筹」也应命中要点「城乡 统筹」
    const essSpace = { id: 'e-n2', keywords: ['城乡 统筹'] };
    const rSpace = s(essSpace, '要推动城乡统筹发展。');
    // 大小写：要点 'GDP' 应命中答案里的 'gdp'
    const essCase = { id: 'e-n3', keywords: ['GDP'] };
    const rCase = s(essCase, '经济 gdp 保持增长。');
    // 全角括号等标点：要点「改革开放（1978）」→ 答案里写成「改革开放1978」应命中
    const essBracket = { id: 'e-n4', keywords: ['改革开放（1978）'] };
    const rBracket = s(essBracket, '从改革开放1978年开始。');
    return {
      punct: { score: rPunct.score, hits: rPunct.hits },
      space: { score: rSpace.score, hits: rSpace.hits },
      cse: { score: rCase.score, hits: rCase.hits },
      bracket: { score: rBracket.score, hits: rBracket.hits }
    };
  });
  check('I5 要点自带标点（半殖民地,半封建）⇒ 答案写「半殖民地半封建」仍命中',
    i2.punct.hits.length === 1 && i2.punct.score === 3, JSON.stringify(i2.punct));
  check('I6 要点自带空格（城乡 统筹）⇒ 答案写「城乡统筹」仍命中',
    i2.space.hits.length === 1 && i2.space.score === 3, JSON.stringify(i2.space));
  check('I7 大小写：要点「GDP」⇒ 答案写「gdp」仍命中（归一化含转小写）',
    i2.cse.hits.length === 1 && i2.cse.score === 3, JSON.stringify(i2.cse));
  check('I8 全角括号（改革开放（1978））⇒ 答案写「改革开放1978」仍命中',
    i2.bracket.hits.length === 1 && i2.bracket.score === 3, JSON.stringify(i2.bracket));

  // ============ J. 老题零影响 ============
  // 变异让它红：引擎里写 document / localStorage / Store 等副作用 ⇒ J2 红；
  //             或引擎被塞进 index.html 且改变了渲染 ⇒ J3 红（由主会话的门禁兜）。
  const j = await page.evaluate((src) => {
    // J2：引擎源码里不得出现 DOM / 存储 / 全局状态副作用（纯函数 ⇒ 加它不会改变应用行为）。
    // ⚠️ 先剥掉注释再扫：注释里出现「localStorage」等词只是**说明**，不是副作用
    //    （否则引擎文档写一句「不读写 localStorage」就被误判红）。
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
      .replace(/\/\/[^\n]*/g, '');           // 行注释
    const banned = ['document.', 'localStorage', 'sessionStorage', 'Store.', 'App.', 'fetch(', 'XMLHttpRequest'];
    const hitBanned = banned.filter(b => code.indexOf(b) >= 0);
    return { hitBanned: hitBanned, srcLen: src.length };
  }, engineSrc);
  // ============ K. 与既有 coverageCheck 同源的口径（v4.0 · B3 收口时统一）============
  // ⚠️ 主会话把引擎口径对齐到既有 coverageCheck（src/js/15-view-settle.js:367-377，v3.14.0 采分点自查）：
  //   ① 阈值 ≥0.8 高分档 / ≥0.5 中档 / 其余低档（原先 0.99）；
  //   ② **单字要点不进分母**（归一化后长度 < 2 一律不算有效采分点）。
  //   ⇒ 理由：项目内「采分点命中率」只能有一套口径，否则 UI 上两处分数会打架。
  // 变异让它红：把 band 的 0.80 阈值改成 0.81 ⇒ K2 红；把单字过滤去掉 ⇒ K1 红。
  const k = await page.evaluate(() => {
    const f = window.__SHIXI_ES;
    // ① 单字要点（「的」）不进分母 ⇒ total 应为 2 而不是 3
    const essSingle = { id: 'e-k1', type: 'essay', keywords: ['的', '美好生活', '不平衡'] };
    const r1 = f(essSingle, '人民对美好生活的需要更高，发展不平衡。');
    // ② 阈值边界：5 个要点命中 4 个 = 0.8 ⇒ 高分档(3)；命中 3 个 = 0.6 ⇒ 中档(2)
    const ess5 = { id: 'e-k2', type: 'essay', keywords: ['要点一', '要点二', '要点三', '要点四', '要点五'] };
    const r2 = f(ess5, '答出了要点一要点二要点三要点四。');
    const r3 = f(ess5, '答出了要点一要点二要点三。');
    return {
      singleTotal: r1.total, singleHit: r1.hits.length, singleScore: r1.score, singleCovered: r1.covered,
      fourOfFive: r2.score, threeOfFive: r3.score
    };
  });
  check('K1 单字要点不进分母（与既有 coverageCheck 同源）：total=2、命中 2 ⇒ score 3',
    k.singleTotal === 2 && k.singleHit === 2 && k.singleScore === 3 && k.singleCovered === true, JSON.stringify(k));
  check('K2 阈值对齐既有 coverageCheck：5 个要点命中 4 个（0.8）⇒ 高分档 3',
    k.fourOfFive === 3, JSON.stringify(k));
  check('K3 阈值下沿：5 个要点命中 3 个（0.6）⇒ 中档 2',
    k.threeOfFive === 2, JSON.stringify(k));

  check('J1 引擎是纯函数（源码里无 DOM / 存储 / 全局状态副作用）',
    j.hitBanned.length === 0, JSON.stringify(j));
  // J3：老题零影响的**结构性**说明——本批只新增两个文件，未改任何既有文件。
  //   这里断言的是「引擎文件本身不改题对象、不改全局」，真正的「既有文件未被改动」
  //   由主会话的 git diff 门禁兜底；套件不跑应用流程（题目明确要求不要真跑应用）。
  const j3 = await page.evaluate((essay) => {
    const before = JSON.stringify(essay);
    window.__SHIXI_ES(essay, '美好生活，不平衡，不充分，初级阶段');
    return { unchanged: before === JSON.stringify(essay) };
  }, FIXTURE_ESSAY);
  check('J2 引擎不修改传入的 essay 对象（老题数据结构不变）',
    j3.unchanged === true, JSON.stringify(j3));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n主观题自动评分测试: ' + (bad.length ? 'FAIL' : 'PASS') + '（共 ' + results.length + ' 项，失败 ' + bad.length + ' 项）');
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('主观题自动评分测试崩溃:', e); process.exit(1); });
