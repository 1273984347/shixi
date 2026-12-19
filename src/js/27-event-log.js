/**
 * src/js/27-event-log.js —— 影子事件日志内核（v4.0 · B2 批 · W-A 事件层）
 *
 * 【用途】
 *   把「学习行为」以**事件流**的形式追加到 Store.data.events（用户数据的一部分 ⇒ 随备份走），
 *   为将来的跨设备对账 / 时间线 / 学情分析提供**可重放的事实来源**。
 *   本批只交付**内核**（写入 + 折叠 + 对账 + 配额裁剪），**读路径零改动**。
 *
 * 【与 ADR-2 的关系】
 *   ADR-2 = 「影子事件日志」：事件日志是**旁路影子**，不是主数据源。
 *   ⇒ ① **写路径打点**：由主会话在 Store 的写方法里追加事件（本文件不碰写路径）。
 *   ⇒ ② **读路径零改动**：任何读用户数据的地方（界面、统计、报告）**一行都不改**，
 *      仍读 Store.data 的既有表 ⇒ 事件日志挂掉/为空，用户侧毫无感知。
 *   ⇒ ③ **失败绝不影响学习功能**：append 内部 try/catch，**永不抛异常**；
 *      写不进去就少记一条事件，学习流程照常。
 *
 * 【三条不变量】
 *   I1 读路径零改动 —— 本文件不修改任何既有读逻辑，只新增 events 数组的写入。
 *   I2 写入失败不影响主流程 —— append / 裁剪全程 catch，失败只累加错误计数。
 *   I3 身份用 (cid, qid, qtype) —— 这三元组**跨设备可比对**；
 *      fp（_qFp 题面指纹）**只是本机落盘键**（重放要写回既有表，靠它定位行），
 *      **绝不可当作身份**：两台设备同一题 fp 相同是巧合，qid 相同才是同一题。
 *
 * 【事件结构】
 *   { v: 1, id: "<deviceId>:<seq>", seq: <int>, at: <ms>,
 *     t: "<事件类型>", cid: "<课程码>", qid: "<16位qid>",
 *     qtype: "single|multi|match|cloze|essay", fp: "<本机落盘键>",
 *     p: { ...业务载荷 } }
 *   · id = deviceId + ":" + seq ⇒ 全局唯一，且是**幂等去重键**（合并/重放时同 id 不重复写）。
 *   · seq 单调递增（跨设备各算各的，全序由 deviceId+seq 组合表达）。
 *
 * 【事件类型（受控词表）】
 *   question.answered / node.answered / xp.gained / flag.set / card.reviewed /
 *   essay.submitted / exam.submitted / progress.set / achievement.unlocked /
 *   daily.task / session.saved / session.cleared / track.changed / profile.changed /
 *   wrong.cleared / review.enrolled / review.correct / log.compacted
 *   ⚠️ 本内核**不得假设只有一种类型**：未识别的类型一律安全忽略（不参与计数折叠）。
 *
 * 【计数折叠语义（与主会话打点口径一致）】
 *   question.answered ⇒ qStats[cid][fp].t += 1；.c += correct ? 1 : 0；
 *                      correct === false ⇒ wrongBook[cid][fp].wrongTimes += 1
 *   node.answered    ⇒ nodeStats[cid][nodeType][nodeId].t += 1；.c += correct ? 1 : 0
 *   xp.gained        ⇒ user.xp += amount
 *   wrong.cleared    ⇒ p.fps 列出被清空的落盘键 ⇒ 对应 wrongTimes 归零（擦除型操作）
 *   log.compacted    ⇒ p.counters 为「被裁掉那批事件的累计值基线」，折叠时**先加基线**、
 *                      再叠加其后事件的增量 ⇒ **裁剪后 fold 仍能重建计数**（硬要求）。
 *
 * 【与 Store 打点的两处已知缺口（内核侧已尽量兜住，详见交付报告）】
 *   ① 错题路径会发**两条** question.answered（recordAnswer 一条 + addWrong 一条，
 *      且都是 correct=false）⇒ 按上表折叠会**双计** qStats.t 与 wrongTimes。
 *      ⇒ 解法在 Store 侧：addWrong 改发独立事件类型（如 wrong.recorded）⇒
 *        本内核**不认识的事件类型一律安全忽略** ⇒ 自动对齐，无需改内核。
 *   ② node.answered 未带 cid ⇒ 无法归属 nodeStats[cid][...] ⇒ 节点级对账拿不到数。
 *      ⇒ 解法在 Store 侧：recordNodeAnswer 打点补 cid: courseId。
 *
 * 【对账范围（只对「计数类」派生状态）】
 *   ✅ qStats[cid][fp].t/.c、wrongBook[cid][fp].wrongTimes、
 *      nodeStats[cid][type][nodeId].t/.c、user.xp
 *   ❌ FSRS 排期（box/due/stability/difficulty）、存档、成就、每日任务、今日计划、考期
 *      —— 重放成本高且易漂移 ⇒ **不做全量重放**。
 *
 * 【落盘纪律】
 *   ⚠️ append **只改内存里的 Store.data.events**，**绝不调用 store.save()**：
 *      打点路径不得引入额外写盘压力；事件随既有 save 流程一起落盘即可。
 *
 * 【顶层符号】
 *   唯一顶层符号 `EventLog`（与 Store 同级作用域，靠构建脚本拼进同一 <script>）。
 *   内部实现收进 IIFE ⇒ 不占用任何其他顶层名字（scripts/check-top-level-names.js 门禁）。
 */
const EventLog = (function () {
  'use strict';

  // 字节预算：400 KB（给 localStorage 5MB 主档留足空间；事件日志是「有损可裁剪」的旁路）。
  var DEFAULT_BUDGET = 400 * 1024;
  var EVENT_VERSION = 1;
  // 事件里被「提升到顶层」的字段（不进业务载荷 p）。
  // ⚠️ 只有这四个：id/seq/at **不是**保留字——业务载荷里本来就有 id
  //   （如 achievement.unlocked 的 p:{id}）⇒ 若一并提升，那个 id 会被吃掉。
  var RESERVED_TOP = { cid: 1, qid: 1, qtype: 1, fp: 1 };

  var _store = null;        // 绑定的 Store（或注入的假 store）
  var _budget = DEFAULT_BUDGET;
  var _degraded = false;    // 配额写不进去 ⇒ 停写事件日志（学习功能不受影响）
  var _errors = 0;          // 内部错误计数（影子日志的「健康度」）
  var _nowFn = null;        // 注入时钟（测试用；null ⇒ 用 Clock.now()/Date.now()）
  var _events = null;       // 事件数组引用（= store.data.events）

  // ============ 内部工具 ============

  function _isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }

  function _now() {
    try {
      if (typeof _nowFn === 'function') return _nowFn();
      if (typeof Clock !== 'undefined' && Clock && typeof Clock.now === 'function') return Clock.now();
    } catch (e) { /* 影子日志不许因时钟问题炸 */ }
    return Date.now();
  }

  function _deviceId() {
    try {
      if (_store && typeof _store.deviceId === 'function') {
        var d = _store.deviceId();
        if (typeof d === 'string' && d) return d;
      }
    } catch (e) { /* ignore */ }
    return 'unknown-device';
  }

  // 惰性自绑定：未显式 init 时，若全局有 Store 且 Store.data 已就绪 ⇒ 自动绑定。
  //   目的：降低跨会话集成风险（忘调 init 不该让事件日志静默全丢）。
  //   ⚠️ 单元测试里若已 init 过假 store，_store 非空 ⇒ 本分支不生效（互不干扰）。
  function _autoBind() {
    if (_store) return;
    try {
      if (typeof Store !== 'undefined' && Store && Store.data && typeof Store.data === 'object') {
        _store = Store;
        if (!Array.isArray(Store.data.events)) Store.data.events = [];
      }
    } catch (e) { /* 忽略 */ }
  }

  function _eventsRef() {
    _autoBind();
    if (!_store || !_store.data) return null;
    if (!Array.isArray(_store.data.events)) _store.data.events = [];
    return _store.data.events;
  }

  // 单调序号：取「持久计数器 eventSeq」与「现有事件最大 seq」的较大者 + 1
  // ⇒ 即便 eventSeq 因「append 不落盘」而滞后，也不会撞号。
  function _nextSeq() {
    var max = 0, i, evs = _eventsRef();
    if (evs) for (i = 0; i < evs.length; i++) {
      var s = evs[i] && evs[i].seq;
      if (typeof s === 'number' && isFinite(s) && s > max) max = s;
    }
    var cur = 0;
    if (_store && _store.data && typeof _store.data.eventSeq === 'number' && isFinite(_store.data.eventSeq)) {
      cur = _store.data.eventSeq;
    }
    var next = (cur > max ? cur : max) + 1;
    if (_store && _store.data) _store.data.eventSeq = next;  // 只改内存，不落盘（见文件头「落盘纪律」）
    return next;
  }

  // 事件数组的精确字节数：JSON.stringify(arr) == "[" + items.join(",") + "]"
  function _bytesOf(evs) {
    if (!evs || !evs.length) return 2;
    var total = 2, i, one;
    for (i = 0; i < evs.length; i++) {
      one = _lenOf(evs[i]);
      total += one;
      if (i > 0) total += 1;   // 逗号
    }
    return total;
  }

  function _lenOf(v) {
    try { return JSON.stringify(v).length; } catch (e) { return 0; }
  }

  // ============ 计数折叠 ============

  function _newCounters() {
    return { qStats: {}, wrongBook: {}, nodeStats: {}, xp: 0 };
  }

  function _bump(map, k1, k2, field, delta) {
    if (!map[k1]) map[k1] = {};
    if (!map[k1][k2]) map[k1][k2] = {};
    if (typeof map[k1][k2][field] !== 'number') map[k1][k2][field] = 0;
    map[k1][k2][field] += delta;
  }

  function _bumpNode(map, k1, k2, k3, field, delta) {
    if (!map[k1]) map[k1] = {};
    if (!map[k1][k2]) map[k1][k2] = {};
    if (!map[k1][k2][k3]) map[k1][k2][k3] = {};
    if (typeof map[k1][k2][k3][field] !== 'number') map[k1][k2][k3][field] = 0;
    map[k1][k2][k3][field] += delta;
  }

  // 把一组计数（可能是 compacted 基线）**累加**到目标计数上。
  function _mergeCounters(target, add) {
    if (!_isObj(add)) return target;
    var cid, fp, ty, nid, k;
    if (_isObj(add.qStats)) {
      for (cid in add.qStats) {
        if (!Object.prototype.hasOwnProperty.call(add.qStats, cid)) continue;
        for (fp in add.qStats[cid]) {
          if (!Object.prototype.hasOwnProperty.call(add.qStats[cid], fp)) continue;
          var q = add.qStats[cid][fp] || {};
          _bump(target.qStats, cid, fp, 't', (typeof q.t === 'number' ? q.t : 0));
          _bump(target.qStats, cid, fp, 'c', (typeof q.c === 'number' ? q.c : 0));
        }
      }
    }
    if (_isObj(add.wrongBook)) {
      for (cid in add.wrongBook) {
        if (!Object.prototype.hasOwnProperty.call(add.wrongBook, cid)) continue;
        for (fp in add.wrongBook[cid]) {
          if (!Object.prototype.hasOwnProperty.call(add.wrongBook[cid], fp)) continue;
          var w = add.wrongBook[cid][fp] || {};
          _bump(target.wrongBook, cid, fp, 'wrongTimes', (typeof w.wrongTimes === 'number' ? w.wrongTimes : 0));
        }
      }
    }
    if (_isObj(add.nodeStats)) {
      for (cid in add.nodeStats) {
        if (!Object.prototype.hasOwnProperty.call(add.nodeStats, cid)) continue;
        for (ty in add.nodeStats[cid]) {
          if (!Object.prototype.hasOwnProperty.call(add.nodeStats[cid], ty)) continue;
          for (nid in add.nodeStats[cid][ty]) {
            if (!Object.prototype.hasOwnProperty.call(add.nodeStats[cid][ty], nid)) continue;
            var n = add.nodeStats[cid][ty][nid] || {};
            _bumpNode(target.nodeStats, cid, ty, nid, 't', (typeof n.t === 'number' ? n.t : 0));
            _bumpNode(target.nodeStats, cid, ty, nid, 'c', (typeof n.c === 'number' ? n.c : 0));
          }
        }
      }
    }
    if (typeof add.xp === 'number' && isFinite(add.xp)) target.xp += add.xp;
    return target;
  }

  // 单条事件 → 计数增量
  function _applyEvent(counters, ev) {
    if (!_isObj(ev)) return;
    var p = _isObj(ev.p) ? ev.p : {};
    if (ev.t === 'log.compacted') {
      _mergeCounters(counters, p.counters);
      return;
    }
    if (ev.t === 'question.answered') {
      if (!ev.cid || !ev.fp) return;    // 缺落盘键 ⇒ 无法归属到既有表 ⇒ 不计
      _bump(counters.qStats, ev.cid, ev.fp, 't', 1);
      _bump(counters.qStats, ev.cid, ev.fp, 'c', p.correct ? 1 : 0);
      // ⚠️ 错次**不再**由 question.answered 累加（v4.0 · B2 实测修正）：
    //   ① 普通答题的答错分支**不调 recordAnswer** ⇒ 若这里累加错次，就与真实 qStats 对不上（对账红）；
    //   ② 模考分支 recordAnswer 与 addWrong **成对** ⇒ 若这里累加，就是双计（对账红）。
    //   ⇒ 错次改由**独立的 wrong.recorded 事件**表达（见下一分支），两个路径都恰好一次。
    // if (p.correct === false) _bump(counters.wrongBook, ev.cid, ev.fp, 'wrongTimes', 1);
      return;
    }
    // 错次（wrongTimes）唯一来源：独立的 wrong.recorded 事件。
    //   ⚠️ 为什么不用 question.answered{correct:false}：见上一分支的注释（两条答题路径都不对）。
    if (ev.t === 'wrong.recorded') {
      if (!ev.cid || !ev.fp) return;
      _bump(counters.wrongBook, ev.cid, ev.fp, 'wrongTimes', 1);
      return;
    }
    if (ev.t === 'node.answered') {
      if (!ev.cid || !p.nodeType || !p.nodeId) return;
      _bumpNode(counters.nodeStats, ev.cid, p.nodeType, p.nodeId, 't', 1);
      _bumpNode(counters.nodeStats, ev.cid, p.nodeType, p.nodeId, 'c', p.correct ? 1 : 0);
      return;
    }
    if (ev.t === 'xp.gained') {
      var amt = Number(p.amount);
      if (isFinite(amt)) counters.xp += amt;
      return;
    }
    // ⚠️ 擦除型写操作（错题本清空）：store 侧把条目**删掉**⇒ 折叠侧必须同步归零，
    //   否则「清空错题本」之后 wrongBook 对账永久为红。
    //   口径：p.fps 列出被清空的落盘键 ⇒ 逐条归零（增量 = −当前累计值，顺序语义 ⇒ 结果为 0）。
    //   p.fps 缺失（只给了 count）⇒ 无法归属到具体条目 ⇒ 不计（宁可漏也不错扣）。
    if (ev.t === 'wrong.cleared') {
      if (!Array.isArray(p.fps) || !p.fps.length) return;
      if (!ev.cid) return;
      for (var i = 0; i < p.fps.length; i++) {
        var wfp = p.fps[i];
        if (typeof wfp !== 'string' || !wfp) continue;
        var cur = (counters.wrongBook[ev.cid] && counters.wrongBook[ev.cid][wfp]) ? counters.wrongBook[ev.cid][wfp].wrongTimes : 0;
        if (cur) _bump(counters.wrongBook, ev.cid, wfp, 'wrongTimes', -cur);
      }
      return;
    }
    // 其余类型：不参与计数折叠（受控词表会扩，内核不假设只有一种）
  }

  function _foldEvents(list) {
    var c = _newCounters(), i;
    if (!list) return c;
    for (i = 0; i < list.length; i++) _applyEvent(c, list[i]);
    return c;
  }

  // ============ 裁剪（compaction）============

  // 超预算 ⇒ 把**最旧**的一批事件聚合成**一条** log.compacted 事件（p.counters 带累计基线），
  // 保留其余事件 ⇒ fold 仍能重建计数。
  // 返回 true = 已裁剪到预算内；false = 连 compacted 都装不下（⇒ 降级停写）。
  function _compactIfNeeded() {
    var evs = _eventsRef();
    if (!evs || !evs.length) return true;
    var n = evs.length;
    var sizes = [], i, total0 = 2;   // JSON.stringify(arr) = "[" + items.join(",") + "]"
    for (i = 0; i < n; i++) {
      sizes.push(_lenOf(evs[i]));
      total0 += sizes[i] + (i > 0 ? 1 : 0);
    }
    // ⚠️ **超预算守卫**：未超预算就**一个字都不动**。
    //   （漏掉这一句 ⇒ 每条 append 都会被「裁」成一条 compacted —— 事件被凭空吃掉。）
    if (total0 <= _budget) return true;

    for (var k = 1; k <= n; k++) {
      var prefix = evs.slice(0, k);
      var counters = _foldEvents(prefix);
      // ⚠️ compacted 沿用**被聚合前缀首条事件的 seq** ⇒ 列表里的 seq 仍然单调递增
      //   （用新 seq 会把 compacted 排到后面 ⇒ seq 序列乱掉，且 id 也不再对应原事件）。
      var seq = (prefix[0] && typeof prefix[0].seq === 'number' && isFinite(prefix[0].seq))
        ? prefix[0].seq : _nextSeq();
      var compacted = {
        v: EVENT_VERSION,
        id: _deviceId() + ':' + seq,
        seq: seq,
        at: _now(),
        t: 'log.compacted',
        cid: '', qid: '', qtype: '', fp: '',
        p: { counters: counters }
      };
      var cLen = _lenOf(compacted);
      var restBytes = 0;
      for (i = k; i < n; i++) restBytes += sizes[i];
      var restCount = n - k;
      // 精确：2(括号) + compacted + 其余事件 + 逗号
      var total = 2 + cLen + restBytes + restCount;
      if (total <= _budget) {
        var next = [compacted].concat(evs.slice(k));
        evs.length = 0;
        for (i = 0; i < next.length; i++) evs.push(next[i]);
        return true;
      }
    }
    // 一条 compacted 都装不下 ⇒ 停写事件日志（学习功能不受影响）
    _degraded = true;
    return false;
  }

  // ============ 对外 API ============

  var API = {
    // 绑定 Store：读 store.data.events / store.deviceId() / 配额预算。
    // opts: { budget: 字节预算, now: () => 毫秒 }（now 供测试注入固定时间）
    init: function (store, opts) {
      try {
        if (!_isObj(store)) return false;
        _store = store;
        _degraded = false;
        _errors = 0;
        if (!_isObj(_store.data)) _store.data = {};
        if (!Array.isArray(_store.data.events)) _store.data.events = [];
        _events = _store.data.events;
        var o = _isObj(opts) ? opts : {};
        var budget = o.budget;
        if (typeof budget !== 'number' && _store.data && typeof _store.data.eventBudget === 'number') {
          budget = _store.data.eventBudget;
        }
        _budget = (typeof budget === 'number' && isFinite(budget) && budget > 0) ? budget : DEFAULT_BUDGET;
        _nowFn = typeof o.now === 'function' ? o.now : null;
        return true;
      } catch (e) {
        _errors++;
        return false;
      }
    },

    // 追加一条事件。
    //   t = 事件类型；p = 载荷（cid/qid/qtype/fp 会被提升到事件顶层，其余进 p.p）。
    //   opts（可选）：{ id, seq, at } 显式指定事件身份/时间（重放与幂等验证用）。
    //   ⚠️ **永不抛异常**；同 id 事件不重复写入（返回 false）。
    append: function (t, p, opts) {
      try {
        if (!_store) { _errors++; return false; }
        if (_degraded) return false;          // 已降级 ⇒ 停写事件日志
        var payload = _isObj(p) ? p : {};
        var ev = {
          v: EVENT_VERSION, id: '', seq: 0, at: 0,
          t: typeof t === 'string' ? t : String(t == null ? '' : t),
          cid: '', qid: '', qtype: '', fp: '', p: {}
        };
        var rest = {}, k;
        for (k in payload) {
          if (!Object.prototype.hasOwnProperty.call(payload, k)) continue;
          if (RESERVED_TOP[k]) { ev[k] = payload[k]; }
          else { rest[k] = payload[k]; }
        }
        ev.p = rest;

        // 显式 id/seq/at（opts）：仅供「重放 / 幂等验证」注入既有 id，
        // 不从业务载荷里取（载荷里的 id 属于业务，留在 p.p）。
        var oo = _isObj(opts) ? opts : {};
        if (typeof oo.id === 'string' && oo.id) ev.id = oo.id;
        if (typeof oo.seq === 'number' && isFinite(oo.seq)) ev.seq = oo.seq;
        if (typeof oo.at === 'number' && isFinite(oo.at) && oo.at > 0) ev.at = oo.at;

        if (typeof ev.id !== 'string' || !ev.id) {
          ev.seq = _nextSeq();
          ev.id = _deviceId() + ':' + ev.seq;
        } else if (typeof ev.seq !== 'number' || !isFinite(ev.seq)) {
          var m = /:(\d+)$/.exec(ev.id);
          ev.seq = m ? parseInt(m[1], 10) : _nextSeq();
        }
        if (typeof ev.at !== 'number' || !isFinite(ev.at) || ev.at <= 0) ev.at = _now();

        var evs = _eventsRef();
        if (!evs) { _errors++; return false; }
        for (var i = 0; i < evs.length; i++) {
          if (evs[i] && evs[i].id === ev.id) return false;   // 幂等：同 id 不重复写
        }
        evs.push(ev);
        _compactIfNeeded();
        return true;
      } catch (e) {
        _errors++;
        return false;
      }
    },

    // 事件数组（副本；调用方改它不影响内核）
    list: function () {
      try {
        var evs = _eventsRef() || [];
        var out = [];
        for (var i = 0; i < evs.length; i++) {
          var e = evs[i];
          if (!e || typeof e !== 'object') { out.push(e); continue; }
          var cp = {};
          for (var k in e) if (Object.prototype.hasOwnProperty.call(e, k)) cp[k] = e[k];
          cp.p = _isObj(e.p) ? JSON.parse(JSON.stringify(e.p)) : e.p;
          out.push(cp);
        }
        return out;
      } catch (e) { _errors++; return []; }
    },

    count: function () {
      try {
        var evs = _eventsRef() || [];
        return evs.length;
      } catch (e) { _errors++; return 0; }
    },

    // 事件总字节（JSON.stringify 长度）
    bytes: function () {
      try { return _bytesOf(_eventsRef() || []); } catch (e) { _errors++; return 0; }
    },

    // 折叠出「计数类」派生状态
    foldCounters: function () {
      try { return _foldEvents(_eventsRef() || []); } catch (e) { _errors++; return _newCounters(); }
    },

    // 对账：事件折叠结果 vs store 里的派生状态。
    // 返回 { ok, diffs: [{path, expected, actual}] }；diffs 非空即红。
    // ⚠️ 只比对**事件能覆盖的路径**（fold 里出现过的）：store 里其它路径
    //    （日志启用前就有的历史数据）不参与，避免永久性假红。
    reconcile: function () {
      var diffs = [];
      try {
        if (!_store || !_store.data) return { ok: false, diffs: [{ path: 'store', expected: 'bound', actual: 'unbound' }] };
        var expected = _foldEvents(_eventsRef() || []);
        // ⚠️ **基线**（v4.0 · B2）：老用户的既有计数是「自起源累计」，而事件 fold 只是
        //   「日志启用之后产生的增量」⇒ 两者直接相比**必然恒红**。
        //   ⇒ store 若提供 eventLogBaseline()（返回与 foldCounters 同构的基线计数），
        //     对账时把它**加到期望值上**再比 ⇒ 老用户装上日志后也能对平。
        var baseline = null;
        try {
          if (typeof _store.eventLogBaseline === 'function') baseline = _store.eventLogBaseline();
          else if (_store.data && typeof _store.data.eventLogBaseline === 'object') baseline = _store.data.eventLogBaseline;
        } catch (e) { baseline = null; }
        if (_isObj(baseline)) _mergeCounters(expected, baseline);
        var d = _store.data;
        var qd = d.qStats || {}, wd = d.wrongBook || {}, nd = d.nodeStats || {};
        var cid, fp, ty, nid;

        for (cid in expected.qStats) {
          if (!Object.prototype.hasOwnProperty.call(expected.qStats, cid)) continue;
          for (fp in expected.qStats[cid]) {
            if (!Object.prototype.hasOwnProperty.call(expected.qStats[cid], fp)) continue;
            var e1 = expected.qStats[cid][fp], a1 = (qd[cid] && qd[cid][fp]) || {};
            if (e1.t !== (typeof a1.t === 'number' ? a1.t : 0)) {
              diffs.push({ path: 'qStats.' + cid + '.' + fp + '.t', expected: e1.t, actual: typeof a1.t === 'number' ? a1.t : 0 });
            }
            if (e1.c !== (typeof a1.c === 'number' ? a1.c : 0)) {
              diffs.push({ path: 'qStats.' + cid + '.' + fp + '.c', expected: e1.c, actual: typeof a1.c === 'number' ? a1.c : 0 });
            }
          }
        }
        for (cid in expected.wrongBook) {
          if (!Object.prototype.hasOwnProperty.call(expected.wrongBook, cid)) continue;
          for (fp in expected.wrongBook[cid]) {
            if (!Object.prototype.hasOwnProperty.call(expected.wrongBook[cid], fp)) continue;
            var e2 = expected.wrongBook[cid][fp], a2 = (wd[cid] && wd[cid][fp]) || {};
            var aw = typeof a2.wrongTimes === 'number' ? a2.wrongTimes : 0;
            if (e2.wrongTimes !== aw) {
              diffs.push({ path: 'wrongBook.' + cid + '.' + fp + '.wrongTimes', expected: e2.wrongTimes, actual: aw });
            }
          }
        }
        for (cid in expected.nodeStats) {
          if (!Object.prototype.hasOwnProperty.call(expected.nodeStats, cid)) continue;
          for (ty in expected.nodeStats[cid]) {
            if (!Object.prototype.hasOwnProperty.call(expected.nodeStats[cid], ty)) continue;
            for (nid in expected.nodeStats[cid][ty]) {
              if (!Object.prototype.hasOwnProperty.call(expected.nodeStats[cid][ty], nid)) continue;
              var e3 = expected.nodeStats[cid][ty][nid], a3 = (nd[cid] && nd[cid][ty] && nd[cid][ty][nid]) || {};
              if (e3.t !== (typeof a3.t === 'number' ? a3.t : 0)) {
                diffs.push({ path: 'nodeStats.' + cid + '.' + ty + '.' + nid + '.t', expected: e3.t, actual: typeof a3.t === 'number' ? a3.t : 0 });
              }
              if (e3.c !== (typeof a3.c === 'number' ? a3.c : 0)) {
                diffs.push({ path: 'nodeStats.' + cid + '.' + ty + '.' + nid + '.c', expected: e3.c, actual: typeof a3.c === 'number' ? a3.c : 0 });
              }
            }
          }
        }
        var axp = (d.user && typeof d.user.xp === 'number') ? d.user.xp : 0;
        if (expected.xp !== axp) {
          diffs.push({ path: 'user.xp', expected: expected.xp, actual: axp });
        }
        return { ok: diffs.length === 0, diffs: diffs };
      } catch (e) {
        _errors++;
        return { ok: false, diffs: [{ path: 'error', expected: 'no-throw', actual: String(e && e.message || e) }] };
      }
    },

    // 配额：{ used, budget, ratio, degraded }
    quota: function () {
      try {
        var used = _bytesOf(_eventsRef() || []);
        return {
          used: used,
          budget: _budget,
          ratio: _budget > 0 ? used / _budget : 0,
          degraded: _degraded === true
        };
      } catch (e) { _errors++; return { used: 0, budget: _budget, ratio: 0, degraded: _degraded === true }; }
    },

    // 调整字节预算（下一条 append 起按新预算裁剪）
    setBudget: function (bytes) {
      try {
        if (typeof bytes === 'number' && isFinite(bytes) && bytes > 0) { _budget = bytes; return true; }
        return false;
      } catch (e) { _errors++; return false; }
    },

    // 注入时钟（测试用；传 null 恢复默认）
    setClock: function (fn) {
      _nowFn = typeof fn === 'function' ? fn : null;
      return true;
    },

    // 内部错误计数（影子日志健康度）
    errors: function () { return _errors; },

    // 清空事件（测试用；不落盘）
    reset: function () {
      try {
        var evs = _eventsRef();
        if (evs) evs.length = 0;
        if (_store && _store.data) _store.data.eventSeq = 0;
        _degraded = false;
        _errors = 0;
        return true;
      } catch (e) { _errors++; return false; }
    }
  };

  return API;
})();
