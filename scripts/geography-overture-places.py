#!/usr/bin/env python3
"""
Overture Maps places for India, counted by district. Experimental; reproducible.

Step 1 (extract) reads only the row groups whose bounding boxes overlap India
from the worldwide places release (about 13 GB, about 5.5 M places fall inside
India's bounding box). It writes id, point, category, confidence and status to
.cache/geography/v3/overture-places-india.parquet. Nothing else is kept:
names, phones, websites and addresses are not read.

Step 2 (count) assigns each place to the district of the nearest post office
in the PIN directory, if that office is within --max-km. A post office
location stands in for district boundaries, which are not in the directory.
Places near a district border can land in the neighbour; places beyond
--max-km of any office (often outside India) are left out and counted.

  pip install pyarrow fsspec aiohttp scipy numpy
  python3 -I scripts/geography-overture-places.py extract 2026-11-18.0
  python3 -I scripts/geography-overture-places.py count --directory <pincode.csv> [--max-km 10] [--min-confidence 0.5]

Requires HTTPS access to overturemaps-us-west-2.s3.us-west-2.amazonaws.com.
Licence: places theme CDLA-Permissive-2.0; attribute Overture Maps Foundation.
"""
import csv, json, math, re, ssl, sys, time, urllib.request, os
from collections import defaultdict

OUT = ".cache/geography/v3"
BASE = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
INDIA = (68.0, 97.5, 6.5, 37.2)  # lon min, lon max, lat min, lat max
APPAREL = {"fashion_and_apparel_store"}
MALLS = {"shopping_mall", "department_store"}


def arg(name, default=None):
    return sys.argv[sys.argv.index(f"--{name}") + 1] if f"--{name}" in sys.argv else default


def extract(release):
    import fsspec, pyarrow as pa, pyarrow.parquet as pq, pyarrow.compute as pc
    ctx = ssl.create_default_context(cafile=os.environ.get("SSL_CERT_FILE"))
    xml = urllib.request.urlopen(BASE + f"?list-type=2&prefix=release/{release}/theme=places/type=place/", context=ctx).read().decode()
    keys = re.findall(r"<Key>([^<]+parquet)</Key>", xml)
    fs = fsspec.filesystem("https", client_kwargs={"trust_env": True})
    x0, x1, y0, y1 = INDIA
    tables, t = [], time.time()
    for k in keys:
        pf = pq.ParquetFile(fs.open(BASE + k, block_size=2**22))
        md = pf.metadata
        ix = {md.schema.column(i).path: i for i in range(md.num_columns)}
        sel = []
        for g in range(md.num_row_groups):
            rg = md.row_group(g)
            st = lambda c: rg.column(ix[c]).statistics
            if st("bbox.xmax").max >= x0 and st("bbox.xmin").min <= x1 and st("bbox.ymax").max >= y0 and st("bbox.ymin").min <= y1:
                sel.append(g)
        if sel:
            tables.append(pf.read_row_groups(sel, columns=["id", "bbox", "basic_category", "confidence", "operating_status"]))
        print(f"{k.rsplit('/', 1)[-1][:16]} row groups in India box: {len(sel)} ({round(time.time() - t)} s)", flush=True)
    tb = pa.concat_tables(tables)
    lon, lat = pc.struct_field(tb["bbox"], "xmin"), pc.struct_field(tb["bbox"], "ymin")
    keep = pc.and_(pc.and_(pc.greater_equal(lon, x0), pc.less_equal(lon, x1)), pc.and_(pc.greater_equal(lat, y0), pc.less_equal(lat, y1)))
    tb = tb.filter(keep)
    out = pa.table({"id": tb["id"], "lon": pc.struct_field(tb["bbox"], "xmin"), "lat": pc.struct_field(tb["bbox"], "ymin"),
                    "category": tb["basic_category"], "confidence": tb["confidence"], "status": tb["operating_status"]})
    os.makedirs(OUT, exist_ok=True)
    pq.write_table(out, f"{OUT}/overture-places-india.parquet")
    print(json.dumps({"release": release, "places_in_box": out.num_rows, "seconds": round(time.time() - t)}))


ALIASES = {"circle_name": "circlename", "region_name": "regionname", "division_name": "divisionname", "office_name": "officename",
           "office_type": "officetype", "district_name": "district", "state_name": "statename"}
UNKNOWN = {"", "NA", "N/A", "NULL", "NONE", "-", "0"}


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[^A-Z0-9 ]", " ", (s or "").upper())).strip()


def count(directory, max_km, min_conf):
    import numpy as np, pyarrow.parquet as pq
    from scipy.spatial import cKDTree
    offices = defaultdict(list)
    with open(directory, newline="", encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            r = {ALIASES.get(k.strip().lower(), k.strip().lower()): v for k, v in r.items()}
            d, s = norm(r.get("district")), norm(r.get("statename"))
            try:
                la, lo = float(r.get("latitude") or "x"), float(r.get("longitude") or "x")
            except ValueError:
                continue
            if d in UNKNOWN or s in UNKNOWN or not (6 <= la <= 38 and 68 <= lo <= 98):
                continue
            offices[(d, s)].append((la, lo))
    # Drop office points far from their district's median: the mirror has misplaced coordinates.
    pts, lab, dropped = [], [], 0
    for key, ps in offices.items():
        a = np.array(ps)
        med = np.median(a, axis=0)
        dist = np.hypot((a[:, 0] - med[0]) * 111, (a[:, 1] - med[1]) * 111 * math.cos(math.radians(med[0])))
        ok = dist <= 100
        dropped += int((~ok).sum())
        pts.extend(a[ok].tolist()); lab.extend([key] * int(ok.sum()))
    P = np.array(pts)
    scale = np.array([111.0, 111.0 * math.cos(math.radians(22))])  # rough km per degree across India
    tree = cKDTree(P * scale)
    t = pq.read_table(f"{OUT}/overture-places-india.parquet", columns=["lon", "lat", "category", "confidence", "status"])
    lon, lat = t["lon"].to_numpy(), t["lat"].to_numpy()
    conf = np.nan_to_num(t["confidence"].to_numpy(zero_copy_only=False), nan=0.0)
    status = t["status"].to_pylist()
    cat = t["category"].to_pylist()
    use = (conf >= min_conf) & np.array([s not in ("permanently_closed", "temporarily_closed") for s in status])
    q = np.stack([lat[use], lon[use]], axis=1) * scale
    dist, idx = tree.query(q, k=1)
    cats = [c for c, u in zip(cat, use) if u]
    agg = defaultdict(lambda: {"places": 0, "apparel": 0, "malls": 0})
    unassigned = 0
    for d, i, c in zip(dist, idx, cats):
        if d > max_km:
            unassigned += 1
            continue
        a = agg[lab[i]]
        a["places"] += 1
        a["apparel"] += c in APPAREL
        a["malls"] += c in MALLS
    path = f"{OUT}/overture-places-by-district.csv"
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["district", "state", "places", "apparel", "malls", "assigned_within_km"])
        for (d, s), a in sorted(agg.items(), key=lambda kv: kv[0][1] + kv[0][0]):
            w.writerow([d, s, a["places"], a["apparel"], a["malls"], max_km])
    report = {"places_in_box": t.num_rows, "below_confidence_or_closed": int((~use).sum()), "assigned": int(use.sum()) - unassigned,
              "unassigned_beyond_km": unassigned, "max_km": max_km, "min_confidence": min_conf, "districts": len(agg),
              "office_points": len(P), "office_points_dropped_as_misplaced": dropped, "output": path}
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    if len(sys.argv) > 2 and sys.argv[1] == "extract":
        extract(sys.argv[2])
    elif len(sys.argv) > 1 and sys.argv[1] == "count":
        count(arg("directory"), float(arg("max-km", "10")), float(arg("min-confidence", "0.5")))
    else:
        print(__doc__)
