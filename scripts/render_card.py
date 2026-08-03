#!/usr/bin/env python3
import json
import math
import os
import sys
from PIL import Image, ImageDraw, ImageFont

W, H = 1080, 1440
PALETTES = {
    "友商动态": ("#FF4D5A", "#FFB36B", "#FFF2ED"),
    "AI 教育行业": ("#6957F5", "#FFD84D", "#F4F1FF"),
    "政策动态": ("#2563EB", "#55D6E8", "#EFF6FF"),
    "前沿论文": ("#6D28D9", "#C4B5FD", "#F5F3FF"),
    "教育新词热词": ("#D946EF", "#8B5CF6", "#FFF0FF"),
    "AI 创意设计": ("#00A38C", "#B8E84A", "#EDFFF9"),
}

CATEGORY_NO = {
    "友商动态": "01", "AI 教育行业": "02", "政策动态": "03",
    "前沿论文": "04", "教育新词热词": "05",
    "AI 创意设计": "06"
}

def font(size, bold=False):
    candidates = [
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size=size, index=1 if bold and path.endswith('.ttc') else 0)
    return ImageFont.load_default()

def wrap(draw, text, fnt, max_width, max_lines):
    lines, current, truncated = [], "", False
    for char in str(text).strip():
        trial = current + char
        if draw.textbbox((0, 0), trial, font=fnt)[2] <= max_width:
            current = trial
        else:
            if current: lines.append(current)
            if len(lines) >= max_lines:
                truncated = True
                break
            current = char
    if current and len(lines) < max_lines:
        lines.append(current)
    if truncated and lines:
        lines[-1] = lines[-1][:-1] + "…"
    forbidden_starts = "，。！？：；、）】》”’"
    for idx in range(1, len(lines)):
        while lines[idx] and lines[idx][0] in forbidden_starts:
            lines[idx - 1] += lines[idx][0]
            lines[idx] = lines[idx][1:]
    return lines

def star_points(cx, cy, outer, inner, count=5):
    points = []
    for i in range(count * 2):
        angle = -math.pi / 2 + i * math.pi / count
        radius = outer if i % 2 == 0 else inner
        points.append((cx + math.cos(angle) * radius, cy + math.sin(angle) * radius))
    return points

def centered_text(draw, box, text, fnt, fill):
    """Draw a label using its actual glyph bounds, centered on both axes."""
    left, top, right, bottom = box
    glyph = draw.textbbox((0, 0), str(text), font=fnt)
    width = glyph[2] - glyph[0]
    height = glyph[3] - glyph[1]
    x = left + (right - left - width) / 2 - glyph[0]
    y = top + (bottom - top - height) / 2 - glyph[1]
    draw.text((x, y), str(text), font=fnt, fill=fill)

def hook_font(text):
    length = len(str(text).strip())
    if length <= 12:
        return font(94, True)
    if length <= 18:
        return font(82, True)
    return font(70, True)

def main():
    data = json.load(sys.stdin)
    out = sys.argv[1]
    primary, secondary, background = PALETTES.get(data["category"], PALETTES["AI 教育行业"])
    ink, muted = "#18181B", "#62626B"
    image = Image.new("RGB", (W, H), background)
    draw = ImageDraw.Draw(image)

    # Series background: same geometry, category-specific colors.
    draw.ellipse((-170, -170, 360, 360), fill=secondary)
    draw.ellipse((815, 1190, 1210, 1585), fill=primary)
    for x in range(835, 1020, 42):
        for y in range(265, 420, 42):
            draw.ellipse((x, y, x + 7, y + 7), fill=secondary)

    # Stable grid and card frame across the whole series.
    draw.rounded_rectangle((65, 65, 1025, 1385), radius=48, fill="#00000020")
    draw.rounded_rectangle((52, 52, 1012, 1372), radius=48, fill="#FFFFFF", outline=primary, width=5)

    small_bold, micro, tag_font = font(29, True), font(23, True), font(28, True)
    title_font, sub_font = hook_font(data["hook"]), font(38, True)

    # Top information rail.
    category_text = data["category"]
    category_w = draw.textbbox((0, 0), category_text, font=tag_font)[2]
    category_box = (92, 92, 132 + category_w, 160)
    draw.rounded_rectangle(category_box, radius=24, fill=primary)
    centered_text(draw, category_box, category_text, tag_font, "#FFFFFF")
    # Dynamic context chip. It describes this specific story and must not be a
    # fixed audience label such as “AI 产品经理必看”.
    kicker = str(data["kicker"]).strip()
    kicker_w = draw.textbbox((0, 0), kicker, font=small_bold)[2]
    kicker_box = (92, 184, 132 + kicker_w, 244)
    draw.rounded_rectangle(kicker_box, radius=20, fill=secondary)
    centered_text(draw, kicker_box, kicker, small_bold, ink)

    draw.text((790, 102), f"{CATEGORY_NO.get(category_text, '02')} / 06", font=micro, fill=muted)
    draw.ellipse((850, 154, 958, 262), fill=secondary, outline=ink, width=4)
    centered_text(draw, (850, 158, 958, 211), "3", font(42, True), ink)
    centered_text(draw, (850, 209, 958, 251), "MIN", font(21, True), ink)

    # Dominant hook. All blocks below it flow from the actual title height so
    # short titles do not leave an accidental empty band.
    draw.text((92, 278), "一句话看懂  →", font=small_bold, fill=primary)
    hook_lines = wrap(draw, data["hook"], title_font, 820, 3)
    y = 326
    line_height = int(title_font.size * 1.22)
    for idx, line in enumerate(hook_lines):
        if idx == len(hook_lines) - 1:
            line_w = draw.textbbox((0, 0), line, font=title_font)[2]
            draw.rounded_rectangle((84, y + line_height - 29, 116 + line_w, y + line_height + 8), radius=12, fill=secondary)
        draw.text((96, y), line, font=title_font, fill=ink)
        y += line_height

    # Value promise follows the hook instead of using a fixed vertical slot.
    promise_top = y + 34
    sub_lines = wrap(draw, data["subhook"], sub_font, 745, 2)
    promise_height = 104 + len(sub_lines) * 52
    draw.rounded_rectangle((92, promise_top, 972, promise_top + promise_height), radius=30, fill=background)
    draw.rounded_rectangle((92, promise_top, 109, promise_top + promise_height), radius=8, fill=primary)
    draw.text((137, promise_top + 27), "WHY IT MATTERS", font=micro, fill=primary)
    sy = promise_top + 70
    for line in sub_lines:
        draw.text((137, sy), line, font=sub_font, fill=ink)
        sy += 52

    # Compact tags share the same sizes; only fills change by category.
    tag_y = max(promise_top + promise_height + 48, 870)
    tag_fills = [secondary, background, "#F3F3F5"]
    for idx, value in enumerate(data.get("tags", [])[:3]):
        x = 92 + idx * 294
        label = f"#{value}"
        draw.rounded_rectangle((x, tag_y, x + 274, tag_y + 72), radius=24, fill=tag_fills[idx], outline=ink, width=3)
        centered_text(draw, (x, tag_y, x + 274, tag_y + 72), label, tag_font, ink)

    # Consistent series signature and restrained doodles.
    draw.polygon(star_points(892, 1128, 30, 12), fill=primary)
    draw.text((92, 1110), "一眼看懂 · 抓住重点", font=font(35, True), fill=ink)
    draw.line((92, 1171, 540, 1171), fill=primary, width=7)
    draw.text((92, 1200), "AI EDUCATION NEWS BRIDGE", font=micro, fill=primary)
    draw.text((802, 1200), f"{category_text} / {CATEGORY_NO.get(category_text, '02')}", font=micro, fill=muted)
    image.save(out, "PNG", optimize=True)

if __name__ == "__main__":
    main()
