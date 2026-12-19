/**
 * lib/paths.js —— 项目内**科目注册表与资料目录路径的唯一真相源**
 *
 * 为什么要有这个模块（v3.78.0 目录重构 → v3.82.0 多体系扩展）：
 *   ① 目录重构把 15 个资料目录收进了 `资料/` 子目录，而这些路径被**七个文件**硬编码
 *      ⇒ 路径散落 = 改目录必漏 = 题库管线扫不到源文件（产物静默变空）。
 *   ② 项目定位是**全国范围**（自考 + 考研等多体系）⇒ 「科目」不再只是三门自考课，
 *      而是**可注册制**：每门科目登记 { 目录、所属考试体系、是否已接入管线 }。
 *   ⇒ 集中到这里：改目录/接新科目只改一处，且门禁/测试可断言「这些路径真实存在」。
 *
 * 命名约定：
 *   MAT_ROOT   = 已接入题库管线的科目目录（parse_bank.js 扫描它们）
 *   DEPOT_ROOT = 未接入的资料仓（仅资料参考，不进管线）
 *   DOC_ROOT   = 项目文档类（分析报告/归档/考试资料/模拟题库）
 *
 * ⚠️ 「考试体系」与「科目」是**正交**的两件事：
 *   · 考试体系（examKind）= 时间轴上的目标 ⇒ 自考（一年两考期）/ 考研（一年一考期）
 *   · 科目（course）      = 内容集合 ⇒ 自考 3 门 + 考研 2 门
 *   ⇒ 同一门科目可能出现在不同体系的考期里（如「马原」既是自考 15044 也是考研 101 的内容），
 *   ⇒ **考期（tracks）不挂在科目上，挂在用户的目标上**。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// ---------- 数据根（v5.0.x · 开源计划 B2）----------
// 为什么可切换：私有仓的 资料/（真题 / 教材整理 / 讲义等个人资料）**不进公开仓**
//   ⇒ 公开仓提供一份公开最小样例 sample/（自编、非真题），管线与测试默认读它。
// 规则（确定性，无隐藏分支）：
//   ① 环境变量 SHIXI_DATA_ROOT（相对仓库根或绝对路径）优先；
//   ② 否则仓库根下存在 资料/ ⇒ 用 资料/（私有仓开发真相源）；
//   ③ 否则用 sample/（公开仓最小样例）。
const DATA_ROOT = (() => {
  const env = process.env.SHIXI_DATA_ROOT;
  if (env) return String(env).replace(/\\/g, '/').replace(/\/+$/, '');
  return fs.existsSync(path.join(ROOT, '资料')) ? '资料' : 'sample';
})();

// 已接入题库管线的科目目录（**parse_bank.js 的扫描源** ⇒ 路径错 = 产物空）
const MAT_ROOT = DATA_ROOT + '/已接入题库';

// ⚠️ 科目注册表：接新科目只在这里加一行。
//   dir      : 资料目录名（在 MAT_ROOT 或 DEPOT_ROOT 下）
//   sourceRoot: 可选，'depot' = 源文件在资料仓（资料型科目：进题库管线但不住在已接入目录）
//   essayOnly : 可选，true = 该科目只抽主观题（选择题无答案标记 ⇒ 不入单选池）
//   kind     : 所属考试体系（'selfexam' 自考 / 'postgrad' 考研）
//   inPipeline: 是否接入题库管线（true ⇒ parse_bank.js 扫描它）
//   note     : 口径说明（供审计/文档引用）
const COURSE_REGISTRY = {
  '15043': { dir: '15043_中国近现代史纲要',           kind: 'selfexam',  inPipeline: true  },
  '15044': { dir: '15044_马克思主义基本原理',         kind: 'selfexam',  inPipeline: true  },
  '15040': { dir: '15040_习近平新时代中国特色社会主义思想概论', kind: 'selfexam', inPipeline: true },
  '101':   { dir: '101_思想政治理论',                 kind: 'postgrad', inPipeline: true  },
  // v3.85.0：**资料型科目**——808 艺术史综合住在**资料仓**（不是已接入题库目录），
  //   但它的主观题带参考答案 ⇒ 值得进题库管线（可自评/默写）。
  //   ⇒ sourceRoot 指定源根；essayOnly 表示该科目**只抽主观题**（它的选择题无答案标记 ⇒ 不入单选池）。
  '808':   { dir: '808_艺术史综合',                    kind: 'selfexam',  inPipeline: true,
            sourceRoot: 'depot', essayOnly: true,
            // v3.96.0：808 的**选择题**有答案，但在**独立答案区**（'## 一、单项选择题' + '1. B 2. B …'）
            //   ⇒ 通用解析器认不出（答案全 null），且 takeOptions 硬编码 4 选项 ⇒ 5 选项题被丢
            //   ⇒ 走**单选专抽器** lib/lecture-single.js（题面 + 答案区回填，字母表 A~H）。
            //   ⚠️ 与 essayOnly **分列**：essayOnly 管「主观题走专抽器」，本字段管「单选走专抽器」，
            //   两者是不同维度（v3.85.0 曾因把两件事混在一起而走过弯路）。
            singleParser: 'lecture' },
  // v3.97.0：**00504 艺术概论**（资料型科目，与 808 同构）——
  //   源在资料仓（sourceRoot:'depot'），但客观题答案在**文末答案区**、主观题是「无题号标题 + 采分点」
  //   ⇒ 通用解析器全部吃不下（实测：无答案题 = 全部）⇒ 走**专抽器** lib/lecture00504.js。
  //   parser 字段驱动（注册表驱动 ⇒ 接新科目只改这一处）。
  '00504': { dir: '00504_艺术概论',                  kind: 'selfexam',  inPipeline: true,
            sourceRoot: 'depot', parser: 'lecture00504',
            // ⚠️ v3.97.0：00504 由**专抽器独占**（单选/多选/填空选词/主观题四类一起抽）
            //   ⇒ 必须让通用扫描**完全不过手**（essayOnly 拦主观题、singleParser 拦单选），
            //   否则通用解析器会额外抽出一批**无答案题**（实测 39 道）⇒ 破「无答案题为 0」底线。
            essayOnly: true, singleParser: 'lecture00504' },
  '201':   { dir: '201_英语（一）',                    kind: 'postgrad', inPipeline: true,
            // v3.82.0：科目专用解析器（考研英语：完形 Section I + 翻译 Part C）。
            //   常规解析器吃不下这两种题型——完形的「空」在文章段落里、题块是「N.」单独一行；
            //   翻译是中文原句 + 参考译文（属主观题）。注册表驱动 ⇒ 接新科目只改这一处。
            parser: 'postgradEnglish' }
};

// 已接入题库管线的科目代码（按注册表顺序）
const COURSE_DIRS = {};
for (const [cid, c] of Object.entries(COURSE_REGISTRY)) {
  if (c.inPipeline) COURSE_DIRS[cid] = c.dir;
}

// 已接入题库管线的科目代码（按注册表顺序，稳定）⇒ parse_bank.js 与频次层的 cid 循环统一取它。
const PIPELINE_COURSES = Object.keys(COURSE_REGISTRY).filter(cid => COURSE_REGISTRY[cid].inPipeline);

// ---------- 考试体系（examKind）----------
// 「体系」= 时间轴上的目标类型：自考一年两考期、考研一年一考期。
// ⚠️ 体系元信息在 Node 侧（本文件）与应用侧（src/js/01-constants.js）**各存一份**，
//    由 tests/course-registry-test.js 双向断言钉死（cid 集合一致 + kind 一致 + 目录真实存在）。
//    这是「单文件产物 + 构建期注册表」两条约束下的最小重复面，改一边必须跑该测试。
const EXAM_KINDS = {
  selfexam: { id: 'selfexam', name: '自学考试', shortName: '自考', emoji: '📗' },
  postgrad: { id: 'postgrad', name: '全国硕士研究生招生考试', shortName: '考研', emoji: '🎓' }
};

// ---------- 已公告的考期事实（人类月份 [y,m,d]）----------
// 供「考期管理」UI 一键建考期用；**不是**硬约束：
//   · 个别省份可能因节假日微调 ⇒ 用户可在个人页改考期（用户设置优先级高于本表）。
//   · 表外的考期（如 2028 年）由用户手动新建。
// 事实来源（2026-11 核查官方公告）：
//   自考 2027 上半年 4/10–4/11 —— 重庆市教育考试院官方系统 + 新疆教育考试院 2026-11-02 + 教育部统一安排
//   自考 2027 下半年 10/23–10/24 —— 新疆教育考试院 2026-11-02
//   考研 2027 届初试 12/19–12/20 —— 教育部 2026-11-13「2027年全国硕士研究生招生考试安全工作视频会」
const EXAM_SEASONS = {
  selfexam: [
    { id: '2027-04', label: '2027年4月', examDay: [2027, 4, 10] },
    { id: '2027-10', label: '2027年10月', examDay: [2027, 10, 23] }
  ],
  postgrad: [
    { id: '2026-12', label: '2026年12月（2027届初试）', examDay: [2026, 12, 19] }
  ]
};

// 未接入的资料仓（仅存档参考）
const DEPOT_ROOT = DATA_ROOT + '/资料仓';
const DEPOT_DIRS = [
  '00504_艺术概论',
  '05424_现代设计史',
  '0英语',
  '204_英语（二）',
  '642_艺术学原理',
  '808_艺术史综合'
];

// 项目文档类
const DOC_ROOT = DATA_ROOT + '/项目文档';
const DOC_DIRS = ['分析报告', '归档', '考试资料', '模拟题库'];

/**
 * 一门科目的**相对路径**（仓库根起算，用 '/' 分隔）。
 * ⚠️ 科目可能住在 MAT_ROOT（已接入管线）或 DEPOT_ROOT（资料仓）⇒ 按注册表判定归属。
 * @param {string} cid 科目代码
 * @returns {string} 相对路径
 */
function courseDir(cid) {
  const reg = COURSE_REGISTRY[cid];
  if (!reg) throw new Error('未知科目代码: ' + cid);
  // v3.85.0：sourceRoot 可显式指定源根（资料型科目住在**资料仓**却要进题库管线）
  const root = reg.sourceRoot === 'depot' ? DEPOT_ROOT : (reg.inPipeline ? MAT_ROOT : DEPOT_ROOT);
  return root + '/' + reg.dir;
}

/**
 * 科目目录下的子路径（教材整理/补充/真题 等）。
 * @param {string} cid 科目代码
 * @param {...string} parts 子路径片段
 * @returns {string} 相对路径
 */
function coursePath(cid, ...parts) {
  return [courseDir(cid)].concat(parts).join('/');
}

/** 项目文档子目录的相对路径（如 '分析报告'）。 */
function docDir(name) {
  if (DOC_DIRS.indexOf(name) < 0) throw new Error('未知文档目录: ' + name);
  return DOC_ROOT + '/' + name;
}

/**
 * 某考试体系下的全部科目代码。
 * @param {string} kind 'selfexam' | 'postgrad'
 * @returns {string[]}
 */
function coursesOfKind(kind) {
  return Object.keys(COURSE_REGISTRY).filter(cid => COURSE_REGISTRY[cid].kind === kind);
}

/**
 * 已接入题库管线的科目代码（注册表顺序）。
 * @returns {string[]}
 */
function coursesInPipeline() {
  return PIPELINE_COURSES.slice();
}

/**
 * 某体系的**已公告考期**清单。
 * @param {string} kind 'selfexam' | 'postgrad'
 * @returns {Array<{id:string,label:string,examDay:number[]}>}
 */
function seasonsOfKind(kind) {
  return (EXAM_SEASONS[kind] || []).map(s => ({ id: s.id, label: s.label, examDay: s.examDay.slice() }));
}

/**
 * 项目内**全部**资料目录的一级分类（用于测试断言「资料不散落在根目录」）。
 * @returns {string[]}
 */
function allMaterialDirs() {
  return [MAT_ROOT, DEPOT_ROOT, DOC_ROOT];
}

module.exports = {
  ROOT, DATA_ROOT, MAT_ROOT, DEPOT_ROOT, DOC_ROOT,
  COURSE_DIRS, COURSE_REGISTRY, DEPOT_DIRS, DOC_DIRS,
  EXAM_KINDS, EXAM_SEASONS, PIPELINE_COURSES,
  courseDir, coursePath, docDir, coursesOfKind, coursesInPipeline, seasonsOfKind, allMaterialDirs
};
