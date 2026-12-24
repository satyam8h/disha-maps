#!/bin/sh
# Makes offline/main-roads.bin (see main.mjs). Needs osmium-tool, 12 GB of memory, 15 GB of disk and about 20 minutes.
#   tools/offline/main.sh [india-latest.osm.pbf]
set -e
cd "$(dirname "$0")/../.."
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
osm=${1:-}
if [ -z "$osm" ]; then osm=$work/india.osm.pbf; curl -fsSL --retry 10 --retry-delay 60 --retry-all-errors -o "$osm" https://download.geofabrik.de/asia/india-latest.osm.pbf; fi
big=motorway,trunk,primary,secondary
links=motorway_link,trunk_link,primary_link,secondary_link
osmium tags-filter --no-progress -o "$work/a.osm.pbf" "$osm" "w/highway=$big,$links,tertiary,tertiary_link,unclassified,residential,living_street,road"
osmium add-locations-to-ways --no-progress -o "$work/b.osm.pbf" "$work/a.osm.pbf"
rm "$work/a.osm.pbf"
osmium cat --no-progress -f opl,add_metadata=false,locations_on_ways=true "$work/b.osm.pbf" | node --max-old-space-size=9000 tools/offline/main.mjs
