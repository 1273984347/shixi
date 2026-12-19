#!/usr/bin/env node
/**
 * scripts/build-app.js —— 从 src/ 源码构建单文件 index.html
 *
 * 为什么有这一步（v3.78.0 目录重构）：
 *   index.html 曾是 9000+ 行 / 2.2 MB 的单体（CSS 占 82% 体积、JS 占 15%），
 *   改一行要在大文件里定位、评审要跨 9000 行 diff、编辑器打开都卡。
 *   ⇒ 把**开发态源码**拆进 src/（styles/ + js/），index.html 改为**构建产物**。
 *
 * ⚠️ 产品承诺**不变**：index.html 仍是**单文件**（CSS/JS 全部内联）、
 *   零外部依赖、双击即用、file:// 可开 ⇒ 用户侧零感知，只是开发态更可维护。
 *   （桌面端本来就多文件分发：bank-ext.js / templates-book.js / assets/。）
 *
 * 构建方式：**纯文本按序拼接**（不做打包/压缩/改写）⇒
 *   产物与「手工把 src/ 拼起来」逐字相同，行为零变化。
 *   拼接顺序由 src/manifest.json 固定（文件顺序 = 原文顺序）⇒
 *   任何切分错位都会被 scripts/check-generated.js 的「真相源自证」当场判红。
 *
 * 用法：node scripts/build-app.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const OUT = path.join(ROOT, 'index.html');

/**
 * 构建 index.html 的内容（**纯函数**：只算不写盘）。
 * 供生成物门禁做「src/ 现构建结果 vs 入库产物」的反向自证复用 ⇒ 单一实现。
 * @returns {string} index.html 全文
 */
function build() {
  const manifest = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
  const template = fs.readFileSync(path.join(SRC, 'index.template.html'), 'utf8');
  const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
  // ⚠️ 用**替换函数**而非字符串：CSS/JS 里有大量 `$` 与 `\\`，字符串形式会被当替换模式。
  const css = manifest.styles.map(read).join('\n');
  const js = manifest.js.map(read).join('\n');
  const out = template
    .replace('@@STYLES@@', () => css)
    .replace('@@SCRIPTS@@', () => js);
  if (out.indexOf('@@STYLES@@') >= 0 || out.indexOf('@@SCRIPTS@@') >= 0) {
    throw new Error('模板占位符未被替换干净 ⇒ 构建失败');
  }
  // ⚠️ 产物行尾**统一归一为 LF**（与 .gitattributes 的 `text eol=lf` 对齐）：
  //   源文件工作区在 Windows 是 CRLF，若原样拼接 ⇒ 产物是 CRLF；
  //   而 git 入库时按 .gitattributes 转成 LF ⇒ **每次重建都是整文件 diff**（9083 行全红），
  //   真实漂移会被淹没。⇒ 构建期就归一，两边一致。
  return out.replace(/\r\n/g, '\n');
}

module.exports = { build, ROOT, SRC, OUT };

if (require.main === module) {
  const out = build();
  fs.writeFileSync(OUT, out, 'utf8');
  console.log('index.html 已从 src/ 构建生成:', (out.length / 1024).toFixed(0), 'KB');
}
