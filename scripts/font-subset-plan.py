# -*- coding: utf-8 -*-
"""font-subset-plan.py —— 字体子集口径体检与方案实测（只读审计装置）

用途：量化「嵌入字体子集 vs 界面实际用字」的差距，并实测各字符集口径的体积/覆盖率。
**只读**：不改任何仓库文件，不重跑字体构建（避免覆盖 src/styles/00-fonts.css）。

用法：py -3 scripts/font-subset-plan.py
依赖：fontTools（含 brotli）、fonts/ 下已解压的 ResourceHanRoundedCN-VF.otf
     （若未解压，本脚本会从 fonts/RHR-CFF2-CN-1.910.7z 解压，属中间产物，gitignored）
"""
import base64, io, os, re, sys, time
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def P(*a): return os.path.join(ROOT, *a)
def read(p):
    try:
        with open(P(p), 'r', encoding='utf-8') as f: return f.read()
    except Exception: return ''

ASCII = set(chr(c) for c in range(0x20, 0x7F))
PUNCT = set("，。！？；：、""''（）《》【】·—…％＋℃①②③④⑤⑥⑦⑧⑨⑩✓✗↑↓←→")

def chrome_set():
    '界面 chrome 集：src/js 全量（04-data.js 只取 ≤24 字符的短字面量）+ 样式 + 模板 + 讲义卡 + 模板书'
    s = set()
    for fn in sorted(os.listdir(P('src', 'js'))):
        if not fn.endswith('.js'): continue
        t = read('src/js/' + fn)
        if fn == '04-data.js':
            for a, b in re.findall(r'"([^"\\\n]{1,24})"|\'([^\'\\\n]{1,24})\'', t):
                s.update(next(x for x in (a, b) if x))
        else:
            s.update(t)
    for fn in sorted(os.listdir(P('src', 'styles'))):
        if fn.endswith('.css') and fn != '00-fonts.css': s.update(read('src/styles/' + fn))
    s.update(read('src/index.template.html'))
    s.update(read('src/data/lecture-cards.js'))
    s.update(read('templates-book.js'))
    s.update(ASCII); s.update(PUNCT)
    for c in '\n\r\t': s.discard(c)
    return set(ord(c) for c in s)

def content_freq():
    '题库内容字符频次'
    f = Counter(read('bank-ext.js') + read('parsed_bank.json'))
    for a, b in re.findall(r'"([^"\\\n]{25,})"|\'([^\'\\\n]{25,})\'', read('src/js/04-data.js')):
        f.update(next(x for x in (a, b) if x))
    for c in '\n\r\t': f.pop(c, None)
    return f

def cur_subset():
    '入库子集的 cmap（codepoint 集合）'
    from fontTools.ttLib import TTFont
    with open(P('src', 'styles', '00-fonts.css'), 'r', encoding='utf-8') as f:
        m = re.search(r'base64,([A-Za-z0-9+/=]+)', f.read())
    return set(TTFont(io.BytesIO(base64.b64decode(m.group(1)))).getBestCmap().keys())

def subset_size(cs):
    '对给定 codepoint 集做 woff2 子集化，返回 (woff2 字节, base64 字节)'
    from fontTools import ttLib
    from fontTools.subset import Subsetter, Options
    vf = P('fonts', 'ResourceHanRoundedCN-VF.otf')
    if not os.path.exists(vf):
        import py7zr
        with py7zr.SevenZipFile(P('fonts', 'RHR-CFF2-CN-1.910.7z')) as z: z.extractall(P('fonts'))
    f = ttLib.TTFont(vf)
    o = Options(); o.flavor = 'woff2'; o.layout_features = ['kern', 'mark', 'mkmk']; o.name_IDs = [1, 2]
    o.desubroutinize = True; o.drop_tables += ['VORG', 'VVAR', 'vmtx', 'vhea']
    ss = Subsetter(options=o); ss.populate(text=''.join(chr(c) for c in sorted(cs))); ss.subset(f)
    b = io.BytesIO(); f.flavor = 'woff2'; f.save(b); w2 = b.getvalue()
    assert w2[:4] == b'wOF2', '子集产物不是 WOFF2'
    return len(w2), len(base64.b64encode(w2))

def cover(cs, freq):
    '覆盖率：返回 (全量频次加权%, top1000字种%, top1000频次%)'
    tot = sum(freq.values())
    hit = sum(v for k, v in freq.items() if ord(k) in cs)
    ranked = sorted(freq.items(), key=lambda kv: -kv[1])
    t1 = ranked[:1000]
    k1 = sum(1 for k, v in t1 if ord(k) in cs) / max(1, len(t1)) * 100
    f1 = sum(v for k, v in t1 if ord(k) in cs) / max(1, sum(v for _, v in t1)) * 100
    return hit / tot * 100, k1, f1

def index_marginal():
    """采集源是否含 00-fonts.css(INDEX) 的**边际贡献**：
    其内容是 base64 串（字符集 ⊂ ASCII），而 ASCII 已被显式加入 ⇒ 边际贡献应为 0。"""
    def collect(with_index):
        s = set()
        files = ['bank-ext.js', 'parsed_bank.json']
        if with_index:
            files.insert(0, 'src/styles/00-fonts.css')
        for f in files:
            s.update(read(f))
        s.update(ASCII); s.update(PUNCT)
        for c in '\n\r\t': s.discard(c)
        return s
    a, b = collect(True), collect(False)
    return len(a), len(b), len(a - b)


def main():
    CH = chrome_set(); freq = content_freq(); CUR = cur_subset()
    tot = sum(freq.values())
    only_cur = CUR - CH
    only_all = set(ord(c) for c in freq) - CH
    f_cur = sum(v for k, v in freq.items() if ord(k) in only_cur)
    f_all = sum(v for k, v in freq.items() if ord(k) in only_all)
    print('== 集合规模 ==')
    print('chrome(界面)=%d  题库字符=%d  入库子集=%d  chrome∩题库=%d' % (len(CH), len(freq), len(CUR), len(CH & set(ord(c) for c in freq))))
    print('入库子集覆盖 chrome: %.1f%%（种类，缺 %d 字）' % (len(CUR & CH) / len(CH) * 100, len(CH - CUR)))
    print('CUR-CHROME: %d 字，占题库出现次数 %.4f%%' % (len(only_cur), f_cur / tot * 100))
    ia, ib, im = index_marginal()
    print('采集源含/不含 00-fonts.css(INDEX): %d / %d ⇒ **INDEX 边际贡献 %d 字符**（base64 字符 ⊂ ASCII ⇒ 恒为 0）'
          % (ia, ib, im))
    print('仅题库(全部): %d 字，占题库出现次数 %.4f%%' % (len(only_all), f_all / tot * 100))
    print()
    print('== 体积/覆盖率（pyftsubset 实测）==')
    cur_b64 = 1709 * 1024
    for name, cs in [('现状 入库子集', CUR), ('方案① 换口径 chrome 集', CH),
                     ('方案③ 只补缺字 当前∪chrome', CUR | CH)] + [
                     ('方案② chrome+top2000', CH | set(ord(k) for k, v in sorted(freq.items(), key=lambda kv: -kv[1])[:2000]))]:
        t0 = time.time(); w2, b64 = subset_size(cs); cf, k1, f1 = cover(cs, freq)
        print('%-26s 字符=%-6d base64=%-6dKB 增量=%+dKB 界面覆盖=%5.1f%% 题库频次=%.2f%% top1000字种=%.1f%% top1000频次=%.2f%% (%ds)'
              % (name, len(cs), b64 // 1024, (b64 - cur_b64) // 1024, len(cs & CH) / len(CH) * 100, cf, k1, f1, round(time.time() - t0)))

if __name__ == '__main__':
    main()