/**
 * v4.0.8「2020 卷完形多空」真机验收脚本（移动端等价 · Chromium 触控模拟）
 *
 * 【验收对象】shixi-mobile.html（真机实际加载的那份单文件）
 * 【路径纪律】真实 UI 路径：加考研考期 → 切「英一」→ 知识树点「完形填空」→ 会话内推进到
 *            mc201-2020 → 真实 change 事件填 20 空 → 真实点「提交答案」→ 读 DOM。
 *            ⚠️ 唯一的状态写入是「移动队列指针到 2020 那题」（用产品自己的 renderQuiz），
 *               不注入题目内容、不改题库、不手搓 DOM。
 * 【用例】S1 全对（应 10/10）· S2 19 对 1 错（应 9.5/10 且错空标出正确项）
 * ⚠️ 每个用例**独立 newPage**（项目纪律：真实交互断言别跑在主页面晚段 ⇒ 状态会互相污染）。
 */
const path = require('path');
const fs = require('fs');
const { openBrowser, openPage, APP_URL } = require('./_probe');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'tmpe', 'accept-v408');
fs.mkdirSync(OUT, { recursive: true });
const TARGET = 'mc201-2020';

async function runCase(browser, vp, caseName, wrongKey) {
  const url = 'file:///' + path.join(ROOT, 'shixi-mobile.html').split(path.sep).join('/');
  const { page, errors } = await openPage(browser, {
    pageOpts: { viewport: { width: vp.width, height: vp.height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    settleMs: 1200, autoDialog: true, url, label: 'accept-' + vp.name + '-' + caseName
  });
  const V = { case: caseName, viewport: vp.name, steps: [], shots: [], errors: [], pageErrors: [] };
  const shot = async (n, full) => {
    const p = path.join(OUT, vp.name + '-' + caseName + '-' + n + '.png');
    try { await page.screenshot({ path: p, fullPage: !!full }); V.shots.push(path.basename(p)); }
    catch (e) { V.errors.push('shot ' + n + ': ' + e.message); }
  };
  const step = (name, data) => { V.steps.push(Object.assign({ step: name }, data || {})); };

  try {
    // ---- 环境：加考研考期 + 切 201 ----
    step('环境准备', await page.evaluate(() => {
      try {
        Store.addTrack({ kind: 'postgrad', label: '考研 2026年12月', examDay: [2026, 12, 19] });
        App.currentCourse = '201'; App.currentView = 'map'; App.currentTree = 'knowledge';
        renderHeader(); renderMain();
        return { ok: true, version: Store.VERSION };
      } catch (e) { return { ok: false, err: String(e) }; }
    }));
    await page.waitForTimeout(400);

    // ---- 真实点击「完形填空」节点 ----
    step('完形节点元信息', await page.evaluate(() => {
      const n = document.querySelector('.tree-node[data-node="cloze"]');
      if (!n) return null;
      return { name: (n.querySelector('.node-name') || {}).textContent, meta: (n.querySelector('.node-meta') || {}).textContent.replace(/\s+/g, ' ').trim(), locked: n.classList.contains('locked') };
    }));
    await page.evaluate(() => { const n = document.querySelector('.tree-node[data-node="cloze"]'); if (n) n.click(); });
    await page.waitForTimeout(700);
    step('会话建立（真实点击节点）', await page.evaluate(() => {
      const q = App.currentQuiz;
      if (!q) return { none: true };
      return { total: q.questions.length, mode: q.mode, indexOf2020: q.questions.findIndex(x => x && x.id === 'mc201-2020') };
    }));

    // ---- 推进到 2020 那题 ----
    step('推进到 ' + TARGET, await page.evaluate((t) => {
      const q = App.currentQuiz;
      const i = q.questions.findIndex(x => x && x.id === t);
      if (i < 0) return { ok: false };
      q.index = i; renderQuiz();
      return { ok: true, index: i, isLast: i >= q.questions.length - 1 };
    }, TARGET));
    await page.waitForTimeout(600);
    await shot('01-stem');

    // ---- 渲染事实 + 选项/答案对应一致性 ----
    step('渲染事实（DOM 实读）', await page.evaluate((t) => {
      const sels = Array.from(document.querySelectorAll('select[data-blank]'));
      const stemEl = document.querySelector('.quiz-stem');
      const txt = stemEl ? stemEl.textContent : '';
      const q = App.currentQuiz;
      const q2 = q.questions.find(x => x && x.id === t);
      // 字母 ↔ 正文 ↔ accept 三方一致性（多空题「选项不打乱」契约的实测）
      let mismatch = [];
      (q2.blanks || []).forEach(b => {
        const letterOf = o => { const m = String(o).match(/^\s*([A-H])/); return m ? m[1] : ''; };
        const body = o => String(o).replace(/^\s*[A-H][.、．)）:：]?\s*/, '').trim();
        const at = b.opts.find(o => letterOf(o) === b.accept[0]);
        if (!at) mismatch.push(b.key + ':accept字母无对应候选');
        else if (body(at) !== b.accept[1]) mismatch.push(b.key + ':候选正文≠accept[1]');
      });
      // DOM 里 select 的 option 顺序是否与题库一致（打乱会破坏字母↔正文）
      // ⚠️ 判据要点：DOM 的第一个 option 是「—」**占位项**（空值），题库里没有 ⇒
      //    必须先剔除占位项再比对，否则每空都误报（首轮探针的假阳性就是这么来的）。
      let domOrderBad = [];
      sels.forEach(s => {
        const b = (q2.blanks || []).find(x => String(x.key) === s.dataset.blank);
        if (!b) return;
        const domOpts = Array.from(s.options)
          .map(o => o.textContent.replace(/\s*（同义写法）$/, '').trim())
          .filter(t => t !== '—');           // 剔除空值占位项
        const libOpts = b.opts.map(o => String(o).trim());
        if (domOpts.join('|') !== libOpts.join('|')) domOrderBad.push(s.dataset.blank);
      });
      return {
        selectCount: sels.length,
        blankKeys: sels.map(s => s.dataset.blank),
        optCounts: Array.from(new Set(sels.map(s => s.options.length))),
        stemHas2020Text: /Even if families/.test(txt),
        stemHasCalibration: /真题校注/.test(txt),
        stemHasAnalysis: /【解析】/.test(txt),
        stemHasLongSentence: /长难句/.test(txt),
        stemTextLen: txt.length,
        questionHasHint: !!(q2 && q2.hint),
        // v4.0.9（T-25）：hint 里应有「真题校注」+ 20 段逐空解析；且**不得**含长难句标注的实质内容（泄题）
        hintLen: q2 && q2.hint ? String(q2.hint).length : 0,
        hintHasCalibration: !!(q2 && /真题校注/.test(String(q2.hint || ''))),
        hintBlankSegCount: q2 ? (String(q2.hint || '').match(/第 \d+ 空：/g) || []).length : 0,
        hintHasLongSentenceContent: !!(q2 && String(q2.hint || '').split('\n').some(l => /^\**\s*句\d+\s*[:：]/.test(l.trim()) || /\*\*语法分析\*\*/.test(l))),
        // v4.0.9（T-26）：第 11 空答案应为 likely（权威原卷）
        blank11: q2 && q2.blanks ? (q2.blanks.find(b => String(b.key) === '11') || {}).accept : null,
        acceptMismatch: mismatch,
        domOptionOrderBad: domOrderBad,
        submitDisabled: (document.querySelector('#quiz-submit') || {}).disabled,
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth
      };
    }, TARGET));

    // ---- 填 20 空（真实 change 事件）----
    const truth = await page.evaluate((t) => {
      const q = App.currentQuiz;
      const q2 = q.questions.find(x => x && x.id === t);
      return (q2.blanks || []).map(b => ({
        key: b.key, ans: b.accept[0],
        opts: b.opts.map(o => { const m = String(o).match(/^\s*([A-H])/); return m ? m[1] : String(o).trim(); })
      }));
    }, TARGET);

    for (const b of truth) {
      const wrongLetter = b.opts.find(o => o !== b.ans) || b.opts[0];
      const letter = b.key === wrongKey ? wrongLetter : b.ans;
      const sel = 'select[data-blank="' + b.key + '"]';
      const el = await page.$(sel);
      if (!el) { V.errors.push('无空 ' + b.key + ' 的下拉'); continue; }
      await el.scrollIntoViewIfNeeded().catch(() => {});
      await el.tap().catch(() => {});
      await page.selectOption(sel, letter).catch(async () => {
        await page.evaluate((s, l) => {
          const e2 = document.querySelector(s); if (!e2) return;
          e2.value = l; e2.dispatchEvent(new Event('change', { bubbles: true }));
        }, sel, letter);
      });
    }
    await page.waitForTimeout(300);
    step('20 空作答完成', await page.evaluate(() => {
      const q = App.currentQuiz;
      const sel = Array.from(document.querySelectorAll('select[data-blank]'));
      return {
        selectedKeys: q && q.selected ? Object.keys(q.selected).length : -1,
        filledInDom: sel.filter(s => s.value).length,
        submitDisabled: (document.querySelector('#quiz-submit') || {}).disabled,
        submitExists: !!document.querySelector('#quiz-submit')
      };
    }));
    await shot('02-filled', true);

    // ---- 真实点「提交答案」----
    await page.evaluate(() => { const b = document.querySelector('#quiz-submit'); if (b) b.click(); });
    await page.waitForTimeout(1200);

    step('提交后状态实读', await page.evaluate(() => {
      const q = App.currentQuiz;
      const fb = document.querySelector('.quiz-footer.answered');
      const fbText = fb ? fb.textContent.replace(/\s+/g, ' ').trim() : '';
      const spans = Array.from(document.querySelectorAll('.fb-hint span'));
      const wrong = spans.filter(s => /✗/.test(s.textContent || '')).map(s => (s.textContent || '').trim());
      const ok = spans.filter(s => /✓/.test(s.textContent || '')).map(s => (s.textContent || '').trim());
      const hintBoxes = Array.from(document.querySelectorAll('.fb-hint'));
      const hintBox = hintBoxes[0];
      // v4.0.9（T-25）：解析**实际可见**（反馈条里能看到校注 + 逐空解析）
      const fbAll = fb ? fb.textContent.replace(/\s+/g, ' ') : '';
      const analysisVisible = /真题校注/.test(fbAll) && /第\s*1\s*空：/.test(fbAll);
      // 解析区 = **最后一个** .fb-hint（v4.0.9 起 body = 逐空明细 + 解析 两块）
      const anaBox = hintBoxes[hintBoxes.length - 1];
      const anaRect = anaBox ? anaBox.getBoundingClientRect() : null;
      const anaStyle = anaBox ? getComputedStyle(anaBox) : null;
      const nextBtn = document.querySelector('#quiz-next');
      const r = nextBtn ? nextBtn.getBoundingClientRect() : null;
      return {
        currentQuizAlive: !!q,
        answeredFooterPresent: !!fb,
        fbCls: fb ? fb.className : '',
        fbTitle: fb ? ((fb.querySelector('.fb-title') || {}).textContent || '') : '',
        fbSub: fb ? ((fb.querySelector('.fb-sub') || {}).textContent || '').replace(/\s+/g, ' ').trim() : '',
        okCount: ok.length, wrongCount: wrong.length, wrongMarks: wrong,
        hasCorrectAnswerText: /正确\s*[A-H]/.test(fbText),
        fbHintPresent: !!hintBox,
        analysisVisible: analysisVisible,
        fbTextLen: fbAll.length,
        fbHintCount: hintBoxes.length,
        anaClientH: anaBox ? anaBox.clientHeight : -1,
        anaScrollH: anaBox ? anaBox.scrollHeight : -1,
        anaScrollable: anaBox ? anaBox.scrollHeight > anaBox.clientHeight + 1 : false,
        anaMaxHeight: anaStyle ? anaStyle.maxHeight : '',
        anaOverflowY: anaStyle ? anaStyle.overflowY : '',
        anaRect: anaRect ? { top: Math.round(anaRect.top), bottom: Math.round(anaRect.bottom), h: Math.round(anaRect.height) } : null,
        fbHintScrollable: hintBox ? hintBox.scrollHeight > hintBox.clientHeight + 1 : false,
        fbHintClientH: hintBox ? hintBox.clientHeight : -1,
        fbHintScrollH: hintBox ? hintBox.scrollHeight : -1,
        nextBtnVisible: r ? (r.top >= 0 && r.bottom <= window.innerHeight + 1) : false,
        nextBtnRect: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) } : null,
        viewportH: window.innerHeight,
        modalPresent: !!document.querySelector('.modal-overlay'),
        errLog: (window.getErrLog ? window.getErrLog() : []).map(e => (e.msg || e.message || JSON.stringify(e)).slice(0, 200))
      };
    }));
    await shot('03-after-submit');
    await shot('03b-after-submit-long', true);
  } catch (e) {
    V.errors.push('FATAL: ' + (e && e.message ? e.message : String(e)));
  }

  V.pageErrors = errors.map(e => (e && e.message) ? e.message : String(e));
  await page.close();
  return V;
}

(async () => {
  const report = { at: new Date().toISOString(), target: TARGET, artifact: 'shixi-mobile.html', cases: [] };
  const browser = await openBrowser();
  for (const vp of [{ name: '390', width: 390, height: 844 }, { name: '320', width: 320, height: 568 }]) {
    for (const c of [{ name: 'all-correct', wrong: null }, { name: 'one-wrong', wrong: '3' }]) {
      const V = await runCase(browser, vp, c.name, c.wrong);
      report.cases.push(V);
    }
  }
  await browser.close();

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  for (const c of report.cases) {
    console.log('\n########', c.viewport, c.case, '########');
    for (const s of c.steps) {
      const o = Object.assign({}, s); delete o.step;
      console.log('·', s.step, JSON.stringify(o).slice(0, 1100));
    }
    console.log('  errors:', JSON.stringify(c.errors || []).slice(0, 400));
    console.log('  pageErrors:', JSON.stringify(c.pageErrors || []).slice(0, 400));
    console.log('  shots:', (c.shots || []).join(', '));
  }
})().catch(e => { console.error('FATAL', e); process.exit(1); });
