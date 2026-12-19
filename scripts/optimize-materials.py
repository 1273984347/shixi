""""
轻量版素材产出（v4.4.0）——把 assets/materials/ 的 4K 母版压成页面可用的轻量版。

为什么需要：
  · assets/materials/ 里 6 张是 4K 母版（单张 ~2 MB），直接挂页面会让
    桌面端首屏多拉 12 MB、移动端单文件版同步暴涨。
  · 仓库既有先例：assets/cards/light/ + assets/banners/light/ 走「轻量层」，
    由 scripts/build-single.js 在打包时内联进手机单文件版 ⇒ 手机端零外链。

做法（锚点法，仿 scripts/optimize-icons.py）：
  母版 assets/materials/*.jpg  只读不改  →  产物 assets/materials/light/*.jpg
  ⚠️ 幂等：产物写 light/ ⇒ 重复跑结果恒定。

尺寸口径（对齐既有轻量层）：
  1:1  科目封面  →  512×512   （对齐 assets/cards/light/）
  4:5  海报      →  800×1000  （竖版海报，手机宽 ~420 足够 2× 屏）
  3:2  空状态/装饰 → 1200×800  （横向图，铺满区块宽度）

用法：py -3 scripts/optimize-materials.py
"""
from PIL import Image
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets', 'materials')
OUT = os.path.join(SRC, 'light')

# 母版名 → (输出名, 宽, 高)  —— 产物落在 assets/materials/light/
# ⚠️ 两张科目卡片**不在此表**：它们的最终生效路径是 assets/cards/ 与 assets/cards/light/
#    （见 CARD_COVERS）⇒ 不在 materials/light/ 留中间产物，避免仓库里堆应用不引用的文件。
JOBS = [
    ('zk-new-poster-study-01.jpg',      'zk-poster-study.jpg',        800, 1000),
    ('zk-new-poster-achievement-01.jpg','zk-poster-achievement.jpg',  800, 1000),
    ('zk-new-empty-state-01.jpg',       'zk-empty-state.jpg',         1200, 800),
    ('zk-new-abstract-decor-01.jpg',    'zk-abstract-decor.jpg',      1200, 800),
]

# 两张科目卡片另出一份到**应用实际引用的最终路径**（个人页科目封面区）。
#   ⚠️ 为什么放在这里而不是一次性命令：构建产物必须可复现 ⇒ 谁跑 build 都能得到同一批字节。
#   ⚠️ 母版层（assets/cards/*.jpg，1024²）供桌面端原图使用，轻量层（assets/cards/light/*.jpg，512²）
#      才是应用引用 + 手机版内联的那一份（scripts/build-single.js 的 LOCAL_IMG_RE）。
CARD_COVERS = [
    ('zk-new-card-sizheng-01.jpg', 'zk-card-sizheng.jpg'),
    ('zk-new-card-yingyu-01.jpg',  'zk-card-yingyu.jpg'),
]
CARD_MASTER_SIDE = 1024   # 对齐既有母版规格 assets/cards/*.jpg（1024×1024）
CARD_LIGHT_SIDE = 512     # 对齐既有轻量层规格 assets/cards/light/*.jpg（512×512）

# JPEG 质量：既有轻量层 cards/light ~17 KB / banners/light ~47 KB
# 质量 78 + progressive + 4:2:0 ⇒ 图边缘柔和无振铃，体积可控。
QUALITY = 78
SUBSAMPLING = 0  # 4:2:0


def make_light(src_path, out_path, w, h):
    im = Image.open(src_path)
    if im.mode != 'RGB':
        im = im.convert('RGB')
    # LANCZOS 缩放 ⇒ 4K 母版缩到轻量层不糊
    im = im.resize((w, h), Image.LANCZOS)
    im.save(out_path, 'JPEG', quality=QUALITY, subsampling=SUBSAMPLING,
            optimize=True, progressive=True)
    return os.path.getsize(out_path)


def make_cover(src_path, dst_path, side):
    im = Image.open(src_path)
    if im.mode != 'RGB':
        im = im.convert('RGB')
    im = im.resize((side, side), Image.LANCZOS)
    im.save(dst_path, 'JPEG', quality=82, subsampling=0, optimize=True, progressive=True)
    return os.path.getsize(dst_path)


def main():
    if not os.path.isdir(SRC):
        print('母版目录不存在: ' + SRC)
        sys.exit(1)
    os.makedirs(OUT, exist_ok=True)
    total = 0
    for name, out_name, w, h in JOBS:
        src = os.path.join(SRC, name)
        if not os.path.exists(src):
            print('SKIP 母版缺失: ' + name)
            continue
        dst = os.path.join(OUT, out_name)
        size = make_light(src, dst, w, h)
        total += size
        print(f'OK  {out_name:32s} {w}x{h}  {size/1024:6.1f} KB')
    print(f'--- 轻量层合计 {total/1024:.1f} KB ---')

    # 科目封面：同一批母版 → 母版层(1024²) + 轻量层(512²) 两处最终路径
    cover_total = 0
    for name, base in CARD_COVERS:
        src = os.path.join(SRC, name)
        if not os.path.exists(src):
            print('SKIP 母版缺失: ' + name)
            continue
        master = os.path.join(ROOT, 'assets', 'cards', base)
        light = os.path.join(ROOT, 'assets', 'cards', 'light', base)
        sm = make_cover(src, master, CARD_MASTER_SIDE)
        sl = make_cover(src, light, CARD_LIGHT_SIDE)
        cover_total += sm + sl
        print(f'OK  cards/{base} (母版 {CARD_MASTER_SIDE}² {sm/1024:.1f} KB) + '
              f'cards/light/{base} ({CARD_LIGHT_SIDE}² {sl/1024:.1f} KB)')
    print(f'--- 科目封面合计 {cover_total/1024:.1f} KB ---')


if __name__ == '__main__':
    main()
