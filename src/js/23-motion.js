// ============ 动画层（GSAP 编排 + prefers-reduced-motion 降级门）============
// v3.98.0：答题反馈动效的**唯一入口**。
//
// 为什么要有这一层（不是为了"用上 GSAP"）：
//   ① 现状缺口：判分反馈散成三处互不知情的 CSS 动画——选项 .correct 走 @keyframes bounce、
//      .wrong 走 shake（src/styles/03-views-quiz.css）；而**反馈条本身没有任何入场动效**
//      （整条"啪"地一下出现）⇒ 判分图标与解析文字同时涌现，缺少"判分 → 解析"的递进引导。
//   ② GSAP 的不可替代性在**编排**：一条 timeline 串起「图标弹入 → 标题 → 副文 → 解析」
//      的递进序列，且判对 / 判错 / 无答案共用同一条时间轴只换参数
//      （纯 CSS 要写三套 delay 链，且改一处动效就得重排三处）。
//   ③ ⚠️ **降级门必须自己写**：项目既有的 reduced-motion 兜底是 **CSS 层**全局钳制
//      （src/styles/04-views-profile.css 的 animation-duration: .01ms !important）——
//      它管得住 CSS 动画，**管不住 GSAP 由 JS 驱动的 inline transform/opacity**。
//      ⇒ 本层用 gsap.matchMedia() 建一条显式降级通道：reduce 偏好 ⇒ **一个 tween 都不播**，
//        元素保持 CSS 原样（**零 inline 残留**）⇒ 与"动画跑完"的终态逐项同构
//        （判据见 tools/gsap-motion-check.js 的 A/B 对照断言）。
//
// 对外契约（就这三个，别的一律不承诺）：
//   Motion.init()                        —— 启动时调用一次（21-boot.js）
//   Motion.playQuizFeedback(root, opts)  —— 判分那一刻调用，opts.state ∈ correct|wrong|pending
//   window.__motion                      —— 测试探针 { ready, reduced, plays, last }
//
// ⚠️ 时间预算：末题判分后 **350ms** 就弹结算层（scheduleSettle，v3.44.0）⇒ 本层整条
//   时间轴必须 ≤ 300ms，否则解析文字还没淡入完就被结算层盖住（用户看不到自己错在哪）。
//   ⛔ 末题判分后不要在本层里加"等待动画结束再结算"——那会改结算时序、连带改测试口径。
//
// ⚠️ 降级态与动画态的**等价判据**（验证时按这个判，别按 transform 字符串判）：
//   降级态 = 零 inline style（GSAP 没碰过元素）；动画态 = 跑完后留 inline transform。
//   两者 computed transform 字符串**必然不同**（none vs matrix(1,0,0,1,0,0)），
//   但几何/透明度/颜色**完全同构** ⇒ 判据是几何 + opacity + 颜色，不是 transform 字符串。
const Motion = {
  ready: false,        // init() 是否已跑
  reduced: false,      // 当前系统是否要求减少动画
  plays: 0,            // 判分动效触发次数（降级路径也计数）
  last: null,          // 最近一次触发的快照 { mode, state, reason }
  _ctx: null,          // 当前时间轴的 gsap.context（换题时先 revert）
  _play: null,         // 当前生效的播放实现（由 matchMedia 决定：动画版 or 终态版）
  _mm: null,           // gsap.matchMedia 上下文

  // 启动时调用一次：建 matchMedia 上下文；无 GSAP 时挂 CSS 兜底类。
  init() {
    if (this.ready) return;
    this.ready = true;
    if (typeof window.gsap === "undefined") {
      // vendor 缺失/加载失败 ⇒ 不播任何 JS 动效，改由 CSS 的 .no-gsap 兜底类接管
      // （保留原 @keyframes bounce / shake）⇒ 应用功能与观感降级但不破。
      document.documentElement.classList.add("no-gsap");
      this.last = { mode: "disabled", state: null, reason: "gsap-missing", plays: 0 };
      return;
    }
    this._mm = window.gsap.matchMedia();
    // ⚠️ gsap.matchMedia().add() 的 handler **立即**同步执行匹配项 ⇒ init() 返回后
    //   _play 必已就绪；偏好中途变化 ⇒ GSAP 先 revert 旧 handler 再重跑新 handler ⇒
    //   _play 自动切到新实现（这正是用 matchMedia 而不是自己读 matchMedia().matches 的理由：
    //   前者连带**回收**在跑的旧动画，后者只切分支、旧 tween 还在跑）。
    this._mm.add({
      reduceMotion: "(prefers-reduced-motion: reduce)",
      fullMotion: "(prefers-reduced-motion: no-preference)"
    }, (ctx) => {
      const reduce = !!ctx.conditions.reduceMotion;
      this.reduced = reduce;
      this._play = reduce ? quizPlayFinalState : quizFeedbackTimeline;
      return () => { this._play = null; };
    });
  },

  // 判分那一刻调用（唯一播放入口）。
  // root：容器（一般传 mainEl()）；opts：{ state: "correct"|"wrong"|"pending" }
  playQuizFeedback(root, opts) {
    const o = opts || {};
    const state = o.state || "correct";
    if (!this.ready) this.init();
    // ⚠️ 兜底：_play 未就绪（老浏览器两个媒体条件都不匹配 / GSAP 异常）⇒ 直接终态，
    //   绝不"等动画"——判分反馈必须**立刻**可见。
    const fn = this._play || quizPlayFinalState;
    fn(root, o);
  },

  // ===== v3.99.0：三个子动效层的门面（统一入口仍只有 Motion 一个对象）=====
  // 各子层自建 matchMedia 降级通道、自带幂等与清理；门面只做转发与空守卫。
  // ⚠️ 用 window.X 取实现层：子层是**顶层 const**（不进 window），
  //   且所有 js 拼成同一段脚本 ⇒ 跨文件直接写 MotionSettle 会踩 TDZ。
  playViewTransition(root) {
    if (window.MotionView && typeof window.MotionView.play === "function") return window.MotionView.play(root);
    return false;
  },
  playSettleFeedback(root, opts) {
    if (window.MotionSettle && typeof window.MotionSettle.play === "function") return window.MotionSettle.play(root, opts);
    return false;
  },
  bindCardSwipe(cardEl, opts) {
    if (window.MotionCard && typeof window.MotionCard.bind === "function") return window.MotionCard.bind(cardEl, opts);
    return null;
  }
};

// 降级实现：**不做任何 tween** ⇒ 元素保持 CSS 原样（零 inline 残留）。
// 这是"降级"的最强形态：不是"把动画时长设成 0"（那仍会写 inline style），
// 而是**根本不碰元素**⇒ 与动画跑完后的终态逐项同构。
function quizPlayFinalState(root, opts) {
  Motion.plays += 1;
  Motion.last = {
    mode: Motion.reduced ? "reduced" : "noop",
    state: (opts && opts.state) || "correct",
    reason: Motion.reduced ? "prefers-reduced-motion" : "no-motion-context",
    plays: Motion.plays
  };
}

// 动画实现：一条时间轴串起「选项反馈 → 图标弹入 → 标题 → 副文 → 提示」。
function quizFeedbackTimeline(root, opts) {
  const state = (opts && opts.state) || "correct";
  const scope = root && root.querySelectorAll ? root : null;
  if (!scope) { quizPlayFinalState(root, opts); return; }
  const gs = window.gsap;

  // ⚠️ 上一条时间轴先收：换题/重渲染会把旧节点从 DOM 摘掉，旧 tween 仍在跑（对 detached 节点空转），
  //   且会继续往已废弃节点写 inline style。revert 同时把 GSAP 写过的 inline style 清回原样。
  if (Motion._ctx) { Motion._ctx.revert(); Motion._ctx = null; }

  Motion._ctx = gs.context(() => {
    const tl = gs.timeline({ defaults: { duration: 0.2, ease: "power3.out" } });

    // —— 1) 选项层：判对=弹入，判错=抖动，判无答案=轻缩 ——
    //    只动 transform，不动 opacity：.quiz-option.disabled 有 opacity:.6 规则，
    //    动 opacity 会盖掉它（答后选项全部 disabled ⇒ 会被压到 .6）。
    if (state === "correct") {
      tl.fromTo(scope.querySelectorAll(".quiz-option.correct"),
        { scale: 0.94 },
        { scale: 1, duration: 0.28, ease: "back.out(2.4)", stagger: 0.03 }, 0);
    } else if (state === "wrong") {
      const wrongs = scope.querySelectorAll(".quiz-option.wrong");
      wrongs.forEach((el, i) => {
        const at = i * 0.03;
        tl.to(el, { x: -8, duration: 0.05, ease: "power1.out" }, at)
          .to(el, { x: 7, duration: 0.05, ease: "power1.out" }, at + 0.05)
          .to(el, { x: -5, duration: 0.05, ease: "power1.out" }, at + 0.10)
          .to(el, { x: 3, duration: 0.05, ease: "power1.out" }, at + 0.15)
          .to(el, { x: 0, duration: 0.05, ease: "power1.out" }, at + 0.20);
      });
      // 正确项轻推一下（告诉用户"答案是它"，但不抢焦点）
      tl.fromTo(scope.querySelectorAll(".quiz-option.correct"),
        { scale: 1 },
        { scale: 1.03, duration: 0.14, yoyo: true, repeat: 1, ease: "power2.out" }, 0.06);
    } else {
      tl.fromTo(scope.querySelectorAll(".quiz-option.pending"),
        { scale: 0.96 }, { scale: 1, duration: 0.2, ease: "power2.out" }, 0);
    }

    // —— 2) 反馈条：图标弹入 → 标题 → 副文 → 备注 → 解析（递进）——
    const icon = scope.querySelector(".fb-icon");
    if (icon) {
      if (state === "wrong") {
        tl.to(icon, { x: -6, duration: 0.05, ease: "power1.out" }, 0)
          .to(icon, { x: 5, duration: 0.05, ease: "power1.out" }, 0.05)
          .to(icon, { x: 0, duration: 0.05, ease: "power1.out" }, 0.10);
      }
      // ⚠️ 用 opacity 而非 autoAlpha：autoAlpha 到 0 会写 visibility:hidden
      //   ⇒ 元素在 Playwright 眼里"不可见"（visible 判据含 visibility）⇒ 会打挂既有套件。
      tl.fromTo(icon, { scale: 0.55, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.3, ease: "back.out(2.6)" }, 0.02);
    }
    // 文本层：opacity 0→1 + y 6→0（transform 不影响布局 ⇒ 反馈条高度不跳）
    const textLayers = [
      [".fb-title", 0.05, 0.22],
      [".fb-sub", 0.09, 0.22],
      [".fb-note", 0.11, 0.2],
      [".fb-hint", 0.13, 0.17]
    ];
    textLayers.forEach(([sel, at, dur]) => {
      const el = scope.querySelector(sel);
      if (!el) return;
      tl.fromTo(el, { opacity: 0, y: 6 },
        { opacity: 1, y: 0, duration: dur, ease: "power3.out" }, at);
    });

    // —— 3) 连击徽标（连击 ≥3 才渲染；只动 scale，不动 opacity——CSS 给过它自己的色）——
    const combo = scope.querySelector(".quiz-combo");
    if (combo) {
      tl.fromTo(combo, { scale: 0.7 },
        { scale: 1, duration: 0.26, ease: "back.out(3)" }, 0);
    }
  }, scope);

  Motion.plays += 1;
  Motion.last = {
    mode: "animated",
    state: state,
    reason: "gsap-timeline",
    plays: Motion.plays
  };
}

// 测试探针：挂 window 供 Playwright 读取（不参与任何业务逻辑）。
window.__motion = Motion;
