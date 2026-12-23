import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStyle, labelAnchor, SEA_MAXZOOM } from '../js/mapstyle.js';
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
  assert.notEqual(d.landuse_hospital.paint['fill-color'], '#fde'); // unknown colours get darkened
});

test('Liberty POIs and shaded relief are hidden, ours are added in their place', () => {
  const s = buildStyle(base(), { theme: 'light' });
  const m = byId(s);
  for (const id of ['poi_r20', 'poi_r7', 'poi_r1', 'poi_transit', 'natural_earth']) assert.equal(m[id].layout.visibility, 'none', id);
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
  assert.equal(m.water.layout.visibility, 'none');
  assert.equal(m.building.layout.visibility, 'none');
  assert.equal(m['building-3d'].layout.visibility, 'none');
  assert.equal(m.road_minor.layout.visibility, 'none');
  assert.equal(m.road_motorway.layout.visibility, undefined);
  assert.equal(m.road_motorway.paint['line-color'], '#ffffff');
  assert.equal(m.label_city.paint['text-color'], '#ffffff');
  assert.equal(m['disha-hillshade'].layout.visibility, 'none');
});

test('optional layers follow their flags', () => {
  const a = byId(buildStyle(base(), { hillshade: true, rail: true, buildings3d: false }));
  assert.equal(a['disha-hillshade'].layout.visibility, 'visible');
  assert.equal(a['disha-rail'].layout.visibility, 'visible');
  assert.equal(a['building-3d'].layout.visibility, 'none');
  const b = byId(buildStyle(base(), {}));
  assert.equal(b['disha-hillshade'].layout.visibility, 'none');
  assert.equal(b['disha-rail'].layout.visibility, 'none');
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
