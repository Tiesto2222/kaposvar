#!/usr/bin/env bash
# OSM-adat előzetes letöltése a data/ mappába (Linux / macOS / Git Bash)
# Használat: a projekt gyökeréből:  bash tools/osm-letoltes.sh
set -e
cd "$(dirname "$0")/.."
mkdir -p data
echo "Letöltés az Overpass API-ról (1-3 perc)…"
curl -fS --retry 3 --data-urlencode "data@tools/kaposvar.overpassql" \
  -o data/kaposvar-osm.json https://overpass-api.de/api/interpreter
echo "Kész: data/kaposvar-osm.json ($(du -h data/kaposvar-osm.json | cut -f1))"
