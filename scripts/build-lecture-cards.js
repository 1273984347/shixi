#!/usr/bin/env node
/**
 * scripts/build-lecture-cards.js —— 讲义 → 记忆卡产物（v3.84.0）
 *
 * 做什么：把**资料仓**（00504 艺术概论 / 05424 现代设计史 / 642 艺术学原理 / 808 艺术史综合）
 *   的讲义 md 抽成问答记忆卡，产出 src/data/lecture-cards.js（window.LECTURE_CARDS）。
 *
 * 为什么：
 *   · 资料仓 135 个 md 里**几乎没有答案标记**（实测仅 4 个文件带「答案：A」形态）⇒
 *     当题库接入需要人工补上千道答案，不现实。
 *   · 但讲义本体质量高、结构规整（「## 小节」→「### 标题」→ 要点列表）⇒ 抽成记忆卡，
 *     走既有**背卡 SRS**（翻面/拼字 + 遗忘曲线）⇒ 用户能像刷题一样背这 4 门课。
 *
 * 用法：node scripts/build-lecture-cards.js
 * 产物：src/data/lecture-cards.js（**生成物**，勿手改；改抽取规则请改 lib/lecture-cards.js）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { extractCourse, LECTURE_COURSES } = require('../lib/lecture-cards');
const { DEPOT_ROOT } = require('../lib/paths');

const DEPOT = path.join(ROOT, DEPOT_ROOT);
const out = {};
let total = 0;
for (const c of LECTURE_COURSES) {
  const r = extractCourse(DEPOT, c);
  out[c.cid] = { cid: c.cid, name: c.name, emoji: c.emoji, cards: r.cards };
  total += r.cards.length;
  console.log('讲义卡 ' + c.cid + ' ' + c.name + ': ' + r.cards.length + ' 张');
}
console.log('讲义卡合计: ' + total + ' 张');

// v5.0.x（开源计划 B2）· 空产物 fail-closed：此前源目录缺失时静默 exit 0 写出 0 张
if (total === 0) {
  console.error('✗ 讲义卡 0 张（源目录 ' + DEPOT + ' 缺失或为空）⇒ 拒绝写出空产物（fail-closed）');
  process.exit(1);
}

const header = '/* 自动生成：资料仓讲义记忆卡（源为 ' + DEPOT_ROOT + '/*.md；改抽取规则请改 lib/lecture-cards.js 后重跑 scripts/build-lecture-cards.js） */\n';
const js = header + 'window.LECTURE_CARDS = ' + JSON.stringify(out) + ';\n';
const outPath = path.join(ROOT, 'src', 'data', 'lecture-cards.js');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, js, 'utf8');
console.log('已写出 ' + path.relative(ROOT, outPath) + ' (' + Math.round(js.length / 1024) + 'KB)');
