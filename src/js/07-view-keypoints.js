// ============ 高频考点速记 ============
const KEY_POINTS = {
  "15043": {
    title: "中国近现代史纲要 · 七大高频考点",
    source: "依据 2020-2026 年 12 套真题分析",
    groups: [
      { iconKey: "crossmark", name: "鸦片战争与社会性质", freq: "12/12 套", points: [
        "1840 鸦片战争 → 中国开始沦为半殖民地半封建社会",
        "近代主要矛盾：帝国主义与中华民族、封建主义与人民大众",
        "反侵略失败：根本原因=社会制度腐败；重要原因=经济技术落后",
        "条约链：《南京条约》1842 → 《望厦条约》1844(美) → 《马关条约》1895(割台湾) → 《辛丑条约》1901"
      ]},
      { iconKey: "newlearn", name: "太平天国", freq: "9/12 套", points: [
        "1851 金田起义（爆发标志）→ 1853 定都天京 → 1856 天京事变（由盛转衰）→ 1864 失败",
        "《天朝田亩制度》：废除封建土地所有制，最能体现社会理想",
        "《资政新篇》（洪仁玕）：第一个发展资本主义的方案",
        "失败根本原因：农民阶级局限性，缺乏先进阶级领导"
      ]},
      { iconKey: "streak", name: "辛亥革命", freq: "12/12 套", points: [
        "1894 兴中会（檀香山·第一个革命团体）→ 1905 同盟会（第一个全国性政党，机关报《民报》）",
        "三民主义：民族（驱除鞑虏恢复中华）、民权（创立民国）、民生（平均地权）",
        "1911.4 黄花岗起义 → 1911.10.10 武昌起义 → 1912 中华民国成立",
        "失败原因：没有彻底反帝反封建纲领、没有发动群众、没有坚强革命政党"
      ]},
      { iconKey: "flag", name: "中共成立与新民主主义革命", freq: "10/12 套", points: [
        "1921.7 一大（成立）→ 1922 二大（首提反帝反封建纲领）",
        "1927 八七会议（土地革命+武装反抗总方针，枪杆子里面出政权）→ 南昌起义 8.1（第一枪）",
        "1930.1《星星之火，可以燎原》以乡村为中心 → 农村包围城市理论",
        "1935.1 遵义会议（生死攸关转折点）→ 1936.10 三大主力会宁会师（长征胜利）"
      ]},
      { iconKey: "shield", name: "抗日战争", freq: "12/12 套", points: [
        "1931 九一八（局部侵华）→ 1937.7.7 七七事变（全面侵华/全民族抗战开始）",
        "1937.9 平型关大捷（首次重大胜利）→ 1938 台儿庄大捷（正面战场最大胜利）",
        "1938.10 广州武汉失守 → 进入战略相持阶段",
        "《论持久战》：战略防御→相持→反攻；胜利根本原因：全民族抗战（抗日民族统一战线）"
      ]},
      { iconKey: "storage", name: "社会主义改造", freq: "10/12 套", points: [
        "1949 新中国成立 → 进入新民主主义社会（不是社会主义社会）",
        "1953-1957 一五计划：优先发展重工业",
        "三大改造：农业互助组→初级社→高级社；资本主义工商业和平赎买（国家资本主义）",
        "1956 底三大改造完成 → 进入社会主义社会（初级阶段）"
      ]},
      { iconKey: "rocket", name: "改革开放与新时代", freq: "12/12 套", points: [
        "1978.12 十一届三中全会：工作重心转移+改革开放（伟大转折）",
        "1981 十一届六中全会《历史决议》：拨乱反正完成",
        "1987 十三大（三步走）→ 1992 十四大（市场经济体制目标）→ 2001 加入 WTO",
        "2012 十八大（新时代开启）→ 2017 十九大（主要矛盾转化·新思想写入党章）"
      ]}
    ]
  },
  "15044": {
    title: "马克思主义基本原理 · 三大高频考点",
    source: "依据 2020-2026 年 10 套真题分析",
    groups: [
      { iconKey: "compass", name: "唯物论与辩证法（占分 ~45%）", freq: "10/10 套", points: [
        "物质唯一特性=客观实在性；运动是物质的存在方式；时空=持续性+广延性",
        "意识：内容客观、形式主观；能动作用最突出表现=指导实践改造世界",
        "辩证法两大总特征：联系（普遍/客观/多样）+发展（前进性与曲折性统一）",
        "三大规律：对立统一（动力源泉·实质核心）、质量互变（形式状态）、否定之否定（方向道路）",
        "矛盾分析：普遍性（共性）与特殊性（个性）辩证关系是精髓"
      ]},
      { iconKey: "diag", name: "认识论与唯物史观", freq: "10/10 套", points: [
        "实践三特点：客观物质性、自觉能动性、社会历史性；三形式：生产实践、处理社会关系、科学实验",
        "实践决定认识：来源、动力、目的、检验真理唯一标准",
        "感性认识（感觉知觉表象）→ 理性认识（概念判断推理）；真理=客观性+具体性",
        "历史观基本问题：社会存在与社会意识的关系 → 划分唯物史观/唯心史观",
        "生产力决定生产关系；经济基础决定上层建筑；人民群众是历史创造者"
      ]},
      { iconKey: "diamond", name: "政治经济学 + 科社（占分 ~55%）", freq: "10/10 套", points: [
        "商品二因素：使用价值（自然属性）+价值（社会属性）；劳动二重性：具体劳动+抽象劳动（理解政经的枢纽）",
        "货币基本职能：价值尺度+流通手段（最先 two）；商品经济=商品生产+商品交换",
        "剩余价值：绝对（延长工作日）+相对（缩短必要劳动时间）；来源=雇佣工人剩余劳动（可变资本）",
        "垄断：自由竞争→生产集中→垄断；垄断利润不创造价值只转移价值",
        "经济危机实质=生产相对过剩，根源=资本主义基本矛盾（生产社会化vs生产资料私人占有）",
        "科社：巴黎公社（第一次尝试）；最高理想=共产主义；政党原则=民主集中制"
      ]}
    ]
  },
  "15040": {
    title: "习近平新时代中国特色社会主义思想概论 · 八大高频考点",
    source: "依据章节练习与预测试卷分析",
    groups: [
      { iconKey: "school", name: "历史地位与核心内容", freq: "几乎每套", points: [
        "历史地位：马克思主义中国化时代化新的飞跃 · 当代中国马克思主义 · 二十一世纪马克思主义",
        "十九大写入党章；核心内容=八个明确（理论层面）+十四个坚持（行动纲领层面）",
        "十九届六中全会两个确立：确立习近平同志党中央的核心、全党的核心地位；确立习近平新时代中国特色社会主义思想的指导地位",
        "世界观方法论=六个必须坚持（人民至上、自信自立、守正创新、问题导向、系统观念、胸怀天下）"
      ]},
      { iconKey: "scales", name: "社会主要矛盾（必考）", freq: "几乎每套", points: [
        "新时代主要矛盾：人民日益增长的美好生活需要和不平衡不充分的发展之间的矛盾",
        "旧表述：物质文化需要 vs 落后的社会生产（已转化，注意区分）",
        "变的是主要矛盾，不变的是：基本国情（初级阶段）、国际地位（最大发展中国家）",
        "解决根本途径：发展（全面深化改革，解放和发展生产力）"
      ]},
      { iconKey: "sparkle", name: "新发展理念", freq: "高频", points: [
        "创新—第一动力（核心地位）；协调—内在要求；绿色—必要条件（永续发展）；开放—必由之路（繁荣发展）；共享—本质要求",
        "五个定位一一对应是单选高频：动力/要求/条件/道路/要求 勿混",
        "高质量发展是全面建设社会主义现代化国家的首要任务；新质生产力核心=科技创新"
      ]},
      { iconKey: "map", name: "总体布局与战略布局", freq: "高频", points: [
        "五位一体：经济、政治、文化、社会、生态文明建设",
        "四个全面：全面建设社会主义现代化国家（战略目标）+全面深化改革+全面依法治国+全面从严治党",
        "全面深化改革总目标：完善和发展中国特色社会主义制度、推进国家治理体系和治理能力现代化"
      ]},
      { iconKey: "countdown", name: "中国梦与两个一百年", freq: "高频", points: [
        "中国梦本质：国家富强、民族振兴、人民幸福",
        "建党一百年（2021）：全面建成小康社会（已实现）",
        "建国一百年（2049）：建成社会主义现代化强国",
        "两步走：2035 基本实现社会主义现代化 → 2050 建成强国",
        "实现路径：中国道路（中国特色社会主义道路）、中国精神、中国力量"
      ]},
      { iconKey: "vote", name: "政治建设", freq: "中频", points: [
        "根本政治制度：人民代表大会制度（本质特征：人民当家作主）",
        "基本政治制度：多党合作政治协商（十六字方针：长期共存、互相监督、肝胆相照、荣辱与共）、民族区域自治、基层群众自治",
        "社会主义核心价值观——国家：富强民主文明和谐；社会：自由平等公正法治；个人：爱国敬业诚信友善"
      ]},
      { iconKey: "globe", name: "生态文明与国家安全", freq: "中频", points: [
        "绿水青山就是金山银山；生态文明建设是关系中华民族永续发展的根本大计",
        "双碳目标：2030 前碳达峰、2060 前碳中和",
        "总体国家安全观：以人民安全为宗旨、以政治安全为根本、以经济安全为基础",
        "一国两制：香港 1997.7.1 回归、澳门 1999.12.20 回归"
      ]},
      { iconKey: "strong", name: "党的建设与全面从严治党", freq: "中频", points: [
        "根本宗旨：全心全意为人民服务；初心使命：为中国人民谋幸福、为中华民族谋复兴",
        "党的建设总要求：根本原则=坚持党的全面领导；根本方针=党要管党全面从严治党；主线=长期执政能力建设、先进性和纯洁性建设；统领=政治建设",
        "自我革命是党跳出历史周期率的第二个答案",
        "最大危险=脱离群众；四个自我：自我净化、完善、革新、提高"
      ]}
    ]
  }
};

function renderKeyPoints() {
  const main = mainEl();
  const data = KEY_POINTS[App.currentCourse];
  if (!data) { App.currentView = "map"; renderMain(); return; }
  // 主观题按题干前缀分类：简述/简答 → 简答题，其余 → 论述题
  const essays = ESSAY_BANK[App.currentCourse] || [];
  const isShort = st => /^简(述|答)/.test(st);
  const shorts = essays.filter(x => isShort(x.stem));
  const longs = essays.filter(x => !isShort(x.stem));
  const essayCard = x => `
    <details class="essay-card">
      <summary>
        <span class="essay-type t-${isShort(x.stem) ? "short" : "essay"}">${isShort(x.stem) ? "简答" : "论述"}</span>
        <span class="essay-stem">${escapeHTML(x.stem)}</span>
        <span class="keypoint-caret">▾</span>
      </summary>
      <div class="essay-body">
        <div class="keyword-list">${(x.keywords || []).map(k => `<span class="keyword">${escapeHTML(k)}</span>`).join("")}</div>
        <ul class="keypoint-list">${String(x.answer || "").split(/\n+/).filter(Boolean).map(p => `<li>${escapeHTML(p)}</li>`).join("")}</ul>
      </div>
    </details>`;
  main.innerHTML = `
    <div class="keypoints-view">
      <div class="view-header">
        <h1 class="view-title zk-display">${uiIcon("keypoints")} 高频考点速记</h1>
        <p class="view-subtitle">${data.title} · ${data.source}</p>
        <button class="btn-secondary" id="kp-back" style="margin-top:10px">← 返回首页</button>
      </div>
      <div class="feature-row" style="padding-bottom:12px">
        <button class="feature-chip" id="onepager-btn" style="flex:1;background:rgba(var(--theme-accent-rgb),.1);border-color:var(--theme-accent);color:var(--theme-accent-deep)"><span class="chip-top">${uiIcon("print")} 考前一页纸</span><span class="chip-sub">可打印随身背</span></button>
        <button class="feature-chip" id="tplbook-btn" style="flex:1;background:rgba(var(--theme-accent-rgb),.1);border-color:var(--theme-accent);color:var(--theme-accent-deep)"><span class="chip-top">${uiIcon("book")} 答题模板</span><span class="chip-sub">三科主观题</span></button>
      </div>
      ${data.groups.map((g, gi) => `
        <details class="keypoint-card" ${gi === 0 ? "open" : ""}>
          <summary class="keypoint-head">
            <span class="keypoint-emoji">${uiIcon(g.iconKey)}</span>
            <span class="keypoint-name">${escapeHTML(g.name)}</span>
            <span class="keypoint-freq">${uiIcon("streak")} ${g.freq}</span>
            <span class="keypoint-caret">▾</span>
          </summary>
          <ul class="keypoint-list">
            ${g.points.map(p => `<li>${escapeHTML(p)}</li>`).join("")}
          </ul>
        </details>
      `).join("")}
      <h2 class="kp-section-title">${uiIcon("pencil")} 高频简答与论述（${essays.length} 道）</h2>
      ${shorts.length ? `<p class="kp-group-label">简答题 · ${shorts.length} 道</p>` : ""}
      ${shorts.map(essayCard).join("")}
      ${longs.length ? `<p class="kp-group-label">论述题 · ${longs.length} 道</p>` : ""}
      ${longs.map(essayCard).join("")}
      <div style="height:16px"></div>
    </div>
  `;
  $("#onepager-btn").onclick = () => { App.currentView = "onepager"; renderMain(); };
  $("#tplbook-btn").onclick = () => { App.currentView = "tplbook"; renderMain(); };
  // v3.44.0：二级视图必须自带返回入口——此前页面内没有任何返回控件，只能盲猜点底栏
  const kpBack = $("#kp-back");
  if (kpBack) kpBack.onclick = () => { App.currentView = "map"; renderTabbar(); renderHeader(); renderMain(); };
}

// 答题模板阅读（v3.39.0 tpl- 前缀）：三科主观题答题模板（templates-book.js 数据，源 md 在各课程教材整理，改 md 后重跑 scripts/build-templates-book.js）
function mdLite(md) {
  const esc = escapeHTML(md).split('\n');
  const inline = s => s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  const out = [];
  let i = 0;
  while (i < esc.length) {
    const L = esc[i];
    if (/^\|/.test(L)) {
      const rows = [];
      while (i < esc.length && /^\|/.test(esc[i])) { rows.push(esc[i]); i++; }
      let html = '<table>';
      rows.forEach((r, ri) => {
        if (/^\|[\s:|-]+\|$/.test(r)) return;
        const cells = r.replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
        const tag = ri === 0 ? 'th' : 'td';
        html += '<tr>' + cells.map(c => '<' + tag + '>' + c + '</' + tag + '>').join('') + '</tr>';
      });
      out.push(html + '</table>');
      continue;
    }
    if (/^#{1,4}\s/.test(L)) {
      const lv = Math.min(L.match(/^#+/)[0].length + 1, 6);
      out.push('<h' + lv + '>' + inline(L.replace(/^#+\s*/, '')) + '</h' + lv + '>');
      i++; continue;
    }
    if (/^---+$/.test(L)) { out.push('<hr>'); i++; continue; }
    if (/^>\s?/.test(L)) {
      const bq = [];
      while (i < esc.length && /^>\s?/.test(esc[i])) { bq.push(esc[i].replace(/^>\s?/, '')); i++; }
      out.push('<blockquote>' + bq.map(x => inline(x)).join('<br>') + '</blockquote>');
      continue;
    }
    if (!L.trim()) { i++; continue; }
    const para = [];
    while (i < esc.length && esc[i].trim() && !/^(#{1,4}\s|\||---+$|>\s?)/.test(esc[i])) { para.push(inline(esc[i])); i++; }
    out.push('<p>' + para.join('<br>') + '</p>');
  }
  return out.join('\n');
}

// 答题模板视图：三科切换阅读（数据来自 templates-book.js，源 md 在各课程教材整理目录）
function renderTplBook() {
  const main = mainEl();
  const book = window.TEMPLATE_BOOK || {};
  if (!App.tplCourse || !book[App.tplCourse]) App.tplCourse = (book[App.currentCourse] ? App.currentCourse : Object.keys(book)[0]);
  const entry = book[App.tplCourse];
  if (!entry) {   // templates-book.js 未加载（异常部署：单拷 index.html 缺伴生文件）——给出口不给白屏
    main.innerHTML = `
      <div class="view-header">
        <h1 class="view-title zk-display">${uiIcon("book")} 答题模板</h1>
        <p class="view-subtitle">模板文件没一起拷过来——请把 index.html 与 templates-book.js 放在同一文件夹后重新打开</p>
      </div>
      <div class="tplbook"><p style="padding:16px 4px;color:var(--theme-text-secondary)">请从完整项目目录打开应用，或改用手机单文件版（题库与模板已内联）。</p></div>
    `;
    return;
  }
  const names = { "15043": "史纲", "15044": "马原", "15040": "习概" };
  const tabs = ["15043", "15044", "15040"].map(c =>
    `<button class="tpl-tab ${c === App.tplCourse ? "active" : ""}" data-tplcid="${c}">${c === App.tplCourse ? "✓ " : ""}${names[c]}</button>`).join("");
  main.innerHTML = `
    <div class="view-header">
      <h1 class="view-title zk-display">${uiIcon("book")} 答题模板</h1>
      <p class="view-subtitle">${entry.title} · 更新 ${entry.updated}</p>
      <button class="btn-secondary" id="tpl-back" style="margin-top:10px">← 返回考点页</button>
    </div>
    <div class="tplbook">
      <div class="tpl-tabs">${tabs}</div>
      <div class="tpl-body">${mdLite(entry.md)}</div>
    </div>
  `;
  $all(".tpl-tab", main).forEach(btn => {
    btn.onclick = () => { App.tplCourse = btn.dataset.tplcid; renderTplBook(); };
  });
  // v3.44.0：模板页自带返回入口（回考点页）——此前除三科切换外无任何返回控件
  const tplBack = $("#tpl-back");
  if (tplBack) tplBack.onclick = () => { App.currentView = "keypoints"; renderTabbar(); renderHeader(); renderMain(); };
}

// 考前一页纸的考试日期（v3.108.0）：**与个人页「当前考期」完全同源**，不另造一套口径。
//   优先级与 examDaysLeft() 逐字一致：window.EXAM_DAY（测试覆盖）> Store.data.user.examDay
//   （激活考期的单向镜像）> EXAM_DAY 常量。
// ⚠️ 此前此处**硬编码**「2026年10月24-25日」⇒ 考期翻转到 2027-04 后，印在纸上的仍是旧日期（误导）。
// ⚠️ 日期非法（如月份 13）时返回空串 ⇒ 副标题**不印日期**（宁缺勿错，别印一个假日期）。
function onePagerExamDateText() {
  const d = (typeof window !== "undefined" && window.EXAM_DAY)
    || (Store.data && Store.data.user && Store.data.user.examDay)
    || EXAM_DAY;
  const y = d[0], m = d[1], dd = d[2];
  if (!(m >= 1 && m <= 12) || !(dd >= 1 && dd <= 31)) return "";
  return y + "年" + m + "月" + dd + "日";
}

// 考前一页纸：高频考点 + 主观骨架的紧凑打印视图（考场无手机，最后的武器是纸）
function renderOnePager() {
  const main = mainEl();
  const cid = App.currentCourse;
  const kp = KEY_POINTS[cid];
  const essays = ESSAY_BANK[cid] || [];
  main.innerHTML = `
    <div class="onepager">
      <div class="op-toolbar">
        <button class="btn-primary" id="op-print">${uiIcon("print")} 打印 / 存 PDF</button>
        <button class="btn-secondary" id="op-back">← 返回考点页</button>
      </div>
      <h1 class="op-title">${COURSES[cid].name} · 考前一页纸</h1>
      <p class="op-sub">${onePagerExamDateText() ? onePagerExamDateText() + " · " : ""}高频考点 + 主观骨架 · 建议双面打印，考前一天只看这张纸</p>
      <h2 class="op-h">一、高频考点</h2>
      <div class="op-cols">
        ${(kp?.groups || []).map(g => `
          <div class="op-group">
            <p class="op-gname">${uiIcon(g.iconKey)} ${escapeHTML(g.name)} <span class="op-freq">${uiIcon("streak")}${g.freq}</span></p>
            <ul class="op-list">${g.points.map(p => `<li>${escapeHTML(p)}</li>`).join("")}</ul>
          </div>`).join("")}
      </div>
      <h2 class="op-h">二、主观题骨架（${essays.length} 道）</h2>
      <div class="op-cols">
        ${essays.map((e, i) => `
          <div class="op-essay">
            <p class="op-q">${i + 1}. ${escapeHTML(e.stem)}</p>
            <div class="op-a">${escapeHTML(e.answer).replace(/\n/g, "<br>")}</div>
          </div>`).join("")}
      </div>
    </div>
  `;
  $("#op-print").onclick = () => window.print();
  $("#op-back").onclick = () => { App.currentView = "keypoints"; renderMain(); };
}
