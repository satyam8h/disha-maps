# The world that comes with the app

Two very small maps of the whole world (about 310 KB together), and the borders (350 KB, 110 KB to
download). The maps are the bottom of Disha's map:
what shows wherever nothing else has arrived yet, and what is left when there is no connection.
They are drawn only while something is missing (`drawInGaps()` in `js/tiles.js`).

| Folder | What | Shown | Source |
|---|---|---|---|
| `sat/` | Satellite picture, zoom 0 to 2, 21 WebP tiles of 512 px | Under the satellite view | NASA Blue Marble: Next Generation, recoloured |
| `sea/` | Sea and big lakes, zoom 0 and 1, 5 vector tiles | Under the normal map, zoomed out past zoom 7 | Natural Earth 1:50m |
| `borders.json` | India's border as the official map has it, and the world's for far away | Normal map; the world's out to zoom 5 | Natural Earth 1:10m; OpenStreetMap through DataMeet (ODbL) |

| `places.json` | 1,550 cities and towns of India and around it, with their own script and how important they are (`p`), and the states (`from`: the zoom they come at) | Zoom 3 to 9 | Disha's own list; GeoNames (CC BY 4.0) |
| `states.json` | Lines between states, for far away | To zoom 5 | OpenStreetMap through DataMeet (ODbL) |
| `curves.json` | Names of seas, mountains, plains and deserts, along curves | Each at its own zooms | Written for Disha |

`places.json` and `curves.json` are put together from the files in `tools/land/names/`: one file is one set of tiles less to load at every zoom.

The sources of the two maps are in the public domain. NASA is credited next to Esri in the satellite view. The
picture is not NASA's original: it is recoloured to blend with the sharp pictures on top (teal seas,
brighter land, no spring snow in the far north).

To make the files again, see `tools/world/`. When they change, raise the number in `WORLD` in `sw.js`:
phones keep the saved copy until then.

## India's border

Indian law (Criminal Law Amendment Act, 1961, section 2) asks that a map of India agrees with the maps of
the Survey of India. The map tiles do not: they have borders where they are on the ground. So
`borderLayers()` in `js/mapstyle.js` leaves those lines out and draws the ones in `borders.json`.

The Survey of India's own outline is free to download but not to publish again, so none of it is in the
file. It was used to choose between two open outlines and to measure the result: half of the line is within
about 400 m of the official one and 95% within 3 km. In a few places in the high mountains it is up to 13 km
away, because no open source has the official line there. Written permission from the Survey of India would
allow the exact line. Nobody at the Survey of India has checked this map.
