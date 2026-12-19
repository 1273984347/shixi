// ============ 背卡练习事件挂载（阶段 1-B3 续 · 从 renderCards 提取）============
// 拆的理由：renderCards 剩余大块是「拼字模式」与「翻面模式」两套并行的事件挂载，
// 各自约 40 行，互相穿插在同一函数里 ⇒ 读一套要跳过另一套。
// 提取后：两个模式各自的交互链路一眼可见（拼字=选字/撤销/清空；翻面=翻卡/填空/记得/忘了）。
// ⚠️ 纪律：逻辑**逐字不动**（A/B 装置 cards-practice 视图逐字比对为准入判据）。

// ============ 背卡滑动手势（v3.99.0）============
// 实现见 src/js/26-card-motion.js（原生 Pointer Events + gsap.quickTo，无 Draggable 插件）。
// ⚠️ 生命周期纪律：renderCards() 每次都重建 main.innerHTML ⇒ 卡片元素每次都是**新节点**，
//   但手势句柄还攥着旧节点的监听器与 GSAP matchMedia 通道 ⇒ 换卡/离场**必须解绑**，
//   否则每换一张卡就多挂一套监听器 + 一条媒体查询通道（真实泄漏，且旧节点上的
//   pointer 监听会打到已脱离文档的节点上）。
//   解绑时机：renderCards() 开头（换卡/离场/进牌组列表都覆盖）与退出背卡时。
let cardsSwipeHandle = null;

// 解绑当前手势（幂等）：换卡、离场、退出背卡前都要调
function cardsSwipeUnbind() {
  if (cardsSwipeHandle && typeof cardsSwipeHandle.destroy === "function") {
    try { cardsSwipeHandle.destroy(); } catch (e) { /* 忽略：解绑失败不该阻断渲染 */ }
  }
  cardsSwipeHandle = null;
}

// 绑定手势：opts 为 null 表示"此时不启用"（只解绑，不挂新的）
// ⚠️ 入口口径：优先走 Motion 门面（Motion.bindCardSwipe → window.MotionCard.bind），
//   门面缺席时直接用 window.MotionCard.bind ⇒ 两种接线状态都能工作，不会静默失效。
//   ⚠️ 经 window.__motion 取门面（23-motion.js 里 window.__motion = Motion）：
//   Motion 是**顶层 const**（不进 window），而所有 js 拼成同一段脚本 ⇒ 跨文件直接写
//   `Motion` 会踩 TDZ（typeof 对 TDZ 的 const 也会抛 ReferenceError）。
//   window.__motion 是 23-motion.js 显式挂出来的稳定入口 ⇒ 无 TDZ 风险。
function cardsSwipeBind(cardEl, opts) {
  cardsSwipeUnbind();
  if (!cardEl || !opts) return;
  const facade = window.__motion;
  if (facade && typeof facade.bindCardSwipe === "function") {
    cardsSwipeHandle = facade.bindCardSwipe(cardEl, opts);
    return;
  }
  if (window.MotionCard && typeof window.MotionCard.bind === "function") {
    cardsSwipeHandle = window.MotionCard.bind(cardEl, opts);
  }
}

// 拼字模式事件挂载：选字块 / 撤销 / 清空 / 忘了
function cardsBindSpell(main, s, card, cid) {
  const rebuild = () => {
    s.spell.wrong = false;
    renderCards();
  };
  $all(".spell-tile", main).forEach(btn => {
    btn.onclick = () => {
      s.spell.picked.push(parseInt(btn.dataset.i, 10));
      const built = s.spell.picked.map(i => s.spell.tiles[i]).join("");
      const target = s.spell.tokens.join("");
      if (s.spell.picked.length === s.spell.tokens.length) {
        if (built === target) {         // 拼对 = 记得
          s.ok += 1;
          Store.cardRemember(s.ns || cid, card.f);
          s.queue.shift();
          s.spell = null;
          showToast("拼对了");
        } else {                        // 拼错 = 忘了
          s.forgot += 1;
          Store.cardForget(s.ns || cid, card.f);
          s.queue.push(s.queue.shift());
          s.spell = null;
          showToast("拼错了，稍后再来");
        }
        renderCards();
      } else {
        s.spell.wrong = false;
        renderCards();
      }
    };
  });
  const undo = $("#spell-undo");
  if (undo) undo.onclick = () => { s.spell.picked.pop(); rebuild(); };
  const clear = $("#spell-clear");
  if (clear) clear.onclick = () => { s.spell.picked = []; rebuild(); };
  const forgot = $("#card-forgot");
  if (forgot) forgot.onclick = () => {
    s.forgot += 1;
    Store.cardForget(s.ns || cid, card.f);
    s.queue.push(s.queue.shift());
    s.spell = null;
    renderCards();
  };
}
// 翻面模式事件挂载：翻卡 / 填空默写 / 记得 / 忘了
function cardsBindFlip(main, s, card, cid) {
  $("#card-box").onclick = () => { if (!s.flipped) { s.flipped = true; renderCards(); } };
  const clozeBtn = $("#card-cloze");
  if (clozeBtn) clozeBtn.onclick = () => {
    const essay = (ESSAY_BANK[cid] || []).find(x => x.stem === card.f);
    const cz = essay && buildCloze(essay);
    if (!cz) { showToast("这道题关键词命不中答案，翻面对照背诵即可"); return; }
    App.cloze = { essay, cz };   // D4（v3.60.0）：cloze.from 写后零读取，化石字段删除
    renderMain();
  };
  // v3.99.0：「记得 / 忘了」的副作用抽成两个函数——底部按钮与滑动手势**共用同一套语义**，
  //   杜绝"手势走一套、按钮走另一套"的双份状态机（口径唯一出口）。
  const remember = () => {
    s.ok += 1;
    Store.cardRemember(s.ns || cid, card.f);
    s.queue.shift();
    s.flipped = false;
    renderCards();
  };
  const forget = () => {
    s.forgot += 1;
    Store.cardForget(s.ns || cid, card.f);
    s.queue.push(s.queue.shift());   // 忘了的排到本轮队尾，循环到记住
    s.flipped = false;
    renderCards();
  };
  const okBtn = $("#card-ok");
  if (okBtn) okBtn.onclick = remember;
  const forgotBtn = $("#card-forgot");
  if (forgotBtn) forgotBtn.onclick = forget;
  // v3.99.0：滑动手势（左滑=记得 / 右滑=忘了）——**只是按钮的快捷方式**，不删任何入口。
  //   · 与「点击卡片翻面」**同卡片共存**：轻点仍翻面，横向拖动才判分（位移阈值 + 甩动速度双判据）。
  //   · 与底部「记得 / 忘了」按钮**共用上面那两个副作用函数** ⇒ 两条入口的 SRS 副作用
  //     （计数 / 排期 / 队列进出）逐字同源，不会长出第二套状态机。
  //   · 释放后卡片由 renderCards() 整体重渲染换掉 ⇒ 走既有渲染流程，本模块不另造状态机。
  cardsSwipeBind($("#card-box"), { onRemember: remember, onForget: forget });
}
function renderCards() {
  // v3.99.0：重渲染前先解绑旧手势——main.innerHTML 重建会换掉卡片节点，
  //   旧句柄里的 pointer 监听与 GSAP matchMedia 通道会跟着旧节点一起滞留（真实泄漏）。
  cardsSwipeUnbind();
  const main = mainEl();
  syncTabbar();   // v3.21.0：会话中隐藏底栏（牌组列表页仍显示）
  try {
  const cid = App.currentCourse;

  // 牌组选择
  const decks = buildCardDecks(cid);   // v3.43.0：牌组定义抽成函数——"再来一轮"要用同一口径重建队列
  if (!App.cardSession) {
    main.innerHTML = cardDeckListHtml(decks, cid);
    $("#cards-mode-toggle").onclick = () => { App.cardMode = App.cardMode === "spell" ? "flip" : "spell"; renderCards(); };
    $all(".deck-row", main).forEach(row => {
      const go = () => {
        const id = row.dataset.deck;
        const deck = decks.find(d => d.id === id);
        let cards = deck.cards.slice();
        const due = cards.filter(c => Store.cardIsDue(Store.cardState(deck.ns, c.f)));
        if (!cards.length) { showToast("该牌组暂无卡片"); return; }
        if (!due.length) {
          if (!confirm("今日该牌组到期已清完，仍要全量练习一遍吗？")) return;
          cards = cards;   // 全量
        } else {
          cards = due;
        }
        // 主观骨架卡答案太长不适合拼字，强制翻面模式；ns 独立命名空间保证各牌组 SRS 互不干扰
        // v3.43.0：记下牌组 id ——「再来一轮」据此重建队列
        App.cardSession = { queue: cards, total: cards.length, flipped: false, ok: 0, forgot: 0, mode: deck.flipOnly ? "flip" : App.cardMode, spell: null, ns: deck.ns, deckId: deck.id };
        renderCards();
      };
      row.onclick = go;
      rowFocusable(row, go);
    });
    return;
  }

  // 练习中
  const s = App.cardSession;
  if (!s.queue.length) {
    // I13（v3.66.0）：本轮背完即清会话对象——空队列僵尸 cardSession 曾跨视图残留
    // （sessionActive 已排除空队列故底栏可见，但状态违背「出口清干净」自家约定）。
    // 「再来一轮/换牌组」处理器用闭包 s 并重新赋值 App.cardSession，不受影响。
    App.cardSession = null;
    main.innerHTML = cardFinishedHtml(s);
    $("#cards-redeck").onclick = () => { App.cardSession = null; cardsSwipeUnbind(); renderCards(); };
    // v3.43.0：「再来一轮」必须真的重建队列——此前只 renderCards()，而 s.queue 已空
    // ⇒ 仍走"本轮背完"分支、界面原样重现（实测 main innerHTML 610→610 完全不变）= 死按钮。
    // 队列口径与首次进入同源：到期卡优先；无到期则全量过一遍。
    $("#cards-again").onclick = () => {
      const deck = decks.find(d => d.id === s.deckId);
      if (!deck || !deck.cards.length) { App.cardSession = null; renderCards(); return; }
      const all = deck.cards.slice();
      const due = all.filter(c => Store.cardIsDue(Store.cardState(deck.ns, c.f)));
      const queue = due.length ? due : all;
      App.cardSession = { queue, total: queue.length, flipped: false, ok: 0, forgot: 0, mode: deck.flipOnly ? "flip" : App.cardMode, spell: null, ns: deck.ns, deckId: deck.id };
      renderCards();
    };
    const cardsHome = $("#cards-home");
    if (cardsHome) cardsHome.onclick = () => { cardsSwipeUnbind(); goHome(); };
    return;
  }

  const card = s.queue[0];
  const spelling = s.mode === "spell";
  if (spelling && !s.spell) {
    s.spell = buildSpell(card, s.queue);   // 乱序字块 + 干扰字
  }
  main.innerHTML = `
    <div class="cards-view">
      <div class="quiz-progress">
        <div class="progress-bar"><div class="progress-fill" style="width:${Math.round((s.total - s.queue.length) / s.total * 100)}%"></div></div>
        <span class="progress-text">剩 ${s.queue.length}/${s.total}</span>
        <span class="stats-tag lv-weak">忘了 ${s.forgot}</span>
        <button class="exam-exit" id="cards-exit">${uiIcon("exit")} 退出</button>
      </div>
      ${spelling ? `
        <div class="card-box" style="cursor:default;min-height:0">
          <div class="card-label">${uiIcon("typeface")} 选字拼出答案</div>
          <div class="card-front" style="font-size:calc(16px*var(--fz,1))">${escapeHTML(card.f)}</div>
        </div>
        <div class="spell-built ${s.spell.wrong ? "wrong" : ""}" id="spell-built">${s.spell.picked.length ? escapeHTML(s.spell.picked.map(i => s.spell.tiles[i]).join("")) : "<span style='color:var(--theme-text-light)'>点击下方字块拼答案</span>"}</div>
        <div class="spell-tiles">
          ${s.spell.tiles.map((t, i) => s.spell.picked.includes(i) ? "" : `<button class="spell-tile" data-i="${i}">${escapeHTML(t)}</button>`).join("")}
        </div>
        <div class="modal-actions" style="padding:0 16px;gap:10px">
          <button class="btn-secondary" id="spell-undo" style="flex:1">⌫ 撤销</button>
          <button class="btn-secondary" id="spell-clear" style="flex:1">${uiIcon("trashcan2")} 清空</button>
          <button class="btn-secondary" id="card-forgot" style="flex:1">${uiIcon("sad")} 忘了</button>
        </div>
      ` : `
      <div class="card-box" id="card-box">
        <div class="card-label">${s.flipped ? "答案" : "正面 · 想一想"}</div>
        <div class="card-front">${escapeHTML(card.f)}</div>
        ${s.flipped ? `<div class="card-answer">${escapeHTML(card.b).replace(/\n/g, "<br>")}</div>` : `<div class="card-tap">${uiIcon("down")} 点击卡片翻面</div>`}
      </div>
      ${s.flipped ? `
        ${s.ns.endsWith("/essay") ? (() => {
          const es = (ESSAY_BANK[cid] || []).find(x => x.stem === card.f);
          const ok = es && !!buildCloze(es);
          return `<div style="padding:10px 16px 0"><button class="btn-secondary" id="card-cloze" style="width:auto" ${ok ? "" : "disabled"} title="${ok ? "" : "关键词命不中答案，翻面对照背诵即可"}">${uiIcon("puzzle")} 填空默写这道题</button>${ok ? "" : `<div class="btn-why">${uiIcon("puzzle")} 关键词命不中答案，填空出不了——翻面对照背诵即可</div>`}</div>`;
        })() : ""}
        <div class="modal-actions" style="padding:0 16px;gap:10px">
          <button class="btn-secondary" id="card-forgot" style="flex:1">${uiIcon("sad")} 忘了</button>
          <button class="btn-primary" id="card-ok" style="flex:1">${uiIcon("happy")} 记得</button>
        </div>
      ` : `<div style="padding:0 16px;font-size:calc(12px*var(--fz,1));color:var(--theme-text-secondary)">先在心里默念答案，再翻面对照</div>`}
      `}
    </div>
  `;

  // v3.44.0：背卡退出也要挽留（与答题页口径一致）——此前直接丢弃整轮队列、零提示
  $("#cards-exit").onclick = () => showQuitGuard({
    body: `本轮还有 ${s.queue.length} 张没背完，离开将丢弃本轮进度（已背的卡已按遗忘曲线排期）。`,
    onLeave: () => { App.cardSession = null; App.currentView = "cards"; renderTabbar(); renderHeader(); renderMain(); cardsSwipeUnbind(); }
  });

  if (spelling) {
    cardsBindSpell(main, s, card, cid);
  } else {
    cardsBindFlip(main, s, card, cid);
  }
  } catch (e) {
    // 渲染点自愈（v3.59.0，扩自 renderQuiz 的 v3.41.0 模式）：背卡渲染抛错时 cardSession
    // 残留 ⇒ sessionActive 恒真 ⇒ 底栏隐藏、renderMain 每次重抛同一异常 = 全局砖化。
    // 清会话态并回首页；错误原样抛出（pageerror 机制继续生效，测试不丢敏感度）。
    ErrLog.push({ t: Date.now(), type: "error", msg: "renderCards失败:" + (e && e.message || e) });
    App.cardSession = null;
    goHome();
    throw e;
  }
}