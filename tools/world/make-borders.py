"""Makes world/borders.json: the borders that Disha draws itself and not from the map tiles.

    python3 tools/world/make-borders.py world/borders.json --official OUTLINE_OF_INDIA.shp \\
        ne_10m_admin_0_countries_ind.shp ne_10m_admin_0_boundary_lines_land.shp india-osm.geojson

Needs shapely, pyshp, pyproj and numpy. The sources:

- Natural Earth 1:10m (naturalearthdata.com), public domain: the countries as India sees them, and the
  borders of the world.
- india-osm.geojson from github.com/datameet/maps (Country/), ODbL: India from OpenStreetMap, with the
  areas it claims.
- The outline of India of the Survey of India (surveyofindia.gov.in, Downloads). It may not be published
  again without permission, so NOTHING of it goes into the file. It is the judge: where the two open
  outlines disagree, each piece of land goes to the side the official map has it on. At the end the
  distance to it is measured.

The file has three kinds of line (k):
  in     India's border where the map tiles do not have it as the official map does: with Pakistan in Jammu
         and Kashmir, with China, all of Arunachal Pradesh, and a few km at Susta. Shown at every zoom.
  world  the other borders of the world, for far away (the tiles say nothing about them there)
  open   borders of others that are not agreed on, for far away: drawn dashed
"""
import json, math, sys
import numpy as np
import pyproj, shapefile, shapely
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely.ops import linemerge, polygonize, substring, unary_union

out, _, official, countries, borders, osm = sys.argv[1:7]
NORTH = box(72.3, 26.2, 98, 37.6)

# Where the tiles' own lines stop, and ours go on: from, to, and a spot it passes. (Zoom 8 of the map.)
STRETCHES = [
    ((75.32501, 32.33907), (81.03172, 30.19648), (80.2, 35.5)),   # Jammu and Kashmir, Ladakh, to Nepal
    ((88.13507, 27.88157), (88.90549, 27.27386), (88.6, 28.1)),   # Sikkim
    ((92.11487, 26.89452), (95.23396, 26.68243), (96.0, 29.4)),   # Arunachal Pradesh
    ((83.85590, 27.35195), (83.93417, 27.44857), (83.9, 27.4)),   # Susta, on the Gandak
]
OURS = [{'China', 'India'}, {'Pakistan', 'China'}, {'Pakistan', 'Siachen Glacier'}, {'Siachen Glacier', 'India'}, {'Siachen Glacier', 'China'}]


def biggest(g):
    return Polygon(max(getattr(g, 'geoms', [g]), key=lambda p: p.area).exterior)


def north(g):
    return biggest(biggest(g).intersection(NORTH).buffer(0))


to_degrees = pyproj.Transformer.from_crs(pyproj.CRS.from_wkt(open(official[:-3] + 'prj').read()), 4326, always_xy=True)
judge = biggest(shapely.transform(shape(shapefile.Reader(official).shape(0).__geo_interface__), lambda a: np.column_stack(to_degrees.transform(a[:, 0], a[:, 1]))))
rough = judge.simplify(0.0004).buffer(0)
tiles = shapely.STRtree([rough.intersection(box(x, y, x + 1, y + 1)) for x in range(68, 98) for y in range(6, 38)])

reader = shapefile.Reader(countries, encoding='utf8')
ne = north(next(shape(r.shape.__geo_interface__) for r in reader.iterShapeRecords() if r.record['ADM0_A3'] == 'IND'))
om = north(shapely.union_all([shape(f['geometry']).buffer(0) for f in json.load(open(osm))['features']]))

# ---- one outline out of two ----
parts = []
for p in polygonize(unary_union([ne.exterior, om.exterior])):
    spot = p.representative_point()
    both = ne.contains(spot) + om.contains(spot)
    if both == 2 or (both == 1 and p.area > 1e-9 and sum(p.intersection(tiles.geometries[i]).area for i in tiles.query(p)) > p.area / 2):
        parts.append(p)
ring = LineString(biggest(shapely.union_all(parts).buffer(0)).exterior.coords)


def stretch(a, b, by):
    at = [ring.project(Point(p)) for p in (a, b, by)]
    low, high = sorted(at[:2])
    if low < at[2] < high:
        line = list(substring(ring, low, high).coords)
    else:
        line = list(substring(ring, high, ring.length).coords) + list(substring(ring, 0, low).coords)[1:]
    if math.dist(line[0], a) > math.dist(line[-1], a):
        line.reverse()
    for end, want in ((line[0], a), (line[-1], b)):
        assert math.dist(end, want) < 0.004, f'the line ends {math.dist(end, want) * 111:.1f} km from {want}'
    return LineString([a, *line, b])


ours = [stretch(*s) for s in STRETCHES]

# ---- how far from the official map? ----
metres = pyproj.Transformer.from_crs(4326, '+proj=lcc +lat_1=12 +lat_2=35 +lat_0=24 +lon_0=80 +datum=WGS84', always_xy=True)
flat = lambda g: shapely.transform(g, lambda a: np.column_stack(metres.transform(a[:, 0], a[:, 1])))
c = shapely.get_coordinates(flat(judge.exterior.simplify(0.0002)))
near = shapely.STRtree(shapely.linestrings(np.stack([c[:-1], c[1:]], 1)))
for name, line in zip(('Jammu and Kashmir to Nepal', 'Sikkim', 'Arunachal Pradesh', 'Susta'), ours):
    d = near.query_nearest(shapely.points(shapely.get_coordinates(shapely.segmentize(flat(line), 300))), return_distance=True, all_matches=False)[1]
    print(f'{name:27} from the official line: half within {np.median(d):5.0f} m, 95% within {np.percentile(d, 95):5.0f} m, at most {d.max():5.0f} m')

# ---- the rest of the world: as the map tiles have it far away ----
world, open_ = [], []
for r in shapefile.Reader(borders, encoding='utf8').iterShapeRecords():
    a = r.record.as_dict()
    sides, kind = {a['ADM0_LEFT'], a['ADM0_RIGHT']}, a['FEATURECLA']
    if sides in OURS or (sides == {'India', 'Pakistan'} and kind.startswith('Line of control')) or kind in ('Lease limit', 'Overlay limit'):
        continue
    (open_ if kind.startswith('Disputed') else world).append(shape(r.shape.__geo_interface__))


def joined(lines):
    whole = linemerge(unary_union(lines)).simplify(0.015) # a part of a screen pixel at zoom 5
    return [l for l in getattr(whole, 'geoms', [whole]) if l.length > 0.015]


def feature(k, lines, digits):
    return {'type': 'Feature', 'properties': {'k': k}, 'geometry': {'type': 'MultiLineString', 'coordinates': [[[round(x, digits), round(y, digits)] for x, y in l.coords] for l in lines]}}


features = [feature('in', [l.simplify(0.0003) for l in ours], 4), feature('world', joined(world), 2), feature('open', joined(open_), 2)]
text = json.dumps({'type': 'FeatureCollection', 'features': features}, separators=(',', ':'))
open(out, 'w').write(text)
print({f['properties']['k']: sum(map(len, f['geometry']['coordinates'])) for f in features}, 'points,', len(text) // 1024, 'KB')
