#!/usr/bin/env node
/**
 * scripts/gen-shixi-core.js —— 从 src/js/02-core.js 抽取 shixi-core 内核，生成 packages/shixi-core/index.js
 *
 * 为什么是这个方向（阶段 5 的关键设计取舍）：
 *   · index.html 的产品承诺是「零依赖、零构建、双击即用，全部逻辑与样式在一个文件里」
 *     （README 明写）。若让 index.html 用 script src 加载 packages/shixi-core/index.js，
 *     就新增了一个外链 —— 与既有 bank-ext.js（那是题库数据，缺失可降级）性质不同：
 *     内核是应用逻辑，缺失则主脚本块执行到 const FSRS = window.ShixiCore.FSRS 就炸，应用半残。
 *   · 但「同一份实现」又必须保证（否则客户端与服务端各写一份排程，到期日必然漂移）。
 *
 * 双向抽取：index.html 是内核的真相源（内联其中），packages/shixi-core/index.js
 *   由本脚本从 index.html 抽取生成（生成物，不手改，重跑本脚本即可）。
 *   于是 Node 侧 require 的与浏览器侧内联的，是同一段字符，两端口径必然一致。
 *
 * 抽取契约（改内核时必须同步）：
 *   index.html 中必须有且仅有一对标记（各占一行、行首、行尾无余量）：
 *     // shixi-core:begin  ...内核代码...  // shixi-core:end
 *   标记之间就是内核全文（含 IIFE 包裹）。
 *   ⚠️ 用 **JS 注释**形式，**不用** `<!-- -->`：
 *     ES 规范保留的「HTML-like comment」规则下，`<!--` 开启单行注释、`-->` 会注释掉**下一整行**。
 *     内核代码里若出现 `-->`（例如注释里的箭头），会被**静默吞掉** ⇒ 隐患且难查。
 *
 * 用法：node scripts/gen-shixi-core.js
 *   （被 require 时只导出 extract()，不写文件 —— 见下方说明）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
// ⚠️ 真相源（v3.78.0）：index.html 已是**构建产物** ⇒ 内核真相源搬到 src/js/02-core.js。
//   （阶段 5 时真相源是 index.html 的内联段；目录重构后 index.html 由 src/ 生成，
//     再从生成物里抽内核就成了「从产物抽产物」的循环依赖。）
const srcPath = path.join(ROOT, 'src', 'js', '02-core.js');
const outPath = path.join(ROOT, 'packages', 'shixi-core', 'index.js');

const BEGIN = '// shixi-core:begin';
const END = '// shixi-core:end';

// ⚠️ 用**行首锚定**（^ + 行尾）而不是 indexOf 子串匹配：
//   否则代码里出现 `// shixi-core:beginXYZ` 这类子串时会误匹配 ⇒ 抽错区间。
const findMarker = (text, marker) => {
  const re = new RegExp('^' + marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'm');
  const m = re.exec(text);
  return m ? m.index : -1;
};

/**
 * 从 index.html 的标记段抽取内核，产出**完整产物文件内容**（含头部说明注释）。
 *
 * ⚠️ 导出为函数的理由（盲审 A「一般 2」）：
 *   生成物门禁要验证「真相源改了却忘了重抽」⇒ 需要拿**当前** index.html 现跑**真实**抽取逻辑，
 *   与入库产物比对。若门禁自己复刻一份抽取逻辑 ⇒ 两份实现可能漂移，验证就失去意义。
 *   ⇒ 单一实现，门禁直接 require 本函数。
 *
 * @param {string} html index.html 全文
 * @returns {string} 产物文件内容
 */
function extract(html) {
  // html = 含 shixi-core 标记段的源码全文（现为 src/js/02-core.js）
  const i = findMarker(html, BEGIN);
  const j = findMarker(html, END);
  if (i < 0 || j < 0) {
    throw new Error('未找到 shixi-core 标记对（需为独占一行的 ' + BEGIN + ' / ' + END + '）');
  }
  if (j <= i) {
    throw new Error('shixi-core 标记顺序错误');
  }
  // ⚠️ 行尾统一为 LF：index.html 工作区是 CRLF（Windows），而头部用 '\n' 拼接
  //   ⇒ 产物会变成「头部 LF + 内核体 CRLF」的**混合行尾**（实测 CRLF=184 / LF=14）。
  //   混合行尾会让产物在不同工具/平台上表现不一致，也会掩盖真实漂移。
  //   ⇒ 这里显式归一为 LF，与 .gitattributes 的 `text eol=lf` 一致（入库与工作区都干净）。
  const body = html.slice(i + BEGIN.length, j)
    .replace(/^\r?\n/, '').replace(/\r?\n\s*$/, '')
    .replace(/\r\n/g, '\n');

  return [
    '/**',
    ' * shixi-core —— 自适应间隔重复（FSRS）纯函数内核',
    ' *',
    ' * 本文件是生成物：由 scripts/gen-shixi-core.js 从 index.html 的 shixi-core 标记段抽取。',
    ' * 真相源是 index.html 的 shixi-core:begin / shixi-core:end 标记段。',
    ' * 要改内核：改 index.html 的那一段，然后重跑 node scripts/gen-shixi-core.js。',
    ' *',
    ' * 用途：客户端 index.html 与将来的服务端共用同一份排程实现 ——',
    ' *   两端算出的「下次到期日」必须逐字一致，否则同一道题在两端的排程会漂移。',
    ' *',
    ' * 硬约束：零依赖 · 纯函数 · 无 DOM（只经 window.ShixiCore 对外暴露）。',
    ' */',
    '',
    body,
    ''
  ].join('\n');
}

module.exports = { extract, BEGIN, END };

// 直接执行时（node scripts/gen-shixi-core.js）才写文件；被 require 时只提供 extract()。
if (require.main === module) {
  const html = fs.readFileSync(srcPath, 'utf8');
  let out;
  try {
    out = extract(html);
  } catch (e) {
    console.error(String(e && e.message || e));
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, out, 'utf8');
  console.log('packages/shixi-core/index.js 已从 index.html 抽取生成:', out.length, '字符');
}
