import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildStyle, changeLayers, restHidden, labelAnchor, lettersFrom, letterFiles, badgeColor, paletteFor, QUIET_LABELS, SEA_MAXZOOM } from '../js/mapstyle.js';
import { LOOKS as PALETTES, lch } from '../js/looks.js';
import { CONFIG } from '../js/config.js';
import { poiImages, OMT_CLASS_TO_KIND, KINDS } from '../js/kinds.js';
import { libertyBase as base } from './fixtures/liberty.js';

const byId = (s) => Object.fromEntries(s.layers.map((l) => [l.id, l]));

test('every variant yields a coherent style', () => {
  for (const theme of ['light', 'dark']) for (const basemap of ['map', 'satellite']) for (const lang of ['both', 'en', 'local']) {
    const s = buildStyle(base(), { theme, basemap, lang, hillshade: true, rail: true });
    const ids = s.layers.map((l) => l.id);
    assert.equal(new Set(ids).size, ids.length, 'unique ids');
    for (const l of s.layers) if (l.source) assert.ok(s.sources[l.source], `${l.id} -> ${l.source}`);
    JSON.stringify(s);
  }
});

const LOOKS = [{}, { theme: 'dark' }, { basemap: 'satellite' }, { theme: 'dark', basemap: 'satellite' }, { lang: 'en' }, { lang: 'local', rail: true, traffic: true, hillshade: true, buildings3d: false }, { globe: true }, { look: 'sawan' }, { look: 'kaagaz', theme: 'dark' }];

test('every look has the same layers, so any can be turned into any other in place', () => {
  for (const from of LOOKS) for (const to of LOOKS) {
    const a = buildStyle(base(), from), b = buildStyle(base(), to);
    const shown = Object.fromEntries(JSON.parse(JSON.stringify(a.layers)).map((l) => [l.id, l]));
    const map = {
      setPaintProperty: (id, k, v) => { if (v === undefined) delete shown[id].paint[k]; else shown[id].paint[k] = v; },
      setLayoutProperty: (id, k, v) => { shown[id].layout ||= {}; if (v === undefined) delete shown[id].layout[k]; else shown[id].layout[k] = v; },
    };
    assert.equal(changeLayers(map, a.layers, b.layers), true);
    const plain = (l) => ({ ...l, layout: { visibility: 'visible', ...l.layout } });
    assert.deepEqual(Object.values(shown).map(plain), b.layers.map(plain), `${JSON.stringify(from)} to ${JSON.stringify(to)}`);
  }
});

test('other layers cannot be changed in place, and then nothing is touched', () => {
  const a = buildStyle(base(), {}).layers, b = buildStyle(base(), { theme: 'dark' }).layers;
  const map = { setPaintProperty: assert.fail, setLayoutProperty: assert.fail };
  assert.equal(changeLayers(map, a, b.slice(1)), false);
  assert.equal(changeLayers(map, a, b.map((l) => (l.id === 'water' ? { ...l, filter: ['==', 1, 1] } : l))), false);
});

test('hidden layers are not worked out in every frame, but are up to date when shown', () => {
  const layer = { hidden: true, fading: false, seen: [], recalculate(p) { this.seen.push(p.zoom); }, isHidden() { return this.hidden; }, hasTransition() { return this.fading; } };
  restHidden({ style: { _layers: { layer, odd: {} } } });
  for (const zoom of [1, 2, 3]) layer.recalculate({ zoom });
  assert.deepEqual(layer.seen, [1], 'once, because the engine reads the result');
  layer.fading = true; layer.recalculate({ zoom: 4 }); layer.fading = false; layer.recalculate({ zoom: 5 });
  layer.hidden = false; layer.recalculate({ zoom: 6 }); layer.recalculate({ zoom: 7 });
  assert.deepEqual(layer.seen, [1, 4, 6, 7]);
  restHidden({}); // an engine that looks different inside
});

test('the base style is never mutated', () => {
  const b = base();
  const before = JSON.stringify(b);
  buildStyle(b, { theme: 'dark', basemap: 'satellite' });
  assert.equal(JSON.stringify(b), before);
});

test('poi image names are unique and match kinds', () => {
  const imgs = poiImages();
  assert.equal(new Set(imgs.map((i) => i.name)).size, imgs.length);
  for (const i of imgs) assert.ok(i.name.startsWith(`poi-${i.group}-${i.icon}`));
  for (const [cls, kind] of Object.entries(OMT_CLASS_TO_KIND)) assert.ok(KINDS[kind], `${cls} -> ${kind}`);
});

test('optional layers follow their flags', () => {
  const a = byId(buildStyle(base(), { hillshade: true, rail: true, traffic: true, buildings3d: false }));
  assert.equal(a['disha-traffic'].layout.visibility, 'visible');
  assert.equal(a['disha-hillshade'].layout.visibility, 'visible');
  assert.equal(a['disha-rail'].layout.visibility, 'visible');
  assert.equal(a['building-3d'].layout.visibility, 'none');
  const b = byId(buildStyle(base(), {}));
  assert.equal(b['disha-hillshade'].layout.visibility, 'none');
  assert.equal(b['disha-rail'].layout.visibility, 'none');
  assert.equal(b['disha-traffic'].layout.visibility, 'none', 'traffic is off until someone turns it on');
  assert.notEqual(b['building-3d'].layout.visibility, 'none');
});

test('the sea from the app has the colour of the real one, and only shows far out', () => {
  for (const theme of ['light', 'dark']) {
    const m = byId(buildStyle(base(), { theme }));
    assert.equal(m['disha-sea'].paint['fill-color'], m.water.paint['fill-color']);
    assert.deepEqual(m['disha-sea'].paint['fill-opacity'], ['step', ['zoom'], 1, SEA_MAXZOOM, 0]);
    assert.ok(m['disha-sea'].maxzoom > SEA_MAXZOOM, 'loaded a little before it is needed');
  }
});

test('world files have full addresses, because the map loads them from a worker', () => {
  const s = buildStyle(base(), {});
  for (const id of ['disha-world', 'disha-sea']) assert.match(s.sources[id].tiles[0], /^https?:\/\/[^{}]+\/world\/[a-z]+\/\{z\}\/\{x\}\/\{y\}\.[a-z]+$/);
  assert.equal(s.sources['disha-world'].maxzoom, CONFIG.world.satellite.maxzoom);
});

test('the border file has all of India: Aksai Chin, Gilgit, Shaksgam and Arunachal Pradesh are inside', () => {
  const { features } = JSON.parse(fs.readFileSync(new URL('../world/borders.json', import.meta.url)));
  const [jk, sikkim, arunachal] = features.find((f) => f.properties.k === 'in').geometry.coordinates;
  // a line north from a spot inside crosses the border an odd number of times
  const crossings = (line, [x, y]) => line.slice(1).filter(([x2, y2], i) => { const [x1, y1] = line[i]; return (x1 > x) !== (x2 > x) && y1 + (x - x1) / (x2 - x1) * (y2 - y1) > y; }).length;
  const inside = { 'Aksai Chin': [79.5, 35.2], Gilgit: [74.3, 35.9], Skardu: [75.6, 35.3], Muzaffarabad: [73.6, 34.4], Shaksgam: [76.6, 36.1], Leh: [77.6, 34.2] };
  for (const [name, spot] of Object.entries(inside)) assert.equal(crossings(jk, spot) % 2, 1, name);
  for (const [name, spot] of Object.entries({ Hotan: [79.9, 37.1], Kashgar: [76, 39.5] })) assert.equal(crossings(jk, spot), 0, name);
  for (const [name, spot] of Object.entries({ Tawang: [91.95, 27.6], Anini: [95.9, 28.8], Walong: [97.0, 28.13] })) assert.equal(crossings(arunachal, spot) % 2, 1, name);
  assert.equal(crossings(sikkim, [88.5, 27.5]) % 2, 1, 'Sikkim');
});

test('every look has all its colours, and the ground stays quiet: only names are dark', () => {
  const L = ([l]) => l;
  for (const [name, looks] of Object.entries(PALETTES)) {
    const shape = (o) => Object.entries(o).map(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? `${k}(${shape(v)})` : k)).filter((k) => !/^poi/.test(k)).sort().join();
    assert.equal(shape(looks.light), shape(looks.dark), name);
    for (const [when, P] of Object.entries(looks)) {
      const ground = [P.dry, ...P.ground, ...P.trees, P.town].map(L), ink = L(P.inkCity);
      assert.ok(Math.max(...ground) - Math.min(...ground) < 12, `${name} ${when}: ground within a few steps`);
      assert.ok(ground.every((g) => Math.abs(g - ink) > 55), `${name} ${when}: names stand out`);
    }
  }
  assert.equal(lch(100, 0, 0), '#ffffff'); assert.equal(lch(0, 0, 0), '#000000');
  assert.match(lch(50, 30, 20, 0.5), /^rgba\(\d+,\d+,\d+,0\.5\)$/);
});

test('day and night have their own colours, and the sea from the app that of the real one', () => {
  const day = byId(buildStyle(base(), { theme: 'light' })), night = byId(buildStyle(base(), { theme: 'dark' }));
  for (const id of ['background', 'water', 'road', 'label_city']) assert.notDeepEqual(day[id].paint, night[id].paint, id);
  const light = (hex) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
  assert.ok(light(day.background.paint['background-color']) > 650 && light(night.background.paint['background-color']) < 200);
  for (const m of [day, night]) {
    assert.equal(m['disha-sea'].paint['fill-color'], m.water.paint['fill-color']);
    assert.deepEqual(m['disha-sea'].paint['fill-opacity'], ['step', ['zoom'], 1, SEA_MAXZOOM, 0]);
    assert.ok(m['disha-sea'].maxzoom > SEA_MAXZOOM, 'loaded a little before it is needed');
  }
});

test('the order of the sheet: ground, sea, mountains, houses, roads, borders, names', () => {
  const s = buildStyle(base(), { rail: true }), ids = s.layers.map((l) => l.id), at = (id) => { assert.ok(ids.includes(id), id); return ids.indexOf(id); };
  const order = ['background', 'disha-land', 'disha-sea', 'disha-world', 'disha-imagery', 'landuse', 'water', 'disha-light', 'houses', 'road_edge', 'road', 'bridge', 'disha-border', 'building-3d', 'disha-rail', 'disha-traffic', 'waterway_name', 'disha-poi', 'label_city', 'label_country'];
  assert.deepEqual([...order].sort((a, b) => at(a) - at(b)), order);
  assert.equal(labelAnchor(s.layers), 'waterway_name', 'a route lies under all names');
  assert.ok(s.layers.slice(at('waterway_name')).every((l) => l.type === 'symbol'));
  assert.ok(s.layers.length < 80, `${s.layers.length} layers: each costs time in every frame`);
});

test('places on the map: every kind has its picture, by day and by night', () => {
  for (const [theme, end] of [['light', ''], ['dark', '-night']]) {
    const m = byId(buildStyle(base(), { theme })), expr = m['disha-poi'].layout['icon-image'];
    assert.equal(expr[0], 'match');
    assert.equal(expr.at(-1), `poi-generic-dot${end}`);
    const covered = new Set(expr.slice(2).flatMap((x) => (Array.isArray(x) ? x : [])));
    for (const cls of Object.keys(OMT_CLASS_TO_KIND)) assert.ok(covered.has(cls), cls);
    for (const { group } of poiImages()) assert.match(badgeColor(paletteFor({ theme }), group), /^#[0-9a-f]{6}$/);
  }
});

test('satellite hides the drawn map but keeps names, photos and main roads', () => {
  const m = byId(buildStyle(base(), { theme: 'light', basemap: 'satellite' })), day = byId(buildStyle(base(), {}));
  for (const id of ['disha-imagery', 'disha-world', 'water', 'road', 'label_city']) assert.equal(m[id].layout.visibility ?? 'visible', 'visible', id);
  for (const id of ['disha-land', 'disha-light', 'disha-sea', 'houses', 'building', 'building-3d', 'road_edge', 'disha-border', 'boundary_2', 'road_number', 'disha-hillshade']) assert.equal(m[id].layout.visibility, 'none', id);
  for (const id of ['disha-imagery', 'disha-world']) assert.equal(day[id].layout.visibility, 'none', id);
  assert.deepEqual(m.water.paint['fill-opacity'].slice(-2), [9.5, 0], 'the sea gets a blue tint, only from far away');
  for (const id of ['disha-imagery', 'disha-world']) assert.ok(m[id].paint['raster-saturation'].at(-1) > m[id].paint['raster-saturation'][4], 'photos keep more of their own colours close by');
  assert.equal(m.road.paint['line-color'], '#ffffff');
  assert.equal(m.label_city.paint['text-color'], '#ffffff');
});

test('names: in English with the local letters below, or only one of them', () => {
  const field = (lang, id) => JSON.stringify(byId(buildStyle(base(), { lang }))[id].layout['text-field']);
  assert.ok(field('both', 'label_city').includes('"format"') && field('both', 'label_city').includes('name:ta'), 'Tamil in Tamil Nadu');
  assert.equal(field('en', 'label_city'), JSON.stringify(['step', ['zoom'], ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']], 9, ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']]]));
  assert.ok(field('local', 'label_city').startsWith('["step",["zoom"],["coalesce",["get","name"]'));
  for (const lang of ['both', 'en', 'local']) assert.equal(field(lang, 'road_number'), '["to-string",["get","ref"]]');
  assert.ok(field('both', 'label_country').includes('भारत') && !field('en', 'label_country').includes('भारत'));
});

test('our own letters for India, and those of OpenFreeMap for the rest of the world', () => {
  const s = buildStyle(base(), {}), known = Object.keys(s['font-faces']);
  for (const l of s.layers) for (const f of l.layout?.['text-font'] || []) assert.ok(known.includes(f), `${l.id}: ${f}`);
  for (const url of letterFiles()) assert.ok(fs.existsSync(new URL(`..${new URL(url).pathname}`, import.meta.url)), url);
  assert.equal(lettersFrom('https://tiles.openfreemap.org/fonts/Disha%20Medium/1536-1791.pbf'), 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/1536-1791.pbf');
  assert.equal(lettersFrom('https://tiles.openfreemap.org/fonts/Disha Bold/0-255.pbf'), 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Bold/0-255.pbf');
  const other = 'https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/0-255.pbf';
  assert.equal(lettersFrom(other), other);
});

test('on the globe names are quieter from far away, and as on the flat map close by', () => {
  for (const basemap of ['map', 'satellite']) {
    const flat = byId(buildStyle(base(), { basemap })), globe = byId(buildStyle(base(), { basemap, globe: true }));
    for (const id of QUIET_LABELS) {
      const color = globe[id].paint['text-color'];
      assert.equal(color[0], 'interpolate'); assert.match(color[4], /^rgba\(.*,0\.\d+\)$/, `${id}: see-through`);
      assert.equal(color.at(-1), flat[id].paint['text-color'], `${id}: the same close by`);
      assert.equal(globe[id].paint['text-halo-color'].at(-1), flat[id].paint['text-halo-color']);
    }
    assert.deepEqual(globe.road_name.paint, flat.road_name.paint, 'streets are left alone');
  }
});

test("India's border is ours, and the tiles' lines through Kashmir, Aksai Chin and Arunachal are left out", () => {
  const layers = (o) => byId(buildStyle(base(), o)), m = layers({});
  // below zoom 5 the tiles do not say whose border a line is, so none of theirs may show
  for (const id of ['boundary_2', 'boundary_disputed']) assert.equal(m[id].minzoom, 5, id);
  const land = JSON.stringify(m.boundary_2.filter);
  for (const pair of ['["IND","CHN"]', '["PAK","CHN"]']) assert.ok(land.includes(pair), pair);
  assert.ok(land.includes('["has","adm0_l"]'), 'nor the line of a far-away tile that stands in for a near one');
  assert.ok(JSON.stringify(m.boundary_disputed.filter).includes('"within"'));
  assert.equal(m['disha-border'].source, 'disha-borders');
  assert.equal(m['disha-border'].paint['line-color'], m.boundary_2.paint['line-color']);
  assert.ok(!('source-layer' in m['disha-border']));
  for (const name of ['Azad Kashmir', 'Gilgit-Baltistan']) assert.ok(JSON.stringify(m.label_state.filter).includes(name), name);
  assert.equal(layers({ basemap: 'satellite' })['disha-border'].layout.visibility, 'none', 'like the other borders');
});

test('our own names: all states and union territories, big cities first, each with its letters', () => {
  const read = (f) => JSON.parse(fs.readFileSync(new URL(`../world/${f}.json`, import.meta.url))).features.map((x) => ({ ...x.properties, at: x.geometry.coordinates }));
  const all = read('places'), cities = all.filter((x) => x.p), states = all.filter((x) => x.from);
  const own = buildStyle(base(), {}).layers.filter((l) => /^label_city_own/.test(l.id));
  for (const [name, own] of Object.entries({ Patna: 'पटना', Kolkata: 'কলকাতা', Chennai: 'சென்னை' })) assert.equal(cities.find((c) => c.en === name)?.own, own, name);
  for (const c of cities) { assert.equal(own.filter((l) => l.filter[2][2][1].includes(c.p)).length, 1, `${c.en}: importance ${c.p} is in one layer`); assert.ok(c.at[0] > 60 && c.at[0] < 100 && c.at[1] > 3 && c.at[1] < 38.5, `${c.en} is where the tiles' cities are left out`); }
  for (const name of ['Jammu and Kashmir', 'Ladakh', 'Arunachal Pradesh', 'Bihar', 'Tamil Nadu']) assert.ok(states.some((x) => x.en === name), name);
  assert.ok(!cities.some((c) => /Azad|Gilgit-B/.test(c.en)));
});

test('what travels with every tile is small: a long rule stops the map at every zoom level', () => {
  const size = (e) => (Array.isArray(e) ? (e[0] === 'literal' ? 1 : e.reduce((n, x) => n + size(x), 1)) : 1);
  const depends = (e) => /"(get|has|geometry-type|within)"/.test(JSON.stringify(e));
  for (const o of LOOKS) for (const l of buildStyle(base(), o).layers) {
    const carried = Object.values(l.paint || {}).filter((v) => Array.isArray(v) && depends(v)).reduce((n, v) => n + size(v), 0);
    assert.ok(carried < 330, `${l.id}: ${carried}`);
  }
});

test('roads: each kind is as wide as meant, and wider than nothing from its first zoom on', () => {
  const m = byId(buildStyle(base(), {})), stops = m.road.paint['line-width'].slice(3), edges = m.road_edge.paint['line-width'].slice(3);
  for (let i = 1; i < stops.length; i += 2) {
    const inside = stops[i][2][1], outside = edges[i][2][1];
    assert.equal(inside.length, 7);
    inside.forEach((w, k) => assert.ok(w > 0 && outside[k] > w, `zoom ${stops[i - 1]}, kind ${k}`));
  }
  assert.equal(m.road.paint['line-color'][1][2][1].length, 7);
});
