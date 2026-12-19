// ============ v3.82.0：考期管理（多考期并存）============
// 独立成文件的原因：个人页视图文件（18-profile-views.js）已近 27 KB，
//   考期管理是**独立的功能域**（多考期增删切换 + 新增），单开一段更便于按域维护。
//
// 语义（与数据模型一致）：
//   · **考期挂在用户目标上**（可同时备考自考与考研），不挂在科目上。
//   · 答题记录仍**按科目存**（progress / wrongBook / nodeStats）⇒ 跨考期共享，
//     切考期、删考期都不动任何学习数据。
//   · 考期只决定「倒计时 / 每日配额 / 今日任务 / 风险卡 / 归档」跟随哪一个。
//   · user.examDay 是激活考期的**镜像字段**（老读点零改动），由 Store 单向同步。

// 考期列表（每条：体系 / 名称 / 日期 / 科目 / 倒计时 + 切换·改名·归档·删除）
function profileTracksHtml() {
  const tracks = Store.getTracks();
  const active = Store.getActiveTrack();
  const rows = tracks.map(t => {
    const kd = EXAM_KINDS[t.kind] || { shortName: t.kind, iconKey: "pin" };
    const on = !!(active && active.id === t.id);
    const day = Array.isArray(t.examDay) && t.examDay.length === 3
      ? t.examDay[0] + "-" + String(t.examDay[1]).padStart(2, "0") + "-" + String(t.examDay[2]).padStart(2, "0")
      : "默认考期（" + EXAM_DAY[0] + "-" + String(EXAM_DAY[1]).padStart(2, "0") + "-" + String(EXAM_DAY[2]).padStart(2, "0") + "）";
    const courses = (t.courses || []).map(c => (COURSES[c] || {}).name || c).join("·") || "—";
    const left = trackDaysLeft(t);
    const leftTxt = left > 0 ? "距考 " + left + " 天" : left === 0 ? "今天考试" : "已考完";
    return '<div class="theme-switcher" data-track-row="' + t.id + '" style="align-items:center;gap:8px;margin-top:8px">'
      + '<span style="flex:1;text-align:left">' + uiIcon(kd.iconKey) + " <b>" + escapeHTML(t.label || "") + "</b> · " + day + " · " + escapeHTML(courses)
      + (t.archived ? " · 已归档" : "") + (on ? " · <b>当前考期</b>" : "")
      + '<br><span class="quota-sub">' + leftTxt + "</span></span>"
      + (on ? "" : '<button class="btn-secondary" data-track-act="switch">切换</button>')
      + '<button class="btn-secondary" data-track-act="rename">改名</button>'
      + '<button class="btn-secondary" data-track-act="archive">' + (t.archived ? "取消归档" : "归档") + "</button>"
      + (tracks.length > 1 ? '<button class="btn-danger" data-track-act="remove">删除</button>' : "")
      + "</div>";
  }).join("");
  // 新增考期：按体系列出**已公告考期**（一键添加）+ 自定义日期（复制当前考期）
  const addBtns = Object.keys(EXAM_KINDS).map(k => {
    const kd = EXAM_KINDS[k];
    const seasons = EXAM_SEASONS[k] || [];
    return '<div style="margin-top:8px"><span class="quota-sub">' + uiIcon(kd.iconKey) + " " + kd.name + "</span>"
      + seasons.map(s => '<button class="btn-secondary" data-track-add-kind="' + k + '" data-track-add-season="' + s.id
        + '" style="margin:4px 6px 0 0">+ ' + s.label + "</button>").join("")
      + "</div>";
  }).join("");
  return '<div id="track-list" style="margin-top:8px">' + rows + "</div>"
    + '<div id="track-add" style="margin-top:10px">'
    + '<div class="quota-sub">新增考期（已公告考期一键添加）：</div>' + addBtns
    + '<button class="btn-secondary" id="track-copy" style="margin-top:8px">复制当前考期（自定义日期）</button>'
    + "</div>";
}

// 事件挂载（与视图实现同文件，避免逻辑与模板分家）
function profileBindTracks() {
  const list = $("#track-list");
  if (!list) return;
  list.querySelectorAll("[data-track-row]").forEach(row => {
    const id = row.getAttribute("data-track-row");
    row.querySelectorAll("[data-track-act]").forEach(btn => {
      btn.onclick = () => {
        const act = btn.getAttribute("data-track-act");
        const t = Store.getTracks().find(x => x.id === id);
        if (!t) return;
        if (act === "switch") {
          Store.setActiveTrack(id);
          showToast("已切换到「" + t.label + "」");
        } else if (act === "rename") {
          const v = prompt("给这个考期起个名字：", t.label);
          if (v == null) return;
          if (!v.trim()) { showToast("名字不能为空"); return; }
          Store.updateTrack(id, { label: v.trim() });
        } else if (act === "archive") {
          Store.updateTrack(id, { archived: !t.archived });
          showToast(t.archived ? "已取消归档" : "已归档（不参与倒计时与配额）");
        } else if (act === "remove") {
          if (!confirm("删除考期「" + t.label + "」？\n\n只删除考期本身，答题记录、错题本与学习进度都会保留。")) return;
          Store.removeTrack(id);
          showToast("考期已删除（学习数据保留）");
        }
        renderHeader();
        renderProfile();
      };
    });
  });
  const add = $("#track-add");
  if (add) {
    add.querySelectorAll("[data-track-add-kind]").forEach(btn => {
      btn.onclick = () => {
        const kind = btn.getAttribute("data-track-add-kind");
        const sid = btn.getAttribute("data-track-add-season");
        const s = (EXAM_SEASONS[kind] || []).find(x => x.id === sid);
        if (!s) return;
        const t = Store.addTrack({
          kind: kind,
          label: EXAM_KINDS[kind].shortName + " " + s.label,
          examDay: s.examDay
        });
        showToast("已新增并切换到「" + t.label + "」");
        renderHeader();
        renderProfile();
      };
    });
  }
  const cp = $("#track-copy");
  if (cp) {
    cp.onclick = () => {
      const at = Store.getActiveTrack();
      if (!at) return;
      const v = prompt("新考期的考试日期（YYYY-MM-DD）：", profileExamDayValueHtml());
      if (v == null) return;
      const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) { showToast("日期格式应为 YYYY-MM-DD"); return; }
      const t = Store.addTrack({
        kind: at.kind,
        label: at.label + "（副本）",
        examDay: [+m[1], +m[2], +m[3]]
      });
      showToast("已新增并切换到「" + t.label + "」");
      renderHeader();
      renderProfile();
    };
  }
}
