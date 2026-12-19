// ============ 背卡视图模板片段（阶段 1-B3 · 从 renderCards 提取）============
// 拆的理由：renderCards 218 代码行是**三分支**结构（牌组列表 / 本轮背完 / 练习中），
// 每个分支的「模板」与「事件挂载」交织在一起 ⇒ 读一个分支要通读整个函数。
// 提取后：每个分支 = 一个模板函数 + 一段挂载代码，各自独立可读。
// ⚠️ 纪律：模板内容**逐字不动**（A/B 装置 cards-* 两视图逐字比对为准入判据）。

// 牌组列表：标题 + 模式切换 + 牌组行 + 说明
// v3.111.0（D2）：牌组行属于**当前科目** ⇒ 挂 data-theme（该科的 theme），
//   行内 --theme-primary 即该科目色 ⇒ 左缘色条与计数徽章跟着科目走（零新增色值）。
function cardDeckListHtml(decks, cid) {
  const dueOf = (cards, ns) => cards.filter(c => Store.cardIsDue(Store.cardState(ns, c.f))).length;
  const masteredOf = (cards, ns) => cards.filter(c => { const st = Store.cardState(ns, c.f); return st && st.graduated === true; }).length;
  return `
      <div class="keypoints-view">
        <div class="view-header">
          <h1 class="view-title zk-display">${uiIcon("cards")} 背卡</h1>
          <p class="view-subtitle">主动回忆式背诵 · 遗忘曲线排期 · 答对升级答错重来</p>
        </div>
        <div class="feature-row">
          <button class="feature-chip" id="cards-mode-toggle">模式：${App.cardMode === "spell" ? uiIcon("typeface") + " 拼字（选字拼答案）" : uiIcon("book") + " 翻面对照"}</button>
        </div>
        ${decks.map(d => {
          const due = dueOf(d.cards, d.ns), mastered = masteredOf(d.cards, d.ns);
          return `
          <div class="deck-row" data-deck="${d.id}" data-theme="${COURSES[cid].theme}">
            <div class="deck-icon">${uiIcon(d.icon)}</div>
            <div class="deck-info">
              <p class="deck-name">${escapeHTML(d.name)}</p>
              <p class="deck-meta">${escapeHTML(d.desc)}${mastered ? ` · 已掌握 ${mastered}` : ""}</p>
            </div>
            <div class="deck-count">${due < d.cards.length ? `到期 ${due}` : `全部 ${d.cards.length}`}</div>
          </div>`;
        }).join("")}
        <div style="padding:0 16px;font-size:calc(12px*var(--fz,1));color:var(--theme-text-secondary)">
          只默认练习"到期"的卡（新卡即刻到期）；答对间隔由遗忘曲线自动拉长，稳定保持 21 天即毕业。想全量过一遍时，到期清空后再点牌组即可。
        </div>
        <div style="height:16px"></div>
      </div>
    `;
}

// 本轮背完：结算页 + 返回首页 / 再来一轮 / 换牌组
function cardFinishedHtml(s) {
  return `
      <div class="keypoints-view">
        <div class="view-header">
          <h1 class="view-title zk-display">${uiIcon("celebrate")} 本轮背完！</h1>
          <p class="view-subtitle">记得 ${s.ok} 张 · 忘了 ${s.forgot} 张（已按遗忘曲线排期）</p>
        </div>
        <div class="modal-actions" style="padding:0 16px;gap:8px">
          <button class="btn-secondary" id="cards-home" style="flex:1">${uiIcon("home")} 返回首页</button>
          <button class="btn-primary" id="cards-again" style="flex:1">再来一轮</button>
        </div>
        <div style="padding:10px 16px 0;text-align:center">
          <button class="exam-exit" id="cards-redeck">换牌组</button>
        </div>
      </div>
    `;
}