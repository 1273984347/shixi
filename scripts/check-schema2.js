/**
 * scripts/check-schema2.js —— v4.0 B1 · schema 2.0 门禁
 *
 * 用途：在 schema 2.0 落地后守住五条红线，防止「迁移顺手改了老数据」或「指纹算法被改动」
 * 这两类**不可逆**事故（旧用户数据一旦被改写，没有任何补救手段）。
 *
 * 判据：
 *   ① src/js/03-store.js 的 _qFp 实现与 **git 基线**（git show HEAD:src/js/03-store.js）**逐字相同**；
 *   ② SCHEMA_MIGRATIONS[1] 条目与 **git 基线**（git show HEAD:src/js/02-core.js）**逐字相同**（只加不改）；
 *   ③ SCHEMA_MIGRATIONS[2] 函数体静态扫描：**禁止词表**不得出现
 *      wrongBook / reviewSched / qflags / cardSRS / qStats（注释先剥掉 ⇒ 注释里写禁令不算违规）；
 *   ④ DATA_SCHEMA_VERSION === 2；
 *   ⑤ SCHEMA_ROLLBACK_KEY 与 DEVICE_KEY 的键名**不得以 zk_quiz_app_v1 开头**
 *      （主键前缀将来会被批量清理脚本扫到 ⇒ 独立键不能蹭前缀）；
 *   ⑥ SCHEMA_MIGRATIONS 与 ROLLBACK_PATHS 的**键集合一致**，且回退配方覆盖迁移[2] 新增的全部字段
 *      （src/js/02-core.js 的 ROLLBACK_PATHS 注释明确要求门禁校验此点 ⇒ 防「迁移了但回不回去」）。
 *
 * ⚠️ 判据**不得与被测实现同口径**：本脚本自带一套独立的源码扫描器（括号配对 / 注释剥离），
 *    **不复用** src/ 里的任何解析函数；基线也**不硬编码**进脚本，而是运行时从 git 现取
 *    （HEAD = 上一次提交 ⇒ 提交前跑就是 v3.120.0 基线，提交后跑则是新基线，两种都对）。
 *
 * 用法：node scripts/check-schema2.js（失败打印 ✗ 并 exit 1，全绿打印 ✓ exit 0）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const P = {
  core: path.join(ROOT, 'src', 'js', '02-core.js'),
  store: path.join(ROOT, 'src', 'js', '03-store.js')
};
const MAIN_KEY_PREFIX = 'zk_quiz_app_v1';
// 禁止词表：迁移[2] 里**不得出现**这些用户学习数据的表名/容器名。
// ⚠️ v4.0 · B1 盲审中项⑤：原词表只有 5 张 ⇒ `d.user.xp = 0` / `d.progress['k'] = 1` /
//   `delete d.nodeStats['x']` 全部漏检 ⇒ 「迁移顺手改掉用户 XP / 学习进度」门禁仍判绿（假绿）。
//   ⇒ 补齐到 8 张（契约 §7 保护的全部容器）。
const FORBIDDEN_IN_MIGRATION2 = ['wrongBook', 'reviewSched', 'qflags', 'cardSRS', 'qStats', 'nodeStats', 'progress', 'user'];

// ============ 固定基线常量（来源：v3.120.0 · commit 0b25613）============
// ⚠️ 为什么**不用** `git show HEAD:<同一文件>` 当基线（v4.0 · B1 盲审中项⑥实证）：
//   CI 在 checkout 之后跑 `npm test` ⇒ HEAD **就是被测文件本身** ⇒「与基线逐字相同」恒真
//   ⇒ 这条红线在 CI 里**没有任何判别力**（本地提交后跑也是新基线，同样恒真）。
//   ⇒ 基线必须是**被测文件之外**的常量：内嵌在这里（来源已标注），任何改动都会判红；
//     将来 v4.0.0 首发若确需改这两处，再显式更新本常量（并说明理由）。
const BASELINE_QFP = [
  '  _qFp(stem) {',
  // ⚠️ 源码里用的是**转义写法** `\u4e00-\u9fff`（不是字面中文）—— 基线必须逐字对齐它，
  //   否则判据① 会恒红（踩过：基线写成字面「一-鿿」⇒ 与源码不匹配 ⇒ 误判「指纹算法被改」）。
  '    return (stem || "").replace(/（[^）]*）/g, "").replace(/[^\\u4e00-\\u9fff\\d]/g, "").slice(0, 40);',
  '  }'
].join('\n');
const BASELINE_MIGRATION_1 = [
  '  1: (d) => {',
  '    const u = d.user;',
  '    if (u) {',
  '      // v3.69.0 V9 深色模式三态：老档无此字段 ⇒ 补 "auto"（跟随系统）',
  '      if (u.darkMode === undefined) u.darkMode = "auto";',
  '      // 考期设置（v3.30 起）：老档无此字段 ⇒ null = 用默认考期',
  '      if (u.examDay === undefined) u.examDay = null;',
  '    }',
  '  }'
].join('\n');

let failed = 0;
const fail = (msg) => { console.error('✗ ' + msg); failed++; };
const pass = (msg) => console.log('✓ ' + msg);

// ---------- 基础工具 ----------
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');

/** 从 git 取基线文件内容（不硬编码基线 ⇒ 基线永远跟着 HEAD 走）。 */
function gitShow(relPath) {
  try {
    return execFileSync('git', ['show', 'HEAD:' + relPath], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024
    });
  } catch (e) {
    const err = e && e.stderr ? String(e.stderr).trim() : (e && e.message) || 'unknown';
    fail('读不到 git 基线（git show HEAD:' + relPath + '）：' + err);
    return null;
  }
}

/** 跳过一个字符串字面量（含转义），返回结束位置（不含）。 */
function skipString(text, i) {
  const quote = text[i];
  let j = i + 1;
  while (j < text.length) {
    if (text[j] === '\\') { j += 2; continue; }
    if (text[j] === quote) return j + 1;
    j++;
  }
  return text.length;
}

/** 跳过一个注释，返回结束位置（不含）。 */
function skipComment(text, i) {
  if (text[i] === '/' && text[i + 1] === '/') {
    const nl = text.indexOf('\n', i);
    return nl < 0 ? text.length : nl;
  }
  if (text[i] === '/' && text[i + 1] === '*') {
    const e = text.indexOf('*/', i + 2);
    return e < 0 ? text.length : e + 2;
  }
  return i;
}

/**
 * 括号配对抽取一段源码（从 openCh 起，到配对的 closeCh 止）。
 * 自己实现（不复用被测代码的分析器）⇒ 判据与实现不同口径。
 */
function extractBlock(src, start, openCh, closeCh) {
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') { i = skipString(src, i) - 1; continue; }
    const c = skipComment(src, i);
    if (c !== i) { i = c - 1; continue; }
    if (ch === openCh) depth++;
    else if (ch === closeCh) { depth--; if (depth === 0) return { text: src.slice(start, i + 1), end: i + 1 }; }
  }
  return null;
}

/** 抽取某个方法（形如 name(args) { ... }）的整段源码。 */
function extractMethod(src, name) {
  const re = new RegExp('(?:^|[^\\w$.])' + name + '\\s*\\([^)]*\\)\\s*\\{');
  const m = re.exec(src);
  if (!m) return null;
  const nameStart = m.index + m[0].indexOf(name);
  const brace = src.indexOf('{', m.index + m[0].length - 1);
  const b = extractBlock(src, brace, '{', '}');
  if (!b) return null;
  return src.slice(nameStart, b.end);
}

/** 抽取对象字面量（const NAME = { ... }）的源码与位置。 */
function extractObjectLiteral(src, varName) {
  const re = new RegExp('(?:const|let|var)\\s+' + varName + '\\s*=\\s*\\{');
  const m = re.exec(src);
  if (!m) return null;
  const brace = src.indexOf('{', m.index);
  const b = extractBlock(src, brace, '{', '}');
  if (!b) return null;
  return { start: brace, end: b.end, text: b.text };
}

/** 跳过空白与注释。 */
function skipWs(src, i) {
  while (i < src.length) {
    const c = skipComment(src, i);
    if (c !== i) { i = c; continue; }
    if (/\s/.test(src[i])) { i++; continue; }
    break;
  }
  return i;
}

/** 扫描一个表达式到结束（同层的 ',' 或换行；返回下标）。 */
function scanExprEnd(src, i) {
  let depth = 0;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') { i = skipString(src, i) - 1; continue; }
    const c = skipComment(src, i);
    if (c !== i) { i = c - 1; continue; }
    if (ch === '(' || ch === '[' || ch === '{') { depth++; continue; }
    if (ch === ')' || ch === ']' || ch === '}') { if (depth === 0) return i; depth--; continue; }
    if (depth === 0 && (ch === ',' || ch === '\n')) return i;
  }
  return i;
}

/**
 * 求「值的结束位置」。
 * ⚠️ 关键：形如 (d) => { ... } 的**箭头函数**必须连**函数体**一起取走——
 *   只取到参数表的 ')' 会让「条目比对 / 禁止词扫描」退化成比对 "(d)"（假绿）。
 */
function extractValueEnd(src, valStart) {
  let i = skipWs(src, valStart);
  if (src[i] === '(') {
    const par = extractBlock(src, i, '(', ')');
    if (!par) return valStart;
    i = skipWs(src, par.end);
    if (src.slice(i, i + 2) === '=>') {
      i = skipWs(src, i + 2);
      if (src[i] === '{') {
        const body = extractBlock(src, i, '{', '}');
        if (body) return body.end;
      }
      return scanExprEnd(src, i);
    }
    return par.end;
  }
  if (src[i] === '{') {
    const body = extractBlock(src, i, '{', '}');
    if (body) return body.end;
  }
  if (src[i] === '[') {
    const arr = extractBlock(src, i, '[', ']');
    if (arr) return arr.end;
  }
  return scanExprEnd(src, i);
}

/**
 * 抽取对象字面量里的「数字键 → 值」条目源码（深度 1）。
 * 返回 { '1': {text, start, end}, ... }；条目的 value 若是箭头函数，含**整个函数体**。
 */
function extractNumericEntries(src, varName) {
  const obj = extractObjectLiteral(src, varName);
  if (!obj) return null;
  const text = obj.text;
  const base = obj.start;
  const out = {};
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') { i = skipString(text, i); continue; }
    const c = skipComment(text, i);
    if (c !== i) { i = c; continue; }
    if (ch === '{' || ch === '[' || ch === '(') { depth++; i++; continue; }
    if (ch === '}' || ch === ']' || ch === ')') { depth--; i++; continue; }
    if (depth === 1) {
      const m = /^(\s*)(\d+)(\s*):/.exec(text.slice(i));
      if (m) {
        const key = m[2];
        const valStartAbs = base + i + m[0].length;
        const valEndAbs = extractValueEnd(src, valStartAbs);
        out[key] = { text: src.slice(base + i, valEndAbs), start: base + i, end: valEndAbs };
        i = valStartAbs - base;
        continue;
      }
    }
    i++;
  }
  return out;
}

/** 剥离注释（保留字符串字面量）⇒ 只扫「代码」。 */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const e = skipString(src, i);
      out += src.slice(i, e);
      i = e;
      continue;
    }
    const c = skipComment(src, i);
    if (c !== i) { out += ' '.repeat(c - i); i = c; continue; }
    out += ch;
    i++;
  }
  return out;
}

/** 找第一处不同的行（用于报错定位）。 */
function firstDiffLine(a, b) {
  const la = String(a).split('\n');
  const lb = String(b).split('\n');
  const n = Math.max(la.length, lb.length);
  for (let i = 0; i < n; i++) {
    if (la[i] !== lb[i]) return '第 ' + (i + 1) + ' 行：\n    现：' + String(la[i]).trim() + '\n    基线：' + String(lb[i]).trim();
  }
  return '（长度不同）';
}

// ================= 读取现网文件与基线 =================
const core = read(P.core);
const store = read(P.store);
if (!core) fail('缺文件：src/js/02-core.js');
if (!store) fail('缺文件：src/js/03-store.js');
// ⚠️ 判据①② 已改用**内嵌固定基线**（BASELINE_QFP / BASELINE_MIGRATION_1）⇒ 不再取 git 基线。
//   原先的 `git show HEAD:<同一文件>` 在 CI（checkout 后）就是被测文件本身 ⇒ 恒真（盲审中项⑥）。
//   gitShow() 保留：将来若要「与上一发布版本比对」，可复用它（但仍须避开 HEAD 本身）。

// ⚠️ 判据①② 已改为比对**内嵌固定基线**（见 BASELINE_*）⇒ 本块**不再依赖 git**
//   （原先依赖 `git show HEAD:` ⇒ CI 里恒真 ⇒ 盲审中项⑥）。
if (core && store) {

  // ---------- 判据 ① _qFp 与**固定基线**逐字相同 ----------
  // 判据用「整段原文包含」而非提取器抽取：提取器在源码结构变化后会错位（实测：加了 v2 条目后
  //   条目文本提取成空 ⇒ 判据静默失真）。「逐字包含」既更直接，判别力也更强。
  if (store.indexOf(BASELINE_QFP) < 0) {
    fail('判据① 失败：src/js/03-store.js 里**找不到**与固定基线（v3.120.0 / commit 0b25613）逐字相同的 _qFp ⇒ '
      + '指纹算法被改动 ⇒ 全部存量错题/排期键位对不上（旧用户数据会「凭空消失」）。');
  } else {
    pass('判据① _qFp 与固定基线逐字相同（指纹算法未被改动）');
  }

  // ---------- 判据 ② SCHEMA_MIGRATIONS[1] 条目与**固定基线**逐字相同 ----------
  const migNow = extractNumericEntries(core, 'SCHEMA_MIGRATIONS');
  if (!migNow) {
    fail('判据② 失败：src/js/02-core.js 里找不到 SCHEMA_MIGRATIONS 对象');
  } else if (core.indexOf(BASELINE_MIGRATION_1) < 0) {
    fail('判据② 失败：src/js/02-core.js 里**找不到**与固定基线（v3.120.0 / commit 0b25613）逐字相同的 '
      + 'SCHEMA_MIGRATIONS[1] ⇒ 已发布的迁移步骤被改写 ⇒ 老档回放结果会随时间漂移（纪律：只加不改）。');
  } else {
    pass('判据② SCHEMA_MIGRATIONS[1] 与固定基线逐字相同（已发布迁移未被改写）');
  }

  // ---------- 判据 ③ SCHEMA_MIGRATIONS[2] 不得写学习数据 ----------
  if (!migNow || !migNow['2']) {
    fail('判据③ 失败：SCHEMA_MIGRATIONS[2] 尚未落地（schema 2.0 迁移缺失）');
  } else {
    const body = stripComments(migNow['2'].text);
    const hits = FORBIDDEN_IN_MIGRATION2.filter(w => body.indexOf(w) >= 0);
    if (hits.length) {
      fail('判据③ 失败：SCHEMA_MIGRATIONS[2] 的函数体里出现了学习数据表名 —— ' + hits.join(' / ')
        + ' ⇒ 迁移只允许**新增**字段，不得触碰存量错题/排期/标记/背卡/统计。');
    } else {
      pass('判据③ SCHEMA_MIGRATIONS[2] 未触碰八类学习数据（禁止词表扫描通过）');
    }
  }

  // ---------- 判据 ④ DATA_SCHEMA_VERSION === 2 ----------
  const dm = /\b(?:const|let|var)\s+DATA_SCHEMA_VERSION\s*=\s*(\d+)/.exec(core);
  if (!dm) {
    fail('判据④ 失败：src/js/02-core.js 里读不到 DATA_SCHEMA_VERSION');
  } else if (Number(dm[1]) !== 2) {
    fail('判据④ 失败：DATA_SCHEMA_VERSION = ' + dm[1] + '（应为 2）');
  } else {
    pass('判据④ DATA_SCHEMA_VERSION === 2');
  }

  // ---------- 判据 ⑤ 独立键不得蹭主键前缀 ----------
  const keyDefs = [
    { name: 'SCHEMA_ROLLBACK_KEY', lit: 'zk_quiz_schema_v2_rollback' },
    { name: 'DEVICE_KEY', lit: 'zk_quiz_device_v1' }
  ];
  const seen = {};
  keyDefs.forEach(k => {
    const re = new RegExp('\\b(?:const|let|var)\\s+' + k.name + '\\s*=\\s*["\']([^"\']+)["\']');
    const m = re.exec(core);
    if (!m) {
      fail('判据⑤ 失败：src/js/02-core.js 里找不到常量 ' + k.name + '（独立键未落地）');
      return;
    }
    const name = m[1];
    seen[k.name] = name;
    if (name.indexOf(MAIN_KEY_PREFIX) === 0) {
      fail('判据⑤ 失败：' + k.name + ' = "' + name + '" 以主键前缀 "' + MAIN_KEY_PREFIX + '" 开头 ⇒ '
        + '将来任何按该前缀批量清理的脚本都会误伤这个独立键。');
    } else if (!name) {
      fail('判据⑤ 失败：' + k.name + ' 的键名为空');
    }
  });
  if (Object.keys(seen).length === keyDefs.length) {
    const names = Object.keys(seen).map(x => seen[x]);
    if (new Set(names).size !== names.length) {
      fail('判据⑤ 失败：两个独立键用了同一个键名：' + names.join(' / '));
    } else {
      pass('判据⑤ 独立键不蹭主键前缀且互不重合（' + names.join(' / ') + '）');
    }
  }
  // ---------- 判据 ⑥ 迁移表与回退路径表键集合一致 + 路径声明覆盖迁移新增字段 ----------
  // 理由：src/js/02-core.js 的 MIGRATION_ADDED_PATHS 注释明确要求「门禁校验两表键集合一致」
  //   ⇒ 防「迁移了但回不回去」。此处独立推导：迁移体里被写入/删除的字段 ⊆ 路径声明。
  // ⚠️ v4.0 · B1 盲审中项⑤：原正则只吃平铺的 `d.x =` ⇒ `d.user.xp =` / `d['x'] =` / `delete d.x` 全漏
  //   ⇒ 「迁移顺手改掉用户 XP / 学习进度」门禁仍判绿（假绿）⇒ 本次补齐三种形态。
  const rbNow = extractNumericEntries(core, 'MIGRATION_ADDED_PATHS');
  if (!rbNow) {
    fail('判据⑥ 失败：src/js/02-core.js 里找不到 MIGRATION_ADDED_PATHS（回退路径声明表未落地）');
  } else if (!migNow) {
    fail('判据⑥ 失败：读不到 SCHEMA_MIGRATIONS，无法比对两表键集合');
  } else {
    const migKeys = Object.keys(migNow).sort();
    const rbKeys = Object.keys(rbNow).sort();
    if (migKeys.join(',') !== rbKeys.join(',')) {
      fail('判据⑥ 失败：SCHEMA_MIGRATIONS 的键集合 [' + migKeys.join(',') + '] 与 MIGRATION_ADDED_PATHS 的键集合 ['
        + rbKeys.join(',') + '] 不一致 ⇒ 迁移了但回不回去（每个迁移版本都必须有对应的回退路径声明）');
    }
    // 迁移体里被写入 / 删除的字段（独立扫描赋值目标，不用实现里的解析器）
    const assigned = {};
    const body2 = stripComments(migNow['2'] ? migNow['2'].text : '');
    const topOf = (raw) => {
      const m = /^d\.([A-Za-z_$][\w$]*)/.exec(raw);
      if (m) return m[1];
      const m2 = /^d\[(?:"([^"]+)"|'([^']+)')\]/.exec(raw);
      return m2 ? (m2[1] || m2[2]) : null;
    };
    const asgRe = /\bd\s*(?:\.\s*[A-Za-z_$][\w$]*|\[\s*(?:"[^"]*"|'[^']*')\s*\])+\s*=(?!=)/g;
    const delRe = /\bdelete\s+d\s*(?:\.\s*[A-Za-z_$][\w$]*|\[\s*(?:"[^"]*"|'[^']*')\s*\])+/g;
    let am;
    while ((am = asgRe.exec(body2)) !== null) {
      const top = topOf(am[0].replace(/\s+/g, ''));
      if (top) assigned[top] = true;
    }
    // ⚠️ **删除操作一律判红**（v4.0 · B1 变异验证 G9 实测漏网后补上）：
    //   原实现只把 delete 目标并进「新增未登记」集合 ⇒ 删掉一个**已登记**的字段（如 delete d.events）
    //   反而因为「已覆盖」而不判红 ⇒ 迁移体可以偷偷删字段 ⇒ 假绿。
    //   契约是「只增不删」⇒ 删除即违规，与它是否在路径声明里无关。
    const deleted = [];
    while ((am = delRe.exec(body2)) !== null) {
      // ⚠️ delRe 匹配到的是**整串**「delete d.events」⇒ 必须先剥掉 delete 关键字，
      //   否则 topOf() 收到的形如「deleted.events」（不以 d. 开头）⇒ 返回 null
      //   ⇒ 删除列表永远为空 ⇒ 判据恒绿（实测踩到：G9 变异漏网）。
      const raw = am[0].replace(/\s+/g, '').replace(/^delete/, '');
      const top = topOf(raw);
      if (top && deleted.indexOf(top) < 0) deleted.push(top);
    }
    if (deleted.length) {
      fail('判据⑥ 失败：迁移[2] 里出现**删除**操作（' + deleted.join(' / ') + '）⇒ 迁移只允许**新增**字段，不得删除既有数据');
    }
    // 路径声明里覆盖到的顶层名
    const covered = {};
    const ptext = rbNow['2'] ? rbNow['2'].text : '';
    const ps = /"([^"]*)"/g;
    let pm;
    while ((pm = ps.exec(ptext)) !== null) covered[String(pm[1]).split('.')[0]] = true;
    const uncovered = Object.keys(assigned).filter(k => !covered[k]);
    if (uncovered.length) {
      fail('判据⑥ 失败：迁移[2] 新增的字段 ' + uncovered.join(' / ') + ' 未被 MIGRATION_ADDED_PATHS 覆盖 ⇒ 回滚后数据无法与迁移前逐字相同');
    } else if (migKeys.join(',') === rbKeys.join(',')) {
      pass('判据⑥ 迁移表与回退路径表键集合一致，且路径声明覆盖迁移[2] 新增的全部字段（'
        + (Object.keys(assigned).join('/') || '无') + '）');
    }
  }

} else {
  // 文件缺失的错误已在上面报过（core / store 任一缺失时本块不进）
}

if (failed) {
  console.error('\nschema2 门禁: FAIL（' + failed + ' 项不通过）');
  process.exit(1);
}
console.log('\nschema2 门禁: PASS（_qFp 未变 + 迁移[1] 未变 + 迁移[2] 无学习数据写操作 + DATA_SCHEMA_VERSION=2 + 独立键前缀不冲突 + 两表键集合一致）');
