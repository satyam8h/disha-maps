# How the village roads are made

`roads/` at the top of the repository holds roads of India that the map tiles (OpenStreetMap) do not have: about
6.3 lakh km in 9,230 small vector tiles of zoom 11, 21 MB in all. `roads/index.json` lists the squares. The app draws
them from zoom 11.6 on, a little finer than other small roads (`js/village.js`, `js/mapstyle.js`). Directions do not
know them.

**Source:** Ministry of Rural Development, 2022. PMGSY Rural Connectivity Datasets,
https://geosadak-pmgsy.nic.in/opendata/. Published under India's Government Open Data License (GODL-India):
https://data.gov.in/government-open-data-license-india. Taken from the copy at github.com/datameet/pmgsy-geosadak
(March 2022), because the site itself does not answer from everywhere. OpenStreetMap: the India extract of
download.openstreetmap.fr, 1 January 2027; the ends of the roads are joined to it, so the tiles are under the ODbL.

## Steps (run once, in this order; the folders are written at the top of each file)

1. `osm.py roads` and `osm.py areas`: every road of OpenStreetMap, and airports, army land and lakes.
2. `survey.py`: the survey's shapefiles as one table.
3. `clean.py`: leaves out what OpenStreetMap has within 40 m, and the lines that are not to be trusted:
   - drawn by guess: two or three points over kilometres;
   - beside the road: where a line runs along roads we know, most of it is more than 15 m off;
   - repeats; pieces under 100 m; airports, army land, more than 80 m through a lake;
   - in the hills: "tracks" (mostly footpaths), and lines that run within 150 m of a known road;
   - networks under 2.5 km that touch no other road.
   Then it joins the ends to the nearest road, up to 60 m away.
4. `check.py`: random roads of each state over satellite photos, to look at.
5. `tiles.py`: the tiles and the list.

## Left out after looking at satellite photos

Arunachal Pradesh, Sikkim and Kerala: in too many samples no road could be seen where the line was. The source has
nothing for Goa, Delhi and the other union territories except Jammu and Kashmir, and Ladakh.

In each tile, layer `roads`, `k`: 1 a road, 2 a track without a surface (drawn alike for now).
