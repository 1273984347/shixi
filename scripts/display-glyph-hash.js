/**
 * scripts/display-glyph-hash.js —— display 字形清单的**源码指纹**（共用模块）
 *
 * ⚠️ 指纹只覆盖**含 `.zk-display` 的 src/js 文件** + `src/index.template.html`：
 *   若把整个 src/js 都算进去，改个版本号（03-store.js）也会触发「清单过期」误判红
 *   （v3.107.0 首跑即踩）。⇒ 指纹的语义 = 「display 使用点有没有变」。
 *
 * ⚠️ 收集脚本与门禁脚本**必须用同一份实现**（算法漂移 ⇒ 永远判红或永远判绿）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');

function displaySrcHash() {
  const h = crypto.createHash('sha256');
  const jsDir = path.join(ROOT, 'src', 'js');
  const targets = [];
  const picked = [];
  for (const fn of fs.readdirSync(jsDir).sort()) {
    if (!fn.endsWith('.js')) continue;
    const p = path.join(jsDir, fn);
    let txt = '';
    try { txt = fs.readFileSync(p, 'utf8'); } catch (e) { continue; }
    if (txt.indexOf('zk-display') < 0) continue;
    targets.push(p);
    // ⚠️ **只哈希含 .zk-display 的那些行**，而不是整个文件：
    //   否则改动同文件的**其他内容**（如一页纸的考期文案）也会触发「清单过期」误判红
    //   （v3.108.0 首跑即踩：改了 07-view-keypoints.js 的 op-sub ⇒ 指纹变了但 display 用字没变）。
    for (const line of txt.split(/\r?\n/)) {
      if (line.indexOf('zk-display') >= 0) picked.push(fn + '::' + line.trim());
    }
  }
  const tpl = path.join(ROOT, 'src', 'index.template.html');
  if (fs.existsSync(tpl)) {
    const txt = fs.readFileSync(tpl, 'utf8');
    if (txt.indexOf('zk-display') >= 0) {
      targets.push(tpl);
      for (const line of txt.split(/\r?\n/)) {
        if (line.indexOf('zk-display') >= 0) picked.push('index.template.html::' + line.trim());
      }
    }
  }
  picked.sort();
  for (const s of picked) h.update(s);
  return { hash: h.digest('hex'), files: targets.map(p => path.relative(ROOT, p).split(path.sep).join('/')), lines: picked.length };
}

module.exports = { displaySrcHash, ROOT };