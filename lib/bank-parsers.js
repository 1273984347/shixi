/**
 * 银行管线模块②：解析器（v3.59.0 自 parse_bank.js 五段拆出）
 *
 * 单选解析（parseQuestions，五种答案标记）· 主观题解析（parseEssays，四种格式）·
 * 答案版解析（parseAnswerKey）· 认知类型打标（markKind）· 主观题答案门禁计数。
 * 纯函数层：不碰 fs、不碰管线状态（唯一模块内状态是 essayNoAnswer 门禁计数）。
 */
// v3.82.0：主观题节点归属改走**科目专用分类器**（考研需源文件名/前缀规则）；
//   自考三门在分类器内仍走原通用词表 ⇒ 行为逐字不变。
const { classifyCourseEssay, parseProfile } = require('./course-classify');
// qid 用**归一化题干**计算（阶段 3）——直接复用频次层的 freqNorm，
//   不复制实现（复制的口径必然随时间漂移；lib/bank-freq.js 与 index.html 已是两处实现，
//   由 parse-bank-test 的 W142 fixture 钉死逐字符一致）。
const { freqNorm } = require('./bank-freq');

// ---------- 工具 ----------
function cleanStem(s) {
  return s
    .replace(/[（(]\s*[A-D]\s*[）)]/g, "（ ）")   // 内嵌答案 (B) -> （ ）
    .replace(/[（(]\s*[）)]/g, "（ ）")
    .replace(/^\*+\s*/, "")                     // md 加粗残留 ** 题干
    .replace(/\s{2,}/g, " ")
    .replace(/^[、．.。:\s]+/, "")
    .trim();
}

// v3.30.2: 主观题干剥半角题型标签（"26、[简答题] 简述…" → "简述…"）。单选侧题干正则
// 的 (?:\[[^\]]*\]\s*)? 已剥 [单选题]，主观侧此前不剥——15044 真题重排版后 97 题stem
// 漂移（SRS/错题/骨架卡全按 stem 键，题干即身份），且与教材答案集同题去重失效。
function stripEssayTag(s) {
  return s.replace(/^\[(单选题|多选题|简答题|论述题|简述题|材料题|名词解释)\]\s*/, "");
}

// ---------- 单选解析 ----------
// 答案可能藏在三处：题干内嵌（B）/ 答案行 / 卷首卷尾的集中答案区。
// 下面两个预扫描函数负责"集中答案区"两种形态，主循环逐题消费。

// 预扫描 1: md 表格答案（| 题号 | A | …），返回 {题号: 字母}
function collectMdTableAnswers(lines) {
  const mdAnswers = {};
  let inMd = false;
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li].trim();
    if (/^\|?\s*题号\s*\|/.test(l)) { inMd = true; continue; }
    const m = l.match(/^\|?\s*(\d{1,3})\s*\|\s*([A-D])\s*\|/);
    if (m && inMd) { mdAnswers[parseInt(m[1])] = m[2]; continue; }
    if (inMd && !/^\|/.test(l)) inMd = false;
  }
  return mdAnswers;
}

// 预扫描 2: "单选题答案"节区内的序列 "1.A 2.B 3.C …"（可跨行，最多向下看 5 行），返回 {题号: 字母}
function collectSeqAnswers(lines) {
  const seqAnswers = {};
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li].trim();
    if (/【\s*单选题?\s*答案\s*】|单选(题)?答案/.test(l)) {
      let guard = li + 1;
      while (guard < lines.length && guard < li + 6) {
        const seq = lines[guard].match(/(\d{1,2})\s*[.、．：]?\s*([A-D])/g);
        if (seq && seq.length >= 4) {           // 连续 ≥4 个 "N.X" 才认答案序列，防把正文编号误判
          for (const s of seq) {
            const mm = s.match(/(\d{1,2})\s*[.、．：]?\s*([A-D])/);
            if (mm) seqAnswers[parseInt(mm[1])] = mm[2];
          }
        }
        guard++;
        if (/【/.test(lines[guard])) break;      // 下一个区块
      }
      break;
    }
  }
  return seqAnswers;
}

// 选项收集：从 lines[i] 起向下收 4 个选项，兼容两种排布——
// "A. x　　B. y　　C. z　　D. w"（同行内联，全角空格分隔）与 "A. xxx"（每选项一行）。
// 允许中间夹最多 8 个空行；遇到非选项行即停。返回 { opts, nextI }（不满 4 项也如实返回）。
function takeOptions(lines, i) {
  let opts = [];
  let blankSkip = 0;
  let overflow = false;   // v3.82.0：第 5 个及以后的选项存在（⇒ 非四选一）
  while (i < lines.length) {
    const ol = lines[i].trim();
    if (!ol) { i++; blankSkip++; if (blankSkip > 8) break; continue; }
    blankSkip = 0;

    // 同行内联选项: "A. x　　B. y" 或 "A. x B. y"（单空格） —— 用前瞻拆分
    const parts = ol.split(/(?=\b[A-D][\.、．]\s)/g).filter(p => /^[A-D][\.、．]/.test(p));
    if (parts.length === 4 && ol[0] === "A") {
      opts = parts.map(p => p.replace(/^([A-D])[\.、．]\s*/, "$1. ").replace(/　+/g, " ").trim());
      i++;
      break;
    }
    // 单行选项: "A. xxx"
    const singleOpt = ol.match(/^([A-D])[\.、．]\s*(.+)$/);
    if (singleOpt) {
      opts.push(singleOpt[1] + ". " + singleOpt[2].replace(/　+/g, " ").trim());
      i++;
      if (opts.length === 4) {
        // v3.82.0：**探测第 5 个选项**（E. 及以后）——五选项题（如考研补充题库的自拟多选）
        //   若被截断成 4 项，答案会是「ABCDE」这类多字母 ⇒ 与单选池不兼容 ⇒ 整题不入库。
        //   三门自考零命中（无 E 选项）⇒ 老题库零影响。
        let k = i;
        while (k < lines.length && !lines[k].trim()) k++;
        if (k < lines.length && /^[E-I][\.、．]\s*/.test(lines[k].trim())) overflow = true;
        break;
      }
      continue;
    }
    break;
  }
  return { opts, nextI: i, overflow };
}

// 答案/解析收集：从 lines[i] 起向下吞答案行与解析段，直到遇到非答案内容。
// 兼容五种答案标记: 答案：B / 【答案】B / [答案]B / 【答案]B / （答案：B）/ **【答案】B**（v3.9.2 加粗包裹）；
// 解析可带字母前缀（"解析：(B) …"）或独立成行（v3.30.2，15044 重排版全卷格式）；
// 【辨析】行（干扰项错点，可多行）并入 hint，换行分段（.fb-hint 用 pre-line 渲染）。
// 已有答案/解析时不覆盖（题干内嵌答案优先）。返回 { ans, hint, nextI }。
function takeAnswerAndHint(lines, i, ans, hint) {
  while (i < lines.length) {
    const al = lines[i].trim();
    if (!al) { i++; continue; }
    const ANS_PREFIX = String.raw`^\*{0,2}\s*[【\[（(]?\s*(?:答案|参考答案)\s*[】\]）)]?\s*[：:]?\s*`;
    const ansLine = al.match(new RegExp(ANS_PREFIX + String.raw`([A-D]{1,4})\s*\*{0,2}\s*$`));
    const ansLineHint = al.match(new RegExp(ANS_PREFIX + String.raw`([A-D]{1,4})\s*\*{0,2}\s*[。．,:：]?\s*(.*)$`));
    // v3.82.0：答案允许**多字母**（考研真题多选：「【答案】ABD」）——解析器先如实捕获，
    //   再由 parseQuestions 按「结构是否兼容单选池」决定是否入库（多字母答案不进单选池）。
    const ansParsed = al.match(/^解析[：:]\s*[（(]?([A-D]{1,4})[）)]?[。．:：]?\s*(.*?)$/);
    if (ansLine) { if (!ans) ans = ansLine[1]; i++; continue; }
    if (ansLineHint) { if (!ans) ans = ansLineHint[1]; if (ansLineHint[2] && !hint) hint = ansLineHint[2].trim(); i++; continue; }
    if (ansParsed) { if (!ans) ans = ansParsed[1]; if (ansParsed[2] && !hint) hint = ansParsed[2].trim(); i++; continue; }
    const hintOnly = al.match(/^解析[：:]\s*(.*)$/);
    if (hintOnly) { if (!hint && hintOnly[1]) hint = hintOnly[1].trim(); i++; continue; }
    // v3.82.0：**方括号形态**的解析标记（考研题源用「【答案】X」独立行 + 下一行「【解析】正文」）
    //   ⇒ 旧实现只认「解析：」与「【辨析】」，这一形态整行落空 ⇒ 解析被丢弃（题仍入库但 hint 为空）。
    //   实测：接入考研前 201/101 共 789 题缺解析（三门自考为 0）⇒ 本分支是那批缺口的成因。
    const bracketHint = al.match(/^\*{0,2}\s*[【\[]\s*解析\s*[】\]]\s*[：:]?\s*(.*)$/);
    if (bracketHint) {
      if (!hint && bracketHint[1]) {
        // 剥掉「【考点】/【标签】/【难度】/【话题】」等内层元信息前缀（它们是标签不是解析正文）
        hint = bracketHint[1].replace(/^\s*[【\[]\s*(?:考点|标签|难度|话题|题型)\s*[】\]]\s*[：:]?\s*/, "").trim();
      }
      i++; continue;
    }
    if (/^【辨析】/.test(al)) { hint = hint ? hint + "\n" + al : al; i++; continue; }
    break;
  }
  return { ans, hint, nextI: i };
}

// ---------- 认知类型打标（v3.56.0，批次三工作包 B，方案 3.6）----------
// 只看题干、宁缺勿错：recall（孤立事实）/apply（概念辨析）双词表命中或都未命中一律 ""。
// 应用层仅两处消费（错题本筛选/学情报告一行对比），禁止任何调度联动（方案 3.6 禁令）。
// 词表为种子版（方案授权执行时按 E2 复核结果增删，不视为终稿）。
const KIND_RECALL_WORDS = ["标志", "第一次", "首次", "最早", "最后", "被称为", "誉为", "称号", "口号",
  "著作", "文献", "发表于", "成立于", "爆发于", "周年", "提出者",
  "时间是", "年代是", "签订", "召开", "创办", "领导了", "发动了", "爆发", "会议是", "战役是",
  "运动是", "条约是", "报刊", "文章是", "宪法", "纲领是", "宗旨", "导火索", "导火线", "开端", "序幕",
  "起点", "发源地", "颁布", "宣言", "期刊", "颁布了", "通过了", "制定出",
  "第一", "方针是", "路线是", "奠基", "里程碑", "转折点", "分水岭", "先驱", "萌芽", "雏形", "发端",
  "核心是", "特征", "目标是", "表现形式", "由盛转衰", "哪些", "哪几种", "总称是",
  "主要表现", "主要任务", "主要内容", "制度是", "方略",
  "哪一年", "哪次", "事变", "起义", "纪念日", "诞生地", "会师", "机构是", "组织是", "政党是",
  "学堂", "杂志"];
// 年份锚定：含具体年份/世纪的题干绝大多数锚定史实 → recall 候选（与 apply 双命中时宁缺勿错回 ""）
const KIND_RECALL_RE = /\d{3,4}年|世纪/;
const KIND_APPLY_WORDS = ["根本原因", "根本动力", "根本矛盾", "直接原因", "直接动力", "主要矛盾",
  "根本区别", "本质区别", "说明", "表明", "意味着", "启示", "之所以", "是因为", "体现了", "必然导致", "否认",
  "反映了", "异同", "为什么", "原因", "实质", "本质", "揭示", "区别", "辩证", "飞跃", "根源", "由此可见",
  "如何理解", "怎样理解", "理解正确", "认识正确", "说明了", "反映出", "体现出", "范畴"];
function markKind(stem) {
  const s = String(stem || "");
  const hitR = KIND_RECALL_WORDS.some(w => s.includes(w)) || KIND_RECALL_RE.test(s);
  const hitA = KIND_APPLY_WORDS.some(w => s.includes(w));
  return hitR && !hitA ? "recall" : (hitA && !hitR ? "apply" : "");
}

// v3.83.0：单选/多选**一次扫描分流出**。
//   为什么要拆：考研政治的**多选题**答案形如「【答案】ABD」（多字母），与单选池的
//   "选一个 + 字母答案"语义不兼容；硬塞进单选池会让用户在这道题上**永远判错**。
//   ⇒ 多选题走**独立题池**（BANK_MULTI / YEAR_BANK_MULTI），判分语义、选项交互、
//   分值口径（考研政治：单选 1 分 / 多选 2 分）都与单选分开。
//   ⚠️ 不能让多选题"混在单选数组里再由调用方过滤"——解析器下游还有答案回填
//   （backfillAnswers 按选项文本匹配）与去重（dedupeSmart），多选题混入会污染这两步。
//   ⇒ 在**解析层**就分流，两个数组各自干净。
function parseQuestionsSplit(text, sourceName) {
  const lines = text.split(/\r?\n/);
  const questions = [];
  const multiQuestions = [];
  const mdAnswers = collectMdTableAnswers(lines);
  const seqAnswers = collectSeqAnswers(lines);
  let i = 0;
  // v3.82.0：不兼容单选池的题计数（结构不兼容 ⇒ 不入库，报告里可见，避免"静默少题"）
  let skippedOverflow = 0, skippedMulti = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    // 题干匹配: "1、[单选题] xxx" / "1. xxx（ ）" / "**1.【⭐】** xxx"
    const numMatch = line.match(/^(\*\*)?\s*(\d{1,3})[\.、．]\s*(?:\*\*)?(?:【[^】]*】)?\s*(?:\[[^\]]*\]\s*)?(.+)$/);
    if (!numMatch) { i++; continue; }
    const qIdx = parseInt(numMatch[2]);
    let stemRaw = numMatch[3].trim();
    // v3.36.0: 难度标签【⭐~⭐⭐⭐】收进 diff——应用 diffBadge 无实测数据（作答<2次）时显示"预估 ⭐n"，
    // 实测错误率星级积累后自动接管（v3.25.0 两段式难度的前半段，此前 381 个 ⭐ 被正则吞掉从未入库）
    //
    // v4.2.0（F 档）：**难度星级在数据层改成数字等级**（用户 2026-11-28 拍板「连数据一起改数字难度」）。
    //   · 源 md 的【⭐~⭐⭐⭐⭐】标记**不动**（教材整理文件是真相源，改它要动 369 处源文件，风险与收益不成比例）
    //   ⇒ 只在**解析边界**做一次显式转换：星数 → 数字（1~5），无标记则 0。
    //   · ⚠️ **显示层必须同时认「数字」与「星串」两种形态**（读路径兼容写路径变更）——
    //     旧用户备份里 diff 仍是 "⭐⭐⭐" 字符串 ⇒ 若只认数字 ⇒ 旧档的预估星级会整个消失。
    const diffStarsRaw = (line.match(/【(⭐+)】/) || ["", ""])[1];
    // ⚠️ 「无预估标注」必须输出**空串**而不是数字 0 ——
    //   数字 0 在部分透传路径（主观题池）会原样落进产物 ⇒ 下游读到 diff=0
    //   （语义上 0 不是合法星级：1~5 才是）⇒ 显示层归一化时把 0 当「有值」处理 ⇒ 渲染出 0 颗星。
    //   ⇒ 空串 = 无标注（与改造前的 "" 完全同构 ⇒ 读路径零歧义）。
    const diffStars = diffStarsRaw ? diffStarsRaw.length : '';

    // 排除节标题/废话（v3.58.0 移除死模式 xs\(\d+\)：三科源文件 0 命中）
    if (/^(判断题|材料分析|单选(题)?|简答(题)?|论述(题)?|答案|参考答案|一、|二、|三、|四、|说明|试卷|[（(]\s*[）)])/.test(stemRaw)) { i++; continue; }
    if (stemRaw.length < 5) { i++; continue; }

    // 内嵌答案: 题干中的 （B）/(B)
    let embeddedAns = null;
    const embM = stemRaw.match(/[（(]\s*([A-D])\s*[）)]/);
    if (embM) { embeddedAns = embM[1]; }
    stemRaw = cleanStem(stemRaw);

    i++;
    const { opts, nextI, overflow } = takeOptions(lines, i);
    i = nextI;
    const { ans, hint: hintOut, nextI: afterAns } = takeAnswerAndHint(lines, i, embeddedAns, "");
    i = afterAns;

    let finalAns = ans;
    if (!finalAns && mdAnswers[qIdx]) finalAns = mdAnswers[qIdx];
    if (!finalAns && seqAnswers[qIdx]) finalAns = seqAnswers[qIdx];

    // v3.82.0：**结构不兼容单选池的题一律不入库**（两类）：
    //   ① 选项超过 4 个（五选项自拟多选）——截断后答案会与选项错位。
    //   ② 答案是**多字母**（考研真题多选，如「【答案】ABD」）——单选池无法判分，
    //      硬塞进去会让用户在这道题上永远判错 ⇒ 宁可不入库（并在文档登记为已知边界）。
    //   三门自考零命中（单选）⇒ 老题库零影响。
    if (overflow) { skippedOverflow++; continue; }
    // v3.83.0：多字母答案 ⇒ **多选题**，进独立池（multi:true 标记 + 保留多字母答案）
    if (finalAns && String(finalAns).length > 1) {
      skippedMulti++;
      if (opts.length === 4) {
        multiQuestions.push({
          stem: stemRaw, opts, ans: String(finalAns).trim(), diff: diffStars,
          hint: hintOut, src: sourceName, idx: qIdx, kind: markKind(stemRaw), multi: true
        });
      }
      continue;
    }

    if (opts.length === 4) {
      questions.push({ stem: stemRaw, opts, ans: finalAns, diff: diffStars, hint: hintOut, src: sourceName, idx: qIdx, kind: markKind(stemRaw) });
    }
  }
  const out = { single: questions, multi: multiQuestions };
  if (skippedOverflow) out.skippedOverflow = skippedOverflow;
  if (skippedMulti) out.skippedMulti = skippedMulti;
  return out;
}

// 兼容入口：老签名只取单选题（下游调用点零改动）
function parseQuestions(text, sourceName) {
  const r = parseQuestionsSplit(text, sourceName);
  if (r.skippedOverflow || r.skippedMulti) {
    r.single.skipped = { overflow: r.skippedOverflow || 0, multi: r.skippedMulti || 0 };
  }
  return r.single;
}

// ---------- 主观题：身份哈希与格式探测辅助 ----------
// v3.9.3: essay id 改为 课程+题干 内容哈希（双种子 FNV-1a，Math.imul 防 2^53 精度坑）。
// 旧方案"文件名剥非字母数字 + 题号"把中文文件名剥成 "md"，同课程跨文件互撞
// （auto-md-N 同时属于收割库/主观题库）；id 在应用层零消费（SRS/续答/cloze 全按 stem 键），
// 换方案零迁移。题干即身份，与 dedupe 同一口径。
function fnv1a(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}
function essayId(cid, stem) {
  const s = cid + "\u0000" + stem;
  return "e" + cid + "-" + fnv1a(s, 2166136261).toString(16) + fnv1a(s, 0x9e3779b9).toString(16);
}
// ---------- 单选题稳定标识 qid（阶段 3）----------
// 用途：为单选题提供**跨题源、跨题目顺序稳定**的身份键，作为在线版服务端寻址的
//   二元身份键 `(cid, qid)`（见 docs/audit/2026-10-25-多用户在线版方案冲突分析.md §5.3）。
//
// 为何不复用应用侧的 `Store._qFp`：
//   `_qFp` 是**用户数据的键**（错题本 / 复习排期 / 存疑标记 / 背卡 SRS 全部按它存），
//   它是「去括号 + 只留汉字数字 + 截断 40 字」的**有损前缀**——两题前缀相同就会互相覆盖。
//   改它 = 用户 48 天的错题本数据全部对不上 ⇒ **绝不能动**。
//   qid 是**新增的旁路标识**：只写进题库产物，应用侧暂不消费 ⇒ 老数据零影响。
//
// 口径（三处修订，均来自独立盲审实测）：
//  ① **基于归一化题干**（`freqNorm` 口径，与项目其余各层一致）：
//     原实现用**原始 stem** ⇒ 「中国梦的本质是（ ）」与「中国梦的本质是（ ）。」算两个 qid，
//     而项目其余各层（dedupe 的 normText、频次层的 freqNorm）都按归一化判同题 ⇒
//     同一逻辑题在主库与年份卷被**分裂成两个 qid** ⇒ 服务端跨卷聚合该题时失真。
//     改用归一化口径后，跨卷同题**恒得同一 qid**（盲审实测分裂组 16 → 0）。
//  ② **归一化 + 课程 id 一起哈希**：保留课程区分度（跨课程同题干仍是不同 qid）。
//  ③ **定长 16 字符**（两段各 padStart(8,'0')）：
//     原实现 `toString(16)` 不补零 ⇒ 长度 13–16 不等 ⇒ 两段拼接边界不唯一
//     （如 'a36c6015f27171' 有 4 种合法拆分）⇒ 不能作定长 DB 主键/分片键。
//
// ⚠️ 题干（归一化后）改动 ⇒ qid 改动。这是「内容寻址」的固有代价：
//   服务端侧靠 (cid, qid) 定位题 ⇒ 改题干需同步迁移服务端映射（阶段 3 只做客户端侧准备）。
// ⚠️ 同一逻辑题在**不同年份卷**可能有不同的选项排列 ⇒ 同一 qid 下有多个「选项集」。
//   这是**题库本身的事实**（年份卷刻意保留原卷选项，答案按文本映射而非抄字母），
//   不是 qid 的缺陷 ⇒ 服务端存答案必须带**年份/卷维度**，不能只按 qid 存答案字母。
//   本仓 qid 只提供「题目身份」，不承载「选项与答案字母」。
function qid(cid, stem) {
  const s = cid + "\u0000" + freqNorm(stem);
  const h1 = fnv1a(s, 2166136261).toString(16).padStart(8, "0");
  const h2 = fnv1a(s, 0x9e3779b9).toString(16).padStart(8, "0");
  return h1 + h2;
}
// v3.9.2: 真题汇编风格辅助——编号题干行（"26. 题干……？"，无【题干】标记）
function isNumberedStemLine(l) { return /^\s*\d{1,3}[\.、．]\s*\S/.test(l); }
// idx 行之后 span 个非空行内是否出现【答案】块起点（**【答案】** 亦认）
function answerBlockAhead(lines, idx, span) {
  let looked = 0;
  for (let j = idx + 1; j < lines.length && looked < span; j++) {
    const l2 = lines[j].trim();
    if (!l2) continue;
    looked++;
    if (/^\*{0,2}\s*【答案】/.test(l2)) return true;
    return false;
  }
  return false;
}
// 材料题: 编号行("31. 结合材料回答问题：")后穿越材料引用行仍能到达【答案】块
// v4.0.5（T-22）：扫描窗口 14 → 40 个非空行。
//   起因（实测根因）：2010 年第 37 题的材料含**两个 md 表格** ⇒ 【答案】在第 20 个非空行
//   ⇒ 14 行窗口扫不到 ⇒ 该题退回普通格式路径 ⇒ stem 退化成占位串「结合材料回答问题：」
//   ⇒ essayId 撞车被去重 ⇒ **整题从题库消失**（既有缺口，非本次改动引入）。
//   窗口 40 **等价于无上限**：实测全仓 99 个「材料题号行」在窗口 40 与无上限下判定**完全一致**；
//      仍判 false 的 15 行全部因 --- 分隔线**提前停下** ⇒ 不是窗口问题。
//   边界谓词（下一个编号题干 / md 标题 / 分隔线）**一字未改** ⇒ 不会越界扫进别的题的答案块。
function materialAnswerAhead(lines, idx) {
  let steps = 0;
  for (let k = idx + 1; k < lines.length && steps < 40; k++) {
    const l2 = lines[k].trim();
    if (!l2) continue;
    steps++;
    if (/^\*{0,2}\s*【答案】/.test(l2)) return true;
    if (isNumberedStemLine(l2) || /^#{1,6}\s/.test(l2) || /^---/.test(l2) || /^=+$/.test(l2)) return false;
  }
  return false;
}
// ---------- 主观题解析 ----------
// 行级边界谓词（格式识别与答案收集共用；各处正则若有细微差异的一律保留原样，不强行归一）
const isSectionHeader = l => /^[一二三四五六七八九十]\s*[、.．]/.test(l);   // "二、简答题…"
const isMdHeading = l => /^#{1,6}\s/.test(l);                               // md 标题
const isSeparator = l => /^(---+|=+)$/.test(l);                             // 分隔线
const isEssayStemTag = l => /^【(题干|简答题|论述题|简述题)】/.test(l);       // 格式1/2 题干标记
const isMetaBlock = l => /^\*{0,2}【(备注|解析|说明|命题)/.test(l);           // 卷内元信息块
// v3.82.0：材料题编号行（"35. 结合材料回答问题："）——答案块收集到它就该停（见 takeAnswerBlock）
// ⚠️ 行首是题号（"35. "），所以要**剥掉题号前缀**再判材料特征，否则永远匹配不上。
const isMaterialStemLine = l => {
  const t = String(l || "").trim();
  const body = t.replace(/^\s*\d{1,3}[.、．]\s*/, "");
  return /^(结合材料|阅读材料|根据材料|材料)/.test(body);
};
const isEllipsis = l => /^(\.{3,}|…+|。{3,})$/.test(l);                     // 源文件省略号（脱敏/截断）

// 材料题：在题干行之后、【答案】块之前找独立加粗的设问行（"**试述……**"），找不到回退整行题干
function findBoldQuestion(lines, fromIdx) {
  for (let k = fromIdx; k < lines.length; k++) {
    const l2 = lines[k].trim();
    if (/^\*{0,2}\s*【答案】/.test(l2)) break;
    const bm = l2.match(/^\*\*(.+?)\*\*$/);
    if (bm && bm[1].replace(/[^一-龥A-Za-z0-9]/g, "").length >= 8) return bm[1].trim();
  }
  return null;
}

// v3.82.0（101 考研政治）：真题分析题的设问**不加粗**，形如
//   （1）分析自然界中"一物降一物"平衡法则所体现的唯物辩证法原理。（5分）
// ⇒ 不识别它的话，题干会退化成占位串「结合材料回答问题：」，
//   16 个年份真题的 stem 完全相同 ⇒ essay id 相同 ⇒ 被去重压成**一道**（实测）。
// ⚠️ 只对 profile.numberedQuestion 的科目启用（默认关）⇒ 自考三门行为逐字不变。
const NUMBERED_QUESTION_RE = /^[（(]\s*\d{1,2}\s*[）)]\s*(.+?)\s*(?:[（(]\s*\d{1,3}\s*分\s*[）)])?\s*$/;
function findNumberedQuestion(lines, fromIdx) {
  for (let k = fromIdx; k < lines.length; k++) {
    const l2 = lines[k].trim();
    if (/^\*{0,2}\s*【答案】/.test(l2)) break;
    if (/[①②③④⑤⑥]/.test(l2)) continue;          // 答案正文里的「（1）①……」不是设问
    const m = l2.match(NUMBERED_QUESTION_RE);
    if (m && m[1].replace(/[^一-龥A-Za-z0-9]/g, "").length >= 8) return m[1].trim();
  }
  return null;
}

// ---------- v4.0（T-10）：材料分析题「案例元数据」（caseMeta） ----------
// 目标：把材料分析题（"34. 结合材料回答问题：" + 材料 + 设问 + 【答案】）解析成结构化案例：
//   材料正文 / 小问 / 每小问分值 / 采分点。
// ⚠️ **零编造铁律**：分值与采分点**逐字**来自卷面【踩分点】标注；
//   任何一处解析不出（标注缺失 / 写法不认 / 采分点分值与小问满分对不上）⇒ **整题不生成 caseMeta**
//   （宁可不生成，也不要推断/编造分值与采分点）。
// ⚠️ **纯附加**：caseMeta 是 essay 上的**新增**字段，既有字段（id/type/nodeId/stem/keywords/answer）
//   一字不改 ⇒ 抽题 / 判分 / 知识点映射 / 既有测试零影响。
// 认得的写法（2026-11-28 实测：16 个年份真题的 80 道分析题**全部带【踩分点】标注**；
//   v4.0.5 起 **80 道全抓到**（扫描窗口 14→40 ⇒ 修掉 2010 年第 37 题的既有解析缺口）
//   且**不再有跳过**（采分点正则支持「要点（各n分，共m分）」合计形态）⇒ **80 道**生成 caseMeta）：
//   设问行：「（1）分析自然界中"一物降一物"平衡法则所体现的唯物辩证法原理。（5分）」
//   踩分点：「【踩分点】第（1）问5分：哲学原理（2分）+ 原理内容（1分）+ 方法论（1分）+ 结合材料（1分）；
//            第（2）问5分：原理运用（2分）+ 现实意义（2分）+ 结合材料（1分）」
// 跳过规则（不认 ⇒ 不生成，不猜）：
//   ① 没有【踩分点】标注；② 踩分点小问分段写法和「第（n）问X分：A（a分）+…」不同形；
//   ③ 采分点段不是「要点（n分）」/「要点（各n分，共m分）」形态；④ 采分点分值之和 ≠ 该小问满分；
//   ⑤ 设问行不认 / 设问序号与踩分点序号对不上；⑥ 设问行标注的分值与踩分点标注的分值不一致。
const CASE_SUBQ_RE = /^[（(]\s*(\d{1,2})\s*[）)]\s*(.+?)\s*[（(]\s*(\d{1,3})\s*分\s*[）)]\s*$/;
const CASE_SUBQ_HEAD_RE = /^[（(]\s*\d{1,2}\s*[）)]/;
const CASE_SCORE_SEC_RE = /^第\s*[（(]\s*(\d{1,2})\s*[）)]\s*问\s*(\d{1,3})\s*分\s*[：:]\s*(.+)$/;
// v4.0.5（T-23）：采分点支持**合计型**分值写法「要点（各n分，共m分）」⇒ 分值取「共 m 分」的 m。
//   零推断依据：「共 m 分」是卷面**原文写明的合计分**（不是推断出来的），key 取聚合名原文。
//   不认的写法（宁可跳过整题，也不猜）：「（各n分）」缺合计值 · 自由文本 · 小问分值和 ≠ 小问满分。
//   非捕获组 ⇒ 捕获组编号不变（pm[1]=key，pm[2]=分值）。
const CASE_POINT_RE = /^(.+?)\s*[（(]\s*(?:各\s*\d{1,3}\s*分\s*[，,]\s*)?(?:共\s*)?(\d{1,3})\s*分\s*[）)]$/;
const CASE_ANSWER_MARK_RE = /^\*{0,2}\s*【答案】/;

// 从答案正文里取【踩分点】行 ⇒ 分小问的 { id, score, points:[{key,score}] }。
// 逐字取用：key = 标注里的要点原文，score = 标注里的分值。任一段写法不认 ⇒ 返回 null（整题跳过）。
function parseCaseScoreSections(answerText) {
  const text = String(answerText || "");
  if (text.indexOf("【踩分点】") < 0) return null;
  const line = text.split(/\r?\n/).find(l => l.trim().indexOf("【踩分点】") === 0);
  if (!line) return null;
  const body = line.trim().replace(/^【踩分点】\s*/, "");
  const secs = [];
  for (const seg of body.split("；")) {
    const s = seg.trim();
    if (!s) continue;
    const m = s.match(CASE_SCORE_SEC_RE);
    if (!m) return null;                       // 小问分段写法不认 ⇒ 跳过
    const points = [];
    for (const raw of m[3].split("+")) {
      const pm = raw.trim().match(CASE_POINT_RE);
      if (!pm) return null;                     // 采分点不是「要点（n分）」形态 ⇒ 跳过
      points.push({ key: pm[1].trim(), score: parseInt(pm[2], 10) });
    }
    if (!points.length) return null;
    secs.push({ id: m[1], score: parseInt(m[2], 10), points: points });
  }
  return secs.length ? secs : null;
}

// 从题号行往后、【答案】块之前，取材料正文与设问行。
// 材料段（含"材料1/材料2"标签行）按原文逐行保留；设问行取「序号 / 设问文本 / 该行标注分值」。
function collectCaseBlocks(lines, stemIdx) {
  const material = [];
  const subs = [];
  for (let k = stemIdx + 1; k < lines.length; k++) {
    const l = lines[k].trim();
    if (!l) continue;
    if (CASE_ANSWER_MARK_RE.test(l)) break;    // 到答案块为止
    if (isNumberedStemLine(l)) break;          // 下一题（防御）
    if (CASE_SUBQ_HEAD_RE.test(l)) {
      const m = l.match(CASE_SUBQ_RE);
      if (!m) return null;                     // 设问行写法不认 ⇒ 跳过整题
      subs.push({ id: m[1], ask: m[2].trim(), score: parseInt(m[3], 10) });
      continue;
    }
    if (subs.length) break;                    // 设问之后不该再有正文
    material.push(l);
  }
  if (!material.length || subs.length < 2) return null;
  return { material: material.join("\n"), subQuestions: subs };
}

// 组装 caseMeta：材料 + 小问 + 每小问分值 + 采分点（全部逐字来自卷面）。
// 任何一致性校验不过（序号/分值/分值和）⇒ 返回 null（宁可不生成，也不要编）。
function buildCaseMeta(lines, stemIdx, answerText) {
  const secs = parseCaseScoreSections(answerText);
  if (!secs) return null;
  const blocks = collectCaseBlocks(lines, stemIdx);
  if (!blocks) return null;
  if (secs.length !== blocks.subQuestions.length) return null;
  const subQuestions = [];
  for (let i = 0; i < secs.length; i++) {
    const sec = secs[i], sub = blocks.subQuestions[i];
    if (sec.id !== sub.id) return null;                       // 小问序号对不上
    // ⚠️ 设问行自带的分值标注（"（1）……（6分）"）与【踩分点】的「第（1）问5分」**可能不一致**
    //   （实测 2011/2012/2014 各 1 道：设问写 6分/4分，【踩分点】写 5分/5分 —— 卷面两处标注本就不同）。
    //   本字段的 score **一律以【踩分点】为准**（任务书指定来源），不取设问行 ⇒ 不推断、不折中。
    let sum = 0;
    for (const p of sec.points) sum += p.score;
    if (sum !== sec.score) return null;                       // 采分点分值和 ≠ 小问满分
    subQuestions.push({ id: sec.id, ask: sub.ask, score: sec.score, points: sec.points });
  }
  return { material: blocks.material, subQuestions: subQuestions };
}

// 格式4 答案收集：题干后的首个非空行（j 指向它）起收答案。
// 首行边界检查：节头/标题/分隔线/下一题标记紧跟题干 = 本题无答案，不可当答案起点收
// （否则"三、论述题：…"整节被吞进上一题答案）；nextI 停在边界行让主循环更新节区状态。
// 首行是选项行 = 单选泄漏进节区，返回 optionLeak 由调用方跳过。
function takeFmt4Answer(lines, j, curNum) {
  let answer = "";
  if (j < lines.length) {
    const first = lines[j].trim();
    if (/^[A-D][\.、．]/.test(first)) return { optionLeak: true, answer, nextI: j };
    const firstIsBoundary = isSectionHeader(first) || isMdHeading(first) || isSeparator(first)
      || isEssayStemTag(first) || isMetaBlock(first) || isEllipsis(first);
    if (!firstIsBoundary && !isNumberedStemLine(first)) {
      const daM = first.match(/^答\s*[:：]\s*(.*)$/);
      const brM = first.match(/^\*{0,2}\s*[【\[]\s*答案\s*[】\]]\s*(.*)$/);
      // 答：单独成行时 rest 为空串，答案从后续行继续收
      answer = daM ? daM[1] : (brM ? brM[1] : first);
      j++;
      while (j < lines.length) {
        const al = lines[j].trim();
        if (!al) { j++; continue; }
        if (isSectionHeader(al)) break;                                    // 下一节区
        if (isMdHeading(al) || isSeparator(al)) break;                     // 标题/分隔线
        if (isEssayStemTag(al)) break;                                     // 格式1/2 题干
        if (/^\*{0,2}\s*[【\[]\s*答案\s*[】\]]/.test(al)) break;           // 下一题答案块
        if (isMetaBlock(al)) break;
        if (isEllipsis(al)) break;                                         // 源文件省略号 = 答案到此为止
        if (isNumberedStemLine(al)) {
          const n2 = parseInt(al.match(/^\s*(\d{1,3})/)[1], 10);
          // 题号递增 → 下一题干；小号编号行是答案内小点（"3.直接原因:…"），继续收
          if (n2 > curNum) break;
        }
        answer += "\n" + al;
        j++;
      }
    }
  }
  return { optionLeak: false, answer, nextI: j };
}

// 格式1/2/3 答案块收集：从 lines[i] 起找 **【答案】** / 参考答案： 块，多行收至下一题边界
function takeAnswerBlock(lines, i) {
  let answer = "";
  while (i < lines.length) {
    const l = lines[i].trim();
    if (!l) { i++; continue; }
    if (/^\s*\d{1,3}\.\s*【题干】/.test(l) || /^【(论述题|简答题)】/.test(l)) break;
    if (/^\*{0,2}\s*【答案】/.test(l)) {
      answer = l.replace(/^\*{0,2}\s*【答案】\*{0,2}\s*/, "").trim();
      i++;
      while (i < lines.length) {
        const al = lines[i].trim();
        if (!al) { i++; continue; }
        if (/^\s*\d{1,3}\.\s*【题干】/.test(al) || /^【(论述题|简答题)】/.test(al)) break;
        if (/^\*{0,2}\s*【答案】/.test(al)) break;  // v3.9.2: 下一题的答案块起点
        // v3.9.2: 下一编号题干（其后紧跟【答案】= 答案补录块 ⇒ 停止收集）
        // v3.82.0: **材料题编号行**（"35. 结合材料回答问题："）也必须停止收集 ——
        //   材料题的【答案】离下一编号行隔着「材料 + 设问 + 空行」共 4+ 个非空行，
        //   answerBlockAhead(span=2) 看不到它 ⇒ 旧逻辑会把**下一题的题干行连同材料一起吞进本答案**，
        //   且 i 指针跳过该行 ⇒ 下一题**永远不会被处理**（实测 101 考研政治 2020 卷 5 道分析题只入 3 道：
        //   34/36/38 存活、35/37 被上一题吞掉）。
        if (isNumberedStemLine(al) && (answerBlockAhead(lines, i, 2) || isMaterialStemLine(al))) break;
        if (/^(---+|=+|#{1,6}\s)/.test(al) || isMetaBlock(al)) break; // v3.9.2: 卷区块终止（分隔线/标题/备注，防吞单选补录块）
        answer += "\n" + al;
        i++;
      }
      break;
    }
    // 也可以收集 "参考答案：xxx"
    const refM = l.match(/^(参考答案|参考答案要点)[：:]\s*(.+)$/);
    if (refM) { answer = refM[2]; i++; break; }
    i++;
  }
  return { answer, nextI: i };
}

// v3.58.0 主观题门禁计数：格式 1/2/3 无答案/过短答案（<10 字）剔除数（口径同格式 4）。
// 计数器住本模块（parseEssays 是唯一写入点），主流程经 getEssayNoAnswer() 读取打印。
let essayNoAnswer = 0;
let essayFragment = 0;   // v3.82.0：被判定为「表格碎片」剔除的主观题数（单独计数，不混进无答案门禁）
function getEssayNoAnswer() { return essayNoAnswer; }
function getEssayFragment() { return essayFragment; }

function parseEssays(text, sourceName, cid) {
  const lines = text.split(/\r?\n/);
  const essays = [];
  let i = 0;
  // v3.82.0：**按科目 profile** 扩展主观题题型标签词表
  //   （101 考研政治用「【分析题】」；自考三门的词表逐字不变 ⇒ 零回归）。
  const profile = parseProfile(cid);
  const ESSAY_TAG_RE = new RegExp('^【(' +
    ['论述题', '简答题', '简述题'].concat(profile.essayTagTypes || []).join('|') +
    ')】\\s*(.+)$');
  // 格式4 (v3.22.0) 节区状态：真题卷"二、简答题/三、论述题"节头开启，其他中文数字节头、
  // md 标题、分隔线关闭。节区门控是格式4的安全边界——教材整理纯笔记没有这类节头，
  // 编号行+段落不会被误收（2026-09-07 全量核查：教材整理/ 下 0 处简答论述节头）。
  let inEssaySec = false, secIsEssay = false;
  // v3.83.0：本轮命中的**材料题**标记（"结合材料回答问题："）——
  //   考研政治卷面的主观题是分析题（essay 型，10 分/道）⇒ 需按 profile.materialEssay 标成 essay。
  let m4Material = false;
  // v3.82.0：无显式题号的主观题（【分析题】等标记）用**文件内第几道主观题**当序号，
  //   让按序号的归属规则（fileRanges）也能用上（纯新增字段，不改既有判定）。
  let tagCounter = 0;
  while (i < lines.length) {
    // v3.83.0：材料题标记**每题重置**（否则上一题的材料题标记会漏给下一题 ⇒ 非材料题被误标 essay）
    m4Material = false;
    const line = lines[i].trim();
    if (isSectionHeader(line) || isMdHeading(line)) {
      inEssaySec = /(简答|论述)/.test(line);
      if (inEssaySec) secIsEssay = /论述/.test(line);
    } else if (isSeparator(line)) {
      inEssaySec = false;
    }
    // 格式1: "26.【题干】xxx" / "1.【题干】xxx"
    // 格式2: "【论述题】xxx" / "【简答题】xxx"
    // 格式3 (v3.9.2): "26. 题干……？" 紧跟 "**【答案】**" 块（真题汇编无【题干】标记）
    // 格式4 (v3.22.0): 简答/论述节区内 "26. 题干" 编号行，答案标记为 "答：xxx"（15044
    // 2020-2025 全部老卷、15043 多数卷、15040 章节练习）、"[答案]"/"【答案]" 括号变体
    // （v3.9.2 前没认全的第四种答案标记家族，15043 2025年4月卷）、或无标记正文段
    // （15043 2025年10月卷）。详见下方格式4分支。
    let qIdx = null, stemRaw = null, qType = null;
    const m1 = line.match(/^\s*\d{1,3}\.\s*【题干】(.+)$/);
    const m2 = line.match(ESSAY_TAG_RE);
    const m4 = (!m1 && !m2 && isNumberedStemLine(line)) ? line.match(/^\s*(\d{1,3})[\.、．]\s*(.+)$/) : null;
    let m4Hit = false;
    // v4.0（T-10）：本轮命中的**材料分析题题号行下标**（案例元数据的取材起点）
    let caseStemIdx = null;
    if (m4) {
      const cand = m4[2].replace(/\*\*/g, "").trim();
      const immediate = answerBlockAhead(lines, i, 2);
      const material = !immediate && /^(结合材料|阅读材料|根据材料|材料)/.test(cand) && materialAnswerAhead(lines, i);
      m4Material = material;   // v3.83.0：供 push 处的 type 判定用（考研分析题）
      caseStemIdx = material ? i : null;   // v4.0（T-10）：案例元数据取材起点（材料分析题题号行）
      if (immediate || material) {
        m4Hit = true;
        qIdx = parseInt(m4[1]);
        if (material) {
          // 真实设问通常在材料引用后的独立加粗行（"**试述……**"），取其为题干；
          // 考研政治真题的设问是「（1）……（5分）」的编号行（不加粗）⇒ 按科目 profile 启用。
          stemRaw = findBoldQuestion(lines, i + 1)
            || (profile.numberedQuestion ? findNumberedQuestion(lines, i + 1) : null)
            || cand;
        } else {
          // 变体: 设问内联在题干行末加粗（"31. 结合材料回答问题……。**试述……**"）
          const inline = m4[2].trim().match(/^(.*?)[。．]?\s*\*\*(.+?)\*\*$/);
          stemRaw = (inline && /^(结合材料|阅读材料|根据材料)/.test(inline[1])
            && inline[2].replace(/[^一-龥A-Za-z0-9]/g, "").length >= 8) ? inline[2] : cand;
        }
        if (/试述|论述/.test(stemRaw)) qType = "论述题";
      }
    }
    // 格式4 分支：节区内编号题干，自带答案收集，绝不落入下方 m1/m2/m4 的【答案】扫描
    //（否则会越过本题把文件后部其他题的【答案】接到本题上）。
    if (!m1 && !m2 && !m4Hit && inEssaySec && isNumberedStemLine(line)) {
      const nm = line.match(/^\s*(\d{1,3})[\.、．]\s*(.+)$/);
      const curNum = parseInt(nm[1], 10);
      const secStem = stripEssayTag(nm[2].replace(/\*\*/g, "").trim());
      let j = i + 1;
      while (j < lines.length && !lines[j].trim()) j++;
      const fmt4 = takeFmt4Answer(lines, j, curNum);
      const fmt4CaseIdx = i;   // v4.0（T-10）：案例元数据取材起点（编号题干行下标，i 尚未被 nextI 覆盖）
      i = fmt4.nextI;
      if (fmt4.optionLeak) continue;   // 单选泄漏进节区，非主观题
      const secAns = fmt4.answer.trim();
      // 无答案/过短不入库：无答案节区（03707汇编、预测试卷、预览版）在这里被挡下
      if (secStem.length >= 6 && secAns.replace(/\s/g, "").length >= 10) {
        // v4.0（T-10）：材料分析题**附加**案例元数据（材料/小问/分值/采分点，逐字取自【踩分点】标注）
        const fmt4CaseMeta = buildCaseMeta(lines, fmt4CaseIdx, secAns);
        essays.push({
          id: essayId(cid, secStem),
          type: (secIsEssay || /试述|论述/.test(secStem)) ? "essay" : "short",
          nodeId: classifyCourseEssay(cid, { stem: secStem, src: sourceName, idx: curNum }),
          // idx = 文件内题号（材料题的题号，如考研真题分析题 34-38）
          stem: secStem,
          keywords: extractKeywords(secStem, secAns),
          answer: secAns,
          src: sourceName,
          idx: curNum,           // v3.82.0：题号随题入库（考研分析题按 34-38 区间归模块）
          ...(fmt4CaseMeta ? { caseMeta: fmt4CaseMeta } : {})
        });
      }
      continue;
    }
    if (m1) { stemRaw = m1[1].trim(); i++; }
    else if (m2) { qType = m2[1]; stemRaw = m2[2].trim(); i++; }
    else if (m4Hit) { i++; }
    else { i++; continue; }
    stemRaw = stripEssayTag(stemRaw);

    if (!stemRaw || stemRaw.length < 6) continue;

    const { answer, nextI } = takeAnswerBlock(lines, i);
    i = nextI;

    // v3.58.0 门禁：无答案/过短答案（去空白 <10 字，口径同格式 4 的 ≥10 字门槛）不再静默入库——
    // 此前条件 `answer || stemRaw` 恒真（stemRaw 在上方已过滤必真），答案集漏答案块会无声进 ESSAY_BANK_EXT
    if (answer && answer.replace(/\s/g, "").length >= 10) {
      const keywords = extractKeywords(stemRaw, answer);
      // v3.82.0：序序 —— 材料题用**文件内题号**（如考研真题分析题 34-38，可按区间归模块）；
      //   无显式题号者（【分析题】等标记）用文件内第几道主观题。
      const seq = m4Hit ? qIdx : ++tagCounter;
      // v4.0（T-10）：材料分析题**附加**案例元数据（材料/小问/分值/采分点，逐字取自【踩分点】标注）
      //   ⇒ 解析不出就**不加这个字段**（宁缺勿编），既有字段一字不改。
      const caseMeta = caseStemIdx == null ? null : buildCaseMeta(lines, caseStemIdx, answer);
      essays.push({
        id: essayId(cid, stemRaw),
        // v3.83.0：考研真题的「结合材料回答问题：」是**分析题**（essay 型，10 分/道）
        //   ⇒ 按 profile.materialEssay 标成 essay；自考三门默认 false ⇒ 行为逐字不变。
        type: (qType === "论述题" || qType === "分析题" || (profile.materialEssay && m4Material)) ? "essay" : "short",
        nodeId: classifyCourseEssay(cid, { stem: stemRaw, src: sourceName, idx: seq }),
        stem: stemRaw,
        keywords,
        answer: answer.trim(),
        src: sourceName,
        idx: seq,               // v3.82.0：题号/序序随题入库
        ...(caseMeta ? { caseMeta: caseMeta } : {})
      });
    } else {
      essayNoAnswer++;
    }
  }
  // v3.82.0：剔除「纯英文短题干」的主观题 —— 考研英语新题型 Part B 的**答案表**
  //   （"Teri Byrd" / "Karen R. Sime" 这类人名）会被格式4 分支误收成主观题（实测 7 条）。
  //   判据：题干**不含中文**且短于 30 字 ⇒ 必是表格碎片而非真题题干。
  //   三门自考的主观题全是中文 ⇒ 零影响；考研翻译题的原句是中文 ⇒ 不受影响。
  const kept = essays.filter(e => /[\u4e00-\u9fff]/.test(e.stem) || e.stem.length >= 30);
  if (kept.length !== essays.length) essayFragment += essays.length - kept.length;
  return kept;
}

// 关键词提取: 从答案中选取含"critical"的短短语（简单启发式）
function extractKeywords(stemRaw, answer) {
  const kws = [];
  // 从题干中抓取引号/书名号内的概念
  const quoted = answer.match(/《([^》]{2,8})》/g);
  if (quoted) kws.push(...quoted.map(q => q.replace(/[《》]/g, "").slice(0, 6)));
  // 常用采分点词
  const markWords = ["半殖民地", "半封建", "主权", "革命", "阶级", "帝国主义", "封建", "马克思主义", "实践", "物质", "意识", "辩证", "矛盾", "生产力", "生产关系", "经济基础", "上层建筑", "社会存在", "社会意识", "资本主义", "社会主义", "共产主义", "无产阶级", "农民", "民族", "独立", "解放", "人民", "党的领导", "改革开放", "中国特色社会主义", "共同富裕", "现代化", "五位一体", "四个全面", "一带一路", "人类命运", "强国", "军队", "国防", "剩余价值", "生产价格", "平均利润", "价值规律", "商品经济", "资本积累", "民主集中制", "社会主义核心价值观", "价值观",
    // v3.9.1 补充领域词（追加在末尾：已凑满 6 词的存量卡不受影响，词穷的卡补齐采分点）
    "量变", "质变", "统一战线", "武装斗争", "党的建设", "真理", "群众路线", "和平赎买", "总路线", "基本纲领", "按需分配", "三大改造", "新民主主义革命",
    // v3.10.1 补领域词（追加式）：修复 6 道 keywords 为空的真题主观题（中华文明五特性/新发展格局/
    // 大变局/一国两制/反腐败/苏维埃大会）——词必须出现在答案正文里才能成为填空挖空点
    "一国两制", "爱国者", "反腐败", "标本兼治", "新发展格局", "实体经济", "科技自立自强", "扩大内需", "经济全球化", "多极化", "中华文明", "连续性", "创新性", "统一性", "包容性", "和平性", "苏维埃", "宪法大纲",
    // v3.22.0 补领域词（追加式）：修复真题老卷回收的 8 道 keywords 为空的主观题
    // （新发展理念/北伐/五反/哲学基本问题/劳动力商品等）
    "新发展理念", "北伐", "军阀", "洋务", "抗日", "国民党", "国共合作", "五反", "思维和存在", "唯物主义", "劳动力"];
  for (const w of markWords) {
    if (answer.includes(w) || stemRaw.includes(w)) {
      if (!kws.includes(w)) kws.push(w);
    }
    if (kws.length >= 6) break;
  }
  return kws.slice(0, 8);
}

// ---------- 答案版解析（只有正确选项、无干扰项的速记格式） ----------
// 形如:
//   一、选择题
//   1.自公元前5世纪……中国社会的性质是
//   B.封建社会
//   2.……
function parseAnswerKey(text, sourceName) {
  const lines = text.split(/\r?\n/).map(l => l.trim());
  const out = [];
  let inChoice = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^[一二三四]、/.test(l) && /选择|单选/.test(l)) { inChoice = true; continue; }
    if (inChoice && /^[二三四五]、/.test(l)) break;
    if (!inChoice || !l) continue;
    const m = l.match(/^(\d{1,3})[\.、．]\s*(.+)$/);
    if (!m) continue;
    let stem = cleanStem(m[2]);
    if (stem.length < 5) continue;
    // 向后找第一个选项行
    let j = i + 1;
    while (j < lines.length && !lines[j]) j++;
    if (j >= lines.length) break;
    const om = lines[j].match(/^([A-D])[\.、．]\s*(.+)$/);
    if (!om) continue;
    // 关键判定: 该选项之后必须紧跟下一题号 —— 即本题只有 1 个选项（答案版特征）
    let k = j + 1;
    while (k < lines.length && !lines[k]) k++;
    const nextIsNum = k < lines.length && /^(\d{1,3})[\.、．]/.test(lines[k]);
    if (!nextIsNum) continue;   // 有 4 个选项 -> 属常规真题，交给 parseQuestions
    out.push({ stem, ans: om[1], ansText: om[2].replace(/　+/g, " ").trim(), src: sourceName });
    i = j;
  }
  return out;
}

// ---------- 通用采分点抽取（v3.82.0，考研翻译题用）----------
// 既有 extractKeywords 走**自考三门的中文词表**（markWords）⇒ 对考研英语翻译（英译汉）
//   命中率近零 ⇒ 采分点为空 ⇒ 填空默写不可用（W27 判红）。
//   ⇒ 这里给一个**语言无关**的兜底：从答案（中文译文）里按词频取中文实词块（2-4 字），
//   过滤高频虚词 ⇒ 至少能挖空出可默写的关键片段。
const GENERIC_STOP = /^(的|了|是|和|与|在|也|都|就|而|及|或|被|把|给|对|从|到|为|以|其|该|这|那|有|没有|一个|我们|他们|它们|可以|因为|所以|但是|如果|这个|那个|这些|那些|以及|并且|然而|因此|同时|通过|对于|关于|其中|由于|不是|就是)$/;
function extractGenericKeywords(answer, max) {
  const lim = max || 6;
  const s = String(answer || "");
  const chunks = s.match(/[\u4e00-\u9fff]{2,4}/g) || [];
  const freq = new Map();
  for (const c of chunks) {
    if (GENERIC_STOP.test(c)) continue;
    freq.set(c, (freq.get(c) || 0) + 1);
  }
  const picked = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(x => x[0])
    .filter((w, i, arr) => arr.indexOf(w) === i);
  return picked.slice(0, lim);
}

module.exports = { parseQuestions, parseQuestionsSplit, parseEssays, parseAnswerKey, cleanStem, markKind, essayId, qid, getEssayNoAnswer, getEssayFragment, extractGenericKeywords };
