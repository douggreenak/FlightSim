"""Downloads an Overpass query once, into .cache/osm/<name>.json, and never again.

  python3 tools/fetch_osm.py name 'query'   prints the path
Used by import_fields.py and import_taxiway_names.py. Data (c) OpenStreetMap contributors, ODbL.
"""
import os
import subprocess
import sys
import time

URL = "https://overpass-api.de/api/interpreter"
AGENT = "FlightSimOpenSource/1.0 (free browser flight simulator, static data import)"


def fetch(name, query):
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".cache", "osm", name + ".json")
    path = os.path.normpath(path)
    if os.path.exists(path) and os.path.getsize(path) > 100:
        return path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for attempt in range(4):
        part = path + ".part"
        subprocess.run(["curl", "-s", "-m", "300", "-A", AGENT, "-o", part, "--data-urlencode", "data=" + query, URL], check=True)
        head = open(part, "rb").read(200)
        if head.lstrip().startswith(b"{"):
            os.replace(part, path)
            return path
        print("Overpass said no (try %d), waiting" % (attempt + 1), file=sys.stderr)
        time.sleep(30)
    raise SystemExit("could not fetch " + name)


if __name__ == "__main__":
    print(fetch(sys.argv[1], sys.argv[2]))
