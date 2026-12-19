/**
 * 生成物同步门禁（TD-01）
 *
 * 为什么不能用 `git diff --exit-code` 直接比：产物里带了**构建时刻**（`__BUILD_TS__`），
 * 而入库产物必然是在**提交之前**生成的 ⇒ 提交那一刻时间戳就变了 ⇒
 * 「重建结果」与「入库版本」在这行上**必然**不等 ⇒ 直接 diff 会恒红（且是噪声，不是真漂移）。
 * 这是「产物入库」与「产物含构建时刻」之间的固有矛盾：
 *   提交前构建 ⇒ 产物里的时刻属于**上一个**提交；
 *   提交后构建 ⇒ 产物会变，又得再提交一次，时刻又变了……（先有鸡还是先有蛋）。
 *
 * ⇒ 解法：**比对时把 `__BUILD_TS__` 的值替换成占位符**（不删行），其余内容逐字比。
 *   v3.58.0 修复：此前按「行包含 __BUILD_TS__」整行剔除，而手机版 stamp 行里
 *   `__BUILD_V__`（版本号）与时间戳注入在**同一行**（build-single.js）⇒ 整行免检，
 *   用旧版 index.html 构建手机版也能 PASS。现在只剔时间戳值，版本号参与比对。
 *   归一后仍能准确判出「改了源码/题源却忘了重建」——那才是这条门禁要抓的东西。
 *   行尾差异（Windows CRLF / Linux LF）也一并归一，否则又是纯噪声。
 *
 * 用法：node scripts/check-generated.js
 * 退出码：0 = 全部一致；1 = 有产物与入库版本不一致（打印具体文件）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const GENERATED = [
  'parsed_bank.json',
  'bank-ext.js',
  'templates-book.js',
  // v3.84.0：资料仓讲义记忆卡（产物在 src/data/ 下，由 scripts/build-lecture-cards.js 生成）
  'src/data/lecture-cards.js',
  // v3.110.0：课程插画图标（data URI 常量；由 scripts/build-course-icons.js 生成）
  'src/data/course-icons.js',
  // v4.3.0：界面图标**字面量路径表**（由 scripts/build-ui-icons.js 生成）
  //   ⚠️ 必须纳入门禁：改了 NODE_ICON_TYPE / 图标文件名却忘了重跑 ⇒ 应用引用到不存在的路径 ⇒ 破图。
  'src/data/ui-icon-paths.js',
  'shixi-mobile.html',
  // v3.78.0（目录重构）：index.html 改为**构建产物** —— 真相源是 src/（styles/ + js/），
  //   由 scripts/build-app.js 拼接生成。改了 src/ 却忘了重建 ⇒ 用户拿到旧版本 ⇒ 必须纳入门禁。
  'index.html',
  // v3.76.0（阶段 5）：shixi-core 内核的**抽取产物** —— 真相源是 src/js/02-core.js 的
  //   shixi-core:begin/end 标记段，本文件由 scripts/gen-shixi-core.js 生成。
  //   改了内核段却忘了重跑抽取脚本 ⇒ Node 侧（测试/未来服务端）与
  //   浏览器侧用**两份不同的内核** ⇒ 到期日口径分裂 ⇒ 必须纳入门禁。
  // v3.105.0：字体子集的**字符集清单** —— 真相源是 scripts/build-fonts.py 的采集口径（界面 chrome 集）。
  //   纯 Node 门禁 scripts/check-font-subset.js 读它算「题库 top-1000 高频字种覆盖」。
  //   ⚠️ CI 顺序是 npm test → npm run build ⇒ 门禁读**入库**的清单 ⇒ 必须随字体构建一起提交。
  'src/styles/00-fonts-charset.json',
  // v3.106.0：display 字体的字符集清单 + **渲染实测字形清单**（display 使用点的实际文本）
  'src/styles/00-fonts-display-charset.json',
  'src/styles/display-glyphs.json',
  'packages/shixi-core/index.js'
];

// 归一：① __BUILD_TS__ 的值换占位符（保留行内其余内容参与比对）② 行尾统一为 LF
function normalize(text) {
  return String(text)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/window\.__BUILD_TS__=(?:"[^"]*"|'[^']*')/, 'window.__BUILD_TS__="<BUILD_TS>"'))
    .join('\n');
}

let failed = 0;

// ============ 反向自证：真相源 vs 入库产物（盲审 A「一般 2」）============
// ⚠️ 为什么要这一段（盲审实测出的真实缺口）：
//   上面的比对方向是「工作区产物 vs HEAD 产物」⇒ 只能发现「生成物改了没提交」，
//   **发现不了「真相源（index.html）改了却忘了重跑抽取」**——此时工作区产物仍是旧的，
//   与 HEAD 一致 ⇒ 门禁给**错误绿灯**（实测：改 REQUEST_RETENTION 不重抽，门禁仍 PASS）。
//   ⇒ 这里补一条**反向**校验：拿**当前** index.html 现跑**真实抽取逻辑**
//     （直接调 scripts/gen-shixi-core.js 的抽取实现，不复刻逻辑），
//     与**入库产物**比对 ⇒ 「真相源改了没重抽」必红。
//   注：CI 全链另有兜底（npm test 的内联段==产物逐字比对 + npm run build 后重比），
//      但门禁文件头承诺的独立用法必须自己站得住 ⇒ 这一段是它兑现承诺的前提。
try {
  const gen = require(path.join(ROOT, 'scripts', 'gen-shixi-core.js'));
  if (typeof gen.extract !== 'function') {
    console.error('✗ scripts/gen-shixi-core.js 未导出 extract() —— 反向自证无法执行');
    failed++;
  } else {
    // ⚠️ 真相源是 src/js/02-core.js（v3.78.0 后 index.html 是构建产物，
    //   再从产物里抽内核就是「从产物抽产物」的循环依赖）。
    const coreSrc = fs.readFileSync(path.join(ROOT, 'src', 'js', '02-core.js'), 'utf8');
    const expected = gen.extract(coreSrc);
    let headCore = '';
    try {
      headCore = execFileSync('git', ['show', 'HEAD:packages/shixi-core/index.js'],
        { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch (e) {
      headCore = '';
    }
    if (!headCore) {
      console.error('✗ packages/shixi-core/index.js：未入库 —— 反向自证无法比对');
      failed++;
    } else if (normalize(headCore) === normalize(expected)) {
      console.log('✓ 真相源自证：src/js/02-core.js 内核段现抽取结果与入库产物一致');
    } else {
      console.error('✗ 真相源自证：src/js/02-core.js 内核段与入库的 packages/shixi-core/index.js 不一致');
      console.error('  ⇒ 改了内核段却忘了重跑 node scripts/gen-shixi-core.js？');
      failed++;
    }
  }
} catch (e) {
  console.error('✗ 真相源自证执行失败: ' + (e && e.message || e));
  failed++;
}

// ============ 反向自证二：src/ vs 入库 index.html（v3.78.0 目录重构）============
// ⚠️ index.html 现在是**构建产物**（真相源 src/）⇒ 同理要能抓「改了 src/ 却忘了重建」。
//   复用 scripts/build-app.js 的**真实**构建逻辑（不复刻拼接规则）⇒ 单一实现。
try {
  const app = require(path.join(ROOT, 'scripts', 'build-app.js'));
  if (typeof app.build !== 'function') {
    console.error('✗ scripts/build-app.js 未导出 build() —— src 反向自证无法执行');
    failed++;
  } else {
    const expected = app.build();
    let headIndex = '';
    try {
      headIndex = execFileSync('git', ['show', 'HEAD:index.html'],
        { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    } catch (e) { headIndex = ''; }
    if (!headIndex) {
      console.error('✗ index.html：未入库 —— src 反向自证无法比对');
      failed++;
    } else if (normalize(headIndex) === normalize(expected)) {
      console.log('✓ 真相源自证：src/ 现构建结果与入库 index.html 一致');
    } else {
      console.error('✗ 真相源自证：src/ 现构建结果与入库 index.html 不一致');
      console.error('  ⇒ 改了 src/ 却忘了重跑 node scripts/build-app.js？');
      failed++;
    }
  }
} catch (e) {
  console.error('✗ src 反向自证执行失败: ' + (e && e.message || e));
  failed++;
}

for (const f of GENERATED) {
  const abs = path.join(ROOT, f);
  if (!fs.existsSync(abs)) {
    console.error('✗ ' + f + '：工作区不存在（生成物缺失？）');
    failed++;
    continue;
  }
  let head;
  try {
    head = execFileSync('git', ['show', 'HEAD:' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (e) {
    console.error('✗ ' + f + '：未入库（git show HEAD:' + f + ' 失败）——生成物是否忘了提交？');
    failed++;
    continue;
  }
  const work = fs.readFileSync(abs, 'utf8');
  if (normalize(head) === normalize(work)) {
    console.log('✓ ' + f + '：与入库版本一致');
  } else {
    console.error('✗ ' + f + '：与入库版本不一致 —— 改了源码/题源但没有重建？');
    failed++;
  }
}

// ============ 发版版本号闸门（v3.86.0：把「记得改 Store.VERSION」变成可执行判据）============
// ⚠️ 为什么加这条：v3.84.0 / v3.85.0 **连续两批漏改** Store.VERSION（版本号停在 3.83.0），
//   而 AGENTS 铁律 4① 早就写着要改 ⇒ **纪律存在但没有物理闸门 ⇒ 必然复发**。
//   ⇒ 判据：src/js/03-store.js 的 Store.VERSION 必须等于 CHANGELOG 里**最新**的版本段号。
//   注：CHANGELOG 的新版本段**不一定排在最前**（历史段按批次插入）⇒ 取版本号最大者，不取首个匹配。
try {
  const storeSrc = fs.readFileSync(path.join(ROOT, "src", "js", "03-store.js"), "utf8");
  const vm = storeSrc.match(/VERSION:\s*"([0-9]+(?:\.[0-9]+)*)"/);
  // ⚠️ v3.112.0：**归档也要扫**——早期版本段会迁到 CHANGELOG-ARCHIVE.md（STRUCTURE 定 2000 行迁档），
  //   只扫 CHANGELOG.md ⇒ 迁档后「最大版本」可能反而变旧 ⇒ 版本号闸门误红。两份一起扫取最大者。
  const clFiles = ["CHANGELOG.md", "CHANGELOG-ARCHIVE.md"];
  const hasChangelog = clFiles.some(f => fs.existsSync(path.join(ROOT, f)));
  const clSrc = clFiles
    .map(f => { const p = path.join(ROOT, f); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : ""; })
    .join("\n");
  const vers = [];
  const re = /^###\s*v([0-9]+(?:\.[0-9]+)*)\s*[:：]/gm;
  let mm;
  while ((mm = re.exec(clSrc)) !== null) vers.push(mm[1]);
  const cmpV = (a, b) => {
    const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  };
  const latest = vers.sort(cmpV)[vers.length - 1];
  if (!vm) {
    console.error("✗ 版本号闸门：src/js/03-store.js 未解析到 Store.VERSION");
    failed++;
  } else if (!latest) {
    if (!hasChangelog) {
      console.log("· 版本号闸门：未发现 CHANGELOG*.md（公开快照不含内部变更日志）⇒ 跳过版本段比对（Store.VERSION=" + vm[1] + "）");
    } else {
      console.error("✗ 版本号闸门：CHANGELOG.md 未解析到任何版本段（### vX.Y.Z：）");
      failed++;
    }
  } else if (vm[1] !== latest) {
    console.error("✗ 版本号闸门：Store.VERSION = " + vm[1] + " ≠ CHANGELOG 最新版本 v" + latest);
    console.error("  ⇒ 忘了改 src/js/03-store.js 的 VERSION？（AGENTS 铁律 4①；个人页底部显示的就是它）");
    failed++;
  } else {
    console.log("✓ 版本号闸门：Store.VERSION = " + vm[1] + " = CHANGELOG 最新版本 v" + latest);
  }
} catch (e) {
  console.error("✗ 版本号闸门执行失败: " + (e && e.message || e));
  failed++;
}
if (failed) {
  console.error('\n生成物门禁: FAIL（' + failed + ' 个文件不一致）');
  process.exit(1);
}
console.log('\n生成物门禁: PASS（' + GENERATED.length + ' 个生成物与入库版本一致；已归一 __BUILD_TS__ 构建时刻值与行尾差异，版本号参与比对；真相源自证已执行）');
