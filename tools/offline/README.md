# The city list of "Offline maps"

`offline/cities.json` and `offline/sizes.json` in the app are made here, by hand, when they are worth
renewing (once or twice a year: cities hardly move, and the sizes only have to be about right).

    npm install --no-save pmtiles@4.5.0
    node tools/offline/index.mjs collected        # the size of every tile in India, from the planet file's index
    tools/offline/places.sh collected             # cities, towns and states from OpenStreetMap (osmium-tool)
    node tools/offline/make.mjs collected offline # writes the two files
    node tools/offline/places-sizes.mjs places/v1 places/more/v2 offline # adds the places that a saved map brings along

The last step reads the `places` branch of disha-live-data. It can run on its own when the places have grown.

`names.mjs` holds the corrections: current names, Hindi names, towns for travellers, and what to leave out.
The area of a city is worked out from where its map is busy; a town gets about 30 by 30 km.

Data: © OpenStreetMap contributors; tile sizes from OpenFreeMap's public planet file.

# The roads of India

`offline/roads.json` is what a phone needs to find a way without internet and cannot read from the map tiles: closed
roads, bollards, forbidden turns, roundabouts and usual speeds. `roads.sh` makes it, in about 5 minutes; once every
month or two is enough. A phone fetches it when it has a saved map, and looks for a newer one once a month.

    tools/offline/roads.sh

# The main roads of India

`offline/main-roads.bin` is for ways from city to city without internet: every road from motorways to secondary roads,
and those tertiary roads that some good way between two towns uses (`main.mjs` looks for 73,000 ways to find out).
`main.sh` makes it, in about 25 minutes; every few months is enough. Someone who wants it taps "Main roads of India".

    tools/offline/main.sh

Compared with the online router on 78 trips by car of 45 to 1,800 km: the time is within 20% on all but two of them (both
in West Bengal, where it comes out too long), and one, from the island of Diu, finds no way.

Data: © OpenStreetMap contributors. Speeds: github.com/OpenStreetMapSpeeds/schema (MIT licence).
