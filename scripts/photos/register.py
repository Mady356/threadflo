"""Turns a shop's stock register (a PDF with one photo and one item code per item) into a folder photos:read and
photos:score can use, so nobody has to judge photos by hand. The answers come from the colour in the shop's own code.

  python3 scripts/photos/register.py register.pdf out-folder --kinds S=saree,GH=lehenga [--limit 250]
  npm run photos:read -- "out-folder"     then     npm run photos:score -- "out-folder"

It also writes designs.json, which says which photos are one design in different colours (by the first two parts of the
code). npm run photos:alike -- "out-folder" uses it to measure Find from a photo. For that, pass --limit 100000 so every
colour of a design is there.

Codes and prices are often printed on the photo. They give the answer away and are private, so they are covered, and a
photo whose tag is not found, or still shows, is left out. The check is a text search, not a person: look at the folder
before sending it anywhere. The folder holds a shop's photos: keep it out of git. Needs tesseract and:
pip install pdfplumber opencv-python-headless numpy
"""
import argparse, collections, concurrent.futures as cf, json, os, random, re, subprocess, tempfile
import cv2, numpy as np, pdfplumber
from pdfminer.pdftypes import resolve1

# Colour word in a code -> the app's own names. The first is the exact name; the rest are close shades that also count.
WORDS = {w: v.split() for ws, v in {
    "RD RED": "red maroon", "MR MAROON": "maroon red", "WN WINE": "maroon purple red", "RN RANI": "pink red purple", "PK PINK": "pink peach",
    "PCH PEACH": "peach pink orange beige", "OR ORANGE": "orange peach red mustard", "YL YELLOW": "yellow mustard gold_tone",
    "GD GOLDEN": "gold_tone mustard yellow beige", "GR GREEN DG LG": "green teal", "BL BLUE SB FIROZI": "blue navy teal", "NB": "navy blue black",
    "BK BLACK": "black navy grey", "PR PURPLE PUR": "purple lavender maroon", "LV LAV MV MOV": "lavender purple", "GRY GRAY": "grey silver_tone",
    "BR BROWN": "brown beige maroon", "OW CR": "ivory white beige"}.items() for w in ws.split()}
plain = lambda s: re.sub(r"[^A-Z0-9]", "", s.upper())

def picture(stream):
    w, h, cs, data = int(resolve1(stream["Width"])), int(resolve1(stream["Height"])), resolve1(stream["ColorSpace"]), np.frombuffer(stream.get_data(), np.uint8)
    if isinstance(cs, list) and "Indexed" in str(cs[0]):
        pal = resolve1(cs[3]); pal = np.frombuffer(pal if isinstance(pal, bytes) else pal.get_data(), np.uint8); pal = pal[: len(pal) // 3 * 3].reshape(-1, 3)
        return pal[np.minimum(data[: w * h], len(pal) - 1)].reshape(h, w, 3)[:, :, ::-1]
    return data[: w * h * 3].reshape(h, w, 3)[:, :, ::-1]

def items(pdf):
    """Each item's code is the line above its "OP" (opening stock) line, and its photo is just above that."""
    out = []
    for page in pdf.pages:
        words = page.extract_words(x_tolerance=1.5)
        for op in (w for w in words if w["text"] == "OP"):
            code = " ".join(w["text"] for w in sorted((w for w in words if -20 < w["bottom"] - op["bottom"] < -4 and op["x0"] - 3 <= w["x0"] < op["x0"] + 125), key=lambda w: w["x0"]))
            near = [i for i in page.images if abs(i["x0"] - op["x0"]) < 60 and -3 <= op["top"] - i["bottom"] < 60]
            if code and len(near) == 1: out.append((code, near[0]["stream"]))
    used = collections.Counter(s.objid for _, s in out)
    return [(c, s) for c, s in out if used[s.objid] == 1]

def words_on(img, scale, mode="11"):
    with tempfile.NamedTemporaryFile(suffix=".png") as f:
        cv2.imwrite(f.name, cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC))
        tsv = subprocess.run(["tesseract", f.name, "-", "--psm", mode, "tsv"], capture_output=True, text=True, env={**os.environ, "OMP_THREAD_LIMIT": "1"}).stdout
    for line in tsv.splitlines()[1:]:
        p = line.split("\t")
        if len(p) > 11 and float(p[10]) >= 30 and p[11].strip():
            x, y, w, h = (int(v) / scale for v in p[6:10]); yield p[11], x, y, x + w, y + h, float(p[10])

def from_tag(word, code):
    n = plain(word)
    if re.match(r"^[A-Z][-:.]\w{4,}", word.upper()): return "price"
    return "code" if len(n) >= 4 and sum(n[i:i + 4] in code for i in range(len(n) - 3)) >= max(1, (len(n) - 3) // 2) else None

def cover(img, code):
    dark = img.min(axis=2) < 235; cols, rows = np.where(dark.mean(axis=0) > .1)[0], np.where(dark.mean(axis=1) > .1)[0]
    if len(cols) < 150 or len(rows) < 150: return None
    img = img[rows[0]:rows[-1] + 1, cols[0]:cols[-1] + 1].copy(); h, w = img.shape[:2]; code = plain(code)
    hits = [(x0, y0, x1, y1, kind) for s in (2, 3) for word, x0, y0, x1, y1, _ in words_on(img, s) if (kind := from_tag(word, code))]
    if not hits: return None
    kinds, box = {k[4] for k in hits}, np.array([k[:4] for k in hits]); line = np.median(box[:, 3] - box[:, 1])
    up, down = (1.2 if "code" in kinds else 6) * line, (1.5 if "price" in kinds else 7) * line; side = max(1.5 * line, .12 * w if len(kinds) < 2 else 0)
    x0, y0, x1, y1 = (int(v) for v in (max(0, box[:, 0].min() - side), max(0, box[:, 1].min() - up), min(w, box[:, 2].max() + side), min(h, box[:, 3].max() + down)))
    if (x1 - x0) * (y1 - y0) > .3 * w * h: return None
    img[y0:y1, x0:x1] = 128
    grey = cv2.createCLAHE(4, (6, 6)).apply(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
    for view, mode in ((img, "11"), (grey, "11"), (255 - grey, "11"), (img[:, :, 2], "12")):
        for word, *_, sure in words_on(view, 3, mode):
            if from_tag(word, code) or (sure >= 60 and len(re.findall(r"\d", word)) >= 3): return None
    return img

def main():
    a = argparse.ArgumentParser(); a.add_argument("pdf"); a.add_argument("out"); a.add_argument("--kinds", required=True); a.add_argument("--limit", type=int, default=250); a = a.parse_args()
    kinds = dict(k.split("=") for k in a.kinds.split(",")); os.makedirs(a.out, exist_ok=True); todo = []
    with pdfplumber.open(a.pdf) as pdf:
        for code, stream in items(pdf):
            parts = re.split(r"[/\- ]+", code); colours = [p for i, p in enumerate(parts) if i >= 2 and p in WORDS]
            if len(colours) == 1 and parts[0] in kinds: todo.append((code, kinds[parts[0]], WORDS[colours[0]], picture(stream), " ".join(parts[:2])))
    random.Random(1).shuffle(todo); todo = todo[: a.limit]; answers = {}; designs = {}; numbers = {}
    with cf.ThreadPoolExecutor(4) as pool:
        for n, ((code, kind, names, _, design), img) in enumerate(zip(todo, pool.map(lambda t: cover(t[3], t[0]), todo)), 1):
            if img is None: continue
            file = f"{kind} {n}.png"; cv2.imwrite(os.path.join(a.out, file), img); answers[file] = {"colour.primary": names}
            # Which photos are the same design in another colour, as a number of our own: the shop's code is not written down.
            designs[file] = f"design {numbers.setdefault(design, len(numbers) + 1)}"
    with open(os.path.join(a.out, "people-codes.json"), "w") as f: json.dump(answers, f, indent=1)
    with open(os.path.join(a.out, "designs.json"), "w") as f: json.dump(designs, f, indent=1)
    print(f"{len(todo)} photos with a colour in the code, {len(answers)} usable after covering tags. Look through the folder, then run photos:read and photos:score.")

if __name__ == "__main__": main()
