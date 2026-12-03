#!/usr/bin/env python3
"""Builds lib/wheelpros/atdWheels.json: the ATD wheels from TireDrop's wheel catalog snapshot (parent site).

  python3 scripts/build-atd-wheels.py /path/to/tiredroponline-/api/_lib/wheelCatalog.generated.json

Source: api/_lib/wheelCatalog.generated.json in the TireDrop repo (customer prices on its build date, no dealer cost in it).
Kept: every row whose sku is not a Wheel Pros one ("TDW-..."): those come live from the Wheel Pros API already.
Owner Dec 3 2026: "atd wheels dont seem to be all in there".
"""
import json, sys, os
src = sys.argv[1]
c = json.load(open(src))
COL = {n: i for i, n in enumerate(c["columns"])}
rows = []
for r in c["items"]:
    sku = str(r[COL["sku"]])
    if sku.startswith("TDW-"):
        continue
    b1 = c["bolts"][r[COL["bolt"]]] if r[COL["bolt"]] is not None and r[COL["bolt"]] >= 0 else None
    b2 = c["bolts"][r[COL["bolt2"]]] if r[COL["bolt2"]] is not None and r[COL["bolt2"]] >= 0 else None
    img = c["images"][r[COL["image"]]] if r[COL["image"]] is not None and r[COL["image"]] >= 0 and r[COL["image"]] < len(c["images"]) else None
    if not r[COL["price"]] or r[COL["price"]] <= 0:
        continue
    rows.append({
        "sku": sku, "brand": c["brands"][r[COL["brand"]]], "model": c["models"][r[COL["model"]]],
        "d": r[COL["diameter"]], "w": r[COL["width"]], "bolts": [b.upper() for b in (b1, b2) if b],
        "off": r[COL["offset"]], "finish": c["finishNames"][r[COL["finish"]]], "img": img,
        "price": r[COL["price"]], "set": bool(r[COL["flags"]] & 1), "trailer": bool(r[COL["flags"]] & 2),
        "mpn": r[COL["mpn"]], "lugs": r[COL["lugs"]], "hub": r[COL["hub"]], "load": r[COL["load"]],
        "mat": c["materials"][r[COL["material"]]] if r[COL["material"]] is not None and 0 <= r[COL["material"]] < len(c["materials"]) else None,
    })
out = {"generatedOn": c.get("generatedOn"), "builtFrom": "TireDrop wheel catalog snapshot", "count": len(rows), "items": rows}
dst = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "lib", "wheelpros", "atdWheels.json")
json.dump(out, open(dst, "w"), separators=(",", ":"), ensure_ascii=False)
print(len(rows), "ATD wheels ->", os.path.normpath(dst), os.path.getsize(dst), "bytes")
