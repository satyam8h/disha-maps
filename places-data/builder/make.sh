#!/usr/bin/env bash
# builder/make.sh <out folder>   Downloads India from Geofabrik and builds the files.
# Needs osmium-tool, and KINDS (path to Disha's js/kinds.js).
set -euo pipefail
out=$1
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
curl -fsSL --retry 4 --retry-delay 20 -o "$work/india.osm.pbf" https://download.geofabrik.de/asia/india-latest.osm.pbf
ls -lh "$work/india.osm.pbf"
OSM_DATE=$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$work/india.osm.pbf")
export OSM_DATE
node "$here/filters.mjs" > "$work/filters.txt"
osmium tags-filter --no-progress -o "$work/places.osm.pbf" -e "$work/filters.txt" "$work/india.osm.pbf"
rm "$work/india.osm.pbf"
osmium export --no-progress --add-unique-id=type_id -f geojsonseq -x print_record_separator=false -o "$work/places.geojsonseq" "$work/places.osm.pbf"
ls -lh "$work"
node --max-old-space-size=8000 "$here/build.mjs" "$work/places.geojsonseq" "$out"
rm -rf "$work"
