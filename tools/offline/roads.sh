#!/bin/sh
# Makes offline/roads.json (see roads.mjs). Needs osmium-tool, 2 GB of disk and about 5 minutes.
#   tools/offline/roads.sh [india-latest.osm.pbf]
set -e
cd "$(dirname "$0")/../.."
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
osm=${1:-}
if [ -z "$osm" ]; then osm=$work/india.osm.pbf; curl -fsSL --retry 10 --retry-delay 60 --retry-all-errors -o "$osm" https://download.geofabrik.de/asia/india-latest.osm.pbf; fi
git clone -q --depth 1 https://github.com/OpenStreetMapSpeeds/schema "$work/speeds"
no=no,private,permit,military,emergency,psv,agricultural,forestry,delivery,customers
osmium tags-filter --no-progress -o "$work/a.osm.pbf" "$osm" "w/motor_vehicle=$no" "w/motorcar=$no" "w/vehicle=$no" "w/motorcycle=$no" w/junction=roundabout,circular r/type=restriction n/barrier
osmium add-locations-to-ways --no-progress --keep-member-nodes -o "$work/b.osm.pbf" "$work/a.osm.pbf"
osmium cat --no-progress -f opl,add_metadata=false,locations_on_ways=true -o "$work/rules.opl" "$work/b.osm.pbf"
node --max-old-space-size=6000 tools/offline/roads.mjs "$work/rules.opl" "$work/speeds/default_speeds.json"
