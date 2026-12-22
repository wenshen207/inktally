"""Draw made-up handwritten sheets, with the right answers saved beside them.

Every name and number here is invented. Used for the built-in sample and for
measuring accuracy (npm run bench).

    python3 scripts/make_samples.py FONT_DIR OUT_DIR
"""
import json, random, sys
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

NAMES = ["Aina Rosli", "Ben Tan", "Chitra Devi", "Daud Karim", "Elaine Goh", "Farid Osman",
         "Grace Lim", "Hafiz Noor", "Indra Kumar", "Jia Hui", "Kavitha R.", "Lina Yusof",
         "Marcus Lee", "Nadia Aziz", "Omar Salleh", "Priya Nair", "Qistina Z.", "Ravi Menon",
         "Siti Hajar", "Tommy Wong", "Umar Faiz", "Vani Raj", "Wei Ling", "Yusri Hamid"]
ITEMS = ["Hand soap", "Mop head", "Floor cleaner", "Gloves M", "Gloves L", "Bin liner S", "Bin liner L",
         "Toilet roll", "Paper towel", "Sponge", "Bleach", "Glass spray", "Broom", "Dustpan", "Bucket", "Cloth"]


def elastic(a, rng, amp, sig):
    h, w = a.shape
    n = lambda: cv2.GaussianBlur(rng.uniform(-1, 1, (h, w)).astype(np.float32), (0, 0), sig)
    dx, dy = n(), n()
    dx *= amp / (np.abs(dx).max() + 1e-6); dy *= amp / (np.abs(dy).max() + 1e-6)
    X, Y = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    return cv2.remap(a, X + dx, Y + dy, cv2.INTER_LINEAR)


def write(text, font, height, rng, wobble=1.0):
    """One piece of handwriting as an ink-coverage image, different every time."""
    f = ImageFont.truetype(font, 90)
    b = f.getbbox(text)
    im = Image.new("L", (b[2] - b[0] + 60, b[3] - b[1] + 60))
    ImageDraw.Draw(im).text((30 - b[0], 30 - b[1]), text, 255, font=f)
    a = np.asarray(im)
    h, w = a.shape
    ang, sh = rng.normal(0, 4 * wobble), rng.normal(0, .08 * wobble)
    sx, sy = 1 + rng.normal(0, .07 * wobble), 1 + rng.normal(0, .07 * wobble)
    M = cv2.getRotationMatrix2D((w / 2, h / 2), ang, 1) @ np.array([[sx, sh, 0], [0, sy, 0], [0, 0, 1.]])
    a = cv2.warpAffine(a, M, (w, h))
    a = elastic(a, rng, 6 * wobble, 14)
    if rng.random() < .3:
        a = cv2.dilate(a, np.ones((3, 3), np.uint8))
    ys, xs = np.where(a > 60)
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    s = height / 64  # 64 = cap height at 90 px, so small marks stay small
    return cv2.resize(a, (max(2, round(a.shape[1] * s)), max(2, round(a.shape[0] * s))), interpolation=cv2.INTER_AREA)


def stamp(page, ink, x, y, colour, strength=.9):
    h, w = ink.shape
    x, y = int(round(x)), int(round(y))
    x0, y0, x1, y1 = max(0, x), max(0, y), min(page.shape[1], x + w), min(page.shape[0], y + h)
    if x1 <= x0 or y1 <= y0: return
    a = (ink[y0 - y:y1 - y, x0 - x:x1 - x].astype(np.float32) / 255 * strength)[..., None]
    p = page[y0:y1, x0:x1]
    page[y0:y1, x0:x1] = (p * (1 - a) + np.array(colour, np.float32) * a).astype(np.uint8)


def photograph(page, rng, curve=6, tilt=.05):
    """Bend it, tilt it, light it unevenly, put it on a desk."""
    h, w = page.shape[:2]
    X, Y = np.meshgrid(np.arange(w, dtype=np.float32), np.arange(h, dtype=np.float32))
    page = cv2.remap(page, X + curve * .5 * np.sin(Y / h * 3.1), Y + curve * np.sin(X / w * 3.4 + .4), cv2.INTER_LINEAR,
                     borderValue=(250, 250, 250))
    H, W = int(h * 1.12), int(w * 1.12)
    q = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    j = lambda v: rng.uniform(0, tilt * v)
    ox, oy = (W - w) / 2, (H - h) / 2
    d = np.float32([[ox + j(w), oy + j(h)], [ox + w - j(w), oy + j(h)], [ox + w - j(w) * .4, oy + h - j(h)], [ox + j(w) * .4, oy + h - j(h) * .5]])
    M = cv2.getPerspectiveTransform(q, d)
    out = cv2.warpPerspective(page, M, (W, H), borderValue=(96, 112, 128), flags=cv2.INTER_AREA)
    gx, gy = np.meshgrid(np.linspace(-1, 1, W, dtype=np.float32), np.linspace(-1, 1, H, dtype=np.float32))
    a = rng.uniform(0, 6.28)
    light = .88 + .12 * (np.cos(a) * gx + np.sin(a) * gy)
    out = out * light[..., None] + rng.normal(0, 3.2, out.shape).astype(np.float32)
    return np.clip(out, 0, 255).astype(np.uint8), M


def table(xs, ys, W, H, title, line=2):
    page = np.full((H, W, 3), 250, np.uint8)
    for x in xs: cv2.line(page, (xs[0] if x < 0 else x, ys[0]), (x, ys[-1]), (90, 80, 75), line)
    for y in ys: cv2.line(page, (xs[0], y), (xs[-1], y), (90, 80, 75), line)
    cv2.putText(page, title, (xs[0], ys[0] - 28), cv2.FONT_HERSHEY_SIMPLEX, 1.1, (60, 50, 50), 2, cv2.LINE_AA)
    return page


def printed(page, s, x0, x1, y0, y1, scale=.6):
    (w, h), _ = cv2.getTextSize(s, cv2.FONT_HERSHEY_SIMPLEX, scale, 1)
    cv2.putText(page, s, ((x0 + x1 - w) // 2, (y0 + y1 + h) // 2), cv2.FONT_HERSHEY_SIMPLEX, scale, (50, 45, 45), 1, cv2.LINE_AA)


def place(page, text, font, x0, x1, y0, y1, rng, ink, left=False, wobble=1.0, grow=1.0):
    ch, cw = y1 - y0, x1 - x0
    m = write(text, font, ch * .5 * grow * rng.uniform(.88, 1.12), rng, wobble)
    if m.shape[1] > cw * .9:
        k = cw * .9 / m.shape[1]
        m = cv2.resize(m, (int(m.shape[1] * k), max(2, int(m.shape[0] * k))), interpolation=cv2.INTER_AREA)
    x = x0 + 10 if left else x0 + (cw - m.shape[1]) / 2 + rng.normal(0, cw * .04)
    stamp(page, m, x, y0 + (ch - m.shape[0]) / 2 + rng.normal(0, ch * .05), ink)


def attendance(font, seed, rows=24, codes=None, **photo):
    rng, r = np.random.default_rng(seed), random.Random(seed)
    codes = codes or [("/", 70), ("OFF", 12), ("AL", 5), ("MC", 5), ("AB", 4), ("PH", 3), ("", 2)]
    xs = [50, 100, 380] + [380 + 62 * i for i in range(1, 32)]
    ys = [100, 150] + [150 + 56 * i for i in range(1, rows + 1)]
    page = table(xs, ys, xs[-1] + 50, ys[-1] + 60, "ATTENDANCE  Example Site A  (made-up data)")
    for c, s in enumerate(["No", "Name"] + [str(i) for i in range(1, 32)]):
        printed(page, s, xs[c], xs[c + 1], ys[0], ys[1])
    ink = (120, 50, 30)
    truth = []
    for i in range(rows):
        printed(page, str(i + 1), xs[0], xs[1], ys[i + 1], ys[i + 2])
        place(page, NAMES[i % len(NAMES)], font, xs[1], xs[2], ys[i + 1], ys[i + 2], rng, ink, left=True)
        row = [str(i + 1), NAMES[i % len(NAMES)]]
        for c in range(2, 33):
            v = r.choices([a for a, _ in codes], [b for _, b in codes])[0]
            row.append(v)
            if v: place(page, v, font, xs[c], xs[c + 1], ys[i + 1], ys[i + 2], rng, ink)
        truth.append(row)
    img, M = photograph(page, rng, **photo)
    return img, dict(rows=rows + 1, cols=33, header=1, values=truth)


def stock(digit, seed, name_font, rows=16, cols=7, **photo):
    """digit(d, rng) returns an ink image, so this can use fonts or real handwriting."""
    rng, r = np.random.default_rng(seed), random.Random(seed)
    xs = [60, 420] + [420 + 170 * i for i in range(1, cols + 1)]
    ys = [100, 165] + [165 + 78 * i for i in range(1, rows + 1)]
    page = table(xs, ys, xs[-1] + 60, ys[-1] + 60, "STOCK COUNT  Example Store  (made-up data)")
    for c, s in enumerate(["Item"] + ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][:cols]):
        printed(page, s, xs[c], xs[c + 1], ys[0], ys[1], .8)
    ink = (110, 40, 25)
    truth = []
    for i in range(rows):
        place(page, ITEMS[i % 16], name_font, xs[0], xs[1], ys[i + 1], ys[i + 2], rng, ink, left=True)
        row = [ITEMS[i % 16]]
        for c in range(1, cols + 1):
            v = str(r.choice([r.randint(0, 9), r.randint(10, 99), r.randint(10, 99), r.randint(100, 480)]))
            row.append(v)
            x = xs[c] + 30 + rng.uniform(0, 20)
            for ch in v:
                m = digit(int(ch), rng)
                stamp(page, m, x, (ys[i + 1] + ys[i + 2] - m.shape[0]) / 2 + rng.normal(0, 2), ink)
                x += m.shape[1] + 5
        truth.append(row)
    img, M = photograph(page, rng, **photo)
    return img, dict(rows=rows + 1, cols=cols + 1, header=1, values=truth)


def font_digits(font):
    return lambda d, rng: write(str(d), font, 40 * rng.uniform(.9, 1.1), rng)


def save(out, name, img, truth, q=88):
    cv2.imwrite(str(out / f"{name}.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, q])
    (out / f"{name}.json").write_text(json.dumps(truth))
    print(name, img.shape)


if __name__ == "__main__":
    fonts, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    names = sorted(p.stem for p in fonts.glob("*.ttf"))
    f = lambda n: str(fonts / f"{n}.ttf")
    for i, n in enumerate(names):
        save(out, f"attendance-{n}", *attendance(f(n), 10 + i, curve=4 + i % 4 * 4, tilt=.02 + .02 * (i % 3)))
        save(out, f"stock-{n}", *stock(font_digits(f(n)), 40 + i, f(n), curve=4 + i % 4 * 4, tilt=.02 + .02 * (i % 3)))
