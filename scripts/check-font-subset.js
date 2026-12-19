/**
 * scripts/check-font-subset.js —— 字体子集「题库高频字符覆盖」门禁（纯 Node，v3.105.0）
 *
 * 背景：v3.105.0 起字体子集的字符集口径改为**界面 chrome 集**（不再扫题库全量）
 *   ⇒ 好处：体积不再随题库无限增长；代价：**题库新增的常用字不再自动进子集**
 *   ⇒ 必须有门禁兜底，否则「体积固定」会变成「悄悄缺字」。
 *
 * 判据：题库出现频次 **top-1000 的「字种」**被子集覆盖 ≥ 99%（分母 = top-1000 字种数，
 *   不是全量出现次数 —— 种类数口径会区分「生僻字出现一次」与「常用字出现一万次」）。
 *   ⚠️ v3.109.0：body 子集补了题库高频 top-120 ⇒ 覆盖 99.40% → **99.90%**，阈值同步提到 99.5%。
 *
 * 数据源：
 *   - 子集字符集：src/styles/00-fonts-charset.json（**生成物**，由 build-fonts.py 产出）
 *   - 题库频次：bank-ext.js + parsed_bank.json + src/js/04-data.js 的 ≥25 字符字面量
 *     （口径与 scripts/font-subset-plan.py 的 Python 体检脚本一致）
 *
 * ⚠️ CI 顺序是 npm test → npm run build ⇒ 本门禁读到的是**入库**的清单 ⇒
 *   改了字体构建口径必须**同批**重跑 build-fonts.py 并提交清单，否则本门禁会拿旧清单判红
 *   —— 这正是期望行为（提示你补齐）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(ROOT, 'src', 'styles', '00-fonts-charset.json');
const TOP_N = 1000;
// v3.109.0：阈值由 99 提到 **99.5** ——
//   换口径后 body 子集只含界面 chrome 字符 ⇒ 题库 834 种字 fallback（频次 0.29%，用户看得见）。
//   v3.109.0 改为「补题库高频 top-120」（+89 KB，覆盖 → 99.91%），并把阈值提到 99.5%：
//   ⇒ 此后任何「**一批**新高频字没进子集」都会**当场判红**，取舍不再悄悄发生。
//   ⚠️ 为什么不是 99.8%：现状 99.90% ⇒ 99.8% 只容得下 **1 个字种**的偏差，题库一长就频繁误红
//   （判红变噪声 ⇒ 纪律失效）。99.5% 容 4 个字种，既严于原 99%（原 99% 对现状 99.40% 形同虚设），
//   又留得住余量。
const MIN_COVER = 99.5;

function read(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return ''; }
}

function main() {
  if (!fs.existsSync(MANIFEST)) {
    console.error('✗ 字体门禁：缺少 ' + path.relative(ROOT, MANIFEST));
    console.error('  ⇒ 跑 py -3 scripts/build-fonts.py 生成子集与清单（⚠️ 会覆盖 00-fonts.css，先备份）');
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const subset = new Set(manifest.chars || []);

  // 题库字符频次（口径与 font-subset-plan.py 一致）
  const freq = new Map();
  const add = (text) => {
    for (const ch of text) { if (ch === '\n' || ch === '\r' || ch === '\t') continue; freq.set(ch, (freq.get(ch) || 0) + 1); }
  };
  add(read(path.join(ROOT, 'bank-ext.js')));
  add(read(path.join(ROOT, 'parsed_bank.json')));
  const dataJs = read(path.join(ROOT, 'src', 'js', '04-data.js'));
  for (const m of dataJs.matchAll(/"([^"\\\n]{25,})"|'([^'\\\n]{25,})'/g)) {
    add(m[1] || m[2] || '');
  }
  if (!freq.size) { console.error('✗ 字体门禁：题库字符频次为空（bank-ext.js / parsed_bank.json 读不到？）'); process.exit(1); }

  const ranked = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, TOP_N);
  const covered = top.filter(([ch]) => subset.has(ch.codePointAt(0)));
  const pct = (covered.length / top.length) * 100;
  const missing = top.filter(([ch]) => !subset.has(ch.codePointAt(0))).map(([ch, n]) => ch + '×' + n);

  console.log('字体子集门禁：子集 ' + subset.size + ' 字符 | 题库 top-' + TOP_N + ' 字种覆盖 '
    + pct.toFixed(2) + '%（门槛 ' + MIN_COVER + '%）');
  if (pct + 1e-9 < MIN_COVER) {
    console.error('✗ 字体子集门禁未通过：题库高频字符覆盖不足');
    console.error('  缺失（字符×出现次数）前 60：' + missing.slice(0, 60).join(' '));
    console.error('  ⇒ 这些字会 fallback 到系统字体 ⇒ 界面/题干字体混排');
    console.error('  ⇒ 处理：py -3 scripts/build-fonts.py 重建子集与清单（⚠️ 先备份 00-fonts.css）');
    console.error('         或人工判断这些字是否值得进子集（体积 ≈ 0.63 KB/字符 base64）');
    process.exit(1);
  }
  if (missing.length) {
    console.log('  ⓘ 覆盖达标但有 ' + missing.length + ' 个 top-' + TOP_N + ' 字符未入子集（按门禁设计属可接受）：'
      + missing.slice(0, 20).join(' '));
  }

  // ── 第二项：display 子集必须覆盖「渲染实测收集到的全部 display 字形」──
  // ⚠️ 这项是 display 层的**硬判据**：新增 .zk-display 使用点后若没重跑收集脚本，
  //   那些字会 fallback 到圆体 ⇒ 界面出现字体混排。
  const glyphsFile = path.join(ROOT, 'src', 'styles', 'display-glyphs.json');
  const dManifestFile = path.join(ROOT, 'src', 'styles', '00-fonts-display-charset.json');
  if (fs.existsSync(glyphsFile) && fs.existsSync(dManifestFile)) {
    const gdata = JSON.parse(fs.readFileSync(glyphsFile, 'utf8'));
    // ⚠️ staleness 防护：改了 .zk-display 使用点却没重跑收集脚本 ⇒ 指纹不符 ⇒ 判红
    const { displaySrcHash } = require('./display-glyph-hash');
    const nowHash = displaySrcHash().hash;
    if (gdata.srcHash && gdata.srcHash !== nowHash) {
      console.error('✗ display 字形清单已过期（src 指纹不符）');
      console.error('  ⇒ 改了 .zk-display 使用点后必须重跑：node scripts/collect-display-glyphs.js → py -3 scripts/build-fonts.py → npm run build');
      process.exit(1);
    }
    const glyphs = gdata.glyphs || [];
    const dset = new Set(JSON.parse(fs.readFileSync(dManifestFile, 'utf8')).chars || []);
    const dmissing = glyphs.filter(c => !dset.has(c.codePointAt(0)));
    // emoji 不在 display 字体里是**预期**（必然 fallback 到系统 emoji 字体，与改前一致）
    // ⚠️ emoji 判定必须覆盖 U+2B00–2BFF（⭐=U+2B50、✔等符号区），
    //   否则 ⭐ 会被当成「缺字」误判红（v3.106.0 首跑即踩）。
    const isEmoji = (c) => /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE00}-\u{FE0F}]/u.test(c);
    const realMissing = dmissing.filter(c => !isEmoji(c));
    console.log('display 字形门禁：收集 ' + glyphs.length + ' 字 | 子集缺 ' + dmissing.length
      + '（其中 emoji ' + (dmissing.length - realMissing.length) + ' 属预期 fallback）');
    if (realMissing.length) {
      console.error('✗ display 子集未覆盖实际使用的字：' + realMissing.join(' '));
      console.error('  ⇒ 跑 node scripts/collect-display-glyphs.js 重新收集，再 py -3 scripts/build-fonts.py 重建');
      process.exit(1);
    }
  }

  console.log('✓ 字体子集门禁通过');
}

main();