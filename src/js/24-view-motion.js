// ============ 视图入场动效（v3.99.0）============
// 视图切换时给**新渲染出来的内容**一条「淡入 + 轻微上移」的入场时间轴（GSAP core，无插件）。
//
// 为什么**不用 Flip 插件**：
//   官方 Flip 是给「同一个元素在两个布局状态之间移动」用的（FLIP：First-Last-Invert-Play）。
//   本项目的视图切换是 main.innerHTML = ... 的**全量替换**（06-chrome.js 的 renderMain）
//   ⇒ 旧节点被丢弃、新节点是全新对象 ⇒ **跨视图不存在"共享元素"** ⇒ Flip 无处可用。
//   ⇒ 本层只用 GSAP core（gsap.from / gsap.context / gsap.matchMedia），不引任何新依赖。
//
// ⚠️ 为什么动效落在**容器的直接子元素**上、而不是容器本身（本层最关键的一条取舍）：
//   容器 #app-main 是**滚动容器**（overflow-y:auto），且视图里有 **sticky 钉底**元素
//   （.quiz-footer / .cards-view .modal-actions）。若给**容器本身**加 transform：
//     ① 容器自己的 getBoundingClientRect() 会跟着位移 ⇒ 容器内 sticky 钉底元素被推出
//        窗口下沿 ⇒ **既有几何守卫会当场翻红**
//        （tests/adversarial/d6-geometry-probe.js 的 W91_fbGeom 断言
//         "br.bottom <= innerHeight + 0.5"，即按钮零滚动完整可见）；
//     ② 容器带 transform ⇒ 变成 fixed 后代的包含块，层叠/定位语义被改写。
//   ⇒ 本层只动**视图根内容**（容器的直接子元素）：容器自身**全程零 inline style**
//     （连瞬时的都没有），位移被关在"内容层"里，容器的几何与滚动语义一字不变。
//
// ⚠️ CSS transition 打架体检：视图根内容（直接子元素）上**不得有** transform/opacity 的
//   CSS transition —— 否则 transition 会追着 GSAP 每帧的目标值做插值 ⇒ 动效被"抹平"。
//   已核（tmpe/view-motion/regress.js 的 R7）：map/profile/stats/keypoints/cards 各视图
//   直接子元素的 computed transition-duration **均为 0s** ⇒ 当前无此冲突。
//   ⚠️ 若将来给视图根内容加 transition，须同步排除（transition 属 CSS 层，改样式文件即可）。
//
// 为什么只做**一条**入场（不做逐节点 stagger）：
//   知识树有 200+ 节点 ⇒ 逐子元素 stagger 会明显卡（每节点一条 tween + 每帧重算）。
//   本层是**一次 gsap.from 调用**（同时起、无 stagger），目标是容器的**直接子元素**
//   （通常 < 30 个）；知识树的 200+ 节点在其中一个子元素内部 ⇒ 随父级 transform 整体移动，
//   **不逐节点起 tween**。
//
// ⚠️ 截图验收会撞上入场动画的**中间态**（曾把中间态误判成 bug）⇒ 本层的自我约束：
//   ① 时长 ≤ 220ms（本层 180ms）、位移 ≤ 12px（本层 8px）；
//   ② 只动 transform / opacity ⇒ **不改变任何盒模型**（无布局跳动、无滚动条变化）；
//   ③ 动画结束 **clearProps** ⇒ 零 inline 残留（截图工具看到的永远是终态或接近终态）；
//   ④ 容器自身零 inline style（连中间态都没有）⇒ 容器几何在动画期间**逐项不变**。
//
// ⛔ 动效纪律（与 23-motion.js 的答题反馈层同款口径）：
//   · 禁 autoAlpha（会写 visibility:hidden ⇒ Playwright 的 visible 判据会挂）；
//   · 禁动画 width/height/top/left/margin（会引起布局重排）；
//   · 降级路径**一个 tween 都不播**（不是"duration 设 0"——那仍会写 inline style）
//     ⇒ 元素保持 CSS 原样、**零 inline 残留**，与"动画跑完"的终态逐项同构。
//
// 对外契约（就这两个，别的一律不承诺）：
//   window.MotionView.play(root)  —— 对 root（视图容器）做一次入场；root 为 null 时安全空转
//   window.MotionView.reduced     —— 当前是否处于 reduced-motion 降级通道（boolean）
//
// ⚠️ 时间预算：本层只做装饰，不阻塞任何后续时序（末题判分 350ms 后弹结算层那条链与本层无关）。
const MotionView = {
  ready: false,        // init() 是否已跑
  reduced: false,      // 当前系统是否要求减少动画（降级通道 = true ⇒ 一个 tween 都不播）
  plays: 0,            // 触发次数（降级路径也计数）
  last: null,          // 最近一次触发的快照 { mode, reason, plays }
  _mm: null,           // gsap.matchMedia 上下文
  _ctx: null,          // 当前入场动画的 gsap.context（换视图时先 revert）
  _play: null,         // 当前生效的播放实现（由 matchMedia 决定：动画版 or 终态版）

  // 建 matchMedia 上下文；无 GSAP 时静默降级（不碰任何元素）。
  init() {
    if (this.ready) return;
    this.ready = true;
    if (typeof window.gsap === "undefined") {
      // vendor 缺失/加载失败 ⇒ 不播任何 JS 动效，也不写任何 inline style（纯 CSS 原样）
      this.last = { mode: "disabled", reason: "gsap-missing", plays: this.plays };
      return;
    }
    const gs = window.gsap;
    this._mm = gs.matchMedia();
    // ⚠️ matchMedia().add() 的 handler **立即**同步执行 ⇒ init() 返回后 _play 必已就绪；
    //   偏好中途变化 ⇒ GSAP 先 revert 旧 handler 再重跑新 handler ⇒ _play 自动切到新实现
    //   （这正是用 matchMedia 而不是自己读 matchMedia().matches 的理由：前者连带**回收**
    //   在跑的旧动画，后者只切分支、旧 tween 还在跑）。
    this._mm.add({
      reduceMotion: "(prefers-reduced-motion: reduce)",
      fullMotion: "(prefers-reduced-motion: no-preference)"
    }, (ctx) => {
      const reduce = !!ctx.conditions.reduceMotion;
      this.reduced = reduce;
      this._play = reduce ? viewPlayFinalState : viewPlayEnter;
      return () => {
        // 偏好中途变化 ⇒ 这里把在跑的入场动画收干净（revert 会把 GSAP 写过的 inline style 清回原样）
        if (this._ctx) { this._ctx.revert(); this._ctx = null; }
        this._play = null;
      };
    });
  },

  // 视图切换后调用（唯一播放入口）。root：视图容器（一般传 mainEl()）。
  play(root) {
    // ⚠️ 守卫：root 可能为 null / 非元素（调用方拿不到容器时）⇒ 直接空转，不抛。
    if (!root || typeof root.querySelectorAll !== "function") return;
    // 空容器没内容可入场 ⇒ 不播（否则会给一个空盒子写 inline style）。
    if (!root.firstElementChild) return;
    if (!this.ready) this.init();
    // ⚠️ 兜底：_play 未就绪（老浏览器两个媒体条件都不匹配 / GSAP 异常）⇒ 直接终态，
    //   绝不"等动画"——内容必须**立刻**可见。
    const fn = this._play || viewPlayFinalState;
    fn(root);
  }
};

// 降级实现：**不做任何 tween** ⇒ 元素保持 CSS 原样（零 inline 残留）。
// 这是"降级"的最强形态：不是"把动画时长设成 0"（那仍会写 inline style），
// 而是**根本不碰元素**⇒ 与动画跑完后的终态逐项同构。
function viewPlayFinalState(root) {
  MotionView.plays += 1;
  MotionView.last = {
    mode: MotionView.reduced ? "reduced" : "noop",
    reason: MotionView.reduced ? "prefers-reduced-motion" : "no-motion-context",
    plays: MotionView.plays
  };
}

// 动画实现：一条时间轴 —— 淡入（opacity 0 → 1）+ 轻微上移（y 8px → 0）。
function viewPlayEnter(root) {
  const gs = window.gsap;
  if (!gs) { viewPlayFinalState(root); return; }

  // ⚠️ 上一条入场先收：连点 tab 快速切视图时，旧 tween 仍在跑 ⇒ 会往**已废弃的节点**
  //   继续写 inline style（且旧动画的 clearProps 可能晚于新动画落定 ⇒ 终态被抹掉）。
  //   revert 同时把 GSAP 写过的 inline style 清回原样 ⇒ 零残留。
  if (MotionView._ctx) { MotionView._ctx.revert(); MotionView._ctx = null; }

  // 视图根内容 = 容器的**直接子元素**（.app-main > * 的居中规则依赖直接子元素结构
  // ⇒ 不许包一层 wrapper）。一次调用、同时起、**无 stagger**。
  const kids = Array.prototype.slice.call(root.children);
  if (!kids.length) { viewPlayFinalState(root); return; }

  // ⚠️ 用 gs.from（不是 fromTo）：from 会读**当前计算值**当终点 ⇒ 不会硬写 opacity:1，
  //   子元素若被 CSS 给了别的透明度也不会被覆盖。clearProps 收尾 ⇒ 终态回到 CSS 原样。
  // ⚠️ 只动 transform / opacity：不碰 width/height/top/left/margin ⇒ 无布局跳动。
  // ⚠️ 容器本身**不参与**动画 ⇒ 容器的 rect / 滚动语义在动画期间逐项不变。
  MotionView._ctx = gs.context(() => {
    gs.from(kids, {
      opacity: 0,
      y: 8,
      duration: 0.18,
      ease: "power2.out",
      stagger: 0,          // ⛔ 明确不 stagger：整块一起入场（知识树的 200+ 节点不逐个起 tween）
      clearProps: "transform,opacity"
    });
  });

  MotionView.plays += 1;
  MotionView.last = {
    mode: "animated",
    reason: "gsap-view-enter",
    plays: MotionView.plays
  };
}

// 对外暴露：主 agent 的门面（23-motion.js 的 Motion.playViewTransition）转发到这里。
// ⚠️ 必须挂 window：本文件在单文件构建里与其它 src/js/*.js 拼成**同一个 <script>**，
//   顶层 const 只进全局词法环境（window.MotionView 取不到）⇒ 显式挂一次。
window.MotionView = MotionView;

// 启动即建降级通道 ⇒ MotionView.reduced 一开始就是**真值**（不等第一次 play()）。
// 无 GSAP 时 init() 只记状态、不碰 DOM ⇒ 安全。
MotionView.init();
