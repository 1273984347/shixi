/**
 * 时习 · 填空题判分引擎专项回归套件（v4.0 · B3 批 · W-C 新题型 · C2 独立填空判分）
 *
 * 【被测对象】
 *   src/js/29-cloze-engine.js 顶层函数 judgeCloze(question, answer)：
 *     → { correct: boolean, perBlank: Array, detail: string }
 *   两种形态：
 *     形态① 单选式（现有 98 题）：{ stem, opts: ["A. 克罗齐", ...], ans: "A", fillBlank: true }
 *           ⇒ answer 可传选项字母（大小写不敏感）或选项**文本**。
 *     形态② 多空（新增能力）：{ stem, blanks: [{ key, accept: [], type: "text"|"number", tolerance? }] }
 *           ⇒ answer 传**对象** { [key]: 值 }（契约规定，避免分隔符歧义）。
 *
 * 【与既有套件的关系】
 *   沿用 tests/schema2-test.js 与 tests/event-log-test.js 的范式：
 *   require('./common').launchApp() 打开**真实 index.html**（构建产物），
 *   断言在 page.evaluate() 里跑在真实应用上下文中。
 *
 * ⚠️ **引擎的加载方式（与 event-log-test.js 同手法）**：
 *   src/js/29-cloze-engine.js 目前**不在 src/manifest.json** 里（manifest 由主会话维护）
 *   ⇒ 构建产物 index.html 暂时还没有引擎 ⇒ 套件**注入 src/ 真相源**到**隔离作用域**
 *   （new Function + window.__SHIXI_CLOZE），不依赖构建时序，也不污染页面全局。
 *   ⇒ 若日后 manifest 收录了它，套件仍然测 **src/ 真相源**（避免测到过期的构建快照）。
 *
 * 【断言纪律】
 *   ① **不依赖真实时钟与随机数**：本套无时间/随机依赖。
 *   ② **期望值必须手写常量**：correct/ok 的期望一律写死 true/false，不调用被测函数算期望；
 *      允许用**题库数据本身**做一致性断言（如「perBlank[0].want 应等于该题 ans」），
 *      但判定结论必须是常量。
 *   ③ 首跑可能因接线未落地而红 —— **不允许**为了变绿去改任何既有文件。
 *
 * 【变异验证入口】
 *   设 SHIXI_CLOZE_SRC=<变体文件路径> 即用变体引擎跑本套件（默认用 src/ 真相源），
 *   变体跑挂在临时目录，不动仓库里的真文件。
 *
 * 【变异验证】（每条关键断言下方注明「怎么变异才能让它红」）
 *   A 单选式   → 变异：字母比较改成「包含关系」（'A' vs 'AB'）⇒ A2 红；
 *                    或把 ans 写成小写 'a' 而输入 'A' ⇒ A1 红。
 *   B 文本宽容 → 变异：去掉「按选项正文匹配」分支 ⇒ B1 红；或把正文比较改成严格逐字 ⇒ B1 红。
 *   C 口径一致 → 变异：把单选判分改成集合相等以外的口径（如去字母后再比）⇒ C 组红。
 *   D 多空逐空 → 变异：把 correct 写成「任一空对即算对」⇒ D2 红；
 *                    或 perBlank 恒返回 ok=true ⇒ D2/D3 红。
 *   E 数值容差 → 变异：把 tolerance 恒取 0 ⇒ E4 红；或改成字符串比较 ⇒ E3 红（"1.50"≠"1.5"）。
 *   F 同义词   → 变异：只比 accept[0] ⇒ F1 红（'首都' 在列表第二位）。
 *   G 自动判对 → 变异：accept 缺省时改成 ok=false ⇒ G1 红。
 *   H 畸形输入 → 变异：去掉 try/catch 或让空指针抛出 ⇒ H1 红（抛异常）。
 *   I 两池隔离 → 变异：把客观题塞进主观池（或反之）⇒ I1 红。
 *   J 零影响   → 变异：引擎里顺手写 Store.data / 改全局 ⇒ J3 红。
 */
const path = require('path');
const fs = require('fs');
const { launchApp } = require('./common');
const { DATA_ROOT } = require('../lib/paths');
if (DATA_ROOT === 'sample') {
  console.log('question-type-cloze-test: SKIP（minimal sample 样例快照不含 00504 单空选词池等真实填空数据；私有仓 资料/ 下全量运行）');
  process.exit(0);
}

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

// 引擎源路径：默认用 src/ 真相源；可用环境变量 SHIXI_CLOZE_SRC 指向**变体副本**（变异验证用）。
const ENGINE_PATH = process.env.SHIXI_CLOZE_SRC
  ? path.resolve(process.env.SHIXI_CLOZE_SRC)
  : path.join(__dirname, '..', 'src', 'js', '29-cloze-engine.js');

(async () => {
  const { browser, page, errors } = await launchApp({ settleMs: 900, autoDialog: true });

  // ---- 注入 src/ 真相源（隔离作用域）----
  // 与 tests/event-log-test.js 同手法：new Function 包裹 ⇒ 内部的 function judgeCloze
  // 只是局部声明，**不与页面全局重名**（即使日后 manifest 收录了它也不会 SyntaxError）。
  const engineSrc = fs.readFileSync(ENGINE_PATH, 'utf8');
  await page.evaluate((src) => {
    // v4.0.6：同时暴露三个顶层函数（judgeCloze 判分 / clozeBlankScore 部分分 / isClozeMultiQuestion 形态判定）
    (new Function(src + ';window.__SHIXI_CLOZE = judgeCloze;window.__SHIXI_CLOZE_SCORE = clozeBlankScore;window.__SHIXI_CLOZE_MULTI = isClozeMultiQuestion;'))();
  }, engineSrc);
  const ready = await page.evaluate(() => typeof window.__SHIXI_CLOZE === 'function');
  check('A0 引擎可用（注入 src/ 真相源到隔离作用域）', ready === true, 'typeof=' + ready);
  if (!ready) {
    console.log('\n填空判分测试: FAIL（引擎不可用，后续断言无法执行）');
    await browser.close();
    process.exit(1);
  }

  // ============ A. 现有单选式填空（真实 BANK_CLOZE 题）============
  // 变异让它红：把字母比较改成「包含关系」或大小写敏感 ⇒ A1/A2 红。
  const a = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const pool = BANK_CLOZE['00504'].knowledge['a504-cloze'];
    const q = pool[0];
    const wrong = 'ABCDEFGH'.split('').find(L => L !== q.ans);
    const r1 = J(q, q.ans);          // 正确字母
    const r2 = J(q, wrong);           // 错误字母
    return {
      ans: q.ans, opts: q.opts, stem: q.stem,
      r1ok: r1.correct, r1len: r1.perBlank.length,
      r1want: r1.perBlank[0] && r1.perBlank[0].want,
      r1got: r1.perBlank[0] && r1.perBlank[0].got,
      r2ok: r2.correct, r2got: r2.perBlank[0] && r2.perBlank[0].got,
      d1: r1.detail, d2: r2.detail
    };
  });
  check('A1 真实填空题：答对字母 ⇒ correct=true', a.r1ok === true, JSON.stringify(a));
  check('A2 真实填空题：答错字母 ⇒ correct=false', a.r2ok === false, JSON.stringify(a));
  check('A3 单选式 perBlank 恒一项，且 want = 该题 ans',
    a.r1len === 1 && a.r1want === a.ans, 'len=' + a.r1len + ' want=' + a.r1want + ' ans=' + a.ans);
  check('A4 判错时 detail 指出正确答案', a.d2.indexOf(a.ans) >= 0 && a.d2.indexOf('答错') >= 0, a.d2);
  check('A5 大小写不敏感：传小写字母仍判对',
    await page.evaluate(() => window.__SHIXI_CLOZE(
      { stem: 't', opts: ['A. 甲', 'B. 乙'], ans: 'A' }, 'a').correct === true), '');

  // ============ B. 单选式：传选项**文本**也能判对（口径宽容）============
  // 变异让它红：去掉「按选项正文匹配」分支 ⇒ B1/B2 红；或正文比较改成严格逐字 ⇒ B1 红。
  const b = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const pool = BANK_CLOZE['00504'].knowledge['a504-cloze'];
    const q = pool[0];
    // 取正确选项的正文（数据处理，非被测函数）："A. 克罗齐" ⇒ "克罗齐"
    const raw = q.opts.find(o => String(o).charAt(0) === q.ans);
    const body = String(raw).replace(/^[A-H][.、．)）:：]?\s*/, '').trim();
    const rText = J(q, body);
    const rWhole = J(q, raw);
    const rNo = J(q, '毫不相干的词');
    return {
      body: body, raw: raw,
      textOk: rText.correct, wholeOk: rWhole.correct, noOk: rNo.correct,
      textGot: rText.perBlank[0] && rText.perBlank[0].got
    };
  });
  check('B1 传选项正文（"' + b.body + '"）⇒ 判对', b.textOk === true, JSON.stringify(b));
  check('B2 传整条选项（"' + b.raw + '"）⇒ 判对', b.wholeOk === true, JSON.stringify(b));
  check('B3 传无关文本 ⇒ 判错', b.noOk === false, JSON.stringify(b));

  // ============ C. 判分口径与现有应用（renderFeedback）一致 ============
  // 现有单选判分：src/js/14-view-quiz.js 的 renderFeedback()
  //   const isOk = question.multi === true ? lettersEq(selected, question.ans) : selected === question.ans;
  // 变异让它红：把引擎的字母比较改成「去字母后比较」/「集合比较但含多余字母」⇒ C 组红。
  const c = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const q = { stem: '口径对照题', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', fillBlank: true, _course: '00504' };
    const out = [];
    ['A', 'B', 'C', 'D'].forEach(sel => {
      const fb = renderFeedback(q, sel);          // 现有应用口径
      const jd = J(q, sel);                      // 本引擎
      out.push({ sel: sel, fbCls: fb.cls, fbTitle: fb.title, engine: jd.correct });
    });
    return out;
  });
  c.forEach(u => {
    check('C 单选口径一致：选 ' + u.sel + ' ⇒ 应用 ' + u.fbCls + ' ⇔ 引擎 ' + u.engine,
      (u.fbCls === 'fb-correct') === (u.engine === true),
      JSON.stringify(u));
  });

  // ============ D. 多空逐空判定 ============
  // 变异让它红：correct 写成「任一空对即算对」⇒ D2 红；perBlank 恒 ok=true ⇒ D2/D3 红。
  const d = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const q = { stem: '两空题', blanks: [
      { key: '空1', accept: ['北京'], type: 'text' },
      { key: '空2', accept: ['上海'], type: 'text' }
    ] };
    const all = J(q, { '空1': '北京', '空2': '上海' });
    const part = J(q, { '空1': '北京', '空2': '广州' });
    const miss = J(q, { '空1': '北京' });
    const swap = J(q, { '空1': '上海', '空2': '北京' });
    return {
      allOk: all.correct, allLen: all.perBlank.length,
      allFlags: all.perBlank.map(p => p.ok),
      partOk: part.correct, partFlags: part.perBlank.map(p => p.ok),
      partDetail: part.detail,
      missOk: miss.correct, missFlags: miss.perBlank.map(p => p.ok),
      swapOk: swap.correct
    };
  });
  check('D1 多空全对 ⇒ correct=true 且 perBlank 逐空为 true',
    d.allOk === true && d.allLen === 2 && d.allFlags.length === 2 && d.allFlags[0] === true && d.allFlags[1] === true,
    JSON.stringify(d));
  check('D2 多空部分对 ⇒ correct=false 且逐空标出对错',
    d.partOk === false && d.partFlags[0] === true && d.partFlags[1] === false, JSON.stringify(d));
  check('D3 少答一空（该空有标准答案）⇒ 该空错',
    d.missOk === false && d.missFlags[0] === true && d.missFlags[1] === false, JSON.stringify(d));
  check('D4 两空答案互换 ⇒ 判错（逐空比对，不是集合相等）', d.swapOk === false, JSON.stringify(d));
  check('D5 部分对时 detail 指名错误空',
    d.partDetail.indexOf('空2') >= 0 && d.partDetail.indexOf('错误') >= 0, d.partDetail);

  // ============ E. 数值空：容差与数值相等 ============
  // 变异让它红：tolerance 恒取 0 ⇒ E4 红；改成字符串比较 ⇒ E3 红（"1.50" ≠ "1.5"）。
  const e = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const mk = tol => ({ stem: '数值题', blanks: [{ key: 'n', accept: ['1.5'], type: 'number', tolerance: tol }] });
    const plain = { stem: '数值题', blanks: [{ key: 'n', accept: ['1.5'], type: 'number' }] };
    return {
      exact: J(plain, { n: '1.5' }).correct,
      trailing: J(plain, { n: '1.50' }).correct,
      off: J(plain, { n: '1.6' }).correct,
      nan: J(plain, { n: 'abc' }).correct,
      empty: J(plain, { n: '' }).correct,
      tolIn: J(mk(0.2), { n: '1.7' }).correct,
      tolOut: J(mk(0.2), { n: '1.8' }).correct
    };
  });
  check('E1 数值精确相等 ⇒ 判对', e.exact === true, JSON.stringify(e));
  check('E2 "1.50" 与 "1.5" 无 tolerance ⇒ 数值相等判对', e.trailing === true, JSON.stringify(e));
  check('E3 数值超出（1.6 vs 1.5，无 tolerance）⇒ 判错', e.off === false, JSON.stringify(e));
  check('E4 tolerance=0.2：|1.7-1.5|=0.2 ≤ 0.2 ⇒ 判对', e.tolIn === true, JSON.stringify(e));
  check('E5 tolerance=0.2：|1.8-1.5|=0.3 > 0.2 ⇒ 判错', e.tolOut === false, JSON.stringify(e));
  check('E6 数值空填非数字 / 空串 ⇒ 判错', e.nan === false && e.empty === false, JSON.stringify(e));

  // ============ F. 同义词：命中 accept 任一即可 ============
  // 变异让它红：只比 accept[0] ⇒ F1 红（'首都' 在列表第二位）。
  const f = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const q = { stem: '同义词题', blanks: [{ key: 'k', accept: ['北京', '北京市', '首都'], type: 'text' }] };
    return {
      first: J(q, { k: '北京' }).correct,
      second: J(q, { k: '北京市' }).correct,
      third: J(q, { k: '首都' }).correct,
      no: J(q, { k: '南京' }).correct
    };
  });
  check('F1 同义词命中 accept 列表任一 ⇒ 判对',
    f.first === true && f.second === true && f.third === true, JSON.stringify(f));
  check('F2 同义词不在列表 ⇒ 判错', f.no === false, JSON.stringify(f));

  // ============ G. accept 缺省 ⇒ 该空自动判对（无标准答案不扣分）============
  // 变异让它红：accept 缺省时改成 ok=false ⇒ G1 红。
  const g = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const q = { stem: '无标答题', blanks: [{ key: 'x', type: 'text' }] };
    const q2 = { stem: '半无标答题', blanks: [{ key: 'x', accept: [], type: 'text' }, { key: 'y', accept: ['甲'], type: 'text' }] };
    const r = J(q, { x: '' });
    const r2 = J(q2, { x: '', y: '乙' });
    return {
      ok: r.correct, len: r.perBlank.length,
      auto: r.perBlank[0] && r.perBlank[0].auto,
      detail: r.detail,
      mixedOk: r2.correct, mixedFlags: r2.perBlank.map(p => p.ok)
    };
  });
  check('G1 accept 缺省 ⇒ 该空自动判对且整体 correct=true',
    g.ok === true && g.len === 1 && g.auto === true, JSON.stringify(g));
  check('G2 accept 缺省时 detail 说明「无标准答案」',
    g.detail.indexOf('无标准答案') >= 0, g.detail);
  check('G3 accept 缺省不影响其它空的判定（混合题：错空仍判错）',
    g.mixedOk === false && g.mixedFlags[0] === true && g.mixedFlags[1] === false, JSON.stringify(g));

  // ============ H. 畸形输入不抛异常 ============
  // 变异让它红：去掉 try/catch 或让空指针抛出 ⇒ H1 红。
  const h = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const cases = [
      { name: 'null 题', fn: () => J(null, 'A') },
      { name: 'undefined 题', fn: () => J(undefined, 'A') },
      { name: '字符串题', fn: () => J('不是题', 'A') },
      { name: '空对象题', fn: () => J({}, 'A') },
      { name: 'blanks 空数组', fn: () => J({ blanks: [] }, {}) },
      { name: 'blanks 非数组', fn: () => J({ blanks: 'x' }, {}) },
      { name: '多空题 answer 传数字', fn: () => J({ blanks: [{ key: 'a', accept: ['x'] }] }, 42) },
      { name: '多空题 answer 传数组', fn: () => J({ blanks: [{ key: 'a', accept: ['x'] }] }, ['x']) },
      { name: '多空题 answer 为 null', fn: () => J({ blanks: [{ key: 'a', accept: ['x'] }] }, null) },
      { name: '单选式 answer 为对象', fn: () => J({ opts: ['A. 甲'], ans: 'A' }, { a: 1 }) },
      { name: '单选式 answer 为 null', fn: () => J({ opts: ['A. 甲'], ans: 'A' }, null) }
    ];
    const out = [];
    cases.forEach(c => {
      let res = null, threw = false, err = '';
      try { res = c.fn(); } catch (e) { threw = true; err = String(e && e.message ? e.message : e); }
      out.push({
        name: c.name, threw: threw, err: err,
        correct: res ? res.correct : null,
        len: res && Array.isArray(res.perBlank) ? res.perBlank.length : -1,
        detail: res ? String(res.detail) : '',
        hasShape: !!res && typeof res.correct === 'boolean' && Array.isArray(res.perBlank) && typeof res.detail === 'string'
      });
    });
    return out;
  });
  h.forEach(u => {
    check('H 畸形输入安全返回（' + u.name + '）：不抛异常 + {correct:false, perBlank:[], detail}',
      u.threw === false && u.hasShape === true && u.correct === false && u.len === 0 && u.detail.length > 0,
      JSON.stringify(u));
  });

  // ============ I. 两池不串味（客观填空池 vs 主观题池）============
  // 变异让它红：把客观题塞进主观池（或反之）⇒ I1 红。
  const i = await page.evaluate(() => {
    const clozeStems = new Set();
    let clozeCount = 0, clozeBad = 0;
    Object.keys(BANK_CLOZE || {}).forEach(cid => {
      const kn = (BANK_CLOZE[cid] && BANK_CLOZE[cid].knowledge) || {};
      Object.keys(kn).forEach(nid => {
        (kn[nid] || []).forEach(q => {
          clozeCount++;
          clozeStems.add(q.stem);
          const okShape = q.fillBlank === true && Array.isArray(q.opts) && q.opts.length > 0
            && typeof q.ans === 'string' && /^[A-H]$/.test(q.ans) && !('keywords' in q);
          if (!okShape) clozeBad++;
        });
      });
    });
    const essayStems = new Set();
    let essayCount = 0, essayHasFill = 0;
    Object.keys(ESSAY_BANK || {}).forEach(cid => {
      (ESSAY_BANK[cid] || []).forEach(e => {
        essayCount++;
        essayStems.add(e.stem);
        if ('fillBlank' in e) essayHasFill++;
      });
    });
    let overlap = 0;
    clozeStems.forEach(s => { if (essayStems.has(s)) overlap++; });
    return { clozeCount, clozeBad, essayCount, essayHasFill, overlap };
  });
  check('I1 填空池与主观池题干零重叠', i.overlap === 0, JSON.stringify(i));
  // ⚠️ v4.0.6：填空池现在有**两种合法形态** ⇒ 形状校验拆成两条（否则多空题会被误判成畸形）。
  //   形态① 单空单选式：fillBlank:true + opts + 单字母 ans（既有 98 道）
  //   形态② 整篇多空式：type='clozeMulti' + blanks[] + score（v4.0.6 新增 17 篇）
  const i2 = await page.evaluate(() => {
    let singleBad = 0, singleN = 0, multiBad = 0, multiN = 0;
    Object.keys(BANK_CLOZE || {}).forEach(cid => {
      const kn = (BANK_CLOZE[cid] && BANK_CLOZE[cid].knowledge) || {};
      Object.keys(kn).forEach(nid => {
        (kn[nid] || []).forEach(q => {
          if (!q) return;
          const isMulti = q.type === 'clozeMulti' || (Array.isArray(q.blanks) && q.blanks.length > 0);
          if (isMulti) {
            multiN++;
            const ok = Array.isArray(q.blanks) && q.blanks.length > 0 && typeof q.score === 'number' && q.score > 0
              && q.blanks.every(b => b && typeof b.key === 'string' && Array.isArray(b.accept) && b.accept.length >= 1
                && Array.isArray(b.opts) && b.opts.length >= 1 && typeof b.score === 'number' && b.score > 0)
              && q.blanks.reduce((s, b) => s + b.score, 0) === q.score
              && q.fillBlank !== true && !('ans' in q);
            if (!ok) multiBad++;
          } else {
            singleN++;
            const ok = q.fillBlank === true && Array.isArray(q.opts) && q.opts.length > 0
              && typeof q.ans === 'string' && /^[A-H]$/.test(q.ans) && !('keywords' in q);
            if (!ok) singleBad++;
          }
        });
      });
    });
    return { singleN, singleBad, multiN, multiBad };
  });
  check('I2 填空池**单空式**每题形状正确（fillBlank:true + opts + 单字母 ans + 无 essay 字段）',
    i2.singleBad === 0 && i2.singleN > 0, JSON.stringify(i2));
  check('I3 填空池**整篇多空式**每题形状正确（blanks 非空 + 每空 key/accept/opts/score + Σ分==score + 无 ans）',
    i2.multiBad === 0 && i2.multiN > 0, JSON.stringify(i2));
  check('I3 主观池题不带 fillBlank 字段', i.essayHasFill === 0 && i.essayCount > 0, JSON.stringify(i));

  // ============ P. 人工同义标注（v4.0.7）============
  //   ⚠️ 人工标注 = **可接受写法的扩充**（人工标注 · 非真题原文）；原卷答案永远保留为 accept[0]/accept[1]。
  //   变异让它红：去掉解析器的标注合并逻辑 ⇒ P2 红（标注项不再进 accept）。
  const p = await page.evaluate(() => {
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    const multi = [];
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(q => { if (q && q.type === 'clozeMulti') multi.push(q); }));
    let annotated = 0, origBroken = 0, badSyn = 0, blanks = 0;
    const samples = [];
    multi.forEach(q => q.blanks.forEach(b => {
      blanks++;
      const letter = b.accept[0], body = b.accept[1];
      const hit = (b.opts || []).find(o => String(o).trim().charAt(0) === letter);
      if (!hit) { origBroken++; return; }
      const real = String(hit).replace(/^[A-H][.、．)）]\s*/, '').trim();
      if (real !== body) origBroken++;
      if (b.accept.length > 2) {
        annotated++;
        if (samples.length < 6) samples.push({ id: q.id, k: b.key, accept: b.accept });
      }
      b.accept.slice(2).forEach(s => {
        if ((b.opts || []).some(o => String(o).toLowerCase().indexOf(String(s).toLowerCase()) >= 0)) badSyn++;
      });
    }));
    return { papers: multi.length, blanks: blanks, annotated: annotated, origBroken: origBroken, badSyn: badSyn, samples: samples };
  });
  check('P1 原卷答案仍逐字在前两项（accept[0]=字母、accept[1]=该候选正文），17 篇 340 空',
    p.papers === 17 && p.blanks === 340 && p.origBroken === 0, JSON.stringify(p));
  check('P2 人工同义标注已灌入（accept.length > 2 的空 > 0），且标注项不与该空候选重复',
    p.annotated > 0 && p.badSyn === 0, JSON.stringify(p));
  // P3：产物里的标注项必须与 lib/cloze-synonyms.json **完全一致**（防「产物有、源没有」）
  const synRows = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'lib', 'cloze-synonyms.json'), 'utf8'));
  const synByKey = {};
  for (const r of synRows) {
    const k = r.paper + '#' + r.blank;
    (synByKey[k] = synByKey[k] || []).push(r.syn);
  }
  const prodSyn = {};
  const bankSync = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'parsed_bank.json'), 'utf8'));
  for (const q of (bankSync.cloze['201'] || [])) {
    if (!q || q.type !== 'clozeMulti') continue;
    const year = String(q.id || '').replace('mc201-', '');
    for (const b of (q.blanks || [])) {
      const extra = (b.accept || []).slice(2);
      if (extra.length) prodSyn[year + '#' + b.key] = extra;
    }
  }
  const synKeys = Object.keys(synByKey).sort();
  const prodKeys = Object.keys(prodSyn).sort();
  const synMismatch = synKeys.filter(k => JSON.stringify(synByKey[k].slice().sort()) !== JSON.stringify((prodSyn[k] || []).slice().sort()));
  check('P3 标注源与产物**逐键一致**（src 有 ⇒ 产物有；src 无 ⇒ 产物无）',
    synKeys.length > 0 && synMismatch.length === 0 && prodKeys.length === synKeys.length,
    'src键=' + synKeys.length + ' 产物键=' + prodKeys.length + ' 不一致=' + JSON.stringify(synMismatch.slice(0, 5)));

  // ============ K. 真实产物：201「完形填空」节点的整篇多空题 ============
  // 变异让它红：把某篇的 blanks 砍掉 1 个 / 把 accept[0] 从字母改成别的 ⇒ K2/K3 红。
  const k = await page.evaluate(() => {
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    const multi = [];
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(q => {
      if (q && (q.type === 'clozeMulti' || (Array.isArray(q.blanks) && q.blanks.length > 0))) multi.push({ node: nid, q: q });
    }));
    const shapeBad = multi.filter(x => {
      const q = x.q;
      return !(Array.isArray(q.blanks) && q.blanks.length === 20 && q.score === 10
        && typeof q.stem === 'string' && /__\d+__/.test(q.stem)
        && q.nodeId === 'cloze' && q.fillBlank === false
        && q.blanks.every(b => b && typeof b.key === 'string' && /^[A-H]$/.test(b.accept[0])
          && typeof b.accept[1] === 'string' && b.accept[1].length > 0
          && Array.isArray(b.opts) && b.opts.length === 4
          && b.type === 'text' && b.score === 0.5)
        && q.blanks.reduce((s, b) => s + b.score, 0) === q.score);
    });
    const keysOk = multi.every(x => {
      const ks = x.q.blanks.map(b => Number(b.key));
      const ns = (x.q.stem.match(/__(\d+)__/g) || []).map(s => parseInt(s.replace(/\D/g, ''), 10));
      const uniq = Array.from(new Set(ns)).sort((a, b) => a - b);
      return ks.length === uniq.length && ks.every((v, i) => v === uniq[i]);
    });
    const acceptPosOk = multi.every(x => x.q.blanks.every(b => {
      const letter = b.accept[0];
      const hit = (b.opts || []).find(o => String(o).trim().charAt(0) === letter);
      if (!hit) return false;
      const body = String(hit).replace(/^[A-H][.、．)）]\s*/, '').trim();
      return body === b.accept[1];
    }));
    const nodes = Array.from(new Set(multi.map(x => x.node)));
    return { n: multi.length, shapeBad: shapeBad.length, keysOk, acceptPosOk, nodes,
             ids: multi.map(x => x.q.id),
             sample: multi[0] ? { id: multi[0].q.id, node: multi[0].node, blanks: multi[0].q.blanks.length, score: multi[0].q.score, first: multi[0].q.blanks[0] } : null };
  });
  check('K1 真实产物：201 的 cloze 节点有 **17 篇**整篇多空题（2010–2026 共 17 卷，2020 卷已按真题原文重建）',
    k.n === 17 && k.nodes.length === 1 && k.nodes[0] === 'cloze', JSON.stringify({ n: k.n, nodes: k.nodes }));
  check('K2 每篇形状合规（20 空 / accept=[字母,正文] / 4 候选 / 每空 0.5 分 / Σ分==score==10 / nodeId=cloze）',
    k.shapeBad === 0, JSON.stringify({ shapeBad: k.shapeBad, sample: k.sample }));
  check('K3 空号与 blanks.key 一一对应（无错位）', k.keysOk === true, JSON.stringify({ keysOk: k.keysOk }));
  check('K4 accept[1]（选项正文）与该空候选里对应字母的正文**逐字一致**', k.acceptPosOk === true, JSON.stringify({ acceptPosOk: k.acceptPosOk }));
  // 变异让它红：去掉解析器的整篇自检（multiSelfCheck）⇒ 2020 卷会重新产出 ⇒ K1/K5 红。
  // 变异让它红：把整篇自检改成「一律排除」⇒ 2020（及全部卷）消失 ⇒ K1/K5 红。
  check('K5 2020 卷已按**真题原文重建**并入库（不再被整篇自检排除）',
    k.ids.indexOf('mc201-2020') >= 0 && k.ids.length === 17, JSON.stringify({ ids: k.ids }));
  // K6：2020 篇的 20 空 —— 答案与真题逐字一致 + 填回后全部通顺（重建是否真的做对了）
  const k6 = await page.evaluate(() => {
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    let q = null;
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(x => { if (!q && x && x.id === 'mc201-2020') q = x; }));
    if (!q) return { found: false };
    // v4.0.9（T-26）：第 11 空 `bound` → `likely`（按**单一权威原卷**改判，见 CHANGELOG v4.0.9 段）
    //   权威 = 新东方在线《2020年英语一真题及答案》的 20 空选项表（与本地逐字一致）+ 懒笔记同一份原卷的答案序列（11 = likely）
    const TRUTH = ['On','match','enjoyment','guaranteed','issued','at','avoid','partially','While','conclusive','likely','On the basis of','advisable','After all','connection','served','To be fair','entirely','campaign','end up'];
    let wrong = 0, dup = 0;
    q.blanks.forEach((b, i) => {
      if (b.accept[1] !== TRUTH[i]) wrong++;
      const mark = '__' + b.key + '__'; const pos = q.stem.indexOf(mark);
      const a = ((b.accept[1] || '').toLowerCase().match(/[a-z]+/) || [''])[0];
      const bf = (q.stem.slice(Math.max(0, pos - 40), pos).toLowerCase().match(/[a-z]+/g) || []).slice(-3);
      const af = (q.stem.slice(pos + mark.length, pos + mark.length + 40).toLowerCase().match(/[a-z]+/g) || []).slice(0, 3);
      if (bf.concat(af).indexOf(a) >= 0) dup++;
    });
    return { found: true, blanks: q.blanks.length, wrong: wrong, dup: dup, score: q.score };
  });
  check('K6 2020 卷（按真题原文重建）20 空答案与真题逐字一致 + 填回后全部通顺',
    k6.found === true && k6.blanks === 20 && k6.wrong === 0 && k6.dup === 0, JSON.stringify(k6));

  // ============ v4.0.9（T-25）：整篇多空题的解析/校注必须进产物且可见 ============
  // 背景：v4.0.6 建整篇多空题时只产 stem/blanks/score ⇒ `hint` 恒为 undefined
  //   ⇒ 反馈条里**从无解析**（v4.0.8 真机验收实测确认）⇒ 本批补上。
  // 变异让它红：解析器不产 hint（或 UI 不接 hintHtml）⇒ K7 红。
  const k7 = await page.evaluate(() => {
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    const multi = [];
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(x => {
      if (x && (x.type === 'clozeMulti' || (Array.isArray(x.blanks) && x.blanks.length > 0))) multi.push(x);
    }));
    const noHint = multi.filter(q => !q.hint || !String(q.hint).trim()).length;
    const q20 = multi.find(x => x.id === 'mc201-2020');
    const h20 = q20 ? String(q20.hint || '') : '';
    // 逐空解析：20 段「第 N 空：」
    const segCount = (h20.match(/第 \d+ 空：/g) || []).length;
    // 真题校注（2020 卷专有）
    const hasAnno = /真题校注/.test(h20);
    return { papers: multi.length, noHint, segCount, hasAnno, hintLen: h20.length };
  });
  check('K7 整篇多空题**带解析**（hint 非空）+ 2020 卷含 20 段逐空解析 + 真题校注（T-25）',
    k7.papers === 17 && k7.noHint === 0 && k7.segCount === 20 && k7.hasAnno === true,
    JSON.stringify(k7));

  // K8：**泄题防线** —— 【长难句标注】里直接写着填空答案词（实测：2019 卷第 6/7/8/11 空、
  //   2020 卷第 19 空、2021 卷第 8 空）⇒ 该块**不得进 hint**（否则未作答即泄答案）。
  //   变异让它红：把长难句标注重新放进 hint ⇒ K8 红。
  // ⚠️ 判据要点：
  //   ① 只查**长难句标注的实质内容**（「句N：」英文原句 / 「语法分析」），**不查字样**——
  //      2020 卷的【真题校注】里有一句「【长难句标注】不进入…解析区」是**说明文**，不是标注内容 ⇒ 按字样判会误报。
  //   ② 校注段里的答案词属**改判说明**（如「第 11 空答案改判 likely」）⇒ 不是泄题 ⇒
  //      故泄题判定只针对「长难句标注形态」的文本，不针对校注段整体。
  const k8 = await page.evaluate(() => {
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    const multi = [];
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(x => {
      if (x && (x.type === 'clozeMulti' || (Array.isArray(x.blanks) && x.blanks.length > 0))) multi.push(x);
    }));
    // 抽出「长难句标注形态」的文本行：`**句N：** <英文原句>` 与 `- **语法分析**：…`
    const longSentenceLines = [];
    multi.forEach(q => {
      String(q.hint || '').split('\n').forEach(l => {
        if (/^\**\s*句\d+s*[:：]/.test(l.trim()) || /\*\*语法分析\*\*/.test(l)) longSentenceLines.push({ id: q.id, line: l });
      });
    });
    const leaks = [];
    multi.forEach(q => {
      String(q.hint || '').split('\n').forEach(l => {
        // 只在**长难句标注形态**的行里查答案词
        const isLs = /^\**\s*句\d+\s*[:：]/.test(l.trim()) || /\*\*语法分析\*\*/.test(l);
        if (!isLs) return;
        (q.blanks || []).forEach(b => {
          const w = String(b.accept[1] || '').replace(/[^A-Za-z]/g, '');
          if (w.length < 3) return;
          if (new RegExp('\\b' + w + '\\b', 'i').test(l)) leaks.push(q.id + '#' + b.key + ':' + w);
        });
      });
    });
    return { leaks, longSentenceLineCount: longSentenceLines.length };
  });
  check('K8 【长难句标注】**不进 hint**（该块含答案词 ⇒ 未作答即泄答案）',
    k8.leaks.length === 0 && k8.longSentenceLineCount === 0, JSON.stringify(k8).slice(0, 300));

  // ============ L. 数值型填空（00504 那道真实题）============
  // 变异让它红：把数值分支删掉（退回逐字字母判定）⇒ L2 红。
  const l = await page.evaluate(() => {
    const pool = (BANK_CLOZE['00504'] && BANK_CLOZE['00504'].knowledge['a504-cloze']) || [];
    const q = pool.find(x => x && x.blankType === 'number');
    if (!q) return { found: false, total: pool.length };
    const J = window.__SHIXI_CLOZE;
    return { found: true, total: pool.length, ans: q.blankAnswer, tol: q.blankTolerance,
      ok: J(q, '1793').correct, bad: J(q, '1794').correct, dotted: J(q, '1793.0').correct,
      nan: J(q, 'abc').correct, letter: J(q, q.ans).correct };
  });
  check('L1 00504 填空池仍 98 道（题量零变动）且含唯一数值型题（blankType=number / blankAnswer=1793）',
    l.found === true && l.total === 98 && l.ans === '1793', JSON.stringify(l));
  check('L2 数值判定：1793 对 / 1794 错 / 1793.0 对 / 非数字错',
    l.found === true && l.ok === true && l.bad === false && l.dotted === true && l.nan === false, JSON.stringify(l));
  check('L3 数值型题输入**字母**仍走单选判定（既有行为不收紧）',
    l.found === true && l.letter === true, JSON.stringify(l));

  // ============ M. 多空部分分（0.5 分/空粒度）============
  // 变异让它红：把部分分改成「全对才给分」⇒ M2 红。
  const m = await page.evaluate(() => {
    const S = window.__SHIXI_CLOZE_SCORE;
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    let q = null;
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(x => { if (!q && x && x.type === 'clozeMulti') q = x; }));
    if (!q) return { found: false };
    const all = {}; q.blanks.forEach(b => { all[b.key] = b.accept[0]; });
    const one = Object.assign({}, all); one[q.blanks[0].key] = 'ZZZ';
    const r1 = S(q, all), r2 = S(q, one);
    return { found: true, all: r1.score, one: r2.score, ok1: r1.okCount, ok2: r2.okCount, full: r1.full, correct2: r2.correct };
  });
  check('M1 多空全对 ⇒ 10 分 / 命中 20 空 / 满分 10',
    m.found === true && m.all === 10 && m.ok1 === 20 && m.full === 10, JSON.stringify(m));
  check('M2 错 1 空 ⇒ 9.5 分（0.5 分粒度）且 correct=false',
    m.found === true && m.one === 9.5 && m.ok2 === 19 && m.correct2 === false, JSON.stringify(m));

  // ============ N. 真实页面：多空题必须真的渲染出逐空控件并可作答 ============
  // ⚠️ 这条是**专门为「实现了但没挂上模板」设的**（v4.0 真发生过：函数写好却没在模板里调用
  //   ⇒ 界面不出现且**零断言发现**）⇒ 必须**直查真实页面 DOM**。
  const n = await page.evaluate(() => {
    const kn = (BANK_CLOZE['201'] && BANK_CLOZE['201'].knowledge) || {};
    let q = null;
    Object.keys(kn).forEach(nid => (kn[nid] || []).forEach(x => { if (!q && x && x.type === 'clozeMulti') q = x; }));
    if (!q) return { found: false };
    const snapshot = JSON.parse(JSON.stringify(Store.data));
    App.currentCourse = '201';
    App.currentNode = { type: 'knowledge', id: 'cloze' };
    // ⚠️ 给**两道**题 ⇒ 当前不是末题 ⇒ 不会触发延时结算弹层（避免干扰后续断言）
    App.currentQuiz = { mode: 'normal', index: 0, questions: [q, q], selected: null, answered: false,
      combo: 0, correct: 0, unscored: 0, scoreGain: 0, answers: [] };
    renderQuiz();
    const main = document.getElementById('app-main');
    const sels = main.querySelectorAll('select[data-blank]');
    const sb = main.querySelector('#quiz-submit');
    const initialDisabled = sb ? sb.disabled : null;
    const synOptText = sels.length ? Array.from(sels[0].options || []).map(o => o.textContent || '').join(' | ') : '';
    const synOptCount = sels.length ? Array.from(sels[0].options || []).filter(o => /同义写法/.test(o.textContent || '')).length : 0;
    const answers = {}; q.blanks.forEach(b => { answers[b.key] = b.accept[0]; });
    sels.forEach(s => { s.value = answers[s.dataset.blank]; s.dispatchEvent(new Event('change', { bubbles: true })); });
    const afterFillDisabled = sb ? sb.disabled : null;
    let err = '';
    try { submitAnswer(); } catch (e) { err = String(e && e.message ? e.message : e); }
    const txt = main.innerText || '';
    const m2 = txt.match(/本篇得分\s*([\d.]+)\/([\d.]+)/);
    const res = { found: true, err: err, selCount: sels.length, initialDisabled: initialDisabled, afterFillDisabled: afterFillDisabled,
      hasScore: /本篇得分/.test(txt), hasHit: /命中\s*\d+\/20\s*空/.test(txt), hasBlankMark: /第\d+空/.test(txt),
      scoreText: m2 ? m2[1] + '/' + m2[2] : '', answered: App.currentQuiz.answered === true,
      scoreGain: App.currentQuiz.scoreGain, synOptText: synOptText, synOptCount: synOptCount };
    Store.data = snapshot;   // 恢复学习数据（提交会写 qStats / xp 等）
    return res;
  });
  check('N1 真实页面：多空题渲染出 **20 个逐空下拉**（防「实现了但没挂上模板」）',
    n.found === true && n.err === '' && n.selCount === 20, JSON.stringify(n));
  check('N2 未答全时提交按钮禁用；答全后可提交',
    n.initialDisabled === true && n.afterFillDisabled === false, JSON.stringify(n));
  check('N3 提交后反馈条给出「本篇得分 10/10 分 · 命中 20/20 空」',
    n.hasScore === true && n.hasHit === true && n.scoreText === '10/10', JSON.stringify(n));
  check('N4 提交后逐空明细出现（第 N 空）', n.hasBlankMark === true, JSON.stringify(n));
  check('N5 会话得分累加 = 10（部分分口径与卷面一致）', n.scoreGain === 10, JSON.stringify(n));
  // 变异让它红：去掉下拉里的「同义写法」追加选项 ⇒ N6 红（用户无法选中近义写法 ⇒ 标注形同虚设）。
  check('N6 多空下拉里含**人工标注的同义写法**选项（用户可点选，不必手打）',
    n.synOptCount > 0 && /同义写法/.test(n.synOptText), JSON.stringify({ synOptCount: n.synOptCount }));

  // ============ O. 防卡死：无可选选项的空不得阻塞提交 ============
  // 变异让它红：把「无 opts 的空跳过」改回「每空都必须作答」⇒ O1 红。
  const o = await page.evaluate(() => {
    if (typeof clozeMultiAllAnswered !== 'function') return { hasFn: false };
    const bad = { type: 'clozeMulti', score: 1, blanks: [
      { key: '1', accept: ['A'], type: 'text', score: 0.5, opts: ['A. 甲', 'B. 乙'] },
      { key: '2', accept: ['B'], type: 'text', score: 0.5, opts: [] }] };
    return { hasFn: true, all: clozeMultiAllAnswered(bad, { '1': 'A' }), empty: clozeMultiAllAnswered(bad, {}) };
  });
  check('O1 无 opts 的空**不阻塞**提交（否则用户卡死在这一题出不去）',
    o.hasFn === true && o.all === true && o.empty === false, JSON.stringify(o));
  // ============ J. 老题零影响（引擎是纯函数，不改应用状态）============
  // 变异让它红：引擎里顺手写 Store.data / 改全局 ⇒ J3 红。
  const j = await page.evaluate(() => {
    const J = window.__SHIXI_CLOZE;
    const before = JSON.stringify({
      qStats: Store.data.qStats, wrongBook: Store.data.wrongBook,
      nodeStats: Store.data.nodeStats, user: Store.data.user, keys: Object.keys(window).length
    });
    // 走一遍两种形态 + 畸形输入（不产生任何副作用）
    J({ opts: ['A. 甲'], ans: 'A' }, 'A');
    J({ blanks: [{ key: 'a', accept: ['x'], type: 'text' }] }, { a: 'x' });
    J(null, 'A');
    const after = JSON.stringify({
      qStats: Store.data.qStats, wrongBook: Store.data.wrongBook,
      nodeStats: Store.data.nodeStats, user: Store.data.user, keys: Object.keys(window).length
    });
    // 填空题仍在既有答题路径里（getNodeQuestions 已合并 BANK_CLOZE，v3.97.0）
    const pool = (BANK_CLOZE['00504'] && BANK_CLOZE['00504'].knowledge['a504-cloze']) || [];
    const drawn = getNodeQuestions('00504', 'knowledge', 'a504-cloze') || [];
    const drawnCloze = drawn.filter(q => q && q.fillBlank === true).length;
    return { same: before === after, poolLen: pool.length, drawnLen: drawn.length, drawnCloze };
  });
  check('J1 引擎调用前后 Store 派生状态与全局键数不变（纯函数）', j.same === true, JSON.stringify(j));
  check('J2 填空题仍在既有答题路径（getNodeQuestions 仍并入 BANK_CLOZE）',
    j.drawnCloze === j.poolLen && j.poolLen > 0, JSON.stringify(j));

  check('全程无 pageerror / console error', errors.length === 0, errors.join(' | '));

  await browser.close();

  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\n填空判分测试: ' + (bad.length ? 'FAIL' : 'PASS') + '（共 ' + results.length + ' 项，失败 ' + bad.length + ' 项）');
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('填空判分测试崩溃:', e); process.exit(1); });
