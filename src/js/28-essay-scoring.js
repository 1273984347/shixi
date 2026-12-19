/**
 * src/js/28-essay-scoring.js —— 主观题自动评分引擎（v4.0 · B3 批 · W-C 新题型 · C1 主观题自动评分）
 *
 * 【用途】
 *   给主观题（简答 / 论述）提供**自动评分**能力：拿用户自己写的答案，
 *   与该题的**采分点**（essay.keywords）比对，算出一个 0–3 的档位分。
 *   应用侧此前**只有「用户自评」**（src/js/16-view-essay.js：作答后用户点三档按钮
 *   1=1-2分框架 / 2=3-4分部分命中 / 3=5-6分全中，XP 映射 xpMap = {3:60, 2:40, 1:20}）。
 *   本引擎**不替代**自评，而是**在自评之前**给出一个可参考的档位，
 *   让「要点了然」的题不必再手工点按钮（老题零影响：不接入 UI 就不改变任何行为）。
 *
 * 【命中口径】
 *   ① 要点与用户答案**都先归一化**：去掉空白（空格 / 制表 / 换行）与常见中英文标点
 *      （，。、；：？！“”‘’（）《》【】[]{} 等），再转小写。
 *   ② 归一化后做**子串包含**判定：归一化后的要点出现在归一化后的答案里即算命中。
 *      （⇒ 「美好 生活」「美好生活，」都能命中要点「美好生活」）
 *   ③ hits 返回**要点原文**（essay.keywords 里的原字符串，不是归一化后的），
 *      顺序与 essay.keywords 一致。
 *   ④ total = essay.keywords.length（要点总数）。
 *   ⑤ 归一化后为空的要点（整条只有标点）**永远不算命中**，但仍计入 total
 *      （保守口径：宁可低估命中，不虚高）。
 *
 * 【档位映射】（与既有自评三档一一对齐，见 16-view-essay.js 的 xpMap）
 *   hits / total ≥ 0.99  ⇒ score = 3   （全中，对应「5-6分全中」）
 *   hits / total ≥ 0.50  ⇒ score = 2   （部分命中，对应「3-4分部分命中」）
 *   hits / total > 0     ⇒ score = 1   （框架，对应「1-2分框架」）
 *   hits / total = 0     ⇒ score = 0   （未命中）
 *
 * 【为什么 score = 0 表示「不给分」（而不是 0 分）】
 *   score = 0 有两种来源，**都不是「答错了」**：
 *     · 一个要点都没命中（用户答案里找不到任何采分点）⇒ 无法判定；
 *     · 该题**没有 keywords**（实测 741/775 覆盖 ⇒ 仍有 34 题无采分点）⇒ 无从比对。
 *   ⇒ score = 0 / covered = false 时，调用方**必须保留用户自评**这条路径，
 *     不能拿 0 分当成绩（否则那 34 题会被「自动判 0 分」误伤）。
 *     covered 字段就是给调用方用的开关：只有 covered === true 才允许用引擎给的分数。
 *
 * 【本批范围】
 *   本批（B3）**只交付引擎与专项套件**：纯函数、零依赖、**不接 UI**，
 *   应用界面行为**零变化**。UI 接入（用引擎分预填自评档位）在 **B4** 批做。
 *   ⇒ 因此本文件**不**被 src/manifest.json 收录（收录与否由主会话决定），
 *     专项套件直接读 **src/ 真相源**注入运行，不依赖构建产物。
 *
 * 【设计约束】
 *   · 纯函数：同样的 (essay, userText) ⇒ 同样的结果（不含随机数 / 时间戳）。
 *   · 绝不抛异常：入参缺失 / 类型不对 ⇒ 一律返回 {score:0, hits:[], total:0, covered:false}。
 *   · 零第三方依赖、零 DOM 依赖（不读写 localStorage、不碰 document）。
 */

// ⚠️ 本文件**刻意不加** 'use strict'：src/js/*.js 会被拼进同一个 <script>，
//    顶层 'use strict' 会让**整个应用**进入严格模式 ⇒ 可能改掉既有代码的宽松语义。
//    局部严格模式请用函数体内的 IIFE，不要在文件顶层加指令。

// 归一化用：需要剥离的字符（空白 + 常见中英文标点）。
// ⚠️ 名字带 essayScoring 前缀 ⇒ 与 src/js/15-view-settle.js 的 coverageNorm 不重名
//    （scripts/check-top-level-names.js 门禁：顶层符号跨文件重名 ⇒ 拼接后互相覆盖）。
const essayScoringStripRe = /[\s\u3000\u00a0，。、；：？！“”‘’（）《》〈〉【】〔〕—–…·「」『』,.\;:?!()\[\]{}<>\"'\`~￥%#@&*+=|\\/]/g;

/**
 * 归一化一段文本：去空白与标点 + 转小写。
 * @param {*} s 任意值（非字符串按空串处理）
 * @returns {string} 归一化后的字符串
 */
function essayScoringNorm(s) {
  if (s === null || s === undefined) return '';
  return String(s).toLowerCase().replace(essayScoringStripRe, '');
}

/**
 * 档位映射：命中数 + 要点总数 ⇒ 0/1/2/3。
 * @param {number} hitCount 命中要点数
 * @param {number} total 要点总数（> 0）
 * @returns {number} 0 | 1 | 2 | 3
 */
function essayScoringBand(hitCount, total) {
  if (!(total > 0) || !(hitCount > 0)) return 0;
  const ratio = hitCount / total;
  // ⚠️ 阈值**对齐既有 coverageCheck**（src/js/15-view-settle.js:377，v3.14.0 采分点自查）：
  //   ≥0.8 高分档 / ≥0.5 中档 / 其余低档。
  //   ⇒ 项目内「采分点命中率」只有**一套口径** ⇒ UI 上不会出现两个分数打架。
  if (ratio >= 0.80) return 3;   // 高分档（对应自评「5-6分全中」）
  if (ratio >= 0.50) return 2;   // 中档（对应自评「3-4分部分命中」）
  return 1;                      // 低档（对应自评「1-2分框架」）
}

/**
 * 主观题自动评分（按采分点子串命中）。
 *
 * @param {{keywords?: string[]}|null|undefined} essay 主观题对象（需要 .keywords）
 * @param {string} userText 用户自己写的答案
 * @returns {{score: number, hits: string[], total: number, covered: boolean}}
 *   score   0 | 1 | 2 | 3（0 = 未命中/无法判定 ⇒ 不给分）
 *   hits    命中的要点原文（按 essay.keywords 顺序）
 *   total   要点总数
 *   covered 是否给出了可用分数（score > 0）；false 时调用方应保留用户自评
 */
function scoreEssayByKeywords(essay, userText) {
  // 兜底返回：无题 / 无要点 / 无答案 ⇒ 一律不给分，**绝不抛异常**。
  const none = { score: 0, hits: [], total: 0, covered: false };
  if (!essay || typeof essay !== 'object') return none;

  const kws = essay.keywords;
  if (!Array.isArray(kws) || kws.length === 0) return none;

  if (typeof userText !== 'string') return none;
  const text = essayScoringNorm(userText);
  if (!text) return none;          // 空答案 / 只有标点 ⇒ 不给分

  // 有效采分点：**归一化后长度 ≥ 2**（单字要点不参与判定**也不进分母**）。
  //   ⚠️ 与既有 coverageCheck（15-view-settle.js:373）**同源**：
  //     「的」「是」这类单字要点若进分母，会把命中率压低并造成误判（宁可漏不误伤）。
  //   ⚠️ 非字符串要点同样不进分母（不是有效采分点）。
  const valid = [];
  for (let i = 0; i < kws.length; i++) {
    const kw = kws[i];
    if (typeof kw !== 'string') continue;
    const n = essayScoringNorm(kw);
    if (n.length < 2) continue;
    valid.push({ raw: kw, n: n });
  }
  if (!valid.length) return none;   // 没有有效采分点 ⇒ 不给分（交回用户自评）

  const hits = [];
  for (const k of valid) {
    if (text.indexOf(k.n) !== -1) hits.push(k.raw);   // 命中 ⇒ 记要点原文
  }

  const total = valid.length;
  const score = essayScoringBand(hits.length, total);
  return { score: score, hits: hits, total: total, covered: score > 0 };
}
