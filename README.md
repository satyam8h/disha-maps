# Disha Live: camera catalogue

The list of public cameras behind **Disha Live** in the [Disha map app](https://github.com/satyam8h/disha-maps).
A GitHub Action rebuilds it every 3 hours and publishes it with GitHub Pages:

- https://satyam8h.github.io/disha-live-data/ : a summary page with the latest counts
- `v1/index.json` : every 4° square that has cameras, with counts, and the credits of each source
- `v1/tiles/<x>_<y>.json` : the cameras in one square
- `v1/report.json` : the coverage report (what is listed, what was seen working)

## What goes in, and what never does

Only cameras that their owners publish for everyone, through an official API, an official open-data
list, or an official stream:

| Source | What it gives | Licence |
|---|---|---|
| Fintraffic (Finland) | road weather photos, about every 10 min | CC BY 4.0 |
| Transport for London | photos and short recent clips | TfL open data licence |
| Caltrans (California) | live video streams and photos | public data for third-party use |
| Hong Kong Transport Department | photos, about every 2 min | DATA.GOV.HK terms |
| DriveBC (British Columbia) | photos | Open Government Licence – BC |
| Ontario 511 | photos (needs a free key) | Open Government Licence – Ontario |
| YouTube, picked by hand | official live streams (temples, cities) | YouTube's player and terms |

Never: cameras found by scanning, unsecured or "exposed" cameras, private CCTV, anything behind a
login, plate readers, or anything that tracks people. Video is never copied, relayed or recorded:
the app loads every image and stream straight from its owner.

## Keys (optional)

Add them in the repository's **Settings → Secrets and variables → Actions**. Never put a key in a file.

- `YOUTUBE_API_KEY`: lets each build check whether the YouTube streams are live (free, YouTube Data API v3).
- `ON511_KEY`: turns on Ontario's cameras (free developer key from 511on.ca).
- `TFL_APP_KEY`: optional; TfL works without one.

## Running it

```
npm test                 # the builder's tests, no network needed
node builder/run.mjs     # build into _site/ (FULL_CHECK=1 checks every camera)
```

## Adding an official stream

Add it to `sources/youtube.json` with the channel id, the position, and `official`: a page of the
place itself (its website) that shows or links the same stream. Without that page it is not added.

## Reporting a camera

If a camera should not be listed, [open an issue](https://github.com/satyam8h/disha-live-data/issues/new).
