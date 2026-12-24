import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStyle, changeLayers, restHidden, labelAnchor, SEA_MAXZOOM } from '../js/mapstyle.js';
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

const LOOKS = [{}, { theme: 'dark' }, { basemap: 'satellite' }, { theme: 'dark', basemap: 'satellite' }, { lang: 'en' }, { lang: 'local', rail: true, traffic: true, hillshade: true, buildings3d: false }, { globe: true }];

test('layers that differ only in colour are drawn as one, by the same rules', () => {
  const b = base();
  const m = byId(buildStyle(b, {}));
  const of = (id) => b.layers.find((l) => l.id === id);
  const link = m.road_link;
  assert.equal(m.road_motorway_link, undefined);
  assert.deepEqual(link.filter, ['any', of('road_motorway_link').filter, ['all', ['>=', ['zoom'], 13], of('road_link').filter]], 'each still from its own zoom on');
  assert.equal(link.minzoom, 12);
  assert.deepEqual(link.paint['line-color'], ['case', of('road_motorway_link').filter, '#f7e6c4', '#ffffff']);
  assert.deepEqual(link.paint['line-width'], of('road_link').paint['line-width']);
  assert.equal(m.road_major_rail, undefined);
  assert.equal(m.road_transit_rail.paint['line-color'], '#b8b3a7', 'one colour needs no rule');
  assert.equal(m.landuse_school.layout['fill-sort-key'].at(-1), 4, 'overlapping areas keep their order');
  // different line ends show where lines are see-through, so these stay apart
  assert.ok(m.road_trunk_primary && m.road_motorway);
});

test('a group stays apart if its layers differ in more than colour, or one is missing', () => {
  const b = base();
  b.layers.find((l) => l.id === 'road_link').paint['line-width'] = 3;
  b.layers = b.layers.filter((l) => l.id !== 'bridge_major_rail');
  const m = byId(buildStyle(b, {}));
  assert.ok(m.road_link && m.road_motorway_link);
  assert.ok(m.bridge_transit_rail);
  assert.deepEqual(m.bridge_transit_rail.filter, b.layers.find((l) => l.id === 'bridge_transit_rail').filter);
});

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

test('light and dark use their own palettes', () => {
  const l = byId(buildStyle(base(), { theme: 'light' })), d = byId(buildStyle(base(), { theme: 'dark' }));
  assert.equal(l.background.paint['background-color'], '#efede8');
  assert.equal(d.background.paint['background-color'], '#16181c');
  assert.equal(l.water.paint['fill-color'], '#bfd7e6');
  assert.equal(d.water.paint['fill-color'], '#122431');
  assert.equal(l.road_motorway.paint['line-color'], '#f7e6c4');
  assert.equal(l.road_motorway_casing.paint['line-color'], '#c4a46a');
  assert.equal(l.bridge_secondary_tertiary.paint['line-color'], '#ffffff');
  assert.equal(l.tunnel_minor.paint['line-opacity'], 0.55);
  assert.ok(!JSON.stringify([l.landuse_school, d.landuse_school]).includes('#fde')); // the base style's own colours are gone
});

test('Liberty POIs and shaded relief are gone, ours are added in their place', () => {
  const s = buildStyle(base(), { theme: 'light' });
  const m = byId(s);
  for (const id of ['poi_r20', 'poi_r7', 'poi_r1', 'poi_transit', 'natural_earth', 'park_outline']) assert.equal(m[id], undefined, id);
  const ids = s.layers.map((l) => l.id);
  assert.deepEqual(ids.filter((i) => i.startsWith('disha-poi')), ['disha-poi-major', 'disha-poi', 'disha-poi-bus']);
  assert.ok(ids.indexOf('disha-poi-major') < ids.indexOf('highway-name-path'));
  // the icon expression covers every class in the table and falls back to a generic dot
  const expr = m['disha-poi'].layout['icon-image'];
  assert.equal(expr[0], 'match');
  assert.equal(expr[expr.length - 1], 'poi-generic-dot');
  const covered = new Set(expr.flatMap((x) => (Array.isArray(x) && x[0] !== 'get' ? x : [])));
  for (const cls of Object.keys(OMT_CLASS_TO_KIND)) assert.ok(covered.has(cls), cls);
});

test('poi image names are unique and match kinds', () => {
  const imgs = poiImages();
  assert.equal(new Set(imgs.map((i) => i.name)).size, imgs.length);
  for (const i of imgs) assert.ok(i.name.startsWith(`poi-${i.group}-${i.icon}`));
  for (const [cls, kind] of Object.entries(OMT_CLASS_TO_KIND)) assert.ok(KINDS[kind], `${cls} -> ${kind}`);
});

test('satellite hides the drawn map but keeps labels, imagery and main roads', () => {
  const m = byId(buildStyle(base(), { theme: 'light', basemap: 'satellite' }));
  assert.equal(m['disha-imagery'].layout.visibility, 'visible');
  assert.notEqual(m.water.layout.visibility, 'none', 'the sea gets a blue tint');
  assert.deepEqual(m.water.paint['fill-opacity'].slice(-2), [9.5, 0], 'only from far away');
  for (const id of ['disha-imagery', 'disha-world']) assert.ok(m[id].paint['raster-saturation'].at(-1) > m[id].paint['raster-saturation'][4], 'photos keep more of their own colours close by');
  assert.equal(m.building.layout.visibility, 'none');
  assert.equal(m['building-3d'].layout.visibility, 'none');
  assert.equal(m.road_minor.layout.visibility, 'none');
  assert.equal(m.road_motorway.layout.visibility, undefined);
  assert.equal(m.road_motorway.paint['line-color'], '#ffffff');
  assert.equal(m.label_city.paint['text-color'], '#ffffff');
  assert.equal(m['disha-hillshade'].layout.visibility, 'none');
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

test('label language options rewrite text-field only for name labels', () => {
  const en = byId(buildStyle(base(), { lang: 'en' }));
  assert.deepEqual(en.label_city.layout['text-field'][0], 'coalesce');
  assert.deepEqual(en.label_city.layout['text-field'][1], ['get', 'name_en']);
  assert.deepEqual(en['highway-shield-non-us'].layout['text-field'], ['to-string', ['get', 'ref']]);
  const both = byId(buildStyle(base(), { lang: 'both' }));
  assert.equal(both.label_city.layout['text-field'][0], 'concat');
});

test('labelAnchor finds the first label layer, below which overlays are inserted', () => {
  const s = buildStyle(base(), { rail: true });
  assert.equal(labelAnchor(s.layers), 'waterway_line_label');
  const ids = s.layers.map((l) => l.id);
  assert.deepEqual(ids.slice(ids.indexOf('waterway_line_label') - 2, ids.indexOf('waterway_line_label')), ['disha-rail', 'disha-traffic'], 'traffic lies on the roads, under the labels (and so under a route)');
});

test('the world from the app lies at the very bottom: a picture for satellite, the sea for the map', () => {
  for (const [basemap, shown, hidden] of [['satellite', 'disha-world', 'disha-sea'], ['map', 'disha-sea', 'disha-world']]) {
    const s = buildStyle(base(), { basemap });
    const m = byId(s);
    assert.deepEqual(s.layers.slice(0, 4).map((l) => l.id), ['background', 'disha-sea', 'disha-world', 'disha-imagery']);
    assert.equal(m[shown].layout.visibility, 'visible');
    assert.equal(m[hidden].layout.visibility, 'none');
  }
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

test('on the globe names are quieter from far away, and as on the flat map close by', () => {
  for (const basemap of ['map', 'satellite']) {
    const flat = byId(buildStyle(base(), { basemap })), globe = byId(buildStyle(base(), { basemap, globe: true }));
    for (const id of ['label_country_1', 'label_city', 'water_name_point_label']) {
      const color = globe[id].paint['text-color'];
      assert.equal(color[0], 'interpolate'); assert.match(color[4], /^rgba\(.*,0\.\d+\)$/, `${id}: see-through`);
      assert.equal(color.at(-1), flat[id].paint['text-color'], `${id}: the same close by`);
      assert.equal(globe[id].paint['text-halo-color'].at(-1), flat[id].paint['text-halo-color']);
    }
    assert.deepEqual(globe['highway-name-major']?.paint, flat['highway-name-major']?.paint, 'streets are left alone');
  }
});
