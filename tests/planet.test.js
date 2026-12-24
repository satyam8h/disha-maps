import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { axes, cameraFrom, zoomOf, reach, skyMatrix, swing, sunAt, along, sunrise, sunriseSpot, between3, northStar, EARTH_FADE, SPACE_FADE, PLANET_ID, PlanetLayer, Task } from '../js/planet.js';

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
  layer.onAdd({ on() {}, off() {}, triggerRepaint() {} }, {});
  layer.prerender({}, { defaultProjectionData: { projectionTransition: 1 } });
  layer.render({});
  assert.equal(layer.id, PLANET_ID);
  assert.equal(layer.covers, false, 'so the map under it is drawn');
  layer.setSun('now');
  layer.onRemove({}, { deleteTexture() {}, deleteProgram() {} }); // the old WebGL has no more than this
  new PlanetLayer().letGo(); // one that never got onto the map
});

test('work that fails is done again, less and less often, and at once when the internet is back', async () => {
  const heard = {}, { addEventListener, removeEventListener } = globalThis, { warn } = console, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.addEventListener = (event, does) => { heard[event] = does; };
  globalThis.removeEventListener = (event) => { delete heard[event]; };
  console.warn = () => {};
  try {
    let tries = 0, works = false;
    const at = [], task = new Task(async () => { tries++; at.push(performance.now()); await wait(1); if (!works) throw new Error('no internet'); }, 20, 80);
    task.start(); task.start();
    assert.equal(tries, 1, 'only once at a time');
    await wait(260);
    const gaps = at.slice(1).map((t, i) => t - at[i]);
    assert.ok(tries >= 3 && tries <= 6 && gaps[1] > gaps[0] + 10 && gaps.every((g) => g < 200), `${tries} tries, ${gaps.map(Math.round)} ms apart`);
    task.start();
    assert.equal(tries, at.length, 'asking for it does not shorten the wait');
    works = true; const before = tries;
    heard.online();
    assert.equal(tries, before + 1, 'the internet is back');
    await wait(120);
    assert.equal(tries, before + 1, 'and then it is done');
    works = false; task.start(); await wait(5); task.stop(); const last = tries; await wait(120); task.start();
    assert.equal(tries, last, 'stopped for good');
    assert.equal(heard.online, undefined);
  } finally { Object.assign(globalThis, { addEventListener, removeEventListener }); console.warn = warn; }
});

test('the formulas for the light leave nothing for the phone to guess', () => {
  const code = fs.readFileSync(new URL('../js/planet.js', import.meta.url), 'utf8');
  const steps = [...code.matchAll(/smoothstep\((-?[\d.]+),(-?[\d.]+),/g)].map(([, from, to]) => [+from, +to]);
  assert.ok(steps.length > 15);
  for (const [from, to] of steps) assert.ok(from < to, `smoothstep(${from},${to}) goes down: not every phone can do that`);
  // the power of a number below zero has no answer: each of these was looked at, and cannot fall below it
  const powers = [...code.matchAll(/\bpow\((?!max\(|2\.512,|f,|up,|L0,|c,|x,vec3|1\.-nv,|1\.-clamp\(|textureGrad\()(.{0,30})/g)].map((m) => m[1]);
  assert.deepEqual(powers, []);
  assert.match(code, /float nv=clamp\(/);
});

const angle = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) / DEG;

test('the light swings back to its best side, and never stays further behind than allowed', () => {
  const best = [0, 0, 1], away = (d) => [Math.sin(d * DEG), 0, Math.cos(d * DEG)];
  near(angle(swing(away(20), best, 0.25), best), 15, 1e-6, 'a quarter of the way');
  near(angle(swing(away(100), best, 0.01, 24), best), 24, 1e-6, 'pulled along');
  assert.equal(swing(away(0.01), best, 0.1), best, 'arrives');
  for (const d of [90, 179.99, 180]) near(Math.hypot(...swing(away(d), best, 0.3)), 1, 1e-9, `a direction, from ${d}`);
  let light = away(180); for (let i = 0; i < 400; i++) light = swing(light, best, 0.05, 24);
  assert.equal(light, best, 'also from straight across');
});

test('the place the stars trail from is a camera too: three directions at right angles', () => {
  const a = axes(20, 79, 0), b = axes(31, 60, 25), m = between3(a, b, 0.4);
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) near(m[i][0] * m[k][0] + m[i][1] * m[k][1] + m[i][2] * m[k][2], i === k ? 1 : 0, 1e-9, `${i}.${k}`);
  assert.ok(angle(m[2], a[2]) > 1 && angle(m[2], b[2]) > 1, 'between the two');
  between3(a, b, 1).flat().forEach((v, i) => near(v, b.flat()[i], 1e-9, 'all the way'));
});

test('Dhruv Tara stands over the North Pole, turns with the map, and is hidden behind Earth', () => {
  const at = (view) => { const cam = cameraFrom(engineMatrix({ lon: 79, radius: 160, ...view })); return northStar(cam, cam.focal * 412, [206, 420]); };
  const up = at({ lat: 20 });
  near(up.x, 206, 1e-6, 'north up: straight above'); assert.ok(up.y > 420 + 150, 'outside the globe');
  near(up.foot[0], 206, 1e-6, 'its line goes straight down'); assert.ok(up.foot[1] < up.y && up.foot[1] > 420 + 130, 'to the pole');
  const turned = at({ lat: 20, bearing: 90 });
  near(turned.y, 420, 1e-6, 'east up: at the side'); assert.ok(turned.x < 206 - 150, 'on the left, where north is');
  const south = at({ lat: -10 });
  assert.ok(south.foot[1] > 420 + 140 && south.foot[1] < south.y, 'the pole is out of sight: the line goes behind the edge');
  assert.equal(at({ lat: -60 }), null, 'from the far south');
});

test('the sunrise begins behind Earth, clears its edge, and ends in the best light without a jump', () => {
  const far = 8, spot = sunriseSpot(150, [206, 420], 412, 840), out = (k) => far * Math.hypot(...sunrise(k, spot, far).slice(0, 2));
  near(Math.hypot(...spot), 1, 1e-9, 'a direction'); assert.ok(spot[0] < 0 && spot[1] > 0, 'upper left');
  assert.ok(out(0) < 0.98 && sunrise(0, spot, far)[2] < 0, 'hidden at first'); assert.ok(out(0.3) > 1.0, 'then up');
  near(angle(sunrise(1, spot, far), [-0.64, 0.46, 0.62].map((v) => v / Math.hypot(0.64, 0.46, 0.62))), 0, 1e-4, 'the best light');
  for (let k = 0.01; k <= 1; k += 0.01) assert.ok(angle(sunrise(k - 0.01, spot, far), sunrise(k, spot, far)) < 4, `smooth at ${k}`);
  near(angle(along([1, 0, 0], [0, 1, 0], 0.5), [1, 0, 0]), 45, 1e-9, 'half way');
});

test('there is only a sunrise where the edge of Earth can be seen', () => {
  assert.ok(sunriseSpot(250, [206, 430], 412, 840)[0] > -0.72, 'a wide Earth: nearer the top');
  assert.equal(sunriseSpot(450, [206, 430], 412, 840), null, 'too close');
});

test('the real sun stands where it should', () => {
  const place = (t) => { const [x, y, z] = sunAt(t); return [Math.asin(y) / DEG, Math.atan2(x, z) / DEG]; };
  near(place(Date.UTC(2026, 11, 21, 21))[0], -23.44, 0.02, 'December: over the southern tropic');
  near(place(Date.UTC(2026, 5, 21, 9))[0], 23.44, 0.02, 'June: over the northern one');
  near(place(Date.UTC(2026, 2, 20, 14, 46))[0], 0, 0.03, 'March: over the equator');
  near(place(Date.UTC(2026, 10, 3, 12))[1], -4.11, 0.1, 'early in November it is 16 minutes ahead of the clock');
  near(place(Date.UTC(2026, 3, 15, 6, 30))[1], 82.5, 0.3, 'noon in India: over its time meridian');
  near(Math.hypot(...sunAt(Date.now())), 1, 1e-12, 'a direction');
});
