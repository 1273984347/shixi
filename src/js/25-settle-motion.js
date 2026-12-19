// ============ 结算弹层动效（GSAP 编排 + prefers-reduced-motion 降级门）============
// v3.99.0：结算弹层（showResult / renderSettlementModal）的反馈动效改由**一条 GSAP 时间轴**编排，
//   顺带给「分数 / 正确率 / 连击」这类数字加**滚动到位**。
//
// 为什么不再用 CSS 做星星逐颗弹入：
//   ① 现状是「.modal-stars .star { animation: starPop ... } + nth-child 硬编码 delay(.1/.25/.4s)」
//      ⇒ 改节奏要改 CSS；且 delay 期间 keyframes 的 backwards 填充让星星停在 scale(0)，
//      截图/验收早于 0.4s 就会看到「100% 只有一颗星」（历史上真发生过一次误判）。
//   ② CSS animation 与 GSAP 写的 inline transform **同抢 transform**：CSS animation 优先级更高
//      ⇒ 两边同时驱动会互相盖掉（GSAP 的值被 keyframes 覆盖）。
//      ⇒ 二选一：CSS 侧由 src/styles/06-motion-settle.css 关掉 .modal-stars .star 的 animation
//        （⚠️ **只关 .modal-stars .star**；@keyframes starPop / bounce 的**定义本身保留**，
//          .modal-emoji 的 animation: bounce 一个字都没动，仍在 src/styles/03-views-quiz.css）。
//   ③ 兜底：若 06-motion-settle.css 没进 src/manifest.json（CSS 兜底没生效），本模块会**检测到**
//      「CSS 仍在驱动星星」⇒ 主动**放弃**星星的 GSAP 动画，只保留数字滚动 ⇒ 绝不自相矛盾地双驱。
//
// 对外契约（就这两个，别的一律不承诺）：
//   window.MotionSettle.play(root, opts) —— 结算层挂载后调用一次；root = 弹层根元素（.modal-overlay）
//   window.MotionSettle.reduced          —— 当前是否处于 reduced-motion 降级通道（boolean）
//
// ⚠️ 时间预算：结算是**终态弹层**（没有「末题 350ms 结算窗口」那种硬约束）⇒
//   星星逐颗总时长 ≤600ms（实测 0.1s×2 + 0.34s = 0.54s）、数字滚动 ≤800ms（实测 0.75s）。
//
// ⚠️ 数字滚动的写法约定：
//   · 用 GSAP 补间 + onUpdate 写 **textContent**（⛔ 不用 CSS counter、⛔ 不用 innerHTML 拼字符串）。
//   · 只写**第一个文本节点**（.modal-stat-value 里可能有 <span> 子节点装「/50」小字后缀，
//     整块 textContent 赋值会把子节点删掉 ⇒ 那是改 DOM 结构）。
//   · onUpdate 在**第一帧**才写 ⇒ 同步读 DOM 的断言（tests 里 showResult 后立刻读文本的写法）
//     仍能读到**最终值**，不会读到中间态。
const MotionSettle = {
  ready: false,        // init() 是否已跑
  reduced: false,      // 当前系统是否要求减少动画（对外可读）
  plays: 0,            // 播放次数（降级路径也计数）
  last: null,          // 最近一次触发的快照 { mode, reason, plays }
  _mm: null,           // gsap.matchMedia 上下文
  _play: null,         // 当前生效的播放实现（由 matchMedia 决定：动画版 or 终态版）
  _ctx: null,          // 当前时间轴的 gsap.context（重复调用先 revert ⇒ 不叠加）
  _finals: [],         // 数字元素的「最终文本」快照（中断/降级时还原用；存的是数据不是 tween）

  // 启动时调用一次（play() 内部也会兜底调一次）：建 matchMedia 上下文。
  init() {
    if (this.ready) return;
    this.ready = true;
    if (typeof window.gsap === "undefined") {
      // vendor 缺失/加载失败 ⇒ 不播任何 JS 动效（CSS 兜底由 .no-gsap 规则接管）
      this.last = { mode: "disabled", reason: "gsap-missing", plays: 0 };
      return;
    }
    this._mm = window.gsap.matchMedia();
    // ⚠️ gsap.matchMedia().add() 的 handler **立即**同步执行匹配项 ⇒ init() 返回后
    //   _play 必已就绪；偏好中途变化 ⇒ GSAP 先跑 cleanup（revert 在跑的动画）再重跑新 handler
    //   ⇒ _play 自动切到新实现。
    this._mm.add({
      reduceMotion: "(prefers-reduced-motion: reduce)",
      fullMotion: "(prefers-reduced-motion: no-preference)"
    }, (ctx) => {
      const reduce = !!ctx.conditions.reduceMotion;
      this.reduced = reduce;
      this._play = reduce ? settlePlayFinalState : settlePlayTimeline;
      // ⚠️ cleanup：偏好中途变化时执行
      //   ① revert 在跑的时间轴 ⇒ GSAP 写过的 inline style 清回原样（零残留）；
      //   ② 数字还原成**最终值** ⇒ 否则会停在「滚到一半」的中间态（那是真实功能缺陷，不是观感问题）。
      return () => {
        if (this._ctx) { try { this._ctx.revert(); } catch (e) { /* 忽略 */ } this._ctx = null; }
        restoreFinalValues(this._finals);
        this._finals = [];
        this._play = null;
      };
    });
  },

  // 结算层挂载后调用（唯一播放入口）。
  // root：弹层根元素（.modal-overlay）；opts：见下方 OPT 字段说明。
  // 返回 true = 已受理；false = root 非法（静默跳过，绝不抛错打断结算流程）。
  play(root, opts) {
    const o = opts || {};
    // ⚠️ init() 放在 root 守卫**之前**：哪怕 root 非法，也要把 matchMedia 降级通道建起来
    //   （外部要能读到 MotionSettle.reduced）。
    if (!this.ready) this.init();
    if (!root || typeof root.querySelectorAll !== "function") return false;
    // ⚠️ 兜底：_play 未就绪（老浏览器两个媒体条件都不匹配 / GSAP 异常）⇒ 直接终态，
    //   绝不「等动画」——结算数字必须**立刻**可见。
    const fn = this._play || settlePlayFinalState;
    fn(root, o);
    return true;
  }
};

// ============================ 降级实现 ============================
// 降级：**一个 tween 都不播**、**一个字节都不写** ⇒ 元素保持 CSS 原样、零 inline 残留。
// 这是「降级」的最强形态：不是「把动画时长设成 0」（那仍会写 inline style），
// 而是**根本不碰元素**⇒ 与动画跑完后的终态逐项同构。
// ⚠️ 数字此时仍是页面渲染出来的**最终值**（降级路径从不把它改成 0）
//   ⇒ 绝不存在「数字停在 0 要等动画才跳」的中间态。
function settlePlayFinalState(root, opts) {
  MotionSettle.plays += 1;
  MotionSettle.last = {
    mode: MotionSettle.reduced ? "reduced" : "noop",
    reason: MotionSettle.reduced ? "prefers-reduced-motion" : "no-motion-context",
    plays: MotionSettle.plays
  };
}

// ============================ 动画实现 ============================
// 一条时间轴：星星逐颗弹入（stagger）→ 数字滚动到位（stagger）。
function settlePlayTimeline(root, opts) {
  const gs = window.gsap;

  // ⚠️ 幂等：同一弹层重复调用 ⇒ 先收掉上一条时间轴
  //   （revert 同时把 GSAP 写过的 inline style 清回原样，数字也还原成最终值）。
  if (MotionSettle._ctx) { try { MotionSettle._ctx.revert(); } catch (e) { /* 忽略 */ } MotionSettle._ctx = null; }
  restoreFinalValues(MotionSettle._finals);
  MotionSettle._finals = [];

  const targets = collectNumberTargets(root, opts);
  MotionSettle._finals = targets.map(t => ({ node: t.node, text: t.finalText }));

  const stars = Array.prototype.slice.call(root.querySelectorAll(".modal-stars .star"));
  // ⚠️ CSS 兜底判定：若 CSS 侧没关掉 starPop（06-motion-settle.css 没进 manifest），
  //   CSS animation 会与 GSAP 同抢 transform ⇒ 此时**放弃星星的 GSAP 动画**（让 CSS 兜底），
  //   只保留数字滚动 ⇒ 绝不自相矛盾地双驱（CSS 的 keyframes 会把 GSAP 的 transform 盖掉）。
  const cssDrives = stars.length ? getComputedStyle(stars[0]).animationName !== "none" : false;

  let starsEnd = 0, numbersEnd = 0;
  MotionSettle._ctx = gs.context(() => {
    const tl = gs.timeline();

    // —— 1) 星星逐颗弹入（总时长 ≤600ms）——
    if (!cssDrives && stars.length) {
      const filled = stars.filter(s => !s.classList.contains("empty"));
      const empty = stars.filter(s => s.classList.contains("empty"));
      // 只动 transform / opacity；⛔ 不用 autoAlpha（会写 visibility:hidden ⇒ Playwright visible 判据会挂）。
      // clearProps:"all" ⇒ 动画结束**不留 inline 残留**（与降级态逐项同构）。
      // ⚠️ scale 与 opacity **分两条补间**：scale 要 back.out 的过冲（弹入的「弹」感），
      //   而 back.out 会把缓动值推到 >1 ⇒ 共用同一条补间会让 opacity 被写成 1.22 这种越界值。
      //   ⇒ opacity 单走 power2.out（单调不过冲）。
      if (filled.length) {
        tl.fromTo(filled, { scale: 0 },
          { scale: 1, duration: 0.34, ease: "back.out(2.8)", stagger: 0.1, clearProps: "all" }, 0);
        tl.fromTo(filled, { opacity: 0 },
          { opacity: 1, duration: 0.34, ease: "power2.out", stagger: 0.1, clearProps: "all" }, 0);
        starsEnd = Math.max(starsEnd, 0.1 * (filled.length - 1) + 0.34);
      }
      if (empty.length) {
        tl.fromTo(empty, { scale: 0.6 },
          { scale: 1, duration: 0.26, ease: "power2.out", stagger: 0.1, clearProps: "all" }, 0.05);
        tl.fromTo(empty, { opacity: 0 },
          { opacity: 1, duration: 0.26, ease: "power2.out", stagger: 0.1, clearProps: "all" }, 0.05);
        starsEnd = Math.max(starsEnd, 0.05 + 0.1 * (empty.length - 1) + 0.26);
      }
    }

    // —— 2) 数字滚动（总时长 ≤800ms）——
    // 用 GSAP 补间驱动一个代理对象，onUpdate 里写 textContent。
    targets.forEach((t, i) => {
      const proxy = { v: 0 };
      const at = 0.05 + i * 0.05;
      tl.to(proxy, {
        v: t.value,
        duration: 0.55,
        ease: "power2.out",
        onUpdate: () => t.setValue(proxy.v),
        onComplete: () => t.restore()      // 还原成**逐字**的最终文本（避免格式化差异）
      }, at);
      numbersEnd = Math.max(numbersEnd, at + 0.55);
    });
  }, root);

  MotionSettle.plays += 1;
  MotionSettle.last = {
    mode: cssDrives ? "animated-css-stars" : "animated",
    reason: cssDrives ? "css-starpop-not-disabled" : "gsap-timeline",
    plays: MotionSettle.plays,
    // ⏱ 时间预算（对外可读，便于自动化断言）：
    //   stars ≤0.6s（星星逐颗弹入总时长）、numbers ≤0.8s（数字滚动总时长）
    stars: starsEnd,
    numbers: numbersEnd
  };
}

// ============================ 数字目标收集 ============================
// 页面上的数字有两处来源，两处都按**同一个口径**处理：
//   ① .result-ring > span（正确率 % 或 得分/满分）
//   ② .modal-stat .modal-stat-value（正确率 / 答对题数 / 最高连击 / 卷面得分 / 错题数 …）
// 取值优先级：**页面已渲染的值**（权威）> opts 里的同名字段（仅在与页面值一致时采用，
//   免得「滚动终点」与「页面显示值」打架 ⇒ 末尾跳一下）。
function collectNumberTargets(scope, opts) {
  const out = [];
  const ring = scope.querySelector(".result-ring > span");
  if (ring) pushTarget(out, ring, "", opts, true);
  const stats = scope.querySelectorAll(".modal-stat");
  for (let i = 0; i < stats.length; i++) {
    const valEl = stats[i].querySelector(".modal-stat-value");
    if (!valEl) continue;
    const labEl = stats[i].querySelector(".modal-stat-label");
    const label = labEl ? (labEl.textContent || "") : "";
    pushTarget(out, valEl, label, opts, isScrollableStat(label));
  }
  return out;
}

// ⚠️ v3.99.0：**只有「越大越好」的量才滚动**（正确率 / 卷面得分）。
//   「答对题数 / 最高连击 / 错题数」这类**分子计数一律不滚** ——
//   从 0 滚到 N 的中间帧（如「答对 0 题」）在语义上是**错的**，用户会短暂误读；
//   宁可少滚几个，也不要出语义错误的中间态（实测 150ms 帧确实出现「0/2」）。
function isScrollableStat(label) {
  return /正确率|准确率|得分|分数/.test(String(label || ""));
}

// 把一个元素登记成数字目标（只认**第一个含数字的文本节点**）。
function pushTarget(list, el, label, opts, scrollable) {
  // ⚠️ v3.99.0：scrollable === false ⇒ 该数字**不参与滚动**（保持页面渲染的终值）。
  //   用于「答对题数 / 最高连击 / 错题数」这类分子计数 —— 从 0 滚起的中间帧语义是错的。
  if (scrollable === false) return;
  const node = firstTextNodeWithNumber(el);
  if (!node) return;                       // 「不判分」这类纯文本 ⇒ 不动
  const m = /(\d+(?:\.\d+)?)/.exec(node.nodeValue);
  if (!m) return;
  const domValue = parseFloat(m[1]);
  if (!isFinite(domValue)) return;
  const override = optsValueForLabel(label, opts);
  // ⚠️ 覆盖值只在与页面渲染值一致时采用（±0.51 容忍 0.5 分这类四舍五入差）
  const value = (typeof override === "number" && isFinite(override) && Math.abs(override - domValue) < 0.51)
    ? override : domValue;
  const finalText = node.nodeValue;
  const target = {
    node: node,
    value: value,
    finalText: finalText,
    // 只替换**第一个**数字 token（前缀/后缀里的数字保持原样，如「17/20」的 20、「🔥7」的 7）
    setValue(v) {
      const cur = node.nodeValue;
      const mm = /(\d+(?:\.\d+)?)/.exec(cur);
      if (!mm) return;
      node.nodeValue = cur.slice(0, mm.index) + fmtNum(v, mm[1]) + cur.slice(mm.index + mm[1].length);
    },
    restore() {
      node.nodeValue = finalText;   // 逐字还原 ⇒ 与「没播过动画」完全一致
    }
  };
  list.push(target);
}

// 第一个含数字的**文本节点**（⛔ 不动元素子节点 ⇒ 不改 DOM 结构）
function firstTextNodeWithNumber(el) {
  const nodes = el.childNodes;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.nodeType === 3 && /\d/.test(n.nodeValue)) return n;
  }
  return null;
}

// 数字格式化：小数保留原小数位，整数直接取整
function fmtNum(v, raw) {
  const dec = (String(raw).split(".")[1] || "").length;
  if (dec > 0) return (Math.round(v * 10) / 10).toFixed(dec);
  return String(Math.round(v));
}

// label 语义 → opts 字段（页面上的中文标签是唯一依据，避免调用方与 DOM 结构耦合）
function optsValueForLabel(label, opts) {
  const s = String(label || "");
  const map = [
    [/正确率/, "accuracy"],
    [/答对/, "correct"],
    [/连击/, "combo"],
    [/卷面得分/, "score"],
    [/客观/, "mcScore"],
    [/主观/, "essayScore"],
    [/错题/, "wrongCount"],
    [/已作答/, "total"],
    [/经验|^\s*XP/i, "xp"]
  ];
  for (let i = 0; i < map.length; i++) {
    if (map[i][0].test(s)) {
      const v = opts[map[i][1]];
      return typeof v === "number" ? v : undefined;
    }
  }
  return undefined;
}

// 还原数字到最终值（降级切换 / 重复播放时用；只改文本，不留 inline style）
function restoreFinalValues(list) {
  for (let i = 0; i < list.length; i++) {
    try { list[i].node.nodeValue = list[i].text; } catch (e) { /* 节点可能已卸载 */ }
  }
}

// 对外全局（⛔ 用 window. 显式挂载：顶层 const 不会自动成为 window 属性）
window.MotionSettle = MotionSettle;
