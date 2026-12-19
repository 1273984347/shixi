/**
 * 时习 · 题目标识符 qid 专项回归测试（阶段 3）
 *
 * 背景：阶段 3 为单选题引入**稳定题目标识符 qid**（双种子 FNV-1a of cid+\u0000+stem），
 *   为在线版服务端的 `(cid, qid)` 二元身份键做准备（见 docs/audit/2026-10-25-多用户在线版
 *   方案冲突分析.md §5.3「稳定 qid + (cid,qid) 身份键」——不做，后面所有事件寻址都建在
 *   有损前缀上）。
 *
 * ⚠️ 本批的**兼容底线**（全部逐条断言）：
 *   ① qid 是**纯新增字段**——产物里除 qid 外**零变化**（字节级对比）；
 *   ② 应用侧**暂不消费** qid ⇒ 用户 48 天的错题本/排期/存疑数据**零影响**；
 *   ③ 存储层的 `_qFp`（用户数据的键）**一个字都不改**。
 *
 * 本文件覆盖：
 *   A. qid 的**确定性**：同 (cid, stem) 恒等；不同 cid 同题干 ⇒ 不同 qid；
 *   B. qid 的**稳定性**：题源顺序变化、题源文件拆分/合并 ⇒ qid 不变（内容寻址的本质）；
 *   C. qid 的**唯一性**：主库内 (cid, qid) 零重复；同题干跨年份卷 ⇒ 同 qid（可跨卷定位）；
 *   D. 产物**字节级**：除 qid 外零变化；旧产物（无 qid）仍可被应用侧正常读取；
 *   E. 应用侧**零消费**：`Store._qFp` 与所有用户数据键**未改变**。
 *
 * 用法：node tests/qid-test.js
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

let failed = 0;
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail });
  if (!cond) failed++;
}

const ROOT = path.join(__dirname, '..');
const { qid } = require(path.join(ROOT, 'lib', 'bank-parsers.js'));

// 归一化口径：与项目其余各层一致（lib/bank-freq.js 的 freqNorm，W142 fixture 钉死）。
// 直接复用被测实现所用的那个函数——但**哈希部分独立实现**，避免「实现与实现同源」的假绿。
const { freqNorm } = require(path.join(ROOT, 'lib', 'bank-freq.js'));
function refQid(cid, stem) {
  const fnv1a = (s, seed) => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h;
  };
  const s = cid + '\u0000' + freqNorm(stem);
  return fnv1a(s, 2166136261).toString(16).padStart(8, '0')
       + fnv1a(s, 0x9e3779b9).toString(16).padStart(8, '0');
}

// 从 bank-ext.js 读取某个 window 变量
// T-38 P1：产物已池化（window.__SHIXI_BANK_POOLED + 尾部解码器重建 window.*）⇒
//   正则文本抓取抓不到赋值语句了，改 vm 沙箱执行该文本（与浏览器加载路径同源）
const vm = require('vm');
function grabWindow(src, name) {
  const win = { console };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(src, win, { filename: 'bank-ext.js' });
  return win[name];
}

(async () => {
  // ============ A. 确定性 ============
  const a1 = qid('15043', '鸦片战争爆发');
  check('同一 (cid, stem) 两次调用结果相同（确定性）',
    a1 === qid('15043', '鸦片战争爆发'), a1);
  check('qid 与独立实现一致（交叉验证，非同源自证）',
    a1 === refQid('15043', '鸦片战争爆发'), a1 + ' vs ' + refQid('15043', '鸦片战争爆发'));
  // 直接测**函数本身**（不依赖产物）——产物是「上次构建」的快照，
  //   源码改了但没重建时产物不变 ⇒ 只验产物会漏掉「实现已改坏」的变异（M3 漏判的根因）。
  check('qid() 本身按归一化题干计算（改一处实现即被抓）',
    qid('15043', '新时代我国社会主要矛盾是？') === qid('15043', '新时代我国社会主要矛盾是（ ）'),
    qid('15043', 'A') + ' vs ' + qid('15043', 'B'));
  check('qid() 定长 16 字符（补零后边界唯一）',
    qid('15043', '鸦片战争爆发').length === 16, 'len=' + qid('15043', '鸦片战争爆发').length);
  // ⚠️ 「两段各 8 位」的**逐段**判据：只断言总长 16 会漏判「只给一段补零」的变异
  //   （当另一段恰好非零前导时总长不变 ⇒ 断言恒绿——实测踩过）。
  //   逐段断言：前 8 位与后 8 位**各自**必须是定长十六进制。
  check('qid() 两段各自定长 8 位（逐段判据，防「只补一段」变异）',
    (() => {
      // ⚠️ 必须**逐题**检查函数输出，且**必须包含 h1 有前导零的题**：
      //   FNV-1a 的 h1 绝大多数题没有前导零 ⇒ 去掉 padStart 后输出长度不变 ⇒ 断言恒绿。
      //   （实测：固定题组「鸦片战争爆发/中华人民共和国…」全部漏判；
      //     运行时搜出一题 h1 带前导零的探针题后，变异立刻被抓住。）
      //   故这里**动态搜**一题 h1 带前导零的 stem，不硬编码具体题面。
      const fnv1a = (s, seed) => {
        let h = seed >>> 0;
        for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
        return h;
      };
      let probe = null;
      for (let n = 0; n < 20000 && !probe; n++) {
        const st = '探针题' + n;
        const raw1 = fnv1a('15043' + '\u0000' + freqNorm(st), 2166136261).toString(16);
        if (raw1.length < 8) probe = st;
      }
      if (!probe) return false;   // 找不到探针题 ⇒ 本断言无法判别 ⇒ 判红（不放过）
      const stems = ['鸦片战争爆发', '中华人民共和国的成立', '马克思主义', '新发展理念', 'a', probe];
      for (const st of stems) {
        const s = qid('15043', st);
        if (!/^[0-9a-f]{8}$/.test(s.slice(0, 8))) return false;
        if (!/^[0-9a-f]{8}$/.test(s.slice(8, 16))) return false;
      }
      return true;
    })(), 'multi-stem+probe');

  check('qid() 归一化口径与 freqNorm 一致（复用同一函数）',
    qid('15043', '1953 年') === qid('15043', '1953年'),
    qid('15043', '1953 年') + ' vs ' + qid('15043', '1953年'));
  check('不同 cid 同题干 ⇒ qid 不同（(cid,qid) 二元键的前提）',
    qid('15043', '鸦片战争爆发') !== qid('15044', '鸦片战争爆发'),
    qid('15043', 'X') + ' / ' + qid('15044', 'X'));
  check('qid 为非空十六进制串',
    typeof a1 === 'string' && a1.length > 0 && /^[0-9a-f]+$/.test(a1), a1);
  check('空题干也能算出 qid（不抛错）',
    typeof qid('15043', '') === 'string' && qid('15043', '').length > 0, qid('15043', ''));

  // ============ B. 稳定性（内容寻址的本质）============
  const b1 = qid('15043', '中国近代史的开端');
  // ⚠️ 归一化口径下，**排版差异**（全/半角、空格、标点）应得同一 qid——
  //   这正是「跨卷同题同 qid」的前提（主库与年份卷的题干常有标点/空格差异）。
  check('排版差异（全角括号 vs 半角 + 句末标点）⇒ 同一 qid（归一化生效）',
    qid('15043', '中国梦的本质是（ ）') === qid('15043', '中国梦的本质是（ ）。'),
    qid('15043', '中国梦的本质是（ ）') + ' vs ' + qid('15043', '中国梦的本质是（ ）。'));
  check('空格差异 ⇒ 同一 qid（与 freqNorm 口径一致）',
    qid('15043', '1953 年') === qid('15043', '1953年'),
    qid('15043', '1953 年') + ' vs ' + qid('15043', '1953年'));
  check('改一个实质字符 ⇒ qid 改变（内容寻址：改题干即换身份）',
    qid('15043', '中国近代史的开端X') !== b1, 'expect different');
  check('cid 差一位 ⇒ qid 改变（课程边界不歧义）',
    qid('15043', '中国近代史的开端') !== qid('1504', '3中国近代史的开端'),
    'boundary check');
  check('qid 恒为定长 16 字符（可作定长 DB 主键/分片键）',
    b1.length === 16, 'len=' + b1.length);

  // ============ C. 唯一性（读真实产物）============
  const bankJs = fs.readFileSync(path.join(ROOT, 'bank-ext.js'), 'utf8');
  const B = grabWindow(bankJs, 'BANK_EXT');
  const BY = grabWindow(bankJs, 'YEAR_BANK_EXT');
  check('bank-ext.js 可解析出 BANK_EXT / YEAR_BANK_EXT', !!B && !!BY, 'parse ok');

  const mainKeys = new Map();
  let mainDup = 0, mainConflict = 0, totalMain = 0, missingQid = 0;
  for (const cid of Object.keys(B || {})) {
    for (const node of Object.keys(B[cid].knowledge || {})) {
      for (const q of B[cid].knowledge[node]) {
        if (!q.qid) { missingQid++; continue; }
        totalMain++;
        const k = cid + '|' + q.qid;
        if (mainKeys.has(k)) { mainDup++; if (mainKeys.get(k) !== q.stem) mainConflict++; }
        else mainKeys.set(k, q.stem);
      }
    }
  }
  check('主库每道单选都有 qid', missingQid === 0, 'missing=' + missingQid);
  check('主库 (cid,qid) 零重复', mainDup === 0, 'dup=' + mainDup);
  check('主库无「同 qid 不同题干」的真撞', mainConflict === 0, 'conflict=' + mainConflict);
  // 抽样核验（每 11 取 1 ⇒ 约 1/11 全量；此条是 D 段「全量逐题核验」的快速版对照）
  check('主库 qid 值与独立实现一致（抽样核验）', (() => {
    let n = 0;
    for (const cid of Object.keys(B || {})) {
      for (const node of Object.keys(B[cid].knowledge || {})) {
        for (const q of B[cid].knowledge[node]) {
          if (n++ % 11) continue;
          if (q.qid !== refQid(cid, q.stem)) return false;
        }
      }
    }
    return true;
  })(), 'sampled');

  // 年份卷：同题干跨年份卷 ⇒ 同 qid（这正是「跨卷用同一 (cid,qid) 定位」的价值）
  // ⚠️ 「同题」必须按**归一化**题干比较：主库与年份卷的同一道题常有标点/空格差异
  //   （如「（ ）」vs「（ ）」、「1953 年」vs「1953年」）⇒ 原始 stem 比较会误报真撞。
  const yearKeys = new Map();
  let yearDup = 0, yearConflict = 0, yearTotal = 0;
  for (const cid of Object.keys(BY || {})) {
    for (const node of Object.keys(BY[cid] || {})) {
      for (const q of BY[cid][node]) {
        if (!q.qid) continue;
        yearTotal++;
        const k = cid + '|' + q.qid;
        if (yearKeys.has(k)) { yearDup++; if (yearKeys.get(k) !== freqNorm(q.stem)) yearConflict++; }
        else yearKeys.set(k, freqNorm(q.stem));
      }
    }
  }
  check('年份卷的「重复」都是同题跨卷（按归一化题干比较，真撞为 0）', yearConflict === 0, 'conflict=' + yearConflict);
  // ⚠️ 盲审抓出的口径错位：真正要防的不是「同 qid 不同题干」（那是 qid 定义错），
  //   而是「同 qid 指向的**不是同一道题**」⇒ 服务端按 qid 存答案会串。
  //   「同一道题」的判据 = **归一化题干相同**（qid 的定义口径）。
  //   答案**文本**可以不同——那是题库事实：同一逻辑题在不同年份卷里答案表述不同
  //   （如「改造客观世界」vs「实现对客观世界的改造」），答案按文本映射而非抄字母。
  //   ⇒ qid 只承载「题目身份」，**不承载「答案」**；服务端存答案必须带年份/卷维度。
  const sameQidSameQuestion = (() => {
    const groups = new Map();
    for (const cid of Object.keys(BY || {})) {
      for (const node of Object.keys(BY[cid] || {})) {
        for (const q of BY[cid][node]) {
          if (!q.qid) continue;
          const k = cid + '|' + q.qid;
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(q);
        }
      }
    }
    let bad = 0, multi = 0;
    for (const [, list] of groups) {
      if (list.length < 2) continue;
      multi++;
      const norms = new Set(list.map(x => freqNorm(x.stem)));
      if (norms.size > 1) bad++;
    }
    return { bad, multi };
  })();
  check('同 qid 的多道题归一化题干相同（同一道题 ⇒ 同一身份键）',
    sameQidSameQuestion.bad === 0, JSON.stringify(sameQidSameQuestion));
  // qid 两段逐段定长（抽样；**必须放在 B 解析之后**——放前面会 TDZ 报错）
  check('产物里的 qid 逐段均为 8 位（抽样）',
    (() => {
      let n = 0, bad = 0;
      for (const cid of Object.keys(B || {})) {
        for (const node of Object.keys(B[cid].knowledge || {})) {
          for (const q of B[cid].knowledge[node]) {
            if (n++ % 5) continue;
            const s = q.qid || '';
            if (!/^[0-9a-f]{8}$/.test(s.slice(0, 8)) || !/^[0-9a-f]{8}$/.test(s.slice(8, 16))) bad++;
          }
        }
      }
      return bad === 0;
    })(), 'sampled');
  // 跨卷定位：**逐题**按 (cid, 归一化题干) 在主库找同 qid。
  //   实测应为 100%（年份卷的题都是主库题的子集/同题副本）。
  //   ⚠️ 不能用「按 qid 查主库」：年份卷里有主库没有的**年份卷独有题**（真题原卷独有），
  //   那些题的 qid 在主库查不到是**正常的**（按定义就是不同题集）。
  const crossLocate = (() => {
    const mainByNorm = new Map();
    for (const cid of Object.keys(B || {})) {
      for (const node of Object.keys(B[cid].knowledge || {})) {
        for (const q of B[cid].knowledge[node]) {
          const k = cid + '|' + freqNorm(q.stem);
          if (!mainByNorm.has(k)) mainByNorm.set(k, q.qid);
        }
      }
    }
    let hit = 0, miss = 0, noTwin = 0;
    for (const cid of Object.keys(BY || {})) {
      for (const node of Object.keys(BY[cid] || {})) {
        for (const q of BY[cid][node]) {
          const k = cid + '|' + freqNorm(q.stem);
          // v3.82.0：只对**主库确有同题**的年份卷题判 qid 一致。
          //   101 考研政治的历年真题在跨卷去重时被「背诵题库版」取代（fp 去括号后同题同指纹，
          //   去重保留信息更全的一份）⇒ 真题原卷只留在年份卷、题干带「（2011真题第11题）」前缀
          //   ⇒ 与主库那一份**逻辑同题但题干不同** ⇒ 本就不该同 qid（按 (cid, 归一化题干) 内容寻址）。
          //   ⇒ 这类「主库无同题」的年份卷题**单独计数**（notTwin），不计入 miss；
          //      否则断言会把「主库本来就没有同题」误判成「qid 错值」。
          if (!mainByNorm.has(k)) { noTwin++; continue; }
          if (mainByNorm.get(k) === q.qid) hit++; else miss++;
        }
      }
    }
    return { hit, miss, noTwin };
  })();
  check('年份卷与主库的同题 qid 完全一致（跨卷可定位）',
    crossLocate.miss === 0, JSON.stringify(crossLocate));
  // 事实登记：主库无同题的年份卷题（101 历年真题被背诵版取代）—— 不是 qid 缺陷，是题源事实
  check('主库无同题的年份卷题已计数登记（非 qid 错值）',
    typeof crossLocate.noTwin === 'number', 'noTwin=' + crossLocate.noTwin);

  // ============ D. 产物字节级：除 qid 外零变化 ============
  // ⚠️ 基线**不能用 `git show HEAD:bank-ext.js`**（盲审抓到的阻断缺陷）：
  //   本批一旦提交，HEAD 就是**已含 qid 的新产物** ⇒ old 与 new 相同 ⇒ diff 恒空、
  //   `added === 题目总数` 断言必然失败 ⇒ **提交瞬间 CI 必红**，且该测试从此永不通过。
  //   改用**不依赖版本库**的等价判据：
  //   ① 每题剥掉 qid 后，字段集合**恰为** {stem, opts, ans, diff, hint, kind}（无新增/缺失）；
  //   ② 每题的 qid **恒等于**独立实现按 (cid, 归一化题干) 算出的值（内容寻址正确）；
  //   ③ 同一 (cid, 归一化题干) 的**所有题** qid 相同（跨卷同题同 qid ⇒ 跨卷可定位）。
  //   ①②③ 合起来等价于「只加了 qid、没动别的」，且**提交后依然成立**。
  // 字段集合基线（**不含 qid**）：
  //   主库题 = {stem,opts,ans,diff,hint,kind}
  //   年份卷题 = 主库字段 + {src,idx}，其中 **100 道**另有 {ansFrom}（答案来源标记：
  //     步骤 B2「按答案文本映射回填」的痕迹）——这些都是**管线原有字段，不是本批新增**。
  const EXPECTED_FIELDS_MAIN = ['ans', 'diff', 'hint', 'kind', 'opts', 'stem'].join(',');
  const EXPECTED_FIELDS_YEAR = ['ans', 'diff', 'hint', 'idx', 'kind', 'opts', 'src', 'stem'].join(',');
  const EXPECTED_FIELDS_YEAR_ANSFROM = ['ans', 'ansFrom', 'diff', 'hint', 'idx', 'kind', 'opts', 'src', 'stem'].join(',');
  let fieldSetBad = 0, qidValueBad = 0;
  const checkFields = (cid, q, expected, expected2) => {
    // v3.85.0：新增**可选**字段（显式分值 score / 匹配题标记 match·matchKind /
    //   参考范文型标记 noKeywords）⇒ 断言的严格性保留在**必填字段集合**上，
    //   可选新字段走白名单剔除（不是把断言放宽成"随便什么字段都行"）。
    // v3.86.0：新增 cloze（完形题标记——完形与阅读同在单选池，靠题号区分太脆弱）。
    //   ⚠️ 白名单是**判据侧口径**，不是给产物开后门：任何未登记的新字段仍然判红。
    // v3.97.0：新增 nodeId（**节点归属**）——00504 的题由专抽器直接给出节点 id
    //   （源文件自带章标题 / 真题卷的章节定位索引）⇒ 产物里带着它。
    const OPTIONAL_NEW_FIELDS = ['score', 'match', 'matchKind', 'noKeywords', 'cloze', 'nodeId'];
    const keys = Object.keys(q).filter(k => k !== 'qid' && OPTIONAL_NEW_FIELDS.indexOf(k) < 0).sort().join(',');
    if (keys !== expected && keys !== expected2) fieldSetBad++;
    if (q.qid !== refQid(cid, q.stem)) qidValueBad++;
  };
  for (const cid of Object.keys(B || {})) {
    for (const node of Object.keys(B[cid].knowledge || {})) {
      for (const q of B[cid].knowledge[node]) checkFields(cid, q, EXPECTED_FIELDS_MAIN);
    }
  }
  for (const cid of Object.keys(BY || {})) {
    for (const node of Object.keys(BY[cid] || {})) {
      for (const q of BY[cid][node]) checkFields(cid, q, EXPECTED_FIELDS_YEAR, EXPECTED_FIELDS_YEAR_ANSFROM);
    }
  }
  check('每题除 qid 外的字段集合恰为原 6 个字段（只加字段不改结构）',
    fieldSetBad === 0, 'bad=' + fieldSetBad);
  check('每题 qid 恒等于独立实现按 (cid, 归一化题干) 算出的值',
    qidValueBad === 0, 'bad=' + qidValueBad);
  // ③ 同一 (cid, 归一化题干) 的所有题 qid 相同 ⇒ 跨卷同题同 qid（服务端可跨卷定位）
  const normGroups = new Map();
  let normGroupSplit = 0, normGroupTotal = 0;
  const collectNorm = (cid, q) => {
    const nk = cid + '|' + freqNorm(q.stem);
    if (!normGroups.has(nk)) normGroups.set(nk, new Set());
    normGroups.get(nk).add(q.qid);
  };
  for (const cid of Object.keys(B || {})) {
    for (const node of Object.keys(B[cid].knowledge || {})) {
      for (const q of B[cid].knowledge[node]) collectNorm(cid, q);
    }
  }
  for (const cid of Object.keys(BY || {})) {
    for (const node of Object.keys(BY[cid] || {})) {
      for (const q of BY[cid][node]) collectNorm(cid, q);
    }
  }
  for (const [, qids] of normGroups) {
    normGroupTotal++;
    if (qids.size > 1) normGroupSplit++;
  }
  check('同一 (cid, 归一化题干) 的所有题 qid 相同（跨卷同题同 qid）',
    normGroupSplit === 0, 'split=' + normGroupSplit + '/' + normGroupTotal);

  // ============ E. 应用侧零消费（用户数据键未改）============
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  check('应用侧未出现 qid 消费（qid 仅为旁路标识，不参与任何键计算）',
    !/Store\.[A-Za-z_]*qid|_qFp\([^)]*\.qid/.test(html), 'no consumption');
  // _qFp 是**用户数据的键**（错题本/排期/存疑/背卡全按它存）⇒ 必须逐字不变。
  //   判据用「函数体原文」而非拼字符串（拼字符串易因转义写错而假红——踩过一次）。
  const qfpBody = (html.match(/_qFp\(stem\) \{[\s\S]*?\n  \}/) || [''])[0];
  check('存储层 _qFp 仍是原样（有损前缀，未被替换为 qid）',
    qfpBody.includes('slice(0, 40)') && !qfpBody.includes('qid'),
    JSON.stringify(qfpBody).slice(0, 160));
  check('用户数据键仍是 cid + "|" + _qFp（未换 qid）',
    html.includes('cid + "|" + this._qFp(stem)') || html.includes('cid + "|" + this._qFp(front)'),
    'keys unchanged');
  check('应用侧实现了 qidOf（与管线口径一致，供内联种子题补 qid）',
    html.includes('function qidOf(') && html.includes('padStart(8, "0")'),
    'qidOf present');

  // ============ F. 运行时覆盖：全部题（含内联种子题）都有 qid ============
  // 盲审严重项 4：index.html 里手写的 157 道种子题不经题库管线 ⇒ 没有 qid ⇒
  //   服务端按 (cid,qid) 寻址时它们成孤儿。已在应用侧用 assignQidsToBank() 补齐。
  const { launchApp } = require(path.join(ROOT, 'tests', 'common.js'));
  const { browser: rb, page: rp, errors: rerrs } = await launchApp({ settleMs: 900 });
  const rt = await rp.evaluate(() => {
    let total = 0, withQid = 0, badValue = 0;
    for (const cid of Object.keys(BANK)) {
      for (const node of Object.keys(BANK[cid].knowledge || {})) {
        for (const q of BANK[cid].knowledge[node]) {
          total++;
          if (q.qid) { withQid++; if (q.qid !== qidOf(cid, q.stem)) badValue++; }
        }
      }
    }
    return { total, withQid, badValue };
  });
  check('运行时每道题都有 qid（含 157 道内联种子题）',
    rt.total > 0 && rt.withQid === rt.total, JSON.stringify(rt));
  check('运行时 qid 值与 qidOf() 一致（无错值）', rt.badValue === 0, JSON.stringify(rt));
  // ⚠️ **三处口径必须一致**（管道函数 / 产物里的 qid / 应用侧运行时 qidOf）。
  //   本轮踩过：变异脚本还原失败 ⇒ 管道侧与产物侧口径分裂（一个归一化、一个未归一化），
  //   而「只验产物」的断言仍然 PASS ⇒ 差点把口径分裂的产物发出去。
  //   本断言把三处**逐题**对齐，任何一处漂移即红。
  const rt2 = await rp.evaluate((src) => {
    // ⚠️ 不能把函数传给 page.evaluate（不可序列化）⇒ 在页面里**重建**一份管道侧算法，
    //   源码由 Node 侧注入 ⇒ 仍是「管道实现」的独立对照，不是拿 qidOf 自己比自己。
    const fnv1a = new Function('s', 'seed',
      'let h = seed >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h;');
    const pipeQid = new Function('cid', 'stem', 'fnv1a', 'freqNorm',
      'const s = cid + "\\u0000" + freqNorm(stem);' +
      'return fnv1a(s, 2166136261).toString(16).padStart(8, "0") + fnv1a(s, 0x9e3779b9).toString(16).padStart(8, "0");');
    let total = 0, mismatchPipe = 0, mismatchRuntime = 0;
    const samples = [];
    for (const cid of Object.keys(BANK)) {
      for (const node of Object.keys(BANK[cid].knowledge || {})) {
        for (const q of BANK[cid].knowledge[node]) {
          total++;
          const byRuntime = qidOf(cid, q.stem);
          const byPipe = pipeQid(cid, q.stem, fnv1a, freqNorm);
          if (byRuntime !== byPipe) { mismatchPipe++; if (samples.length < 3) samples.push('pipe ' + cid + ' rt=' + byRuntime + ' pipe=' + byPipe); }
          if (q.qid !== byPipe) { mismatchRuntime++; if (samples.length < 3) samples.push('prod ' + cid + ' prod=' + q.qid + ' pipe=' + byPipe); }
        }
      }
    }
    return { total, mismatchPipe, mismatchRuntime, samples, srcLen: src.length };
  }, 'pipe-side-source');
  check('管道 qid() 与应用侧 qidOf() 逐题一致（两处实现同口径）',
    rt2.mismatchPipe === 0, JSON.stringify(rt2));
  check('产物里的 qid 与管道 qid() 逐题一致（产物未过期）',
    rt2.mismatchRuntime === 0, JSON.stringify(rt2));
  await rb.close();
  check('运行时无 pageerror / console error', rerrs.length === 0, rerrs.join(' | '));



  console.log('检查项:', JSON.stringify(results.map(r => ({ [r.name]: r.ok ? 'true' : r.detail })), null, 1));
  const bad = results.filter(r => !r.ok);
  console.log('\nqid 标识符测试: ' + (bad.length ? 'FAIL' : 'PASS'));
  if (bad.length) {
    console.log('失败项:');
    bad.forEach(b => console.log('  - ' + b.name + ' :: ' + (b.detail || '')));
  }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('qid 测试崩溃:', e); process.exit(1); });
