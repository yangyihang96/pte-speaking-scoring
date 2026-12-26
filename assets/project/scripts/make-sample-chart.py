"""画样题用的柱状图（public/images/riverton-commute.png）。只有想改样题时才需要重跑。
用法：python3 scripts/make-sample-chart.py   需要 Pillow。数据是自编的，要和 src/materials.js 里的图片要点一致。"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROWS = [("Car", 58, 44), ("Bus", 22, 27), ("Bicycle", 8, 16), ("On foot", 12, 13)]
W, H, LEFT, BOTTOM, TOP = 900, 560, 90, 470, 110
INK, GRID, OLD, NEW = "#22313f", "#d9dfe5", "#8fa8bf", "#1f6f8b"


def font(size):
    for name in ("/System/Library/Fonts/Helvetica.ttc", "DejaVuSans.ttf", "Arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


image = Image.new("RGB", (W, H), "white")
draw = ImageDraw.Draw(image)
draw.text((W / 2, 34), "How residents of Riverton travel to work", font=font(28), fill=INK, anchor="mm")
y = lambda value: BOTTOM - (BOTTOM - TOP) * value / 60
for tick in range(0, 61, 10):
    draw.line((LEFT, y(tick), W - 40, y(tick)), fill=GRID, width=1)
    draw.text((LEFT - 12, y(tick)), f"{tick}%", font=font(18), fill=INK, anchor="rm")
step = (W - 40 - LEFT) / len(ROWS)
for i, (label, before, after) in enumerate(ROWS):
    center = LEFT + step * (i + 0.5)
    for x, value, colour in ((center - 58, before, OLD), (center + 4, after, NEW)):
        draw.rectangle((x, y(value), x + 54, BOTTOM), fill=colour)
        draw.text((x + 27, y(value) - 14), f"{value}%", font=font(18), fill=INK, anchor="mm")
    draw.text((center, BOTTOM + 24), label, font=font(20), fill=INK, anchor="mm")
for x, label, colour in ((330, "2020", OLD), (480, "2025", NEW)):
    draw.rectangle((x, 524, x + 22, 546), fill=colour)
    draw.text((x + 32, 535), label, font=font(20), fill=INK, anchor="lm")
out = Path(__file__).resolve().parent.parent / "public/images/riverton-commute.png"
out.parent.mkdir(parents=True, exist_ok=True)
image.quantize(64).save(out, optimize=True)
print(out, out.stat().st_size, "bytes")
