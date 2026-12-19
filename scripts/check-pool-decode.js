#!/usr/bin/env node
/**
 * scripts/check-pool-decode.js —— bank-ext.js 池化序列化的「解码等价」门禁（T-38 P1 · 2026-12-04）
 *
 * 为什么要有这道闸门：bank-ext.js 自本批起是 `window.__SHIXI_BANK_POOLED = [字符串池, 池化数据]`
 *   + 文件尾 IIFE 解码器（重建 window.BANK_EXT 等十一池）。解码器有缺陷 ⇒ 十池**静默错位**
 *   （题干串到选项上 / qid 串题）⇒ 必须有机器判红的物理闸门，不能靠「记得抽查」。
 *
 * 判据（**decode∘encode = id**，与生成器实现独立 —— 判据与被测对象不得同口径）：
 *   ① vm 沙箱执行 bank-ext.js（window = ctx，与 check-qid-coverage 同款加载）⇒ 解码器重建十一池；
 *   ② 用**本门禁自己的 encode 实现**对解码结果重新编码 ⇒ 与文件里的池化数据**逐项深度一致**
 *     （任一池不一致 ⇒ 判红并指名池）；
 *   ③ 重新编码产生的池表必须与文件池表**完全一致**（首现顺序 + 零未使用条目）——
 *     解码器若把任何索引映射错，② ③ 必有一处崩。
 *   ⚠️ fail closed：文件缺 / 沙箱执行抛错 / __SHIXI_BANK_POOLED 缺失 / 任一池未重建 ⇒ 判红（不是跳过）。
 *   ⚠️ 不比对 git HEAD（判据源是「解码等价」这条不变量）⇒ 提交前后都成立。
 *
 * 变异验证（CHANGELOG v4.6.0）：篡改池表任一条目 / 删解码器 ⇒ 本门禁判红；还原 ⇒ 转绿。
 * 用法：node scripts/check-pool-decode.js     退出码 0 = PASS，1 = FAIL
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const TARGET = path.join(ROOT, 'bank-ext.js');

let failed = 0;
const fail = m => { console.error('✗ ' + m); failed++; };

// 十一池：**顺序必须与 parse_bank.js 的 __POOL_SOURCES 一致**（池表首现顺序由此决定）
const NAMES = ['BANK_EXT', 'ESSAY_BANK_EXT', 'YEAR_BANK_EXT', 'YEAR_ESSAY_EXT',
  'BANK_MULTI_EXT', 'YEAR_BANK_MULTI_EXT', 'BANK_MATCH_EXT', 'YEAR_BANK_MATCH_EXT',
  'BANK_CLOZE_EXT', 'YEAR_BANK_CLOZE_EXT', 'QFREQ_EXT'];

if (!fs.existsSync(TARGET)) {
  console.error('✗ bank-ext.js 不存在 ⇒ 先跑 node parse_bank.js');
  process.exit(1);
}

const ctx = { console };
ctx.window = ctx;
vm.createContext(ctx);
try {
  vm.runInContext(fs.readFileSync(TARGET, 'utf8'), ctx, { filename: 'bank-ext.js' });
} catch (e) {
  fail('bank-ext.js 沙箱执行抛错：' + (e && e.message ? e.message : String(e)));
}

const pair = ctx.window.__SHIXI_BANK_POOLED;
if (!Array.isArray(pair) || pair.length !== 2 || !Array.isArray(pair[0]) || !pair[1] || typeof pair[1] !== 'object') {
  fail('window.__SHIXI_BANK_POOLED 缺失或形态不对（应为 [字符串池, 池化数据]）⇒ 解码器契约破坏');
  process.exit(1);
}
const [list, data] = pair;

// v5.0.x（开源计划 B2）· 空产物 fail-closed：池表 0 条 ⇒ decode∘encode 恒等 ⇒ 此前会假绿
if (!list.length) {
  fail('池化数据为空（池表 0 条）⇒ 空产物不得放行（数据根/题源缺失？先跑 node parse_bank.js）');
  process.exit(1);
}

// ② 门禁自己的独立 encode（与生成器实现相互独立）
const seen = new Map();
const elist = [];
function enc(v) {
  if (typeof v === 'string' || typeof v === 'number') {
    if (!seen.has(v)) { seen.set(v, elist.length); elist.push(v); }
    return seen.get(v);
  }
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = enc(v[k]);
    return o;
  }
  return v;
}

let checked = 0;
for (const name of NAMES) {
  const pool = ctx.window[name];
  if (pool === undefined) { fail('window.' + name + ' 未被解码器重建 ⇒ 消费方将拿到 undefined'); continue; }
  const re = enc(pool);
  if (JSON.stringify(re) !== JSON.stringify(data[name])) {
    fail(name + '：解码结果重新编码 ≠ 文件池化数据 ⇒ 解码器有缺陷（索引误映射/形状错位）');
  } else {
    checked++;
  }
}

// ③ 池表一致性：首现顺序一致 + 零未使用条目
if (JSON.stringify(elist) !== JSON.stringify(list)) {
  const head = elist.filter((v, i) => list[i] !== v).length;
  fail('池表与解码后首现顺序不一致（前 ' + head + ' 条不匹配 / 文件 ' + list.length + ' 条 vs 重编码 ' + elist.length + ' 条）');
}

// ④ **价值真值对账**（外部真值源，抓「池表整体置换」这类结构性自洽的变异）：
//   池表被篡改（如两条互换）时，解码世界整体错位 ⇒ encode∘encode **依然自洽**（置换是不动点，变异实测踩中）
//   ⇒ 必须与**池化前的独立真值** parsed_bank.json 按 qid 逐字段核对（主库四池全覆盖；
//   年份卷池共享同一池表 ⇒ 主库对账已钉住池表真值，年份卷由 ②③ 连带守住）。
const PB_PATH = path.join(ROOT, 'parsed_bank.json');
if (!fs.existsSync(PB_PATH)) {
  fail('parsed_bank.json 不存在 ⇒ 真值对账失据（先跑 node parse_bank.js）');
} else {
  const pbank = JSON.parse(fs.readFileSync(PB_PATH, 'utf8'));
  // 主库三池（重建记录 = parsed_bank 记录的字段子集 ⇒ 按 qid 命中后逐字段深度比对）
  for (const [poolName, pbKey] of [['BANK_EXT', 'single'], ['BANK_MULTI_EXT', 'multi'], ['BANK_CLOZE_EXT', 'cloze']]) {
    const decoded = ctx.window[poolName] || {};
    const pb = pbank[pbKey] || {};
    let n = 0, bad = 0, miss = 0;
    for (const cid of Object.keys(decoded)) {
      const kn = decoded[cid] && decoded[cid].knowledge;
      if (!kn) continue;
      const byQid = {};
      for (const q of (pb[cid] || [])) byQid[q.qid] = q;
      for (const node of Object.keys(kn)) {
        for (const q of (kn[node] || [])) {
          n++;
          const src = q.qid !== undefined ? byQid[q.qid] : undefined;
          if (!src) { miss++; continue; }
          for (const f of Object.keys(q)) {
            if (JSON.stringify(q[f]) !== JSON.stringify(src[f])) { bad++; break; }
          }
        }
      }
    }
    if (bad) fail(poolName + ' 与 parsed_bank.json 按 qid 对账不一致 ' + bad + '/' + n + ' 条 ⇒ 池表被篡改或解码缺陷');
    if (miss) fail(poolName + ' 有 ' + miss + '/' + n + ' 条 qid 在 parsed_bank.json 中找不到 ⇒ 两产物不同源');
  }
  // 主观池：ext.essays[cid] 是 parsed_bank.essays[cid] 的**直通副本** ⇒ 按 cid 逐条深度比对
  {
    const decoded = ctx.window.ESSAY_BANK_EXT || {};
    const pb = pbank.essays || {};
    let n = 0, bad = 0;
    for (const cid of Object.keys(decoded)) {
      const arrD = decoded[cid] || [], arrS = pb[cid] || [];
      if (arrD.length !== arrS.length) { fail('ESSAY_BANK_EXT.' + cid + ' 条数 ' + arrD.length + ' ≠ parsed_bank ' + arrS.length); continue; }
      for (let i = 0; i < arrD.length; i++) {
        n++;
        if (JSON.stringify(arrD[i]) !== JSON.stringify(arrS[i])) bad++;
      }
    }
    if (bad) fail('ESSAY_BANK_EXT 与 parsed_bank.json 逐条比对不一致 ' + bad + '/' + n + ' 条');
  }
}

if (failed) {
  console.error('\n池化解码门禁: FAIL');
  process.exit(1);
}
console.log('✓ 池化解码门禁: PASS（' + checked + '/' + NAMES.length + ' 池 decode∘encode = id · 池表 ' + list.length +
  ' 条顺序一致 · 零未使用条目 · 十一池全部重建）');
process.exit(0);
