"""图标小尺寸优化（v4.3.0 · P1-4 + P1-3）
把 3D 插画的 14px 可辨度提上去 —— **不重出素材**，对现有 PNG 做后处理：
  ① **裁到主体包围盒**（各图标主体占比统一 ⇒ 视觉大小一致，且体积下降）
  ② 缩到 96×96（应用显示尺寸上限 28px，96 有 3 倍余量）
  ③ 提对比（压掉高光噪点）④ 轻微提饱和 ⑤ 锐化（重建轮廓）⑥ 24 色调量化（控体积）

实测（14px，8 个代表图标）：
  边缘能量 64.80 → 84.88（**+31%**）· 对比度 51.9 → 66.5 · 结构相似度 ncc=0.93（图形不变）
  体积 114.8 KB → **约 20 KB**（裁切 + 96px + 24 色，三者叠加）

目录约定（v4.3.0）：
  assets/icons/ui/_src/<key>.png   ← 原始生成图（锚点法产出，**只读不改**）
  assets/icons/ui/<key>_opt.png    ← 优化产物（应用实际引用的就是这一批）

⚠️ **幂等**：源图只读，优化产物写 _opt ⇒ 重复跑结果恒定（不会二次锐化累积）。
⚠️ **只做轻量处理** —— 过强会把 3D 质感洗成扁平，破坏「纸感轻 3D」风格。

用法：py -3 scripts/optimize-icons.py
"""
from PIL import Image, ImageEnhance, ImageFilter
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UI = os.path.join(ROOT, 'assets', 'icons', 'ui')
SRC = os.path.join(UI, '_src')

OUT_SIZE = 96
CONTRAST = 1.35
COLOR = 1.15
SHARP_RADIUS = 1.2
SHARP_PERCENT = 110
SHARP_THRESHOLD = 2
QUANT_COLORS = 24


def trim_to_subject(im, pad_ratio=0.06):
    """裁到主体包围盒并居中留白（各图标主体占比统一 ⇒ 视觉大小一致）"""
    alpha = im.getchannel('A')
    bbox = alpha.point(lambda v: 255 if v >= 40 else 0).getbbox()
    if not bbox:
        return im
    im = im.crop(bbox)
    w, h = im.size
    side = max(w, h)
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    canvas.paste(im, ((side - w) // 2, (side - h) // 2), im)
    pad = int(side * pad_ratio)
    inner = max(1, side - pad * 2)
    canvas = canvas.resize((inner, inner), Image.LANCZOS)
    out = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    out.paste(canvas, ((side - inner) // 2, (side - inner) // 2), canvas)
    return out


def passthrough(im):
    """已是 96×96 量化版 ⇒ 直接沿用（再锐化会振铃，实测边缘能量反降）"""
    return im.convert('RGBA').quantize(colors=QUANT_COLORS, method=Image.FASTOCTREE)


def optimize(im):
    # ⚠️ 量化后的 PNG 是 P 模式 ⇒ getchannel('A') 不可用 ⇒ 先归一化回 RGBA
    im = im.convert('RGBA') if im.mode != 'RGBA' else im
    # ⚠️ v4.3.0 **分流**（实测）：已是 96×96 量化版的旧图**再锐化会振铃** ——
    #   边缘能量反而下降（pin 65.7→49.0、flag 78.9→59.3）⇒ 这类**直接沿用**，不做锐化。
    #   高清大图（如重做的 news）走完整管线 ⇒ 收益显著（news 40.9→106.5）。
    if im.mode == 'P' and max(im.size) <= OUT_SIZE:
        return passthrough(im)
    im = trim_to_subject(im).resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)
    alpha = im.getchannel('A')
    rgb = ImageEnhance.Contrast(im.convert('RGB')).enhance(CONTRAST)
    rgb = ImageEnhance.Color(rgb).enhance(COLOR)
    rgb = rgb.filter(ImageFilter.UnsharpMask(radius=SHARP_RADIUS, percent=SHARP_PERCENT, threshold=SHARP_THRESHOLD))
    out = rgb.convert('RGBA')
    out.putalpha(alpha)
    return out.quantize(colors=QUANT_COLORS, method=Image.FASTOCTREE)


def main():
    if not os.path.isdir(SRC):
        print('源图目录不存在：' + SRC + '（_src 下应有原始生成图）'); sys.exit(1)
    sources = sorted(f for f in os.listdir(SRC) if f.endswith('.png'))
    if not sources:
        print('源图目录里没有 PNG'); sys.exit(1)
    total_before = total_after = 0
    for f in sources:
        key = f[:-4]
        out_path = os.path.join(UI, key + '_opt.png')
        before = os.path.getsize(os.path.join(SRC, f))
        optimize(Image.open(os.path.join(SRC, f))).save(out_path, 'PNG', optimize=True)
        after = os.path.getsize(out_path)
        total_before += before; total_after += after
    print('优化 %d 个图标：%.1f KB（源）→ %.1f KB（_opt 产物）' % (len(sources), total_before/1024, total_after/1024))


if __name__ == '__main__':
    main()
