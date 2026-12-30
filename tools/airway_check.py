#!/usr/bin/env python3
"""Extract published VOR airway courses, used to check the app's radials.

Usage: python3 tools/airway_check.py .cache/nasr.zip
"""
import csv, io, json, sys, zipfile

z = zipfile.ZipFile(sys.argv[1])
def rows(name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="latin-1"))

stations = {n["id"] for n in json.load(open("public/data/navaids.json"))["navaids"] if n["type"].startswith("VOR")}
points = {}
for r in rows("FIX_BASE.csv"):
    if r["STATE_CODE"] == "AK":
        points[r["FIX_ID"]] = (float(r["LAT_DECIMAL"]), float(r["LONG_DECIMAL"]))
for r in rows("NAV_BASE.csv"):
    if r["STATE_CODE"] == "AK" and r["NAV_TYPE"].startswith("VOR"):
        points[r["NAV_ID"]] = (float(r["LAT_DECIMAL"]), float(r["LONG_DECIMAL"]))

out = []
for r in rows("AWY_SEG_ALT.csv"):
    # Victor and jet routes are flown on VOR radials; T and Q routes are GPS.
    if (r["AWY_LOCATION"] == "A" and r["AWY_ID"][0] in "VJ" and r["FROM_POINT"] in stations
            and r["TO_POINT"] in points and r["MAG_COURSE"]):
        lat, lon = points[r["TO_POINT"]]
        out.append({"airway": r["AWY_ID"], "station": r["FROM_POINT"], "to": r["TO_POINT"],
                    "lat": lat, "lon": lon, "course": float(r["MAG_COURSE"])})
json.dump(out, open("tests/airways.json", "w"), indent=0)
print(len(out), "segments")
