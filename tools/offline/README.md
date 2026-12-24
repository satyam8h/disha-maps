# The city list of "Offline maps"

`offline/cities.json` and `offline/sizes.json` in the app are made here, by hand, when they are worth
renewing (once or twice a year: cities hardly move, and the sizes only have to be about right).

    npm install --no-save pmtiles@4.5.0
    node tools/offline/index.mjs collected        # the size of every tile in India, from the planet file's index
    tools/offline/places.sh collected             # cities, towns and states from OpenStreetMap (osmium-tool)
    node tools/offline/make.mjs collected offline # writes the two files

`names.mjs` holds the corrections: current names, Hindi names, towns for travellers, and what to leave out.
The area of a city is worked out from where its map is busy; a town gets about 30 by 30 km.

Data: © OpenStreetMap contributors; tile sizes from OpenFreeMap's public planet file.

# The roads of India

`offline/roads.json` is what a phone needs to find a way without internet and cannot read from the map tiles: closed
roads, bollards, forbidden turns, roundabouts and usual speeds. `roads.sh` makes it, in about 5 minutes; once every
month or two is enough. A phone fetches it when it has a saved map, and looks for a newer one once a month.

    tools/offline/roads.sh

Data: © OpenStreetMap contributors. Speeds: github.com/OpenStreetMapSpeeds/schema (MIT licence).
