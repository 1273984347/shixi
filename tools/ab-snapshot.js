/**
 * tools/ab-snapshot.js —— 重构 A/B 对照装置（阶段 1 安全网）
 *
 * 用途：巨型函数拆分（TD-08 续做）与存储层版本化（阶段 1-A）都是**改渲染路径**的活，
 * 而本项目的正确性判据是「用户看到的界面逐字不变」。肉眼比不了，必须机器比。
 *
 * 做法：对**同一批确定性场景**，分别在「重构前」与「重构后」两份 index.html 上
 *   渲染每个视图，取 #app-main 的 innerHTML 逐字快照，写进 JSON。
 *   两份快照逐字相等 ⇒ 渲染结果零变化；不等 ⇒ 精确定位到哪个视图、差在第几个字符。
 *
 * 确定性保障（否则快照不可比）：
 *   ① 所有相对时间输入固定（Date.now 注入为固定基准，见 FIXED_NOW）；
 *   ② 随机源（抽题/选项乱序）由页面内 mulberry32 固定种子接管；
 *   ③ 种子数据（Store.data）显式构造，不依赖任何持久化残留；
 *   ④ 每次快照前重新 load，避免上一次渲染的内存态污染。
 *
 * 用法：
 *   node tools/ab-snapshot.js capture <html路径> <输出json>   # 采基线
 *   node tools/ab-snapshot.js compare <jsonA> <jsonB>         # 比对，退出码 0=一致 1=有差异
 *
 * 输出 JSON 结构：{ meta:{...}, views:{ 视图名: {html, len} } }
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// 固定时间基准：2026-03-15T08:00:00Z。所有依赖「今天」的渲染（热度图、报告窗口、
// 考期倒计时、连续打卡）都以它为准 ⇒ 两次快照跨天跑也逐字可比。
const FIXED_NOW = Date.parse('2026-03-15T08:00:00Z');

/**
 * 每个场景 = 一个确定性页面状态。
 * seed：在页面里构造的 Store.data 种子（不同视图需要不同数据量才有意义）。
 * act：在页面里执行的动作序列（切视图/开会话等）。
 */
const SCENES = [
  {
    name: 'map-knowledge',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.currentView = 'map'; App.currentTree = 'knowledge'; renderMain(); }
  },
  {
    name: 'map-year',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.currentView = 'map'; App.currentTree = 'year'; renderMain(); }
  },
  {
    name: 'profile',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.currentView = 'profile'; renderMain(); }
  },
  {
    name: 'stats',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.currentView = 'stats'; renderMain(); }
  },
  {
    name: 'keypoints',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.currentView = 'keypoints'; renderMain(); }
  },
  {
    name: 'onepager',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.currentView = 'onepager'; renderMain(); }
  },
  {
    name: 'cards-decklist',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => { App.cardSession = null; App.currentView = 'cards'; renderMain(); }
  },
  {
    name: 'cards-practice',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      const decks = buildCardDecks(App.currentCourse);
      const deck = decks.find(d => d.cards && d.cards.length) || decks[0];
      App.cardSession = { queue: deck.cards.slice(0, 3), total: 3, flipped: false, ok: 0, forgot: 0, mode: 'flip', spell: null, ns: deck.ns, deckId: deck.id };
      App.currentView = 'cards'; renderMain();
    }
  },
  {
    // ⚠️ 答题场景必须走**真实入口** startQuiz()，不能手工塞 App.currentQuiz 再 renderMain()：
    // renderMain 的半会话自愈（v3.41.0）会检查 DOM 里有没有 .quiz-view —— 手工塞状态时
    // DOM 还没有答题视图 ⇒ 被判定为「上次渲染抛错的残状态」⇒ App.currentQuiz 被清掉、
    // 回落到地图视图 ⇒ 快照采到的其实是地图（首版装置踩过：quiz 视图与 map 逐字同长）。
    name: 'quiz-unanswered',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
      startQuiz();
    }
  },
  {
    name: 'quiz-answered',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
      startQuiz();
      // 走真实作答路径：选中 + 提交 ⇒ 判分条/解析由产品代码渲染，不是手搓 DOM
      const q = App.currentQuiz;
      q.selected = q.questions[0].ans || 'A';
      submitAnswer();
    }
  },
  {
    // v3.84.0：考研体系场景（多考期 / 5 门科目 / 多选题型都必须在快照覆盖范围内）
    name: 'map-knowledge-postgrad',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      Store.addTrack({ kind: 'postgrad', label: '考研 2026年12月', examDay: [2026, 12, 19] });
      App.currentView = 'map'; App.currentTree = 'knowledge'; App.currentCourse = '101';
      renderHeader(); renderMain();
    }
  },
  {
    name: 'profile-postgrad',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      Store.addTrack({ kind: 'postgrad', label: '考研 2026年12月', examDay: [2026, 12, 19] });
      App.currentView = 'profile'; renderMain();
    }
  },
  {
    name: 'quiz-multi-postgrad',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      Store.addTrack({ kind: 'postgrad', label: '考研 2026年12月', examDay: [2026, 12, 19] });
      App.currentCourse = '101';
      App.currentNode = { course: '101', type: 'knowledge', id: 'ma-yuan' };
      startQuiz();
      // 跳到第一道**多选题**并选中其中两项 ⇒ 快照覆盖多选交互态（可多选 + 高亮）
      const q = App.currentQuiz;
      const i = q.questions.findIndex(x => x.multi);
      if (i >= 0) {
        q.index = i;
        const a = String(q.questions[i].ans || 'AB');
        q.selected = a.slice(0, 2);
        renderQuiz();
      }
    }
  },
  {
    name: 'quiz-exam-mode',
    seed: { xp: 1200, level: 3, streak: 6, wrong: 2, daily: 5, cards: 3 },
    act: () => {
      App.currentCourse = '15043';
      App.currentNode = { course: '15043', type: 'knowledge', id: 'opium-war' };
      startQuiz();
      // 冲刺模式：进度条/倒计时/交卷按钮的渲染分支与练习模式不同
      App.currentQuiz.mode = 'exam';
      App.currentQuiz.questions = App.currentQuiz.questions.slice(0, 3);
      renderQuiz();
    }
  }
];

async function capture(htmlPath, outPath) {
  const browser = await chromium.launch();
  const errors = [];
  const views = {};
  for (const scene of SCENES) {
    const page = await browser.newPage();
    // ⚠️ v3.100.0（E1 修复）：A/B 快照一律在 **reduced-motion 上下文**下采集。
    //   根因（实测，勿凭猜）：GSAP 的 gs.from()/fromTo() 会**同步**写入起始 inline
    //   （immediateRender），而旧口径在场景动作执行后**同一 tick**就取 innerHTML
    //   ⇒ 捕到的是动效**中间态**的运行时 inline（transform/translate/rotate/scale/opacity）。
    //   这些属性在动效**落定后**会被 clearProps 清掉（视图入场层实测零残留）
    //   ⇒ 它们**不是用户可见界面**，却让「用户可见界面逐字不变」这条判据在动效接入后
    //   直接判红（v3.99.0 接入视图入场动效 ⇒ 14 个视图红 11）。
    //   ⇒ 改用 reduce 上下文：项目的降级通道「一个 tween 都不播」⇒ 零 inline 残留
    //   ⇒ 采集面回到「纯 CSS 界面」，与动效接入前的基线**同面可比**；
    //   且判据**更强**（无动效偏好下界面不变 ⇒ 有动效时的界面更不会变）。
    //   ⚠️ 必须设在 goto **之前**：matchMedia 条件要在页面加载时就已确定。
    await page.emulateMedia({ reducedMotion: 'reduce' });
    page.on('pageerror', e => errors.push(scene.name + ' pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(scene.name + ' console: ' + m.text()); });
    // ⚠️ 必须**与应用资源同目录**加载：index.html 以相对路径引 bank-ext.js /
    // templates-book.js / assets/banners/*，放在别处加载 ⇒ 资源 404 ⇒ 题库退化
    // （骨架卡 177→4、题量口径全变）⇒ 快照不可比。
    // 做法：把待测 html 暂存为**应用根目录下的** index.html 同名副本，
    // 保证相对路径解析到同一批资源；测完立即删除（不留残骸）。
    const appDir = path.resolve(__dirname, '..');
    const staged = path.join(appDir, 'index.ab-tmp.html');
    fs.copyFileSync(htmlPath, staged);
    await page.goto('file:///' + staged.replace(/\\/g, '/'));
    await page.waitForTimeout(500);
    const res = await page.evaluate(({ seed, actSrc, now }) => {
      // ① 固定时钟：覆盖 Date.now / new Date() 的默认取值
      const RealDate = Date;
      const fixed = now;
      // eslint-disable-next-line no-global-assign
      Date = class extends RealDate {
        constructor(...args) { if (args.length === 0) super(fixed); else super(...args); }
        static now() { return fixed; }
      };
      // ①.5 固定随机源：产品里抽题（index.html:3614/5737）与选项乱序（4894）都用 Math.random，
      // 不固定 ⇒ 同一份源码两次快照题干都不同 ⇒ 比对恒红、装置失效。
      // 用确定性 LCG 覆写 Math.random（仅本快照页内生效，不改产品源码）。
      let _seed = 20260315;
      Math.random = () => {
        _seed = (_seed * 1664525 + 1013904223) >>> 0;
        return _seed / 4294967296;
      };
      // ② 确定性种子数据（不依赖持久化残留）
      Store.data = Store._default();
      // v3.84.0：真实**老档**加载后会有一个**默认自考考期**（v3.82.0 tracks 迁移建的）⇒
      //   快照必须模拟它，否则顶栏科目条 / 配额口径与用户实际看到的不一致（快照失真）。
      Store.addTrack({ kind: 'selfexam', label: '自考', examDay: null, courses: EXAM_KINDS.selfexam.courses });
      Store.data.user.xp = seed.xp;
      Store.data.user.level = seed.level;
      Store.data.user.streak = seed.streak;
      Store.data.user.lastDaily = '2026-03-14';
      const day = n => {
        const d = new RealDate(fixed - n * 86400000);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      };
      for (let i = 0; i < seed.daily; i++) {
        Store.data.dailyLog[day(i)] = { n: 10 + i, c: 6 + i, w: 1 };
      }
      const flat = Object.values(BANK['15043'].knowledge).flat();
      for (let i = 0; i < seed.wrong; i++) {
        const q = flat[i];
        Store.data.wrongBook['15043'][q.stem.slice(0, 12)] = {
          stem: q.stem, opts: q.opts, ans: q.ans, hint: '', box: 1,
          due: fixed + 86400000, wrongTimes: 1, createdAt: fixed - 86400000
        };
      }
      for (let i = 0; i < seed.cards; i++) {
        Store.data.cardSRS['15043/auto|' + i] = { box: 1, due: fixed + 86400000 };
      }
      Store.data.examLog = [{ at: fixed - 86400000, date: day(1), course: '15043', type: '冲刺', score: 60, scored: 100, correct: 18, total: 25, accuracy: 72, mcScore: 36, essayScore: 24, essayCov: null }];
      // ③ 执行场景动作
      // eslint-disable-next-line no-eval
      eval(actSrc);
      const main = document.getElementById('app-main');
      return { html: main ? main.innerHTML : '', hasMain: !!main };
    }, { seed: scene.seed, actSrc: '(' + scene.act.toString() + ')()', now: FIXED_NOW });
    if (!res.hasMain) throw new Error('场景 ' + scene.name + '：#app-main 不存在');
    views[scene.name] = { html: res.html, len: res.html.length };
    await page.close();
  }
  await browser.close();
  // 清理同目录暂存副本（不留残骸；失败也不阻塞出报告）
  try { fs.unlinkSync(path.join(path.resolve(__dirname, '..'), 'index.ab-tmp.html')); } catch (e) { /* 已不存在 */ }
  const out = {
    meta: {
      source: path.resolve(htmlPath),
      fixedNow: new Date(FIXED_NOW).toISOString(),
      scenes: SCENES.map(s => s.name),
      errors
    },
    views
  };
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
  const total = Object.values(views).reduce((a, v) => a + v.len, 0);
  console.log('[ab-snapshot] 已采集 ' + Object.keys(views).length + ' 个视图，合计 ' + total + ' 字符 → ' + outPath);
  if (errors.length) {
    console.log('[ab-snapshot] ⚠️ 采集期捕获错误 ' + errors.length + ' 条：');
    errors.forEach(e => console.log('   ' + e));
  }
  return out;
}

/**
 * 预期差异白名单：某些重构**理应**带来可解释的界面变化（如新增撤销入口按钮）。
 * 白名单按「视图名 + 变化说明 + 允许的差异形态」登记，不允许「整段忽略」——
 * 仍要逐字定位差异位置并打印上下文，人工确认该差异正是登记的那一处。
 */
const EXPECTED_DIFFS = {
  // 阶段 1-A：个人页新增「↩️ 撤销上次导入」入口。
  // 该按钮**仅在存在回滚点时渲染** ⇒ 无回滚点时模板里多出一个空行 ⇒ 视图多出空白字符。
  // 同时个人页页脚显示应用版本号 ⇒ 发版必然带来 3.72.0→3.73.0 的文本变化。
  //
  // ⚠️ 判据演进（三版，每版都因**豁免过宽**或**过窄**被推翻）：
  //   v1「B 含 rollback-import-btn」——无回滚点时按钮不渲染 ⇒ 永远不命中（过窄）。
  //   v2「去掉全部空白后逐字相等」——把**所有**空白变化都豁免了 ⇒ 连「丢一个空格」这种
  //      视觉可见的变化也会被放过（过宽，盲审抓出）。
  //   v3（当前）——**定位式豁免**：只豁免「版本号」这一处**字符串替换**，
  //      以及「恰好等于已知多余片段」的增量；其余任何差异（含空白）仍判红。
  //      判据可复算：strip 掉版本号后，A 与 B 的差异必须**恰好**是 extra 那一段。
  profile: [
    {
      why: '新增「撤销上次导入」入口（无回滚点时多一个空行）+ 应用版本号变化（发版）+ **考期常量更新**（v3.81.0：EXAM_DAY 2026-10-24 → 2027-04-10 ⇒ 个人页所有「距考 N 天」与配额数字随之变化）',
      // 版本号：字符串替换（固定长度，不影响位置对齐）
      stripPatterns: [
        { re: /v\d+\.\d+\.\d+/g, to: 'vX' },
        // ⚠️ 考期驱动的**动态数值**（v3.81.0 新增）：考期一改，下列数值全部变化。
        //   ⚠️ 归一必须**精确到具体文案形态**，不能写成「把所有数字换成 N」——
        //      那样会放过真实的数字回归（判据过宽，盲审 A 教训）。
        //   ⇒ 每条规则只覆盖**已确认由考期驱动**的那一处文案。
        { re: /距考 <b>\d+<\/b> 天/g, to: '距考 <b>N</b> 天' },
        { re: /距考 \d+ 天/g, to: '距考 N 天' },
        { re: /今日建议：<b>单选 \d+<\/b> 题 \+ 主观 <b>\d+<\/b> 道/g, to: '今日建议：<b>单选 S</b> 题 + 主观 <b>E</b> 道' },
        { re: /\d+ 月 \d+ 日 · 距考 \d+ 天/g, to: 'M 月 D 日 · 距考 N 天' },
        { re: /单选 \d+\/\d+（([^）]*)）/g, to: '单选 S/S（$1）' },
        { re: /主观 \d+\/\d+（([^）]*)）/g, to: '主观 E/E（$1）' },
        { re: /史纲 \d+ · 马原 \d+ · 习概 \d+ 题\/天/g, to: '史纲 X · 马原 Y · 习概 Z 题/天' },
        // ⚠️ v3.96.0：**808 接入单选后，每日配额从「艺史 0 题/天」变为「艺史 1 题/天」**
        //   （808 此前无单选题 ⇒ 配额公式按科目算题量 ⇒ 0；本批 60 道单选入库 ⇒ 有配额）。
        //   ⇒ 属**题库扩容驱动的动态数值**，归一精确到这一处文案形态（不泛化数字）。
        { re: /艺史 \d+ 题\/天/g, to: '艺史 N 题/天' },
        { re: /完成\d+道主观自评\/默写/g, to: '完成 N 道主观自评/默写' },
        { re: /答对\d+道单选题/g, to: '答对 N 道单选题' },
        { re: /id="exam-day-input" value="\d{4}-\d{2}-\d{2}"/g, to: 'id="exam-day-input" value="D"' },
        { re: /当前考期：\d{4} 年 \d+ 月 \d+ 日/g, to: '当前考期：Y 年 M 月 D 日' },
        // ⚠️ v4.0（B2 批）：**存储用量数字随数据量变化** ⇒ 属合法预期差异。
        //   根因：影子事件日志 + 计数基线快照让用户数据**必然变大**（实测 1.6 KB → 2 KB）⇒
        //   个人页「📦 当前数据 X KB」如实变化 ⇒ 不是功能回归，是显示的真值。
        //   ⚠️ 归一只覆盖**这一处文案形态**（不泛化数字 ⇒ 真实数字回归仍判红）。
        { re: /📦 当前数据 [\d.]+ KB/g, to: '📦 当前数据 N KB' },
        // ⚠️ v4.1.0（E 档）：个人页新增「🖼️ 科目封面」网格区块（7 张 1:1 学科封面）+ 导航 chip。
        //   ⇒ 这两条只匹配**本批新增的那一处**（精确到 data-target 与区块 id）⇒ 其余任何差异仍判红。
        { re: /<button class="pn-chip" data-target="sec-covers">[^<]*<\/button>/g, to: '' },
        { re: /<div class="profile-section" id="sec-covers">[\s\S]*?(?=<div class="profile-section" id="sec-heat">)/g, to: '' },
        // ⚠️ v4.1.0（E 档）：补齐思政/英一的科目图标 ⇒ 这两个科目名**之前**首次出现 course-icon。
        //   ⇒ 正则**只在这两个科目名之前**匹配 ⇒ 其余五科的图标仍逐字比对（不泛化）。
        { re: /<img class="course-icon " src="data:image\/png;base64,[^"]*" alt="" width="128" height="128" decoding="async">(思政|英一)/g, to: '$1' }
      ],
      // 实测（baseline vs 改后）：剔除版本号后**逐字完全相同**——
      // 撤销入口那一行曾造成 3 处空白重排，已通过「插值并入下一行 + 模板函数返回值不以换行开头」
      // 从源头消除 ⇒ 现在只剩版本号这一处合法差异。
      // 改判据时必须重新实测并说明理由。
      extrasAllowed: [],
      missingAllowed: []
    }
  ],
  // v3.86.0：整卷模考的卷面说明改为**按科目**取（此前写死自考口径 ⇒ 101 / 201 考生
  // 点「整卷模考」看到的说明与实际卷面完全不符）。
  // 该视图是**考研政治（101）**的地图视图 ⇒ chip 应显示 101 口径
  // （16 单选 + 17 多选 + 5 分析题 · 180 分钟），旧基线里是写死的自考文案 ⇒ 属修复型预期差异。
  //
  // ⚠️ 归一只覆盖**这两个已确认的 chip 文案**（同一处文案在新旧两侧各出现一次）：
  //   第三个值（未来若再改口径）不会被归一 ⇒ 仍判红 ⇒ 检测能力不降级。
  'map-knowledge-postgrad': [
    {
      why: '整卷模考 chip 的卷面说明改为按科目取（101 政治口径：16 单选 + 17 多选 + 5 分析题 · 180 分钟）；旧基线是写死的自考口径文案。⚠️ 同一视图还有**第二处**差异（v3.87.0 冲刺 chip 补题量与限时）⇒ 两处归一必须并进同一条记录（白名单是「find 第一条命中即通过」）',
      stripPatterns: [
        { re: /25 单选 \+ 5 简答 \+ 2 论述 · 150 分钟/g, to: "CHIP-PAPER" },
        { re: /16 单选 \+ 17 多选 \+ 5 分析题 · 180 分钟/g, to: "CHIP-PAPER" },
        // v3.87.0：冲刺 chip 补上题量与限时（同一视图的**第二处**差异 ⇒ 必须并入同一条记录，
        //   因为白名单是「find 第一条命中即通过」，拆成两条会因只剩一处未归一而判红）
        { re: /<span class="chip-sub">真题卷 · 25 题 \/ 45 分钟<\/span>/g, to: '<span class="chip-sub">真题卷</span>' },
        // ⚠️ v4.1.0（E 档）：补齐思政/英一的科目图标 ⇒ 该视图标题首次带上 course-icon。
        //   正则**只在这两个科目名之前**匹配 ⇒ 其余科目名与图标仍逐字比对（不泛化）。
        { re: /<img class="course-icon " src="data:image\/png;base64,[^"]*" alt="" width="128" height="128" decoding="async">(思政|英一)/g, to: '$1' }
      ],
      extrasAllowed: [],
      missingAllowed: []
    }
  ],
  // v3.87.0：冲刺 chip 补上题量与限时（此前只有「真题卷」两个字，看不出卷面规模）。
  //   该文案**三视图一致**（map-knowledge / map-year / map-knowledge-postgrad）。
  //   归一方向：把新文案还原成基线旧文案 ⇒ 只豁免这一处，日后再改仍判红。
  'map-knowledge': [
    {
      why: '冲刺 chip 由「真题卷」改为「真题卷 · 25 题 / 45 分钟」（补题量与限时）',
      stripPatterns: [
        { re: /<span class="chip-sub">真题卷 · 25 题 \/ 45 分钟<\/span>/g, to: '<span class="chip-sub">真题卷</span>' }
      ],
      extrasAllowed: [],
      missingAllowed: []
    }
  ],
  'map-year': [
    {
      why: '冲刺 chip 由「真题卷」改为「真题卷 · 25 题 / 45 分钟」（补题量与限时）',
      stripPatterns: [
        { re: /<span class="chip-sub">真题卷 · 25 题 \/ 45 分钟<\/span>/g, to: '<span class="chip-sub">真题卷</span>' }
      ],
      extrasAllowed: [],
      missingAllowed: []
    }
  ],
  // 个人页页脚显示应用版本号 ⇒ 每次发版必变（与 profile 同口径归一）。
  'profile-postgrad': [
    {
      why: '应用版本号变化（发版）+ **存储用量数字随数据量变化**（v4.0 · B2：影子事件日志 + 计数基线快照 ⇒ 用户数据必然变大 ⇒ 个人页「📦 当前数据 X KB」如实变化；归一只覆盖这一处文案形态，不泛化数字）',
      stripPatterns: [
        { re: /v\d+\.\d+\.\d+/g, to: 'vX' },
        { re: /📦 当前数据 [\d.]+ KB/g, to: '📦 当前数据 N KB' },
        // v4.0（B4）：新增「回退到 3.x 数据格式」入口（条件渲染，但迁移后必然出现）⇒ 合法预期差异
        { re: /\s*<button class="btn-secondary" id="rollback-schema-btn"[^>]*>[^<]*<\/button>/g, to: '\n<button id="rollback-schema-btn">RB</button>' },
        // ⚠️ v4.1.0（E 档）：个人页新增「🖼️ 科目封面」网格区块（7 张 1:1 学科封面）+ 导航 chip。
        //   ⇒ 这两条只匹配**本批新增的那一处**（精确到 data-target 与区块 id）⇒ 其余任何差异仍判红。
        { re: /<button class="pn-chip" data-target="sec-covers">[^<]*<\/button>/g, to: '' },
        { re: /<div class="profile-section" id="sec-covers">[\s\S]*?(?=<div class="profile-section" id="sec-heat">)/g, to: '' },
        // ⚠️ v4.1.0（E 档）：补齐思政/英一的科目图标 ⇒ 这两个科目名**之前**首次出现 course-icon。
        //   ⇒ 正则**只在这两个科目名之前**匹配 ⇒ 其余五科的图标仍逐字比对（不泛化）。
        { re: /<img class="course-icon " src="data:image\/png;base64,[^"]*" alt="" width="128" height="128" decoding="async">(思政|英一)/g, to: '$1' }
      ],
      extrasAllowed: [],
      missingAllowed: []
    }
  ]
};

function compare(aPath, bPath) {
  const A = JSON.parse(fs.readFileSync(aPath, 'utf8'));
  const B = JSON.parse(fs.readFileSync(bPath, 'utf8'));
  const names = Array.from(new Set([...Object.keys(A.views), ...Object.keys(B.views)]));
  let diff = 0;
  for (const n of names) {
    const a = A.views[n], b = B.views[n];
    if (!a) { console.log('✗ ' + n + '：仅存在于 B（新增视图）'); diff++; continue; }
    if (!b) { console.log('✗ ' + n + '：仅存在于 A（视图消失）'); diff++; continue; }
    if (a.html === b.html) {
      console.log('✓ ' + n + '：逐字一致（' + a.len + ' 字符）');
    } else {
      let i = 0;
      while (i < a.html.length && i < b.html.length && a.html[i] === b.html[i]) i++;
      const ctx = 60;
      console.log('△ ' + n + '：存在差异（首个差异在第 ' + i + ' 字符）');
      console.log('   A: …' + JSON.stringify(a.html.slice(Math.max(0, i - 30), i + ctx)));
      console.log('   B: …' + JSON.stringify(b.html.slice(Math.max(0, i - 30), i + ctx)));
      // 白名单命中？⇒ 记为「预期差异」，不算失败；但必须通过登记项自身的校验。
      const wl = (EXPECTED_DIFFS[n] || []);
      const hit = wl.find(x => {
        if (x.stripPatterns) {
          // 按登记的「已知可变项」逐项剔除后，两份内容必须逐字相等
          const strip = s => x.stripPatterns.reduce((acc, p) => acc.replace(p.re, p.to), s);
          const sa = strip(a.html), sb = strip(b.html);
          if (sa === sb) return true;
          // 定位式豁免：B 相对 A 的差异必须**恰好**是登记的那一段增量
          // （不能是「任意空白差异」——那会放过视觉可见的空白丢失）
          if (x.extrasAllowed) {
            // 定位式豁免：差异必须**恰好**是登记的那几段增量（按序逐个删除）。
            // 实现：反复找首个差异位 ⇒ 该处 B 的若干字符必须精确等于下一条登记的增量，
            //      删除后继续；全部删完必须与 A 逐字相等。
            //      （不能用 replace 全局删——增量片段在全文重复出现，会误删 ⇒ 判据失效）
            // 定位式豁免：差异必须**恰好**是登记的那几段（可多可少）。
            // 算法：反复找首个差异位 ⇒
            //   ① 若该处 B 的内容匹配下一条「多余」段 ⇒ 从 B 删掉它（continue）；
            //   ② 若该处 A 的内容匹配下一条「缺少」段 ⇒ 从 A 删掉它（continue）；
            //   ③ 两者都不匹配 ⇒ 差异无法被登记项解释 ⇒ 判红。
            // 全程结束后 A 与 B 必须逐字相等。
            let curA = sa, curB = sb;
            const extras = (x.extrasAllowed || []).slice();
            const missing = (x.missingAllowed || []).slice();
            for (let guard = 0; guard < 64; guard++) {
              if (curA === curB) return true;
              let i = 0;
              while (i < curA.length && i < curB.length && curA[i] === curB[i]) i++;
              // ① B 多出来的
              if (extras.length) {
                const ex = extras[0];
                if (curB.slice(i, i + ex.length) === ex) {
                  curB = curB.slice(0, i) + curB.slice(i + ex.length);
                  extras.shift();
                  continue;
                }
              }
              // ② A 多出来的（即 B 缺少的）
              if (missing.length) {
                const ms = missing[0];
                if (curA.slice(i, i + ms.length) === ms) {
                  curA = curA.slice(0, i) + curA.slice(i + ms.length);
                  missing.shift();
                  continue;
                }
              }
              return false;
            }
            return curA === curB;
          }
          return false;
        }
        if (x.mustContainInB) return b.html.includes(x.mustContainInB);
        return false;
      });
      if (hit) {
        console.log('   ⓘ 已登记的预期差异：' + hit.why);
      } else {
        console.log('   ✗ 未登记的差异（判红）');
        diff++;
      }
    }
  }
  const ea = (A.meta.errors || []).length, eb = (B.meta.errors || []).length;
  if (ea || eb) {
    console.log('\n[ab-snapshot] 采集期错误数：A=' + ea + ' B=' + eb);
    if (ea !== eb) { console.log('✗ 错误数不一致'); diff++; }
  }
  console.log(diff === 0
    ? '\n[ab-snapshot] ✅ 全部 ' + names.length + ' 个视图逐字一致'
    : '\n[ab-snapshot] ❌ ' + diff + ' 项存在差异');
  process.exit(diff === 0 ? 0 : 1);
}

(async () => {
  const [cmd, a, b] = process.argv.slice(2);
  // v3.84.0：refresh 子命令 = 把当前 html 固化为**入库基线**（发版收尾时用）
  if (cmd === 'refresh') {
    await capture(a, b);
    console.log('[ab-snapshot] 已刷新入库基线 → ' + b);
    return;
  }
  if (cmd === 'capture') {
    if (!a || !b) { console.error('用法：node tools/ab-snapshot.js capture <html> <out.json>'); process.exit(2); }
    await capture(a, b);
  } else if (cmd === 'compare') {
    if (!a || !b) { console.error('用法：node tools/ab-snapshot.js compare <jsonA> <jsonB>'); process.exit(2); }
    compare(a, b);
  } else {
    console.error('用法：node tools/ab-snapshot.js capture|compare ...');
    process.exit(2);
  }
})().catch(e => { console.error('[ab-snapshot] 失败：' + (e && e.stack || e)); process.exit(2); });
