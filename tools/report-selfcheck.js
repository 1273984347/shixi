/**
 * 时习 · 报告类交付物内部自洽对拍（诊断工具，非测试套件）
 *
 * 用途：长报告/审计报告最容易出的错不是「事实错」，而是「**声明 ≠ 落地**」——
 *  §0 说 23 条，正文只有 22 条；某条债在清单里有、却没有对应详述；某条债被两个批次重复认领。
 *  这些机器一分钟能查完，人眼最容易漏。本脚本把「声明」与「实际」逐项绑成断言。
 *
 * 关键原则（务必保留）：**断言自身必须先自证能失败**——
 *  若某条断言写成「文件里出现过某词」这类恒真写法，它会永远报 OK，把真缺陷全掩盖掉。
 *  因此本脚本末尾会注入若干组故意破坏，确认对应断言确实变红。
 *
 * 用法：
 *   node tools/report-selfcheck.js                          校验默认报告
 *   node tools/report-selfcheck.js <报告路径>                校验指定报告
 *   node tools/report-selfcheck.js --no-mutate               跳过变异自证（用于非本仓格式报告）
 *
 * 退出码：0 = 自洽且断言可证伪；1 = 存在内部不自洽；2 = 断言恒真（校验器本身不可信）
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const DO_MUTATE = !args.includes('--no-mutate');
const target = args.find(a => !a.startsWith('--'));
const REPORT = target
  ? path.resolve(target)
  : path.join(__dirname, '..', 'docs', 'audit', '2026-10-25-技术债盘点报告.md');

if (!fs.existsSync(REPORT)) {
  console.error('报告不存在：' + REPORT);
  process.exit(2);
}

/** 从报告文本抽取结构化事实 */
function extract(text) {
  const all = [...text.matchAll(/TD-(\d{2})/g)].map(m => Number(m[1]));
  const unique = [...new Set(all)].sort((a, b) => a - b);
  const heads = [...text.matchAll(/^### TD-(\d{2})/gm)].map(m => Number(m[1]));
  const headSet = new Set(heads);
  const tableRows = [...text.matchAll(/^\| \*\*TD-(\d{2})\*\* \|/gm)].map(m => Number(m[1]));

  // 批次段：严格限定在 §6 之内（到 §7 为止），避免把后续正文的编号误当成批次归属
  const s6 = text.indexOf('## §6.');
  const s7 = text.indexOf('## §7.');
  const batchSection = text.slice(s6, s7 > s6 ? s7 : undefined);
  const byBatch = {};
  for (const b of ['批次 A', '批次 B', '批次 C']) {
    const i = batchSection.indexOf(b);
    const j = ['批次 A', '批次 B', '批次 C'].map(x => batchSection.indexOf(x)).filter(x => x > i).sort((a, c) => a - c)[0];
    const seg = batchSection.slice(i, j === undefined ? batchSection.length : j);
    // **只取每行第一列的编号**（`| TD-xx | ...`）——内容列里顺带提到的其他编号不算批次归属
    byBatch[b] = [...seg.matchAll(/^\| (TD-\d{2}) \|/gm)].map(m => m[1]);
  }

  const declMatch = text.match(/共得出 \*\*(\d+) 条技术债\*\*/);
  const declared = declMatch ? Number(declMatch[1]) : null;

  // 每条详述是否有工作量标注
  const headList = [...text.matchAll(/^### TD-(\d{2})/gm)];
  const blocks = text.split(/^### TD-\d{2}/m).slice(1);
  const missingEffort = [];
  blocks.forEach((blk, idx) => {
    const seg = blk.slice(0, 1500);
    if (!/工作量\s*[：:]?\s*(S|M|L)/.test(seg)) {
      missingEffort.push('TD-' + String(headList[idx][1]).padStart(2, '0'));
    }
  });

  // §4.2 正面结论条数
  const s42 = text.slice(text.indexOf('### 4.2 安全'), text.indexOf('### 4.3'));
  const claimM = s42.match(/(五|四|三|两|一)条正面结论/);
  const cnNum = { 一: 1, 两: 2, 三: 3, 四: 4, 五: 5 };
  const s42Claimed = claimM ? cnNum[claimM[1]] : null;
  const s42Actual = (s42.match(/^\d+\. \*\*/gm) || []).length;

  // §0 分档计数
  const tiers = { P0: 0, P1: 0, P2: 0, P3: 0 };
  const p0seg = text.slice(text.indexOf('## §2.'), text.indexOf('## §3.'));
  const p1seg = text.slice(text.indexOf('## §3.'), text.indexOf('## §4.'));
  const p2seg = text.slice(text.indexOf('## §5. P2'), text.indexOf('## §5.1'));
  const p3seg = text.slice(text.indexOf('## §5.1'), text.indexOf('## §6.'));
  const s4seg = text.slice(text.indexOf('## §4.'), text.indexOf('## §5.'));
  tiers.P0 = (p0seg.match(/^### TD-\d{2}/gm) || []).length;
  tiers.P1 = (p1seg.match(/^### TD-\d{2}/gm) || []).length;
  tiers.P2 = (s4seg.match(/^### TD-\d{2}[^\n]*【P2·/gm) || []).length
           + (p2seg.match(/^\| \*\*TD-\d{2}\*\* \|/gm) || []).length;
  tiers.P3 = (p3seg.match(/^\| \*\*TD-\d{2}\*\* \|/gm) || []).length;
  const tierClaim = {};
  for (const [k, v] of Object.entries(tiers)) {
    const m = text.match(new RegExp(`\\*\\*${k} · [^|]*\\*\\*\\s*\\|\\s*(\\d+)\\s*\\|`));
    tierClaim[k] = m ? Number(m[1]) : null;
  }

  return { all, unique, heads, headSet, tableRows, byBatch, declared, missingEffort,
           s42Claimed, s42Actual, tiers, tierClaim };
}

function check(text) {
  const r = extract(text);
  const fails = [];
  const ok = (cond, msg) => { if (!cond) fails.push(msg); };

  // 1. §0 声明条数 == 唯一编号数
  ok(r.declared !== null, '§0 未解析到「共得出 N 条技术债」声明');
  ok(r.declared === r.unique.length, `声明 ${r.declared} 条 != 实际唯一编号 ${r.unique.length} 条`);

  // 2. 编号连续无缺号
  const expected = r.unique.map((_, i) => i + 1);
  ok(JSON.stringify(r.unique) === JSON.stringify(expected), `编号不连续：${r.unique.join(',')}`);

  // 3. 详述小节与汇总表**不重叠**，且二者并集 == 全部编号（不硬编码分界，编号增减自动适配）
  const detailSet = [...r.headSet].sort((a, b) => a - b);
  const tset = [...new Set(r.tableRows)].sort((a, b) => a - b);
  const inter = detailSet.filter(n => tset.includes(n));
  ok(inter.length === 0, `详述小节与汇总表重叠：${inter.join(',')}`);
  const union = new Set([...detailSet, ...tset]);
  ok(union.size === r.unique.length && r.unique.every(n => union.has(n)),
    `详述∪表格未覆盖全部编号：覆盖 ${union.size} / 全部 ${r.unique.length}`);

  // 4. 汇总表集合 == 全部编号中「非详述」的那部分
  const wantTable = r.unique.filter(n => !r.headSet.has(n));
  ok(JSON.stringify(tset) === JSON.stringify(wantTable),
    `汇总表集合不符：实际 ${tset.join(',')} / 期望 ${wantTable.join(',')}`);

  // 6. 三批次并集 == 全部编号（转数字再比，避免「数字数组 vs 字符串数组」假红）
  const batchAll = [...new Set([].concat(r.byBatch['批次 A'], r.byBatch['批次 B'], r.byBatch['批次 C']))]
    .map(s => Number(s.replace('TD-', ''))).sort((a, b) => a - b);
  ok(JSON.stringify(batchAll) === JSON.stringify(r.unique),
    `批次并集 != 全部编号：批次 ${batchAll.join(',')} / 全部 ${r.unique.join(',')}`);

  // 7. 每个编号恰好归属一个批次
  const seen = {};
  for (const b of ['批次 A', '批次 B', '批次 C']) {
    for (const id of r.byBatch[b]) seen[id] = (seen[id] || 0) + 1;
  }
  const dup = Object.keys(seen).filter(k => seen[k] > 1);
  ok(dup.length === 0, `编号被多个批次重复归属：${dup.join(',')}`);

  // 8. 每条详述都有工作量标注
  ok(r.missingEffort.length === 0, `缺工作量标注：${r.missingEffort.join(',')}`);

  // 9. §4.2 标题声明的正面结论条数 == 实际列表项条数
  ok(r.s42Claimed !== null, '§4.2 标题未声明正面结论条数');
  ok(r.s42Claimed === r.s42Actual,
    `§4.2 标题声明 ${r.s42Claimed} 条正面结论，实际列出 ${r.s42Actual} 条`);

  // 10. §0 分档计数 == 正文实际条目数
  for (const k of Object.keys(r.tiers)) {
    ok(r.tierClaim[k] === r.tiers[k],
      `§0 分档 ${k} 声明 ${r.tierClaim[k]} 条，正文实际 ${r.tiers[k]} 条`);
  }

  return { fails, stats: { declared: r.declared, total: r.unique.length, detail: detailSet.length,
                            table: tset.length, tiers: r.tiers } };
}

const original = fs.readFileSync(REPORT, 'utf8');

console.log('=== 报告内部自洽对拍 ===');
console.log('目标：', REPORT);
const main = check(original);
console.log('统计:', JSON.stringify(main.stats));
if (main.fails.length) {
  console.log('FAIL:');
  main.fails.forEach(f => console.log('  - ' + f));
} else {
  console.log('PASS：声明 / 详述 / 汇总表 / 批次 四者一致');
}

if (DO_MUTATE) {
  console.log('\n=== 断言自证（变异必须 FAIL，否则该断言恒真）===');
  const mutations = [
    ['声明条数 +1', t => t.replace(/共得出 \*\*\d+ 条技术债\*\*/, m => m.replace(/\d+/, n => String(Number(n) + 1)))],
    ['删汇总表一行 TD-20', t => t.replace(/^\| \*\*TD-20\*\* \|.*$/m, '')],
    ['汇总表塞入表外编号 TD-99', t => t.replace(/^\| \*\*TD-20\*\* \|/m, '| **TD-99** | 占位 | 占位 | 占位 | 占位 | S |')],
    ['批次 A 删掉 TD-03', t => t.replace(/^\| TD-03 \|.*$/m, '')],
    ['批次 C 塞入重复编号 TD-01', t => t.replace(/^\| TD-02 \|/m, '| TD-01 | 占位 | 占位 | 占位 | 占位 |')],
    ['批次 B 塞入表外编号 TD-99', t => t.replace(/^\| TD-06 \|/m, '| TD-99 | 占位 | 占位 | 占位 | 占位 |')],
    ['详述 ID 改成表外编号', t => t.replace('### TD-09 ·', '### TD-99 ·')],
    ['§4.2 标题「五条」改「三条」', t => t.replace('### 4.2 安全：五条正面结论', '### 4.2 安全：三条正面结论')],
    ['§0 分档 P1 计数 -1', t => t.replace(/(\*\*P1 · 高优先\*\* \| )(\d+)/, (m, a, n) => a + (Number(n) - 1))],
    ['删 §5.1 表格一行 TD-23', t => t.replace(/^\| \*\*TD-23\*\* \|.*$/m, '')],
    ['删 §5.1 表格一行 TD-24', t => t.replace(/^\| \*\*TD-24\*\* \|.*$/m, '')],
    ['批次 B 删掉 TD-24', t => t.replace(/^\| TD-24 \|.*$/m, '')],
    ['§0 分档 P3 计数 -1', t => t.replace(/(\*\*P3 · 考后择机\*\* \| )(\d+)/, (m, a, n) => a + (Number(n) - 1))]
  ];
  let selfProofOk = true;
  for (const [name, mut] of mutations) {
    const mutated = mut(original);
    if (mutated === original) { console.log(`  ✗ ${name} :: 变异未生效（脚本自身 bug）`); selfProofOk = false; continue; }
    const res = check(mutated);
    if (res.fails.length) console.log(`  ✓ ${name} :: 正确变红（${res.fails[0]}）`);
    else { console.log(`  ✗ ${name} :: 仍为绿 ⇒ 该断言恒真`); selfProofOk = false; }
  }
  if (!selfProofOk) { console.log('\n结论：断言自证失败（存在恒真断言，校验器不可信）'); process.exit(2); }
}

console.log('\n结论：' + (main.fails.length ? '报告存在内部不自洽，需修' : '报告内部自洽 ✓  断言可证伪 ✓'));
process.exit(main.fails.length ? 1 : 0);
