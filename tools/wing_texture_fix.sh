#!/bin/bash
# Removes the black marks that the Cessna's wing paintings carry at the two fuel fillers (a thin crescent each) and at the two
# hatches (a solid black square each): on the wing top they drew as black slits and holes. The marks are filled in from the
# pixels round them (ffmpeg's delogo), so each livery keeps its own colour there. Run from the repository root; needs ffmpeg with
# libwebp. It works on public/models/tex/c172p-Models-Liveries-*-wing.webp in place and is safe to run again.
# Boxes are x:y:w:h on the 2048-pixel pictures (the N6575E picture is 1024 pixels: its boxes are halved).
set -euo pipefail
dir=public/models/tex
for file in "$dir"/c172p-Models-Liveries-*-wing.webp; do
  size=$(ffprobe -v error -select_streams v:0 -show_entries stream=width -of csv=p=0 "$file")
  k=$((2048 / size))
  filter=""
  for box in 327:893:12:22 327:1133:12:22 171:729:13:12 171:1306:13:13; do
    IFS=: read -r x y w h <<< "$box"
    filter+="${filter:+,}delogo=x=$((x / k)):y=$((y / k)):w=$((w / k + 1)):h=$((h / k + 1))"
  done
  tmp=$(mktemp --suffix=.webp)
  ffmpeg -v error -y -i "$file" -vf "$filter" -c:v libwebp -quality 90 -compression_level 6 "$tmp"
  mv "$tmp" "$file"
  chmod 644 "$file"
  echo "$file: fixed"
done
