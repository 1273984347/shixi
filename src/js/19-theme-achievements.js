// ============ 主题应用 ============
// 深色模式（v3.69.0 V9 阶段三）：三态 darkMode（auto/light/dark）→ html.dark 类；
// 令牌层重映射见 html.dark 块，组件层因 V7 收口自动跟随
function applyDarkMode() {
  const pref = Store.data.user.darkMode || "auto";
  const sysDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.classList.toggle("dark", pref === "dark" || (pref === "auto" && sysDark));
}

function applyTheme(theme) {
  if (theme === "default") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", theme);
  }
}

// 字体缩放：全部字号为 calc(Npx*var(--fz,1))，改一个变量全局生效
function applyFontScale(scale) {
  const v = [0.9, 1, 1.15, 1.3].includes(Number(scale)) ? Number(scale) : 1;
  document.documentElement.style.setProperty("--fz", v);
}

// ============ 成就检查 ============
function checkAchievements() {
  if (!Store.hasAchievement("first-win") && Store.data.stats.correct > 0) {
    Store.unlockAchievement("first-win");
  }
  if (!Store.hasAchievement("streak-7") && Store.data.user.streak >= 7) {
    Store.unlockAchievement("streak-7");
    Store.data.user.maxHearts = Math.max(Store.data.user.maxHearts, 4);
    Store.save();
  }
  if (!Store.hasAchievement("streak-30") && Store.data.user.streak >= 30) {
    Store.unlockAchievement("streak-30");
    Store.data.user.maxHearts = 5;
    Store.save();
  }
}
