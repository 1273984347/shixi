/**
 * 对抗断言 · 域⑨：报告卡模考逐条列表 + 按科目分段（T-08 · v3.116.0）
 *
 * 覆盖：
 *   W_T08_reportExamGroups —— 逐条列表（**一场模考 = 一行**）+ 按科目分组 + 组顺序（COURSE_ORDER）
 *                             + 组内倒序（最新在前）+ **未知科目不挂行级 data-theme**
 *   W_T08_reportExamTheme  —— 着色边界：组标题取**该科目色**（行级作用域，与风险卡 .rk-row 同款），
 *                             切用户主题后**不变**；跨科目外层/建议行不被染色；未知科目组不继承用户主题色
 *
 * ⚠ 为什么必须注入样本：真实环境**本期无模考样本**（TODOS T-08 备注）⇒ 逐条列表无法靠真实数据验收。
 *   注入后 finally 还原 examLog / reportKind / 视图 / 用户主题，不污染后续域。
 * ⚠ 判别力来源：**computed style 实测**（不是「DOM 里有没有 data-theme」）——
 *   DOM 有属性 ≠ 颜色真的取自该科目色；只看属性会漏掉「继承了用户主题色」这一失败形态（C-08 同族）。
 */
module.exports = async ({ browser, page, checks, errors, APP_URL }) => {
  const res = await page.evaluate(() => {
    const snapExam = JSON.stringify(Store.data.examLog || []);
    const snapKind = App.reportKind;
    const snapView = App.currentView;
    const snapTheme = Store.data.user.theme;
    const dstr = (ms) => {
      const d = new Date(ms);
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    };
    const fail = (why, extra) => ({ ok: false, why: why, detail: extra || {} });

    try {
      const now = Date.now();
      const mk = (cid, i, type, score, scored, acc) => {
        const at = now - i * 3600000;
        return { at, date: dstr(at), course: cid, type: type, score: score, scored: scored, correct: 20, total: 25, accuracy: acc };
      };
      const sample = [
        mk('15043', 0, '全真', 70, 80, 88),
        mk('15043', 1, '整卷', 64, 80, 80),
        mk('15043', 2, '冲刺', 58, 80, 73),
        mk('15044', 0, '全真', 66, 80, 83),
        mk('15044', 1, '整卷', 60, 80, 75),
        mk('ZZZZ', 0, '整卷', 40, 80, 50)
      ];
      Store.data.examLog = sample;
      Store.save();
      App.reportKind = 'week';
      App.currentView = 'profile';
      renderMain();

      const groups = Array.prototype.slice.call(document.querySelectorAll('.rep-exam-group'));
      const rows = Array.prototype.slice.call(document.querySelectorAll('.rep-exam-row'));
      const base = { groupCount: groups.length, rowCount: rows.length, sampleCount: sample.length };
      if (groups.length !== 3) return fail('group-count', base);
      if (rows.length !== sample.length) return fail('row-count-not-one-per-exam', base);

      // 组顺序 = COURSE_ORDER（史纲在马原前）+ 未知科目排末尾
      const gTheme = groups.map(g => g.getAttribute('data-theme'));
      if (gTheme[0] !== 'shigang' || gTheme[1] !== 'mayuan' || gTheme[2] !== null) {
        return fail('group-order-or-theme-attr', Object.assign(base, { gTheme: gTheme }));
      }
      // 组内倒序（最新在前）
      const sg = Array.prototype.slice.call(groups[0].querySelectorAll('.rep-exam-row .rep-exam-score')).map(e => e.textContent);
      if (sg[0] !== '70/80' || sg[1] !== '64/80' || sg[2] !== '58/80') {
        return fail('group-inner-order', Object.assign(base, { sg: sg }));
      }
      // 组标题含科目名 + 场次数；未知组显示 cid（不冒充科目）
      const t0 = groups[0].querySelector('.rep-exam-group-title').textContent;
      const t2 = groups[2].querySelector('.rep-exam-group-title').textContent;
      if (t0.indexOf('史纲') === -1 || t0.indexOf('3 次') === -1) return fail('group-title', Object.assign(base, { t0: t0 }));
      if (t2.indexOf('ZZZZ') === -1) return fail('unknown-group-title', Object.assign(base, { t2: t2 }));

      // ---- 着色边界：computed style 实测（不看 DOM 属性）----
      const probe = (theme, token) => {
        const el = document.createElement('span');
        if (theme) el.setAttribute('data-theme', theme);
        el.style.color = 'var(' + token + ')';
        document.body.appendChild(el);
        const c = getComputedStyle(el).color;
        el.remove();
        return c;
      };
      const cs = (el) => getComputedStyle(el).color;
      const wantShigang = probe('shigang', '--theme-primary-deep-text');
      const wantMayuan = probe('mayuan', '--theme-primary-deep-text');
      const wantNeutral = probe(null, '--theme-text-secondary');
      const userThemeColor = probe(null, '--theme-primary-deep-text');
      const title0 = groups[0].querySelector('.rep-exam-group-title');
      const title1 = groups[1].querySelector('.rep-exam-group-title');
      const title2 = groups[2].querySelector('.rep-exam-group-title');
      if (cs(title0) !== wantShigang) return fail('title-color-not-course-color', Object.assign(base, { got: cs(title0), want: wantShigang }));
      if (cs(title1) !== wantMayuan) return fail('title-color-not-course-color-2', Object.assign(base, { got: cs(title1), want: wantMayuan }));
      if (cs(title2) === userThemeColor) return fail('unknown-group-inherits-user-theme', Object.assign(base, { got: cs(title2), userThemeColor: userThemeColor }));
      if (cs(title2) !== wantNeutral) return fail('unknown-group-not-neutral', Object.assign(base, { got: cs(title2), want: wantNeutral }));

      // 跨科目外层：报告卡壳不带科目作用域；建议行是固定信息色
      const card = document.querySelector('.rep-card');
      const advice = document.querySelector('.quota-advice');
      if (!card || card.getAttribute('data-theme') !== null) return fail('report-card-has-course-scope', base);
      if (!advice) return fail('no-advice-row', base);
      const wantAdvice = probe(null, '--theme-accent-deep');
      if (cs(advice) !== wantAdvice) return fail('advice-row-not-fixed-info-color', Object.assign(base, { got: cs(advice), want: wantAdvice }));

      // 切用户主题（史纲→习概）后：**行级科目色不变**，未知组仍中性，建议行仍信息色
      const before0 = cs(title0), before1 = cs(title1), before2 = cs(title2), beforeAdvice = cs(advice);
      applyTheme('xigai');
      App.currentView = 'profile';
      renderMain();
      const g2 = Array.prototype.slice.call(document.querySelectorAll('.rep-exam-group'));
      const a2 = document.querySelector('.quota-advice');
      if (g2.length !== 3 || !a2) return fail('rerender-after-theme-switch', base);
      const after0 = cs(g2[0].querySelector('.rep-exam-group-title'));
      const after1 = cs(g2[1].querySelector('.rep-exam-group-title'));
      const after2 = cs(g2[2].querySelector('.rep-exam-group-title'));
      const afterAdvice = cs(a2);
      if (after0 !== before0 || after1 !== before1) {
        return fail('course-color-followed-user-theme', Object.assign(base, { before0: before0, after0: after0, before1: before1, after1: after1 }));
      }
      if (after2 !== before2) return fail('unknown-group-color-changed', Object.assign(base, { before2: before2, after2: after2 }));
      if (afterAdvice !== beforeAdvice) return fail('advice-color-changed', Object.assign(base, { beforeAdvice: beforeAdvice, afterAdvice: afterAdvice }));

      // 文本版回归：逐条仍逐条导出（既有行为不得被分段改动破坏）
      const txt = reportToText(buildReport('week'));
      if (txt.indexOf('15043') === -1 || txt.indexOf('ZZZZ') === -1) return fail('text-export-lost-rows', base);

      return { ok: true, detail: Object.assign(base, { gTheme: gTheme, wantShigang: wantShigang, wantMayuan: wantMayuan, unknown: cs(title2), userThemeColor: userThemeColor, advice: cs(advice) }) };
    } finally {
      Store.data.examLog = JSON.parse(snapExam);
      Store.save();
      App.reportKind = snapKind;
      App.currentView = snapView;
      applyTheme(snapTheme || 'default');
      App.currentView = snapView;
      renderMain();
    }
  });

  console.log('W_T08 raw:', JSON.stringify(res));
  checks.W_T08_reportExamGroups = res.ok === true;
  checks.W_T08_reportExamTheme = res.ok === true;
};
