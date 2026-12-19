// 架构图截图工具：逐图渲染 PNG 供人工目检（产物落 tmpe/，已 gitignore）
//
// 用法：node tools/arch-shots.js [图集html路径]
//   省略参数时用默认图集 docs/architecture/zk-quiz-architecture-diagrams.html
//   输出目录按图集名分子目录：tmpe/arch-shots/<stem>/figN.png（多图集互不覆盖）
// 退出码：0 = 无 bbox 溢出；1 = 存在溢出（打印具体元素）
const { openProbe } = require('./_probe');
const path = require('path');
const fs = require('fs');

(async () => {
  const arg = process.argv[2];
  const src = arg
    ? path.resolve(process.cwd(), arg)
    : path.resolve(__dirname, '../docs/architecture/zk-quiz-architecture-diagrams.html');
  if (!fs.existsSync(src)) {
    console.error('[FAIL] 图集不存在：' + src);
    process.exit(1);
  }
  const stem = path.basename(src).replace(/\.html?$/i, '');
  const outDir = path.resolve(__dirname, '../tmpe/arch-shots', stem);
  fs.mkdirSync(outDir, { recursive: true });
  console.log('src = ' + src);
  console.log('out = ' + outDir);

  const { browser, page, errors } = await openProbe({ pageOpts: { viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2 }, settleMs: 600, autoDialog: false, url: 'file:///' + src.replace(/\\/g, '/'), label: "arch-shots" });

  const svgs = await page.locator('svg').all();
  console.log('svg count =', svgs.length);
  for (let i = 0; i < svgs.length; i++) {
    const file = path.join(outDir, `fig${i + 1}.png`);
    await svgs[i].screenshot({ path: file });
    console.log('shot ->', file);
  }

  // 量测：检查每个 svg 是否有子元素溢出 viewBox
  const overflow = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('svg').forEach((svg, idx) => {
      const vb = svg.viewBox.baseVal;
      svg.querySelectorAll('rect,text,path,line,circle').forEach(el => {
        let b;
        try { b = el.getBBox(); } catch (e) { return; }
        if (b.width === 0 && b.height === 0) return;
        if (b.x < vb.x - 1 || b.y < vb.y - 1 || b.x + b.width > vb.x + vb.width + 1 || b.y + b.height > vb.y + vb.height + 1) {
          out.push(`fig${idx + 1} ${el.tagName} bbox=(${b.x.toFixed(1)},${b.y.toFixed(1)},${b.width.toFixed(1)},${b.height.toFixed(1)}) text="${(el.textContent || '').slice(0, 28)}"`);
        }
      });
    });
    return out;
  });
  console.log('--- overflow (' + overflow.length + ') ---');
  overflow.forEach(o => console.log(o));
  console.log('--- errors (' + errors.length + ') ---');
  errors.forEach(e => console.log(e));

  await browser.close();
  if (overflow.length) {
    console.log('FAIL 存在 bbox 溢出 ' + overflow.length + ' 处');
    process.exit(1);
  }
  console.log('PASS 无 bbox 溢出');
  process.exit(0);
})();
