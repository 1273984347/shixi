
/* ============================================================
 * 时习（shixi）—  单文件实现（学而时习之）
 * ============================================================ */

// ============ 课程常量 ============
const COURSES = {
  "15043": { name: "史纲", fullName: "中国近现代史纲要", theme: "shigang", iconKey: "globe" },   /* v4.2.0：emoji 字段退役；iconKey = **小尺寸位**（科目条 13px）用的简洁语义图标 */
  "15044": { name: "马原", fullName: "马克思主义基本原理", theme: "mayuan", iconKey: "scales" },   /* v4.2.0：emoji 字段退役；iconKey = 小尺寸位语义图标 */
  "15040": { name: "习概", fullName: "习近平新时代中国特色社会主义思想概论", theme: "xigai", iconKey: "flag" },   /* v4.2.0：emoji 字段退役；iconKey = 小尺寸位语义图标 */
  /* v3.82.0：接入考研体系（全国范围的自考 + 考研多体系）。emoji 与既有三门零撞车。 */
  "101": { name: "思政", fullName: "思想政治理论", theme: "sizheng", iconKey: "school" },   /* v4.2.0：emoji 字段退役；iconKey = 小尺寸位语义图标 */
  /* v3.85.0：资料型科目——808 艺术史综合（主观题带参考答案 ⇒ 可自评/默写；无选择题）。 */
  "808": { name: "艺史", fullName: "艺术史综合", theme: "yishi", iconKey: "palette" },   /* v4.2.0：emoji 字段退役；iconKey = 小尺寸位语义图标 */
  /* v3.97.0：00504 艺术概论（资料型科目，与 808 同构：源在资料仓，客观题答案在文末答案区）。
     客观题 = 单选 / 多选 / 填空选词；主观题 = 简答 / 论述。emoji 与既有科目零撞车。 */
  "00504": { name: "艺概", fullName: "艺术概论", theme: "yigai", iconKey: "typeface" },   /* v4.2.0：emoji 字段退役；iconKey = 小尺寸位语义图标 */
  /* 201：freeUnlock —— 知识点树**不按顺序解锁**。考研英语的模块之间没有"先修"关系
     （完形与阅读是并列题型，不是章节先后）⇒ 若沿用三门自考的顺序解锁链，
     「阅读理解 Part A」会被前面的「完形填空」锁住 ⇒ 主入口题型点不开。 */
  "201": { name: "英一", fullName: "英语（一）", theme: "yingyu", iconKey: "paperclip", freeUnlock: true }   /* v4.2.0：emoji 字段退役；iconKey = 小尺寸位语义图标 */
};
const COURSE_ORDER = ["15043", "15044", "15040", "808", "00504", "101", "201"];

// ============ 考试体系（v3.82.0）============
// 「体系」= 时间轴上的目标类型：自考一年两考期、考研一年一考期。
// ⚠️ 体系元信息在应用侧（本文件）与 Node 侧（lib/paths.js 的 EXAM_KINDS）**各存一份**，
//    由 tests/course-registry-test.js 双向断言钉死（cid 集合 + kind + 考期一致）。
const EXAM_KINDS = {
  selfexam: { id: "selfexam", name: "自学考试", shortName: "自考", iconKey: "school", courses: ["15043", "15044", "15040", "808", "00504"] },
  postgrad: { id: "postgrad", name: "全国硕士研究生招生考试", shortName: "考研", iconKey: "graduation", courses: ["101", "201"] }
};

// 已公告的考期事实（人类月份 [y,m,d]）——「考期管理」一键建考期用。
// ⚠️ 不是硬约束：个别省份可能因节假日微调 ⇒ 用户可在个人页改考期（用户设置优先）。
//   自考 2027 上半年 4/10–4/11（重庆市教育考试院 + 新疆教育考试院 + 教育部统一安排）
//   自考 2027 下半年 10/23–10/24（新疆教育考试院 2026-11-02）
//   考研 2027 届初试 12/19–12/20（教育部 2026-11-13）
// v3.110.0（D 档 · 学科图标）：课程标识从 emoji 换成**插画图标**。
//   ⚠️ 用 COURSE_ICONS 的 data URI 而非文件路径：手机单文件版的内联只覆盖源码里的字面量路径，
//   而图标是**运行时**插入 DOM 的（切科目就换图标）⇒ 留路径在手机端必然破图。
function courseIconHtml(cid, cls) {
  const uri = (typeof COURSE_ICONS !== "undefined") ? COURSE_ICONS[cid] : "";
  if (!uri) return "";
  return '<img class="course-icon ' + (cls || "") + '" src="' + uri + '" alt="" width="128" height="128" decoding="async">';
}

const EXAM_SEASONS = {
  selfexam: [
    { id: "2027-04", label: "2027年4月", examDay: [2027, 4, 10] },
    { id: "2027-10", label: "2027年10月", examDay: [2027, 10, 23] }
  ],
  postgrad: [
    { id: "2026-12", label: "2026年12月（2027届初试）", examDay: [2026, 12, 19] }
  ]
};

// ============ 知识点章节定义 ============
const KNOWLEDGE_TREE = {
  "15043": [
    { id: "opium-war", name: "鸦片战争与近代开端", iconKey: "seq", tags: ["鸦片战争", "南京条约", "半殖民地", "中英战争"] },
    { id: "taiping", name: "太平天国农民运动", iconKey: "seq", tags: ["太平天国", "洪秀全", "天朝田亩", "资政新篇"] },
    { id: "westernization", name: "洋务运动", iconKey: "seq", tags: ["洋务运动", "曾国藩", "李鸿章", "中体西用"] },
    { id: "wuxu", name: "戊戌变法", iconKey: "seq", tags: ["戊戌变法", "康有为", "梁启超", "光绪"] },
    { id: "xinhai", name: "辛亥革命", iconKey: "seq", tags: ["辛亥革命", "孙中山", "中华民国", "临时大总统"] },
    { id: "mayfourth", name: "新文化运动与五四运动", iconKey: "seq", tags: ["五四运动", "新文化", "新青年", "德先生赛先生"] },
    { id: "cpc-found", name: "中国共产党成立", iconKey: "seq", tags: ["中共一大", "建党", "李大钊", "陈独秀"] },
    { id: "anti-war", name: "抗日战争", iconKey: "seq", tags: ["七七事变", "抗战", "论持久战", "统一战线"] },
    { id: "liberation", name: "解放战争", iconKey: "seq", tags: ["解放战争", "三大战役", "渡江", "重庆谈判"] },
    { id: "prc-found", name: "新中国成立", iconKey: "seq", tags: ["开国大典", "中华人民共和国", "1949"] },
    { id: "reform", name: "改革开放", iconKey: "seq", tags: ["改革开放", "十一届三中全会", "邓小平", "深圳"] },
    { id: "review", name: "综合章节练习", iconKey: "q-review", tags: ["综合", "全章节", "混合知识点"] }
  ],
  "15044": [
    { id: "basic-problem", name: "哲学基本问题", iconKey: "seq", tags: ["哲学基本问题", "思维存在", "唯物主义", "唯心主义"] },
    { id: "materialism", name: "唯物论", iconKey: "seq", tags: ["物质", "意识", "实践", "客观实在"] },
    { id: "dialectics", name: "辩证法", iconKey: "seq", tags: ["联系", "发展", "矛盾", "对立统一"] },
    { id: "epistemology", name: "认识论", iconKey: "seq", tags: ["认识", "真理", "感性理性", "实践"] },
    { id: "history-materialism", name: "唯物史观", iconKey: "seq", tags: ["生产力", "生产关系", "经济基础", "上层建筑"] },
    { id: "commodity", name: "商品与货币", iconKey: "seq", tags: ["商品", "价值", "货币", "劳动"] },
    { id: "surplus", name: "剩余价值", iconKey: "seq", tags: ["剩余价值", "雇佣劳动", "绝对剩余", "相对剩余"] },
    { id: "accumulation", name: "资本积累", iconKey: "seq", tags: ["资本积累", "扩大再生产", "资本有机构成"] },
    { id: "monopoly", name: "垄断资本主义", iconKey: "seq", tags: ["垄断", "帝国主义", "金融资本", "垄断利润"] },
    { id: "socialism", name: "社会主义与共产主义", iconKey: "seq", tags: ["社会主义", "共产主义", "革命", "无产阶级"] },
    { id: "review", name: "综合章节练习", iconKey: "q-review", tags: ["综合", "全章节", "混合知识点"] }
  ],
  "15040": [
    { id: "new-era", name: "新时代社会主要矛盾", iconKey: "seq", tags: ["新时代", "社会主要矛盾", "不平衡", "美好生活"] },
    { id: "new-thought", name: "习近平新时代中国特色社会主义思想", iconKey: "seq", tags: ["习近平新时代中国特色社会主义思想", "八个明确", "十四个坚持"] },
    { id: "five-in-one", name: "五位一体总体布局", iconKey: "seq", tags: ["五位一体", "经济", "政治", "文化", "社会", "生态"] },
    { id: "four-comprehensive", name: "四个全面战略布局", iconKey: "seq", tags: ["四个全面", "全面小康", "深化改革", "依法治国"] },
    { id: "military", name: "国防和军队建设", iconKey: "seq", tags: ["国防", "军队", "强军", "军民融合"] },
    { id: "foreign", name: "大国外交", iconKey: "seq", tags: ["大国外交", "人类命运共同体", "一带一路", "和平发展"] },
    { id: "party-building", name: "党的建设", iconKey: "seq", tags: ["党的建设", "从严治党", "执政能力", "先进性"] },
    { id: "review", name: "综合章节练习", iconKey: "q-review", tags: ["综合", "全章节", "混合知识点"] }
  ],
  /* v3.82.0：考研思想政治理论。⚠️ 节点 id / name / emoji / tags 与 data/node-map.json 的
     courses["101"] **逐字一致且同序**（parse-bank-test 的「节点 id 单点源一致」断言会当场比对），
     顺序 = 词表匹配优先级，改动须两边同步。 */
  "101": [
    { id: "shi-zheng", name: "形势与政策及当代世界经济与政治", iconKey: "seq", tags: ["形势与政策","当代世界经济与政治","时政","一带一路","人类命运共同体"] },
    { id: "mao-zhong-te", name: "毛泽东思想和中国特色社会主义理论体系概论", iconKey: "seq", tags: ["毛泽东思想","中国特色社会主义理论体系","习近平新时代思想","改革开放","社会主义初级阶段"] },
    { id: "si-xiu-fazhi", name: "思想道德与法治", iconKey: "seq", tags: ["理想信念","人生观与人生价值","中国精神","社会主义核心价值观","思想道德","法治"] },
    { id: "shi-gang", name: "中国近现代史纲要", iconKey: "seq", tags: ["旧民主主义革命","新民主主义革命","社会主义革命和建设","改革开放","近代史脉络"] },
    { id: "ma-yuan", name: "马克思主义基本原理概论", iconKey: "seq", tags: ["马克思主义哲学","政治经济学","科学社会主义","唯物论","辩证法","认识论","唯物史观"] },
    { id: "review", name: "综合复习", iconKey: "q-review", tags: ["综合","跨模块","未归类"] }
  ],
  /* v3.85.0：808 艺术史综合（资料型科目，只有主观题）。
     ⚠️ 节点 id / name / emoji / tags 与 data/node-map.json 的 courses["808"] **逐字一致且同序**
     （parse-bank-test 的「节点 id 单点源一致」断言会当场比对）。 */
  "808": [
    /* v3.96.0：**单选题**节点前移到树首 —— 单选是入门题型，若排在主观题节点之后，
       用户要完成 10 个主观题节点才能解锁（顺序解锁链）⇒ 入口体验很差。
       ⚠️ 节点 id / name / emoji / tags 与 data/node-map.json 的 courses["808"] **逐字一致且同序**
       （parse-bank-test 的「节点 id 单点源一致」断言会当场比对）。
       单选词表（singleKeywords）只在 data/node-map.json 里（镜像不含词表，与既有节点同口径）。 */
    { id: "single-cn-art", name: "中国美术史 · 单选", iconKey: "q-single", tags: ["中国美术史","单选"] },
    { id: "single-western-art", name: "西方美术史 · 单选", iconKey: "q-single", tags: ["西方美术史","单选"] },
    { id: "single-aesthetics", name: "中西美学史 · 单选", iconKey: "q-single", tags: ["美学史","单选"] },
    { id: "cn-art-history-terms", name: "中国美术史 · 名词解释", iconKey: "q-cloze", tags: ["中国美术史","名词解释"] },
    { id: "western-art-history-terms", name: "西方美术史 · 名词解释", iconKey: "q-cloze", tags: ["西方美术史","名词解释"] },
    { id: "cn-western-aesthetics-terms", name: "中西美学史 · 名词解释", iconKey: "q-cloze", tags: ["美学史","名词解释"] },
    { id: "cn-art-history-essays", name: "中国美术史 · 简答题", iconKey: "q-short", tags: ["中国美术史","简答题"] },
    { id: "western-art-history-essays", name: "西方美术史 · 简答题", iconKey: "q-short", tags: ["西方美术史","简答题"] },
    { id: "cn-western-aesthetics-essays", name: "中西美学史 · 简答题", iconKey: "q-short", tags: ["美学史","简答题"] },
    { id: "cn-art-history-discussions", name: "中国美术史 · 论述题", iconKey: "q-essay", tags: ["中国美术史","论述题"] },
    { id: "western-art-history-discussions", name: "西方美术史 · 论述题", iconKey: "q-essay", tags: ["西方美术史","论述题"] },
    { id: "cn-western-aesthetics-discussions", name: "中西美学史 · 论述题", iconKey: "q-essay", tags: ["美学史","论述题"] },
    { id: "mock-bank", name: "模拟卷与题库", iconKey: "q-mock", tags: ["模拟卷","题库","名词解释","简答题","论述题"] },
    { id: "review", name: "综合练习", iconKey: "q-review", tags: ["综合","未归类"] }
  ],
  /* v3.97.0：00504 艺术概论（资料型科目，与 808 同构）。
     ⚠️ 节点 id / name / emoji / tags 与 data/node-map.json 的 courses["00504"] **逐字一致且同序**
     （parse-bank-test 的「节点 id 单点源一致」断言会当场比对）。
     七章 × 题型：单选章节点（前置）→ 多选 → 填空选词 → 简答章节点 → 论述 → review 兜底。 */
  "00504": [
    { id: "a504-single-c1", name: "单选 · 第1章 导论", iconKey: "q-single", tags: ["第1章 导论","单选"] },
    { id: "a504-single-c2", name: "单选 · 第2章 艺术与审美", iconKey: "q-single", tags: ["第2章 艺术与审美","单选"] },
    { id: "a504-single-c3", name: "单选 · 第3章 艺术与社会", iconKey: "q-single", tags: ["第3章 艺术与社会","单选"] },
    { id: "a504-single-c4", name: "单选 · 第4章 艺术基本类型", iconKey: "q-single", tags: ["第4章 艺术基本类型","单选"] },
    { id: "a504-single-c5", name: "单选 · 第5章 艺术创作基本要素", iconKey: "q-single", tags: ["第5章 艺术创作基本要素","单选"] },
    { id: "a504-single-c6", name: "单选 · 第6章 现当代艺术理论", iconKey: "q-single", tags: ["第6章 现当代艺术理论","单选"] },
    { id: "a504-single-c7", name: "单选 · 第7章 艺术与新时代社会文化建设", iconKey: "q-single", tags: ["第7章 艺术与新时代社会文化建设","单选"] },
    /* v3.118.0：节点级「并列型」标记 —— 多选 / 填空选词是**题型入口**（跨章、覆盖全书，tags 已标「跨章」），
       不是某章的后续 ⇒ 不该挂在章节链尾端（此前须先完成 7 章单选才能点 ⇒ 55 道多选 + 98 道填空全被挡在门外）。
       ⚠️ 与 COURSES[cid].freeUnlock（**科目级**）同义不同层：科目级 = 整门课不按序解锁；
       节点级 = **仅该节点**不作前置（其余章节链照旧）。字段与 data/node-map.json 逐字同步（parse-bank-test 钉死）。 */
    { id: "a504-multi", name: "多选题 · 全书", iconKey: "q-multi", tags: ["多选题","跨章"], freeUnlock: true },
    { id: "a504-cloze", name: "填空选词 · 全书", iconKey: "q-cloze", tags: ["填空题","跨章"], freeUnlock: true },
    { id: "a504-short-c1", name: "简答 · 第1章 导论", iconKey: "q-short", tags: ["第1章 导论","简答题"], after: "a504-single-c1" },
    { id: "a504-short-c2", name: "简答 · 第2章 艺术与审美", iconKey: "q-short", tags: ["第2章 艺术与审美","简答题"], after: "a504-single-c2" },
    { id: "a504-short-c3", name: "简答 · 第3章 艺术与社会", iconKey: "q-short", tags: ["第3章 艺术与社会","简答题"], after: "a504-single-c3" },
    { id: "a504-short-c4", name: "简答 · 第4章 艺术基本类型", iconKey: "q-short", tags: ["第4章 艺术基本类型","简答题"], after: "a504-single-c4" },
    { id: "a504-short-c5", name: "简答 · 第5章 艺术创作基本要素", iconKey: "q-short", tags: ["第5章 艺术创作基本要素","简答题"], after: "a504-single-c5" },
    { id: "a504-short-c6", name: "简答 · 第6章 现当代艺术理论", iconKey: "q-short", tags: ["第6章 现当代艺术理论","简答题"], after: "a504-single-c6" },
    { id: "a504-short-c7", name: "简答 · 第7章 艺术与新时代社会文化建设", iconKey: "q-short", tags: ["第7章 艺术与新时代社会文化建设","简答题"], after: "a504-single-c7" },
    { id: "a504-essay", name: "论述题 · 全书", iconKey: "q-essay", tags: ["论述题","跨章"], freeUnlock: true },
    { id: "review", name: "综合章节练习", iconKey: "q-review", tags: ["综合","全章节","混合知识点"] }
  ],
  /* v3.82.0：考研英语（一）。⚠️ 节点 id / name / emoji / tags 与 data/node-map.json 的
     courses["201"] **逐字一致且同序**（parse-bank-test 的「节点 id 单点源一致」断言会当场比对）。 */
  "201": [
    { id: "reading-b", name: "新题型 Part B", iconKey: "q-multi", tags: ["新题型","Part B","七选五","排序题","小标题匹配","观点匹配"] },
    { id: "translation", name: "翻译 Part C", iconKey: "q-essay", tags: ["翻译","Part C","断句","语序","长句拆分","必背搭配"] },
    { id: "writing", name: "写作", iconKey: "q-essay", tags: ["写作","小作文","大作文","书信","通知","图画作文","图表作文"] },
    { id: "cloze", name: "完形填空", iconKey: "q-cloze", tags: ["完形填空","Section I","固定搭配","词义辨析","语境","介词用法"] },
    { id: "vocab-grammar", name: "词汇与语法", iconKey: "q-cloze", tags: ["高频词汇","词频统计","词义辨析","语法","词汇"] },
    { id: "long-sentence", name: "长难句", iconKey: "q-essay", tags: ["长难句","定语从句","名词性从句","状语从句","非谓语","倒装","分隔结构"] },
    { id: "reading-a", name: "阅读理解 Part A", iconKey: "q-single", tags: ["阅读理解","Part A","细节题","推理题","主旨题","态度题","词义题","例证题"] },
    { id: "review", name: "综合练习", iconKey: "q-review", tags: ["综合","全题型","混合知识点"] }
  ]
};

// ============ 真题年份树 ============
const YEAR_TREE = {
  "15043": [
    { id: "2026-10", name: "2026年10月", iconKey: "q-new", source: "15043/2026年10月真题及答案" },
    { id: "2026-10-yuce", name: "2026年10月·高频考点组卷", iconKey: "q-mock", source: "15043/2026年10月预测卷" },
    { id: "2026-4", name: "2026年4月", source: "15043/2026年4月真题" },
    { id: "2025-10", name: "2025年10月", source: "15043/2025年10月真题" },
    { id: "2025-4", name: "2025年4月", source: "15043/2025年4月真题" },
    { id: "2024-10", name: "2024年10月", source: "15043/2024年10月真题" },
    { id: "2024-4", name: "2024年4月", source: "15043/2024年4月真题" },
    { id: "2023-10", name: "2023年10月", source: "15043/2023年10月真题" },
    { id: "2023-4", name: "2023年4月", source: "15043/2023年4月真题" },
    { id: "2022-10", name: "2022年10月", source: "15043/2022年10月真题" },
    { id: "2022-4", name: "2022年4月", source: "15043/2022年4月真题" },
    { id: "2021-10", name: "2021年10月", source: "15043/2021年10月真题" },
    { id: "2021-4", name: "2021年4月", source: "15043/2021年4月真题" },
    { id: "2020-10", name: "2020年10月", source: "15043/2020年10月真题" },
    { id: "2020-8", name: "2020年8月", source: "15043/2020年8月真题" },
    { id: "2019-10", name: "2019年10月", source: "15043/2019年10月真题" },
    { id: "2019-4", name: "2019年4月", source: "15043/2019年4月真题" }
  ],
  "15044": [
    { id: "2026-10", name: "2026年10月", iconKey: "q-new", source: "15044/2026年10月真题及答案" },
    { id: "2026-10-yuce", name: "2026年10月·高频考点组卷", iconKey: "q-mock", source: "15044/2026年10月预测卷" },
    { id: "2026-4", name: "2026年4月", source: "15044/2026年4月真题" },
    { id: "2025-10", name: "2025年10月", source: "15044/2025年10月真题" },
    { id: "2025-4", name: "2025年4月", source: "15044/2025年4月真题" },
    { id: "2024-10", name: "2024年10月", source: "15044/2024年10月真题" },
    { id: "2024-4", name: "2024年4月", source: "15044/2024年4月真题" },
    { id: "2023-10", name: "2023年10月", source: "15044/2023年10月真题" },
    { id: "2023-4", name: "2023年4月", source: "15044/2023年4月真题" },
    { id: "2022-10", name: "2022年10月", source: "15044/2022年10月真题" },
    { id: "2022-4", name: "2022年4月", source: "15044/2022年4月真题" },
    { id: "2021-10", name: "2021年10月", source: "15044/2021年10月真题" },
    { id: "2021-4", name: "2021年4月", source: "15044/2021年4月真题" },
    { id: "2020-10", name: "2020年10月", source: "15044/2020年10月真题" }
  ],
  "15040": [
    // id 是节点进度存储键（year|basic 等已积累的 nodeStats），保持稳定只改名：
    // 实际内容按 S40_MAP 映射来自真题/补充目录文件，与早年写的"模拟题库"标签无关
    // 2026-11：2026年10月真题及答案.md 到手 ⇒ 新增按文件名年月归档的 2026-10 真实考期节点（解析器 yearIdOf 先年月后 S40_MAP）
    { id: "2026-10", name: "2026年10月", iconKey: "q-new", source: "15040/2026年10月真题及答案" },
    { id: "2026-10-yuce", name: "2026年10月·高频考点组卷", iconKey: "q-mock", source: "15040/2026年10月预测卷" },
    { id: "basic", name: "真题汇编", source: "03707/15040 真题汇编" },
    { id: "intermediate", name: "章节练习", source: "习近平新时代中国特色社会主义思想章节练习题集" },
    { id: "advanced", name: "预测试卷", source: "习近平新时代中国特色社会主义思想预测试卷" }
  ],
  /* v3.82.0：考研年份树（一年一考期 ⇒ 节点 id 形如 '2025-考研'，与自考的 '2026-10' 不同体系）。
     ⚠️ id 是**节点进度存储键**（nodeStats 的 year|xxx），保持稳定只改名。 */
  /* v3.97.0：00504 艺术概论（真题 4 套）——⚠️ 2025-10 是**考友回忆版**（缺多选 2 道 + 填空 10 道）
     ⇒ 节点名标注「缺题」，避免用户点进去发现整卷缺题而不知情。 */
  "00504": [
    { id: "2026-4", name: "2026年4月", iconKey: "q-new", source: "00504/2026年4月真题及答案" },
    { id: "2025-10", name: "2025年10月（回忆版·缺题）", source: "00504/2025年10月真题及答案" },
    { id: "2025-4", name: "2025年4月", source: "00504/2025年4月真题及答案" },
    { id: "2024-10", name: "2024年10月", source: "00504/2024年10月真题及答案" }
  ],
  "101": [
    { id: "2025-考研", name: "2025年考研", iconKey: "q-new", source: "101/2025年考研政治真题及答案" },
    { id: "2024-考研", name: "2024年考研", source: "101/2024年考研政治真题及答案" },
    { id: "2023-考研", name: "2023年考研", source: "101/2023年考研政治真题及答案" },
    { id: "2022-考研", name: "2022年考研", source: "101/2022年考研政治真题及答案" },
    { id: "2021-考研", name: "2021年考研", source: "101/2021年考研政治真题及答案" },
    { id: "2020-考研", name: "2020年考研", source: "101/2020年考研政治真题及答案" },
    { id: "2019-考研", name: "2019年考研", source: "101/2019年考研政治真题及答案" },
    { id: "2018-考研", name: "2018年考研", source: "101/2018年考研政治真题及答案" },
    { id: "2017-考研", name: "2017年考研", source: "101/2017年考研政治真题及答案" },
    { id: "2016-考研", name: "2016年考研", source: "101/2016年考研政治真题及答案" },
    { id: "2015-考研", name: "2015年考研", source: "101/2015年考研政治真题及答案" },
    { id: "2014-考研", name: "2014年考研", source: "101/2014年考研政治真题及答案" },
    { id: "2013-考研", name: "2013年考研", source: "101/2013年考研政治真题及答案" },
    { id: "2012-考研", name: "2012年考研", source: "101/2012年考研政治真题及答案" },
    { id: "2011-考研", name: "2011年考研", source: "101/2011年考研政治真题及答案" },
    { id: "2010-考研", name: "2010年考研", source: "101/2010年考研政治真题及答案" }
  ],
  "201": [
    { id: "2026-考研", name: "2026年考研", iconKey: "q-new", source: "201/2026年考研英语（一）真题及答案" },
    { id: "2025-考研", name: "2025年考研", source: "201/2025年考研英语（一）真题及答案" },
    { id: "2024-考研", name: "2024年考研", source: "201/2024年考研英语（一）真题及答案" },
    { id: "2023-考研", name: "2023年考研", source: "201/2023年考研英语（一）真题及答案" },
    { id: "2022-考研", name: "2022年考研", source: "201/2022年考研英语（一）真题及答案" },
    { id: "2021-考研", name: "2021年考研", source: "201/2021年考研英语（一）真题及答案" },
    { id: "2020-考研", name: "2020年考研", source: "201/2020年考研英语（一）真题及答案" },
    { id: "2019-考研", name: "2019年考研", source: "201/2019年考研英语（一）真题及答案" },
    { id: "2018-考研", name: "2018年考研", source: "201/2018年考研英语（一）真题及答案" },
    { id: "2017-考研", name: "2017年考研", source: "201/2017年考研英语（一）真题及答案" },
    { id: "2016-考研", name: "2016年考研", source: "201/2016年考研英语（一）真题及答案" },
    { id: "2015-考研", name: "2015年考研", source: "201/2015年考研英语（一）真题及答案" },
    { id: "2014-考研", name: "2014年考研", source: "201/2014年考研英语（一）真题及答案" },
    { id: "2013-考研", name: "2013年考研", source: "201/2013年考研英语（一）真题及答案" },
    { id: "2012-考研", name: "2012年考研", source: "201/2012年考研英语（一）真题及答案" },
    { id: "2011-考研", name: "2011年考研", source: "201/2011年考研英语（一）真题及答案" },
    { id: "2010-考研", name: "2010年考研", source: "201/2010年考研英语（一）真题及答案" }
  ]
};

// ============ 成就定义 ============
const ACHIEVEMENTS = [
  { id: "first-win", iconKey: "trophy", name: "初试牛刀", desc: "完成第一个题目" },
  { id: "perfect", iconKey: "crown", name: "完美通关", desc: "某节点100%正确" },
  { id: "streak-7", iconKey: "streak", name: "七日传说", desc: "连续打卡7天" },
  { id: "streak-30", iconKey: "streak", name: "月度大师", desc: "连续打卡30天" },
  { id: "combo-20", iconKey: "xp", name: "连击大师", desc: "单局连击20+" },
  { id: "quiz-100", iconKey: "countdown", name: "精准射手", desc: "累计答对100题" },
  { id: "quiz-500", iconKey: "diamond", name: "钻石射手", desc: "累计答对500题" },
  { id: "write-10", iconKey: "pencil", name: "文笔挑战", desc: "完成10道简答" },
  { id: "shigang-done", iconKey: "book", name: "史学专家", desc: "史纲全通关" },
  { id: "mayuan-done", iconKey: "scales", name: "哲学王者", desc: "马原全通关" },
  { id: "early-bird", iconKey: "sunrise", name: "早起学习", desc: "凌晨6-8点答题" },
  { id: "night-owl", iconKey: "moon", name: "夜猫子", desc: "凌晨0-2点答题" }
];
