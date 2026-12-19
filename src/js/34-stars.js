// ============ 难度星级显示层（v4.2.0 · F 档）============
// 用户 2026-11-28 明令：全站禁用 emoji 作为图标 ⇒ 题面 ⭐⭐⭐ 改用 **SVG 星形**。
//
// ⚠️ **为什么用 SVG 而不是字符**：⭐/☆ 是 emoji（U+2B50 / U+2606）⇒ 在界面上属于「emoji 图标」；
//   且字符的描边粗细不可控、跨 DPI 发虚（与 v3.29.1 判分条图标同款理由）。
//
// ⚠️ **两种数据形态都要认**（读路径兼容写路径变更）：
//   · 新数据：diff = 数字等级 1~5（v4.2.0 起解析器输出）
//   · 旧数据：diff = 星串 "⭐⭐⭐"（用户旧备份 / 旧题库产物）
//   ⇒ diffLevel() 统一归一化；显示层只认归一化后的数字。

// SVG 星形（实心 / 空心）。viewBox 用 24×24，路径为标准五角星。
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.4l-5.8 3 1.1-6.4-4.7-4.6 6.5-.9z" fill="currentColor"/></svg>';
const STAR_SVG_EMPTY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.4L12 17.4l-5.8 3 1.1-6.4-4.7-4.6 6.5-.9z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

/**
 * 归一化难度等级 → 数字 0~5
 * @param {*} diff  数字等级（新）/ 星串 "⭐⭐⭐"（旧）/ 空
 * @returns {number} 0 = 无难度标注
 */
function diffLevel(diff) {
  if (diff == null || diff === "") return 0;
  if (typeof diff === "number") return diff > 0 ? diff : 0;
  const s = String(diff);
  // 旧星串形态：数星星个数
  const starCount = (s.match(/\u2b50/g) || []).length;
  if (starCount) return starCount;
  // 兜底：纯数字字符串
  const n = parseInt(s, 10);
  return isNaN(n) ? 0 : (n > 0 ? n : 0);
}

/**
 * 星级徽标 HTML（n 颗实心 + (total-n) 颗空心）
 * @param {number} n     实心星数
 * @param {number} total 总星数（默认 3）
 */
function starBadges(n, total) {
  const t = total || 3;
  let out = "";
  for (let i = 1; i <= t; i++) {
    out += '<span class="star' + (i <= n ? "" : " empty") + '">' + (i <= n ? STAR_SVG : STAR_SVG_EMPTY) + "</span>";
  }
  return out;
}

/**
 * 节点/题面星级（旧 stars(n) 的替代）
 * @param {number} n 实心星数
 * @param {number} total 总星数（默认 3）
 */
function stars(n, total) {
  return starBadges(n, total);
}
