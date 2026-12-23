# The world that comes with the app

Two very small maps of the whole world (about 310 KB together). They are the bottom of Disha's map:
what shows wherever nothing else has arrived yet, and what is left when there is no connection.
They are drawn only while something is missing (`drawInGaps()` in `js/tiles.js`).

| Folder | What | Shown | Source |
|---|---|---|---|
| `sat/` | Satellite picture, zoom 0 to 2, 21 WebP tiles of 512 px | Under the satellite view | NASA Blue Marble: Next Generation, recoloured |
| `sea/` | Sea and big lakes, zoom 0 and 1, 5 vector tiles | Under the normal map, zoomed out past zoom 7 | Natural Earth 1:50m |

Both sources are in the public domain. NASA is credited next to Esri in the satellite view. The
picture is not NASA's original: it is recoloured to blend with the sharp pictures on top (teal seas,
brighter land, no spring snow in the far north).

To make the files again, see `tools/world/`. When they change, raise the number in `WORLD` in `sw.js`:
phones keep the saved copy until then.
