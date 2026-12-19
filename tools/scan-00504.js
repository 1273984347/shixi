'use strict';
/**
 * tools/scan-00504.js —— 00504 艺术概论**题源体检工具**（v3.97.0）
 *
 * 用专抽器扫资料目录，打印分文件题量/节点分布/样本/无答案统计。
 * 用途：源文件补录或改写后，先跑它看「抽到了多少、归到哪个节点、有没有丢题」，
 *       比直接 `node parse_bank.js` 的全局输出更聚焦（只关心 00504）。
 * 只读，不写任何产物。
 */
const path = require('path');
const { scanCourse00504 } = require('../lib/lecture00504.js');

const root = path.resolve(__dirname, '..', '资料', '资料仓', '00504_艺术概论');
const r = scanCourse00504(root);

console.log('=== 分文件 ===');
for (const f of r.files) {
  console.log(f.file + '  单选' + f.count.single + ' 多选' + f.count.multi + ' 填空' + f.count.cloze + ' 主观' + f.count.essays
    + '  stats=' + JSON.stringify(f.stats));
}
console.log('=== 合计 ===');
console.log('single=' + r.single.length + ' multi=' + r.multi.length + ' cloze=' + r.cloze.length + ' essays=' + r.essays.length);
console.log('clozeStats=' + JSON.stringify(r.clozeStats));

const byNode = {};
for (const q of r.single.concat(r.multi).concat(r.cloze).concat(r.essays)) {
  byNode[q.nodeId] = (byNode[q.nodeId] || 0) + 1;
}
console.log('=== 节点分布 ===');
console.log(Object.entries(byNode).sort().map(([k, v]) => k + '=' + v).join('  '));

const noAns = r.single.filter(q => !q.ans).length + r.multi.filter(q => !q.ans).length + r.cloze.filter(q => !q.ans).length;
console.log('无答案题=' + noAns);
const badOpt = r.single.filter(q => !q.opts || q.opts.length < 4).length + r.multi.filter(q => !q.opts || q.opts.length < 4).length;
console.log('选项不足4=' + badOpt + '  填空无候选=' + r.cloze.filter(q => !q.opts || q.opts.length !== 4).length);

console.log('=== 单选样本 3 ===');
r.single.slice(0, 3).forEach(q => console.log('  [' + q.src + ' #' + q.idx + '] ' + q.stem.slice(0, 40) + ' | opts=' + q.opts.length + ' ans=' + q.ans + ' node=' + q.nodeId));
console.log('=== 多选样本 3 ===');
r.multi.slice(0, 3).forEach(q => console.log('  [' + q.src + ' #' + q.idx + '] ' + q.stem.slice(0, 36) + ' | opts=' + q.opts.length + ' ans=' + q.ans));
console.log('=== 填空样本 3 ===');
r.cloze.slice(0, 3).forEach(q => console.log('  [' + q.src + ' #' + q.idx + '] ' + q.stem.slice(0, 36) + ' | opts=' + JSON.stringify(q.opts) + ' ans=' + q.ans));
console.log('=== 主观题样本 3 ===');
r.essays.slice(0, 3).forEach(q => console.log('  [' + q.src + '] ' + q.type + ' score=' + q.score + ' node=' + q.nodeId + ' | ' + q.stem.slice(0, 34) + ' | ans=' + q.answer.slice(0, 30).replace(/\n/g, ' ')));
