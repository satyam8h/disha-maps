"""Makes world/sat: the whole world as satellite tiles of 512 px, zoom 0 to 2 (21 small files).

    python3 tools/world/make-picture.py BMNG_world.topo.bathy.200405.3.2048x1024.jpg ne_50m_land.geojson world/sat

The first file is NASA's Blue Marble: Next Generation (images/ in github.com/NASAWorldWind/WebWorldWind),
the second is Natural Earth's land (geojson/ in github.com/nvkelso/natural-earth-vector). Both are in
the public domain. Needs numpy, opencv-python and pillow.

The picture is put into the map's projection and recoloured to sit under Esri's: teal seas, brighter
land, and no spring snow over Canada and Russia (the source is a May picture). It is a stand-in for
tiles that are still loading, not a record of how the ground looks.
"""
import json, math, os, sys
import cv2
import numpy as np
from PIL import Image

N = 2048
MAX_LAT = 85.0511287798066
source, land_file, out_dir = sys.argv[1:4]


def mercator(lon, lat, n):
    s = np.sin(np.radians(np.clip(lat, -MAX_LAT, MAX_LAT)))
    return (lon + 180) / 360 * n, (0.5 - np.log((1 + s) / (1 - s)) / (4 * math.pi)) * n


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---- into the map's projection ----
image = cv2.imread(source)[:, :, ::-1].astype(np.float32)
h, w = image.shape[:2]
rows = (np.arange(N) + 0.5) / N
lat_of_row = np.degrees(2 * np.arctan(np.exp(math.pi * (1 - 2 * rows))) - math.pi / 2)
from_x = np.tile((rows * w - 0.5).astype(np.float32), (N, 1))
from_y = np.tile(((90 - lat_of_row) / 180 * h - 0.5).astype(np.float32)[:, None], (1, N))
nasa = cv2.remap(image, from_x, from_y, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).clip(0, 255)
lat = lat_of_row[:, None] * np.ones((1, N))
lon = (rows * 360 - 180)[None, :] * np.ones((N, 1))

mask = np.zeros((N * 4, N * 4), np.uint8)
for f in json.load(open(land_file))['features']:
    g = f['geometry']
    for polygon in [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']:
        rings = []
        for ring in polygon:
            p = np.asarray(ring, float)
            x, y = mercator(p[:, 0], p[:, 1], N * 4)
            rings.append(np.round(np.stack([x, y], 1) * 16).astype(np.int32))
        cv2.fillPoly(mask, rings, 255, cv2.LINE_8, 4)
land = cv2.resize(mask, (N, N), interpolation=cv2.INTER_AREA).astype(np.float32) / 255

# ---- land: one curve per colour, from the same places in both pictures (no snow, no sea) ----
theirs = np.array([[192, 159, 117], [189, 159, 121], [24, 37, 11], [23, 35, 10], [99, 82, 53], [95, 86, 53], [45, 55, 23], [39, 53, 19], [110, 68, 39], [147, 125, 95]], float)
wanted = np.array([[246, 216, 157], [249, 219, 173], [38, 61, 14], [44, 68, 22], [137, 116, 80], [107, 105, 55], [89, 101, 55], [71, 88, 41], [175, 119, 74], [197, 166, 110]], float)
ground = np.zeros_like(nasa)
for c in range(3):
    power, scale = np.polyfit(np.log(theirs[:, c]), np.log(wanted[:, c]), 1)
    ground[:, :, c] = np.exp(scale) * np.maximum(nasa[:, :, c], 1) ** power
ground = np.minimum(ground, 255)

# ---- northern snow becomes ordinary northern ground; ice sheets stay white ----
low, high = nasa.min(2), nasa.max(2)
snow = smooth(62, 135, low) * (1 - smooth(22, 55, high - low)) * smooth(40, 47, lat)


def box(w_, e, s, n, soft=1.5):
    return smooth(w_ - soft, w_ + soft, lon) * (1 - smooth(e - soft, e + soft, lon)) * smooth(s - soft / 2, s + soft / 2, lat) * (1 - smooth(n - soft / 2, n + soft / 2, lat))


ice = np.zeros((N, N), np.float32)
for where, amount in [((-74, -10, 59.5, 90), 1), ((-95, -60, 76.5, 90), 1), ((-82, -60, 66, 76.5), 0.45), ((10, 35, 76, 90), 1), ((44, 66, 79.5, 90), 1), ((55, 69, 73.6, 77.2), 1), ((90, 108, 77.5, 90), 1), ((-25, -12, 63, 67), 1)]:
    ice = np.maximum(ice, box(*where) * amount)
snow *= 1 - ice
bands = [(40, (112, 108, 66)), (50, (82, 88, 46)), (58, (72, 82, 42)), (65, (72, 84, 42)), (69, (92, 94, 60)), (73, (116, 110, 92)), (80, (150, 148, 140))]
north = np.stack([np.interp(lat, [b[0] for b in bands], [b[1][c] for b in bands]) for c in range(3)], 2)
relief = np.clip((low - cv2.GaussianBlur(low, (0, 0), 9)) / 90, -0.35, 0.35)[:, :, None]
rng = np.random.default_rng(3)
patches = cv2.resize(rng.normal(size=(128, 128)).astype(np.float32), (N, N), interpolation=cv2.INTER_CUBIC)
grain = cv2.resize(rng.normal(size=(512, 512)).astype(np.float32), (N, N), interpolation=cv2.INTER_CUBIC)
north = north * (1 + relief * 0.5 + 0.05 * patches[:, :, None] + 0.04 * grain[:, :, None])
ground = ground * (1 - snow[:, :, None]) + north * snow[:, :, None]

# ---- sea and lakes ----
depth = np.clip(cv2.GaussianBlur(nasa @ np.array([.3, .55, .15]), (0, 0), 0.7) / 66, 0, 1)
sea = np.stack([np.interp(depth, [0, .12, .45, 1], v) for v in [(2, 3, 12, 43), (45, 49, 72, 116), (67, 71, 96, 133)]], 2)
lake = (land > 0.5) & (high < 40) & (nasa[:, :, 2] >= nasa[:, :, 1] * 1.02)
lake = cv2.GaussianBlur(lake.astype(np.float32), (0, 0), 0.8)[:, :, None]
ground = ground * (1 - lake) + np.array([16, 62, 80]) * lake

on_land = np.clip(land * 1.15 - 0.05, 0, 1)[:, :, None]
world = np.clip(sea * (1 - on_land) + ground * on_land, 0, 255)
south = lat_of_row < -60
world[south] = np.where((low[south] > 150)[:, :, None], np.array([240, 247, 255]), world[south])

# ---- tiles ----
picture = Image.fromarray(world.round().astype(np.uint8))
total = 0
for z in range(3):
    n = 2 ** z
    level = picture if n == 4 else picture.resize((512 * n, 512 * n), Image.LANCZOS)
    for x in range(n):
        os.makedirs(f'{out_dir}/{z}/{x}', exist_ok=True)
        for y in range(n):
            name = f'{out_dir}/{z}/{x}/{y}.webp'
            level.crop((x * 512, y * 512, x * 512 + 512, y * 512 + 512)).save(name, 'WEBP', quality=65, method=6)
            total += os.path.getsize(name)
print(f'{total // 1024} KB')
