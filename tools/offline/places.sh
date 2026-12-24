#!/usr/bin/env bash
# Every city and town in India from OpenStreetMap, with its state. Needs osmium-tool and 4 GB of disk.
#   tools/offline/places.sh <out folder>
set -euo pipefail
out=$(realpath "$1"); here=$(cd "$(dirname "$0")" && pwd); work=$(mktemp -d)
get() { for n in 1 2 3 4 5 6; do curl -fsSL --connect-timeout 20 --speed-limit 3000000 --speed-time 45 -o "$2" "$1" && return 0; echo "try $n failed"; sleep 15; done; return 1; }
get https://download.geofabrik.de/asia/india-latest.osm.pbf "$work/india.osm.pbf"
ls -lh "$work/india.osm.pbf"
osmium tags-filter --no-progress -o "$work/places.osm.pbf" "$work/india.osm.pbf" n/place=city,town
osmium tags-filter --no-progress -o "$work/states.osm.pbf" "$work/india.osm.pbf" r/admin_level=4
osmium export --no-progress --add-unique-id=type_id -f geojsonseq -x print_record_separator=false -o "$work/places.geojsonseq" "$work/places.osm.pbf"
osmium export --no-progress --add-unique-id=type_id --geometry-types=polygon -f geojsonseq -x print_record_separator=false -o "$work/states.geojsonseq" "$work/states.osm.pbf"
ls -lh "$work"
node "$here/places.mjs" "$work/places.geojsonseq" "$work/states.geojsonseq" "$out/places.json"
