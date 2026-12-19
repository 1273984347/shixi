#!/usr/bin/env node
/**
 * scripts/check-qid-coverage.js —— qid 覆盖门禁（v4.0 B1 批）
 *
 * 背景
 * ----
 * qid 是**稳定题目标识**：双种子 FNV-1a of (cid + "\u0000" + freqNorm(stem))，定长 16 位十六进制。
 * 在线版事件层按 (cid, qid) 寻址 ⇒ **任一题型池漏 qid ⇒ 该池的作答事件成孤儿，且静默无报错**
 * （漏一个池就丢一批题，没有任何报错能提示）。故 qid 必须**全池覆盖**，不只是单选池。
 *
 * 本门禁三条判据（任一不满足 ⇒ 打印 ✗ 并 exit 1）
 * --------------------------------------------
 *   ① 覆盖函数不得只覆盖单选池 —— **显式池名清单**判据，两路并判：
 *      ①a 静态：覆盖函数的**真实代码**（已剥离注释）里必须出现四个池标识符
 *         BANK_MULTI / BANK_MATCH / BANK_CLOZE / ESSAY_BANK。
 *         口径理由（实跑得出）：四个池在应用侧是**四个独立全局题池**（见 src/js/04-data.js）——
 *         BANK_MULTI / BANK_MATCH / BANK_CLOZE 是「cid → knowledge → nodeId → 数组」，
 *         ESSAY_BANK 是「cid → 数组」——**结构不同** ⇒ 必须分别被遍历到，
 *         漏一个标识符即意味着该池没进覆盖范围。
 *         ⚠️ 为什么要剥离注释：本仓源码里注释会提到池名（如「结构与单选池同形（BANK_MULTI / …）」），
 *            不剥离就会「注释里写了池名 ⇒ 判绿」的恒绿假通过（实测踩过）。
 *      ①b 行为：对四个池各**抹掉全部 qid** 后重跑覆盖函数，全部必须被补回。
 *         口径理由：①a 只证「提到过」，①b 才证「真的遍历到了」；两者并判 ⇒ 注释/死代码骗不过去。
 *      ①c 导入题池（Store.data.importBank，用户导入的真题卷）也被覆盖 —— 四路并判：
 *         ①c-1 静态：覆盖函数的**真实代码**里必须引用 importBank，且运行期能取到哨兵命名空间
 *             常量 IMPORT_QID_CID（**字符串不写死在本门禁**，运行期换命名空间时门禁自动跟随）；
 *         ①c-2 行为（独立沙箱）：抹掉导入题的全部 qid/qt 后重跑覆盖函数 ⇒ 必须全部补回；
 *         ①c-3 值：补回的 qid 必须等于「哨兵命名空间 + 归一化题干」的哈希（应用侧与 Node 侧两套
 *             实现交叉验证），qt 必须与导入题**自身标记**（multi）相符；
 *         ①c-4 隔离：导入题的 qid 不得与任何**真实课程码**下的同题干 qid 相等（防身份串轨）；
 *             另附幂等检查：重复跑覆盖函数，导入题身份逐字不变。
 *   ② 应用侧 qidOf 与 Node 侧 qid() 口径一致 —— 比对**归一化调用**（freqNorm(stem)）、
 *      **两个双种子常量**（2166136261 / 0x9e3779b9）、两段各 padStart(8,'0')，
 *      并对**运行期全部题**逐题数值比对（现算 vs 产物值 vs 另一侧实现）。
 *      口径理由：两侧算法不同 ⇒ 服务端按 (cid,qid) 查自己的题表会**全表对不上**。
 *   ③ 运行期合并后各池 qid 覆盖率 = 100% —— 实跑判据：在 Node 的 vm 沙箱里复现运行期
 *      （加载 src/js/04-data.js + src/js/05-runtime.js + 生成物 bank-ext.js，
 *      依次执行 mergeBankExt / mergeBankMultiExt / mergeBankMatchExt / mergeClozeExt /
 *      mergeEssayExt / assignQidsToBank），逐池统计「有 qid 的题数 / 总题数」。
 *      ⚠️ 合并顺序必须与 init() 一致：assignQidsToBank() 必须在 mergeEssayExt() **之后**
 *         （否则合并进来的主观题拿不到 qid）—— 这个顺序本身被本门禁钉住（顺序错 ⇒ ③ 判红）。
 *
 * ⚠️ 真相源与生成物
 *   · 真相源：src/js/05-runtime.js（应用侧）、lib/bank-parsers.js（Node 侧）
 *   · 生成物：bank-ext.js（题库内容，由 parse_bank.js 生成）——**只读**，本门禁不写它。
 *   · index.html 是 src/ 的构建产物（scripts/build-app.js），本门禁**不**读它
 *     （读它会把「源码改了但没重建」误判成覆盖已修好/未修好，两种都错）。
 *
 * 用法：node scripts/check-qid-coverage.js
 */

// ---------- 路径 ----------
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const RUNTIME_SRC = path.join(ROOT, 'src', 'js', '05-runtime.js');
const DATA_SRC = path.join(ROOT, 'src', 'js', '04-data.js');
const BANK_EXT = path.join(ROOT, 'bank-ext.js');
const NODE_PARSERS = path.join(ROOT, 'lib', 'bank-parsers.js');

let failed = 0;
const fail = (msg) => { console.error('✗ ' + msg); failed++; };
const ok = (msg) => console.log('  ✓ ' + msg);

// ==================================================================
// 工具
// ==================================================================
/**
 * 剥离 JS 注释（保留字符串字面量内容）。
 * ⚠️ 为什么要它：本仓源码里注释会提到池名/常量名，不剥离就会「注释里写了 ⇒ 判绿」的恒绿假通过。
 * 实现：逐字符扫描，跟踪 ' " ` 字符串态；字符串态外的 // 与 /* 才算注释起点。
 *   正则字面量（可能含引号）按「前一有效字符」启发式识别：
 *   前一字符是 ( , = : [ ! & | ? { } ; 或行首 ⇒ 该 / 是正则起点，否则是除号。
 */
function stripComments(src) {
  let out = '';
  let i = 0;
  let quote = null;              // 当前所处字符串的引号（null = 不在字符串里）
  let prev = '';                 // 前一个有效字符（用于区分正则字面量与除号）
  while (i < src.length) {
    const c = src[i];
    if (quote) {
      out += c;
      if (c === '\\') { out += src[i + 1] || ''; i += 2; continue; }
      if (c === quote) quote = null;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; i++; continue; }
    // ⚠️ **注释判定必须排在正则字面量判定之前**：JS 里 `//` 与 `/*` **永远是注释**，
    //   绝无歧义；而「/ 是否正则起点」是启发式判断。
    //   若先判正则：本仓注释行（如 `//   ①' 多选 / 匹配 / 填空池：…（BANK_MULTI / …）`）
    //   前面常是 `}`/`;` 等 ⇒ 会被误当正则起点 ⇒ **整行注释（含池名）被原样保留**
    //   ⇒ 注释里的池名也能满足判据 ⇒ 恒绿假通过（实测踩过，已修）。
    if (c === '/' && src[i + 1] === '/') {          // 行注释
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {          // 块注释
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.indexOf(prev) >= 0)) {
      // 可能是正则字面量：逐字符吃到未转义的 / 为止（含 [...] 字符类）
      let j = i + 1, inClass = false, closed = false;
      while (j < src.length) {
        const d = src[j];
        if (d === '\\') { j += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) { closed = true; j++; break; }
        else if (d === '\n') break;                 // 跨行 ⇒ 不是正则
        j++;
      }
      if (closed) {
        while (j < src.length && /[a-z]/.test(src[j])) j++;   // 标志位
        out += src.slice(i, j);
        prev = '/';
        i = j;
        continue;
      }
    }
    out += c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}

/**
 * 自检：剥离后的代码必须**仍是合法 JS**。
 * ⚠️ 为什么要自检：剥离器一旦把代码误当注释吃掉（或把注释当代码留下），
 *   判据就会失真且**静默**。用「剥离后仍能编译」当兜底 ⇒ 失真时立刻判红，不蒙混过关。
 */
function assertParses(code, label) {
  try {
    new vm.Script(code);
    return true;
  } catch (e) {
    fail('剥离注释后 ' + label + ' 不再是合法 JS（' + (e && e.message ? e.message : String(e)) + '）'
      + ' ⇒ 判据失真，判红');
    return false;
  }
}

// ==================================================================
// 运行期沙箱（判据 ①②③ 共用）
// ==================================================================
function makeCtx() {
  const noop = () => {};
  const ctx = {
    console: { log: noop, warn: noop, error: noop },
    addEventListener: noop, removeEventListener: noop,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    document: {
      getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
      addEventListener: noop, removeEventListener: noop,
      documentElement: { style: {} }, body: { appendChild: noop },
      createElement: () => ({
        style: {}, dataset: {}, classList: { add: noop, remove: noop },
        appendChild: noop, addEventListener: noop, setAttribute: noop, remove: noop,
      }),
    },
    navigator: { userAgent: 'node' },
    location: { href: 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/') },
    setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
    requestAnimationFrame: () => 0,
    // v4.0（T-08）导入题池样本：真实结构 = { "<文件键>": [题…] }，题对象只有
    //   stem/opts/ans/hint/diff(/multi) ⇒ **题上没有 cid**（净化白名单 03-store.js:791-792）。
    //   ⚠️ 每次 makeCtx() 都新建 ⇒ 主沙箱与探针沙箱互不污染（①b 的抹除不得影响 ③ 的读数）。
    Store: {
      data: {
        importBank: {
          'f:gate-single.md': [
            { stem: '门禁探针·导入单选', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'A', hint: '', diff: '' }
          ],
          'f:gate-multi.md': [
            { stem: '门禁探针·导入多选', opts: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'], ans: 'AC', hint: '', diff: '', multi: true }
          ]
        }
      }
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  return ctx;
}

let ctx = null;
let initOrder = [];
try {
  ctx = makeCtx();
  const run = (f) => vm.runInContext(fs.readFileSync(f, 'utf8'), ctx, { filename: path.basename(f) });
  run(DATA_SRC);
  run(RUNTIME_SRC);
  run(BANK_EXT);
  // ⚠️ 合并/补 qid 的**顺序必须从 init() 里现读**，不能在本文件里写死。
  //   写死 ⇒ init() 里把 assignQidsToBank() 挪到 mergeEssayExt() 之前时，
  //   本门禁仍按「正确顺序」跑 ⇒ **静默放过真实缺陷**（实测踩过：顺序变异没被抓住）。
  //   ⇒ 这里解析 init() 的源码，按它字面的调用顺序执行。
  const initSrc = vm.runInContext('typeof init === "function" ? init.toString() : ""', ctx);
  if (!initSrc) {
    fail('src/js/05-runtime.js 里找不到 init() —— 无法确定运行期合并顺序');
  } else {
    initOrder = Array.from(initSrc.matchAll(/\b(merge[A-Za-z0-9_]*|assignQids[A-Za-z0-9_]*)\s*\(\s*\)/g)).map(m => m[1]);
    const need = ['mergeBankExt', 'mergeEssayExt', 'assignQidsToBank'];
    const absent = need.filter(n => initOrder.indexOf(n) < 0);
    if (absent.length) {
      fail('init() 里没调用这些函数：' + absent.join(' / ') + ' ⇒ 运行期合并/补 qid 步骤缺失');
    }
    vm.runInContext(initOrder.map(n => n + '();').join('\n'), ctx);
  }
} catch (e) {
  fail('复现运行期失败：' + (e && e.message ? e.message : String(e))
    + ' ⇒ 无法判定 qid 覆盖（src/js/05-runtime.js 或 bank-ext.js 结构变了？）');
}
if (initOrder.length) {
  console.log('  —— init() 里的合并/补 qid 顺序（现读源码）——');
  console.log('     ' + initOrder.join(' → '));
}

// ==================================================================
// 判据 ①：覆盖函数不得只覆盖单选池（显式池名清单）
// ==================================================================
// 池名清单：**四池**（单选池 BANK 另作「不退化」检查）
const POOL_IDS = ['BANK_MULTI', 'BANK_MATCH', 'BANK_CLOZE', 'ESSAY_BANK'];

let coverageFnName = 'assignQidsToBank';
let coverageFnCode = '';

if (ctx) {
  // 取覆盖函数的**真实源码**：用引擎解析后的 fn.toString()（定位精确，无需手写括号配对），
  // 再剥离注释 ⇒ 判据只看代码，不看注释。
  const raw = vm.runInContext(
    'typeof assignQidsToBank === "function" ? assignQidsToBank.toString() : ""', ctx);
  if (!raw) {
    fail('src/js/05-runtime.js 里找不到 qid 覆盖函数 assignQidsToBank() —— 覆盖函数缺失，无法判定池覆盖');
  } else {
    coverageFnCode = stripComments(raw);
    assertParses(coverageFnCode, '覆盖函数 assignQidsToBank()');
    // ①a. 单选池必须仍在覆盖列表里（判据自身不退化）
    if (!/\bBANK\b/.test(coverageFnCode)) {
      fail('覆盖函数 ' + coverageFnName + '() 的真实代码里连单选池 BANK 的标识符都没有 ⇒ 覆盖逻辑异常');
    }
    // ①a. 四个池标识符必须逐个出现在真实代码里
    const missing = POOL_IDS.filter(id => !new RegExp('\\b' + id + '\\b').test(coverageFnCode));
    if (missing.length) {
      fail('覆盖函数 ' + coverageFnName + '() 未覆盖这些题池：' + missing.join(' / ')
        + ' ⇒ 这些池的题拿不到 qid ⇒ 服务端按 (cid,qid) 寻址时该池事件成孤儿（静默丢数据）');
    } else {
      ok('①a 覆盖函数 ' + coverageFnName + '() 的真实代码覆盖全部池标识符：' + POOL_IDS.join(' / '));
    }

    // ①b. 行为判据：抹掉四池全部 qid 后重跑覆盖函数，必须全部补回（证明真遍历到了）
    // ⚠️ 必须在**独立沙箱**里做：①b 会抹掉 qid 再补回，若与判据 ③ 共用沙箱，
    //   ①b 的补回动作会把「合并顺序错 ⇒ 主观题没 qid」的真实缺陷**抹平** ⇒ ③ 假绿（实测踩过）。
    let probeCtx = null;
    try {
      probeCtx = makeCtx();
      const prun = (f) => vm.runInContext(fs.readFileSync(f, 'utf8'), probeCtx, { filename: path.basename(f) });
      prun(DATA_SRC);
      prun(RUNTIME_SRC);
      prun(BANK_EXT);
      vm.runInContext(initOrder.map(n => n + '();').join('\n'), probeCtx);
    } catch (e) {
      fail('①b 独立沙箱复现运行期失败：' + (e && e.message ? e.message : String(e)));
    }
    if (probeCtx) {
    const probe = vm.runInContext(`(() => {
      const pools = {
        BANK_MULTI: BANK_MULTI, BANK_MATCH: BANK_MATCH, BANK_CLOZE: BANK_CLOZE, ESSAY_BANK: ESSAY_BANK,
      };
      const wiped = {};
      for (const name of Object.keys(pools)) {
        const p = pools[name];
        let n = 0;
        // ⚠️ v4.0 · B4 遗留修复：形状判据必须在**桶内**做，不能看池顶层有没有 .knowledge。
        //   原判据（看 p.knowledge 有无来分流 ⇒ knowledge 型 / 数组型）把类型差异放在**池顶层**，
        //   而每个池顶层其实都是 cid 桶 ⇒ 真正的差异在**桶内**（cid.knowledge[nodeId] vs cid[] 两种）。
        //   它此前是**靠一份污染桶**（键名 'knowledge' 的那个）恰好蒙对的 ⇒ T-13 修掉污染后自己崩了。
        //   ⇒ 改为逐桶探测：桶里有 knowledge 对象 ⇒ knowledge 型；桶本身是数组 ⇒ 数组型；否则跳过。
        if (p && typeof p === 'object') {
          for (const cid of Object.keys(p)) {
            const bucket = p[cid];
            if (!bucket || typeof bucket !== 'object') continue;
            if (bucket.knowledge && typeof bucket.knowledge === 'object' && !Array.isArray(bucket.knowledge)) {
              for (const nd of Object.keys(bucket.knowledge)) {
                const arr = bucket.knowledge[nd];
                if (!Array.isArray(arr)) continue;
                for (const q of arr) { if (q && q.qid) { delete q.qid; n++; } }
              }
            } else if (Array.isArray(bucket)) {
              for (const q of bucket) { if (q && q.qid) { delete q.qid; n++; } }
            }
          }
        }
        wiped[name] = n;
      }
      return wiped;
    })()`, probeCtx);
    vm.runInContext('assignQidsToBank();', probeCtx);
    const restored = vm.runInContext(`(() => {
      const pools = {
        BANK_MULTI: BANK_MULTI, BANK_MATCH: BANK_MATCH, BANK_CLOZE: BANK_CLOZE, ESSAY_BANK: ESSAY_BANK,
      };
      const out = {};
      for (const name of Object.keys(pools)) {
        const p = pools[name];
        let total = 0, withQ = 0;
        const visit = (q) => { total++; if (q && q.qid) withQ++; };
        // ⚠️ 同上：形状判据放在**桶内**逐桶探测（原来看池顶层，属层级错判）。
        if (p && typeof p === 'object') {
          for (const cid of Object.keys(p)) {
            const bucket = p[cid];
            if (!bucket || typeof bucket !== 'object') continue;
            if (bucket.knowledge && typeof bucket.knowledge === 'object' && !Array.isArray(bucket.knowledge)) {
              for (const nd of Object.keys(bucket.knowledge)) {
                const arr = bucket.knowledge[nd];
                if (Array.isArray(arr)) arr.forEach(visit);
              }
            } else if (Array.isArray(bucket)) {
              bucket.forEach(visit);
            }
          }
        }
        out[name] = { total, withQ };
      }
      return out;
    })()`, probeCtx);
    for (const name of POOL_IDS) {
      const w = (probe && probe[name]) || 0;
      const r = restored && restored[name] ? restored[name] : { total: 0, withQ: 0 };
      if (w > 0 && r.withQ !== r.total) {
        fail('①b 抹掉 ' + name + ' 的 ' + w + ' 个 qid 后重跑覆盖函数，只补回 ' + r.withQ + '/' + r.total
          + ' ⇒ 覆盖函数没有真正遍历这个池（提到池名 ≠ 覆盖到）');
      } else if (w > 0) {
        ok('①b ' + name + '：抹掉 ' + w + ' 个 qid 后全部补回（' + r.withQ + '/' + r.total + '）');
      } else {
        ok('①b ' + name + '：该池当前无题（跳过抹除-补回验证）');
      }
    }
    }

    // ==================================================================
    // 判据 ①c：导入题池（Store.data.importBank）的 qid/qt 覆盖
    // ==================================================================
    // 导入池是**用户数据**（用户导入的真题卷），不是内置池：
    //   · 结构 = { "<文件键>": [题…] }，文件键 = "f:"+文件名（20-import-exam-parser.js:28/55）；
    //   · 题对象**没有 cid**（净化白名单只留 stem/opts/ans/hint/diff/multi，03-store.js:791-792）
    //     ⇒ qid 只能用一个**哨兵命名空间**算（运行期源码里的 IMPORT_QID_CID）。
    // 判据三路并判（沿用本门禁「现读源码 ⇒ 行为探测」的口径）：
    //   ①c-1 静态：覆盖函数的**真实代码**（剥离注释）里必须引用 importBank；
    //        且哨兵常量必须能从运行期取到（取不到 ⇒ 判据失真 ⇒ 判红）。
    //        ⚠️ 哨兵字符串**不写死在本门禁** ⇒ 运行期换命名空间时门禁自动跟随；
    //           哈希口径仍用 **Node 侧独立实现**（lib/bank-parsers.js 的 qid()）交叉验证 ⇒ 漂移即红。
    //   ①c-2 行为（独立沙箱）：抹掉导入题的全部 qid/qt 后重跑覆盖函数 ⇒ 必须**全部补回**
    //        （证明真遍历到，且「只在缺失时补」的幂等语义成立）。
    //   ①c-3 值：补回的 qid 必须等于「哨兵命名空间 + 归一化题干」的哈希（应用侧与 Node 侧两套实现一致）；
    //        qt 必须等于导入题**自身标记**判出的题型（multi ⇒ 'multi'，否则 'single'）。
    //   ①c-4 隔离：导入题的 qid 不得与任何**真实课程码**下的同题干 qid 相等
    //        （哨兵命名空间与课程命名空间必须不交叠 ⇒ 导入题不会冒充题库里的同题干题）。
    const importSentinel = (() => {
      try {
        return vm.runInContext('(typeof IMPORT_QID_CID !== "undefined") ? IMPORT_QID_CID : null', ctx);
      } catch (e) { return null; }
    })();
    if (!importSentinel) {
      fail('运行期取不到导入池的命名空间常量（IMPORT_QID_CID）⇒ 无法判定导入题的 qid 覆盖（判据失真）');
    } else if (!/\bimportBank\b/.test(coverageFnCode)) {
      fail('覆盖函数 ' + coverageFnName + '() 的真实代码里没有 importBank ⇒ 导入题池不在覆盖范围'
        + ' ⇒ 导入卷的事件在事件层寻址不到题（静默孤儿）');
    } else {
      ok('①c-1 覆盖函数 ' + coverageFnName + '() 的真实代码引用 importBank；导入池命名空间 = ' + JSON.stringify(importSentinel));

      let impCtx = null;
      try {
        impCtx = makeCtx();
        const irun = (f) => vm.runInContext(fs.readFileSync(f, 'utf8'), impCtx, { filename: path.basename(f) });
        irun(DATA_SRC);
        irun(RUNTIME_SRC);
        irun(BANK_EXT);
        vm.runInContext(initOrder.map(n => n + '();').join('\n'), impCtx);
      } catch (e) {
        fail('①c 导入池独立沙箱复现运行期失败：' + (e && e.message ? e.message : String(e)));
      }
      if (impCtx) {
        const impAppQid = vm.runInContext('qidOf', impCtx);
        const impNodeQid = require(NODE_PARSERS).qid;
        // 抹掉导入题的 qid/qt（qt 一并抹：题型标记也必须由覆盖函数补，而非沿用旧值）
        const impWiped = vm.runInContext(`(() => {
          const files = (Store.data && Store.data.importBank) || {};
          let n = 0;
          for (const f of Object.keys(files)) for (const q of (files[f] || [])) {
            if (!q) continue;
            if (q.qid || q.qt) n++;
            delete q.qid; delete q.qt;
          }
          return n;
        })()`, impCtx);
        vm.runInContext('assignQidsToBank();', impCtx);
        const impAfter = vm.runInContext(`(() => {
          const files = (Store.data && Store.data.importBank) || {};
          const out = [];
          for (const f of Object.keys(files)) for (const q of (files[f] || [])) {
            if (!q) continue;
            out.push({ stem: q.stem, qid: q.qid || '', qt: q.qt || '', multi: q.multi === true });
          }
          return out;
        })()`, impCtx);
        if (!impAfter.length) {
          fail('①c 导入池沙箱里读不到任何导入题 ⇒ 判据失真（导入池样本没进沙箱？）');
        } else {
          let impNoQid = 0, impBadVal = 0, impBadQt = 0;
          for (const it of impAfter) {
            if (!it.qid) { impNoQid++; continue; }
            const byApp = impAppQid(importSentinel, it.stem);
            const byNode = impNodeQid(importSentinel, it.stem);
            if (it.qid !== byApp || it.qid !== byNode) impBadVal++;
            const wantQt = it.multi ? 'multi' : 'single';
            if (it.qt !== wantQt) impBadQt++;
          }
          if (impNoQid > 0) {
            fail('①c 抹掉导入题的 ' + impWiped + ' 个 qid/qt 后重跑覆盖函数，仍有 ' + impNoQid + ' 题没补回 ⇒ 覆盖函数没真正遍历导入池');
          } else if (impBadVal > 0) {
            fail('①c 导入题补回的 qid 有 ' + impBadVal + ' 个与现算值不一致（应用侧/Node 侧两套实现对不上 ⇒ 口径分裂）');
          } else if (impBadQt > 0) {
            fail('①c 导入题的 qt 有 ' + impBadQt + ' 个与导入题自身标记判出的题型不符（multi 标记 ⇒ multi，否则 single）');
          } else {
            ok('①c-2 抹掉导入题的 ' + impWiped + ' 个 qid/qt 后全部补回（' + impAfter.length + ' 题）');
            ok('①c-3 导入题 qid 与现算值一致（应用侧 + Node 侧两套实现），qt 与自身标记相符');
          }
        }
        // ①c-4 隔离：导入题的 qid 不得与任何真实课程码下的同题干 qid 相等。
        const impCids = vm.runInContext(`(() => {
          const s = new Set();
          const pools = [BANK, BANK_MULTI, BANK_MATCH, BANK_CLOZE, ESSAY_BANK,
            window.YEAR_BANK_EXT, window.YEAR_BANK_MULTI_EXT, window.YEAR_BANK_MATCH_EXT,
            window.YEAR_BANK_CLOZE_EXT, window.YEAR_ESSAY_EXT];
          for (const p of pools) {
            if (!p || typeof p !== 'object') continue;
            for (const k of Object.keys(p)) s.add(k);
          }
          return Array.from(s);
        })()`, impCtx) || [];
        const impCollide = impAfter.filter(it => it.qid && impCids.some(c => impAppQid(c, it.stem) === it.qid));
        if (impCollide.length) {
          fail('①c 导入题的 qid 与真实课程码下的同题干 qid 撞了 ' + impCollide.length + ' 个'
            + ' ⇒ 导入题会冒充题库里的同题干题（身份串轨）');
        } else {
          ok('①c-4 导入题 qid 与 ' + impCids.length + ' 个真实课程码下的同题干 qid 均不撞（命名空间隔离）');
        }
        // 幂等：「只在缺失时补」⇒ 再跑一次，已补的值**逐字不变**；已有 qid 的题**不被覆盖**。
        const impIdem = vm.runInContext(`(() => {
          const files = (Store.data && Store.data.importBank) || {};
          const out = [];
          for (const f of Object.keys(files)) for (const q of (files[f] || [])) {
            if (q) out.push((q.stem || '') + '|' + (q.qid || '') + '|' + (q.qt || ''));
          }
          return out;
        })()`, impCtx);
        vm.runInContext('assignQidsToBank();', impCtx);
        const impIdem2 = vm.runInContext(`(() => {
          const files = (Store.data && Store.data.importBank) || {};
          const out = [];
          for (const f of Object.keys(files)) for (const q of (files[f] || [])) {
            if (q) out.push((q.stem || '') + '|' + (q.qid || '') + '|' + (q.qt || ''));
          }
          return out;
        })()`, impCtx);
        if (JSON.stringify(impIdem) !== JSON.stringify(impIdem2)) {
          fail('①c 重复跑覆盖函数后导入题的身份变了 ⇒ 幂等性被破坏（不得覆盖已有 qid/qt）');
        } else {
          ok('①c 导入题身份幂等：重复跑覆盖函数值不变（只在缺失时补）');
        }
      }
    }
  }
}

// ==================================================================
// 判据 ②：应用侧 qidOf 与 Node 侧 qid() 口径一致
// ==================================================================
const SEED_RE = /2166136261|0x9e3779b9/g;
const SEEDS = ['2166136261', '0x9e3779b9'];

let appQidFn = '';
let nodeQidFn = '';
try {
  const { qid } = require(NODE_PARSERS);
  nodeQidFn = stripComments(qid.toString());
  appQidFn = ctx ? stripComments(vm.runInContext('qidOf.toString()', ctx)) : '';
  if (nodeQidFn) assertParses(nodeQidFn, 'Node 侧 qid()');
  if (appQidFn) assertParses(appQidFn, '应用侧 qidOf()');
} catch (e) {
  fail('读 qid 实现失败：' + (e && e.message ? e.message : String(e)));
}

if (!appQidFn || !nodeQidFn) {
  fail('抽不到 qid 实现（应用侧 qidOf / Node 侧 qid）—— 无法比对口径');
} else {
  // ②a. 归一化调用一致：两侧都必须走 freqNorm(stem)
  const appNorm = /freqNorm\s*\(\s*stem\s*\)/.test(appQidFn);
  const nodeNorm = /freqNorm\s*\(\s*stem\s*\)/.test(nodeQidFn);
  if (!appNorm) fail('应用侧 qidOf() 未按 freqNorm(stem) 归一化题干 —— 与 Node 侧口径必然分裂');
  if (!nodeNorm) fail('Node 侧 qid() 未按 freqNorm(stem) 归一化题干 —— 与应用侧口径必然分裂');
  if (appNorm && nodeNorm) {
    // 分隔符：两侧都要用 cid + "\u0000" + 归一化题干
    const sepRe = /cid\s*\+\s*"\\u0000"\s*\+/;
    if (!sepRe.test(appQidFn)) fail('应用侧 qidOf() 的哈希输入不是 cid + "\\u0000" + 归一化题干');
    else if (!sepRe.test(nodeQidFn)) fail('Node 侧 qid() 的哈希输入不是 cid + "\\u0000" + 归一化题干');
    else ok('②a 两侧归一化调用一致：cid + "\\u0000" + freqNorm(stem)');
  }
  // ②b. 双种子常量一致
  const appSeeds = Array.from(new Set(appQidFn.match(SEED_RE) || []));
  const nodeSeeds = Array.from(new Set(nodeQidFn.match(SEED_RE) || []));
  if (appSeeds.length !== 2) fail('应用侧 qidOf() 的双种子常量不齐：' + (appSeeds.join(',') || '（无）') + ' ⇒ 期望 2166136261 与 0x9e3779b9 各一次');
  if (nodeSeeds.length !== 2) fail('Node 侧 qid() 的双种子常量不齐：' + (nodeSeeds.join(',') || '（无）') + ' ⇒ 期望 2166136261 与 0x9e3779b9 各一次');
  if (appSeeds.length === 2 && nodeSeeds.length === 2) {
    const same = SEEDS.every(s => appSeeds.includes(s) && nodeSeeds.includes(s));
    if (!same) fail('两侧双种子常量不一致：app=[' + appSeeds.join(',') + '] node=[' + nodeSeeds.join(',') + ']');
    else ok('②b 两侧双种子常量一致：' + appSeeds.join(' / '));
  }
  // ②c. 两段各 padStart(8,'0') ⇒ 定长 16 位
  const appPad = (appQidFn.match(/padStart\s*\(\s*8\s*,\s*["']0["']\s*\)/g) || []).length;
  const nodePad = (nodeQidFn.match(/padStart\s*\(\s*8\s*,\s*["']0["']\s*\)/g) || []).length;
  if (appPad < 2) fail('应用侧 qidOf() 的补零不足两段（实测 ' + appPad + ' 处）⇒ qid 长度不定长');
  if (nodePad < 2) fail('Node 侧 qid() 的补零不足两段（实测 ' + nodePad + ' 处）⇒ qid 长度不定长');
  if (appPad >= 2 && nodePad >= 2) ok('②c 两侧均两段各 padStart(8,"0") ⇒ 定长 16 位');
}

// ==================================================================
// 判据 ③：运行期合并后各池 qid 覆盖率 = 100%（实跑）
// ==================================================================
// 各池取题方式：结构各不相同（knowledge 型 / 数组型 / window 上的年份卷型）
const POOL_READERS = [
  { name: 'BANK(单选)', expr:
    'Object.keys(BANK).flatMap(cid => Object.keys(BANK[cid].knowledge || {}).flatMap(n => BANK[cid].knowledge[n].map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'BANK_MULTI(多选)', expr:
    'Object.keys(BANK_MULTI).flatMap(cid => Object.keys(BANK_MULTI[cid].knowledge || {}).flatMap(n => BANK_MULTI[cid].knowledge[n].map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'BANK_MATCH(匹配)', expr:
    'Object.keys(BANK_MATCH).flatMap(cid => Object.keys(BANK_MATCH[cid].knowledge || {}).flatMap(n => BANK_MATCH[cid].knowledge[n].map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'BANK_CLOZE(填空选词)', expr:
    'Object.keys(BANK_CLOZE).flatMap(cid => Object.keys(BANK_CLOZE[cid].knowledge || {}).flatMap(n => BANK_CLOZE[cid].knowledge[n].map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'ESSAY_BANK(主观)', expr:
    'Object.keys(ESSAY_BANK).flatMap(cid => (ESSAY_BANK[cid] || []).map(q => ({cid, stem: q.stem, qid: q.qid})))' },
  { name: 'YEAR_BANK_EXT(年份卷单选)', expr:
    'Object.keys(window.YEAR_BANK_EXT || {}).flatMap(cid => Object.keys(window.YEAR_BANK_EXT[cid] || {}).flatMap(n => (window.YEAR_BANK_EXT[cid][n] || []).map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'YEAR_BANK_MULTI_EXT(年份卷多选)', expr:
    'Object.keys(window.YEAR_BANK_MULTI_EXT || {}).flatMap(cid => Object.keys(window.YEAR_BANK_MULTI_EXT[cid] || {}).flatMap(n => (window.YEAR_BANK_MULTI_EXT[cid][n] || []).map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'YEAR_BANK_MATCH_EXT(年份卷匹配)', expr:
    'Object.keys(window.YEAR_BANK_MATCH_EXT || {}).flatMap(cid => Object.keys(window.YEAR_BANK_MATCH_EXT[cid] || {}).flatMap(n => (window.YEAR_BANK_MATCH_EXT[cid][n] || []).map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'YEAR_BANK_CLOZE_EXT(年份卷填空)', expr:
    'Object.keys(window.YEAR_BANK_CLOZE_EXT || {}).flatMap(cid => Object.keys(window.YEAR_BANK_CLOZE_EXT[cid] || {}).flatMap(n => (window.YEAR_BANK_CLOZE_EXT[cid][n] || []).map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  { name: 'YEAR_ESSAY_EXT(年份卷主观)', expr:
    'Object.keys(window.YEAR_ESSAY_EXT || {}).flatMap(cid => Object.keys(window.YEAR_ESSAY_EXT[cid] || {}).flatMap(n => (window.YEAR_ESSAY_EXT[cid][n] || []).map(q => ({cid, stem: q.stem, qid: q.qid}))))' },
  // 导入题池（用户导入的真题卷）：结构 { "<文件键>": [题…] }，题对象**没有 cid**
  //   ⇒ 统一按运行期的哨兵命名空间 IMPORT_QID_CID 现读计算（不写死字符串，
  //   运行期换命名空间时本门禁自动跟随）。
  { name: 'IMPORT_BANK(导入真题卷)', expr:
    'Object.keys((Store.data && Store.data.importBank) || {}).flatMap(fk => ((Store.data.importBank[fk]) || []).map(q => ({cid: IMPORT_QID_CID, stem: q.stem, qid: q.qid})))' },
];

if (ctx) {
  const { qid: nodeQid } = require(NODE_PARSERS);
  const appQid = vm.runInContext('qidOf', ctx);

  const stats = [];
  for (const pool of POOL_READERS) {
    let withCid = [];
    try {
      withCid = vm.runInContext(pool.expr, ctx) || [];
    } catch (e) {
      fail('读取池 ' + pool.name + ' 失败：' + (e && e.message ? e.message : String(e)));
      continue;
    }
    const total = withCid.length;
    let withQid = 0, badValue = 0, noStem = 0;
    for (const it of withCid) {
      if (!it.stem) { noStem++; continue; }
      if (!it.qid) continue;
      withQid++;
      const byApp = appQid(it.cid, it.stem);
      const byNode = nodeQid(it.cid, it.stem);
      if (it.qid !== byApp || it.qid !== byNode) badValue++;
    }
    const missing = total - withQid - noStem;
    stats.push({ name: pool.name, total, withQid, missing, badValue, noStem });
  }

  console.log('  —— 各池 qid 覆盖实测（运行期合并后）——');
  for (const s of stats) {
    const pct = s.total ? ((s.withQid / s.total) * 100).toFixed(1) : '0.0';
    console.log('     ' + s.name.padEnd(26, ' ') + ' 总 ' + String(s.total).padStart(5)
      + ' / 有 qid ' + String(s.withQid).padStart(5) + ' (' + pct.padStart(5) + '%)'
      + ' / 缺 ' + String(s.missing).padStart(4) + ' / 值错 ' + s.badValue);
  }

  // ③a. 每个非空池覆盖率必须 100%
  for (const s of stats) {
    if (s.total === 0) continue;              // 空池（该题型本科目没题）不判
    if (s.withQid !== s.total) {
      fail('池 ' + s.name + ' 的 qid 覆盖率不是 100%：' + s.withQid + '/' + s.total
        + '（缺 ' + s.missing + '）⇒ 该池题在服务端按 (cid,qid) 寻址时成孤儿');
    }
  }
  // ③b. 已有 qid 的值必须等于现算值（双侧口径）
  for (const s of stats) {
    if (s.badValue > 0) {
      fail('池 ' + s.name + ' 有 ' + s.badValue + ' 道题的 qid 值与现算值不一致 ⇒ 应用侧与 Node 侧口径分裂');
    }
  }
  // ③c. 非空池数量下限（防止某池被误删导致「空池跳过」蒙混过关）
  const nonEmpty = stats.filter(s => s.total > 0).length;
  if (nonEmpty < 5) {
    fail('只读到 ' + nonEmpty + ' 个非空题池（期望 ≥5）⇒ 池结构读取或合并顺序漂移，判据失真');
  }
  if (!failed) {
    const tot = stats.reduce((a, s) => a + s.total, 0);
    const wit = stats.reduce((a, s) => a + s.withQid, 0);
    ok('③ 运行期各池 qid 覆盖率 100%（' + nonEmpty + ' 个非空池，共 ' + tot + ' 题，有 qid ' + wit + '，值错 0）');
  }
}

if (failed) {
  console.error('\nqid 覆盖门禁: FAIL（' + failed + ' 项不满足）');
  process.exit(1);
}
console.log('\nqid 覆盖门禁: PASS（覆盖函数覆盖全池 + 两侧口径一致 + 运行期各池覆盖率 100%）');
process.exit(0);
