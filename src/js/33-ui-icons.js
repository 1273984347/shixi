// ============ 界面图标接入层（v4.2.0 · F 档）============
// 用户 2026-11-28 明令：全站禁用 emoji 作为图标 ⇒ 统一走插画 PNG。
//
// ⚠️ **本文件是唯一的图标渲染入口** —— 别在别处直接写 <img src="assets/icons/...">，
//    统一调 uiIcon()，这样换素材/加尺寸变体只改一处。
//
// ⚠️ **路径来自 UI_ICON_PATHS（字面量路径表）**：scripts/build-single.js 靠**源码文本层**的
//    正则把 assets/icons/ 下的路径换成 data URI；路径必须是完整字面量 ⇒ 查表而非拼接。
//    ⚠️ 拼接式路径（"assets/icons/ui/" + key + ".png"）在源码里不是字面量 ⇒ 正则匹配不到
//    ⇒ 手机单文件版保留相对路径 ⇒ **破图**（v4.1.0 踩过的同款坑）。
//
// ⚠️ **桌面端走外链**（assets/icons/ui/*.png）：v4.1.0 实测 165 KB base64 内联 ⇒ LCP +102%；
//    本清单 86 张共 115 KB（32 色调量化），内联仍会挤占体积预算 ⇒ 桌面端必须外链。
//    ⇒ 手机版由 build-single.js 在**打包时**换成 data URI ⇒ 手机端零外链、不破图。

// 节点徽标的「科目色圆底 + 白色章节序号」渲染（章节级节点共用，零素材成本）
// ⚠️ 序号由**节点在所属树中的位置**现算 ⇒ 不写死数字（树变了序号自动跟着变）。
function nodeSeqBadge(text, cls) {
  return '<span class="node-seq' + (cls ? ' ' + cls : '') + '">' + escapeHTML(String(text)) + '</span>';
}

/**
 * 插画图标（通用位）
 * @param {string} key  UI_ICON_PATHS 里的语义 key
 * @param {string} cls  附加类名（可空）
 * @param {string} alt  无障碍文本（默认空 —— 图标是装饰性的，文字已在旁边）
 */
function uiIcon(key, cls, alt) {
  const p = (typeof UI_ICON_PATHS !== "undefined") ? UI_ICON_PATHS[key] : null;
  if (!p) {
    // ⚠️ 缺 key ⇒ 返回空串（不抛错，避免整个视图崩）；门禁会抓到未登记的用法
    return "";
  }
  return '<img class="ui-icon' + (cls ? ' ' + cls : '') + '" src="' + p + '" alt="'
    + (alt || "") + '" width="96" height="96" decoding="async">';
}

/**
 * 节点徽标（知识树 / 年份树）
 * @param {string} nodeId  节点 id
 * @param {number} seq     章节序号（章节级节点用；题型级节点可传 0）
 * @param {string} cls     附加类名
 * ⚠️ 章节级（seq）⇒ 科目色圆底 + 白色序号；题型级 ⇒ 对应题型插画。
 */
function nodeIcon(nodeId, seq, cls) {
  const kind = (typeof NODE_ICON_TYPE !== "undefined") ? NODE_ICON_TYPE[nodeId] : null;
  if (kind === "seq") {
    return nodeSeqBadge(seq, cls);
  }
  if (kind) {
    return uiIcon(kind, cls);
  }
  // review 类节点（多棵树重名）
  if (nodeId === "review") {
    return uiIcon(NODE_ICON_REVIEW, cls);
  }
  return nodeSeqBadge(seq, cls);
}
