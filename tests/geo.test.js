import test from 'node:test';
import assert from 'node:assert/strict';
import { haversine, bearing, destination, encodePolyline, decodePolyline, cumulative, snapToRoute, pointAlong, sliceLine, angleDiff, lerpAngle, niceLength, metersPerPixel, circlePolygon, bboxOf } from '../js/geo.js';

const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} not within ${tol} of ${b}`);

test('haversine: one degree of latitude is about 111.2 km', () => {
  near(haversine(0, 0, 1, 0), 111195, 100);
  assert.equal(haversine(28.6, 77.2, 28.6, 77.2), 0);
});

test('bearing: cardinal directions', () => {
  near(bearing(0, 0, 1, 0), 0, 0.01);
  near(bearing(0, 0, 0, 1), 90, 0.01);
  near(bearing(1, 0, 0, 0), 180, 0.01);
  near(bearing(0, 1, 0, 0), 270, 0.01);
});

test('destination goes where bearing says', () => {
  const p = destination(10, 20, 90, 1000);
  near(haversine(10, 20, p.lat, p.lon), 1000, 0.5);
  near(bearing(10, 20, p.lat, p.lon), 90, 0.1);
});

test('angle helpers wrap correctly', () => {
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), -20);
  assert.equal(angleDiff(0, 180), 180);
  near(lerpAngle(350, 10, 0.5), 0, 1e-9);
});

test('polyline round trip at precision 6 and 5', () => {
  const pts = [[77.209, 28.6139], [77.2152, 28.6141], [77.2301, 28.6232], [-122.084, 37.4219]];
  for (const prec of [6, 5]) {
    const back = decodePolyline(encodePolyline(pts, prec), prec);
    assert.equal(back.length, pts.length);
    back.forEach((p, i) => { near(p[0], pts[i][0], 10 ** -prec); near(p[1], pts[i][1], 10 ** -prec); });
  }
});

test('decodePolyline matches the documented Google example (precision 5)', () => {
  const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
  assert.deepEqual(pts.map(([lon, lat]) => [lat, lon]), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

const line = [[77.0, 28.0], [77.01, 28.0], [77.01, 28.01], [77.02, 28.01]];

test('cumulative, pointAlong and sliceLine agree', () => {
  const cum = cumulative(line);
  const total = cum[cum.length - 1];
  near(total, haversine(28, 77, 28, 77.01) * 2 + haversine(28, 77.01, 28.01, 77.01), 1);
  const mid = pointAlong(line, cum, cum[1] + 10);
  assert.equal(mid.idx, 1);
  near(haversine(28, 77.01, mid.coord[1], mid.coord[0]), 10, 0.1);
  const slice = sliceLine(line, cum, cum[1] - 50, cum[2] + 50);
  near(haversine(slice[0][1], slice[0][0], 28, 77.01), 50, 0.5);
  assert.equal(slice.length, 4);
});

test('snapToRoute finds the closest segment and along-distance', () => {
  const cum = cumulative(line);
  const s = snapToRoute(line, cum, 28.005, 77.0105); // east of the vertical segment
  assert.equal(s.idx, 1);
  near(s.dist, haversine(28.005, 77.0105, 28.005, 77.01), 2);
  near(s.along, cum[1] + haversine(28, 77.01, 28.005, 77.01), 2);
  // limiting the window changes the answer
  const w = snapToRoute(line, cum, 28.005, 77.0105, 0, 1);
  assert.equal(w.idx, 0);
});

test('niceLength and metersPerPixel', () => {
  assert.equal(niceLength(730), 500);
  assert.equal(niceLength(1900), 1000);
  assert.equal(niceLength(2500), 2000);
  near(metersPerPixel(0, 0), 78271.5, 1);
  near(metersPerPixel(60, 10), metersPerPixel(0, 10) / 2, 1e-6);
});

test('circlePolygon is closed and round', () => {
  const ring = circlePolygon(28, 77, 100, 24);
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  ring.forEach(([lon, lat]) => near(haversine(28, 77, lat, lon), 100, 0.5));
  assert.deepEqual(bboxOf([[1, 2], [3, 4], [-1, 0]]), [-1, 0, 3, 4]);
});

import { fitCamera } from '../js/geo.js';

test('fitCamera: a known box fits its viewport and is centred', () => {
  const bbox = [77.5, 12.9, 77.7, 13.1];
  const { center, zoom } = fitCamera(bbox, { width: 800, height: 600 });
  assert.ok(Math.abs(center[0] - 77.6) < 1e-6);
  assert.ok(center[1] > 12.99 && center[1] < 13.01);   // mercator centre sits a hair off the lat midpoint
  // at this zoom 0.2 degrees of longitude is 800 * (0.2/360) * ... pixels: wide side should just fit
  const worldPx = 512 * Math.pow(2, zoom);
  const widthPx = (0.2 / 360) * worldPx;
  assert.ok(widthPx <= 800 + 0.5 && widthPx > 800 * 0.5);
});

test('fitCamera: padding shrinks the area, so the zoom drops', () => {
  const bbox = [10, 10, 11, 11];
  const free = fitCamera(bbox, { width: 800, height: 800 });
  const padded = fitCamera(bbox, { width: 800, height: 800, padding: { top: 100, bottom: 300, left: 50, right: 50 } });
  assert.ok(padded.zoom < free.zoom);
  // exactly: the limiting side loses (100+300)=400 of 800 px, which is one zoom level
  assert.ok(Math.abs((free.zoom - padded.zoom) - 1) < 0.01);
});

test('fitCamera: respects maxZoom and tiny boxes', () => {
  const r = fitCamera([77.59, 12.97, 77.5900001, 12.9700001], { width: 400, height: 400, maxZoom: 17 });
  assert.equal(r.zoom, 17);
});

test('fitCamera: a rotated map needs more room for a diagonal box', () => {
  const bbox = [0, 0, 1, 1];
  const flat = fitCamera(bbox, { width: 600, height: 600, bearing: 0 });
  const turned = fitCamera(bbox, { width: 600, height: 600, bearing: 45 });
  assert.ok(turned.zoom < flat.zoom - 0.3);
  assert.ok(Math.abs(turned.center[0] - 0.5) < 1e-6);
});
