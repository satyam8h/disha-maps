# How the ground of the map is made

`land/` at the top of the repository holds Disha's ground: how green it is, forests, snow, towns, the faces of the
mountains and the steps of the sea. They are shapes in small vector tiles, about one file for each square of the map.
The app colours them (`js/mapstyle.js`, `js/looks.js`), so a new look needs no new tiles.

| Zoom | Where |
|---|---|
| 0 to 5 | the whole world |
| 6 to 8 | South Asia |
| 9 and 10 | India, as the official map has it, and a little around it |

`land/index.json` lists the squares from zoom 6 on. Where there is none, or closer in, the map draws the nearest
coarser one larger (`js/land.js`).

## Two layers in each tile, each with one number, `s`

- `land`: 1 to 5 how green, 6 and 7 forest, 8 and 9 snow, 10 town. Each lies on the one before, and
  `flat.py` cuts away what would be hidden under it: a phone then paints each spot about once.
- `light`: 1 to 3 the sea going down (160, 1900 and 3900 m), 4 and 5 slopes in the light, 6 to 8 slopes in the shade.

## Sources

- ESA WorldCover 2021 and its picture of plant growth (NDVI), 10 m: © ESA WorldCover project, contains modified
  Copernicus Sentinel data, CC BY 4.0.
- Heights: AWS Terrain Tiles (Mapzen, SRTM, GMTED, ETOPO1 and others).
- Names and sizes of cities (`names/cities.json`): GeoNames, CC BY 4.0, with Disha's own list for the biggest. Names of
  states, seas and mountains (`names/regions.json`, `seas.json`, `lands.json`): written for Disha.

## To make them again

Needs Python with numpy, opencv, numba, contourpy, shapely and rasterio, about 20 GB of downloads and several hours.

1. `cover.py`, `cover-join.py`, `green.py`, `green-join.py`, `heights.py`: the coarse numbers for the whole world.
2. `fields.py`: from those, one picture each for green, trees, snow and towns.
3. `DISHA_LAND=<folder with those> python3 make.py ../../land`: the tiles. It goes on where it was stopped, and stops by
   itself when it takes too much memory, so start it again until it is done. What it needs close by it reads straight
   from the sources.
4. Raise the number in `LAND` in `sw.js` (and in `WORLD`, for zoom 0 to 2): phones keep the saved copy until then.

`names/` has the scripts behind the files with names, in order. They were run once, step by step, and are here as a
record of where everything comes from.

`ground.py` decides what is green; `light.py` and `relief.py` cut mountains into faces, like folded paper lit from the
upper left; `shapes.py` turns numbers into outlines; `mvt.py` writes them as tiles.
