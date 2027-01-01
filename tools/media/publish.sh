#!/bin/bash
# Publishes the masters from media/out as assets of a GitHub release (the repo itself never holds pictures or films).
#
#   tools/media/publish.sh                 release "media-YYYY-MM-DD" (made if it does not exist)
#   tools/media/publish.sh media-v2        a release of your choosing
#   tools/media/publish.sh media-v2 web    only the web copies and films, not the lossless PNG masters
#
# Needs the GitHub command line tool, logged in (gh auth login). Running it again replaces assets of the same name.
set -euo pipefail
cd "$(dirname "$0")/../.."
tag="${1:-media-$(date +%F)}"
what="${2:-all}"
out=media/out
[ -d "$out" ] || { echo "Nothing to publish: run 'npm run media' first." >&2; exit 1; }
command -v gh >/dev/null || { echo "Install the GitHub command line tool (gh) first." >&2; exit 1; }

files=()
[ "$what" = all ] && files+=("$out"/shots/*.png)
files+=("$out"/web/*.webp "$out"/web/*.jpg)
for f in "$out"/trailers/*.mp4 "$out"/trailers/*.webm "$out"/trailers/*.timings.json; do [ -e "$f" ] && files+=("$f"); done
existing=()
for f in "${files[@]}"; do [ -e "$f" ] && existing+=("$f"); done
[ ${#existing[@]} -gt 0 ] || { echo "No files in $out." >&2; exit 1; }

if ! gh release view "$tag" >/dev/null 2>&1; then
  gh release create "$tag" --title "FlightSim media $tag" --notes "Hero screenshots and trailers made by tools/media (npm run media). Lossless PNG masters, WebP/JPEG copies and the films."
fi
echo "Uploading ${#existing[@]} files to release $tag ..."
gh release upload "$tag" "${existing[@]}" --clobber
echo "Done: $(gh release view "$tag" --json url -q .url)"
