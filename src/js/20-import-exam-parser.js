// ============ 真题导入解析器 ============
function parseAndImport(file) {
  if (file.size > 5 * 1024 * 1024) { showToast("文件超过 5MB 上限，已拒绝导入"); return; }   // v3.20.1 S2/P3p：导入体量封顶
  // I11（v3.66.0）：扩展名过滤——此前拖 .json/.pdf 同样进解析，0 题后只有 1.5 秒 toast 且不说原因。
  // 只拒「带扩展名但不是 txt/md」的文件；无扩展名放行（W65 的 __proto__ 键安全场景依赖它进解析）
  if (/\.[a-z0-9]+$/i.test(file.name) && !/\.(txt|md)$/i.test(file.name)) {
    showToast(`只认 .txt / .md 真题文件，「${file.name}」不是文本卷（PDF/Word 请先转纯文本）`, 4500, "import");
    return;
  }
  const drop = $("#import-drop");
  const dropText = $("#import-drop-text");
  // V8（v3.66.0）：busy 态——FileReader 异步间隙先绘制，「解析中…」贯穿同步解析冻结期，兼防重入（I11）
  const setBusy = (on) => {
    if (!drop) return;
    drop.classList.toggle("busy", on);
    if (dropText) dropText.innerHTML = on
      ? `<span class="busy-dots">⏳ 正在解析「${escapeHTML(file.name)}」…</span>`
      : uiIcon("print") + " 拖拽 txt / md 文件到这里，或点击选择文件";
  };
  if (drop && drop.classList.contains("busy")) return;   // I11：解析中再拖/再点不重入
  setBusy(true);
  const reader = new FileReader();
  reader.onload = (e) => {
    const text = e.target.result;
    const questions = parseQuestions(text);   // 同步解析：busy 态全程可见
    setBusy(false);
    if (!questions.length) { showImportFailModal(file.name); return; }   // I11（v3.66.0）：0 题从 1.5 秒 toast 改弹层给样例
    const key = "f:" + file.name;
    const store = Store.data.importBank;
    const prev = store[key];
    // v3.41.0：同名文件覆盖确认——此前直接赋值，导入第二份同名卷会静默顶掉第一份，
    // 题永久消失且提示只有"导入成功 N 题"，用户完全无从察觉（不同来源的真题卷极易同名）。
    if (prev && prev.length) {
      const ok = confirm(`「${file.name}」已导入 ${prev.length} 题，本次将【覆盖】它们。\n旧题不可恢复，确定继续？`);
      if (!ok) { showToast("已取消导入，原文件保持不变", 2500); return; }
    }
    // v3.47.0（TD-12）：导入容量上限——importBank 原先按文件名**永久累加、无任何上限**，
    // 连续导入大量试卷会撑爆 5MB localStorage 配额 ⇒ flush() 失败 ⇒ 进度停止落盘（且用户不易察觉）。
    // 上限：文件数 ≤ 10 份、总题数 ≤ 5000（实测重负载档整档才 196KB，余量充足，不影响正常用）。
    // 覆盖同名文件不增加总量 ⇒ 按「净增」判定。
    const IMPORT_MAX_FILES = 10, IMPORT_MAX_QUESTIONS = 5000;
    const curFiles = Object.keys(store).length;
    const curQuestions = Object.values(store).reduce((a, b) => a + (Array.isArray(b) ? b.length : 0), 0);
    const prevCount = (prev && Array.isArray(prev)) ? prev.length : 0;
    const isNewFile = prevCount === 0;
    if (isNewFile && curFiles + 1 > IMPORT_MAX_FILES) {
      showToast(`已导入 ${curFiles} 份卷子（上限 ${IMPORT_MAX_FILES} 份），请先「清理导入卷」再导入`, 5000, "import");
      return;
    }
    const nextQuestions = curQuestions - prevCount + questions.length;
    if (nextQuestions > IMPORT_MAX_QUESTIONS) {
      showToast(`导入后总题数将达 ${nextQuestions} 题（上限 ${IMPORT_MAX_QUESTIONS} 题），继续会撑爆浏览器存储配额、导致进度无法保存。请先「清理导入卷」`, 5000, "import");
      return;
    }
    store[key] = questions;   // v3.20.1 S3：键加前缀，防 __proto__ 等特殊文件名静默吞导入
    Store.save();
    Store.flush();   // 导入属关键操作：立即落盘，不走防抖窗口
    // v3.44.0：**不**把用户带离个人页——真题常要连续导入多份，跳走会让下一份无处可导。
    // 改为在个人页导入区给出「去练已导入的真题」直达入口（1 次点击到达题目所在处）。
    if (App.currentView === "profile") renderProfile();
    // v3.44.0：缺答案明示——解析出题但答案没认出来时必须说，否则用户以为能判分（实际全程不判分）。
    const noAns = questions.filter(q => !q.ans).length;
    showToast(noAns
      ? `导入成功 ${questions.length} 题（${noAns} 题未识别到答案，不判分）`
      : `导入成功 ${questions.length} 题，可在下方直达练习`, 4000, "import");
  };
  reader.readAsText(file, "UTF-8");
}

// I11（v3.66.0）：解析 0 题的失败引导——一句话 + 最低格式样例 + 下一步动作（此前只有 1.5 秒 toast）
function showImportFailModal(name) {
  const titleId = uniqueModalId("imp-fail-title");   // 阶段 2：可访问名称（id 按实例唯一化）
  const ov = createModal({ labelledby: titleId });
  ov.innerHTML = `
    <div class="modal-sheet">
      <div class="modal-header">
        <span class="modal-emoji">${uiIcon("thinking")}</span>
        <h2 class="modal-title" id="${titleId}">没认出这份文件里的题</h2>
      </div>
      <div style="padding:0 4px;font-size:calc(14px*var(--fz,1));color:var(--theme-text);line-height:1.7">
        <p>「${escapeHTML(name)}」里没有找到「题号 + 四个选项 + 答案」结构的题。最低格式长这样：</p>
        <div class="import-sample">1、题干内容（　）
A. 选项一
B. 选项二
C. 选项三
D. 选项四
答案：A</div>
        <p style="font-size:calc(12px*var(--fz,1));color:var(--theme-text-secondary)">答案行认四种写法：【答案】A · 答案：A · [答案]A · 表格/答案区。PDF、Word、图片请先转成纯文本（.txt / .md）再导。</p>
      </div>
      <div class="modal-actions">
        <button class="btn-primary" id="imp-fail-ok">知道了</button>
      </div>
    </div>`;
  mountModal(ov);
  $("#imp-fail-ok").onclick = () => closeModal(ov);
}

// v3.94.0：导入卷支持 **5~8 个选项**（考研新题型「段落排序」有 7~8 个候选项）。
//   字母表只到 H（与 Store 错题净化的 /^[A-H]$/ 一致，见 03-store.js）。
const OPT_LETTERS = "ABCDEFGH";
// 选项字母必须**连续且从 A 起**（A,B,C…）—— 否则说明这一行不是本题的下一个选项。
function isConsecutiveOptLetters(parts) {
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].charAt(0) !== OPT_LETTERS[i]) return false;
  }
  return true;
}

// v3.95.0：答案**归一化** —— 把用户卷子里的多种写法折成规范的字母串。
//   来源实测（盲审抓出）：「答案：A、C」⇒ 旧版只取 A、余下「、C」被当 hint；
//   「答案：AB、CD」⇒ 旧版取 AB、真值 ABCD 的 CD 被吞。
//   ⇒ 规则：取答案位上的**全部字母**（允许 A~H 之间的分隔符），**去重但保留原顺序**。
//   ⚠️ **不排序**！排序题的答案「ACBDF」顺序本身有语义（哪段排第几）⇒ 排序会毁掉它。
//   ⚠️ 只在**答案标记行**上调用（解析行不算答案，见 ansParsed 分支）。
//   ⚠️ 上限 8 个字母（导入链选项数上限 8 ⇒ 答案字母数不可能超 8）。
function normalizeAnsLetters(raw) {
  const s = String(raw == null ? "" : raw);
  const letters = s.match(/[A-H]/g);
  if (!letters || !letters.length) return "";
  const uniq = [];
  for (const ch of letters) if (uniq.indexOf(ch) < 0) uniq.push(ch);
  if (uniq.length > 8) return "";
  return uniq.join("");
}

function parseQuestions(text) {
  const lines = text.split(/\r?\n/);
  const questions = [];
  const mdAnswers = {};
  const seqAnswers = {};
  let i = 0;

  // PASS 1: md 表格答案 (| 1 | A |)
  let inMd = false;
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li].trim();
    if (/^\|?\s*题号\s*\|/.test(l)) { inMd = true; continue; }
    // v3.95.0：md 表格答案也收**多字母**（| 1 | AC |）——旧版只收单字母 ⇒
    //   多字母答案在表格形态下同样退化成首字母（用户看到「正确答案 A」= 错答案）。
    // ⚠️ 二轮（盲审 N4）：md 表格格内也可能有分隔符（「| 1 | A、B |」）⇒
    //   取整格文本再交 normalizeAnsLetters 归一（严格模式下分隔符会被吃掉）。
    const m = l.match(/^\|?\s*(\d{1,3})\s*\|\s*([^|]*?)\s*\|/);
    if (m && inMd) { mdAnswers[parseInt(m[1])] = normalizeAnsLetters(m[2]); continue; }
    if (inMd && !/^\|/.test(l)) inMd = false;
  }

  // PASS 2: 答案区序列 "1.A  2.B  3.C ..."
  // v3.41.0 兼容同行写法：此前只从标记行的【下一行】开始找、且要求单行 ≥4 个答案序列，
  // 导致「【答案】1.A 2.B」「【单选题答案】1.A」这类同行写法一条答案都读不到 ⇒
  // 导入的真题全程不判分、不计正确率、不进错题本（学习数据全丢），而节点副标题却承诺"自动判分"。
  // 现改为：标记行剩余部分先扫（宽松），后续 5 行再扫（严格，防把题干行误当答案行）。
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li].trim();
    if (!/【\s*单选题?\s*答案\s*】|【\s*答案\s*】|单选(题)?答案/.test(l)) continue;
    const collect = (text, strict) => {
      // v3.95.0：答案区序列也收**多字母**（「1.AC 2.BD」）——旧版只收单字母 ⇒
      //   答案区形态的多字母答案退化成首字母（本批宣称消灭的那类「错答案」）。
      // ⚠️ 二轮（盲审 N4）：序列项内也可能有分隔符（「1.A、B 2.C」）⇒
      //   **按题号切段**再从段内取字母（正则前瞻切分在「1.A、B 2.C」上会切错位置）。
      const seq = text.match(/(\d{1,2})\s*[.、．：]/g);
      if (!seq || !seq.length) return;
      const parts = text.split(/(\d{1,2})\s*[.、．：]/);
      // parts 形如 [前文, 题号, 答案段, 题号, 答案段, ...]
      const found = [];
      for (let k = 1; k + 1 < parts.length; k += 2) {
        found.push({ no: parseInt(parts[k]), raw: parts[k + 1] });
      }
      if (!found.length) return;
      if (strict && found.length < 2) {
        // 只有一个匹配时，要求该行去掉匹配后几乎无剩余内容，否则视为普通行误匹配
        const rest = text.replace(/(\d{1,2})\s*[.、．：]?\s*([A-H]{1,8})/g, "").replace(/\s/g, "");
        if (rest.length > 4) return;
      }
      for (const it of found) {
        const letters = normalizeAnsLetters(it.raw);
        if (letters) seqAnswers[it.no] = letters;
      }
    };
    // ① 同行：标记之后的部分（如「【答案】1.A 2.B」）
    const markEnd = l.lastIndexOf("】");
    collect(markEnd >= 0 ? l.slice(markEnd + 1) : l, false);
    // ② 后续 5 行（如「【单选题答案】\n1.A 2.B 3.C 4.D」）
    for (let guard = li + 1; guard < lines.length && guard < li + 6; guard++) {
      const gl = lines[guard].trim();
      if (!gl) continue;
      if (/【/.test(gl)) break;   // 下一个节区，答案区到此为止
      collect(gl, true);
    }
    break;
  }

  const cleanStem = (s) => s
    .replace(/[（(]\s*[A-H]\s*[）)]/g, "（ ）")
    .replace(/[（(]\s*[）)]/g, "（ ）")
    .replace(/\s{2,}/g, " ")
    .replace(/^[、．.。:\s]+/, "")
    .trim();

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    // 题干匹配: "1、[单选题] xxx" / "1. xxx（ ）" / "**1.【⭐】** xxx"
    const numMatch = line.match(/^(\*\*)?\s*(\d{1,3})[\.、．]\s*(?:\*\*)?(?:【[^】]*】)?\s*(?:\[[^\]]*\]\s*)?(.+)$/);
    if (!numMatch) { i++; continue; }
    const qIdx = parseInt(numMatch[2]);
    let stemRaw = numMatch[3].trim();

    if (/^(判断题|材料分析|单选(题)?|简答(题)?|论述(题)?|答案|参考答案|一、|二、|三、|四、|说明|试卷|[（(]\s*[）)])/.test(stemRaw)) { i++; continue; }
    if (stemRaw.length < 5) { i++; continue; }

    // 内嵌答案 (B)
    let embeddedAns = null;
    const embM = stemRaw.match(/[（(]\s*([A-H])\s*[）)]/);
    if (embM) embeddedAns = embM[1];
    stemRaw = cleanStem(stemRaw);

    i++;
    // 收集选项（跳过空行容错）
    let opts = [];
    let blankSkip = 0;
    while (i < lines.length) {
      const ol = lines[i].trim();
      if (!ol) { i++; blankSkip++; if (blankSkip > 8) break; continue; }
      blankSkip = 0;

      // 同行内联选项（单空格/多空格均支持）
      const parts = ol.split(/(?=\b[A-H][\.、．]\s)/g).filter(p => /^[A-H][\.、．]/.test(p));
      if (parts.length >= 4 && parts.length <= 8 && ol[0] === "A" && isConsecutiveOptLetters(parts)) {
        opts = parts.map(p => p.replace(/^([A-H])[\.、．]\s*/, "$1. ").replace(/　+/g, " ").trim());
        i++;
        break;
      }
      // 单行选项
      const singleOpt = ol.match(/^([A-H])[\.、．]\s*(.+)$/);
      if (singleOpt) {
        // 字母必须**连续**（本题的下一个选项）—— 否则这行属于别处 ⇒ 停（不吞）
        if (opts.length && singleOpt[1] !== OPT_LETTERS[opts.length]) break;
        opts.push(singleOpt[1] + ". " + singleOpt[2].replace(/　+/g, " ").trim());
        i++;
        if (opts.length === 8) break;
        continue;
      }
      break;
    }

    // 答案/解析行
    let ans = embeddedAns;
    let hint = "";
    while (i < lines.length) {
      const al = lines[i].trim();
      if (!al) { i++; continue; }
      // v3.95.0：答案字母改收 **[A-H]{1,8}**（可多字母）——
      //   旧版单字母正则只吃**首字母**：考研段落排序题的答案是「ACBDF」这样的排列 ⇒
      //   旧版只取 A、余下 CBDF 被当成 hint 吞掉 ⇒ 用户看到「正确答案 A」= **错答案**。
      //   多字母 ⇒ 该题按 multi（集合）语义判分，见下方 isMulti 判定。
      // v3.95.0：答案位改用**宽松字母捕获**（后续归一化）——「答案：A、C」「答案：AB、CD」
      //   这类分隔符写法在旧版会被截成首字母（用户看到「正确答案 A」= 错答案）。
      // ⚠️⚠️ v3.95.0 二轮（盲审 N1）：**带尾随文本的行必须用单字母捕获**——
      //   「答案：A，B项错误」里的 B 是**解析文字**不是答案 ⇒ 宽松捕获会得到 ans='AB'
      //   ⇒ 该题被判成多选 ⇒ 用户选 A 判错、选 A+B 也错 ⇒ **永远判错**。
      //   ⇒ 只有「整行只有字母/分隔符」的答案行才允许多字母。
      const ansLine = al.match(/^(?:答案|参考答案)[：:]\s*([A-H][A-H\s、,，+和]*)\s*$/);
      const ansLineHint = al.match(/^(?:答案|参考答案)[：:]\s*([A-H])[。．:：]?\s*(.*)$/);
      // ⚠️ v3.95.0：**解析行不产生答案** —— 旧口径把「解析：AB两项正确」的 AB 当成答案 ⇒
      //   该题被判成 multi 且答案错。解析行只作 hint（这是它的本义）。
      const ansParsed = al.match(/^解析[：:]\s*[（(]?([A-H][A-H\s、,，+和]*)[）)]?[。．:：]?\s*(.*?)$/);
      // v3.41.0：补「【答案】X」形式（AGENTS.md 铁律 2 列明的用户常见标记之一）——
      // 此前运行时导入解析器只认「答案：X」，用户整理的卷子用【答案】时一条答案都读不到。
      // ⚠️ 二轮（盲审 N1）：同理，【答案】行若带尾随解析文本 ⇒ 只认首字母
      //   （「【答案】AC 解析：…」里的 C 是解析文字，不能进答案）。
      const ansTag = al.match(/【\s*答案\s*】\s*\**\s*([A-H][A-H\s、,，+和]*?)\s*[。．:：]?\s*(.*?)\**\s*$/);
      // v3.95.0：补「[答案]X」形式（AGENTS.md 铁律 2 列明的**四种**答案标记之一）——
      //   运行时导入解析器此前**根本不认**这个格式 ⇒ 用户用 [答案] 标记的卷子一条答案都读不到。
      const ansBracket = al.match(/^\[\s*答案\s*\]\s*([A-H][A-H\s、,，+和]*)\s*(.*)$/);
      if (ansLine) { if (!ans) ans = normalizeAnsLetters(ansLine[1]); i++; continue; }
      if (ansLineHint) { if (!ans) ans = normalizeAnsLetters(ansLineHint[1]); if (ansLineHint[2] && !hint) hint = ansLineHint[2].trim(); i++; continue; }
      // ⚠️ v3.95.0：**解析行不产生答案**（只作 hint）——旧口径把「解析：AB两项正确」的 AB
      //   当成答案 ⇒ 该题被判成 multi 且答案错（盲审抓出，实测复现）。
      if (ansParsed) { if (ansParsed[2] && !hint) hint = ansParsed[2].trim(); i++; continue; }
      if (ansTag) { if (!ans) ans = normalizeAnsLetters(ansTag[1]); if (ansTag[2] && !hint) hint = ansTag[2].trim(); i++; continue; }
      if (ansBracket) { if (!ans) ans = normalizeAnsLetters(ansBracket[1]); if (ansBracket[2] && !hint) hint = ansBracket[2].trim(); i++; continue; }
      break;
    }

    if (!ans && mdAnswers[qIdx]) ans = mdAnswers[qIdx];
    if (!ans && seqAnswers[qIdx]) ans = seqAnswers[qIdx];

    // v3.95.0（B 方案）：**答案闸门废除** —— 改为按「本题选项字母是否连续」判定真实选项数。
    //   v3.94.0 的旧闸门是「答案落在 E~H 才用扩展集，否则只留前 4 个」⇒ 两处实测缺陷：
    //     ① 真 5~8 选项题（答案恰在 A~D）被**静默砍掉第 5 项**（用户无从察觉）；
    //     ② 考研段落排序题的答案是**多字母**（如「ACBDF」）⇒ 旧闸门只认首字母，
    //        且首字母落在 A~D ⇒ 整题退化成 4 选项 + 错误答案 ⇒ 用户看到的「正确答案 A」是错的。
    //   新判据：选项收集阶段已保证字母**从 A 起连续**（见上文 isConsecutiveOptLetters
    //   与「字母必须连续」守卫）⇒ opts.length 本身就是本题真实选项数，不再需要闸门猜。
    //   ⚠️ 「下一题选项被误吞」的风险由**连续字母守卫**挡住（下一题若从 A 重新起头，
    //   本题第 5 项处字母不连续 ⇒ 立即停止），与「答案落在哪个字母」无关。
    const finalOpts = opts.slice(0, 8);
    if (finalOpts.length >= 4) {
      // 答案字母必须**逐个**落在本题选项里，否则置空（该题不判分）——
      //   宁可如实说「未识别到答案」，也不要让用户对一道答案错位的题反复判错。
      //   v3.95.0：多字母答案（多选/排序）**逐字母**校验，不再只看首字母。
      if (ans) {
        const ansLetters = ans.split("");
        const okLetters = ansLetters.every(ch => finalOpts.some(o => o.charAt(0) === ch));
        if (!okLetters) ans = "";
      }
      // v3.95.0：**多字母答案 ⇒ 该题是多选/排序题**（multi 语义），落库带 multi 标记。
      //   ⇒ 下游按集合判分（lettersEq）、错题本/存档净化保留 multi、结算回顾按 multi 归类。
      //   单字母答案仍是单选（multi 不落标记）⇒ 既有 4 选项题行为逐字不变。
      const isMulti = !!ans && ans.length > 1;
      questions.push({ stem: stemRaw, opts: finalOpts, ans, diff: "", hint, multi: isMulti });
    }
  }
  return questions;
}
