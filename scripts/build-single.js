/**
 * 构建手机单文件版：把 bank-ext.js 内联进 index.html，产出 shixi-mobile.html
 * 用法：node scripts/build-single.js   （产物可直接发给手机，浏览器打开即用）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const bank = fs.readFileSync(path.join(ROOT, 'bank-ext.js'), 'utf8');
const tag = '<script src="bank-ext.js"></script>';
if (!html.includes(tag)) { console.error('未找到 bank-ext 引用标签'); process.exit(1); }
// 构建信息注入（v3.19.0）：手机版个人页显示"题库快照"日期，核对题库新旧不再靠记忆。
// 用本地时间串而非 ISO——footer 直接 slice(0,10) 取日期，避免 UTC 偏移让凌晨构建显示前一天。
//
// v3.47.0：**构建时刻与门禁解耦**
//   · SOURCE_DATE_EPOCH 存在时按它取时间（标准可复现构建约定，秒级 epoch）；
//     否则用**本地构建时刻**——它准确反映"这份产物是什么时候做的"（个人页「题库快照」显示的就是它）。
//   · ⚠️ 产物里的构建时刻**必然早于**把它入库的那次提交（先有鸡还是先有蛋：提交前构建 ⇒ 时刻属于
//     上一个提交；提交后重建 ⇒ 产物又变了还得再提交……）。因此**生成物门禁必须排除这一行**——
//     见 scripts/check-generated.js。排除后门禁仍能准确判出「改了源码/题源却忘了重建」。
//   · 另：parse_bank.js 的源文件遍历已排序 ⇒ Windows/Linux 产出字节一致（跨平台噪声的另一来源）。
const pad2 = n => String(n).padStart(2, '0');
const fmtStamp = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function buildStamp() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch && /^\d+$/.test(epoch)) return fmtStamp(new Date(Number(epoch) * 1000));
  return fmtStamp(new Date());
}
const localStamp = buildStamp();
const verMatch = html.match(/VERSION:\s*"([\d.]+)"/);
if (!verMatch) { console.error('未从 index.html 解析到 Store.VERSION'); process.exit(1); }
if (/<\/script/i.test(bank)) { console.error('bank-ext.js 含 </script，内联会提前终止脚本标签，拒绝构建'); process.exit(1); }
const stamp = '<script>window.__BUILD_TS__=' + JSON.stringify(localStamp)
            + ';window.__BUILD_V__=' + JSON.stringify(verMatch[1]) + ';</script>';
// v3.20.1 C1：函数形态 replace——替换串不再解释 $&/$'/$` 等特殊序列，bank 内容带 $ 也不会产出损坏构建
// v3.39.0：templates-book.js（三科答题模板）一并内联，手机版与桌面版内容一致
const tpl = fs.readFileSync(path.join(ROOT, 'templates-book.js'), 'utf8');
const tplTag = '<script src="templates-book.js"></script>';
if (!html.includes(tplTag)) { console.error('未找到 templates-book 引用标签'); process.exit(1); }
if (/<\/script/i.test(tpl)) { console.error('templates-book.js 含 </script，内联会提前终止脚本标签，拒绝构建'); process.exit(1); }
// v3.76.0（阶段 5）：shixi-core 内核**已内联在 index.html 内**（真相源即 index.html 的
//   shixi-core:begin/end 标记段），故此处**无需**再内联一次（index.html 本身零外链）。
//   packages/shixi-core/index.js 是从 index.html 抽取出的**生成物**，供 Node 侧 require
//   （测试 / 未来服务端）使用 —— 它不是 index.html 的加载依赖。
const out = html.replace(tag, () => '<script>\n' + bank + '\n</script>\n' + stamp)
                .replace(tplTag, () => '<script>\n' + tpl + '\n</script>\n');
// v3.72.0：本地图片内联为 data URI。
// 为什么必须内联：手机单文件版是「单独发给手机、浏览器打开即用」的产物，
// 外链的 assets/ 目录在手机上根本不存在 ⇒ 引用必碎（Hero 横幅整块空白、还留一个破图占位）。
// 只内联 assets/banners/light/（5 张轻量版共约 240 KB）、assets/cards/light/（7 张轻量版共约 123 KB）
//   与 assets/materials/light/（4 张轻量版共约 173 KB，v4.4.0 新增：海报 ×2 / 装饰底图 / 空态插画）；
// 2K / 1K 母版不内联（会撑到 11 MB+）。
// ⚠️ v4.1.0（E 档）：**课程封面走字面量文件路径**（不走 COURSE_ICONS 那套 data URI 常量）——
//   实测把 165 KB 封面 base64 内联进 index.html ⇒ **LCP 260ms → 528ms（+102%）**
//   （对照实验：摘掉内联重建 ⇒ LCP 292ms / FCP 56ms，确认归因）。
//   根因：封面**只在个人页用**，首屏根本不需要 ⇒ 让首屏白白下载+解析 165 KB 字符串不合理。
//   ⇒ 桌面端 index.html 走**外部相对路径**（assets/cards/light/*.jpg，与 Hero 同机制）⇒ 首屏零负担；
//     手机单文件版由**本步骤**在打包时把路径换成 data URI ⇒ 手机端仍然零外链、不破图。
// 函数形态 replace：替换串里的 $ 序列不会被当特殊引用解释（v3.20.1 C1 同款坑）。
// v4.4.0：扩展到 assets/materials/light/（个人页海报 / 成就区装饰底图 / 错题本空态插画）。
//   ⚠️ 只加 **light/** 一层：母版 4K 有 12.7 MB，内联进手机版会撑到 20 MB+。
//   ⚠️ 只认 <img src> 字面量 ⇒ CSS 里的 url() 不覆盖 ⇒ 新素材必须走 <img>（已在样式注释里写死）。
const LOCAL_IMG_RE = /(<img\b[^>]*\ssrc=")(assets\/(?:banners|cards|materials)\/light\/[^"]+)(")/g;
let inlinedImgs = 0;
const missingImgs = [];
let outFinal = out.replace(LOCAL_IMG_RE, (m, pre, rel, post) => {
  const abs = path.join(ROOT, rel.split('/').join(path.sep));
  if (!fs.existsSync(abs)) { missingImgs.push(rel); return m; }
  inlinedImgs++;
  const b64 = fs.readFileSync(abs).toString('base64');
  return pre + 'data:image/jpeg;base64,' + b64 + post;
});
// v4.2.0（F 档）：**界面图标**（assets/icons/ui/*.png）也要内联 —— 手机版是单独发给手机、
//   浏览器打开即用的单文件，外链的 assets/ 目录在手机上根本不存在 ⇒ 引用必碎。
//   ⚠️ 匹配口径：扫**源码文本层**的完整字面量路径（scripts/build-ui-icons.js 逐个展开写出来的）。
//      若写成拼接式路径 ⇒ 匹配不到 ⇒ 手机版破图（v4.1.0 踩过的同款坑）。
//   ⚠️ MIME 按扩展名判（png / jpg），不能一律写死 jpeg。
// ⚠️ v4.3.0：文件名含下划线（<key>_opt.png）⇒ 字符类必须带 _，否则匹配不到 ⇒ 手机端图标全破图
const UI_ICON_RE = /("|')(assets\/icons\/ui\/[a-z0-9_-]+\.png)\1/g;
let inlinedIcons = 0;
outFinal = outFinal.replace(UI_ICON_RE, (m, q, rel) => {
  const abs = path.join(ROOT, rel.split('/').join(path.sep));
  if (!fs.existsSync(abs)) { missingImgs.push(rel); return m; }
  inlinedIcons++;
  const b64 = fs.readFileSync(abs).toString('base64');
  const mime = rel.endsWith('.png') ? 'image/png' : 'image/jpeg';
  return q + 'data:' + mime + ';base64,' + b64 + q;
});
if (missingImgs.length) {
  // 缺图照样出包 ⇒ 手机端 Hero 静默空白，比构建失败更难查 ⇒ 直接拒绝构建
  console.error('本地图片缺失，拒绝构建（手机版会出破图）: ' + missingImgs.join(', '));
  process.exit(1);
}
fs.writeFileSync(path.join(ROOT, 'shixi-mobile.html'), outFinal, 'utf8');
console.log('shixi-mobile.html 构建完成:', (outFinal.length / 1024).toFixed(0), 'KB（已内联 ' + inlinedImgs + ' 张横幅/封面 + ' + inlinedIcons + ' 个界面图标）');
