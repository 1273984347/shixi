/**
 * src/js/32-sync-adapter.js —— 同步适配层（v4.0 · B5 批 · W-B 同步层）
 *
 * 【用途】
 *   为「将来可能出现的跨设备同步」定义**一份契约 + 一个默认实现 + 一组纯函数**。
 *   本批**不含真实服务端**（服务端按方案另起独立仓）⇒ 本文件交付的是
 *   「协议 + 适配层契约 + 纯函数」，供真适配器将来按同一契约接入。
 *
 * 【产品承诺的约束（硬）】
 *   本项目是**本地优先**的单文件应用：零外链、零运行时依赖、file:// 双击即用、离线完整可用。
 *   ⇒ ① **核心路径零网络**：本文件**不含任何浏览器网络 API 调用**（套件 C 组静态扫描兜底）。
 *      真适配器将来必须由**用户显式开启**后才引入网络，且不得破坏离线可用性。
 *   ⇒ ② **默认适配器不消费事件**：NullAdapter 是默认适配器，它**不丢事件**——
 *      push 返回 accepted: [] 只表示「当前没有适配器消费」，事件仍留在本地
 *      （事件日志 / outbox），等真适配器接管后再投递。
 *   ⇒ ③ **纯函数不碰 DOM、不碰 localStorage**：可被单测直接驱动。
 *
 * 【SyncAdapter 契约（任何实现方必须满足）】
 *   describe()          -> { name: string, offline: boolean }
 *   pull(since)         -> Promise<{ events: Event[], cursor }>
 *   push(events)        -> Promise<{ accepted: string[] }>
 *   bind(code)          -> Promise<{ ok: boolean, deviceId? }>
 *
 * 【accepted 的语义（T-17 · 契约固化）】
 *   push(events) 返回的 `accepted` **只表示「已被服务端消费（成功落库）的事件 id」**。
 *   ⚠️ 它**不是**「投递成功与否」的布尔标志，也不是「已尝试处理」的回执。
 *   · 未出现在 accepted 里的事件 ⇒ **仍留在本地队列**（本地 outbox / 事件日志）⇒ 由调用方负责重试。
 *   · 空数组 accepted（NullAdapter 的常态）= 「**没有任何适配器消费**」⇒ **不等于投递失败**，
 *     也不等于「事件已被丢弃」——事件原样留在本地，等真适配器接管后再投。
 *   · 调用方的正确用法：只把「出现在 accepted 里的 id」标记为已消费并从本地队列摘除；
 *     其余一律原样保留 ⇒ 服务端超时/部分失败/离线都不会造成事件丢失。
 *   · id 形态 = 事件 id（形如 "<deviceId>:<seq>"）⇒ 幂等去重键就是它（见下方「全序键与去重语义」）。
 *
 * 【cursor 的格式约定（T-18 · 契约固化）】
 *   pull(since) 返回的 `cursor` = 服务端给出的**增量拉取位点**，必须满足：
 *   · **可比较、可持久化的单调值** —— 真适配器建议用与本文件「全序键」一致的组合
 *     `(lamport, deviceId, seq)`：lamport 为 Lamport 逻辑时钟（缺省 0），deviceId 取事件归属设备，
 *     seq 取设备内序号。三元组按字典序比较即得全序 ⇒ 单调、不依赖墙上时钟、可跨设备比较。
 *   · **客户端必须原样回传服务端给的 cursor**，不得自行拼接、不得改格式、不得自行猜测/推算位点。
 *     ⇒ 服务端才能保证「不重复拉、不漏拉」；客户端自行拼接会让两端对位点理解不一致 ⇒ 重复拉或漏拉。
 *   · 持久化：cursor 需可落盘（跨会话/跨重启继续使用）⇒ 建议按「不透明字符串」整体存，
 *     解析时按服务端给定格式解析；未知格式应视为「不支持增量拉取」⇒ 退化为全量拉取，而不是猜。
 *   · NullAdapter 恒返回 `cursor: null`（离线 ⇒ 没有远端事件，也没有位点）⇒ 语义 = 「无增量可拉」。
 *
 * 【事件结构（沿用 B2 批 27-event-log.js）】
 *   { v, id, seq, at, t, cid, qid, qtype, fp, p }
 *   · id = "<deviceId>:<seq>" ⇒ **全局唯一** ⇒ 幂等去重键就是 id。
 *   · 事件可携带可选的 lamport 字段（Lamport 逻辑时钟），缺省视为 0。
 *
 * 【全序键与去重语义（本批选型，务必照此理解）】
 *   · 全序键 orderKey(ev) = [lamport, deviceId, seq]
 *       - lamport 缺省 0；
 *       - deviceId 取 ev.deviceId，没有就从 id 的 ":" 前缀取；
 *       - seq 取 ev.seq，缺省 0。
 *     之所以不直接用 at（墙上时钟）：跨设备时钟不可比，at 只作展示与排序的**末位兜底**。
 *   · 去重语义 = **同 id 取「规范化全序下的最小代表」**：
 *       先按 id 归并（同 id 多份时取全序键最小者；全序键再相同则按 id、再按内容 JSON 取最小），
 *       再按全序键排序输出。
 *       ⇒ 这样「同 id 多份且内容不同」的脏数据也能得到**与参数顺序无关**的确定性结果
 *         （若按「先出现者」保留，mergeEvents(a,b) 与 mergeEvents(b,a) 会因参数顺序而不同）。
 *       ⇒ 内容完全相同的重复事件（正常情况）取哪一份都等价于「保留先出现者」。
 *
 * 【顶层符号】
 *   唯一顶层符号 `SyncAdapter`（与 Store / EventLog 同级作用域，靠构建脚本拼进同一 <script>）。
 *   内部实现收进 IIFE ⇒ 不占用任何其他顶层名字（scripts/check-top-level-names.js 门禁）。
 */
const SyncAdapter = (function () {
  'use strict';

  // ============ 内部工具 ============

  function _isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }

  function _num(v, dflt) {
    return (typeof v === 'number' && isFinite(v)) ? v : dflt;
  }

  function _idOf(ev) {
    if (!ev) return '';
    if (typeof ev.id === 'string') return ev.id;
    if (typeof ev.id === 'number' && isFinite(ev.id)) return String(ev.id);
    return '';
  }

  // deviceId：优先显式字段；没有就从 id 的 ":" 前缀解析（id = "<deviceId>:<seq>"）。
  function _deviceIdOf(ev) {
    if (!ev) return '';
    if (typeof ev.deviceId === 'string' && ev.deviceId) return ev.deviceId;
    var id = _idOf(ev);
    var i = id.indexOf(':');
    if (i > 0) return id.slice(0, i);
    return id;
  }

  function _lamportOf(ev) { return _num(ev && ev.lamport, 0); }
  function _seqOf(ev) { return _num(ev && ev.seq, 0); }

  function _jsonOf(v) {
    try { return JSON.stringify(v); } catch (e) { return ''; }
  }

  // ============ 纯函数：全序键 / 比较器 ============

  /**
   * 全序键：[lamport, deviceId, seq]
   *   缺 lamport 视为 0；deviceId 从 id 前缀解析；seq 缺省 0。
   */
  function orderKey(ev) {
    return [_lamportOf(ev), _deviceIdOf(ev), _seqOf(ev)];
  }

  /**
   * 事件全序比较器（返回 -1 / 0 / 1）。
   *   先比全序键；全序键相同再比 id；id 也相同再比内容 JSON
   *   ⇒ 对**内容不同的**同 id 事件也能给出确定的先后，保证严格全序 + 顺序无关。
   */
  function compareEvents(a, b) {
    var ka = orderKey(a), kb = orderKey(b);
    if (ka[0] !== kb[0]) return ka[0] < kb[0] ? -1 : 1;
    if (ka[1] !== kb[1]) return ka[1] < kb[1] ? -1 : 1;
    if (ka[2] !== kb[2]) return ka[2] < kb[2] ? -1 : 1;
    var ia = _idOf(a), ib = _idOf(b);
    if (ia !== ib) return ia < ib ? -1 : 1;
    var sa = _jsonOf(a), sb = _jsonOf(b);
    if (sa === sb) return 0;
    return sa < sb ? -1 : 1;
  }

  // ============ 纯函数：去重 / 归并 ============

  /**
   * 按 id 去重（同 id 只留一条）。
   *   同 id 多份 ⇒ 取全序键最小者（再比 id、再比内容 JSON）⇒ 与输入顺序无关。
   *   没有合法 id 的事件**不去重**（原样保留），避免误伤脏数据。
   */
  function dedupeById(events) {
    var src = Array.isArray(events) ? events : [];
    var out = [];
    var idx = Object.create(null);
    var i, ev, id, p;
    for (i = 0; i < src.length; i++) {
      ev = src[i];
      if (!_isObj(ev)) continue;
      id = _idOf(ev);
      if (!id) { out.push(ev); continue; }
      if (!(id in idx)) { idx[id] = out.length; out.push(ev); continue; }
      p = idx[id];
      if (compareEvents(ev, out[p]) < 0) out[p] = ev;
    }
    return out;
  }

  /**
   * 归并任意多个事件数组：去重 + 按全序键排序。
   *   结果与参数顺序无关（幂等 + 顺序无关）。
   */
  function mergeSorted() {
    var all = [];
    var i, a;
    for (i = 0; i < arguments.length; i++) {
      a = arguments[i];
      if (Array.isArray(a)) all = all.concat(a);
    }
    return dedupeById(all).sort(compareEvents);
  }

  /**
   * 合并两个事件数组：按 id 去重 + 按全序键排序。
   *   mergeEvents(a, b) ≡ mergeEvents(b, a)（含顺序）；mergeEvents(a, a) ≡ a（内容与条数不变）。
   */
  function mergeEvents(a, b) {
    return mergeSorted(a, b);
  }

  // ============ 纯函数：Lamport 时钟 ============

  /**
   * Lamport 全序推进：next = max(local, remoteLamport) + 1。
   *   结果**严格大于**两个入参 ⇒ 本地事件总能排在远端已见事件之后。
   */
  function nextLamport(local, remoteLamport) {
    var l = _num(local, 0);
    var r = _num(remoteLamport, 0);
    return Math.max(l, r) + 1;
  }

  // ============ 契约检查 ============

  /**
   * 检查某个适配器是否满足 SyncAdapter 契约。
   *   返回 { ok: boolean, missing: string[] }（missing 列出缺失/不合格的方法）。
   */
  function checkContract(adapter) {
    var missing = [];
    var names = ['describe', 'pull', 'push', 'bind'];
    var i, n, fn;
    for (i = 0; i < names.length; i++) {
      n = names[i];
      fn = adapter ? adapter[n] : null;
      if (typeof fn !== 'function') { missing.push(n); continue; }
    }
    return { ok: missing.length === 0, missing: missing };
  }

  // ============ NullAdapter：默认适配器（离线、不消费、不丢事件）============

  /**
   * NullAdapter —— 默认适配器。
   *   · describe() => { name: 'null', offline: true }
   *   · pull(since) => { events: [], cursor: null }   （离线 ⇒ 没有可拉的远端事件）
   *   · push(events) => { accepted: [] }              （**没有适配器消费**，事件仍留在本地）
   *   · bind(code) => { ok: false }                   （离线 ⇒ 无法绑定）
   *   ⚠️ push **不修改**入参数组（不 pop、不清空）⇒ 绝不丢事件。
   *   ⚠️ 本类**只实现契约**，不定义语义；语义见文件头「accepted 的语义（T-17）」与
   *      「cursor 的格式约定（T-18）」两节 —— 真适配器必须与之一致。
   */
  function NullAdapter() {}

  /**
   * describe() —— 适配器自述。
   *   返回 { name: string, offline: boolean }：name = 适配器名；offline = 当前是否处于离线态
   *   （离线 ⇒ 不得发起任何网络请求；本项目核心路径零网络是硬约束）。
   */
  NullAdapter.prototype.describe = function () {
    return { name: 'null', offline: true };
  };

  /**
   * pull(since) —— 增量拉取远端事件。
   *   @param {string|null} since 上一次 pull 返回的 cursor（**原样回传**，见文件头 cursor 约定）。
   *   @returns {Promise<{events: Event[], cursor: string|null}>}
   *   · events = 服务端在 since 之后的增量事件（可为空数组）。
   *   · cursor = 服务端给出的新位点；**不透明、可比较、可持久化**（真适配器建议用
   *     (lamport, deviceId, seq) 组合，与本文件全序键一致）。
   *   · NullAdapter（离线）：恒返回 { events: [], cursor: null } ⇒ 语义 = 「无增量可拉」。
   */
  NullAdapter.prototype.pull = function (since) {
    return Promise.resolve({ events: [], cursor: null });
  };

  /**
   * push(events) —— 把本地事件投递给服务端。
   *   @param {Event[]} events 待投递的本地事件（**不得**在本方法内 pop/清空入参）。
   *   @returns {Promise<{accepted: string[]}>}
   *   ⚠️ accepted **只表示「已被服务端消费的事件 id」**（T-17）：
   *     · 未出现在 accepted 里的事件**仍留在本地队列**，由调用方重试；
   *     · 空数组 = 「没有适配器消费」，**不等于投递失败**，更不等于事件被丢弃；
   *     · 调用方只把 accepted 里的 id 标记为已消费并摘出本地队列。
   *   · NullAdapter（离线）：恒返回 { accepted: [] }，且**不修改** events ⇒ 本地事件原样保留。
   */
  NullAdapter.prototype.push = function (events) {
    // ⚠️ 只回一个空 accepted（= 没被消费），**不碰** events ⇒ 调用方的本地事件原样保留。
    return Promise.resolve({ accepted: [] });
  };

  /**
   * bind(code) —— 用配对码把本机绑定到服务端账号/档案。
   *   @param {string} code 服务端给出的配对码。
   *   @returns {Promise<{ok: boolean, deviceId?: string}>}
   *   · ok = 是否绑定成功；deviceId = 服务端认定的设备标识（用于事件归属与去重）。
   *   · NullAdapter（离线）：恒返回 { ok: false } ⇒ 无法绑定。
   */
  NullAdapter.prototype.bind = function (code) {
    return Promise.resolve({ ok: false });
  };

  function createNullAdapter() { return new NullAdapter(); }

  // ============ 导出 ============
  return {
    VERSION: 'v4.0-b5',
    // 默认实现
    NullAdapter: NullAdapter,
    createNullAdapter: createNullAdapter,
    // 契约检查
    checkContract: checkContract,
    // 纯函数
    mergeEvents: mergeEvents,
    mergeSorted: mergeSorted,
    dedupeById: dedupeById,
    orderKey: orderKey,
    compareEvents: compareEvents,
    nextLamport: nextLamport
  };
})();
