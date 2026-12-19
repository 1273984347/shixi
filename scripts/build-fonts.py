# -*- coding: utf-8 -*-
"""build-fonts.py —— 圆体（body）+ 得意黑（display）双字体内嵌构建

字体 1（body）：fonts/RHR-CFF2-CN-1.910.7z（可变圆体）→ 按**界面 chrome 字符集**出 woff2
              → base64 注入 src/styles/00-fonts.css 的 /* @FONTS:BEGIN/END */ 标记块
              → 字符集清单 src/styles/00-fonts-charset.json
字体 2（display）：fonts/SmileySans-Oblique.otf（得意黑，SIL OFL 1.1）→ 按**标题级字符集**出 woff2
              → 同一标记块内第二个 @font-face（族名 **zk-display**）
              → 字符集清单 src/styles/00-fonts-display-charset.json

⚠️ display 族名**不能**叫 Smiley Sans / 得意黑：得意黑 LICENSE 声明了 Reserved Font Name
   <Smiley> 与 <得意黑> ⇒ 子集化后的衍生字体不得沿用原名。
   许可文本随字体入库：fonts/OFL-SmileySans.txt（OFL 义务：保留版权与许可）。

v3.105.0：body 字符集口径从「题库全量」换轨为「界面 chrome 集」（体积不再随题库增长）。
v3.106.0：新增 display 字体（仅用于品牌层：应用名/Hero 大标题/科目标题/关键数字，
   **不进题干·解析·教材术语**；单字重斜体 -8°，禁与正体混排）。
v4.0.11：body 字体**实例化钉住 ROND 轴**（圆度）⇒ 00-fonts.css 2210561 → 1369645 字节（**-38.0%**）。
   理由：源字体是**双轴可变字体**（wght 200-900 × ROND 0-100 圆度），
   而 ROND 轴**全站从未被使用**（src/ 内 font-variation-settings 命中 0 处）
   ⇒ 该轴的变体数据纯属浪费。ROND 默认值本就是 100（最圆），
   钉住 100 = **保持现状外观**（实测 2709 个字形在 wght=400/700 下轮廓逐个零差异）。
   ⚠️ wght 轴**完整保留**（200-900）⇒ 字重层次（200/400/500/600/700/800）不受影响。
   ⚠️ 顺序是**先子集、后实例化**：反序会在 varLib 的 master 合并阶段炸
   （上游字体的 master 字形序不一致 ⇒ InconsistentGlyphOrder），
   而**子集产物丢弃 GPOS/GSUB/GDEF 后不再触发 master 合并** ⇒ 可正常实例化。
详见 资料/项目文档/分析报告/字体子集最小化方案-2026-11-26.md 与 display字体选型与授权表-2026-11-26.md。

⚠️ 实现纪律：本文件**刻意避免反斜杠转义**（控制字符一律用 chr()，正则一律用非 raw 字符串），
   避免「JS → Python」跨语言转义把字符集写坏。
"""
import base64
import io
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT_DIR = os.path.join(ROOT, "fonts")
ARCHIVE = os.path.join(FONT_DIR, "RHR-CFF2-CN-1.910.7z")
INDEX = os.path.join(ROOT, "src", "styles", "00-fonts.css")
CHARSET_JSON = os.path.join(ROOT, "src", "styles", "00-fonts-charset.json")
DISPLAY_FONT = os.path.join(FONT_DIR, "SmileySans-Oblique.otf")
DISPLAY_CHARSET_JSON = os.path.join(ROOT, "src", "styles", "00-fonts-display-charset.json")
# v3.106.0：display 字符集**清单**（由 scripts/collect-display-glyphs.js 用 Playwright 渲染后收集
#   所有 .zk-display 元素的实际文本 ⇒ 精确、不漏、不虚胖）。缺失时回退到内置白名单。
DISPLAY_GLYPHS_JSON = os.path.join(ROOT, "src", "styles", "display-glyphs.json")
DISPLAY_FAMILY = "zk-display"
MARK_A = "/* @FONTS:BEGIN */"
MARK_B = "/* @FONTS:END */"
WEIGHTS = {500: "ResourceHanRoundedCN-Medium", 700: "ResourceHanRoundedCN-Bold"}
# v4.0.11：body 字体实例化参数 —— 钉住**未使用**的 ROND（圆度）轴，保留完整 wght 轴。
#   ⚠️ 为什么能钉：ROND 默认值 = 100（最圆）⇒ 钉 100 即「保持现状外观」，非视觉变更。
#   ⚠️ 为什么值得钉：该轴的 CFF2 变体数据占子集体积约 38%（实测 00-fonts.css 减 840,916 字节）。
ROND_PIN = 100
#   ⚠️ head 表时间戳（可复现构建）：fontTools 每次编译都把**当前时间**写进
#     head.created / head.modified ⇒ 同一份源码两次构建产出的 woff2 字节不同
#     ⇒ 生成物门禁（比对入库产物）永远判红。⇒ 固定为一个常量。
#     取值口径与 scripts/build-single.js 的 SOURCE_DATE_EPOCH 约定一致（可复现构建）。
FONT_EPOCH = 1704067200  # 2024-01-01T00:00:00Z（固定常量，非当前时间）
#   ⚠️ 子集时一并丢弃 GPOS/GSUB/GDEF：
#     ① 体积上只值 ~3.6 KB（实测 1607.9 → 1604.3 KB）；
#     ② **关键是它解锁了实例化** —— 保留 GPOS 时 varLib 要跨 master 合并 GPOS，
#        而上游圆体的 master 字形序不一致 ⇒ 必炸 InconsistentGlyphOrder。
#     ③ 中文无标记定位（mark/mkmk）与 kerning 需求 ⇒ GPOS/GSUB 对本项目无实际作用。
#   ⚠️ **GPOS 不在丢弃名单里**（只丢 GSUB/GDEF）：GPOS 承载 **kerning**（西文字距），
#     丢了会让西文排版变宽（实测 +0.74px / 1.49% 的真实界面文案）⇒ 可见视觉回归。
#     GPOS 的规避方式是「子集时暂丢 → 实例化后移植回来」（见 subset_woff2）。
#     GSUB（字形替换，中文无需求）/ GDEF（字形定义，本项目无 mark 定位需求）可直接丢。
DROP_LAYOUT_TABLES = ["GSUB", "GDEF"]
CTRL = [chr(10), chr(13), chr(9)]
ASCII = set(chr(c) for c in range(0x20, 0x7F))
PUNCT = set("，。！？；：、""''（）《》【】·—…％＋℃①②③④⑤⑥⑦⑧⑨⑩✓✗↑↓←→")


def clean(s):
    return "".join(c for c in s if c not in CTRL)


def chrome_sources():
    """界面 chrome 字符集的采集源（v3.105.0 新口径）。
    ⚠️ **不含** bank-ext.js / parsed_bank.json（题库全量 ⇒ 体积随题库无限涨）
    ⚠️ **不含** 00-fonts.css 自己（base64 字符 ⊂ ASCII ⇒ 边际贡献 0，却会误导后来者）
    """
    out = []
    js_dir = os.path.join(ROOT, "src", "js")
    for fn in sorted(os.listdir(js_dir)):
        if fn.endswith(".js"):
            out.append(os.path.join(js_dir, fn))
    css_dir = os.path.join(ROOT, "src", "styles")
    for fn in sorted(os.listdir(css_dir)):
        if fn.endswith(".css") and fn != "00-fonts.css":
            out.append(os.path.join(css_dir, fn))
    for rel in ("src/index.template.html", "src/data/lecture-cards.js", "templates-book.js"):
        p = os.path.join(ROOT, rel)
        if os.path.exists(p):
            out.append(p)
    return out


# v3.109.0：题库**高频**补字上限（详见 top_content_chars 注释）
TOP_CONTENT_N = 120


def read_text(rel):
    try:
        with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as fh:
            return fh.read()
    except Exception:
        return ""


def top_content_chars(n=TOP_CONTENT_N, exclude=None):
    """题库**高频**字符（v3.109.0）——「界面用不到、但题库里高频」的那些字。

    为什么要补这一小撮：换口径（v3.105.0）后 body 子集只含界面 chrome 字符 ⇒
    题库里 834 种字（其中汉字 815）不在子集内 ⇒ 题干/解析里的这些字 fallback 到系统字体。
    实测频次占比 0.29% ⇒ 一道 50 字题干期望含 0.15 个 fallback 字 ⇒ **用户看得见**。
    全补 834 种要 +525 KB（体积失控）；**只补高频 top-120 要 +93 KB**，
    题库出现覆盖 99.725% → **99.913%**（每 570 字才碰 1 次）。
    ⚠️ 只补「高频」而非「全部」⇒ 集合稳定（高频字不随题库变）⇒ **保留 v3.105.0
    「字符集不随题库无限增长」的核心收益**；真出现新高频字时由 check-font-subset.js 门禁兜底。
    ⚠️ 排序必须**确定性**：频次降序 + 同频次按码点升序 ⇒ 跨机器产物逐字一致。
    """
    from collections import Counter
    freq = Counter()
    freq.update(read_text("bank-ext.js"))
    freq.update(read_text("parsed_bank.json"))
    # ⚠️ 用**无反斜杠**的正则（JS→Python 跨语言转义最容易在这里踩坑）；
    #   题库字面量里的换行是转义两字符（\\n），不会跨行匹配 ⇒ 安全。
    for m in re.findall('"([^"]{25,})"', read_text("src/js/04-data.js")):
        freq.update(m)
    for c in CTRL:
        freq.pop(c, None)
    ranked = sorted(freq.items(), key=lambda kv: (-kv[1], ord(kv[0])))
    ex = exclude if exclude is not None else set()
    out = []
    for k, v in ranked:
        if ord(k) in ex:
            continue
        out.append(k)
        if len(out) >= n:
            break
    return out


def collect_charset():
    """界面 chrome 字符集（body 字体用，v3.105.0 换轨）。"""
    chars = set()
    for f in chrome_sources():
        with open(f, "r", encoding="utf-8") as fh:
            txt = fh.read()
        if os.path.basename(f) == "04-data.js":
            for m in re.finditer('"([^"]{1,24})"', txt):
                chars.update(m.group(1))
        else:
            chars.update(txt)
    chars.update(ASCII)
    chars.update(PUNCT)
    for c in CTRL:
        chars.discard(c)
    # v3.109.0：补题库**高频**字符（仅补「界面 chrome 集之外」的那些）⇒ 见 top_content_chars
    extra = top_content_chars(TOP_CONTENT_N, exclude=set(ord(c) for c in chars))
    chars.update(extra)
    print("body: + %d 高频内容字符（题库高频但界面不用）" % len(extra))
    return "".join(sorted(chars))


def display_charset():
    """**display 字体**的字符集（v3.106.0）。

    ⚠️ **优先读渲染实测清单** `src/styles/display-glyphs.json`（由 scripts/collect-display-glyphs.js
    用 Playwright 渲染后收集所有 `.zk-display` 元素的实际文本）⇒ **精确、不漏、不虚胖**。
    ⚠️ 清单缺失 ⇒ 回退到内置白名单（只覆盖已知使用点的固定文案）⇒ 可能漏字 ⇒ 需补。
    """
    if os.path.exists(DISPLAY_GLYPHS_JSON):
        with open(DISPLAY_GLYPHS_JSON, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        chars = set(data.get("glyphs", []))
        chars.update(ASCII)
        chars.update(PUNCT)
        for c in CTRL:
            chars.discard(c)
        return "".join(sorted(chars))
    print("⚠️ 未找到 display 字形清单，回退白名单（可能漏字）:", os.path.relpath(DISPLAY_GLYPHS_JSON, ROOT))
    return _display_charset_fallback()


def _display_charset_fallback():
    """内置白名单回退（仅当渲染实测清单缺失时用）。"""
    """回退实现：从模板静态文本估算标题级字符集（精度低于渲染实测清单）。
    display 只用于品牌层（大标题/科目标题/关键数字）⇒ **不需要题库字符**（那是 body 的活）
    取字来源：
      ① 模板里的 h1/h2/h3 与标题类 class 的**静态文本**；
      ② 界面源码里 ≤12 字的中文连续片段（覆盖科目名等动态标题的用字）。
    ⚠️ 模板插值内容是运行时数据，不静态计入，由 ② 兜底。
    """
    text = ""
    for fn in sorted(os.listdir(os.path.join(ROOT, "src", "js"))):
        if fn.endswith(".js"):
            with open(os.path.join(ROOT, "src", "js", fn), "r", encoding="utf-8") as fh:
                text += fh.read()
    with open(os.path.join(ROOT, "src", "index.template.html"), "r", encoding="utf-8") as fh:
        text += fh.read()
    chars = set()
    # ① 只抓**真·大标题**（display 真正会用到的那几处）：
    #    ⚠️ 不抓 h2/h3/chip-sub/hero__sub 等 —— 那是普通内容层（属 body 圆体），
    #    抓进来会让 display 字符集从 ~500 涨到 1761（base64 323 KB，超预算一倍多）。
    pats = [
        '<h1[^>]*>(.*?)</h1>',
        'class="(?:view-title|hero__title|empty-title|op-title)[^"]*"[^>]*>(.*?)<',
    ]
    raw = ""
    for p in pats:
        raw += "".join(re.findall(p, text, re.S))
    raw = re.sub(chr(36) + r'\{[^}]*\}', '', raw)
    raw = re.sub('<[^>]+>', '', raw)
    chars.update(raw)
    # ② ≤6 字的中文连续片段（覆盖科目名/标签等动态标题用字）
    #   ⚠️ 上限从 12 收到 6：12 字版实测 1761 字 / base64 323 KB（超方案预算 151 KB 一倍多）；
    #   6 字版仍覆盖「史纲/马原/习概/艺史/艺概/思政」这类 2-3 字科目名与 2-4 字标签。
    for m in re.findall('[\u4e00-\u9fff]{1,4}', text):
        chars.update(m)
    chars.update(ASCII)
    chars.update(PUNCT)
    for c in CTRL:
        chars.discard(c)
    return "".join(sorted(chars))


def rename_display(f, family):
    """把 display 子集的**字体名**改为 zk-display（OFL Reserved Font Name 合规）。

    ⚠️ 得意黑声明了 Reserved Font Name <Smiley> 与 <得意黑> ⇒ OFL 规定 Modified Version
       **不得以这些名字作为字体名** ⇒ name 1/2/4/6 必须全部改掉。
    ⚠️ 但**版权声明与许可声明必须保留**（OFL 的义务）⇒ name 0/13 保留原版权（含 RFN 声明）
       并加注「已修改为子集」—— 这是业界通行做法：RFN 不得用于**字体名**，而非不得出现在版权行。
    """
    nt = f["name"]
    nt.setName(family, 1, 3, 1, 0x409)
    nt.setName("Regular", 2, 3, 1, 0x409)
    nt.setName(family + " Regular", 4, 3, 1, 0x409)
    nt.setName(family + "-Regular", 6, 3, 1, 0x409)
    nt.setName(
        "Copyright (c) 2022--2024 atelierAnchor <https://atelier-anchor.com>, "
        "with Reserved Font Name <Smiley> and <得意黑>. "
        "Licensed under the SIL Open Font License, Version 1.1. "
        "Modified version: subset embedded in shixi; Reserved Font Names are not used as the font name.",
        0, 3, 1, 0x409)
    nt.setName(
        "This Font Software is licensed under the SIL Open Font License, Version 1.1. "
        "Modified version: character subset embedded in shixi; font name changed to "
        + family + "; Reserved Font Names <Smiley> and <得意黑> are not used as the font name. "
        "Full license text: fonts/OFL-SmileySans.txt",
        13, 3, 1, 0x409)


def subset_woff2(font_path, text, drop_vvar=True, rename_to=None, pin_rond=False):
    """子集化 → woff2 字节；返回 (woff2 bytes, 实际 cmap codepoint 列表)

    v4.0.11：pin_rond=True 时，在**子集之后**做变体实例化（钉住未使用的 ROND 圆度轴）。
      ⚠️ 顺序不可颠倒：先实例化再子集会触发 varLib 的跨 master GPOS 合并，
         而上游圆体的 master 字形序不一致 ⇒ InconsistentGlyphOrder 直接炸。
         子集产物已丢弃 GPOS/GSUB/GDEF ⇒ 不再有 master 合并 ⇒ 实例化可正常完成。
      ⚠️ 钉住 ROND=100（其默认值）⇒ **零视觉变化**：实测 2709 个字形在
         wght=400 / 700 下轮廓字节数**逐个完全一致**（0 处差异）。
    """
    from fontTools import ttLib
    from fontTools.subset import Subsetter, Options
    from fontTools.ttLib import woff2
    # ⚠️ recalcTimestamp=False / recalcBBoxes=False ⇒ save() 不改写 head 时间戳与 bbox
    #   （可复现构建的前提，见下方保存前注释）
    f = ttLib.TTFont(font_path, recalcTimestamp=False, recalcBBoxes=False)
    opts = Options()
    opts.flavor = "woff2"
    opts.layout_features = ["kern", "mark", "mkmk"]
    opts.name_IDs = [1, 2]
    opts.desubroutinize = True
    if drop_vvar:
        opts.drop_tables += ["VORG", "VVAR", "vmtx", "vhea"]
    opts.drop_tables += DROP_LAYOUT_TABLES
    ss = Subsetter(options=opts)
    ss.populate(text=text)
    ss.subset(f)
    # ⚠️ kerning（GPOS）备份：丢表才能绕开 varLib 的跨 master 合并（见下方移植处）。
    #   备份的是**同一份子集**的 GPOS ⇒ 与实例化产物的字形序逐字一致 ⇒ 移植安全。
    gpos_backup = None
    if pin_rond and "GPOS" in f:
        gpos_backup = {"GPOS": f["GPOS"]}
        del f["GPOS"]   # ⚠️ 必须真的摘掉（不靠 drop_tables）⇒ 实例化才不触发 master 合并
    if pin_rond:
        from fontTools.varLib import instancer
        axes = [a.axisTag for a in f["fvar"].axes] if "fvar" in f else []
        if "ROND" in axes:
            f = instancer.instantiateVariableFont(
                f, {"ROND": ROND_PIN}, updateFontNames=False, optimize=True)
            # ⚠️ 必须删 BASE：它记录的是**实例化前**的双轴基线对齐信息，
            #   而 VarStore 已变单轴 ⇒ 编译期断言炸
            #   （AssertionError: RegionAxisCount 1 vs 2）⇒ 连字体都存不出来。
            #   BASE 是「基线对齐表」，本项目无跨脚本基线对齐需求 ⇒ 可安全丢弃
            #   （实测体积影响 < 1 KB，与本次瘦身收益相比可忽略）。
            for t in ("BASE",):
                if t in f:
                    del f[t]
            # ⚠️ 必须把 GPOS（kerning）移植回来：
            #   丢弃 GPOS 会让**西文字距变宽**（实测 canvas measureText：Latin +8.47px@100px，
            #   真实界面文案最大 +0.74px / 1.49%）⇒ 属**可见视觉回归**，不可接受。
            #   为何不能「带着 GPOS 一起实例化」：varLib 要跨 master 合并 GPOS，
            #   而上游圆体的 master 字形序不一致 ⇒ 必炸 InconsistentGlyphOrder。
            #   ⇒ 解法：实例化前先把 GPOS 从字体里摘下（丢表避免 master 合并），
            #      实例化后再把**同源子集**的 GPOS 装回去 —— 实测两份子集字形序逐字一致
            #      （2726 glyphs 完全相同）⇒ 移植安全，且 kerning 字形对 132 个**零差异**。
            #   ⚠️ 上游的 kerning 是**静态**的（GPOS 内 0 个 Device 表 ⇒ 不随 ROND/wght 变）
            #      ⇒ 移植后 kerning 效果与原字体完全一致。
            if gpos_backup is not None and "GPOS" in gpos_backup:
                f["GPOS"] = gpos_backup["GPOS"]
            # ⚠️ 必须钉住 head 表时间戳：fontTools 编译时把**当前时间**写进
            #   head.created / head.modified ⇒ 同一份源码每次构建产出的 woff2 字节不同
            #   （实测两次重跑差 388~500 字节）⇒ 生成物门禁永远判红。
            #   ⚠️ 这是**上游既有隐患、本批首次暴露**：build-fonts.py 此前不在 npm run build
            #   链路上 ⇒ 从未连续跑过两次 ⇒ 不曾暴露非确定性。
            #   ⚠️ 口径与 scripts/build-single.js 的 SOURCE_DATE_EPOCH 约定一致（可复现构建）。
            #   ⚠️ 注意：必须在**保存前**再设一次（fontTools 在 save() 阶段会重写
            #     head.modified 为当前时间 ⇒ 只在实例化后设一次不够）。
            f["head"].created = FONT_EPOCH
            f["head"].modified = FONT_EPOCH
        else:
            print("  ⚠️ 源字体无 ROND 轴，跳过实例化（体积不回退，仅无收益）")
    if rename_to:
        rename_display(f, rename_to)
    # ⚠️ 可复现构建：fontTools 在 save() 时把**当前时间**写进 head.modified
    #   ⇒ 同一份源码两次构建产出的 woff2 字节不同 ⇒ 生成物门禁永远判红。
    #   ⇒ 在保存前固定 created/modified（口径同 scripts/build-single.js 的 SOURCE_DATE_EPOCH）。
    f["head"].created = FONT_EPOCH
    f["head"].modified = FONT_EPOCH
    # ⚠️ 可复现构建（关键）：**不能**用 f.flavor = "woff2" + f.save() 直接出 woff2 ——
    #   那条路径默认 recalcTimestamp=True ⇒ save() 会把当前时间写进 head.modified，
    #   且 checkSumAdjustment 随之变化 ⇒ 同一份源码两次构建产出**字节不同**
    #   （实测两次差 388~840 字节）⇒ 生成物门禁（比对入库产物）永远判红。
    #   ⇒ 改为显式两步：① 以 recalcTimestamp=False / recalcBBoxes=False 存 sfnt；
    #      ② 再走 fontTools.ttLib.woff2.compress 压成 woff2（实测此路径完全确定）。
    sfnt = io.BytesIO()
    f.flavor = None
    f.save(sfnt, reorderTables=False)
    buf = io.BytesIO()
    woff2.compress(io.BytesIO(sfnt.getvalue()), buf, transform_tables=[])
    w2 = buf.getvalue()
    if w2[:4] != b"wOF2":
        sys.exit("产物不是 WOFF2 —— 拒绝注入")
    cps = sorted(ttLib.TTFont(io.BytesIO(w2)).getBestCmap().keys())
    return w2, cps


def main():
    blocks = []
    manifests = {}

    text = collect_charset()
    print("body charset: %d chars (chrome 口径)" % len(text))
    import py7zr
    for root, _, files in os.walk(FONT_DIR):
        for fn in files:
            if fn.lower().endswith((".ttf", ".otf")) and "SmileySans" not in fn:
                os.remove(os.path.join(root, fn))
                print("removed stale font intermediate:", fn)
    if not os.path.exists(os.path.join(FONT_DIR, "ResourceHanRoundedCN-VF.otf")):
        with py7zr.SevenZipFile(ARCHIVE) as z:
            z.extractall(FONT_DIR)
    vf_path = os.path.join(FONT_DIR, "ResourceHanRoundedCN-VF.otf")
    if not os.path.exists(vf_path):
        sys.exit("no body font found after extraction")
    print("found font file:", os.path.basename(vf_path))
    w2, cps = subset_woff2(vf_path, text, pin_rond=True)
    b64 = base64.b64encode(w2).decode("ascii")
    print("body: %d KB woff2, base64 %d KB, %d codepoints" % (len(w2)//1024, len(b64)//1024, len(cps)))
    blocks.append(
        '@font-face { font-family: "zk-rounded"; font-weight: 200 900; font-display: swap; '
        'src: url(data:font/woff2;base64,' + b64 + ') format("woff2-variations"); }'
    )
    manifests[CHARSET_JSON] = {"font": "zk-rounded", "source": "chrome", "count": len(cps), "chars": cps}

    if os.path.exists(DISPLAY_FONT):
        dtext = display_charset()
        print("display charset: %d chars (标题级口径)" % len(dtext))
        dw2, dcps = subset_woff2(DISPLAY_FONT, dtext, rename_to=DISPLAY_FAMILY)
        db64 = base64.b64encode(dw2).decode("ascii")
        print("display: %d KB woff2, base64 %d KB, %d codepoints" % (len(dw2)//1024, len(db64)//1024, len(dcps)))
        blocks.append(
            '@font-face { font-family: "' + DISPLAY_FAMILY + '"; font-weight: 400; font-display: swap; '
            'src: url(data:font/woff2;base64,' + db64 + ') format("woff2"); }'
        )
        manifests[DISPLAY_CHARSET_JSON] = {"font": DISPLAY_FAMILY, "source": "display-title", "count": len(dcps), "chars": dcps}
    else:
        print("⚠️ 未找到 display 字体，跳过（", DISPLAY_FONT, "）")

    with open(INDEX, "r", encoding="utf-8") as fh:
        html = fh.read()
    a, b = html.index(MARK_A), html.index(MARK_B)
    new_html = html[:a] + MARK_A + chr(10) + chr(10).join(blocks) + chr(10) + MARK_B + html[b + len(MARK_B):]
    with open(INDEX, "w", encoding="utf-8", newline="") as fh:
        fh.write(new_html)
    print("injected into %s (%d bytes total)" % (os.path.relpath(INDEX, ROOT), len(new_html)))

    for path, m in manifests.items():
        with open(path, "w", encoding="utf-8", newline="") as fh:
            json.dump(m, fh, ensure_ascii=False, indent=1, sort_keys=True)
            fh.write(chr(10))
        print("manifest → %s (%d codepoints)" % (os.path.relpath(path, ROOT), m["count"]))
    print("⇒ 记得重跑 node scripts/build-app.js 让 index.html 带上新字体")


if __name__ == "__main__":
    main()