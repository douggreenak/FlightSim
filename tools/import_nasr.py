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
        # Military fields are listed as private, but their runways are very much there.
        military = r["OWNERSHIP_TYPE_CODE"] in ("MA", "MR", "MN", "CG")
        if inside(lat, lon) and r["SITE_TYPE_CODE"] == "A" and (r["FACILITY_USE_CODE"] == "PU" or military):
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

    # ILS localizers are listed with the navaids, so radios can tune them.
    def part(name):
        return {(r["ARPT_ID"], r["RWY_END_ID"]): r for r in rows(z, name) if r["STATE_CODE"] == "AK" and r["LAT_DECIMAL"]}
    glides, dmes = part("ILS_GS.csv"), part("ILS_DME.csv")
    markers = {}
    for r in rows(z, "ILS_MKR.csv"):
        if r["STATE_CODE"] == "AK" and r["LAT_DECIMAL"] and r["COMPONENT_STATUS"].startswith("OPERATIONAL"):
            markers.setdefault((r["ARPT_ID"], r["RWY_END_ID"]), []).append(
                {"type": r["ILS_COMP_TYPE_CODE"], "lat": float(r["LAT_DECIMAL"]), "lon": float(r["LONG_DECIMAL"])})
    for key, r in part("ILS_BASE.csv").items():
        lat, lon = float(r["LAT_DECIMAL"]), float(r["LONG_DECIMAL"])
        if not inside(lat, lon) or r["COMPONENT_STATUS"].startswith(("DECOMMISSIONED", "SHUTDOWN")):
            continue
        var = float(r["MAG_VAR"]) * (-1 if r["MAG_VAR_HEMIS"] == "W" else 1)
        ils = {"airport": key[0], "runway": key[1], "course": (float(r["APCH_BEAR"]) + var) % 360}
        if key in glides:
            g = glides[key]
            ils["glide"] = {"lat": float(g["LAT_DECIMAL"]), "lon": float(g["LONG_DECIMAL"]),
                            "elevFt": float(g["SITE_ELEVATION"]), "angle": float(g["G_S_ANGLE"])}
        if key in dmes:
            d = dmes[key]
            ils["dme"] = {"lat": float(d["LAT_DECIMAL"]), "lon": float(d["LONG_DECIMAL"])}
        if key in markers:
            ils["markers"] = markers[key]
        navaids.append({
            "id": "I-" + r["ILS_LOC_ID"], "type": "ILS", "name": f"{key[0]} RWY {key[1]}", "lat": lat, "lon": lon,
            "elevFt": float(r["SITE_ELEVATION"]), "freq": float(r["LOC_FREQ"]), "channel": "", "declination": var,
            "declinationYear": "", "class": "", "status": r["COMPONENT_STATUS"], "remarks": [], "ils": ils,
        })

    json.dump({"cycle": cycle, "navaids": navaids}, open("public/data/navaids.json", "w"), separators=(",", ":"))
    json.dump({"cycle": cycle, "airports": out}, open("public/data/airports.json", "w"), separators=(",", ":"))
    fixes = {}
    for r in rows(z, "FIX_BASE.csv"):
        lat, lon = float(r["LAT_DECIMAL"]), float(r["LONG_DECIMAL"])
        if inside(lat, lon):
            fixes[r["FIX_ID"]] = [round(lat, 5), round(lon, 5)]
    json.dump({"cycle": cycle, "fixes": fixes}, open("public/data/fixes.json", "w"), separators=(",", ":"))
    # Victor airways, leg by leg. Each runs along a radial of the VOR it leaves.
    where = dict(fixes)
    where.update({n["id"]: [round(n["lat"], 5), round(n["lon"], 5)] for n in navaids if "VOR" in n["type"]})
    stations = ("VOR", "VORTAC", "VOR/DME")
    chains = {}
    for r in rows(z, "AWY_SEG_ALT.csv"):
        if r["AWY_ID"].startswith("V") and r["STATE_CODE"] == "AK":
            chains.setdefault((r["AWY_ID"], r["AWY_LOCATION"]), []).append(r)
    legs = []
    for (name, _), chain in sorted(chains.items()):
        chain.sort(key=lambda r: int(r["POINT_SEQ"]))
        for r, onward in zip(chain, chain[1:]):
            a, b = r["FROM_POINT"], onward["FROM_POINT"]
            if r["AWY_SEG_GAP_FLAG"] == "Y" or a not in where or b not in where or not r["MAG_COURSE"].strip():
                continue
            legs.append({"airway": name, "from": a, "to": b, "a": where[a], "b": where[b],
                         "course": num(r["MAG_COURSE"]), "opposite": num(r["OPP_MAG_COURSE"]),
                         "nm": num(r["MAG_COURSE_DIST"]), "mea": num(r["MIN_ENROUTE_ALT"]),
                         "stationA": r["FROM_PT_TYPE"].strip() in stations,
                         "stationB": onward["FROM_PT_TYPE"].strip() in stations})
    json.dump({"cycle": cycle, "legs": legs}, open("public/data/airways.json", "w"), separators=(",", ":"))
    print(f"cycle {cycle}: {len(navaids)} navaids, {len(out)} airports, {len(legs)} airway legs")

if __name__ == "__main__":
    main(sys.argv[1])
