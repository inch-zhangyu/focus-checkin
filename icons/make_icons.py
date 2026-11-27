"""生成应用图标：紫色底 + 小白脸（和 app 里的小表情一致）。"""
from PIL import Image, ImageDraw, ImageFilter

OUT = r"D:\deepseek 工作区\focus-checkin\icons"
S = 1024


def rounded_mask(size, radius_ratio=0.225):
    m = Image.new("L", (size, size), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255)
    return m


def gradient(size, top, bottom):
    img = Image.new("RGB", (1, size))
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / (size - 1)
        d.point((0, y), tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)))
    return img.resize((size, size))


def build(size, rounded=True):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bg = gradient(S, (140, 124, 246), (100, 84, 224)).convert("RGBA")
    if rounded:
        bg.putalpha(rounded_mask(S))
    img.alpha_composite(bg)

    d = ImageDraw.Draw(img)
    cx = cy = S / 2

    # 一圈淡淡的时间弧，暗示“计时”
    ar = S * 0.405
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(layer).arc(
        [cx - ar, cy - ar, cx + ar, cy + ar], -90, 200,
        fill=(255, 255, 255, 105), width=int(S * 0.022)
    )
    img.alpha_composite(layer)

    # 脸的柔和白底
    fr = S * 0.315
    d.ellipse([cx - fr, cy - fr, cx + fr, cy + fr], fill=(255, 255, 255, 255))

    # 眼睛
    er = S * 0.040
    for ex in (-S * 0.105, S * 0.105):
        d.ellipse([cx + ex - er, cy - S * 0.035 - er, cx + ex + er, cy - S * 0.035 + er], fill=(91, 75, 214, 255))

    # 微笑
    w = int(S * 0.028)
    d.arc([cx - S * 0.105, cy - S * 0.015, cx + S * 0.105, cy + S * 0.115], 20, 160, fill=(91, 75, 214, 255), width=w)

    # 腮红
    for ex in (-S * 0.185, S * 0.185):
        r = S * 0.043
        d.ellipse([cx + ex - r, cy + S * 0.062 - r, cx + ex + r, cy + S * 0.062 + r], fill=(255, 190, 210, 200))

    return img.resize((size, size), Image.LANCZOS)


build(S).save(f"{OUT}/icon-1024.png")
build(512).save(f"{OUT}/icon-512.png")
build(192).save(f"{OUT}/icon-192.png")

maskable = Image.new("RGBA", (S, S), (0, 0, 0, 0))
maskable.alpha_composite(gradient(S, (140, 124, 246), (100, 84, 224)).convert("RGBA"))
inner = build(int(S * 0.76))
maskable.alpha_composite(inner, ((S - inner.width) // 2, (S - inner.height) // 2))
maskable.resize((512, 512), Image.LANCZOS).save(f"{OUT}/icon-512-maskable.png")

build(180, rounded=False).save(f"{OUT}/apple-touch-icon.png")
build(64).save(f"{OUT}/favicon.png")
print("icons done")
