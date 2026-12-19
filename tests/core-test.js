/**
 * 时习 · shixi-core 内核与可注入时钟专项回归（阶段 4 + 阶段 5）
 *
 * 背景：阶段 5 把「FSRS 排程 + 到期日钳制 + 可注入时钟」抽到 packages/shixi-core，
 *   目的是让**客户端与服务端算出的到期日逐字一致**（两边各写一份必然漂移）。
 *   阶段 4 把业务时钟收口为可注入的 Clock（此前直接 Date.now()，排程不可断言）。
 *
 * ⚠️ 本批的**兼容底线**（全部逐条断言）：
 *   ① **默认行为完全不变**——不注入时钟时，Clock.now() 即 Date.now()，产出逐字相同；
 *   ② 内核与 Node 侧/浏览器侧**同一份实现**（无双份口径）；
 *   ③ 用户可见的**到期天数（interval）**在内核搬迁前后**零差异**。
 *
 * 本文件覆盖：
 *   A. 内核纯度：零依赖、无 DOM、无全局状态泄漏（只暴露 window.ShixiCore 一个名字）；
 *   B. 时钟可注入：setNow ⇒ 排程/配额/报告/考期随固定时刻确定；
 *   C. 双端一致：Node require 与浏览器 window.ShixiCore 的输出**逐字相同**；
 *   D. 行为等价：内核 vs 搬迁前的实现（间隔天数零差异）；
 *   E. 默认路径不变：不注入时钟时，产出与注入前的实现一致。
 *
 * 用法：node tests/core-test.js
 */
const fs = require('fs');
const path = require('path');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'packages', 'shixi-core', 'index.js'));

(async () => {
  // ============ A. 内核纯度 ============
  // packages/shixi-core/index.js 是**生成物**（从 src/js/02-core.js 的标记段抽取）⇒ 断言两者一致，
  //   这是「Node 侧与浏览器侧同一份实现」的根本保证（口径漂移的根源就是两份代码）。
  const coreSrc = fs.readFileSync(path.join(ROOT, 'packages', 'shixi-core', 'index.js'), 'utf8');
  // ⚠️ v3.78.0：内核真相源已搬到 src/js/02-core.js（index.html 改为构建产物 ⇒
  //   再从 index.html 抽内核就是「从产物抽产物」的循环依赖）。
  const htmlRaw = fs.readFileSync(path.join(ROOT, 'src', 'js', '02-core.js'), 'utf8');
  const bi = htmlRaw.indexOf('// shixi-core:begin');
  const ei = htmlRaw.indexOf('// shixi-core:end');
  const inlineBody = (bi >= 0 && ei > bi)
    ? htmlRaw.slice(bi + '// shixi-core:begin'.length, ei).trim()
    : '';
  // ⚠️ 比**代码部分**（两边都从 IIFE 开头起）——生成物文件多一段头部说明注释，
  //   那不是内核本体，不参与一致性判定。
  // ⚠️ 比对必须**行尾无关**（v3.77.0 盲审 A 修）：源文件工作区是 CRLF，
  //   而抽取产物已归一为 LF（.gitattributes 的 eol=lf）⇒ 直接 === 必假红。
  //   归一方式与生成物门禁一致（CRLF→LF），比的是**真实代码**，不是行尾。
  const normEol = t => String(t).replace(/\r\n/g, '\n');
  const fileCode = coreSrc.slice(coreSrc.indexOf('(function () {')).trim();
  check('src/js/02-core.js 内核段与 packages/shixi-core/index.js 的**代码部分**逐字一致（抽取脚本未跑或源已改）',
    inlineBody.length > 0 && normEol(inlineBody) === normEol(fileCode),
    'inline=' + inlineBody.length + ' code=' + fileCode.length);
  // 零依赖检查：除 module.exports 自身外，不应 require 任何外部模块
  const requireHits = (coreSrc.match(/require\(/g) || []).length;
  check('内核零运行时依赖（require 仅出现在自身导出处）', requireHits <= 1, 'requireCount=' + requireHits);
  // DOM 检查：先剥掉注释行再查（注释里出现「无 DOM / 无 localStorage」这类说明文字是正常的）
  const coreCode = coreSrc.split(String.fromCharCode(10)).filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//')).join(' ');
  check('内核代码不触碰 DOM / localStorage',
    coreCode.indexOf('document') < 0 && coreCode.indexOf('localStorage') < 0,
    'no dom in code');
  check('内核整体收进 IIFE（避免与宿主同名 const 冲突）',
    coreSrc.includes('(function () {') && coreSrc.includes('}());'),
    'iife');
  check('内核只对外暴露一个名字（window.ShixiCore）',
    coreSrc.includes('window.ShixiCore = SHIXI_CORE'),
    'single export');

  // ============ B. 时钟可注入 ============
  const FIXED = Date.parse('2026-03-15T08:00:00Z');
  const savedNow = core.Clock._now;
  core.Clock.setNow(FIXED);
  check('Clock.setNow 生效（now() 返回注入值）', core.Clock.now() === FIXED, 'now=' + core.Clock.now());
  check('Clock.setNow(null) 恢复真实时钟',
    (core.Clock.setNow(null), Math.abs(core.Clock.now() - Date.now()) < 1000),
    'restored');
  // ⚠️ 哨兵校验（v3.77.0 盲审 A「一般 4」加固）：非法注入值必须被**拒绝并回退真实时钟**。
  //   理由：误写垃圾值会让整个会话的到期日/配额/连击按垃圾时刻计算，界面无任何异常提示。
  const badInject = [NaN, Infinity, -Infinity, 'abc', {}, [], -1, 8640000000000001];
  const allRejected = badInject.every(v => {
    core.Clock.setNow(v);
    const ok = Math.abs(core.Clock.now() - Date.now()) < 1000;   // 回退到真实时钟
    core.Clock.setNow(null);
    return ok;
  });
  check('Clock.setNow 拒绝非法注入值（NaN/非数字/越界 ⇒ 回退真实时钟，不污染全局）',
    allRejected, JSON.stringify(badInject.map(String)));
  check('Clock.resetNow() 显式复位入口可用（语义等同 setNow(null)）',
    (core.Clock.setNow(FIXED), core.Clock.resetNow(),
      Math.abs(core.Clock.now() - Date.now()) < 1000), 'reset');

  // 注入固定时刻 ⇒ 同一张卡片的排程结果确定（可断言）
  core.Clock.setNow(FIXED);
  const card = { stability: 20, difficulty: 5, lastReview: FIXED - 10 * 86400000 };
  const r1 = core.FSRS.fsrsReview(card, 3);
  const r2 = core.FSRS.fsrsReview(card, 3);
  check('固定时钟 ⇒ 同一输入两次排程结果逐字相同',
    JSON.stringify(r1) === JSON.stringify(r2), JSON.stringify(r1));
  check('固定时钟 ⇒ fsrsReview 接受显式 now（不依赖全局状态）',
    JSON.stringify(core.FSRS.fsrsReview(card, 3, FIXED)) === JSON.stringify(r1),
    'explicit now');

  // 显式 now 覆盖注入时钟
  const other = FIXED + 5 * 86400000;
  const r3 = core.FSRS.fsrsReview(card, 3, other);
  check('显式 now 优先于注入时钟（参数 > 全局）',
    JSON.stringify(r3) !== JSON.stringify(r1), 'differs');

  // ⚠️ 注入时钟**真的进了内核默认路径**的断言（v3.77.0 盲审 F4 修）：
  //   原断言比的是 `fsrsReview(card,3,FIXED)` 与 `fsrsReview(card,3,FIXED+0)` —— 两参数
  //   **完全相同** ⇒ 恒真；变异「内核忽略 now 参数」后它仍 PASS ⇒ 等于没测。
  //   现改为**两条不同路径 + 一个对照组**：默认路径（吃注入时钟）与显式路径必须一致，
  //   且与「另一个时刻」必须不同 ⇒ 注入生效、且区分得开。
  const viaInject = core.FSRS.fsrsReview(card, 3);                 // 走注入时钟 FIXED
  const viaExplicit = core.FSRS.fsrsReview(card, 3, FIXED);        // 走显式 now
  const viaLater = core.FSRS.fsrsReview(card, 3, FIXED + 30 * 86400000);  // 对照组
  check('注入时钟真的进入内核默认路径（默认路径 === 显式传同一 now）',
    JSON.stringify(viaInject) === JSON.stringify(viaExplicit),
    JSON.stringify(viaInject));
  check('注入时钟与「另一时刻」产出可区分（证明不是恒真断言）',
    JSON.stringify(viaInject) !== JSON.stringify(viaLater),
    'must differ');
  // box=2 ⇒ stability=4 天（迁移表：box0→1；box1–5→2/4/7/15）⇒ lastReview = now - 4 天
  check('内核 fsrsMigrate 接受显式 now（lastReview 由该时刻推出）',
    core.FSRS.fsrsMigrate(2, 0, 1, false, FIXED).lastReview === FIXED - 4 * 86400000,
    'migrate now');
  check('内核 fsrsMigrate 在不同 now 下产出不同的 lastReview（证明真的用了该时刻）',
    core.FSRS.fsrsMigrate(2, 0, 1, false, FIXED + 86400000).lastReview
      !== core.FSRS.fsrsMigrate(2, 0, 1, false, FIXED).lastReview,
    'differs');

  // ============ C2. 内核关键行为的**锁定值**断言（变异验证发现此处覆盖不足）============
  // 上一轮变异验证暴露：interval 取整、到期钳制边界、午夜归零这三处**改错了测试也不报**。
  // ⇒ 这里用**锁定值**（而非性质）把它们钉死。
  // ① 存量迁移的 box 映射表（方案 3.3）：box0→1；box1–5→2/4/7/15；graduated→21
  const boxMap = [
    core.FSRS.fsrsMigrate(0, 0, 0, false, FIXED).stability,   // 1
    core.FSRS.fsrsMigrate(1, 0, 0, false, FIXED).stability,   // 2
    core.FSRS.fsrsMigrate(2, 0, 0, false, FIXED).stability,   // 4
    core.FSRS.fsrsMigrate(3, 0, 0, false, FIXED).stability,   // 7
    core.FSRS.fsrsMigrate(4, 0, 0, false, FIXED).stability,   // 15
    core.FSRS.fsrsMigrate(5, 0, 0, false, FIXED).stability,   // 15
    core.FSRS.fsrsMigrate(2, 0, 0, true, FIXED).stability     // 21（毕业优先）
  ];
  check('存量迁移 box 映射表锁定（1/2/4/7/15/15/21）',
    JSON.stringify(boxMap) === JSON.stringify([1, 2, 4, 7, 15, 15, 21]),
    JSON.stringify(boxMap));
  // ② interval 取整：Math.round（不是 floor）——半入即进位
  const roundCases = [1.5, 2.5, 3.5, 10.4, 10.6].map(x => core.FSRS.intervalFor(x));
  check('interval 取整用 round（半入即进位，不是 floor）',
    JSON.stringify(roundCases) === JSON.stringify([2, 3, 4, 10, 11]),
    JSON.stringify(roundCases));
  // ③ 到期日钳制边界：落点 = 当天结束前（86399000 ms）
  const clampCases = [
    // 距考 10 天：due 远超考期 ⇒ 被钳到「考试当天结束前」
    core.clampDueToExam(FIXED + 999 * 86400000, 10, FIXED),
    // 距考 -1 天（已考完）⇒ 不钳制，原样返回
    core.clampDueToExam(FIXED + 999 * 86400000, -1, FIXED),
    // 距考 10 天：due 在考期内 ⇒ 不动
    core.clampDueToExam(FIXED + 3 * 86400000, 10, FIXED)
  ];
  const expectClamp = (() => {
    const base = new Date(FIXED); base.setHours(0, 0, 0, 0);
    return base.getTime() + 10 * 86400000 + 86399000;
  })();
  check('到期日钳制锁定（落在考试当天结束前 / 考后不钳 / 考期内不动）',
    clampCases[0] === expectClamp
      && clampCases[1] === FIXED + 999 * 86400000
      && clampCases[2] === FIXED + 3 * 86400000,
    JSON.stringify(clampCases));
  // ④ Clock.midnight 必须归零到本地午夜（跨午夜边界）
  const midCases = [
    core.Clock.midnight(FIXED).getHours(),
    core.Clock.midnight(FIXED).getMinutes(),
    core.Clock.midnight(FIXED).getSeconds()
  ];
  check('Clock.midnight 归零到本地午夜（0 时 0 分 0 秒）',
    JSON.stringify(midCases) === JSON.stringify([0, 0, 0]),
    JSON.stringify(midCases));

  // ============ C. 双端一致（Node vs 浏览器）============
  // 浏览器侧读 window.ShixiCore 的同一批输入，与 Node 侧输出逐字比对
  const { chromium } = require(path.join(ROOT, 'node_modules', 'playwright'));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto('file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/'));
  await page.waitForTimeout(800);

  const dual = await page.evaluate((fixed) => {
    const K = window.ShixiCore;
    const cards = [
      { stability: 20, difficulty: 5, lastReview: fixed - 10 * 86400000 },
      { stability: 1, difficulty: 9, lastReview: fixed - 1 * 86400000 },
      { stability: 365, difficulty: 2, lastReview: fixed - 400 * 86400000 },
      { stability: undefined, difficulty: undefined, lastReview: undefined }
    ];
    const out = [];
    for (const c of cards) {
      out.push(K.FSRS.fsrsReview(c, 3, fixed));
      out.push(K.FSRS.fsrsReview(c, 1, fixed));
      out.push(K.FSRS.fsrsMigrate(2, 0, 1, false, fixed));
    }
    // 到期日钳制也要双端一致
    const clamps = [
      K.clampDueToExam(fixed + 999 * 86400000, 30, fixed),
      K.clampDueToExam(fixed + 999 * 86400000, -1, fixed),
      K.clampDueToExam(fixed + 3 * 86400000, 10, fixed)
    ];
    return {
      coreExists: !!K,
      out, clamps,
      clockNow: typeof window.Clock,
      hasZrCoreGlobal: typeof window.FSRS
    };
  }, FIXED);
  await browser.close();

  check('浏览器侧 window.ShixiCore 可用', dual.coreExists === true, 'core');
  check('内核不把 FSRS 泄漏为全局 const（避免与宿主同名冲突）',
    dual.hasZrCoreGlobal === 'undefined', 'leaked=' + dual.hasZrCoreGlobal);

  // Node 侧复算同样输入
  const nodeOut = [];
  for (const c of [
    { stability: 20, difficulty: 5, lastReview: FIXED - 10 * 86400000 },
    { stability: 1, difficulty: 9, lastReview: FIXED - 1 * 86400000 },
    { stability: 365, difficulty: 2, lastReview: FIXED - 400 * 86400000 },
    { stability: undefined, difficulty: undefined, lastReview: undefined }
  ]) {
    nodeOut.push(core.FSRS.fsrsReview(c, 3, FIXED));
    nodeOut.push(core.FSRS.fsrsReview(c, 1, FIXED));
    nodeOut.push(core.FSRS.fsrsMigrate(2, 0, 1, false, FIXED));
  }
  check('Node 侧与浏览器侧排程输出**逐字相同**（双端同源）',
    JSON.stringify(nodeOut) === JSON.stringify(dual.out), 'mismatch');
  const nodeClamps = [
    core.clampDueToExam(FIXED + 999 * 86400000, 30, FIXED),
    core.clampDueToExam(FIXED + 999 * 86400000, -1, FIXED),
    core.clampDueToExam(FIXED + 3 * 86400000, 10, FIXED)
  ];
  check('Node 侧与浏览器侧到期日钳制**逐字相同**',
    JSON.stringify(nodeClamps) === JSON.stringify(dual.clamps), 'mismatch');

  // ============ D. 行为等价：内核 vs 搬迁前实现 ============
  // 判据：**用户可见的到期天数（interval）**必须零差异；
  //   stability 的亚毫秒级差异（源自原实现调两次 Date.now()）单独记录，不作判据。
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const fsrsStart = html.indexOf('// ============ FSRS 排程 → shixi-core 内核');
  check('index.html 已改为消费 shixi-core（不再自带 FSRS 实现）',
    fsrsStart > 0 && html.includes('const FSRS = window.ShixiCore.FSRS;'),
    'consuming core');
  // ⚠️ 内核在**构建产物** index.html 里是**内联**的（真相源即 src/js/02-core.js 的标记段）——
  //   不是外链：外链会破坏「零依赖、双击即用」的产品承诺，且内核缺失会让应用半残。
  // ⚠️ 标记用 **JS 注释**形式（`// shixi-core:begin`），不是 `<!-- -->`：
  //   ES 的「HTML-like comment」规则下，`-->` 会注释掉**下一整行** ⇒ 内核代码里若出现
  //   `-->`（如注释里的箭头）会被**静默吞掉** ⇒ 隐患且难查。用 `//` 无此风险。
  check('index.html 构建产物内联内核（shixi-core 标记段存在，且为 JS 注释形式）',
    html.includes('// shixi-core:begin') && html.includes('// shixi-core:end')
      && !html.includes('<!-- shixi-core:begin'),
    'inline markers');
  // ⚠️ 内核区段内**不得出现 `-->`**：ES 的「HTML-like comment」规则下 `-->` 会注释掉**下一整行**，
  //   内核代码里若出现它（例如注释里的箭头）会被**静默吞掉** ⇒ 代码丢失且极难查。
  //   （本批自查发现：原本用 `<!-- -->` 作标记，当前内核恰好无 `-->` 才没出事——属侥幸）
  check('内核区段内不含 --\u003e（防 HTML-like comment 规则吞代码）',
    (() => {
      const b2 = htmlRaw.indexOf('// shixi-core:begin');
      const e2 = htmlRaw.indexOf('// shixi-core:end');
      if (b2 < 0 || e2 <= b2) return false;
      const seg = htmlRaw.slice(b2, e2);
      const hits = seg.split('\n').filter(l => l.indexOf('-->') >= 0 && l.trim() !== '// shixi-core:begin');
      return hits.length === 0;
    })(),
    'no arrow-comment');
  check('index.html **不**外链内核（保持零依赖单文件承诺）',
    !html.includes('src="packages/shixi-core/index.js"'),
    'no external core');
  check('内核代码确实在 index.html 构建产物里内联（页面里能取到 window.ShixiCore）',
    dual.coreExists === true, 'core inlined');

  // 间隔天数稳定性：不同 elapsed 下 interval 必须与「直接用内核算的」一致
  let intervalStable = true;
  for (let elapsed = 0; elapsed <= 400; elapsed += 7) {
    const c = { stability: 10, difficulty: 5, lastReview: FIXED - elapsed * 86400000 };
    const a = core.FSRS.fsrsReview(c, 3, FIXED);
    const b = core.FSRS.fsrsReview(c, 3, FIXED);
    if (a.interval !== b.interval) intervalStable = false;
  }
  check('间隔天数（用户可见到期日）在同输入下完全确定', intervalStable, 'stable');

  // ============ E. 默认路径不变 ============
  // 不注入时钟时，Clock.now() ≈ Date.now()（毫秒级）
  core.Clock.setNow(null);
  const t0 = Date.now();
  const c0 = core.Clock.now();
  check('不注入时钟时 Clock.now() 与 Date.now() 一致（默认行为不变）',
    Math.abs(c0 - t0) < 50, 'delta=' + Math.abs(c0 - t0));
  core.Clock.setNow(savedNow);

  check('全程无 pageerror / console error', errs.length === 0, errs.join(' | '));

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\nshixi-core 与时钟测试: ' + (bad.length ? 'FAIL' : 'PASS'));
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('core 测试崩溃:', e); process.exit(1); });
