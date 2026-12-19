// ============ 个人视图模板片段（阶段 1-B5 · 从 renderProfile 提取）============
// 拆的理由：renderProfile 307 代码行，主体模板把「学习数据展示」与「外观设置」
// 「数据管理（导入/备份/重置）」三类关注点混在一段模板里 ⇒ 改外观设置要通读数据区。
// 提取后：外观区与数据区各自独立成块，与既有 profile*Html() 系列命名一致。
// ⚠️ 纪律：模板内容**逐字不动**（A/B 装置 profile 视图逐字比对为准入判据）。

// 外观设置三区：主题切换 / 字体大小 / 深色模式
// ⚠️ 返回值**不以换行开头**——调用点那行自带缩进。
function profileAppearanceHtml(user, themeBtns) {
  return `<div class="profile-section" id="sec-appearance">
      <h3 class="profile-section-title">${uiIcon("palette")} 主题切换</h3>
      <div class="theme-switcher">
        ${themeBtns.map(t => `
          <button class="theme-opt ${user.theme === t.id ? "active" : ""}" data-theme="${t.id}">${t.label}</button>
        `).join("")}
      </div>
    </div>

    <div class="profile-section">
      <h3 class="profile-section-title">${uiIcon("fontsize")} 字体大小</h3>
      <div class="theme-switcher">
        ${[[0.9, "小"], [1, "标准"], [1.15, "大"], [1.3, "特大"]].map(([v, label]) => `
          <button class="fs-opt ${Math.abs((user.fontScale || 1) - v) < 0.01 ? "active" : ""}" data-fs="${v}">${label}</button>
        `).join("")}
      </div>
    </div>

    <div class="profile-section" id="sec-darkmode">
      <h3 class="profile-section-title">${uiIcon("darkmode")} 深色模式</h3>
      <div class="theme-switcher">
        ${[["auto", "跟随系统"], ["light", "浅色"], ["dark", "深色"]].map(([v, label]) => `
          <button class="theme-opt ${((user.darkMode || "auto") === v) ? "active" : ""}" data-dark="${v}">${label}</button>
        `).join("")}
      </div>
      <div class="quota-sub" style="margin-top:8px">「跟随系统」按操作系统/浏览器的深浅设置自动切换。</div>
    </div>`;
}

// 成就徽章区：全部成就按解锁状态分「已解锁/未解锁」两种样式
// ⚠️ 返回值**不以换行开头**——调用点那行自带缩进，多一个前导换行即多一行空白。
function profileAchievementsHtml() {
  // v4.4.0：成就区加一张 3:2 装饰底图（抽象几何体，主体在右）。
  //   ⚠️ 路径是**字面量**——手机单文件版构建脚本在源码文本层内联 assets/materials/light/*，
  //   模板表达式求不出值 ⇒ 必须写死（与 Hero / 科目封面同一纪律）。
  //   ⚠️ 走 <img> 而非 CSS url()：CSS 里的 url() **不在内联正则覆盖范围** ⇒ 手机端会破图。
  return `<div class="profile-section profile-section--decor" id="sec-achv">
      <img class="profile-decor" src="assets/materials/light/zk-abstract-decor.jpg" alt="" width="1200" height="800" decoding="async" aria-hidden="true">
      <h3 class="profile-section-title">${uiIcon("trophy")} 成就徽章</h3>
      <div class="achievements-grid">
        ${ACHIEVEMENTS.map(a => {
          const unlocked = Store.hasAchievement(a.id);
          return `
            <div class="achievement ${unlocked ? "" : "locked"}" title="${escapeHTML(a.name)} - ${escapeHTML(a.desc)}">
              <div class="achievement-emoji">${uiIcon(a.iconKey)}</div>
              <div class="achievement-name">${a.name}</div>
            </div>
          `;
        }).join("")}
      </div>
    </div>`;
}

// ============ 学习海报（v4.4.0）============
// 4:5 竖版插画 ×2（学习场景 / 成就模块）——个人页「海报」区块展示。
// ⚠️ 路径是**字面量**：手机单文件版构建脚本在源码文本层内联 assets/materials/light/*，
//   模板表达式求不出值 ⇒ 必须写死（与 Hero / 科目封面同一纪律）。
// ⚠️ 走 <img> 而非 CSS url()：CSS 里的 url() **不在内联正则覆盖范围** ⇒ 手机端会破图。
// ⚠️ 返回值**不以换行开头**——调用点那行自带缩进，多一个前导换行即多一行空白。
function profilePostersHtml() {
  // ⚠️ 两张图的 src **必须逐个字面量直写**——手机单文件版构建脚本在源码文本层用正则
  //   扫 <img src="assets/.../light/...">，模板插值（${p.src}）求不出值 ⇒ 匹配不到 ⇒ 手机端破图。
  //   ⇒ 代价：两张海报的标记要写两遍；换来：手机版零外链（同 Hero / 科目封面纪律）。
  return `<div class="profile-section" id="sec-posters">
      <h3 class="profile-section-title">${uiIcon("cover")} 学习海报</h3>
      <div class="poster-grid">
          <figure class="poster-card">
            <img class="poster-card__img" src="assets/materials/light/zk-poster-study.jpg" alt="刷题桌面：笔电、书本与笔筒——每日的备考现场" width="800" height="1000" loading="lazy" decoding="async">
            <figcaption class="poster-card__cap">
              <b>刷题桌面</b>
              <span>笔电、书本与笔筒——每日的备考现场</span>
            </figcaption>
          </figure>
          <figure class="poster-card">
            <img class="poster-card__img" src="assets/materials/light/zk-poster-achievement.jpg" alt="成就模块：对勾、奖牌与星章——阶段性的达成感" width="800" height="1000" loading="lazy" decoding="async">
            <figcaption class="poster-card__cap">
              <b>成就模块</b>
              <span>对勾、奖牌与星章——阶段性的达成感</span>
            </figcaption>
          </figure>
      </div>
    </div>`;
}

// ============ 个人视图事件挂载（阶段 1-B5 续 · 从 renderProfile 提取）============
// 拆的理由：renderProfile 剩余 280+ 代码行里，约 200 行是**事件挂载**（$all(...).forEach + onclick）。
// 这些挂载逻辑与模板无关，独立成函数后：
//   ① renderProfile 只剩「算数据 → 渲染 → 挂事件」三步，结构一眼可见；
//   ② 每个挂载组可单独审阅（外观组 / 学习组 / 数据组互不干扰）。
// ⚠️ 纪律：挂载顺序与逻辑**逐字不动**（A/B 装置 profile 视图逐字比对为准入判据）。

// 外观设置事件挂载：主题 / 字号 / 深色三态
function profileBindAppearance(main) {
  // 主题切换
  $all(".theme-opt[data-theme]", main).forEach(btn => {
    btn.onclick = () => {
      const theme = btn.dataset.theme;
      Store.data.user.theme = theme;
      Store.save();
      applyTheme(theme);
      renderProfile();
    };
  });

  // 字体大小切换
  $all(".fs-opt[data-fs]", main).forEach(btn => {
    btn.onclick = () => {
      const scale = Number(btn.dataset.fs);
      Store.data.user.fontScale = scale;
      Store.save();
      applyFontScale(scale);
      renderProfile();
    };
  });

  // 深色模式三态切换（v3.69.0 V9 阶段三）：沿用主题/字号切换控件口径
  $all(".theme-opt[data-dark]", main).forEach(btn => {
    btn.onclick = () => {
      Store.data.user.darkMode = btn.dataset.dark;
      Store.save();
      applyDarkMode();
      renderProfile();
    };
  });
}

// 学习数据事件挂载：报告周期 / 复制报告 / 存疑清单复制与清除 / 弱项直达
function profileBindStudy(main) {
  // 学习报告：周期切换 / 复制文本版
  $all(".rep-opt[data-rep]", main).forEach(btn => {
    btn.onclick = () => { App.reportKind = btn.dataset.rep; renderProfile(); };
  });
  $("#report-copy").onclick = () => {
    copyText(reportToText(buildReport(App.reportKind || "week")), () => showToast("报告已复制，可粘贴留档"));
  };

  // 存疑题（v3.12.0）：复制清单交代理核实 / 全部清除
  $("#flag-copy").onclick = () => {
    const list = Store.flagList();
    if (!list.length) return;
    const lines = list.map((f, i) => `${i + 1}. [${f.cid}] ${f.raw}（标记于 ${_fmtDate(new Date(f.at))}）`);
    const text = `【时习 存疑题清单】共 ${list.length} 道 · 导出于 ${Store._today()}\n${lines.join("\n")}`;
    copyText(text, () => showToast("存疑清单已复制"));
  };
  $("#flag-clear").onclick = () => {
    if (!Store.flagCount()) return;
    if (!confirm("确认清除全部存疑标记？")) return;
    Store.clearFlags();
    renderProfile();
    showToast("存疑标记已清除");
  };

  // 各科风险卡弱项直达（v3.12.0；v3.101.0 去掉「三科」限定）：与学情面板行点击同口径，跳过解锁顺序直达弱项
  $all(".rk-weak", main).forEach(btn => {
    btn.onclick = () => {
      App.currentCourse = btn.dataset.rcid;
      App.currentNode = { course: btn.dataset.rcid, type: "knowledge", id: btn.dataset.rnode };
      startQuiz();
    };
  });

  // 科目封面网格（v4.1.0 · E 档）：点封面切科目 —— 与顶栏科目条同口径（同为切科目入口）。
  // ⚠️ 只改当前科目 + 回个人页：切科目会让顶栏/首页跟着换，而用户在个人页选科目的意图
  //    就是「看这个科目的数据」⇒ 留在个人页、只重渲染（否则会跳回地图，白跑一趟）。
  $all(".course-cover", main).forEach(btn => {
    btn.onclick = () => {
      const cid = btn.dataset.coverCid;
      if (!cid || cid === App.currentCourse) { renderProfile(); return; }
      App.currentCourse = cid;
      App.currentTree = "knowledge";
      renderHeader();
      renderProfile();
    };
  });

  // 封面素材缺失（漏拷 assets/cards/ 目录）时**隐藏该卡片**，不留破图占位
  // —— 同 Hero 的 onerror 守卫（12-view-map.js 先例）：破图标在深色卡上是一块灰白方块，比空卡片更糟。
  $all(".course-cover__img", main).forEach(img => {
    const fail = () => {
      const card = img.closest(".course-cover");
      if (card) card.style.display = "none";
      showToast("科目封面素材缺失：assets/cards/ 未随站发布", 3000, "cover-missing");
    };
    if (img.complete && img.naturalWidth === 0) fail();
    else img.onerror = fail;
  });
}

// 考期设置事件挂载：保存日期（配额/SRS 收口/回流全部跟随该日期）
function profileBindExamDay() {
  $("#exam-day-save").onclick = () => {
    const v = $("#exam-day-input").value;   // YYYY-MM-DD
    const m = v && v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    // I10（v3.63.0）：年份上限改滚动窗口——硬编码 2026–2027 是时间炸弹（2027 考季结束后
    // 设置入口变死路，没有任何合法可选的未来日期）；窗口 = 当年 ~ 当年+2，随时钟自动前滚
    const y0 = new Date(Clock.now()).getFullYear();
    if (!m || +m[1] < y0 || +m[1] > y0 + 2) { showToast(`请选择 ${y0}—${y0 + 2} 年内的日期`); return; }
    const y = +m[1], mo = +m[2], d = +m[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) { showToast("日期无效，请重新选择"); return; }
    // v3.45.0：过去日期必须确认——误设会让应用进入「考后」态（倒计时显示「考试顺利」、
    // 每日配额与 SRS 收口全部停用），而用户以为只是改了个日期。
    const target = new Date(y, mo - 1, d);
    const today = Clock.midnight();
    if (target < today) {
      const ok = confirm(`所选日期 ${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")} 已经过去。\n`
        + `设为过去日期会让应用进入「考后」状态：倒计时显示「考试顺利」，每日配额与 SRS 收口全部停用。\n\n`
        + `确定要这样设置吗？（通常应设为下一考期）`);
      if (!ok) return;
    }
    // v3.82.0：保存改写**激活考期**（不再直接写 user.examDay 镜像字段）——
    //   镜像字段由 Store._syncExamDayMirror() 单向同步，避免两处真相源互相覆盖。
    const at = Store.getActiveTrack();
    if (at) {
      Store.updateTrack(at.id, { examDay: [y, mo, d] });
    } else {
      Store.data.user.examDay = [y, mo, d];   // 无激活考期（异常兜底）：退回镜像字段
      Store.save();
    }
    renderHeader();
    renderProfile();
    showToast(`考期已更新：距考 ${examDaysLeft()} 天`);
  };
}
// ============ 数据管理事件挂载（阶段 1-B5 续二 · 从 renderProfile 提取）============
// 拆的理由：导入/备份/清理/重置/归档/撤销这一组是**破坏性数据操作**，逻辑长且互相耦合，
// 与「外观设置」「学习数据」两类无关操作混在同一个函数里 ⇒ 审阅时容易漏看不可逆操作。
// 独立成函数后，不可逆入口（清空错题本 / 重置全部 / 清理导入卷）在一处即可核完。
// ⚠️ 纪律：逻辑**逐字不动**（A/B 装置 profile 视图逐字比对为准入判据）。
function profileBindData() {
  const drop = $("#import-drop");
  const fileInput = $("#import-file");
  // v3.44.0：导入后的直达入口（1 次点击到达「历年真题 → 已导入真题」节点）
  const goImp = $("#go-imported");
  if (goImp) goImp.onclick = () => {
    App.currentView = "map"; App.currentTree = "year";
    renderHeader(); renderTabbar(); renderMain();
  };
  // v3.47.0（TD-12）：清理导入卷——导入卷占 localStorage 配额，导多了要能删。
  // 只删导入的真题副本：答题记录、错题本、SRS 进度一概不动（原文件也不受影响，可重新导入）。
  const clrImp = $("#clear-import-bank");
  if (clrImp) clrImp.onclick = () => {
    const files = Object.keys(Store.data.importBank || {});
    const cnt = Object.values(Store.data.importBank).reduce((a, b) => a + b.length, 0);
    if (!confirm(`确定删除全部 ${files.length} 份导入卷（共 ${cnt} 题）？\n\n只删除导入的真题副本，不影响答题记录、错题本与 SRS 进度。\n原文件不受影响，随时可重新导入。`)) return;
    Store.data.importBank = {};
    Store.save(); Store.flush();
    renderProfile();
    showToast("已清理导入卷", 2500, "import");
  };
  drop.onclick = () => fileInput.click();
  fileInput.onchange = (e) => {
    const file = e.target.files[0];
    // v3.45.0：重置 value——否则连续选**同一个文件**时浏览器不再触发 change
    // （value 未变 ⇒ 无 change 事件），用户会以为"导入了但没反应"。
    e.target.value = "";
    if (file) parseAndImport(file);
  };
  drop.ondragover = (e) => { e.preventDefault(); drop.style.borderColor = "var(--theme-primary)"; };
  drop.ondragleave = () => { drop.style.borderColor = ""; };
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.style.borderColor = "";
    const file = e.dataTransfer.files[0];
    if (file) parseAndImport(file);
  };

  // 进度备份：导出 / 导入（覆盖当前进度，走字段迁移兜底）
  $("#export-progress-btn").onclick = () => {
    Store.markBackup();   // 导出即刷新备份时间戳，个人页"上次备份"据此提示
    const blob = new Blob([JSON.stringify(buildBackupPayload())], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `shixi-backup-${_fmtDate(new Date()).replace(/-/g, "")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("已导出进度备份");
  };
  const impBtn = $("#import-progress-btn");
  const setImpBusy = (on) => { if (impBtn) { impBtn.disabled = on; impBtn.textContent = on ? "解析中…" : "导入进度备份"; } };
  $("#import-progress-btn").onclick = () => $("#progress-file").click();
  $("#progress-file").onchange = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) { showToast("文件超过 5MB 上限，已拒绝导入"); e.target.value = ""; return; }   // v3.20.1 S2
    const reader = new FileReader();
    setImpBusy(true);   // V8（v3.66.0）：5MB JSON.parse 同步冻结期给解释 + 按钮防重入
    reader.onload = () => {
      let payload;
      try { payload = JSON.parse(reader.result); } catch (err) { setImpBusy(false); showToast("这份文件读不出来——请选择「导出进度备份」导出的 .json 文件", 3500); return; }
      // 双格式兼容（v3.18.0）：新包裹格式 { _meta, data } / 旧扁平格式（存量备份）均可导入。
      // 已知限制：新格式备份在未升级的旧版应用上会被"格式不正确"拒收（旧代码找不到 user.xp）。
      const data = payload && payload._meta && payload.data ? payload.data : payload;
      if (!data || typeof data !== "object" || !data.user || typeof data.user.xp !== "number" || !data.progress) {
        setImpBusy(false); showToast("文件格式不正确，不是本应用的成绩备份"); return;
      }
      setImpBusy(false);   // 重活（parse/校验）已完成，confirm 前恢复
      if (!confirm(importDiffText(data, payload && payload._meta ? payload._meta : null))) return;
      // 回滚点（阶段 1-A 硬约束 C-3）：导入是破坏性整档覆盖 ⇒ 覆盖前先快照当前档，
      // 导错了可在个人页「撤销上次导入」一键回退。快照失败不阻断导入。
      Store._snapshotPreImport();
      Store.data = data;
      // 数据 schema 迁移（阶段 1-A）：**起始版本取自备份自身的 _meta.schema**（缺失 ⇒ v0）。
      // ⚠️ 不可用本机的 SCHEMA_KEY 标记作起点（盲审复核抓出）：本机已是 v1，但这份备份可能是 v0，
      //   若按本机版本起跑 ⇒ 备份需要的迁移被跳过 ⇒ 未来非幂等的 v2 步骤对导入档不生效。
      //   故导入路径必须以**备份的 schema 版本**为起点。
      const backupSchema = (payload && payload._meta && typeof payload._meta.schema === "number"
        && isFinite(payload._meta.schema) && payload._meta.schema >= 0) ? payload._meta.schema : 0;
      Store._applyMigrations(backupSchema);
      Store._migrate();            // 内含 _sanitizeImported（导入 JSON 不可信的白名单强转）
      Store._fsrsMigrateAll();     // E4：原先依赖 init()→load() 隐式补跑，显式化（顺序与 load 一致）
      Store._checkDailyReset();
      Store.save();
      Store.flush();   // 整档替换属破坏性操作：立即落盘，不走防抖窗口
      init(true);   // E4：内存态即权威态，免去整档 localStorage 重读+JSON.parse 一轮（MB 级导入可感）
      // v3.43.0：导入后主题/字号必须立即生效——init() 只调 renderHeader/renderTabbar/renderMain，
      // 不调 applyTheme/applyFontScale（那两函数此前只在启动与手动切换时调），
      // 导致个人页「外观」区已按新值标成"已切换"、而界面仍是旧主题（控件说谎）。
      applyTheme(Store.data.user.theme);
      applyFontScale(Store.data.user.fontScale);
      applyDarkMode();   // v3.69.0 V9：导入档携带的深色偏好立即生效（控件不说谎）
      showToast("进度已导入");
    };
    reader.readAsText(f, "utf8");
    e.target.value = "";
  };

  // 重置
  // 清空错题本（v3.61.0 D2）：数据层 clearWrongBook 一直存在却零入口——错题本只增不减。
  // 放在个人页数据管理区（与重置/归档同级）；confirm 明示后果：SRS 排期进度与历史错次
  // 记录随条目删除、不可恢复；作答统计（qStats）与复习排期不受影响（数据层注释同口径）。
  $("#clear-wrong-btn").onclick = () => {
    const per = COURSE_ORDER.map(cid => ({ cid, n: Store.getWrongList(cid).length }));
    const total = per.reduce((s, x) => s + x.n, 0);
    if (!total) { showToast("错题本已经是空的，无需清空"); return; }
    const detail = per.map(x => `${COURSES[x.cid].name}：${x.n} 题`).join("\n");
    if (!confirm(`确定清空错题本？\n\n${detail}\n\n共 ${total} 题。\n\n这将删除这些题的 SRS 排期进度与历史错次记录，不可恢复。\n作答统计与难度数据、复习排期不受影响。`)) return;
    per.forEach(x => Store.clearWrongBook(x.cid));
    showToast("错题本已清空");
    renderProfile();   // 个人页统计即时刷新；地图芯片在下次 renderMain（返回首页）时重算
  };
  $("#reset-btn").onclick = () => {
    if (confirm("确定重置所有数据？此操作不可撤销。")) {
      resetAllData();   // 实现见 resetAllData()（按钮与回归测试共用同一份）
    }
  };

  // 撤销上次导入（阶段 1-A 硬约束 C-3）：入口仅在存在回滚点时渲染（见上方模板）。
  // ⚠️ 顺序纪律（盲审抓到的阻断缺陷）：**先恢复、后快照当前档**——
  //   若先调 _snapshotPreImport() 再调 rollbackPreImport()，前者会用「当前（已导入）档」
  //   **覆盖掉 PREIMPORT_KEY 里的「导入前」快照**，随后 rollbackPreImport 读回的就是自己
  //   ⇒ 撤销静默失败（toast 还报成功）且导入前的数据被彻底销毁。
  //   rollbackPreImport 内部**先读出快照再恢复**，且不做 redo（避免白占配额）。
  const rollbackBtn = $("#rollback-import-btn");
  if (rollbackBtn) rollbackBtn.onclick = () => {
    if (!confirm("撤销上一次导入？将恢复到你导入之前的数据状态。\n当前数据会被替换。")) return;
    if (Store.rollbackPreImport()) {
      showToast("已恢复到导入前的数据", 3000, "rollback");
      init(true);
      renderProfile();
    } else {
      showToast("没有可用的回滚点", 3000, "rollback");
      renderProfile();
    }
  };

  // schema 回退（v4.0 · B1 欠的 UI 入口 · B4 接入）：把本机数据档退回「3.x 数据格式」形态。
  //   ⚠️ **条件渲染**（仅当存在回退配方才出现）⇒ 没有配方时 DOM 逐字不变（A/B 基线不受影响）。
  //   ⚠️ 确认文案必须说明「继续用 4.x 会自动重新升级」——否则用户会误以为回退是永久的
  //     （回退只回退**格式**，自动迁移是正常语义）。
  const schemaRollbackBtn = $("#rollback-schema-btn");
  if (schemaRollbackBtn) schemaRollbackBtn.onclick = () => {
    // ⚠️ **运行时检查**而不是条件渲染：按钮恒在 ⇒ DOM 稳定（A/B 基线可固化）⇒
    //   没有回退配方时点击给出明确提示（不静默失败）。
    if (!Store.hasRollbackRecipe()) {
      showToast("没有可用的回退配方（本机数据未经历过格式升级）", 3000, "schema-rollback");
      return;
    }
    if (!confirm("回退到 3.x 数据格式？\n\n将把本机数据恢复到本次升级前的格式（只移除升级新增的字段，你的错题本、背卡与作答记录不受影响）。\n\n注意：回退后若继续使用 4.x，下次加载会自动重新升级到新格式。")) return;
    if (Store.rollbackToV1()) {
      showToast("已回退到 3.x 数据格式，请重新加载页面", 3000, "schema-rollback");
      setTimeout(() => location.reload(), 900);
    } else {
      showToast("没有可用的回退配方", 3000, "schema-rollback");
    }
  };

  // 考季归档（v3.52.0）：入口仅考后渲染（examDaysLeft<0，见上方模板），实现与测试共用 archiveSeason().
  // confirm 文案前置备份提醒（复用既有「⬆️ 导出进度备份」流程），归档后 toast 报释放字节数并重渲染个人页
  const archiveBtn = $("#archive-btn");
  if (archiveBtn) archiveBtn.onclick = () => {
    if (confirm("考季归档将清理跨考季失效数据：打卡日志只留近 120 天、模考流水留 50 条、清空存疑标记与当日计划。\n错题本与背卡记忆数据一个字节不动。\n建议先「导出进度备份」再执行。确定归档？")) {
      const r = archiveSeason();
      if (r) {
        showToast(`考季归档完成，释放 ${r.freed} 字节`, 3000, "archive");
        renderProfile();
      }
    }
  };

  // 诊断信息（v3.19.0）：一键复制版本/构建/UA/用量/最近错误，交给维护者或 AI 定位
  $("#diag-copy").onclick = () => copyText(diagText(), () => showToast("诊断信息已复制"));
}
function renderProfile() {
  const main = mainEl();
  const user = Store.data.user;
  const levelXp = (user.level) * 500;
  const prevXp = (user.level - 1) * 500;
  const progress = ((user.xp - prevXp) / (levelXp - prevXp)) * 100;

  const themeBtns = [
    { id: "default", label: "默认绿" },
    { id: "shigang", label: "史纲暗红" },
    { id: "mayuan", label: "马原深蓝" },
    { id: "xigai", label: "习概金红" }
  ];

  main.innerHTML = `
    ${profileNavHtml()}
    <div class="profile-header">
      <div class="profile-avatar">${uiIcon("graduation")}</div>
      <h2 class="profile-name">学习者</h2>
      <div class="profile-level">Lv.${user.level} · ${user.xp} XP</div>
      <div class="profile-xp-bar"><div class="profile-xp-fill" style="width: ${Math.min(100, progress)}%"></div></div>
    </div>

    ${profileRiskSectionHtml()}

    ${profileCourseCardsHtml()}

    ${profilePostersHtml()}

    <div class="profile-section" id="sec-heat">
      <div class="heat-head">
        <h3 class="profile-section-title">${uiIcon("heat")} 练习热度 · 近 18 周</h3>
        <span class="heat-streak">${uiIcon("streak")} 连续打卡 ${user.streak} 天</span>
      </div>
      ${renderContribution()}
    </div>

    <div class="profile-section" id="sec-flags">
      <h3 class="profile-section-title">${uiIcon("flag")} 存疑题（${Store.flagCount()}）——标记后交 AI 代理核实</h3>
      ${profileFlagsHtml()}
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn-secondary" id="flag-copy" style="flex:1" ${Store.flagCount() ? "" : "disabled"}>${uiIcon("copy")} 复制存疑清单</button>
        <button class="btn-secondary" id="flag-clear" style="flex:1" ${Store.flagCount() ? "" : "disabled"}>${uiIcon("trash")} 全部清除</button>
      </div>
    </div>

    <div class="profile-section" id="sec-report">
      <h3 class="profile-section-title">${uiIcon("report")} 学习报告</h3>
      <div class="theme-switcher" style="margin-bottom:10px">
        ${[["week", "周报"], ["month", "月报"], ["year", "年报"]].map(([k, label]) => `
          <button class="rep-opt ${((App.reportKind || "week") === k) ? "active" : ""}" data-rep="${k}">${label}</button>
        `).join("")}
      </div>
      ${profileReportCardHtml()}
      <button class="btn-secondary" id="report-copy" style="margin-top:10px;width:100%">${uiIcon("copy")} 复制文本版（留档/复盘用）</button>
    </div>

    <div class="profile-section" id="sec-tasks">
      <h3 class="profile-section-title">${uiIcon("task")} 今日任务</h3>
      ${profileTasksQuotaHtml()}
      <div class="daily-tasks">
        ${profileDailyTasksHtml()}
      </div>
    </div>

    ${profileAchievementsHtml()}

    ${profileAppearanceHtml(user, themeBtns)}

    <div class="profile-section" id="sec-examday">
      <h3 class="profile-section-title">${uiIcon("calendar")} 考期管理</h3>
      ${profileTracksHtml()}
      <div class="theme-switcher" style="margin-top:10px">
        <input type="date" id="exam-day-input" value="${profileExamDayValueHtml()}" style="flex:1;padding:10px;border:2px solid var(--theme-border);border-radius:12px;background:transparent;color:var(--theme-text);font-size:calc(14px*var(--fz,1))">
        <button class="btn-primary" id="exam-day-save" style="padding:10px 18px">保存</button>
      </div>
      <div class="quota-sub" style="margin-top:8px">当前考期：${profileExamDayHintHtml()}。配额、SRS 收口、毕业回流全部跟随此日期；考后改成下一考期，产品继续可用。</div>
    </div>

    <div class="profile-section" id="sec-import">
      <h3 class="profile-section-title">${uiIcon("folder")} 导入真题</h3>
      <div class="import-section">
        <div class="import-drop" id="import-drop">
          <span id="import-drop-text">${uiIcon("print")} 拖拽 txt / md 文件到这里，或点击选择文件</span>
          <input type="file" id="import-file" accept=".txt,.md" style="display:none">
        </div>
        <div style="margin-top:12px;font-size:calc(12px*var(--fz,1));color:var(--theme-text-secondary)">
          已统计：累计答对 ${Store.data.stats.correct} 题 · 完成 ${Store.data.stats.quizzesDone} 次答题 · 完成 ${Store.data.stats.writesDone} 次主观题
        </div>
        ${profileImportEntryHtml()}
        ${profileBackupHintHtml()}
        ${profileStorageUsageHtml()}
        <div style="margin-top:12px;display:flex;gap:8px">
          <button class="btn-secondary" id="export-progress-btn" style="flex:1">${uiIcon("export")} 导出进度备份</button>
          <button class="btn-secondary" id="import-progress-btn" style="flex:1">${uiIcon("import")} 导入进度备份</button>
          <input type="file" id="progress-file" accept=".json" style="display:none">
        </div>
        ${Store.hasPreImport() ? `<button class="btn-secondary" id="rollback-import-btn" style="margin-top:12px">↩️ 撤销上次导入（恢复导入前数据）</button>` : ""}${examDaysLeft() < 0 ? `<button class="btn-secondary" id="archive-btn" style="margin-top:12px">${uiIcon("trashcan2")} 考季归档</button>` : ""}
        <button class="btn-secondary" id="rollback-schema-btn" style="margin-top:12px">${uiIcon("rollback")} 回退到 3.x 数据格式</button>
        <button class="btn-danger" id="clear-wrong-btn" style="margin-top:12px">${uiIcon("trash")} 清空错题本</button>
        <button class="btn-danger" id="reset-btn" style="margin-top:12px">${uiIcon("reset")} 重置全部数据</button>
        <button class="btn-secondary" id="diag-copy" style="margin-top:12px">${uiIcon("diag")} 复制诊断信息（含最近报错）</button>
        <div style="margin-top:10px;font-size:calc(11px*var(--fz,1));color:var(--theme-text-secondary)">时习 v${Store.VERSION}${window.__BUILD_TS__ ? ` · 题库快照 ${String(window.__BUILD_TS__).slice(0, 10)}` : ""} · 若行为异常请强刷页面（Ctrl+F5）加载最新版</div>
      </div>
    </div>
  `;

  // 锚点导航（v3.21.0）：芯片 → 对应区块滚动定位（#app-main 是滚动容器）
  $all(".pn-chip", main).forEach(btn => {
    btn.onclick = () => {
      const sec = document.getElementById(btn.dataset.target);
      if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  });

  // v4.3.0（P2-3）：导航芯片**溢出提示** ——
  // ⚠️ 旧形态只有 CSS mask 右缘渐隐 ⇒ ① 渐隐在滚到末尾时消失 ② 渐隐太弱看不见
  //   ⇒ 实测手机端「报告」后被裁切，用户完全不知道右侧还有 5 个锚点。
  // ⇒ 按 scrollWidth/clientWidth 实时切 .can-scroll-right / .can-scroll-left 类。
  (function () {
    const nav = document.getElementById("profile-nav");
    if (!nav) return;
    const sync = () => {
      const max = nav.scrollWidth - nav.clientWidth;
      nav.classList.toggle("can-scroll-right", max > 2 && nav.scrollLeft < max - 2);
      nav.classList.toggle("can-scroll-left", nav.scrollLeft > 2);
    };
    nav.addEventListener("scroll", sync, { passive: true });
    window.addEventListener("resize", sync, { passive: true });
    sync();
    // 字体/图标加载完成后宽度会变 ⇒ 下一帧再同步一次（否则首屏可能误判为不可滚）
    requestAnimationFrame(sync);
  })();

  // 外观设置事件（主题 / 字号 / 深色）
  profileBindAppearance(main);

  // 学习数据事件（报告 / 存疑 / 弱项直达）
  profileBindStudy(main);

  // 考期设置（配额/SRS 收口/回流全部跟随；window.EXAM_DAY 测试覆盖优先级更高）
  profileBindExamDay();
  // v3.82.0：考期管理（多考期并存：切换 / 新增 / 改名 / 归档 / 删除）
  profileBindTracks();

  // 数据管理（导入 / 备份 / 清理 / 重置 / 归档 / 撤销导入）
  profileBindData();

}

// 热度档位：锚点=一组练习 30-40 题。1-14 摸鱼 / 15-34 一组以内 / 35-69 两组 / 70+ 高强度
function heatLevel(n) {
  return n === 0 ? 0 : n <= 14 ? 1 : n <= 34 ? 2 : n <= 69 ? 3 : 4;
}

// 贡献图（GitHub 式）：近 18 周每日答题量 → 颜色深浅五档（now 可注入测试）
function renderContribution(now) {
  const log = Store.data.dailyLog || {};
  // v3.102.0（B4）：零数据态此前是 131 格灰方块（实测 127 格 lv-0 + 4 格 future），
  //   视觉噪音大且「还没数据」这件事完全没被说明 ⇒ 零记录时给一句引导（空状态是邀请，不是灰噪）。
  const empty = Object.keys(log).length === 0;
  // v3.46.0：本地 pad 副本已删除，统一走 _fmtDate（key 收的是 Date 对象，口径等价）
  const key = d => _fmtDate(d);
  // ⚠️ 阶段 4：未传 now 时走 Clock.now()（可注入时钟）；不注入时与改造前逐字等价。
  const today = now != null ? new Date(now) : new Date(Clock.now());
  // 末列对齐到本周六，保证每列都是完整一周，网格按列流动（周日→周六）
  const end = new Date(today);
  end.setDate(end.getDate() + (6 - end.getDay()));
  const weeks = 18;
  const start = new Date(end);
  start.setDate(start.getDate() - (weeks * 7 - 1));
  const todayKey = key(today);
  let cells = "";
  let futureCount = 0;
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    const k = key(d);
    const future = d > today;
    if (future) futureCount += 1;
    const e = log[k];
    const n = e ? e.n : 0;
    const lv = heatLevel(n);
    const cls = `heat-cell lv-${lv}${future ? " future" : ""}${k === todayKey ? " today" : ""}`;
    const tip = future ? "" : `${d.getMonth() + 1}月${d.getDate()}日：${e ? `答对 ${e.c}/${e.n} 题` : "未练习"}`;
    cells += `<div class="${cls}" title="${tip}"></div>`;
  }
  // 跨年时两端带年份，避免"10月 — 1月"式歧义
  const span = start.getFullYear() === today.getFullYear()
    ? `${start.getMonth() + 1}月 — ${today.getMonth() + 1}月`
    : `${start.getFullYear()}年${start.getMonth() + 1}月 — ${today.getFullYear()}年${today.getMonth() + 1}月`;
  return `
    <div class="heat-wrap" data-future="${futureCount}">
      ${empty ? `<div class="heat-empty">还没有练习记录 —— 完成第 1 次练习后，这里会亮起来</div>` : ""}<div class="heat-grid">${cells}</div>
      <div class="heat-meta">
        <span>${span}</span>
        <span class="heat-legend">少 <i class="heat-cell lv-0"></i><i class="heat-cell lv-1"></i><i class="heat-cell lv-2"></i><i class="heat-cell lv-3"></i><i class="heat-cell lv-4"></i> 多</span>
      </div>
      <div class="heat-hint">颜色越深代表当天答题越多 · 自 v3.3.0 起累积记录</div>
    </div>`;
}
