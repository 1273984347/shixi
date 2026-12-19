// ============ 启动 ============
// v3.98.0：动画层先初始化（建 prefers-reduced-motion 降级通道 + 无 GSAP 兜底类）——
//   必须在任何可能播动效的渲染之前就绪。
Motion.init();
init();   // 主题/字号/深色已在 init 内、首次渲染前应用（v3.66.0 I13：修冷启动 FOUC）

// v3.69.0 V9：auto 档下系统深浅切换实时跟随
if (window.matchMedia) {
  try {
    window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if ((Store.data.user.darkMode || "auto") === "auto") applyDarkMode();
    });
  } catch (e) { /* 老浏览器无 addEventListener 版 matchMedia */ }
}

// v3.47.0（TD-10）：多标签页并发写的**静默覆盖**防护。
// Store.flush() 是整档 setItem，无版本号、无 CAS、无冲突检测 ⇒ 后写的整档覆盖先写的整档，
// 先写的那个标签页的答题记录静默丢失（PC 开 index.html + 手机开 mobile.html 刷同一科即会命中）。
// storage 事件只在**其他文档**写入时触发（同页写入不触发）⇒ 这里能察觉同机多标签页；
// 跨设备无法感知（需服务端，见 docs/audit/2026-10-25-多用户在线版方案冲突分析.md）。
// 用 toast 提示而不打断当前会话（用户在答题中不该被弹窗拦住）。
window.addEventListener("storage", (e) => {
  if (e.key !== Store.KEY) return;
  showToast("另一窗口刚更新了本机进度。继续在此答题可能覆盖对方的记录，建议先刷新页面", 6000, "store-sync");
});

// ============ 桌面端键盘快捷键（v3.16.0）============
// 生效面：单选答题视图（quiz 视图且非主观自评阶段）。A–D 选答、Enter 提交/下一题、Esc 退出
// （退出按钮自带 confirm，不新增二次确认）。守卫：无修饰键、无 modal、焦点不在输入控件、忽略长按重复。
document.addEventListener("keydown", (e) => {
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
  if (!App.currentQuiz || !document.querySelector(".quiz-view")) return;   // v3.20.1 修复：原 currentView!=="quiz" 恒真（无代码把视图设为 quiz），快捷键死代码
  if (App.currentQuiz.phase && App.currentQuiz.phase !== "mc") return;   // 整卷模考主观自评阶段不响应
  if (document.querySelector(".modal-overlay")) return;
  const ae = document.activeElement;
  if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT" || ae.isContentEditable)) return;
  const key = e.key.toLowerCase();
  // v3.94.0：数字键 1-8 / 字母键 a-h —— 导入卷放开到 5~8 个选项后，E~H 也必须能键盘选
  //   （此前只到 4 ⇒ 8 选项题只能用鼠标/手指点，键盘用户被排除在外）。
  // ⚠️ 判据纪律（v3.94.0 实测踩坑）：**必须用单字符正则，不能用字符串区间比较** ——
  //   "enter" <= "h" 为 true（字典序 "e" < "h"）⇒ 用区间比较会把「enter」「escape」
  //   这些**多字符键名**吞进字母分支 ⇒ Enter 提交 / Esc 退出**双双失效**
  //   （对抗测试 W44_keyboard 与 W45_keyboardEsc 同时变红，当场抓出）。
  const numIdx = /^[1-8]$/.test(key) ? +key - 1 : -1;   // v3.29.0 D4：数字键双轨（对标多邻国角标即键位）
  if (/^[a-h]$/.test(key) || numIdx >= 0) {
    const letter = numIdx >= 0 ? "ABCDEFGH"[numIdx] : key.toUpperCase();
    const btn = document.querySelector(`.quiz-option[data-ans="${letter}"]`);
    if (btn && !btn.classList.contains("disabled")) { e.preventDefault(); btn.click(); }
  } else if (key === "enter") {
    const next = document.querySelector("#quiz-next");
    const submit = document.querySelector("#quiz-submit");
    // v3.42.0：键盘 Enter **不加**护盾——分工是「无意识的真实双击要拦、主动的键盘连按不拦」。
    // 双击是肌肉记忆（手机端极常见，解析被吞且用户毫无察觉）；键盘连按是熟练用户主动的
    // 连续答题，屏上反馈条就在眼前，拦它只会牺牲效率并破坏既有键盘契约（W44/W92）。
    if (App.currentQuiz.answered && next) { e.preventDefault(); next.click(); }
    else if (!App.currentQuiz.answered && submit && !submit.disabled) { e.preventDefault(); submit.click(); }
  } else if (key === "escape") {
    // I2（v3.64.0）：examLike 补 ✕ 后 Esc 优先中断语义（放弃出口）——此前 Esc 直落
    // 「📤 交卷」confirm，键盘用户想放弃也得先穿过交卷确认。交卷仍走按钮/Enter。
    const exit = document.querySelector("#quiz-exit") || document.querySelector("#exam-exit");
    if (exit) { e.preventDefault(); exit.click(); }
  }
});

// 暴露到 window（方便调试）
window.App = App;
window.Store = Store;
// 阶段 4：可注入时钟暴露到 window —— 测试可 Clock.setNow(固定时刻) 让排程/配额/报告可确定性断言；
//   服务端回放同一时刻也走同一入口 ⇒ 两端「现在」的取法一致。
//   ⚠️ 默认（不 setNow）行为与改造前**完全一致**（Clock.now() 即 Date.now()）。
// ⚠️ 服务端复用约束（v3.77.0 盲审订正）：Clock.setNow 是**进程级单槽**，并发请求会互相串「现在」
//   ⇒ 服务端**禁止**用 setNow 设定请求时刻，必须把 now 作为显式参数传给内核函数。
// ⚠️ 盲审 A 提出的「无自愈全局开关」加固（v3.77.0 采纳）：
//   误调 window.Clock.setNow(fixed) 会让**整个会话**的到期日/配额/连击按固定时刻计算，
//   界面无任何异常提示 ⇒ 补两个护栏：
//     ① 注入值必须是**合法时间戳**（非数字/NaN/越界一律拒绝并回退真实时钟）⇒ 防止误写垃圾值；
//     ② 提供 window.Clock.resetNow() 作为**显式复位入口**（等价 setNow(null)，语义更直白）。
//   注：不加「仅 ?debug 下暴露」的门控——本项目承诺「双击即用」，测试也依赖该入口，
//        门控会同时打断测试与本地调试；window.App/window.Store 本就暴露，不新增攻击面。
window.Clock = Clock;
// 阶段 2 诊断口（只读）：当前存活的弹层数 = document 上弹层级监听器的存活数。
//   用于让「监听器泄漏」可被回归断言捕获（该缺陷无可见症状，黑盒交互发现不了）。
Object.defineProperty(window, '__modalListenerCount', {
  get: () => _liveModals.size,
  configurable: true
});
