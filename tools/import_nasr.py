#!/usr/bin/env python3
"""Convert an FAA NASR CSV zip into the app's navaid and runway data (Alaska only).

Usage: python3 tools/import_nasr.py .cache/nasr.zip
"""
import csv, io, json, sys, zipfile

BOX = (61.0, 68.0, -160.0, -140.0)  # interior Alaska: south, north, west, east

def rows(z, name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="latin-1"))

def inside(lat, lon):
    return BOX[0] <= lat <= BOX[1] and BOX[2] <= lon <= BOX[3]

def num(s):
    return float(s) if s.strip() else None

def main(path):
    z = zipfile.ZipFile(path)
    remarks = {}
    for r in rows(z, "NAV_RMK.csv"):
        remarks.setdefault((r["NAV_ID"], r["NAV_TYPE"]), []).append(r["REMARK"])
    navaids, cycle = [], ""
    for r in rows(z, "NAV_BASE.csv"):
        lat, lon = float(r["LAT_DECIMAL"]), float(r["LONG_DECIMAL"])
        kind = r["NAV_TYPE"]
        if not inside(lat, lon) or kind not in ("VOR", "VORTAC", "VOR/DME", "TACAN", "NDB", "NDB/DME"):
            continue
        if r["NAV_STATUS"].startswith(("DECOMMISSIONED", "SHUTDOWN")):
            continue
        cycle = r["EFF_DATE"].replace("/", "-")
        var = num(r["MAG_VARN"])
        if var is not None and r["MAG_VARN_HEMIS"] == "W":
            var = -var
        navaids.append({
            "id": r["NAV_ID"], "type": kind, "name": r["NAME"], "lat": lat, "lon": lon,
            "elevFt": num(r["ELEV"]), "freq": num(r["FREQ"]), "channel": r["CHAN"],
            "declination": var, "declinationYear": r["MAG_VARN_YEAR"],
            "class": r["ALT_CODE"], "status": r["NAV_STATUS"],
            "remarks": remarks.get((r["NAV_ID"], kind), []),
        })

    airports = {}
    for r in rows(z, "APT_BASE.csv"):
        lat, lon = float(r["LAT_DECIMAL"]), float(r["LONG_DECIMAL"])
        if inside(lat, lon) and r["SITE_TYPE_CODE"] == "A" and r["FACILITY_USE_CODE"] == "PU":
            airports[r["SITE_NO"]] = {"id": r["ARPT_ID"], "icao": r["ICAO_ID"], "name": r["ARPT_NAME"],
                                      "elevFt": num(r["ELEV"]), "runways": {}}
    for r in rows(z, "APT_RWY_END.csv"):
        a = airports.get(r["SITE_NO"])
        if a and r["LAT_DECIMAL"] and r["LONG_DECIMAL"]:
            a["runways"].setdefault(r["RWY_ID"], []).append({
                "id": r["RWY_END_ID"], "lat": float(r["LAT_DECIMAL"]), "lon": float(r["LONG_DECIMAL"]),
                "elevFt": num(r["RWY_END_ELEV"]), "trueHeading": num(r["TRUE_ALIGNMENT"])})
    widths = {(r["SITE_NO"], r["RWY_ID"]): num(r["RWY_WIDTH"]) for r in rows(z, "APT_RWY.csv")}
    out = []
    for site, a in airports.items():
        a["runways"] = [{"id": k, "widthFt": widths.get((site, k)), "ends": v}
                        for k, v in a["runways"].items() if len(v) == 2]
        if a["runways"]:
            out.append(a)

    json.dump({"cycle": cycle, "navaids": navaids}, open("public/data/navaids.json", "w"), separators=(",", ":"))
    json.dump({"cycle": cycle, "airports": out}, open("public/data/airports.json", "w"), separators=(",", ":"))
    print(f"cycle {cycle}: {len(navaids)} navaids, {len(out)} airports")

if __name__ == "__main__":
    main(sys.argv[1])
