#!/usr/bin/env python3
"""Adds each runway's surface and whether it has edge lights to public/data/airports.json.

Run it after import_nasr.py, which writes that file without them.
Data: OurAirports (public domain). Download once, to the cache:
  curl -o .cache/runways.csv https://davidmegginson.github.io/ourairports-data/runways.csv
Usage: python3 tools/import_surfaces.py .cache/runways.csv

"surface" is "paved", "gravel", "turf" (grass, dirt and the like) or "water". A runway the
list does not have is left without one, and drawn as paved.
"""
import csv, json, sys
from collections import defaultdict

PAVED = ("ASP", "CON", "PEM", "PAV", "BIT", "TAR")
GRAVEL = ("GRV", "GVL", "GRAVEL", "GRVL", "CRU", "ROC", "SAN")


def kind(code):
    first = code.upper().split("-")[0].strip()
    if first.startswith("WAT"):
        return "water"
    if first.startswith(PAVED):
        return "paved"
    if first.startswith(GRAVEL):
        return "gravel"
    return "turf" if first else None


def number(ident):
    digits = "".join(c for c in ident if c.isdigit())
    return int(digits) if digits else None


def main(path):
    by = defaultdict(list)
    for r in csv.DictReader(open(path, encoding="utf-8")):
        by[r["airport_ident"]].append(r)
    data = json.load(open("public/data/airports.json"))
    found = 0
    for a in data["airports"]:
        rows = [r for k in (a.get("icao"), a["id"], "K" + a["id"]) if k for r in by.get(k, [])]
        for rw in a["runways"]:
            ids = {e["id"] for e in rw["ends"]}
            match = [r for r in rows if {r["le_ident"], r["he_ident"]} & ids]
            if not match and rw["id"].replace("/", "").isdigit():
                # Numbered a degree or so differently in the two lists: match on the heading.
                heading = {number(e["id"]) for e in rw["ends"]}
                match = [r for r in rows if any(n is not None and (number(r[s]) in (n - 1, n, n + 1)) for s in ("le_ident", "he_ident") for n in heading)]
            if not match or not kind(match[0]["surface"]):
                rw.pop("surface", None)
                continue
            rw["surface"] = kind(match[0]["surface"])
            if match[0]["lighted"] == "1":
                rw["lit"] = 1
            else:
                rw.pop("lit", None)
            found += 1
    json.dump(data, open("public/data/airports.json", "w"), separators=(",", ":"))
    print(found, "runways with a surface")


if __name__ == "__main__":
    main(sys.argv[1])
