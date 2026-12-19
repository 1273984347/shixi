// ============ 背卡滑动手势（左滑=记得 / 右滑=忘了）============
// v3.99.0：背卡模式的**手势快捷方式**——横向拖动卡片即可判定「记得 / 忘了」。
//
// ⚠️ 与既有交互并存（手势只是**快捷方式**，不是唯一入口）：
//   · 点击卡片翻面：原样保留（横向拖拽不夺走 click ⇒ 拖拽不会被误判成翻面）
//   · 底部「😄 记得 / 😵 忘了」按钮：原样保留（键盘可达性、DOM 结构一律不动）
//   · 手势只加一条腿，不删任何入口 ⇒ a11y 与既有套件的语义不动。
//
// ⚠️ 方向语义（以仓内既有约定为准，勿臆造）：**左滑 = 记得、右滑 = 忘了**
//   —— 出处：src/vendor/README.md「刻意未引入的 GSAP 插件」表 v3.98.0 行：
//   「背卡『左滑记得 / 右滑忘了』手势用原生 Pointer Events + gsap.quickTo 实现」。
//   ⇒ 与底部按钮一一对应：onRemember ↔ #card-ok（记得）、onForget ↔ #card-forgot（忘了）。
//
// ⚠️ 不引入 GSAP Draggable / InertiaPlugin（未 vendor，见 src/vendor/README.md）：
//   用**原生 Pointer Events + gsap.quickTo** 自己实现；甩动惯性按
//   「位移阈值 + 速度阈值」自算（口径见下方常量）。
//
// ⚠️ reduced-motion 纪律（照 23-motion.js 的降级门写法）：
//   · 通道用 gsap.matchMedia() 建，条件 "(prefers-reduced-motion: reduce)"；
//   · reduce 偏好下**一个 tween 都不播**（不是把 duration 设 0——那仍会写 inline style）
//     ⇒ 卡片保持 CSS 原样、**零 inline 残留**（GSAP 压根不碰这个元素）；
//   · 但**手势判定逻辑照常工作**（reduce ≠ 禁用功能）：滑过阈值时**直接结算**
//     （不飞出动画，卡片直接换掉）——不能"滑了没反应"。
//   · 偏好中途变化 ⇒ GSAP 自动 revert 旧 handler ⇒ handler 内建的 quickTo 随之回滚
//     ⇒ 因此 quickTo 必须建在 handler **内部**，不能建在 handler 之外再指望自动清理。
(function () {
  "use strict";

  // —— 阈值口径（集中在此，便于统一调参）——
  // 位移阈值：卡片宽度的 ~22%，夹在 [56, 110] px。
  //   依据：手机端卡片净宽 ~330px ⇒ 22% ≈ 73px；低于 ~50px 容易与点击混淆
  //   （"想翻面却误判成忘了"的代价远高于手势迟钝），高于 ~110px 在窄屏上
  //   要大幅甩动才够得到，手势会显得"推不动"。
  const TAP_SLOP_FAST = 6;    // 快按（<350ms）的位移容差：此时手指几乎不动，容忍小
  const TAP_SLOP_SLOW = 14;   // 慢按（≥350ms）的位移容差：慢按手会飘，容差放大 ⇒ 不误伤"慢慢点一下"
  const TAP_FAST_MS = 350;   // 快按 / 慢按的分界（ms）
  const MAX_PRESS_MS = 1200;  // 按压时长上限：超时的手势不按甩动结算（长按拖动只按位移判定）
  const VELOCITY_MIN = 0.5;   // 甩动速度阈值（px/ms）：约 500px/s 的果断快甩
  const VELOCITY_STALE_MS = 120; // 停手超过此时长再松开 ⇒ 速度按 0 计（那不是"甩"）
  const FLICK_RATIO = 0.45;   // 走「甩动」通道所需的最小位移占比（相对位移阈值）
  const AXIS_LOCK = 1.2;      // |dx| 需超过 |dy| 的该倍数才认横向手势（否则让位竖向滚动）
  // 未过阈值 ⇒ 弹回原位：复用 follow 通道（quickTo 自带 0.16s ease），故不再单列时长常量
  const FLY_DURATION = 0.28;  // 判定有效 ⇒ 飞出（s）
  const FLY_EXTRA = 90;       // 飞出额外位移（px）：保证完全离屏
  const CLICK_GUARD_MS = 400; // 「拖拽后的补发 click」拦截窗口（ms）

  function now() {
    return (window.performance && performance.now) ? performance.now() : Date.now();
  }

  // 系统是否要求减少动画（对外可读的降级判据）
  function prefersReduced() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) {
      return false;
    }
  }

  // 位移阈值：优先用调用方给的绝对值，否则按卡片宽度换算
  function resolveThreshold(el, override) {
    if (typeof override === "number" && override > 0) return override;
    var w = 0;
    try {
      var r = el.getBoundingClientRect();
      w = r && r.width ? r.width : (el.offsetWidth || 0);
    } catch (e) {
      w = el.offsetWidth || 0;
    }
    if (!w) w = 320;
    return Math.round(Math.min(110, Math.max(56, w * 0.22)));
  }

  // 动画结束不留 inline 残留：GSAP 清完 transform 后，若 style 属性空了就把整个属性摘掉
  function stripStyle(el) {
    if (!el || !el.getAttribute) return;
    var s = el.getAttribute("style");
    if (s === null) return;
    if (!s.replace(/\s/g, "")) el.removeAttribute("style");
  }

  // ============ click 守卫（**模块级单例**，不随绑定销毁）============
  // ⚠️ 为什么必须模块级、且不能随 destroy() 一起拆：
  //   浏览器在 pointerup 之后会**补发一个 click**。若这次手势已结算（卡片被换掉），
  //   补发的 click 会落到**新卡片**上 ⇒ 把新卡片误翻面。
  //   而结算发生在 pointerup 之后（飞出动画 280ms，或 reduce 下即时换卡），
  //   若 destroy() 顺手拆掉监听器，补发的 click 就会漏网 ⇒ 必须让守卫活过这一次 click。
  //   故：守卫挂在模块上，只在"没有待拦截的 click"时才拆。
  var guardAttached = false;
  var guardTimer = null;
  var suppressNextClick = false;   // 下一次 click 要吞掉（本次手势补发的）
  var suppressTimer = null;

  function attachGuard() {
    if (guardAttached) return;
    document.addEventListener("click", onDocClick, true);
    guardAttached = true;
  }
  function detachGuard() {
    if (!guardAttached) return;
    document.removeEventListener("click", onDocClick, true);
    guardAttached = false;
    if (guardTimer) { clearTimeout(guardTimer); guardTimer = null; }
  }
  function onDocClick(e) {
    if (suppressNextClick) {
      // 本次手势补发的 click：一律吞掉（不论落在哪儿）——落点可能是别的元素
      // （例如松手时正压着底部「记得 / 忘了」按钮），不吞就会误触发评分。
      e.preventDefault();
      e.stopPropagation();
      suppressNextClick = false;
      if (suppressTimer) { clearTimeout(suppressTimer); suppressTimer = null; }
    }
    detachGuard();
  }
  // 标记「下一次 click 要吞掉」，并在窗口过后自动失效（防误吞后续正常点击）
  function markSuppressClick() {
    attachGuard();
    suppressNextClick = true;
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(function () {
      suppressNextClick = false;
      suppressTimer = null;
      if (!guardAttached) return;
      detachGuard();
    }, CLICK_GUARD_MS);
  }

  // 绑定手势。返回 { destroy(), threshold }；不可用时返回 null。
  // opts: { onRemember(), onForget(), threshold? }
  function bind(cardEl, opts) {
    if (!cardEl || typeof cardEl.addEventListener !== "function") return null;
    var o = opts || {};
    var onRemember = typeof o.onRemember === "function" ? o.onRemember : null;
    var onForget = typeof o.onForget === "function" ? o.onForget : null;
    if (!onRemember && !onForget) return null;   // 没有回调就没有"结算"，不必绑
    if (typeof window.PointerEvent === "undefined") return null;

    var gs = window.gsap || null;               // vendor 缺失时降级为"零动画"通道
    var threshold = resolveThreshold(cardEl, o.threshold);

    var destroyed = false;
    var active = false;        // 指针是否在本卡片上
    var dragging = false;      // 是否已越过 TAP_SLOP_FAST（越过 ⇒ 判为拖拽，夺走 click）
    var pointerId = null;
    var startX = 0, startY = 0, startT = 0;
    var lastX = 0, lastT = 0, lastV = 0;
    var follow = null;         // gs.quickTo（只建在 matchMedia handler 内部）
    var flyTween = null;
    var settled = false;       // 结算只允许发生一次
    var clearTimer = null;

    // —— 降级通道：GSAP matchMedia；偏好变化 ⇒ 自动 revert 旧 handler ——
    // ⚠️ 每个绑定一个上下文：handler 内建的 quickTo 由 GSAP 自动回收（不用外挂清理）。
    var mm = null;
    if (gs && gs.matchMedia) {
      mm = gs.matchMedia();
      mm.add({
        reduce: "(prefers-reduced-motion: reduce)",
        full: "(prefers-reduced-motion: no-preference)"
      }, function (ctx) {
        var isReduce = !!(ctx.conditions && ctx.conditions.reduce);
        // ⚠️ quickTo 建在 handler 内部 ⇒ 偏好翻转时 GSAP 一并回滚（不留死 tween）
        follow = isReduce ? null : gs.quickTo(cardEl, "x", { duration: 0.16, ease: "power3.out" });
        return function () {
          follow = null;   // revert：旧 handler 的 quickTo 已被 GSAP 回滚
        };
      });
    }

    function onPointerDown(e) {
      if (destroyed || settled) return;
      if (e.isPrimary === false) return;                       // 忽略第二根手指
      if (e.pointerType === "mouse" && e.button !== 0) return;  // 只认主键
      if (active) return;
      active = true;
      dragging = false;
      pointerId = e.pointerId;
      startX = e.clientX; startY = e.clientY;
      startT = e.timeStamp || now();
      lastX = startX; lastT = startT; lastV = 0;
      try { cardEl.setPointerCapture(e.pointerId); } catch (err) { /* 忽略：capture 失败不影响判定 */ }
    }

    function onPointerMove(e) {
      if (!active || e.pointerId !== pointerId) return;
      var dx = e.clientX - startX;
      var dy = e.clientY - startY;
      if (!dragging) {
        // ⚠️ 点击 vs 拖拽的判据 = **位移阈值 + 按压时长**（两者都要）：
        //   位移：超过 slop ⇒ 判为拖拽（夺走 click，浏览器补发的 click 不许翻面）
        //   时长：慢按（≥TAP_FAST_MS）手会飘 ⇒ 用更大的 slop 容忍，
        //        免得"慢慢点一下"被误判成拖拽而点不动。
        var pressMs = (e.timeStamp || now()) - startT;
        var slop = pressMs < TAP_FAST_MS ? TAP_SLOP_FAST : TAP_SLOP_SLOW;
        if (Math.abs(dx) <= slop && Math.abs(dy) <= slop) return;
        // 纵向为主 ⇒ 判为滚动意图，放弃手势（让位页面滚动；不吞 click ⇒ 纵向拖动行为与改动前一致）
        if (Math.abs(dy) > Math.abs(dx) * AXIS_LOCK) { endGesture(); return; }
        dragging = true;   // 越过 slop ⇒ 判为拖拽（后续 click 由守卫吞掉）
      }
      var t = e.timeStamp || now();
      var dt = t - lastT;
      if (dt > 0) lastV = (e.clientX - lastX) / dt;
      lastX = e.clientX; lastT = t;
      // 拖拽期间只动 transform；reduce 通道不写任何 inline 样式（follow 为 null）
      if (follow) follow(dx);
      // 只在鼠标下 preventDefault：鼠标要防"拖出一片选区"；触屏的滚动归 touch-action 管，
      // 在 pointermove 里 preventDefault 反而可能干扰浏览器的纵向滚动。
      if (e.pointerType === "mouse" && e.cancelable) e.preventDefault();
    }

    function onPointerUp(e) {
      if (!active || e.pointerId !== pointerId) return;
      var dx = e.clientX - startX;
      var upT = e.timeStamp || now();
      var dur = Math.max(1, upT - startT);
      var speed = (upT - lastT <= VELOCITY_STALE_MS) ? Math.abs(lastV) : 0;  // 停手再松 ⇒ 不是甩
      var wasDragging = dragging;
      endGesture();
      if (!wasDragging) return;                 // 轻点 ⇒ click 照常触发翻面
      // ⚠️ 拖拽 ⇒ 浏览器随后补发的 click 必须吞掉（否则拖拽被误判成"点击卡片翻面"）
      markSuppressClick();
      var adx = Math.abs(dx);
      var committed = adx >= threshold ||
        (adx >= threshold * FLICK_RATIO && speed >= VELOCITY_MIN && dur <= MAX_PRESS_MS);
      if (!committed) { snapBack(); return; }
      // 方向语义：左滑 = 记得、右滑 = 忘了
      settle(dx < 0 ? "left" : "right");
    }

    function onPointerCancel(e) {
      if (!active || e.pointerId !== pointerId) return;
      var wasDragging = dragging;
      endGesture();
      if (wasDragging) { markSuppressClick(); snapBack(); }
    }

    function endGesture() {
      active = false;
      try { if (pointerId !== null) cardEl.releasePointerCapture(pointerId); } catch (err) { /* 忽略 */ }
      pointerId = null;
      dragging = false;
    }

    // 未过阈值 ⇒ 弹回原位（动画结束不留 inline 残留）
    function snapBack() {
      if (settled) return;                     // 已结算（正在飞出）⇒ 不再抢 transform
      if (!gs || !follow) return;              // reduce 通道：卡片压根没被移动过，无需清理
      follow(0);                               // 复用跟手位移通道弹回（不另起 tween）
      if (clearTimer) clearTimeout(clearTimer);
      clearTimer = setTimeout(function () {
        clearTimer = null;
        if (destroyed || active) return;
        gs.set(cardEl, { clearProps: "transform" });
        stripStyle(cardEl);
      }, 260);
    }

    // 判定有效 ⇒ 飞出（方向对应动作方向）后结算
    function settle(dir) {
      if (settled) return;
      settled = true;
      var cb = dir === "left" ? onRemember : onForget;
      if (!cb) return;
      if (!gs || !follow) {
        // 降级通道（reduce 偏好 / 无 GSAP）：不播 tween，直接结算 ⇒ 零 inline 残留。
        // ⚠️ 结算放到下一拍：让浏览器把本次手势补发的 click 先派完（已被守卫吞掉），
        //    否则换卡后那次 click 会落到**新卡片**上，把新卡误翻面。
        setTimeout(function () { cb(); }, 0);
        return;
      }
      var w = 0;
      try { w = cardEl.getBoundingClientRect().width || cardEl.offsetWidth || 320; } catch (e) { w = 320; }
      flyTween = gs.to(cardEl, {
        x: (dir === "left" ? -1 : 1) * (w + FLY_EXTRA),
        duration: FLY_DURATION,
        ease: "power2.in",
        overwrite: true,
        onComplete: function () {
          flyTween = null;
          cb();
        }
      });
    }

    cardEl.addEventListener("pointerdown", onPointerDown);
    cardEl.addEventListener("pointermove", onPointerMove);
    cardEl.addEventListener("pointerup", onPointerUp);
    cardEl.addEventListener("pointercancel", onPointerCancel);

    return {
      threshold: threshold,
      destroy: function () {
        if (destroyed) return;
        destroyed = true;
        if (clearTimer) { clearTimeout(clearTimer); clearTimer = null; }
        cardEl.removeEventListener("pointerdown", onPointerDown);
        cardEl.removeEventListener("pointermove", onPointerMove);
        cardEl.removeEventListener("pointerup", onPointerUp);
        cardEl.removeEventListener("pointercancel", onPointerCancel);
        if (flyTween) { flyTween.kill(); flyTween = null; }
        if (mm) { mm.revert(); mm = null; }        // revert ⇒ handler 内的 quickTo 一并回滚
        follow = null;
        if (gs) {
          gs.killTweensOf(cardEl);
          gs.set(cardEl, { clearProps: "transform" });
          stripStyle(cardEl);
        }
        // ⚠️ 不在这里拆 click 守卫：若本次手势还有待拦截的补发 click，
        //   守卫必须活过那一次 click（否则补发的 click 会误翻"新卡片"）。
        //   守卫自带超时自拆 ⇒ 不会长期滞留。
      }
    };
  }

  // 对外契约：window.MotionCard = { bind(cardEl, opts), reduced }
  window.MotionCard = {
    bind: bind,
    get reduced() { return prefersReduced(); }
  };
})();
