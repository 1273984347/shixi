const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const P = {
  todos: path.join(ROOT, 'TODOS.md'),
  handover: path.join(ROOT, 'HANDOVER.md'),
  store: path.join(ROOT, 'src', 'js', '03-store.js'),
  changelog: path.join(ROOT, 'CHANGELOG.md'),
  archive: path.join(ROOT, 'CHANGELOG-ARCHIVE.md')
};

let failed = 0;
const fail = (msg) => { console.error('✗ ' + msg); failed++; };
const read = (p) => fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;

// ⓪ v5.0.x（开源计划 B4）：公开快照不含内部任务清单/交接文档 ⇒ 两者都不存在时跳过（私有仓两者都在 ⇒ 行为不变）
if (!fs.existsSync(P.todos) && !fs.existsSync(P.handover)) {
  console.log('· 清单门禁：未发现 TODOS.md / HANDOVER.md（公开快照不含内部任务清单）⇒ 跳过');
  process.exit(0);
}
// ① 文件存在
for (const k of ['todos', 'handover']) {
  if (!fs.existsSync(P[k])) fail((k === 'todos' ? 'TODOS.md' : 'HANDOVER.md') + ' 缺失 —— 收官必须维护任务清单与交接文档（AGENTS 铁律 4 ⑦）');
}
if (failed) { console.error('\n清单门禁: FAIL'); process.exit(1); }

const todos = read(P.todos);
const handover = read(P.handover);

// ② 必需分区
for (const sec of ['## 进行中', '## 待办', '## 已完成']) {
  if (!todos.includes(sec)) fail('TODOS.md 缺分区「' + sec + '」');
}

// ③ 逐表校验：每张任务表都必须有「必填内容列」（待办=验收口径 / 已完成=核实证据），
//    且**每行列数必须与表头一致**（防止少写一列还蒙混过关）。
const cellsOf = (line) => line.split('|').map(s => s.trim());
const lines = todos.split('\n');
const tables = [];
for (let i = 0; i < lines.length; i++) {
  const l = lines[i];
  if (!/^\s*\|/.test(l)) continue;
  const sep = lines[i + 1];
  if (!sep || !/^\s*\|[\s:|-]+\|\s*$/.test(sep)) continue;   // 表头下一行必须是分隔行
  const head = cellsOf(l);
  const body = [];
  let end = i + 1;
  for (let j = i + 2; j < lines.length && /^\s*\|/.test(lines[j]); j++) { body.push(lines[j]); end = j; }
  tables.push({ head, body, line: i + 1 });
  i = end;
}
let taskCount = 0;
for (const t of tables) {
  const accIdx = t.head.findIndex(c => c === '验收口径');
  const evIdx = t.head.findIndex(c => c === '核实证据');
  const col = accIdx >= 0 ? accIdx : evIdx;
  if (col < 0) { fail('TODOS.md 第 ' + t.line + ' 行的表缺「验收口径」或「核实证据」列 —— 没验收口径的任务不许登记'); continue; }
  if (t.body.length === 0) { fail('TODOS.md 第 ' + t.line + ' 行的表没有任何任务行'); continue; }
  taskCount += t.body.length;
  for (const row of t.body) {
    const c = cellsOf(row);
    if (c.length !== t.head.length) {
      fail('TODOS.md 第 ' + t.line + ' 行表：某任务行列数(' + (c.length - 2) + ') ≠ 表头列数(' + (t.head.length - 2) + ')：' + row.trim().slice(0, 60));
      continue;
    }
    const val = c[col];
    if (!val || val.length < 4) {
      fail('TODOS.md 第 ' + t.line + ' 行表：任务行缺「' + t.head[col] + '」：' + row.trim().slice(0, 60));
    }
  }
}
if (taskCount === 0) fail('TODOS.md 里没有任何任务行（T-xx 待办 / C-xx 已完成）');
// ⑥ 任务 ID 唯一性 + 待办∩已完成=∅（抓「任务做完了却还留在待办」这种漏更新）
const idTodo = [], idDone = [];
for (const t of tables) {
  const isTodo = t.head.includes('验收口径');
  const isDone = t.head.includes('核实证据');
  if (!isTodo && !isDone) continue;
  for (const row of t.body) {
    const id = cellsOf(row)[1];
    if (id) (isTodo ? idTodo : idDone).push(id);
  }
}
const allIds = idTodo.concat(idDone);
const dupIds = Array.from(new Set(allIds.filter((id, i) => allIds.indexOf(id) !== i)));
if (dupIds.length) fail('任务 ID 重复：' + dupIds.join(', ') + ' ⇒ 同一任务不能重复登记');
const overlap = idTodo.filter(id => idDone.includes(id));
if (overlap.length) fail('任务 ID 同时出现在待办与已完成：' + overlap.join(', ') + ' ⇒ 做完的任务必须从待办移除、移入已完成');

// ④ 跨文件一致性：TODOS「进行中」的任务 ID 集合 must equal HANDOVER「当前进行中」声明的集合
const sectionOf = (txt, headerRe) => {
  const arr = txt.split('\n');
  const i = arr.findIndex(l => headerRe.test(l));
  if (i < 0) return '';
  const out = [];
  for (let j = i + 1; j < arr.length && !/^##\s/.test(arr[j]); j++) out.push(arr[j]);
  return out.join('\n');
};
const idsIn = (txt) => (txt.match(/\b[TC]-\d+\b/g) || []).sort();
const todosDoing = idsIn(sectionOf(todos, /^##\s*进行中/));
const handDoing = idsIn(sectionOf(handover, /^##\s*三、当前进行中/));
if (todosDoing.join(',') !== handDoing.join(',')) {
  fail('「进行中」不一致：TODOS.md = [' + (todosDoing.join(',') || '空') + '] vs HANDOVER.md = [' + (handDoing.join(',') || '空') + '] ⇒ 交接文档必须同步声明当前进行中的任务');
}

// ⑤ 版本三方同源（CHANGELOG 早期段会迁到 CHANGELOG-ARCHIVE.md ⇒ 两份都要扫）
const storeTxt = read(P.store);
const sm = storeTxt && storeTxt.match(/VERSION:\s*"([^"]+)"/);
const storeVer = sm ? sm[1] : null;
if (!storeVer) fail('读不到 Store.VERSION（src/js/03-store.js）');

const verRe = /^### v(\d+)\.(\d+)\.(\d+)/gm;
let clVer = null;
for (const f of [P.changelog, P.archive]) {
  const txt = read(f);
  if (!txt) continue;
  const versions = Array.from(txt.matchAll(verRe)).map(m => [Number(m[1]), Number(m[2]), Number(m[3])]);
  for (const v of versions) {
    const s = v.join('.');
    if (!clVer) { clVer = s; continue; }
    const a = clVer.split('.').map(Number), b = v;
    if (b[0] > a[0] || (b[0] === a[0] && (b[1] > a[1] || (b[1] === a[1] && b[2] > a[2])))) clVer = s;
  }
}
if (!clVer) fail('CHANGELOG.md / CHANGELOG-ARCHIVE.md 里找不到任何版本段（### vX.Y.Z）');

const hm = handover.match(/应用版本\s*\|\s*[\x60]?(\d+\.\d+\.\d+)[\x60]?/);
const hoVer = hm ? hm[1] : null;
if (!hoVer) fail('HANDOVER.md 读不到「应用版本」声明（表格行形如 | 应用版本 | 3.112.0 |）');

if (storeVer && clVer && storeVer !== clVer) {
  fail('版本不同源：Store.VERSION = ' + storeVer + ' ≠ CHANGELOG 最新版本段 = ' + clVer);
}
if (storeVer && hoVer && storeVer !== hoVer) {
  fail('版本不同源：Store.VERSION = ' + storeVer + ' ≠ HANDOVER.md 声明 = ' + hoVer
    + ' ⇒ 改版本号后必须回填交接文档（AGENTS 铁律 4 ⑦）');
}

if (failed) {
  console.error('\n清单门禁: FAIL');
  process.exit(1);
}
console.log('清单门禁: PASS（分区完整 + ' + taskCount + ' 个任务行都带必填列 + 进行中两文件一致 + 版本三方同源 '
  + storeVer + ' = ' + clVer + ' = ' + hoVer + '）');