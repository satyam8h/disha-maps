# Land colours

What grows on the land, and the mountains, for the normal map from far away: 1,365 WebP tiles of 512 px, zoom
0 to 5, 3.6 MB together. A phone gets zoom 0 to 2 (about 100 KB) with the app, and the others one by one as it
shows them, 2 to 5 KB each. Above zoom 5.4 they fade, and from zoom 10 on they are gone.

- The land is ESA WorldCover 2021 (© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021)
  processed by the ESA WorldCover consortium, CC BY 4.0). Forest, fields, grassland, bare ground, snow: each in
  a colour of Disha's own, mixed by how much of each there is.
- The mountains are Natural Earth's shaded relief, in the public domain.
- Antarctica is not in WorldCover: it is drawn as snow.

To make them again, see `tools/land/`. Then raise the number in `LAND` in `sw.js`.
