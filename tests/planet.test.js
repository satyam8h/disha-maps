import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { axes, cameraFrom, zoomOf, reach, skyMatrix, EARTH_FADE, SPACE_FADE, PLANET_ID, PlanetLayer } from '../js/planet.js';

const DEG = Math.PI / 180;
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, not ${b}`);

// The engine's matrix for the globe, made the way MapLibre makes it (createVerticalPerspectiveProjectedCamera).
const times = (a, b) => [...Array(16).keys()].map((i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k], 0));
const move = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const rotX = (a) => [1, 0, 0, 0, 0, Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1];
const rotY = (a) => [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, 0, 0, 1];
const rotZ = (a) => [Math.cos(a), Math.sin(a), 0, 0, -Math.sin(a), Math.cos(a), 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const size = (s) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1];
function engineMatrix({ lat, lon, bearing = 0, pitch = 0, radius, width = 412, height = 840, offset = [0, 0] }) {
  const lens = 1.5 * height, n = 10, f = 1e5;
  const lensMatrix = [lens / (width / 2), 0, 0, 0, 0, lens / (height / 2), 0, 0, -offset[0] * 2 / width, offset[1] * 2 / height, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0];
  return [move(0, 0, -lens), rotX(-pitch * DEG), rotZ(bearing * DEG), move(0, 0, -radius), rotX(lat * DEG), rotY(-lon * DEG), size(radius)].reduce(times, lensMatrix);
}

test('the camera read back from the engine is the one that made the matrix', () => {
  const cam = cameraFrom(engineMatrix({ lat: 19, lon: 79, bearing: 33, radius: 200, offset: [12, -60] }));
  near(cam.radius, 200, 1e-6, 'radius');
  near(cam.focal * 412, 1.5 * 840, 1e-6, 'lens');
  near(cam.at[0], 0, 1e-9, 'straight above, x'); near(cam.at[1], 0, 1e-9, 'straight above, y');
  near(cam.at[2], 1 + 1.5 * 840 / 200, 1e-9, 'height');
  near(cam.middle[0], 0.5 + 12 / 412, 1e-9, 'moved right by padding'); near(cam.middle[1], 0.5 + 60 / 840, 1e-9, 'moved up by padding');
  cam.axes.flat().forEach((v, i) => near(v, axes(19, 79, 33).flat()[i], 1e-9, `axis ${i}`));
});

test('a place on the ground is drawn where the engine puts it, also on a tilted map', () => {
  for (const view of [{ lat: 22, lon: 79, radius: 180 }, { lat: -40, lon: 170, bearing: 120, radius: 900 }, { lat: 28, lon: 77, bearing: 30, pitch: 70, radius: 20000, offset: [0, 90] }]) {
    const m = engineMatrix(view), cam = cameraFrom(m);
    for (const [dLat, dLon] of [[0, 0], [0.5, -0.3], [-0.2, 0.4]]) {
      const w = axes(view.lat + dLat, view.lon + dLon, 0)[2]; // straight up from that place
      const clip = [0, 1, 3].map((r) => m[r] * w[0] + m[4 + r] * w[1] + m[8 + r] * w[2] + m[12 + r]);
      const p = cam.axes.map((a, i) => a[0] * w[0] + a[1] * w[1] + a[2] * w[2] - cam.at[i]);
      near(cam.middle[0] * 412 + p[0] / -p[2] * cam.focal * 412, (clip[0] / clip[2] + 1) / 2 * 412, 1e-5, 'x');
      near(cam.middle[1] * 840 + p[1] / -p[2] * cam.focal * 412, (clip[1] / clip[2] + 1) / 2 * 840, 1e-5, 'y');
    }
  }
});

test('the sky is only drawn while the edge of the globe can be seen', () => {
  const at = (view) => reach(cameraFrom(engineMatrix({ lat: 22, lon: 79, ...view })), 412, 840);
  assert.ok(at({ radius: 180 }) > 1, 'whole globe');
  assert.ok(at({ radius: 5000 }) < 0.75, 'close in, straight down');
  assert.ok(at({ radius: 5000, pitch: 75 }) > 1, 'close in, but looking at the horizon');
});

test('Earth has faded into the map before the globe is flattened, and space with it', () => {
  near(zoomOf(512 / (2 * Math.PI)), 0, 1e-12, 'zoom 0'); near(zoomOf(512 * 8 / (2 * Math.PI)), 3, 1e-12, 'zoom 3');
  assert.ok(EARTH_FADE[0] < EARTH_FADE[1] && EARTH_FADE[1] < SPACE_FADE[0] && SPACE_FADE[1] <= 11, 'MapLibre flattens the globe from zoom 11');
});

test('the stars are the real ones: the Pole Star stands over the North Pole, and the sky turns once a day', () => {
  const world = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t = Date.UTC(2026, 11, 24);
  const see = (m, d) => [0, 1, 2].map((r) => m[r] * d[0] + m[3 + r] * d[1] + m[6 + r] * d[2]);
  near(see(skyMatrix(world, t), [0, 0, 1])[1], 1, 1e-9, 'celestial pole');
  // At noon in Greenwich on the March equinox the sun is at right ascension 0, above the prime meridian (z).
  assert.ok(see(skyMatrix(world, Date.UTC(2026, 2, 20, 12)), [1, 0, 0])[2] > 0.99, 'sun over Greenwich');
  const star = see(skyMatrix(world, t), [1, 0, 0]), later = see(skyMatrix(world, t + 86164090.5), [1, 0, 0]);
  star.forEach((v, i) => near(later[i], v, 1e-4, 'one turn'));
});

test('the planet has the pictures it asks for, and they are not part of what every phone downloads', () => {
  const file = (f) => fs.statSync(new URL(`../globe/${f}`, import.meta.url)).size;
  const first = ['stars.bin', 'milkyway.webp', ...['day', 'clouds', 'lights', 'relief'].map((n) => `${n}-small.webp`)].reduce((n, f) => n + file(f), 0);
  assert.ok(first < 200 * 1024, `the first picture of the planet takes ${Math.round(first / 1024)} KB`);
  assert.ok(['day', 'clouds', 'lights', 'relief'].reduce((n, f) => n + file(`${f}.webp`), 0) < 2.5 * 1024 * 1024);
  assert.equal(file('stars.bin') % 6, 0, 'six bytes a star');
  assert.doesNotMatch(fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8').match(/const APP_FILES = (\[[\s\S]*?\]);/)[1], /globe\//);
});

test('a phone without WebGL 2 gets no planet and no error', () => {
  const layer = new PlanetLayer({ earth: true });
  layer.onAdd({ on() {}, triggerRepaint() {} }, {});
  layer.prerender({}, { defaultProjectionData: { projectionTransition: 1 } });
  layer.render({});
  assert.equal(layer.id, PLANET_ID);
  assert.equal(layer.covers, false, 'so the map under it is drawn');
});
