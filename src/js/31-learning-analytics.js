// ============ v4.0（B4-2 批 · D3）：学习分析聚合层（纯函数）============
// 契约：本文件只做「读 Store.data → 产出聚合结果」，**不碰 DOM、不碰 localStorage、不写状态**。
//   ⇒ 可被单测直接调用（传入假 store 即可），也可在视图层安全复用。
// 数据源（与既有页面同源，不新造统计公式）：
//   · 薄弱节点：Store.data.nodeStats[cid][nodeType][nodeId] = { t: 作答次数, c: 答对次数 }
//     （写入点 src/js/03-store.js 的 recordNodeAnswer；读取点 Store.getNodeStat）
//   · 题型维度：Store.data.qStats[cid][fp] = { t, c, lastAt }（写入点 recordAnswer）
//     ⇒ fp 是**本机落盘键**（Store._qFp 题面指纹），**不是**题目身份；
//       要按题型归类，必须把 fp 反查回题目 ⇒ 用题池成员关系反查 qt
//       （qt 由题来自哪个池决定，见 src/js/05-runtime.js 的 _tagQuestions / assignQidsToBank）。
//   · 作答趋势：Store.data.events（v4.0 · B2 批影子事件日志，src/js/27-event-log.js）
//     ⇒ 取 t === "question.answered" 的事件按日聚合。
// ⚠️ **诚实口径**：
//   ① 样本量太小的样本不参与排名（只排除，不隐藏——排除数量会在返回值里报出来）；
//   ② 反查不出题型的 qStats 条目**不计入任何题型**（宁可少算，不摊到某个题型上撒谎）；
//   ③ 同一 fp 对应多个题型（题干在两个池里重复）⇒ 判为歧义并排除；
//   ④ 事件日志是 B2 之后才开始记录的 ⇒ 历史天然很短 ⇒ 不足时返回 enough:false，
//      由 UI 显示「数据积累中（已记录 N 次作答）」，**不画线、不插值、不造数据**。
//
// ⚠️ 顶层符号：只暴露一个 `LearningAnalytics`（IIFE 包裹 ⇒ 不占用任何其他顶层名字，
//   满足 scripts/check-top-level-names.js 的跨文件重名门禁）。

const LearningAnalytics = (function () {
  'use strict';

  // ============ 口径常量（集中在此，便于单测钉死）============
  // 节点：作答次数 < 3 ⇒ 不算「薄弱」（1 题 1 对不构成薄弱信号）
  var MIN_NODE_SAMPLES = 3;
  // 题型：作答次数 < 2 ⇒ 显示「样本不足」而非百分比（与既有 kindAccuracy 口径一致）
  var MIN_TYPE_SAMPLES = 2;
  // 趋势：至少 7 个有作答的日期 **且** 至少 20 次作答 ⇒ 才认为「够画趋势」
  var MIN_TREND_DAYS = 7;
  var MIN_TREND_ANSWERS = 20;

  // 题型中文名（顺序即展示顺序）
  var QT_ORDER = ['single', 'multi', 'match', 'cloze', 'essay'];
  var QT_LABELS = { single: '单选', multi: '多选', match: '匹配', cloze: '填空', essay: '主观' };

  // ============ 内部工具 ============

  // 拿全局对象（浏览器=window；node 单测=globalThis；都可能不存在 ⇒ 兜底空对象）
  function _win() {
    try { if (typeof window !== 'undefined' && window) return window; } catch (e) { /* ignore */ }
    try { if (typeof globalThis !== 'undefined' && globalThis) return globalThis; } catch (e) { /* ignore */ }
    return {};
  }

  // 读取**词法作用域**里的顶层 const（const BANK 不挂到 globalThis ⇒ 只能直接引用标识符）。
  // typeof 未声明标识符是安全的 ⇒ node 单测里没定义 BANK 时返回 undefined，不抛错。
  function _lex(name) {
    try {
      switch (name) {
        case 'BANK': return (typeof BANK !== 'undefined') ? BANK : undefined;
        case 'BANK_MULTI': return (typeof BANK_MULTI !== 'undefined') ? BANK_MULTI : undefined;
        case 'BANK_MATCH': return (typeof BANK_MATCH !== 'undefined') ? BANK_MATCH : undefined;
        case 'BANK_CLOZE': return (typeof BANK_CLOZE !== 'undefined') ? BANK_CLOZE : undefined;
        case 'ESSAY_BANK': return (typeof ESSAY_BANK !== 'undefined') ? ESSAY_BANK : undefined;
        case 'KNOWLEDGE_TREE': return (typeof KNOWLEDGE_TREE !== 'undefined') ? KNOWLEDGE_TREE : undefined;
        case 'YEAR_TREE': return (typeof YEAR_TREE !== 'undefined') ? YEAR_TREE : undefined;
        default: return undefined;
      }
    } catch (e) { return undefined; }
  }

  // 题面指纹：优先用既有口径 Store._qFp（src/js/03-store.js），
  // 兜底用**逐字相同**的算法（store 上没有 _qFp 时的单测场景）。
  function _fpOf(store, stem) {
    if (store && typeof store._qFp === 'function') {
      try { return store._qFp(stem) || ''; } catch (e) { /* 落到兜底 */ }
    }
    return String(stem || '').replace(/（[^）]*）/g, '').replace(/[^\u4e00-\u9fff\d]/g, '').slice(0, 40);
  }

  // 本地日期键 YYYY-MM-DD（与 Store.data.dailyLog 的键格式一致）
  function _dayKey(ts) {
    var d = new Date(ts);
    if (!d || isNaN(d.getTime())) return '';
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (day < 10 ? '0' : '') + day;
  }

  // 正确率等级（阈值与学情面板既有一致：<50 危险 / <70 薄弱 / <85 一般 / ≥85 扎实）
  function _levelOf(acc) {
    if (acc == null) return 'none';
    if (acc < 50) return 'bad';
    if (acc < 70) return 'weak';
    if (acc < 85) return 'mid';
    return 'good';
  }

  // 节点名映射：{ nodeType: { nodeId: { name, emoji } } }
  // ⚠️ 依赖全局知识树（KNOWLEDGE_TREE / YEAR_TREE）；单测可经 opts.nodes 注入。
  function _nodeNames(cid) {
    var out = {};
    var kt = _lex('KNOWLEDGE_TREE');
    var yt = _lex('YEAR_TREE');
    function fill(tree, type) {
      var list = (tree && tree[cid]) || [];
      var map = {};
      for (var i = 0; i < list.length; i++) {
        var n = list[i];
        if (n && n.id) map[n.id] = { name: n.name || n.id, iconKey: n.iconKey || 'book' };
      }
      out[type] = map;
    }
    fill(kt, 'knowledge');
    fill(yt, 'year');
    return out;
  }

  // 题型反查索引：fp → { qt: true }（同 fp 命中多个题型 ⇒ 记为歧义）
  // 池成员关系与 assignQidsToBank（src/js/05-runtime.js:200）**逐池对齐**：
  //   BANK.knowledge=单选 / BANK_MULTI=多选 / BANK_MATCH=匹配 / BANK_CLOZE=填空 /
  //   ESSAY_BANK=主观 / YEAR_*_EXT 同理。
  function _qtIndex(cid, store) {
    var idx = {};
    function put(arr, qt) {
      if (!Array.isArray(arr)) return;
      for (var i = 0; i < arr.length; i++) {
        var q = arr[i];
        if (!q || !q.stem) continue;
        var fp = _fpOf(store, q.stem);
        if (!fp) continue;
        var e = idx[fp] || (idx[fp] = {});
        e[qt] = true;
      }
    }
    function putKnowledge(pool, qt) {
      if (!pool || typeof pool !== 'object') return;
      var kn = pool[cid] && pool[cid].knowledge;
      if (!kn || typeof kn !== 'object') return;
      Object.keys(kn).forEach(function (nodeId) { put(kn[nodeId], qt); });
    }
    function putWindow(name, qt) {
      var src = _win()[name];
      if (!src || typeof src !== 'object') return;
      var byNode = src[cid];
      if (!byNode || typeof byNode !== 'object') return;
      Object.keys(byNode).forEach(function (nodeId) { put(byNode[nodeId], qt); });
    }
    try {
      putKnowledge(_lex('BANK'), 'single');
      putKnowledge(_lex('BANK_MULTI'), 'multi');
      putKnowledge(_lex('BANK_MATCH'), 'match');
      putKnowledge(_lex('BANK_CLOZE'), 'cloze');
      var essay = _lex('ESSAY_BANK');
      put(essay ? essay[cid] : null, 'essay');
      putWindow('YEAR_BANK_EXT', 'single');
      putWindow('YEAR_BANK_MULTI_EXT', 'multi');
      putWindow('YEAR_BANK_MATCH_EXT', 'match');
      putWindow('YEAR_BANK_CLOZE_EXT', 'cloze');
      putWindow('YEAR_ESSAY_EXT', 'essay');
    } catch (e) { /* 题池不可读 ⇒ 索引为空 ⇒ 全部算「未映射」（诚实降级） */ }
    return idx;
  }

  // 由外部注入的题目列表建索引（单测用）：[{ stem, qt }]
  function _indexFromList(list, store) {
    var idx = {};
    (list || []).forEach(function (q) {
      if (!q || !q.stem || !q.qt) return;
      var fp = _fpOf(store, q.stem);
      if (!fp) return;
      var e = idx[fp] || (idx[fp] = {});
      e[q.qt] = true;
    });
    return idx;
  }

  // ============ ① 薄弱节点 ============
  // 按节点正确率升序取最薄弱的若干节点；样本量不足 minSamples 的节点**排除**并计数。
  // 返回：{ cid, items:[{nodeType,id,name,emoji,t,c,acc,level}], excluded, total, minSamples, limit }
  function weakestNodes(store, cid, opts) {
    var o = opts || {};
    var limit = (typeof o.limit === 'number' && o.limit > 0) ? o.limit : 5;
    var minSamples = (typeof o.minSamples === 'number' && o.minSamples > 0) ? o.minSamples : MIN_NODE_SAMPLES;
    var data = (store && store.data) || {};
    var byType = (data.nodeStats && data.nodeStats[cid]) || {};
    var names = o.nodes || _nodeNames(cid);
    var items = [], excluded = 0, total = 0;

    Object.keys(byType).forEach(function (nodeType) {
      var byNode = byType[nodeType] || {};
      Object.keys(byNode).forEach(function (nodeId) {
        var st = byNode[nodeId] || {};
        var t = Number(st.t) || 0, c = Number(st.c) || 0;
        if (t <= 0) return;
        total++;
        if (t < minSamples) { excluded++; return; }     // 样本太小 ⇒ 不参与排名
        var meta = (names && names[nodeType]) ? names[nodeType][nodeId] : null;
        var acc = Math.round((c / t) * 100);
        items.push({
          nodeType: nodeType,
          id: nodeId,
          name: (meta && meta.name) || nodeId,
          iconKey: (meta && meta.iconKey) || 'book',
          t: t, c: c, acc: acc, level: _levelOf(acc)
        });
      });
    });

    items.sort(function (a, b) {
      if (a.acc !== b.acc) return a.acc - b.acc;   // 正确率低者在前
      if (a.t !== b.t) return b.t - a.t;           // 同正确率 ⇒ 样本多者在前（更可信）
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    });

    return {
      cid: cid,
      items: items.slice(0, limit),
      excluded: excluded,
      total: total,
      minSamples: minSamples,
      limit: limit
    };
  }

  // ============ ② 题型维度 ============
  // 各题型（qt）的作答量与正确率；只统计**能反查回题型**的 qStats 条目。
  // 返回：{ cid, items:[{qt,label,t,c,acc,enough}], mapped, unmapped, ambiguous, minSamples }
  function byQuestionType(store, cid, opts) {
    var o = opts || {};
    var minSamples = (typeof o.minSamples === 'number' && o.minSamples > 0) ? o.minSamples : MIN_TYPE_SAMPLES;
    var idx = o.questions ? _indexFromList(o.questions, store) : _qtIndex(cid, store);
    var data = (store && store.data) || {};
    var book = (data.qStats && data.qStats[cid]) || {};
    var agg = {}, mapped = 0, unmapped = 0, ambiguous = 0;

    Object.keys(book).forEach(function (fp) {
      var st = book[fp] || {};
      var t = Number(st.t) || 0, c = Number(st.c) || 0;
      if (t <= 0) return;
      var qts = idx[fp];
      if (!qts) { unmapped += t; return; }              // 反查不到题目 ⇒ 不计入任何题型
      var keys = Object.keys(qts);
      if (keys.length !== 1) { ambiguous += t; return; } // 同 fp 多题型 ⇒ 判歧义并排除
      var qt = keys[0];
      var a = agg[qt] || (agg[qt] = { t: 0, c: 0 });
      a.t += t; a.c += c; mapped += t;
    });

    var items = [];
    QT_ORDER.forEach(function (qt) {
      var a = agg[qt];
      if (!a || !a.t) return;
      var acc = Math.round((a.c / a.t) * 100);
      items.push({
        qt: qt,
        label: QT_LABELS[qt] || qt,
        t: a.t, c: a.c, acc: acc,
        enough: a.t >= minSamples
      });
    });

    return {
      cid: cid,
      items: items,
      mapped: mapped,
      unmapped: unmapped,
      ambiguous: ambiguous,
      minSamples: minSamples
    };
  }

  // ============ ③ 作答趋势 ============
  // 事件日志（B2 批起记录）按日聚合；历史不足 ⇒ enough:false（UI 显示「数据积累中」）。
  // 返回：{ cid, enough, recorded, answered, compacted, days:[{date,n,c,acc}], dayCount, minDays, minAnswers }
  function answerTrend(store, cid, opts) {
    var o = opts || {};
    var minDays = (typeof o.minDays === 'number' && o.minDays > 0) ? o.minDays : MIN_TREND_DAYS;
    var minAnswers = (typeof o.minAnswers === 'number' && o.minAnswers > 0) ? o.minAnswers : MIN_TREND_ANSWERS;
    var data = (store && store.data) || {};
    var events = Array.isArray(data.events) ? data.events : [];
    var days = {}, answered = 0, compacted = 0;

    events.forEach(function (ev) {
      if (!ev || typeof ev !== 'object') return;
      if (ev.t === 'question.answered') {
        if (cid) {
          if (!ev.cid || ev.cid !== cid) return;   // 事件无科目归属 ⇒ 不计入当前科目
        }
        var at = Number(ev.at);
        if (!isFinite(at) || at <= 0) return;
        var key = _dayKey(at);
        if (!key) return;
        var d = days[key] || (days[key] = { n: 0, c: 0 });
        d.n += 1;
        var p = ev.p || {};
        if (p.correct === true) d.c += 1;
        answered += 1;
      } else if (ev.t === 'log.compacted') {
        // 压缩事件只含累计计数 ⇒ 无法归属到具体日期 ⇒ 计入「已记录」总数，不进日粒度
        var ct = (ev.p && ev.p.counters && ev.p.counters.qStats) || {};
        Object.keys(ct).forEach(function (cid2) {
          if (cid && cid2 !== cid) return;
          var bk = ct[cid2] || {};
          Object.keys(bk).forEach(function (fp) {
            compacted += (Number(bk[fp] && bk[fp].t) || 0);
          });
        });
      }
    });

    var dayList = Object.keys(days).sort().map(function (k) {
      var d = days[k];
      return { date: k, n: d.n, c: d.c, acc: d.n ? Math.round((d.c / d.n) * 100) : 0 };
    });

    var recorded = answered + compacted;
    return {
      cid: cid,
      enough: dayList.length >= minDays && answered >= minAnswers,
      recorded: recorded,
      answered: answered,
      compacted: compacted,
      days: dayList,
      dayCount: dayList.length,
      minDays: minDays,
      minAnswers: minAnswers
    };
  }

  return {
    weakestNodes: weakestNodes,
    byQuestionType: byQuestionType,
    answerTrend: answerTrend,
    // 口径常量外露（视图层写口径说明时取同一份，避免两处数字漂移）
    MIN_NODE_SAMPLES: MIN_NODE_SAMPLES,
    MIN_TYPE_SAMPLES: MIN_TYPE_SAMPLES,
    MIN_TREND_DAYS: MIN_TREND_DAYS,
    MIN_TREND_ANSWERS: MIN_TREND_ANSWERS
  };
})();
