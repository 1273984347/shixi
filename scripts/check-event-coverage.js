#!/usr/bin/env node
/**
 * scripts/check-event-coverage.js —— v4.0 B2 批 · 学习事件覆盖门禁（事件层）
 *
 * 用途
 * ----
 * B2 批做「影子事件日志」：写路径打点、读路径零改动。核心纪律是
 *   「Store 的每一个写方法，要么打了学习事件，要么显式豁免并写明理由」。
 * 没有这道门禁，事件层会在后续迭代里静默漏采：
 *   新增一个写方法（改了 XP / 错题 / 排期）却忘了打点 ⇒ 线上事件流少一条数据，
 *   而应用侧没有任何报错能提示（与 qid 漏一个池同类：静默丢数据）。
 *
 * 判据（任一不满足 ⇒ 打印 ✗ 并 exit 1；全绿打印 ✓ 并 exit 0）
 * ------------------------------------------------------------------
 *   ① 覆盖完整性：扫描 src/js/03-store.js 得出「写方法集合」⇒ 每个写方法必须落在
 *      EVENT_SOURCES ∪ EVENT_EXEMPT 之内 ⇒ 否则判红并指名方法名。
 *   ② 登记 ≠ 打点（防假绿）：EVENT_SOURCES 里每个方法，其方法体内必须真的出现
 *      事件写入调用（形如 EventLog.append( ）⇒ 否则判红「登记了事件但源码里没有打点」。
 *   ③ 豁免必须有理由：EVENT_EXEMPT 每条的理由字段必须是非空字符串 ⇒ 否则判红。
 *   ④ 豁免清单逐条打印（审计用，防「把全部方法都豁免掉」）。
 *   ⑤ 事件身份不得用指纹：EventLog.append( 调用点里若把 _qFp(...) 当作身份
 *      （qid / cid / qtype）⇒ 判红。⚠ fp: this._qFp(...) 是允许的
 *      （fp 是本地落盘键）⇒ 判据必须能区分这两者。
 *
 * ⚠ 判据不得与被测实现同口径
 *   本脚本自带一套独立的源码扫描器（遮罩化 → 对象字面量切分 → 方法体括号配对 →
 *   写模式识别），不复用 src/js/03-store.js 里的任何解析函数，
 *   也不 require src/ 下的任何模块（连 EVENT_SOURCES / EVENT_EXEMPT 两张表都是
 *   从源码文本里解析出来的，而不是在 Node 里 eval 出来的 ⇒ 表被改坏/写歪时
 *   门禁会报错，而不是默默用一份内存里的正确副本判绿）。
 *
 * 写方法判定口径（与实测清单一致）
 * ------------------------------
 *   方法体内出现下列任一形态 ⇒ 该方法是写方法：
 *     · this.data.x = v（含嵌套 this.data.x.y = v、含复合赋值 += / -= 等）
 *     · this.data[k] = v（方括号紧跟 this.data 的形态）
 *     · delete this.data...
 *     · this.data = ...
 *     · this.save()（含 Store.save()）
 *
 * ⚠ 口径边界与取舍（务必读）
 *   1) 混合形态不计入覆盖判定：this.data.a[b] = v（点后跟方括号）在本口径下不算写操作
 *      ⇒ 相应方法要靠其它形态（纯点链赋值 / this.save()）才被判为写方法。
 *      理由：本仓现存写方法里，只有 _touchDaily 是「只靠混合形态写数据」，它属于
 *      「上层 recordXxx 的日账聚合写入点」⇒ 由上层打点更合理，计入判定会造成与
 *      主会话 EVENT_EXEMPT 清单的口径分歧（门禁红但无人能改）。
 *      取舍代价：新增一个「只靠混合形态写数据且不调 this.save()」的方法会被漏判
 *      ⇒ 门禁对此类方法输出一条 ⚠ 近邻提示（不计红），请人工确认。
 *   2) 模板字符串整体按「字面量」遮罩 ⇒ 模板插值里的代码不参与扫描。
 *      边界：若把写操作放进模板插值（本仓不存在此写法），本扫描器会漏判。
 *   3) 正则字面量按「前一有效字符」启发式识别 ⇒ 极端写法（如 a = b / c / d）
 *      可能被误判成正则起点。
 *   4) 方法识别覆盖三种形态：对象字面量简写方法 name(args) {...}、
 *      name: function(...){...}、name: (...) => {...}。Store 当前用第一种。
 *
 * ⚠ 参考清单的用法
 *   文件底部 REFERENCE_WRITE_METHODS 是「主会话实测过的 37 个写方法」清单。
 *   它仅用于自检对照（把本扫描器的结果与之比对，差异打印出来供人看），
 *   绝不用作判定依据（真相源改了清单不会变 ⇒ 拿它当判据就是假绿）。
 *
 * 用法：node scripts/check-event-coverage.js
 *   变异测试用（可选）：node scripts/check-event-coverage.js --store=<改坏的 store 源码副本路径>
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// ⚠ 可选参数 --store=<路径>：只用于**变异测试**（把 store 源码拷到别处改坏，验证门禁能判红）；
//   正常使用不传 ⇒ 指向仓库真相源。
const STORE_ARG = process.argv.slice(2).find(a => a.indexOf('--store=') === 0);
const STORE_SRC = STORE_ARG
  ? path.resolve(STORE_ARG.slice('--store='.length))
  : path.join(ROOT, 'src', 'js', '03-store.js');
const BT = String.fromCharCode(96);   // 反引号（源码里不便直接写）

let failed = 0;
const fail = (msg) => { console.error('✗ ' + msg); failed++; };
const ok = (msg) => console.log('  ✓ ' + msg);
const warn = (msg) => console.log('  ⚠ ' + msg);

// ==================================================================
// 一、源码遮罩化（独立实现；保留长度，便于按偏移回查原文）
// ==================================================================

/**
 * 把注释 / 字符串 / 模板串 / 正则字面量的内容涂成空格（引号保留），
 * 长度与原文一致 ⇒ 后续可按同一偏移从原文取真实字面量。
 * 结构扫描与写模式匹配一律跑在遮罩结果上 ⇒ 注释里的写入语句骗不过去。
 */
function maskSource(src) {
  const out = new Array(src.length);
  let i = 0;
  let prev = '';                    // 前一个「有效」字符（用于区分正则与除号）

  const blank = (from, to) => { for (let k = from; k < to && k < src.length; k++) out[k] = ' '; };

  while (i < src.length) {
    const c = src[i];

    // 行注释
    if (c === '/' && src[i + 1] === '/') {
      let j = i;
      while (j < src.length && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
      continue;
    }
    // 块注释
    if (c === '/' && src[i + 1] === '*') {
      let j = i + 2;
      while (j < src.length && !(src[j] === '*' && src[j + 1] === '/')) j++;
      j = Math.min(j + 2, src.length);
      blank(i, j);
      i = j;
      continue;
    }
    // 字符串 / 模板串：内容涂掉，引号保留
    if (c === '"' || c === "'" || c === BT) {
      const quote = c;
      out[i] = c;
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === '\\') {
          out[j] = ' ';
          if (j + 1 < src.length) out[j + 1] = ' ';
          j += 2;
          continue;
        }
        if (src[j] === '\n') break;                   // 非法字面量（换行）⇒ 当作结束
        if (src[j] === quote) break;
        out[j] = ' ';
        j++;
      }
      if (j < src.length && src[j] === quote) { out[j] = quote; j++; }
      i = j;
      prev = quote;
      continue;
    }
    // 正则字面量：前一有效字符属于「表达式起始位置」⇒ 视为正则起点
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.indexOf(prev) >= 0)) {
      let j = i + 1, inClass = false, closed = false;
      while (j < src.length) {
        const d = src[j];
        if (d === '\\') { j += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) { closed = true; j++; break; }
        else if (d === '\n') break;
        j++;
      }
      if (closed) {
        while (j < src.length && /[a-z]/.test(src[j])) j++;
        blank(i, j);
        i = j;
        prev = '/';
        continue;
      }
    }
    out[i] = c;
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  for (let k = 0; k < out.length; k++) if (out[k] === undefined) out[k] = ' ';
  return out.join('');
}

/** 在遮罩文本里做括号配对（返回配对区间），用于抽取对象字面量 / 方法体。 */
function matchBraces(masked, openIdx, openCh, closeCh) {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === openCh) depth++;
    else if (ch === closeCh) { depth--; if (depth === 0) return { start: openIdx, end: i + 1 }; }
  }
  return null;
}

/**
 * 把对象字面量的顶层条目切出来（顶层逗号分隔）。
 * ⚠ 口径：传入的文本是**已剥掉外层花括号**的对象内容 ⇒ 顶层逗号出现时
 *   括号深度为 0（嵌套内容深度 ≥ 1）⇒ 用 depth === 0 判定顶层。
 * 返回 [{ start, end }]，偏移相对传入文本。
 */
function splitTopLevelEntries(masked) {
  const entries = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < masked.length; i++) {
    const ch = masked[i];
    if (ch === '{' || ch === '[' || ch === '(') { depth++; continue; }
    if (ch === '}' || ch === ']' || ch === ')') { depth--; continue; }
    if (ch === ',' && depth === 0) {
      if (masked.slice(start, i).trim()) entries.push({ start, end: i });
      start = i + 1;
    }
  }
  if (masked.slice(start).trim()) entries.push({ start, end: masked.length });
  return entries;
}

// ==================================================================
// 二、抽取 Store 的方法
// ==================================================================

/**
 * 从源码里找出 const Store = { ... } 的对象字面体区间。
 * 兼容 Object.freeze({...}) 写法。找不到返回 null。
 */
function findObjectLiteral(src, masked, varName) {
  const re = new RegExp('(?:^|[^\\w$.])(?:const|let|var)\\s+' + varName
    + '\\s*=\\s*(?:Object\\.freeze\\s*\\(\\s*)?\\{');
  const m = re.exec(masked);
  if (!m) return null;
  const brace = masked.indexOf('{', m.index + m[0].length - 1);
  const b = matchBraces(masked, brace, '{', '}');
  if (!b) return null;
  return b;
}

/**
 * 把对象字面体切成方法条目：
 *   { name, bodyStart, bodyEnd }   （body 为方法体花括号区间，含花括号）
 * 支持三种形态：简写方法、name: function(){...}、name: (...) => {...}。
 */
function extractMethods(src, masked, objRange) {
  const inner = masked.slice(objRange.start + 1, objRange.end - 1);
  const innerBase = objRange.start + 1;
  const entries = splitTopLevelEntries(inner);
  const methods = [];
  for (const e of entries) {
    const seg = inner.slice(e.start, e.end);
    const segBase = innerBase + e.start;

    // 形态 A：简写方法 name(args) { ... }
    let m = /^\s*(?:async\s+)?(?:get\s+|set\s+)?([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/.exec(seg);
    let name = null, bodyOpen = -1;
    if (m) {
      name = m[1];
      bodyOpen = segBase + seg.indexOf('{', m.index + m[0].length - 1);
    } else {
      // 形态 B/C：name: function (...) { ... }  /  name: (...) => { ... }
      m = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*:\s*(?:function\s*)?(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*(?:=>|\{)/.exec(seg);
      if (m) {
        name = m[1];
        const braceRel = seg.indexOf('{', m.index);
        if (braceRel >= 0) bodyOpen = segBase + braceRel;
      }
    }
    if (!name || bodyOpen < 0) continue;
    const body = matchBraces(masked, bodyOpen, '{', '}');
    if (!body) continue;
    methods.push({ name, bodyStart: body.start, bodyEnd: body.end });
  }
  return methods;
}

// ==================================================================
// 三、写方法识别
// ==================================================================

const OP_ASSIGN = '(?:(?:\\+|-|\\*|\\/|%|\\*\\*|<<|>>|>>>|\\||&|\\^)?)=(?!=|>)';
// 纯点链赋值：this.data.a.b.c = v / this.data.a += v
const RE_WRITE_DOTCHAIN = new RegExp(
  '(?:^|[^\\w$.])this\\s*\\.\\s*data(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*)*\\s*' + OP_ASSIGN);
// this.data 整体赋值
const RE_WRITE_DATA_ASSIGN = /(?:^|[^\w$.])this\s*\.\s*data\s*=(?!=|>)/;
// 方括号紧跟 this.data 的赋值：this.data[k] = v
const RE_WRITE_DATA_INDEX = new RegExp(
  '(?:^|[^\\w$.])this\\s*\\.\\s*data\\s*\\[[^\]]*\\]\\s*' + OP_ASSIGN);
// 删除：delete this.data...
const RE_WRITE_DELETE = /\bdelete\s+this\s*\.\s*data/;
// 落盘：this.save() / Store.save()
const RE_WRITE_SAVE = /(?:^|[^\w$.])(?:this|Store)\s*\.\s*save\s*\(/;
// 近邻形态（不计入覆盖判定，仅提示）：this.data.a[b] = v
const RE_NEAR_MISS_MIXED = new RegExp(
  '(?:^|[^\\w$.])this\\s*\\.\\s*data(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*)+\\s*\\[[^\]]*\\]\\s*' + OP_ASSIGN);

/** 判断一个方法体（遮罩后）是不是写方法；返回命中的形态名（便于报错定位）。 */
function classifyMethod(bodyMasked) {
  const hits = [];
  if (RE_WRITE_DATA_ASSIGN.test(bodyMasked)) hits.push('this.data = …');
  if (RE_WRITE_DOTCHAIN.test(bodyMasked)) hits.push('this.data.x = …');
  if (RE_WRITE_DATA_INDEX.test(bodyMasked)) hits.push('this.data[k] = …');
  if (RE_WRITE_DELETE.test(bodyMasked)) hits.push('delete this.data…');
  if (RE_WRITE_SAVE.test(bodyMasked)) hits.push('this.save()');
  return hits;
}

// ==================================================================
// 四、解析 EVENT_SOURCES / EVENT_EXEMPT 两张表（从源码文本解析，不 eval）
// ==================================================================

/** 取字符串字面量的内容（去掉引号）。 */
function literalText(raw) {
  const m = /^(['"])((?:\\.|(?!\1)[^\\])*)\1$/.exec(raw.trim());
  if (!m) return null;
  return m[2];
}

/** 从源码里抽出对象字面量（顶层常量）并切成条目。 */
function parseTable(src, masked, varName) {
  const range = findObjectLiteral(src, masked, varName);
  if (!range) return null;
  const inner = masked.slice(range.start + 1, range.end - 1);
  const innerBase = range.start + 1;
  const entries = splitTopLevelEntries(inner);
  const out = {};
  for (const e of entries) {
    const segMasked = inner.slice(e.start, e.end);
    const segBase = innerBase + e.start;
    const km = /^\s*(?:(['"])([^'"]*)\1|([A-Za-z_$][\w$]*))\s*:/.exec(segMasked);
    if (!km) continue;
    // 键：标识符取遮罩文本；带引号的键回原文取（遮罩会把内容涂掉）
    let key = km[1] ? null : km[3];
    if (km[1]) {
      const rawKey = src.slice(segBase + km.index, segBase + km.index + km[0].length);
      key = literalText(rawKey);
      if (key == null) continue;
    }
    // 值区间：从冒号后到条目末尾
    const colonRel = segMasked.indexOf(':', km.index + km[0].length - 1);
    if (colonRel < 0) continue;
    const valStart = segBase + colonRel + 1;
    const valMasked = segMasked.slice(colonRel + 1);
    const values = [];
    const vm = /^\s*(\[|['"])/.exec(valMasked);
    if (vm && vm[1] === '[') {
      const openAbs = valStart + valMasked.indexOf('[');
      const arr = matchBraces(masked, openAbs, '[', ']');
      if (arr) {
        const arrMasked = masked.slice(arr.start, arr.end);
        const re = /(['"])((?:\\.|(?!\1)[^\\])*)\1/g;
        let mm;
        while ((mm = re.exec(arrMasked)) !== null) {
          values.push(src.slice(arr.start + mm.index, arr.start + mm.index + mm[0].length));
        }
      }
    } else if (vm) {
      // 单字符串值：在遮罩文本里做引号配对（内容已涂白但引号保留）⇒ 精确截到结束引号，
      // 避免把条目尾部的注释/空白一并切进字面量（否则字面量解析失败 ⇒ 假红）。
      const quote = vm[1];
      const from = valStart + valMasked.indexOf(quote);
      let end = -1;
      for (let i = from + 1; i < masked.length; i++) {
        if (masked[i] === quote) { end = i; break; }
      }
      if (end < 0) continue;
      values.push(src.slice(from, end + 1));
    }
    out[key] = values;
  }
  return out;
}

// ==================================================================
// 五、读取源码 & 主流程
// ==================================================================

if (!fs.existsSync(STORE_SRC)) {
  fail('缺文件：src/js/03-store.js');
  console.error('\n事件覆盖门禁: FAIL（1 项不满足）');
  process.exit(1);
}

const src = fs.readFileSync(STORE_SRC, 'utf8');
const masked = maskSource(src);

// ---------- 扫描 Store 的方法 ----------
const storeRange = findObjectLiteral(src, masked, 'Store');
if (!storeRange) {
  fail('在 src/js/03-store.js 里找不到 Store 对象字面量 ⇒ 无法扫描写方法（门禁失真）');
  console.error('\n事件覆盖门禁: FAIL（1 项不满足）');
  process.exit(1);
}
const methods = extractMethods(src, masked, storeRange);
const methodByName = {};
for (const m of methods) methodByName[m.name] = m;

const writeMethods = {};
const nearMiss = [];
for (const m of methods) {
  const bodyMasked = masked.slice(m.bodyStart, m.bodyEnd);
  const hits = classifyMethod(bodyMasked);
  if (hits.length) writeMethods[m.name] = hits;
  else if (RE_NEAR_MISS_MIXED.test(bodyMasked)) nearMiss.push(m.name);
}

console.log('  —— 扫描结果（src/js/03-store.js）——');
console.log('     Store 方法数：' + methods.length + '　写方法数：' + Object.keys(writeMethods).length);
if (nearMiss.length) {
  warn('近邻形态（点后跟方括号的写入，不计入覆盖判定，请人工确认是否需要打点）：' + nearMiss.join(' / '));
}

// ---------- 读取两张登记表 ----------
const sourcesRaw = parseTable(src, masked, 'EVENT_SOURCES');
const exemptRaw = parseTable(src, masked, 'EVENT_EXEMPT');

if (!sourcesRaw) {
  fail('在 src/js/03-store.js 顶层找不到 EVENT_SOURCES 表 ⇒ 事件登记表未落地（请先落地再跑本门禁）');
}
if (!exemptRaw) {
  fail('在 src/js/03-store.js 顶层找不到 EVENT_EXEMPT 表 ⇒ 豁免登记表未落地（请先落地再跑本门禁）');
}

const sources = sourcesRaw || {};
const exempt = exemptRaw || {};
const sourceNames = Object.keys(sources);
const exemptNames = Object.keys(exempt);

// ==================================================================
// 判据 ①：覆盖完整性
// ==================================================================
const writeNames = Object.keys(writeMethods);
const unregistered = writeNames.filter(n => !(n in sources) && !(n in exempt));
if (unregistered.length) {
  fail('判据① 失败：这些写方法既不在 EVENT_SOURCES 也不在 EVENT_EXEMPT 里 ⇒ '
    + unregistered.join(' / ')
    + '（命中形态：' + unregistered.map(n => n + '→' + writeMethods[n].join('+')).join('；') + '）'
    + ' ⇒ 要么给它们打学习事件，要么写明豁免理由');
} else {
  ok('判据① 全部写方法都已登记（写方法 ' + writeNames.length + ' 个，登记 ' + (sourceNames.length + exemptNames.length) + ' 条）');
}

// ==================================================================
// 判据 ②：登记了事件的方法，方法体内必须真的有打点（防假绿）
// ==================================================================
const RE_APPEND_CALL = /(?:^|[^\w$.])EventLog\s*\.\s*append\s*\(/;
const noAppend = [];
for (const name of sourceNames) {
  const m = methodByName[name];
  if (!m) continue;                       // 表里登记了 Store 上不存在的方法 ⇒ 另行提示
  const bodyMasked = masked.slice(m.bodyStart, m.bodyEnd);
  if (!RE_APPEND_CALL.test(bodyMasked)) noAppend.push(name);
}
if (noAppend.length) {
  fail('判据② 失败：这些方法登记了事件，但方法体内没有 EventLog.append( 调用 ⇒ '
    + noAppend.join(' / ') + ' ⇒ 登记了事件却没打点（假绿）');
} else if (sourceNames.length) {
  ok('判据② EVENT_SOURCES 里每个方法的方法体内都有 EventLog.append( 打点');
}

// 表里登记了 Store 上不存在的方法（多半是拼错）⇒ 提示（不判红：覆盖完整性由判据①兜住）
const ghost = sourceNames.concat(exemptNames).filter(n => !methodByName[n]);
if (ghost.length) {
  warn('EVENT_SOURCES / EVENT_EXEMPT 里登记了 Store 上找不到的方法（多半是名字拼错）：' + ghost.join(' / '));
}

// 同时出现在两张表里 ⇒ 矛盾，判红
const both = sourceNames.filter(n => n in exempt);
if (both.length) {
  fail('判据① 失败：这些方法同时出现在 EVENT_SOURCES 与 EVENT_EXEMPT 里 ⇒ ' + both.join(' / ')
    + ' ⇒ 同一方法既打点又豁免，登记自相矛盾');
}

// ==================================================================
// 判据 ③：豁免必须有理由（理由必须是非空字符串）
// ==================================================================
const badReason = [];
for (const name of exemptNames) {
  const vals = exempt[name] || [];
  const reasons = vals.filter(v => /^['"]/.test(v)).map(v => literalText(v));
  if (!reasons.length) badReason.push(name + '（理由不是字符串字面量）');
  else if (!reasons.join('').trim()) badReason.push(name + '（理由为空串）');
}
if (badReason.length) {
  fail('判据③ 失败：EVENT_EXEMPT 里这些条目的理由不是非空字符串 ⇒ ' + badReason.join(' / ')
    + ' ⇒ 豁免必须写明理由（否则等于悄悄把写方法藏起来）');
} else if (exemptNames.length) {
  ok('判据③ EVENT_EXEMPT 每条都有非空理由（' + exemptNames.length + ' 条）');
}

// ==================================================================
// 判据 ④：豁免清单逐条打印（审计用）
// ==================================================================
console.log('  —— EVENT_EXEMPT 豁免清单（逐条审计）——');
if (!exemptNames.length) {
  console.log('     （豁免表为空）');
} else {
  for (const name of exemptNames) {
    const reasons = (exempt[name] || []).filter(v => /^['"]/.test(v)).map(v => literalText(v)).join('');
    console.log('     · ' + name + ' —— ' + (reasons.trim() || '（理由缺失！）'));
  }
}

// ==================================================================
// 判据 ⑤：事件身份不得用指纹（fp 允许；qid / cid / qtype 不允许）
// ==================================================================
// ⚠ 扫描范围：**全文件**（不只 Store 方法体）
//   原因：身份对象可能在**顶层辅助函数**里构造（如 eventIdentityOf），
//   再整体传进 EventLog.append( ⇒ 只扫 append 实参会漏（变异测试实证：M3 漏网）。
//   故本判据在两个层面上查：
//     (a) 全文件任意对象里 **qid / cid / qtype 三个键**的取值表达式里出现 _qFp( … )
//         ⇒ 判红（键名 fp 不在检查集合内 ⇒ fp: this._qFp(…) 合法放行）；
//     (b) 全文件里名为 qid / cid / qtype 的**变量**被赋值成含 _qFp( … ) 的表达式
//         ⇒ 判红（覆盖「先算指纹存进变量、再当身份传出去」的间接写法）。

/** 从 idx 起，取「到下一个顶层分隔符为止」的表达式文本。 */
function exprUntilBreak(text, idx) {
  let depth = 0, end = idx;
  for (let i = idx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{' || ch === '[' || ch === '(') { depth++; continue; }
    if (ch === '}' || ch === ']' || ch === ')') { if (depth === 0) break; depth--; continue; }
    if (ch === ',' && depth === 0) break;
    if (ch === '\n' && depth === 0) break;
    end = i + 1;
  }
  return text.slice(idx, end);
}

/** 把偏移换算成「文件:行」便于人工定位。 */
function lineOf(offset) {
  let line = 1;
  for (let i = 0; i < offset && i < src.length; i++) if (src[i] === '\n') line++;
  return line;
}

const IDENTITY_KEYS_RE = /(^|[,{\s])(['"]?)(qid|cid|qtype)\2\s*:/g;
const fpAsIdentity = [];

// (a) 对象属性：qid / cid / qtype 的取值里出现 _qFp(
let km;
while ((km = IDENTITY_KEYS_RE.exec(masked)) !== null) {
  const key = km[3];
  const valStart = km.index + km[0].length;
  const val = exprUntilBreak(masked, valStart);
  if (/_qFp\s*\(/.test(val)) {
    fpAsIdentity.push({ where: '第 ' + lineOf(km.index) + ' 行 身份键 ' + key + ': 用 _qFp(…) 当身份', at: km.index });
  }
}
// (b) 变量赋值：名为 qid / cid / qtype 的变量被赋成含 _qFp( 的表达式
const FP_VAR_RE = /(?:^|[^\w$.])(qid|cid|qtype)\s*=\s*[^;{}\n]*?_qFp\s*\(/g;
let vm;
while ((vm = FP_VAR_RE.exec(masked)) !== null) {
  fpAsIdentity.push({ where: '第 ' + lineOf(vm.index) + ' 行 变量 ' + vm[1] + ' = …_qFp(…)', at: vm.index });
}

if (fpAsIdentity.length) {
  fail('判据⑤ 失败：事件身份用到了指纹 _qFp(…) ⇒ ' + fpAsIdentity.map(x => x.where).join(' / ')
    + ' ⇒ 身份三元组必须是 cid / qid / qtype（qid 为稳定题目标识）；'
    + 'fp 只能作为本地落盘键使用（fp: this._qFp(…) 是允许的）');
} else {
  ok('判据⑤ 事件身份未使用指纹（qid / cid / qtype 均非 _qFp(…) 派生；fp 作为落盘键放行）');
}

// ==================================================================
// 自检：与参考清单比对（仅供人看，不作判据）
// ==================================================================
const REFERENCE_WRITE_METHODS = [
  'load', 'rollbackPreImport', '_applyMigrations', 'rollbackToV1', '_migrate', '_syncExamDayMirror',
  'setActiveTrack', 'addTrack', 'updateTrack', 'removeTrack', '_fsrsMigrateAll', '_sanitizeImported',
  '_checkDailyReset', 'addXp', 'setNodeProgress', 'unlockAchievement', 'recordCorrect', 'recordWrong',
  'recordQuizDone', 'recordWriteDone', 'logSpeed', 'recordExamScore', 'markBackup', 'toggleFlag',
  'clearFlags', 'addWrong', 'recordAnswer', 'srsCorrect', 'clearWrongBook', 'reviewEnroll',
  'reviewCorrect', 'recordNodeAnswer', 'cardRemember', 'cardForget', 'saveResumeSession',
  'clearResumeSession', 'incrementDailyTask'
];
const refSet = new Set(REFERENCE_WRITE_METHODS);
const scanSet = new Set(writeNames);
const onlyScan = writeNames.filter(n => !refSet.has(n));
const onlyRef = REFERENCE_WRITE_METHODS.filter(n => !scanSet.has(n));
console.log('  —— 与参考实测清单的自检对照（仅提示，不作判据）——');
console.log('     扫描得到 ' + writeNames.length + ' 个写方法；参考清单 ' + REFERENCE_WRITE_METHODS.length + ' 个');
console.log('     仅扫描得到（清单未列）：' + (onlyScan.join(' / ') || '（无）'));
console.log('     仅清单列出（扫描未得）：' + (onlyRef.join(' / ') || '（无）'));

if (failed) {
  console.error('\n事件覆盖门禁: FAIL（' + failed + ' 项不满足）');
  process.exit(1);
}
console.log('\n事件覆盖门禁: PASS（写方法全部登记 + 登记方法确有打点 + 豁免均有理由 + 身份未用指纹）');
process.exit(0);
