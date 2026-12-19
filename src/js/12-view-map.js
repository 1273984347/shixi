// ============ 地图视图 ============
// 考前冲刺确认（v3.43.0）：首页「⏱️ 冲刺」与今日计划「⏱️ 去冲刺」共用同一文案与确认层——
// 限时 45 分钟、答错进错题本、计入成绩单属重操作，两个入口必须一致。
// 此前今日计划入口零确认，用户随手一点就进了限时考场（中途才发现要计时）。
function confirmStartExam() {
  // v3.87.0：卷面说明按科目取（此前写死自考口径，201 考生看到的说明与实际组卷不符）
  return confirm("开始考前冲刺？\n" + examPaperDesc(App.currentCourse).confirm);
}

// ============ Hero 横幅轮播（v3.72.0） ============
// 素材：assets/banners/light/zk-hero-{shigang,mayuan,xigai,yishit,yigai}.jpg（21:9，学科化主视觉）。
// 主体固定在右侧 40%，左侧 55% 留白给文案。
// 轮播位只存 App.heroIndex（内存态，不落 Store）：刷新回第一张即可，没必要跨会话持久化。
// 注：Hero 的 5 张图路径在 HTML 里是**字面量**（不走模板表达式）——
// 手机单文件版构建脚本要在源码文本层把 assets/banners/light/*.jpg 内联成 data URI，
// 模板表达式（${s.file}）在构建期求不出值 ⇒ 内联不到 ⇒ 手机端必出破图。
// 副标题的「科目名 · 」前缀改由运行时注入（data-hero-sub 只放文案尾巴）。
let heroTimer = null;
let heroDocBound = false;

function heroStop() {
  if (heroTimer) { clearInterval(heroTimer); heroTimer = null; }
}
function heroGo(i) {
  const hero = document.getElementById("hero");
  if (!hero) return;
  const slides = hero.querySelectorAll(".hero__slide");
  if (!slides.length) return;
  const n = slides.length;
  const idx = ((i % n) + n) % n;
  slides.forEach((s, k) => {
    const on = k === idx;
    s.classList.toggle("is-active", on);
    s.setAttribute("aria-hidden", on ? "false" : "true");
  });
  hero.querySelectorAll(".hero__dot").forEach((d, k) => {
    d.classList.toggle("is-active", k === idx);
    d.setAttribute("aria-current", k === idx ? "true" : "false");
  });
  App.heroIndex = idx;
}
function heroStart() {
  heroStop();
  const hero = document.getElementById("hero");
  if (!hero) return;   // 视图已切走 ⇒ 不留空转计时器
  // 指针此刻就停在横幅上时 mouseenter 不会二次触发 ⇒ 不启动，否则"看着 A 却自动切到 B"
  if (hero.matches && hero.matches(":hover")) return;
  // 尊重系统「减少动画」偏好：不自动轮播（圆点仍可手动切换）
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  heroTimer = setInterval(() => heroGo(App.heroIndex + 1), 5500);
}
function heroBind() {
  const hero = document.getElementById("hero");
  if (!hero) return;
  hero.querySelectorAll(".hero__dot").forEach(d => {
    d.onclick = () => { heroGo(+d.dataset.i); heroStart(); };
  });
  // 副标题：v3.110.0 起**每张 = 该科自己的定位短语**（静态尾巴即完整文案）⇒ 不再注入「科目名 · 」前缀
  //   （否则会出现「史纲 · 史纲」这类重复）
  hero.querySelectorAll("[data-hero-sub]").forEach(el => {
    el.textContent = el.dataset.heroSub;
  });
  // 悬停/聚焦时暂停自动轮播：正在看某张时不被切走
  hero.onmouseenter = heroStop;
  hero.onmouseleave = heroStart;
  hero.onfocusin = heroStop;
  hero.onfocusout = heroStart;
  // 图片缺失（只拷了 index.html 没拷 assets/ 目录）时整块隐藏，不留破图占位
  hero.querySelectorAll(".hero__img").forEach(img => {
    const fail = () => { const h = document.getElementById("hero"); if (h) h.style.display = "none"; showToast("横幅素材缺失：assets/ 目录未随站发布", 3000, "hero-missing"); };
    if (img.complete && img.naturalWidth === 0) fail();
    else img.onerror = fail;
  });
  // 切后台暂停轮播。document 级监听只注册一次——每次重建地图都叠加一个 ⇒ 回来时 N 个计时器齐发。
  if (!heroDocBound) {
    heroDocBound = true;
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) heroStop(); else heroStart();
    });
  }
}

// ============ 地图视图模板片段（阶段 1-B4 · 从 renderMap 提取）============
// 拆的理由：renderMap 268 代码行，主体是一段超长模板字符串（Hero 轮播 + 功能芯片 + 树列表），
// 与「事件挂载」代码交织 ⇒ 想看地图的渲染结构必须跳过中间上百行的事件处理。
// 提取后：地图长什么样 = 三个模板函数读起来即可；事件挂载独立成块。
// ⚠️ 纪律：模板内容**逐字不动**（A/B 装置 map-knowledge / map-year 两视图逐字比对为准入判据）。

// Hero 轮播区（5 张学科主视觉 + 圆点）：素材路径是**字面量**——
// 手机单文件版构建脚本在源码文本层内联这些路径，模板表达式求不出值 ⇒ 必须保持字面量。
// v3.110.0（D 档 · 学科化 Hero）：轮播位由「6 个**功能**主题」改为「5 个**科目**主题」——
//   素材：assets/banners/light/zk-hero-{shigang,mayuan,xigai,yishit,yigai}.jpg（21:9，主体在右 40%、左 55% 留白）。
//   ⚠️ 路径仍是**字面量**（手机单文件版构建脚本在源码文本层内联，模板表达式求不出值 ⇒ 必须字面量）。
function mapHeroHtml() {
  // ⚠️ 返回值**不以换行开头**——调用点那行自带缩进，多一个前导换行即多一行空白。
  return `<section class="hero" id="hero" aria-roledescription="轮播" aria-label="备考主题轮播">
      <div class="hero__stage">
        <div class="hero__slide is-active" data-i="0" role="group" aria-label="第 01 张，共 5 张" aria-hidden="false">
          <img class="hero__img" src="assets/banners/light/zk-hero-shigang.jpg" alt="" width="1600" height="679" decoding="async">
          <div class="hero__copy">
            <h2 class="hero__title zk-display">史纲</h2>
            <p class="hero__sub" data-hero-sub="中国近现代史纲要"></p>
          </div>
        </div>
        <div class="hero__slide" data-i="1" role="group" aria-label="第 02 张，共 5 张" aria-hidden="true">
          <img class="hero__img" src="assets/banners/light/zk-hero-mayuan.jpg" alt="" width="1600" height="679" decoding="async">
          <div class="hero__copy">
            <h2 class="hero__title zk-display">马原</h2>
            <p class="hero__sub" data-hero-sub="马克思主义基本原理"></p>
          </div>
        </div>
        <div class="hero__slide" data-i="2" role="group" aria-label="第 03 张，共 5 张" aria-hidden="true">
          <img class="hero__img" src="assets/banners/light/zk-hero-xigai.jpg" alt="" width="1600" height="679" decoding="async">
          <div class="hero__copy">
            <h2 class="hero__title zk-display">习概</h2>
            <p class="hero__sub" data-hero-sub="新时代思想概论"></p>
          </div>
        </div>
        <div class="hero__slide" data-i="3" role="group" aria-label="第 04 张，共 5 张" aria-hidden="true">
          <img class="hero__img" src="assets/banners/light/zk-hero-yishit.jpg" alt="" width="1600" height="679" decoding="async">
          <div class="hero__copy">
            <h2 class="hero__title zk-display">艺史</h2>
            <p class="hero__sub" data-hero-sub="艺术史综合"></p>
          </div>
        </div>
        <div class="hero__slide" data-i="4" role="group" aria-label="第 05 张，共 5 张" aria-hidden="true">
          <img class="hero__img" src="assets/banners/light/zk-hero-yigai.jpg" alt="" width="1600" height="679" decoding="async">
          <div class="hero__copy">
            <h2 class="hero__title zk-display">艺概</h2>
            <p class="hero__sub" data-hero-sub="艺术概论"></p>
          </div>
        </div>
      </div>
      <div class="hero__dots" aria-label="切换横幅">
        <button class="hero__dot is-active" data-i="0" aria-label="史纲"></button>
        <button class="hero__dot" data-i="1" aria-label="马原"></button>
        <button class="hero__dot" data-i="2" aria-label="习概"></button>
        <button class="hero__dot" data-i="3" aria-label="艺史"></button>
        <button class="hero__dot" data-i="4" aria-label="艺概"></button>
      </div>
    </section>`;
}
// 树列表区：已导入真题入口 + 知识点/年份树节点（含星标、题量、主观题入口）
function mapTreeHtml(treeNodes, nodeType, currentNodeId, importCount, importNoAns) {
  // ⚠️ 返回值**不以换行开头**——调用点那行自带缩进，多一个前导换行即多一行空白。
  return `<div class="tree-container">
      ${importCount ? `
        <div class="tree-node unlocked" data-node="__import__" data-type="year">
          <div class="node-icon">${uiIcon("import")}</div>
          <div class="node-info">
            <p class="node-name">已导入真题</p>
            <p class="node-meta">${importCount} 题（${importNoAns ? uiIcon("crossmark") + " " + importNoAns + " 题缺答案 · 只记录作答" : "导入文件自动判分"}）</p>
          </div>
          <div class="node-stars empty"></div>
        </div>
      ` : ""}
      ${treeNodes.map((n, nIdx) => {
        const progress = Store.getNodeProgress(App.currentCourse, nodeType, n.id);
        const unlocked = nodeType === "year" ? true : isNodeUnlocked(App.currentCourse, nodeType, n.id);
        const completed = progress?.completed;
        const starCount = progress?.stars || 0;
        const yearReal = window.YEAR_BANK_EXT?.[App.currentCourse]?.[n.id];
        const qCount = nodeType === "year"
          ? (yearReal && yearReal.length ? yearReal.length : 25)
          : BANK[App.currentCourse]?.knowledge?.[n.id]?.length || 0;
        // v3.83.0：多选题独立池 ⇒ 节点题数要**分单选/多选**报（否则考研节点显示"N 题单选"而实际含多选）
        const multiCount = nodeType === "year"
          ? ((window.YEAR_BANK_MULTI_EXT?.[App.currentCourse]?.[n.id] || []).length)
          : ((typeof BANK_MULTI !== "undefined" && BANK_MULTI[App.currentCourse]?.knowledge?.[n.id]) || []).length;
        // v3.84.0：匹配题（新题型 Part B）计数 —— 它在独立池里，不计入「题单选」
        const matchCount = nodeType === "year"
          ? ((window.YEAR_BANK_MATCH_EXT?.[App.currentCourse]?.[n.id] || []).length)
          : ((typeof BANK_MATCH !== "undefined" && BANK_MATCH[App.currentCourse]?.knowledge?.[n.id]) || []).length;
        // v3.97.0：**填空选词**计数（00504 新题型，独立池 ⇒ 不计入「题单选」）
        const clozeCount = nodeType === "year"
          ? ((window.YEAR_BANK_CLOZE_EXT?.[App.currentCourse]?.[n.id] || []).length)
          : ((typeof BANK_CLOZE !== "undefined" && BANK_CLOZE[App.currentCourse]?.knowledge?.[n.id]) || []).length;
        // v3.23.0 年份树：YEAR_ESSAY_EXT（该卷文件自己的主观题副本）驱动"✍️ 本卷主观题"入口
        const yearEssayList = nodeType === "year" ? (window.YEAR_ESSAY_EXT?.[App.currentCourse]?.[n.id] || []) : [];
        const essayCount = nodeType === "knowledge"
          ? (ESSAY_BANK[App.currentCourse]?.filter(e => e.nodeId === n.id).length || 0)
          : yearEssayList.length;
        const essayBtn = !unlocked || !essayCount ? ""
          : nodeType === "knowledge"
            ? `<button class="essay-btn" data-essay="${n.id}">${uiIcon("pencil")} 主观题</button>`
            : `<button class="essay-btn" data-essyear="${n.id}">${uiIcon("pencil")} 本卷主观题</button>`;

        return `
          <div class="tree-node ${unlocked ? "unlocked" : "locked"} ${completed ? "completed" : ""} ${n.id === currentNodeId ? "tree-node-current" : ""}"
               data-node="${n.id}" data-type="${nodeType}">
            <div class="node-icon">${completed ? uiIcon("checkmark") : nodeIcon(n.id, nIdx + 1)}</div>
            <div class="node-info">
              <p class="node-name">${escapeHTML(n.name)}</p>
              <p class="node-meta">
                ${unlocked ? ((qCount || multiCount || matchCount || clozeCount || essayCount)
                  // v3.117.0：**零值子池不输出**——此前单选池为空也照报"0 题单选"，
                  //   ⇒ 节点**解锁后** 24 个节点显示成「0 题单选 · 85 题匹配」「0 题单选 · 7 题主观」
                  //   （101 综合复习 / 201 新题型 Part B / 808 名词解释 / 00504 全部主观题节点…），
                  //   用户会读成"这个模块有 0 道单选"，实际含义是"这个模块**只有**匹配题/只有主观题"。
                  //   ⇒ 只拼非零子池；四池皆空才走「待接入」。
                  //   ⚠️ 锁定态节点显示「🔒 未解锁」（不报题量）⇒ 本改动只在节点解锁后可见。
                  ? [qCount ? `${qCount} 题单选` : "", multiCount ? `${multiCount} 题多选` : "", matchCount ? `${matchCount} 题匹配` : "", clozeCount ? `${clozeCount} 题填空` : "", essayCount ? `${essayCount} 题主观` : ""].filter(Boolean).join(" · ")
                  // v3.85.0：三类题池都空的节点（如 201 的「写作 / 词汇语法 / 长难句」）
                  //   ⇒ 显示「待接入」而不是「0 题单选」——后者像故障，前者像"还没做"。
                  : uiIcon("clock") + " 待接入（该模块暂无题目）") : uiIcon("shield") + " 未解锁"}
              </p>
              ${essayBtn}
            </div>
            <div class="node-stars ${starCount ? "" : "empty"}">${starCount ? stars(starCount) : ""}</div>
          </div>
        `;
      }).join("")}
    </div>`;
}
// ============ 地图功能入口分派（阶段 1-B4 续 · 从 renderMap 提取）============
// 拆的理由：功能芯片（错题本/冲刺/快刷/学情/背卡/考点/整卷/今日计划/续答/整卷模式）
// 共 11 个分支，全部塞在一个 onclick 里 ⇒ 读任一分支都要滑过前面十个。
// 提取为独立分派函数后：芯片 → 行为的映射表一眼可读，且新增芯片只需加一个分支。
// ⚠️ 纪律：分支逻辑与顺序**逐字不动**（A/B 装置 map-knowledge / map-year 逐字比对为准入判据）。
function mapHandleFeature(btn) {
  const feat = btn.dataset.feat;
  if (feat === "wrong") {
    App.currentNode = { course: App.currentCourse, type: "wrong", id: "all" };
    startQuiz();
  } else if (feat === "exam") {
    if (!confirmStartExam()) return;
    App.currentNode = { course: App.currentCourse, type: "exam", id: "all" };
    startQuiz();
  } else if (feat === "drill") {
    // v3.21.0 免确认：快刷 10 题不限时、即时判分、不计配额，零后果可随时 ✕ 退出，
    // 确认弹窗是纯摩擦；冲刺/整卷仍保留 confirm（限时 + 计入成绩单，属重操作）
    App.currentNode = { course: App.currentCourse, type: "drill", id: "drill" };
    startQuiz();
  } else if (feat === "fullexam") {
    // v3.86.0：卷面说明按科目取（此前写死自考口径，201 考生看到的说明是错的）
    if (!confirm("开始整卷模考？\n" + fullExamPaperDesc(App.currentCourse).confirm)) return;
    App.currentNode = { course: App.currentCourse, type: "full", id: "all" };
    startQuiz();
  } else if (feat === "plan") {
    renderTodayPlan();
  } else if (feat === "points") {
    App.currentView = "keypoints";
    renderMain();
    renderTabbar();
  } else if (feat === "stats") {
    App.currentView = "stats";
    renderMain();
    renderTabbar();
  } else if (feat === "cards") {
    App.cardSession = null;
    App.currentView = "cards";
    renderMain();
    renderTabbar();
  } else if (feat === "resume") {
    const sv = Store.getResumeSession(btn.dataset.key);
    if (!sv) { showToast("没有可续答的会话"); return; }
    App.currentCourse = sv.course;
    App.currentNode = { course: sv.course, type: sv.type, id: sv.id };
    startQuiz();   // 同节点存档会自动续答
  } else if (feat === "resume-discard") {
    // I4（v3.64.0）：不可逆删档补确认——同页「清空错题本/清导入卷」都是量化 confirm，
    // 唯此芯片单 tap 即永久丢弃半程进度（同页不可逆操作确认口径不一致）。
    const sv = Store.getResumeSession(btn.dataset.key);
    if (!sv) { renderMap(); return; }
    if (confirm(`放弃这份续答存档？已答的 ${sv.index} 题进度将被丢弃，不可恢复。`)) {
      Store.clearResumeSession(btn.dataset.key);
      renderMap();
    }
  } else if (feat === "yeartoggle") {
    App.yearExamMode = !App.yearExamMode;
    renderMap();
  }
}
// 地图节点挂载：树节点点击 / 主观题按钮 / 锁定节点反馈
function mapBindNodes(main) {
  // 自评入口：主观题按钮（阻止冒泡，避免触发节点答题）
  // v3.23.0: 年份节点 data-essyear → 该卷真题主观题；知识节点 data-essay → 知识点主观题
  $all(".essay-btn", main).forEach(btn => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      if (btn.dataset.essyear) startEssayYear(btn.dataset.essyear);
      else startEssay(btn.dataset.essay);
    };
  });
  $all(".tree-node.unlocked", main).forEach(node => {
    const go = () => {
      // v3.120.0：**只有主观题的节点**（00504 简答/论述、808 名词解释、201 翻译/写作…）
      //   客观题池为空 ⇒ 点节点必然落到 startQuiz 的「暂无题目」分支，
      //   而节点上有 ✍️ 主观题入口、题是有的 ⇒ 提示与事实不符。
      //   ⇒ 这类节点**不启动客观题会话**，改为给准确引导 + 把 ✍️ 按钮滚进视野并聚焦
      //     （用户看得到、点得到；键盘用户同样可达）。
      const essayBtn = node.querySelector(".essay-btn[data-essay]");
      if (essayBtn && !getNodeQuestions(App.currentCourse, node.dataset.type, node.dataset.node).length) {
        // key 复用同一节点 ⇒ 后续入口可定点清除（不与新视图并存）；时长放宽给用户看按钮
        showToast("本模块只有主观题，点「主观题」进入", 2600, "essay-only-guide");
        if (essayBtn.scrollIntoView) essayBtn.scrollIntoView({ block: "center", behavior: "smooth" });
        essayBtn.focus({ preventScroll: true });
        return;
      }
      App.currentNode = {
        course: App.currentCourse,
        type: node.dataset.type,
        id: node.dataset.node
      };
      startQuiz();
    };
    node.onclick = go;
    rowFocusable(node, go);   // I12（v3.68.0）：键盘可达
  });
  // v3.45.0：锁定节点也要有反馈——此前点击零反应（连 toast 都没有），
  // 用户不知道该怎么解锁。cursor:not-allowed 已有视觉暗示，补一句说明即可。
  $all(".tree-node.locked", main).forEach(node => {
    const tell = () => showToast("完成前面的章节后解锁这一节", 2000, "lock");
    node.onclick = tell;
    rowFocusable(node, tell);
  });
}
function renderMap() {
  const main = mainEl();
  const course = COURSES[App.currentCourse];
  // v3.72.0：重建地图前先停旧轮播计时器（innerHTML 会连同旧 Hero 一起丢掉，
  // 计时器不主动清 ⇒ 每进一次首页多一个 setInterval，越叠越快）。
  heroStop();

  const treeNodes = App.currentTree === "knowledge" ? KNOWLEDGE_TREE[App.currentCourse] : YEAR_TREE[App.currentCourse];
  const nodeType = App.currentTree === "knowledge" ? "knowledge" : "year";
  // 当前节点（v3.28.0）：知识树第一个已解锁未完成节点，多邻国式脉冲吸引点击；年份树无"下一步"语义不脉冲
  const currentNodeId = nodeType === "knowledge"
    ? ((treeNodes.find(n => isNodeUnlocked(App.currentCourse, nodeType, n.id)
        && !Store.getNodeProgress(App.currentCourse, nodeType, n.id)?.completed) || {}).id || null)
    : null;
  // 已导入的真题（无需判分能力，练习用）在年份树顶部展示
  const importCount = App.currentTree === "year" ? (Store.data.importBank ? Object.values(Store.data.importBank).reduce((a, b) => a + b.length, 0) : 0) : 0;
  // v3.41.0：缺答案题数——副标题按实际判分能力走。此前写死"导入文件自动判分"，
  // 但答案没解析出来时实际全程不判分 ⇒ 文案说谎，用户以为应用坏了。
  const importNoAns = App.currentTree === "year"
    ? (Store.data.importBank ? Object.values(Store.data.importBank).flat().filter(q => !q.ans).length : 0) : 0;

  main.innerHTML = `
    <div class="view-header">
      <h1 class="view-title zk-display">${courseIconHtml(App.currentCourse)}${course.name}</h1>
      <p class="view-subtitle">${App.currentTree === "knowledge" ? "按知识点章节学习" : "按历年真题练习"}</p>
    </div>
    ${mapHeroHtml()}
    ${(() => {
      // 难度阶梯横幅：练习条件随考期逼近考场条件（T-30 先背后写 / T-14 纸笔为主）
      const st = studyStage();
      if (st.key === "mid") return `<div class="stats-due">${uiIcon("calendar")} 考前 30 天：填空默写已切「先背后写」——先看标答背诵再默写自检；建议每周每科一次 ${uiIcon("exam")} 整卷模考</div>`;
      if (st.key === "near") return `<div class="stats-due">${uiIcon("streak")} 考前 14 天：以「${uiIcon("print")} 一页纸」打印 + 手写自评为主，错题总扫荡每科 ≥2 轮；毕业错题已自动回流</div>`;
      return "";
    })()}
    <div class="tree-toggle">
      <button class="tree-tab ${App.currentTree === "knowledge" ? "active" : ""}" data-tree="knowledge">${uiIcon("book")} 知识点</button>
      <button class="tree-tab ${App.currentTree === "year" ? "active" : ""}" data-tree="year">${uiIcon("calendar")} 历年真题</button>
    </div>
    <div class="feature-row feature-grid">
      <button class="feature-chip" data-feat="wrong"><span class="chip-top">${uiIcon("wrongbook")} 错题本</span><span class="chip-sub">${(() => {
        // v3.45.0：标签口径与队列口径一致——此前只算错题本，显示"暂无错题"，
        // 点进去却有"曾答对、现已到期"的复习题（队列 = 在册错题 + 到期复习题）。
        const w = Store.wrongCount(App.currentCourse);
        const wd = Store.dueWrongCount(App.currentCourse);
        const rd = Store.dueReviewCount(App.currentCourse);
        if (!w && !rd) return "暂无错题";
        const parts = [];
        if (w) parts.push(`${w} 题${wd ? ` · 到期${wd}` : ""}`);
        if (rd) parts.push(`复习到期${rd}`);
        return parts.join(" · ");
      })()}</span></button>
      <button class="feature-chip" data-feat="exam"><span class="chip-top">${uiIcon("sprint")} 冲刺</span><span class="chip-sub">${examPaperDesc(App.currentCourse).chip}</span></button>
      <button class="feature-chip" data-feat="drill"><span class="chip-top">${uiIcon("drill")} 快刷</span><span class="chip-sub">10题·即时判分</span></button>
      <button class="feature-chip" data-feat="stats"><span class="chip-top">${uiIcon("stats")} 学情</span><span class="chip-sub">弱项热力</span></button>
      <button class="feature-chip" data-feat="cards"><span class="chip-top">${uiIcon("cards")} 背卡</span><span class="chip-sub">SRS 记忆</span></button>
      <button class="feature-chip" data-feat="points"><span class="chip-top">${uiIcon("keypoints")} 考点</span><span class="chip-sub">速记</span></button>
    </div>
    ${(() => {
      // 认知筛选行（v3.56.0 工作包 B）：仅当错题本/复习排期有内容时渲染（空书不添噪）
      const has = Store.wrongCount(App.currentCourse) || Store.dueReviewCount(App.currentCourse);
      if (!has) return "";
      return `<div class="kind-filter" id="kind-filter">
        <span class="kf-label">${uiIcon("filter")} 认知筛选</span>
        <button class="kf-opt ${App.wrongKind === "all" ? "active" : ""}" data-kind="all">全部</button>
        <button class="kf-opt ${App.wrongKind === "apply" ? "active" : ""}" data-kind="apply">只刷灵活</button>
        <button class="kf-opt ${App.wrongKind === "recall" ? "active" : ""}" data-kind="recall">只刷死记</button>
        <span class="kf-note">自动标注 · 仅供参考</span>
      </div>`;
    })()}
    <div class="feature-row" style="padding-top:0">
      <button class="feature-chip" data-feat="fullexam" style="flex:1">
        <span class="chip-top">${uiIcon("exam")} 整卷模考</span>
        <span class="chip-sub">${fullExamPaperDesc(App.currentCourse).chip} · 计入成绩单</span>
      </button>
    </div>
    <div class="feature-row" style="padding-top:0">
      <button class="feature-chip" data-feat="plan" style="flex:1">
        <span class="chip-top">${uiIcon("plan")} 今日计划</span>
        <span class="chip-sub">${(() => {
          const dueN = Store.dueAllCount();
          return dueN ? `到期错题/复习 ${dueN} 道 · 清到期 / 练弱项 / 补配额` : "无欠账 · 清到期 / 练弱项 / 补配额";
        })()}</span>
      </button>
    </div>
    ${(() => {
      // v3.43.0：存档按节点索引（savedSessions 字典），多节点并存 ⇒ 芯片按节点分别展示。
      // 此前是全局单条：切到别的节点就互相顶掉，地图上的「⏯️ 上次练到…」无声消失。
      const list = Store.resumeListFor(App.currentCourse);
      if (!list.length) return "";
      return list.map(sv => `<div class="feature-row" style="padding-top:0">
        <button class="feature-chip" data-feat="resume" data-key="${escapeHTML(sv.key)}" style="flex:3;background:rgba(var(--theme-accent-rgb),.1);border-color:var(--theme-accent);color:var(--theme-accent-deep)">${uiIcon("review")} 上次练到：${escapeHTML(sv.id === "__import__" ? "导入真题" : sv.id)} 第 ${sv.index + 1}/${sv.items.length} 题</button>
        <button class="feature-chip" data-feat="resume-discard" data-key="${escapeHTML(sv.key)}" style="flex:1">${uiIcon("discard")} 放弃</button>
      </div>`).join("");
    })()}
    ${App.currentTree === "year" ? `
    <div class="feature-row" style="padding-top:0">
      <button class="feature-chip" data-feat="yeartoggle" style="${App.yearExamMode ? "background:var(--theme-primary-deep);color:#fff;border-color:var(--theme-primary-deep)" : ""}">
        ${uiIcon("exam")} 整卷模式：${App.yearExamMode ? "开 · 真题原卷限时判分" : "关（练习模式）"}
      </button>
    </div>` : ""}
    ${mapTreeHtml(treeNodes, nodeType, currentNodeId, importCount, importNoAns)}
  `;

  // v3.72.0：Hero 横幅挂事件 + 重启轮播（innerHTML 重建后必须重挂，否则圆点失效、计时器不跑）
  heroBind();
  heroStart();

  $all(".tree-tab", main).forEach(btn => {
    btn.onclick = () => { App.currentTree = btn.dataset.tree; renderMap(); };
  });
  // 功能入口：错题本 / 考前冲刺 / 高频考点
  // 认知筛选（v3.56.0 工作包 B）：切档只改 UI 态并重绘地图（E3：Store.data 零变化）
  $all(".kf-opt", main).forEach(btn => {
    btn.onclick = () => { App.wrongKind = btn.dataset.kind; renderMap(); };
  });
  $all(".feature-chip", main).forEach(btn => {
    btn.onclick = () => mapHandleFeature(btn);
  });
  // 树节点 / 主观题入口挂载
  mapBindNodes(main);
}
