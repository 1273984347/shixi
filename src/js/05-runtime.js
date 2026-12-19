// ============ 路由 & 全局状态 ============
const App = {
  currentCourse: "15043",
  currentView: "map",        // map | quiz | eval | profile | keypoints
  currentTree: "knowledge",  // knowledge | year
  currentNode: null,
  currentQuiz: null,         // { questions, index, correct, combo }
  heroIndex: 0,              // v3.72.0 Hero 横幅轮播位（内存态，不落 Store：刷新回第一张即可）
  wrongKind: "all",          // v3.56.0 工作包 B：错题本认知筛选 UI 态（all|apply|recall，不落 Store——E3 口径）
  currentEval: null,
  currentEvalDraft: {},      // v3.42.0：自评作答草稿 stem → {text, score}（换题/进填空/中途退出都不丢）
  currentEvalScore: null,    // v3.42.0：当前题已选分数（与草稿同步的唯一真源）
  viewBeforeSession: null,  // v3.44.0：进入会话前的视图（中途退出回到它，而非一律落回地图）
  viewBeforeTree: null,     // v3.66.0 I13：来源树上下文（年份树会话退出不再被强制回知识树）
  examTimer: null,           // 冲刺模式倒计时句柄
  qStart: null,              // 做题速度计时：当前题渲染时刻（v3.13.0）
  yearExamMode: false,       // 年份树整卷模式（真题原卷限时判分）
  cardSession: null,         // 背卡会话 { queue, total, flipped, ok, forgot }
  cardMode: "flip",          // 背卡模式 flip | spell
  pendingSettle: null,       // v3.44.0：末题 350ms 延时结算的定时器句柄（挽留层可挂起它）
  settleSuspended: false,    // v3.44.0：结算已被挽留层挂起（「继续努力」后恢复）
  currentEvalDone: null,     // v3.44.0：自评会话已评集合 stem→true（提交后推进下一题）
  evalSubmitLock: false,     // v3.44.0：自评提交锁（提交后 currentEval 不再为 null，需显式防重入）
};

// ============ 工具函数 ============
function $(sel, parent = document) { return parent.querySelector(sel); }
function $all(sel, parent = document) { return [...parent.querySelectorAll(sel)]; }
// v3.47.0（TD-16）：主容器单例。#app-main 是常驻 app shell（各 render 只替换它的**内容**，
// 元素本身从不被替换）⇒ 元素引用可安全缓存。此前 16 处各查一次 DOM，
// 改主容器 id 要改 16 处、且每次渲染都多一次查询。惰性缓存：首次调用时才查，
// 避免脚本加载期元素尚未就绪。
let _mainEl = null;
function mainEl() {
  if (!_mainEl) _mainEl = document.getElementById("app-main");
  return _mainEl;
}
// v3.41.0：加 null/undefined 兜底。畸形导入数据（缺 stem 的错题条目）曾让这里抛
// "Cannot read properties of undefined (reading 'replace')"，一次渲染异常被会话守卫
// 放大成全局砖化（底栏隐藏、所有导航失效、刷新后再次砖化且不可自愈）。
// 兜底后缺字段渲染为空串，不再中断整页渲染。
function escapeHTML(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
// toast：同 key 复用同一节点（更新内容 + 重置计时），不再每次调用都新建节点。
// v3.44.0：此前每次调用都 createElement + appendChild ⇒ 连续触发会在屏上**堆叠多个**
// （实测存储写失败两次 → DOM 里同时存在 2 个 .toast）。key 省略时保持原行为（每次新建）。
function showToast(msg, ms = 1500, key = null) {
  let t = key ? document.querySelector(`.toast[data-toast-key="${key}"]`) : null;
  if (!t) {
    t = document.createElement("div");
    t.className = "toast";
    t.setAttribute("role", "status");
    t.setAttribute("aria-live", "polite");
    if (key) t.dataset.toastKey = key;
    document.body.appendChild(t);
  }
  t.textContent = msg;
  if (t._timer) clearTimeout(t._timer);
  t._timer = setTimeout(() => t.remove(), ms);
  return t;
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// v4.2.0：stars(n) 已迁到 34-stars.js（SVG 星形，emoji 禁令）⇒ 本处不再重复定义。

// ============ 关卡解锁逻辑 ============
// v3.82.0：**空节点不参与解锁链**。
//   背景：考研英语（一）的知识树含 4 个当前无题的模块（写作 / 新题型 Part B / 词汇语法 /
//   长难句——它们的源资料不是选择题格式，尚未接入）。旧逻辑是「前一节点 completed 才解锁下一节点」，
//   而空节点**永远无法完成** ⇒ 首节点无题就把**整棵树锁死**（完形与阅读都点不开）。
//   ⇒ 往前找到**最近的有题节点**，它完成即解锁；前面全是空节点 ⇒ 直接解锁。
//   三门自考的节点全部有题 ⇒ 行为逐字不变（零回归）。
// v3.119.0：**函数名自带口径** —— 本函数只看**单选池**。
// ⚠️ 此前它叫 nodeHasQuestions，与四池口径的 nodeHasObjectiveQuestions 名字近似
//   ⇒ 隐式「口径漂移」（同名不同义是坑的温床）。现在两个口径**拆名、拆注释、各自带断言**。
// ⚠️ 解锁链**必须**用单选池口径：若按四池口径，201 的「翻译 Part C / 写作」这类
//   **只有主观题**的节点会被当成"空节点"跳过 ⇒ 反而被前面的「新题型 Part B」挡住
//   ⇒ 反锁 119 道主观题。
function nodeHasSingleQuestions(courseId, nodeId) {
  const kn = (typeof BANK !== "undefined" && BANK[courseId]) ? BANK[courseId].knowledge : null;
  const arr = kn && kn[nodeId] ? kn[nodeId] : [];
  return Array.isArray(arr) && arr.length > 0;
}
// v3.118.0：**节点有没有客观题**（单选/多选/匹配/填空四池口径，与 getNodeQuestions 同源）。
// ⚠️ 与 nodeHasQuestions（**只查单选池**）刻意分开：解锁链仍按单选池口径，
//   否则 201 的「翻译 Part C / 写作」这类**只有主观题**的节点会被当成"空节点"跳过，
//   反而被前面的「新题型 Part B」挡住 ⇒ 反锁 119 道主观题。
//   本函数**只**服务于「并列型豁免」判定（节点自己真有客观题才允许豁免前置）。
function nodeHasObjectiveQuestions(courseId, nodeId) {
  const poolSize = (pool) => {
    if (!pool || !pool[courseId] || !pool[courseId].knowledge || !pool[courseId].knowledge[nodeId]) return 0;
    const arr = pool[courseId].knowledge[nodeId];
    return Array.isArray(arr) ? arr.length : 0;
  };
  if (poolSize(typeof BANK !== "undefined" ? BANK : null)) return true;
  if (typeof BANK_MULTI !== "undefined" && poolSize(BANK_MULTI)) return true;
  if (typeof BANK_MATCH !== "undefined" && poolSize(BANK_MATCH)) return true;
  if (typeof BANK_CLOZE !== "undefined" && poolSize(BANK_CLOZE)) return true;
  return false;
}
// v3.119.0：**节点有没有题**（客观四池 + 主观题池）——「并列型豁免」的判定口径。
// ⚠️ 不能只看客观池：00504 的「论述题 · 全书」有 25 道**主观题**、客观池为空
//   ⇒ 只查客观池会把它误判为"空" ⇒ 豁免不生效 ⇒ 跨章题型入口待遇不一致。
//   ⚠️ 也不能扩宽 nodeHasSingleQuestions（解锁链专用口径）：那会让 201 的
//   「翻译 Part C / 写作」被当成"空节点"跳过 ⇒ 反锁 119 道主观题。
function nodeHasAnyQuestions(courseId, nodeId) {
  if (nodeHasObjectiveQuestions(courseId, nodeId)) return true;
  const essay = (typeof ESSAY_BANK !== "undefined" && ESSAY_BANK[courseId]) ? ESSAY_BANK[courseId] : null;
  if (!essay || !Array.isArray(essay)) return false;
  return essay.some(e => e && e.nodeId === nodeId);
}
function isNodeUnlocked(courseId, nodeType, nodeId) {
  if (nodeType === "year") return true;  // 年份树默认全开
  // 知识点树：第一个节点默认解锁，后续按顺序
  const tree = KNOWLEDGE_TREE[courseId];
  if (!tree) return false;
  const idx = tree.findIndex(n => n.id === nodeId);
  if (idx <= 0) return true;  // 第一个
  // v3.82.0：**并列型模块不作前置**（COURSES[cid].freeUnlock）——
  //   考研英语的完形与阅读是**并列题型**（不是章节先后），沿用顺序解锁链会让
  //   「阅读理解 Part A」被前面的「完形填空」锁住 ⇒ 主入口题型点不开。
  //   三门自考是章节制（史纲按历史先后）⇒ 不设该开关，行为逐字不变。
  const courseDef = COURSES[courseId];
  if (courseDef && courseDef.freeUnlock && nodeHasSingleQuestions(courseId, nodeId)) return true;
  // v3.118.0：**节点级并列型豁免**（KNOWLEDGE_TREE 节点的 freeUnlock 标记）——
  //   00504 艺术概论的「多选题·全书」「填空选词·全书」是**题型入口**（跨章、覆盖全书），
  //   不是某章的后续 ⇒ 挂在章节链尾端（须先做完 7 章单选）会把 55 道多选 + 98 道填空挡在门外，
  //   而它们占卷面 12/48 分（多选 4×3 + 填空 10×1）。⇒ 节点自带标记 ⇒ 不查前置链。
  //   ⚠️ 要求该节点**真的有客观题**（四池口径）——否则给空节点误标 freeUnlock，
  //   用户点进去只会得到一句「该节点暂无题目」。
  const node = tree[idx];
  if (node && node.freeUnlock && nodeHasAnyQuestions(courseId, nodeId)) return true;
  // v3.119.0：**显式前置**（节点声明 after = 它的前置节点）——
  //   00504 的「简答 · 第N章」是**章节型**主观题：此前因中间节点单选池为空被跳过，
  //   前置一律落到**单选 · 第7章** ⇒ 要做完 7 章单选才能点第 1 章简答（挂错章）。
  //   ⇒ 节点显式声明「我的前置是同章单选节点」。
  //   顺序：落在节点级 freeUnlock **之后** —— 并列型（跨章题型入口）优先于显式前置。
  //   ⚠️ after 指向的节点必须存在于同一棵树 ⇒ 不存在则落回默认链（写错不静默锁死）。
  if (node && node.after) {
    const prevNode = tree.find(n => n.id === node.after);
    if (prevNode) {
      const prev = Store.getNodeProgress(courseId, "knowledge", node.after);
      return prev?.completed === true;
    }
  }
  for (let i = idx - 1; i >= 0; i--) {
    if (!nodeHasSingleQuestions(courseId, tree[i].id)) continue;   // 空节点跳过（v3.82.0，单选池口径）
    const prev = Store.getNodeProgress(courseId, "knowledge", tree[i].id);
    return prev?.completed === true;
  }
  return true;   // 前面的节点全无题 ⇒ 不构成前置条件
}

// ============ 题目标识 qid（阶段 3）============
// 与题库管线 lib/bank-parsers.js 的 qid() **逐字符一致**（同算法、同归一化、同补零）。
// 两侧必须一致：服务端拿客户端上报的 (cid, qid) 去查自己的题表，算法不同则全表对不上。
// 归一化口径复用本文件的 freqNorm（与 lib/bank-freq.js 一致，W142 fixture 钉死）。
function _qidFnv1a(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
function qidOf(cid, stem) {
  const s = cid + "\u0000" + freqNorm(stem);
  return _qidFnv1a(s, 2166136261).toString(16).padStart(8, "0")
       + _qidFnv1a(s, 0x9e3779b9).toString(16).padStart(8, "0");
}

// ============ 构建节点题库 ============
// 扩展题库合并（bank-ext.js 提供 window.BANK_EXT / window.ESSAY_BANK_EXT）
function mergeBankExt() {
  try {
    if (!window.BANK_EXT) return;
    for (const cid of Object.keys(BANK_EXT)) {
      if (!BANK[cid]) BANK[cid] = { knowledge: {} };
      if (!BANK[cid].knowledge) BANK[cid].knowledge = {};
      const kn = BANK_EXT[cid].knowledge || {};
      for (const nodeId of Object.keys(kn)) {
        if (!BANK[cid].knowledge[nodeId]) BANK[cid].knowledge[nodeId] = [];
        const existing = new Set(BANK[cid].knowledge[nodeId].map(q => q.stem));
        for (const q of kn[nodeId]) {
          if (!existing.has(q.stem)) BANK[cid].knowledge[nodeId].push(q);
        }
      }
    }
  } catch (e) { console.warn("mergeBankExt:", e); }
}

// 给**内联种子题**补 qid（阶段 3）：index.html 里手写的 157 道种子题不经题库管线，
//   没有 qid ⇒ 服务端按 (cid, qid) 寻址时它们成孤儿（盲审严重项 4）。
//   在合并完成后统一补齐：管线题已自带 qid（幂等覆盖，值相同），内联题在此获得。
function assignQidsToBank() {
  try {
    // ① 单选池：BANK[cid].knowledge[nodeId][]
    for (const cid of Object.keys(BANK || {})) {
      const kn = BANK[cid] && BANK[cid].knowledge;
      if (!kn) continue;
      for (const nodeId of Object.keys(kn)) {
        const arr = kn[nodeId];
        if (!Array.isArray(arr)) continue;
        _tagQuestions(cid, arr, 'single');
      }
    }
    // ①' 多选 / 匹配 / 填空池：结构与单选池同形（BANK_MULTI / BANK_MATCH / BANK_CLOZE）
    //   v4.0（2026-11-27 · B1）：qid 覆盖**从单选池扩到全池**——
    //   事件层要用题目身份寻址，任一池漏 qid ⇒ 该池的事件成孤儿（同类问题见旧审计 A-3：
    //   服务端按 (cid,qid) 寻址，漏一个池就丢一批题，且**静默无报错**）。
    for (const pair of [[BANK_MULTI, 'multi'], [BANK_MATCH, 'match'], [BANK_CLOZE, 'cloze']]) {
      const pool = pair[0], qt = pair[1];
      for (const cid of Object.keys(pool || {})) {
        const kn = pool[cid] && pool[cid].knowledge;
        if (!kn) continue;
        for (const nodeId of Object.keys(kn)) {
          const arr = kn[nodeId];
          if (!Array.isArray(arr)) continue;
          _tagQuestions(cid, arr, qt);
        }
      }
    }
    // ② 主观题池：ESSAY_BANK[cid][]（数组，不是 knowledge 型）
    for (const cid of Object.keys(ESSAY_BANK || {})) {
      const arr = ESSAY_BANK[cid];
      if (!Array.isArray(arr)) continue;
      _tagQuestions(cid, arr, 'essay');
    }
    // ③ 年份卷池：YEAR_*_EXT[cid][nodeId][]（bank-ext.js 直接挂在 window 上，不合并进主池）
    for (const pair of [[window.YEAR_BANK_EXT, 'single'], [window.YEAR_BANK_MULTI_EXT, 'multi'],
                        [window.YEAR_BANK_MATCH_EXT, 'match'], [window.YEAR_BANK_CLOZE_EXT, 'cloze'],
                        [window.YEAR_ESSAY_EXT, 'essay']]) {
      const src = pair[0], qt = pair[1];
      if (!src || typeof src !== 'object') continue;
      for (const cid of Object.keys(src)) {
        const byNode = src[cid];
        if (!byNode || typeof byNode !== 'object') continue;
        for (const nodeId of Object.keys(byNode)) {
          const arr = byNode[nodeId];
          if (!Array.isArray(arr)) continue;
          _tagQuestions(cid, arr, qt);
        }
      }
    }
    // ④ 导入题池（用户导入的真题卷）：**全局池、无科目码** ⇒ 用哨兵 cid 命名空间
    //    （详见上方 IMPORT_QID_CID 的方案说明与影响）。
    //    ⚠️ Store 在别的构建上下文里可能不存在（脚本级判定）⇒ 先探存在再补。
    if (typeof Store !== "undefined" && Store.data) _tagImportPool(Store.data.importBank);
  } catch (e) { console.warn("assignQidsToBank:", e); }
}

// ============ 导入题池（用户导入的真题卷）============
// v4.0（T-08）：导入卷的题**没有科目码** —— 这是读源得出的事实，不是设计选择：
//   · 写入点 src/js/20-import-exam-parser.js:312 只产出
//     { stem, opts, ans, diff, hint, multi }，**没有 cid**；池的键是
//     "f:"+文件名（:28/:55），即**按文件**而非按科目组织；
//   · 导入净化白名单（src/js/03-store.js:791-792）也只保留那 6 个字段 ⇒
//     题对象上**根本不存在 cid**，即便写入时带了也会被剥掉；
//   · 消费点 getNodeQuestions() 的 __import__ 分支（05-runtime.js）**不看 courseId**
//     ⇒ 同一批导入题被**所有科目共享**（它是全局池，不是某科目的池）。
// 而事件身份三元组是 (cid, qid, qtype)，qid 的定义是 f(cid, 归一化题干)
// ⇒ 没有 cid 就**无从**按「该题真实 cid」算 qid。
//
// ⇒ 本实现采用**明确标注的方案**（⚠️ 待主会话复核）：给导入池一个专属命名空间，
//   用**哨兵 cid** 代替课程码：
//       qid = qidOf(IMPORT_QID_CID, stem)
//   依据：
//   · 哨兵 "__import__" 与任何真实课程码（15043/15044/15040/808/00504/101/201，
//     全是数字串）**不可能相撞** ⇒ 导入题与题库题的 qid 空间天然隔离：
//     导入题**不会**与题库里的同题干题共用身份（两者选项/答案可能不同，合并不安全）。
//   · 导入池是**全局池**（所有科目共享同一批题）⇒ 整个池共用一个命名空间，
//     与「cid = 命名空间」的语义一致（一个池 = 一个命名空间）。
//   · qid 只依赖**题干内容**，与设备、文件名、用户在哪个科目下浏览/作答**都无关**
//     ⇒ 同一份导入内容在两台设备上 qid 相同 ⇒ 跨设备可比对。
//
// ⚠️ 已知影响（主会话需复核）：
//   · 事件里的 **cid 仍是答题时所在科目**（14-view-quiz.js:382 的
//     `question._course || App.currentCourse`），而 qid 出自导入命名空间
//     ⇒ (cid, qid) **不是** f(事件 cid, 题干)。服务端若按 (cid,qid) 反查题库表，
//     导入题**查不到** —— 与现状结论相同（导入内容本就不在服务端题库里），
//     但**理由不同**：现在是无意的（顺带算出来的课程码 qid），现在是显式的。
//     将来若要把用户导入内容也上传建表，应按 qid 自身的命名空间建索引。
//   · 同一题干出现在**不同导入文件**里 ⇒ 同 qid（与题库「同题干同 qid」口径一致），
//     本地统计仍按 fp（题干指纹）聚合 ⇒ 两处口径一致。
const IMPORT_QID_CID = "__import__";

// 导入题的题型标记：沿用**既有口径**（15-view-settle.js 的 settleQuestionType 回退链：
//   multi → 'multi'、match → 'match'、fillBlank → 'cloze'、否则 'single'），
//   **不新造分类规则**。
function _importQtOf(q) {
  if (q.multi === true) return "multi";
  if (q.match === true) return "match";
  if (q.fillBlank === true) return "cloze";
  return "single";
}

// 给导入池的题补 qid + qt（幂等：只在缺失时补 ⇒ 重复调用结果相同）。
// ⚠️ 直接写在 Store.data.importBank 的题对象上 ⇒ 会随 Store.save() 落盘；
//   但导入净化白名单（03-store.js:791-792）只保留 6 个字段 ⇒ 下次 load 时会被剥掉，
//   再由 assignQidsToBank() 重补 ⇒ **不累积、不改用户数据语义**（纯派生字段）。
function _tagImportPool(pool) {
  const files = (pool && typeof pool === "object") ? pool : {};
  for (const fileKey of Object.keys(files)) {
    const list = files[fileKey];
    if (!Array.isArray(list)) continue;
    for (const q of list) {
      if (!q || !q.stem) continue;   // 缺题干 ⇒ 无从寻址，跳过（净化层也会丢弃这类题）
      if (!q.qid) q.qid = qidOf(IMPORT_QID_CID, q.stem);
      if (!q.qt) q.qt = _importQtOf(q);
    }
  }
}

// 给一批题补 **qid**（内容寻址的稳定题目标识）与 **qt**（题型标记）。
// v4.0（B2 批）：补 qt 的理由 —— 事件身份三元组是 `(cid, qid, qtype)`，
//   而 qid = f(cid, 归一化题干) ⇒ **同一题干在单选池与主观池会得同一 qid**
//   ⇒ 只用 (cid,qid) 会把两种题型的事件串成一条 ⇒ 必须带题型维度。
//   qt 由「题来自哪个池」决定（合并时打）⇒ 比在事件里猜题型可靠。
// ⚠️ 只在**缺失**时补 ⇒ 幂等（管线题已自带 qid ⇒ 值相同；qt 同理）。
function _tagQuestions(cid, arr, qt) {
  for (const q of arr) {
    if (!q || !q.stem) continue;
    if (!q.qid) q.qid = qidOf(cid, q.stem);
    if (!q.qt) q.qt = qt;
  }
}

// ============ 频次加权抽题（v3.57.0，方案 3.1–3.3；数据层 QFREQ_EXT 为 parse 生成物）============
// 权重 = 1 + ALPHA×(节点真题覆盖/年份卷数) + BETA×(题跨年复现-1)，截断 WMAX；数据缺失权恒 1
// （恒等降级：全体等权的加权排列 ≡ 均匀随机排列，W143 钉死）。不写题库对象（v3.17.0 只读铁律）。
const QW = { ALPHA: 2.0, BETA: 1.0, WMAX: 4.0 };
let FREQ_INDEX = null;
// 归一化（与 parse_bank.js freqNorm 逐字符一致，方案 2.2；W142 fixture 钉死防漂移）
function freqNorm(s) {
  let t = String(s);
  t = t.replace(/&[a-zA-Z]+;/g, "");
  t = Array.from(t).map(ch => {
    const c = ch.codePointAt(0);
    if (c === 0x3000) return " ";
    if (c >= 0xff01 && c <= 0xff5e) return String.fromCodePoint(c - 0xfee0);
    return ch;
  }).join("");
  t = t.toLowerCase();
  t = t.replace(/[^\u4e00-\u9fff a-z0-9]/g, "");
  t = t.replace(/\s+/g, "");
  return t;
}
function buildFreqIndex() {
  FREQ_INDEX = new Map();
  const Q = window.QFREQ_EXT;
  if (!Q) return;
  for (const cid of Object.keys(Q)) {
    for (const nodeId of Object.keys(BANK[cid]?.knowledge || {})) {
      const nf = Q[cid].nodes[nodeId] || 0;   // 零覆盖节点 → 权恒 1（方案 3.1 实例）
      for (const q of BANK[cid].knowledge[nodeId] || []) {
        const ns = freqNorm(q.stem);
        const key = cid + "|" + ns;
        const prev = FREQ_INDEX.get(key);
        // 同题干横跨多节点（如兜底节点 review 与专题节点各有一份）→ 取最高覆盖（后写不覆盖先写）
        FREQ_INDEX.set(key, { nf: Math.max(prev ? prev.nf : 0, nf), qf: Math.max(prev ? prev.qf : 1, Q[cid].stems[ns] || 1) });
      }
    }
  }
}
function qWeight(courseId, question) {
  const Q = window.QFREQ_EXT;
  if (!Q || !Q[courseId] || !FREQ_INDEX) return 1;   // 15040 数据缺失 / 未建索引
  const e = FREQ_INDEX.get(courseId + "|" + freqNorm(question.stem));
  if (!e) return 1;                                   // 未入索引（如 __import__ 题）
  return Math.min(QW.WMAX, 1 + QW.ALPHA * (e.nf / Q[courseId].years) + QW.BETA * (e.qf - 1));
}
// 加权随机全排列（Efraimidis–Spirakis 指数键）：全体等权时与 shuffle() 分布恒等；
// rng 参数化：生产 Math.random，测试注入 mulberry32 种子
function weightedOrder(items, w, rng = Math.random) {
  return items
    .map(x => ({ x, k: -Math.log(1 - rng()) / w(x) }))
    .sort((a, b) => a.k - b.k)
    .map(o => o.x);
}
const weightedSample = (items, k, w, rng) => weightedOrder(items, w, rng).slice(0, k);
// v3.83.0：科目 → 考试体系（应用侧从 EXAM_KINDS.courses 反查，
//   ⚠️ 不新增 COURSES.kind 字段 —— 那会让"科目注册表"再多一处重复面）
function courseKindOf(cid) {
  for (const k of Object.keys(EXAM_KINDS)) {
    if ((EXAM_KINDS[k].courses || []).indexOf(cid) >= 0) return k;
  }
  return "selfexam";
}

// v3.83.0：题目分值权重（**按考试体系**，真题卷面口径）
//   自考：单选 2 分/题（现行口径：25 题 = 50 分）
//   考研：单选 1 分/题、多选 2 分/题（考研政治卷面：16 单选 16 分 + 17 多选 34 分 = 50 分）
//   ⇒ 两体系的**客观题部分满分都是 50**，主观题部分也都是 50 ⇒ 结算百分制结构同构。

// v3.86.0：整卷模考的**卷面说明（按科目）**——单一真相源。
// ⚠️ 此前确认弹窗与首页 chip 把**自考口径写死**（25 单选 + 5 简答 + 2 论述 / 150 分钟），
//   201 考生点「整卷模考」看到的说明与实际卷面（45 题 / 180 分钟 / 100 分制）完全不符。
function fullExamPaperDesc(cid) {
  if (cid === "201") return {
    chip: "完形 20 + 阅读 20 + 新题型 5 + 翻译 5 + 写作 2 · 180 分钟",
    confirm: "按考研英语（一）真卷口径：45 道客观题（完形 20 + 阅读 20 + 新题型 5，共 60 分）+ 5 道翻译（3 分/小题）+ 写作 Part A（10 分）+ 写作 Part B（15 分），总限时 180 分钟。\n整卷取同一年的完整真题卷（随机换卷）；客观题自动判分；主观题写在纸上，对照标答自己打分。成绩计入模考成绩单。"
  };
  if (cid === "101") return {
    chip: "16 单选 + 17 多选 + 5 分析题 · 180 分钟",
    confirm: "按考研政治真卷口径：16 道单选（1 分/题）+ 17 道多选（2 分/题）+ 5 道分析题（10 分/题），总限时 180 分钟。\n      客观题自动判分；主观题写在纸上，对照标答自己打分。成绩计入模考成绩单。"
  };
  // v3.96.0：**808 艺术史综合真实卷面**（150 分 / 150 分钟）——
  //   客观 20 = 单选 20×1；主观 130 = 名词解释 6×5 + 简答 4×10 + 论述 2×30。
  //   ⚠️ 此前 808 走「自考通用口径：25 单选 + 5 简答 + 2 论述 / 150 分钟」⇒ 与真实卷面完全不符。
  if (cid === "808") return {
    chip: "20 单选 + 6 名词 + 4 简答 + 2 论述 · 150 分钟",
    confirm: "按 808 艺术史综合真实卷面：20 道单选（1 分/题）+ 6 道名词解释（5 分/题）+ 4 道简答题（10 分/题）+ 2 道论述题（30 分/题），共 32 题 150 分，总限时 150 分钟。\n      单选自动判分；主观题写在纸上，对照标答自己打分。成绩计入模考成绩单。"
  };
  // v3.97.0：**00504 艺术概论真实卷面**（100 分 / 150 分钟）——
  //   客观 48 = 单选 13×2 + 多选 4×3 + 填空选词 10×1；主观 52 = 简答 4×7 + 论述 2×12。
  //   ⚠️ 此前 00504 未接入（走通用自考口径）⇒ 现按真题真实卷面给出。
  if (cid === "00504") return {
    chip: "13 单选 + 4 多选 + 10 填空 + 4 简答 + 2 论述 · 150 分钟",
    confirm: "按 00504 艺术概论真实卷面：13 道单选（2 分/题）+ 4 道多选（3 分/题）+ 10 道填空选词（1 分/题）+ 4 道简答题（7 分/题）+ 2 道论述题（12 分/题），共 33 题 100 分，总限时 150 分钟。\n      整卷取同一年的完整真题卷（随机换卷）；客观题自动判分；主观题写在纸上，对照标答自己打分。成绩计入模考成绩单。"
  };
  return {
    chip: "25 单选 + 5 简答 + 2 论述 · 150 分钟",
    confirm: "按自考真卷口径：25 道单选（2 分/题）+ 5 道简答（6 分/题）+ 2 道论述（10 分/题），总限时 150 分钟。\n      单选自动判分；主观题写在纸上，对照标答自己打分。成绩计入模考成绩单。"
  };
}

// v3.87.0：考前冲刺的**卷面说明**——单一真相源。
// ⚠️ 此前确认弹窗写死自考口径（25 道单选 2 分/题），而组卷按体系分叉 ⇒ 说明与实际不符。
//   v3.83.0 遗留：201 走的是「政治口径」（12 单选 + 13 多选），而 **201 的多选池 0 题**
//   ⇒ 201 冲刺实际只抽到 12 道单选（12 分），确认文案却说「25 题 50 分」。
// 三个体系当前**题量与分值同构**（25 题 / 50 分 / 45 分钟）⇒ chip 统一；题型构成按科目不同。
// ⚠️ chip 只写**题量与限时**（三体系一致）：分值各体系不同（101 冲刺 12 单选×1 + 13 多选×2
//   = 38 分，另两体系 50 分）⇒ 写在 chip 上会让人以为自相矛盾；分值在确认弹窗里**如实写**。
const EXAM_SPRINT_CHIP = "真题卷 · 25 题 / 45 分钟";
function examPaperDesc(cid) {
  const tail = "限时 45 分钟，交卷后统一判分，答错的题自动收进错题本。";
  if (cid === "201") return {
    chip: EXAM_SPRINT_CHIP,
    confirm: "按考研英语（一）卷面：20 道阅读（2 分/题）+ 5 道新题型（2 分/题），共 25 题 50 分，" + tail
  };
  if (cid === "101") return {
    chip: EXAM_SPRINT_CHIP,
    confirm: "按考研政治卷面：12 道单选（1 分/题）+ 13 道多选（2 分/题），共 25 题 38 分，" + tail
  };
  // v3.96.0：**808 艺术史综合**真实卷面 —— 单选 20 道（1 分/题 = 20 分）。
  //   ⚠️ 此前 808 走「自考通用口径：25 道单选 2 分/题 = 50 分」⇒ 与真实卷面完全不符
  //   （808 真实卷面是 20 道单选 1 分），且 808 的单选分值须按 cid 覆写（见 questionScore）。
  if (cid === "808") return {
    // ⚠️ v3.96.0（盲审 F8）：chip 用「**模拟卷**」而非「真题卷」——808 无真题年份卷，
    //   冲刺抽的是三套模拟卷的混池（实测存在跨卷近重复题对，如「人面鱼纹彩陶盆」vs「舞蹈纹彩陶盆」）。
    chip: "模拟卷 · 20 题 / 45 分钟",
    confirm: "按 808 艺术史综合真实卷面：20 道单项选择题（1 分/题），共 20 题 20 分，" + tail
  };
  // v3.97.0：**00504 艺术概论**真实卷面客观部分 = 13×2 + 4×3 + 10×1 = 27 题 / 48 分
  //   ⚠️ 多选 3 分 ⇒ 客观满分是 **48 分**（不是通用自考口径的 50 分）。
  if (cid === "00504") return {
    chip: "真题卷 · 27 题 / 45 分钟",
    confirm: "按 00504 艺术概论真实卷面客观题：13 道单选（2 分/题）+ 4 道多选（3 分/题）+ 10 道填空选词（1 分/题），共 27 题 48 分，" + tail
  };
  return {
    chip: EXAM_SPRINT_CHIP,
    confirm: "按自考卷面：25 道单选（2 分/题），共 25 题 50 分，" + tail
  };
}

function questionScore(q, cid) {
  // v3.85.0：**显式分值优先**——同一体系内不同题型分值不同（考研英语：完形 0.5 分/题、
  //   阅读 2 分/题、新题型 2 分/题、翻译 3 分/小题、写作 10/15 分）⇒ 不能只按「体系默认值」算。
  if (q && typeof q.score === "number" && q.score > 0) return q.score;
  const c = cid || (q && q._course) || "";
  // ⚠️ v3.97.0：**00504 艺术概论真实卷面分值**（单选 2 / 多选 3 / 填空 1）——
  //   必须排在通用「多选 = 2 分」**之前**：否则 00504 的多选被算成 2 分
  //   ⇒ 整卷客观题满分算成 44 分（真实 48 分），整卷总分 96 ≠ 100。
  if (c === "00504") {
    if (q && q.fillBlank === true) return 1;                 // 填空选词 1 分
    if (q && q.multi === true) return 3;                    // 多选 3 分（00504 真实卷面）
    return 2;                                               // 单选 2 分
  }
  if (q && q.multi === true) return 2;                       // 多选 2 分（考研政治标准）
  if (q && q.match === true) return 2;                       // 匹配题 2 分（考研新题型 Part B：10 分 / 5 题）
  // v3.96.0：**808 单选 1 分**（真实卷面）——它是自考体系，但单选分值与自考通用口径（2 分）不同。
  //   ⚠️ 不覆写 ⇒ 808 整卷客观题满分被算成 40 分（20×2），与真实卷面 20 分不符。
  if (c === "808") return 1;
  return courseKindOf(c) === "postgrad" ? 1 : 2;
}

// ============ v4.0（T-13）：题池**键空间守卫** ============
// 背景（实测取证，见本次交付报告）：题库产物 bank-ext.js 的三个独立题池
//   （BANK_MULTI_EXT / BANK_MATCH_EXT / BANK_CLOZE_EXT）**顶层各多了一个名为
//   "knowledge" 的键** —— 生成器 parse_bank.js 里 `const matchExt = { knowledge: {} }` /
//   `const multiExt = { knowledge: {} }` / `const clozeExt = { knowledge: {} }` 的
//   **初始化残留**（容器形状的碎片被留在了顶层）。
//   ⚠️ 它既不是课程码（课程码全是数字串），也不是节点 id ⇒ **题池键空间被串了**。
//   ⚠️ 该键**不含任何题**（值是 {} ⇒ 合并后只是得到一个 0 题的空壳课程）⇒
//      跳过它**零题损失**：00504 的 98 道填空选词仍挂在 00504/a504-cloze 下
//      （实测 getNodeQuestions('00504','knowledge','a504-cloze') 抽得到、判得对）。
// ⚠️ 为什么要挡：题池的键空间约定为「课程码」；一个叫 "knowledge" 的假课程会污染任何
//   「按池键枚举课程」的逻辑 ⇒ 属键空间串了，必须在**进池前**挡住。
// ⚠️ 真相源侧的根因在 parse_bank.js（改它 ⇒ 要重建题库产物 ⇒ 不在本批范围）
//   ⇒ 本处是**运行期兜底**：形状不合约的条目不进池。
function _isCourseBucket(v) {
  return !!v && typeof v === "object" && !Array.isArray(v)
    && !!v.knowledge && typeof v.knowledge === "object";
}

// v3.83.0：多选题独立池的合并（与 mergeBankExt 对称；缺 bank-ext.js 时静默跳过）
//   BANK_MULTI[cid].knowledge[nodeId] = [多选题]（题目带 multi:true）
//   YEAR_BANK_MULTI_EXT[cid][yearId] = [多选题]
function mergeBankMultiExt() {
  try {
    if (!window.BANK_MULTI_EXT) return;
    for (const cid of Object.keys(window.BANK_MULTI_EXT)) {
      if (!_isCourseBucket(window.BANK_MULTI_EXT[cid])) continue;   // v4.0（T-13）：非课程桶条目（"knowledge" 残留键）不进池
      if (!BANK_MULTI[cid]) BANK_MULTI[cid] = { knowledge: {} };
      if (!BANK_MULTI[cid].knowledge) BANK_MULTI[cid].knowledge = {};
      const kn = window.BANK_MULTI_EXT[cid].knowledge || {};
      for (const nodeId of Object.keys(kn)) {
        if (!BANK_MULTI[cid].knowledge[nodeId]) BANK_MULTI[cid].knowledge[nodeId] = [];
        const existing = new Set(BANK_MULTI[cid].knowledge[nodeId].map(q => q.stem));
        for (const q of kn[nodeId]) {
          if (!existing.has(q.stem)) BANK_MULTI[cid].knowledge[nodeId].push(q);
        }
      }
    }
  } catch (e) { console.warn("mergeBankMultiExt:", e); }
}

// v3.84.0：匹配题池（新题型）合并 —— 与 mergeBankMultiExt 对称
function mergeBankMatchExt() {
  try {
    if (!window.BANK_MATCH_EXT) return;
    for (const cid of Object.keys(window.BANK_MATCH_EXT)) {
      if (!_isCourseBucket(window.BANK_MATCH_EXT[cid])) continue;   // v4.0（T-13）：非课程桶条目（"knowledge" 残留键）不进池
      if (!BANK_MATCH[cid]) BANK_MATCH[cid] = { knowledge: {} };
      if (!BANK_MATCH[cid].knowledge) BANK_MATCH[cid].knowledge = {};
      const kn = window.BANK_MATCH_EXT[cid].knowledge || {};
      for (const nodeId of Object.keys(kn)) {
        if (!BANK_MATCH[cid].knowledge[nodeId]) BANK_MATCH[cid].knowledge[nodeId] = [];
        const existing = new Set(BANK_MATCH[cid].knowledge[nodeId].map(q => q.stem));
        for (const q of kn[nodeId]) {
          if (!existing.has(q.stem)) BANK_MATCH[cid].knowledge[nodeId].push(q);
        }
      }
    }
  } catch (e) { console.warn("mergeBankMatchExt:", e); }
}

// v3.97.0：**填空选词**独立池合并 —— 与 mergeBankMatchExt 对称
//   BANK_CLOZE[cid].knowledge[nodeId] = [填空选词题]（题目带 fillBlank:true）
function mergeClozeExt() {
  try {
    if (!window.BANK_CLOZE_EXT) return;
    for (const cid of Object.keys(window.BANK_CLOZE_EXT)) {
      if (!_isCourseBucket(window.BANK_CLOZE_EXT[cid])) continue;   // v4.0（T-13）：非课程桶条目（"knowledge" 残留键）不进池
      if (!BANK_CLOZE[cid]) BANK_CLOZE[cid] = { knowledge: {} };
      if (!BANK_CLOZE[cid].knowledge) BANK_CLOZE[cid].knowledge = {};
      const kn = window.BANK_CLOZE_EXT[cid].knowledge || {};
      for (const nodeId of Object.keys(kn)) {
        if (!BANK_CLOZE[cid].knowledge[nodeId]) BANK_CLOZE[cid].knowledge[nodeId] = [];
        const existing = new Set(BANK_CLOZE[cid].knowledge[nodeId].map(q => q.stem));
        for (const q of kn[nodeId]) {
          if (!existing.has(q.stem)) BANK_CLOZE[cid].knowledge[nodeId].push(q);
        }
      }
    }
  } catch (e) { console.warn("mergeClozeExt:", e); }
}

function mergeEssayExt() {
  try {
    if (!window.ESSAY_BANK_EXT) return;
    for (const cid of Object.keys(ESSAY_BANK_EXT)) {
      if (!ESSAY_BANK[cid]) ESSAY_BANK[cid] = [];
      const existing = new Set(ESSAY_BANK[cid].map(e => e.stem));
      for (const e of ESSAY_BANK_EXT[cid] || []) {
        if (!existing.has(e.stem)) ESSAY_BANK[cid].push(e);
      }
    }
  } catch (e) { console.warn("mergeEssayExt:", e); }
}

function getNodeQuestions(courseId, nodeType, nodeId) {
  if (nodeId === "__import__") {
    // 已导入真题（含解析出的答案，可判分）
    const files = Store.data.importBank || {};
    // v4.0（T-08）：导入题也要有 qid/qt，否则它们的事件缺身份维度。
    //   ⚠️ 本次会话**新导入**的卷子在 assignQidsToBank() 之后才进池 ⇒ 这里再补一次
    //   （幂等：只在缺失时补）。
    _tagImportPool(files);
    return Object.values(files).flat();
  }
  if (nodeType === "knowledge") {
    // v3.83.0：知识点抽题 = **单选 + 多选**（多选是考研政治的主要题型之一）
    const single = BANK[courseId]?.knowledge?.[nodeId] || [];
    const multi = (typeof BANK_MULTI !== "undefined" && BANK_MULTI[courseId]?.knowledge?.[nodeId]) || [];
    // v3.84.0：匹配题（新题型）也进知识树节点（201 的 reading-b 节点）
    const match = (typeof BANK_MATCH !== "undefined" && BANK_MATCH[courseId]?.knowledge?.[nodeId]) || [];
    // v3.97.0：**填空选词**（00504 新题型）也进知识树节点（独立池 ⇒ 独立节点 a504-cloze）
    const cloze = (typeof BANK_CLOZE !== "undefined" && BANK_CLOZE[courseId]?.knowledge?.[nodeId]) || [];
    if (!multi.length && !match.length && !cloze.length) return single;
    return single.concat(multi, match, cloze).sort((a, b) => (a.idx || 0) - (b.idx || 0));
  }
  if (nodeType === "year") {
    // 年份树：优先该年份真实真题（来自 YEAR_BANK_EXT + 多选池），兜底随机抽
    const real = window.YEAR_BANK_EXT?.[courseId]?.[nodeId];
    const realMulti = (typeof window.YEAR_BANK_MULTI_EXT !== "undefined" && window.YEAR_BANK_MULTI_EXT?.[courseId]?.[nodeId]) || [];
    // v3.84.0：匹配题（新题型 Part B，题号 41-45）也进真题年份卷
    const realMatch = (typeof window.YEAR_BANK_MATCH_EXT !== "undefined" && window.YEAR_BANK_MATCH_EXT?.[courseId]?.[nodeId]) || [];
    // v3.97.0：填空选词的**年份卷**副本（00504 真题卷的填空题也进年份树整卷模式）
    const realCloze = (typeof window.YEAR_BANK_CLOZE_EXT !== "undefined" && window.YEAR_BANK_CLOZE_EXT?.[courseId]?.[nodeId]) || [];
    if ((real && real.length) || realMulti.length || realMatch.length || realCloze.length) {
      // ⚠️ 按题号排序合并（卷面顺序：单选在前、多选在中、匹配题 41-45 在后）
      const merged = (real || []).concat(realMulti || [], realMatch || [], realCloze || []);
      return merged.sort((a, b) => (a.idx || 0) - (b.idx || 0));
    }
    const all = Object.values(BANK[courseId]?.knowledge || {}).flat();
    return shuffle(all).slice(0, 25);
  }
  return [];
}

// ============ 启动 ============
// ============ 数据容灾助手（v3.18.0，顶层纯函数：导出/诊断与测试共用）============
// 剪贴板统一助手：renderProfile 内局部 fallbackCopy 保留不动，新代码一律用这对
function copyText(text, done) {
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallbackCopyText(text, done));
  else fallbackCopyText(text, done);
}
function fallbackCopyText(text, done) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");      // v3.43.0：iOS Safari 在非聚焦窗口 select() 会失败
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  // v3.43.0：必须检查 execCommand 的返回值——它失败时**返回 false 而不抛异常**，
  // 此前 catch 抓不到 ⇒ 仍调 done() ⇒ 谎报「已复制 ✅」
  // （存疑清单是交给 AI 代理核实的素材、诊断信息是排障唯一入口，丢了用户毫无察觉）。
  try {
    const ok = document.execCommand("copy");
    if (ok) done();
    else showToast("复制失败，请手动选择文本（长按复制）");
  } catch (e) {
    showToast("复制失败，请手动选择文本（长按复制）");
  }
  ta.remove();
}
// 存储写失败常驻告警条（v3.44.0）：存储写满是**持续性故障**（每次 flush 都失败），
// 1.5 秒 toast 一闪而过之后用户就完全不知道进度在静默丢失 —— 复用 corrupt-banner
// 的常驻样式与层级（同款问题同款待遇：数据损坏有常驻红条，存储故障此前没有）。
function showStorageWarnBanner() {
  let bar = document.getElementById("storage-warn");
  if (bar) return bar;
  bar = document.createElement("div");
  bar.className = "corrupt-banner";
  bar.id = "storage-warn";
  bar.innerHTML = `${uiIcon("crossmark")} <b>进度未能保存</b>：存储空间可能已满，本次练习的记录<b>尚未落盘</b>。请立即导出进度备份，或清理浏览器存储空间。`
    + `<button id="storage-warn-export" class="corrupt-btn">去导出备份</button>`;
  document.body.appendChild(bar);
  $("#storage-warn-export").onclick = () => {
    App.currentView = "profile";
    renderHeader(); renderTabbar(); renderMain();
    const btn = document.getElementById("export-progress-btn");
    if (btn) btn.scrollIntoView({ block: "center" });
  };
  return bar;
}
// 损坏告警条：存在隔离键即置顶显示，用户确认处置后清除；层级 90 < 弹层 100，不挡弹窗
function corruptKeys() {
  try { return Object.keys(localStorage).filter(k => k.indexOf("zk_quiz_app_v1_corrupt_") === 0); } catch (e) { return []; }
}
function corruptDiagText(keys) {
  let sample = "";
  try { sample = String(localStorage.getItem(keys[0]) || "").slice(0, 200); } catch (e) {}
  return `【时习 数据损坏诊断】版本 v${Store.VERSION} · ${new Date().toISOString()}\n隔离键 ${keys.length} 个：\n${keys.join("\n")}\n首份前 200 字符：\n${sample}`;
}
function maybeRenderCorruptBanner() {
  const keys = corruptKeys();
  document.querySelectorAll(".corrupt-banner").forEach(el => el.remove());
  if (!keys.length) return;
  const bar = document.createElement("div");
  bar.className = "corrupt-banner";
  bar.innerHTML = `${uiIcon("crossmark")} 本机数据曾损坏并被重置，原数据已隔离 ${keys.length} 份（${escapeHTML(keys[0])}${keys.length > 1 ? " 等" : ""}）。`
    + `<button id="corrupt-copy" class="corrupt-btn">复制诊断</button>`
    + `<button id="corrupt-dismiss" class="corrupt-btn">已处理·清除隔离</button>`;
  document.body.appendChild(bar);
  $("#corrupt-copy").onclick = () => copyText(corruptDiagText(keys), () => showToast("诊断已复制，可发给维护者/AI"));
  $("#corrupt-dismiss").onclick = () => {
    if (!confirm("确认已保存/处理隔离数据？清除后原始损坏数据不可恢复。")) return;
    keys.forEach(k => { try { localStorage.removeItem(k); } catch (e) {} });
    bar.remove();
    showToast("隔离数据已清除");
  };
}
// 备份载荷构造：纯函数，导出与测试共用；_meta 只在导出瞬间生成，不进 Store.data
function buildBackupPayload() {
  const counts = {
    dailyLogDays: Object.keys(Store.data.dailyLog || {}).length,
    wrongTotal: Object.values(Store.data.wrongBook || {}).reduce((a, b) => a + Object.keys(b).length, 0),
    reviewTotal: Object.values(Store.data.reviewSched || {}).reduce((a, b) => a + Object.keys(b).length, 0),
    cardSRSTotal: Object.keys(Store.data.cardSRS || {}).length,
    examLogLen: (Store.data.examLog || []).length,
    lastActive: Object.keys(Store.data.dailyLog || {}).sort().pop() || null
  };
  return {
    _meta: {
      v: Store.VERSION,
      // 数据 schema 版本（阶段 1-A）：与上面的 v（应用版本）**是两个东西**——
      // v 每次发版都变，schema 只在存储结构变化时变。旧备份没有此字段 ⇒ 按 v0 处理（硬约束 C-2）。
      schema: DATA_SCHEMA_VERSION,
      at: Clock.now(),
      counts
    },
    data: Store.data
  };
}
// 导入前差异摘要：把"会丢什么"说清楚再让用户确认
function importDiffText(data, meta) {
  const days = d => Object.keys(d.dailyLog || {}).length;
  const wrong = d => Object.values(d.wrongBook || {}).reduce((a, b) => a + Object.keys(b).length, 0);
  const reviews = d => Object.values(d.reviewSched || {}).reduce((a, b) => a + Object.keys(b).length, 0);
  const cards = d => Object.keys(d.cardSRS || {}).length;
  const last = d => (Object.keys(d.dailyLog || {}).sort().pop() || "无记录");
  const ago = meta && meta.at
    ? `（${Math.floor((Clock.now() - meta.at) / 86400000)} 天前导出，应用 v${meta.v || "?"}）`
    : "（旧格式备份，导出时间未知）";
  return `该备份${ago}\n`
    + `打卡天数：备份 ${days(data)} 天 → 当前 ${days(Store.data)} 天\n`
    + `错题总数：备份 ${wrong(data)} → 当前 ${wrong(Store.data)}\n`
    + `复习排期：备份 ${reviews(data)} → 当前 ${reviews(Store.data)}\n`
    + `背卡进度：备份 ${cards(data)} → 当前 ${cards(Store.data)}\n`
    + `最近活跃日：备份 ${last(data)} → 当前 ${last(Store.data)}\n`
    + `导入将用备份数据【覆盖】当前全部数据，确定继续？`;
}
// 存储用量：KB 保留 1 位小数；5MB = 5,242,880 字符（localStorage 按 UTF-16 码元计）
function storeUsageOf(len) {
  return { kb: Math.round(len / 102.4) / 10, pct: Math.round(len / 5242880 * 1000) / 10 };
}
// 存储用量：**必须把回滚点快照计入**（盲审抓出）——快照是整档副本、体积与主档相当，
// 只统计主档会让用户看到的占比**只有真实值的一半左右**，配额告警（≥60% 变红）因此失准。
function storeUsage() {
  let len = JSON.stringify(Store.data).length;
  try {
    const pre = localStorage.getItem(PREIMPORT_KEY);
    if (pre) len += pre.length;

  } catch (e) { /* 隐私模式：忽略 */ }
  return storeUsageOf(len);
}

function init(skipLoad) {
  if (!skipLoad) Store.load();   // E4（v3.60.0）：导入路径已持有一致内存态，传 true 免整档重读重解析
  mergeBankExt();
  mergeBankMultiExt();   // v3.83.0：多选题独立池（须在 buildFreqIndex 之前：频次索引遍历 BANK）
  mergeBankMatchExt();   // v3.84.0：匹配题（新题型）独立池
  mergeClozeExt();        // v3.97.0：填空选词（00504 新题型）独立池
  mergeEssayExt();     // v4.0（B1）：**必须排在 assignQidsToBank 之前**——原顺序在它之后，
                       //   主观题合并进来时拿不到 qid ⇒ 主观题池的事件会成孤儿（静默）。
  assignQidsToBank();   // 阶段 3：给内联种子题补 qid（管线题已自带，幂等）；v4.0（B1）扩到全池
  buildFreqIndex();   // v3.57.0 频次加权：mergeBankExt 之后、首次 renderMain 之前（方案 3.3）
  // I13（v3.66.0）：主题/字号在**首次渲染前**应用——此前挂在脚本尾部（首帧渲染后才生效），
  // 深色主题/大字号用户每次冷启动都闪一帧默认样式（FOUC）
  applyTheme(Store.data.user.theme);
  applyFontScale(Store.data.user.fontScale);
  applyDarkMode();   // v3.69.0 V9：深色同主题/字号，首次渲染前应用（防 FOUC）
  // v3.99.0：视图切换入场动效——**先**把 renderMain 包装好，再做首次渲染
  //   （包装是一次性的；首次渲染也会带一条入场，当作应用冷启动的淡入）
  installViewMotion();
  renderHeader();
  renderTabbar();
  renderMain();
  checkAchievements();
  maybeRenderCorruptBanner();
}

// ============ 视图切换入场动效接线（v3.99.0）============
// 视图切换的**唯一入口**是 renderMain()（定义在 06-chrome.js）；本批的文件所有权只覆盖
// 05-runtime.js ⇒ 不能改 06-chrome.js ⇒ 在这里对全局 renderMain 做**一次包装**把动效接上去。
//
// ⚠️ 为什么包装得成：
//   单文件构建（scripts/build-app.js）把 src/js/*.js **按 manifest 顺序拼成一个 <script>**
//   ⇒ 同为全局作用域的**函数声明**（function renderMain）可以被重新赋值 ⇒
//   包装对所有调用点（06/07/10/12/16/18 等文件里的 renderMain()）同时生效。
//
// ⚠️ 包装只在**内容真的换了**时才播动画：
//   renderMain() 在「答题中保持视图不动」时会提前 return（DOM 未变）⇒ 此时不得播，
//   否则答题过程中每 tick 都闪一次。
//   判据用 firstElementChild 的**对象身份**（不是 innerHTML 字符串，长视图比对字符串太贵）。
function playViewTransition(root) {
  try {
    // 主 agent 的门面（23-motion.js 的 Motion.playViewTransition）优先；门面未接上时直连实现层。
    if (typeof Motion !== "undefined" && typeof Motion.playViewTransition === "function") {
      Motion.playViewTransition(root);
    } else if (window.MotionView && typeof window.MotionView.play === "function") {
      window.MotionView.play(root);
    }
  } catch (e) {
    // 动效是纯装饰 ⇒ 失败绝不影响视图渲染（静默降级，元素保持 CSS 原样）
  }
}

function installViewMotion() {
  if (installViewMotion._done) return;
  installViewMotion._done = true;
  if (typeof renderMain !== "function") return;   // 理论上不会发生（函数声明已提升）
  if (renderMain.__viewMotionWrapped) return;    // 防重复包装
  const orig = renderMain;
  const wrapped = function () {
    const main = mainEl();
    const before = main ? main.firstElementChild : null;
    const ret = orig.apply(this, arguments);
    const after = main ? main.firstElementChild : null;
    // 内容确实换了（首元素身份变了）⇒ 播一次入场；否则（视图未变）不播。
    //
    // ⚠️ v4.0.12：**首屏（before 为空 ⇒ 容器此前没有任何内容）不播入场**。
    //   理由（实测，非推测 —— 见 CHANGELOG v4.0.12 段）：
    //   ① 首屏那次入场把「首屏渲染 + GSAP 逐帧动画」挤进**同一个 ~182ms 的长任务**
    //      ⇒ 主线程连续占满 ⇒ 期间任何输入都得等它跑完（INP 直接受牵连）；
    //      而首次呈现本来就不是「切换」，用户看到的是内容「本来就在那」
    //      —— 淡入上移在这里**只有代价、没有语义**（后续切换的入场动效照旧）。
    //   ② 改后实测：启动长任务 1×182ms → 2×90ms（**总工作量不变**，但主线程最长连续占用减半
    //      ⇒ 用户输入最多等 ~90ms 而不是 ~182ms）；
    //      且首次切视图因**省掉旧 gsap.context 的 revert 开销**，从 168ms 降到 120ms（−29%）。
    //   ③ 判据只能用「before === null」：容器清空点全仓**只有 06-chrome.js 的 renderMain 内
    //      那一处 main.innerHTML = ''**，且它发生在 orig.apply **内部**
    //      ⇒ before 取到的仍是**清空前**的元素 ⇒ 真实切换的 before 恒非 null ⇒ 不会误伤。
    if (after && after !== before && before !== null) playViewTransition(main);
    return ret;
  };
  wrapped.__viewMotionWrapped = true;
  renderMain = wrapped;
}

// ============ ErrLog：运行时错误环形缓冲（v3.19.0）============
// 独立 localStorage 键（不进 Store.data：不参与日常序列化、不随备份导出）。
// 手机端白屏/静默异常从此可回捞：个人页"复制诊断信息"一键交给维护者/AI 定位。
const ERRLOG_KEY = "zk_quiz_errlog_v1";
const ErrLog = {
  MAX: 20,        // 环形容量：只留最近 20 条
  _writes: 0,     // 单页生命周期写次数（错误风暴熔断）
  _read() { try { return JSON.parse(localStorage.getItem(ERRLOG_KEY)) || []; } catch (e) { return []; } },
  push(entry) {
    if (this._writes >= 50) return;            // 熔断：诊断日志绝不反噬主流程
    this._writes += 1;
    try {
      const list = this._read().concat(entry).slice(-this.MAX);
      localStorage.setItem(ERRLOG_KEY, JSON.stringify(list));
    } catch (e) { /* 配额满等：静默放弃 */ }
  },
  list() { return this._read(); },
  clear() { try { localStorage.removeItem(ERRLOG_KEY); } catch (e) {} }
};
function __fmtErr(type, e) {
  const err = (e && (e.error || e.reason || e)) || e;
  return {
    t: Date.now(), type,
    msg: String((err && (err.message || err)) || err).slice(0, 300),
    file: String((err && err.filename) || "").slice(0, 120),
    line: (err && err.lineno) || 0, col: (err && err.colno) || 0,
    stack: String((err && err.stack) || "").slice(0, 800),
    href: location.href.slice(0, 120), v: Store.VERSION
  };
}
window.addEventListener("error", ev => ErrLog.push(__fmtErr("error", ev)));
window.addEventListener("unhandledrejection", ev => ErrLog.push(__fmtErr("rejection", ev)));
window.getErrLog = () => ErrLog.list();
window.clearErrLog = () => ErrLog.clear();
// 诊断信息文本（顶层纯函数，测试直接调用）：版本/构建/UA/视图/用量/最近错误
function diagText() {
  const u = storeUsage();
  const errs = getErrLog().slice().reverse();
  const p = n => String(n).padStart(2, "0");
  const fmtTs = t => { const d = new Date(t); return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
  return `【时习 诊断】v${Store.VERSION}${window.__BUILD_TS__ ? " · 构建 " + window.__BUILD_TS__ : ""}\n`
    + `UA: ${navigator.userAgent}\nURL: ${location.href}\n视图: ${App.currentView} · 数据 ${u.kb} KB (${u.pct}%)\n`
    + `最近错误 ${errs.length} 条（新→旧）：\n`
    + errs.map((e, i) => `${i + 1}. [${fmtTs(e.t)}] (${e.type}) ${e.msg}${e.file ? ` @${e.file}:${e.line}:${e.col}` : ""}\n   ${(e.stack || "").split("\n").slice(1, 3).join("\n   ")}`).join("\n");
}

// ============ 认知类型（v3.56.0 工作包 B，应用侧两处消费点；方案 3.6 禁止任何调度联动）============
// kindOfStem：按题干从 BANK（含年份卷）查 kind。错题本/复习排期的 Store 记录是快照、不带 kind，
// 入队时现查——kind 不写进 SRS 记录（E5：SRS 逐字段 diff 与筛选无关）。
let _kindStemIndex = null;
function kindOfStem(stem) {
  if (!_kindStemIndex) {
    _kindStemIndex = new Map();
    const put = q => { if (q && q.kind && !_kindStemIndex.has(q.stem)) _kindStemIndex.set(q.stem, q.kind); };
    COURSE_ORDER.forEach(cid => {
      Object.values(BANK[cid]?.knowledge || {}).flat().forEach(put);
      Object.values(window.YEAR_BANK_EXT?.[cid] || {}).forEach(items => (items || []).forEach(put));
    });
  }
  return _kindStemIndex.get(stem) || "";
}
// 叶子遍历统一入口（v3.59.0 R3）：聚合读 qStats/nodeStats 一律走这两函数——
// 两表分别是两层 [cid][fp] / 三层 [cid][type][nodeId] 嵌套（recordAnswer/recordNodeAnswer 写入），
// "按扁平形状遍历"类错误已发生两次（v3.58.0 审计 P1-1/P1-2：predictScore 单选半区恒
// "数据不足"、认知对比区块从未渲染），统一后这类断裂只剩这一处可错。
function eachQStat(fn) {
  Object.values(Store.data.qStats || {}).forEach(book => Object.entries(book || {}).forEach(([fp, s]) => fn(fp, s)));
}
function eachNodeStat(cid, fn) {
  const ns = Store.data.nodeStats[cid] || {};
  Object.values(ns).forEach(byType => Object.values(byType || {}).forEach(s => fn(s)));
}
// kindAccuracy：qStats（指纹键）按 kind 聚合的实测正确率（消费点②）。
// 分母只含已标注题（E4）；样本 <2 次显示"样本不足"而非 0%。
let _kindFpIndex = null;
function kindAccuracy() {
  if (!_kindFpIndex) {
    _kindFpIndex = new Map();
    const put = q => { if (q && q.kind && !_kindFpIndex.has(Store._qFp(q.stem))) _kindFpIndex.set(Store._qFp(q.stem), q.kind); };
    COURSE_ORDER.forEach(cid => {
      Object.values(BANK[cid]?.knowledge || {}).flat().forEach(put);
      Object.values(window.YEAR_BANK_EXT?.[cid] || {}).forEach(items => (items || []).forEach(put));
    });
  }
  const agg = { recall: { t: 0, c: 0 }, apply: { t: 0, c: 0 } };
  // v3.59.0 改走统一遍历入口（v3.58.0 修复：此前按一层遍历，顶层键是课程 id 恒查不到
  // kind ⇒ recallN/applyN 恒 0 ⇒「认知对比」区块从未渲染过）
  eachQStat((fp, s) => {
    const k = _kindFpIndex.get(fp);
    if (!k || !agg[k]) return;
    agg[k].t += Number(s.t) || 0;
    agg[k].c += Number(s.c) || 0;
  });
  const fmt = a => a.t >= 2 ? Math.round(a.c / a.t * 100) + "%" : "样本不足";
  return { recall: fmt(agg.recall), apply: fmt(agg.apply), recallN: agg.recall.t, applyN: agg.apply.t };
}
