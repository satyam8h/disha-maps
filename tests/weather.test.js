import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeWeather, aqiInfo, tempText, windText, parseWeather, parseAir, weatherUrl, airUrl, snap,
  fetchConditions, clearWeatherCache,
} from '../js/weather.js';

test('weather codes map to a label and an icon, day or night', () => {
  assert.deepEqual(describeWeather(0, true), { label: 'Sunny', icon: 'sun' });
  assert.deepEqual(describeWeather(0, false), { label: 'Clear', icon: 'moon' });
  assert.equal(describeWeather(2, true).icon, 'cloud-sun');
  assert.equal(describeWeather(2, false).icon, 'cloud-moon');
  assert.equal(describeWeather(3).icon, 'cloud');
  assert.equal(describeWeather(45).icon, 'fog');
  assert.equal(describeWeather(53).icon, 'drizzle');
  assert.equal(describeWeather(63).label, 'Rain');
  assert.equal(describeWeather(65).label, 'Heavy rain');
  assert.equal(describeWeather(75).icon, 'snow');
  assert.equal(describeWeather(81).icon, 'rain');
  assert.equal(describeWeather(95).icon, 'storm');
  assert.equal(describeWeather(97).label, 'Thunderstorm'); // some models report 97
  assert.equal(describeWeather(99).label, 'Thunderstorm, hail');
  // an unknown code never breaks the chip
  assert.equal(describeWeather(1234).icon, 'cloud');
  assert.equal(describeWeather(undefined).icon, 'cloud');
});

test('every icon the weather module can return exists in the icon set', async () => {
  const { ICONS } = await import('../js/ui/icons.js');
  for (const code of [0, 1, 2, 3, 45, 51, 61, 65, 71, 80, 82, 85, 95, 96]) {
    for (const day of [true, false]) assert.ok(ICONS[describeWeather(code, day).icon], `${code}/${day}`);
  }
  for (const n of ['wind', 'drop', 'thermo', 'cloud-sun']) assert.ok(ICONS[n], n);
});

test('AQI bands follow the US scale at their edges', () => {
  assert.equal(aqiInfo(0).id, 'good');
  assert.equal(aqiInfo(50).id, 'good');
  assert.equal(aqiInfo(51).id, 'moderate');
  assert.equal(aqiInfo(100).id, 'moderate');
  assert.equal(aqiInfo(101).id, 'sensitive');
  assert.equal(aqiInfo(150).id, 'sensitive');
  assert.equal(aqiInfo(151).id, 'unhealthy');
  assert.equal(aqiInfo(200).id, 'unhealthy');
  assert.equal(aqiInfo(201).id, 'very');
  assert.equal(aqiInfo(300).id, 'very');
  assert.equal(aqiInfo(301).id, 'hazardous');
  assert.equal(aqiInfo(512).id, 'hazardous');
  assert.equal(aqiInfo(92.4).value, 92);
  assert.match(aqiInfo(160).advice, /Everyone/);
  for (const bad of [null, undefined, NaN, -3, 'x']) assert.equal(aqiInfo(bad), null, String(bad));
});

test('temperature and wind follow the unit setting', () => {
  assert.equal(tempText(28.4, 'metric'), '28°');
  assert.equal(tempText(0, 'imperial'), '32°');
  assert.equal(tempText(37, 'imperial'), '99°');
  assert.equal(tempText(-4.6, 'metric'), '-5°');
  assert.equal(tempText(null), '');
  assert.equal(windText(18, 'metric'), '18 km/h');
  assert.equal(windText(16.1, 'imperial'), '10 mph');
  assert.equal(windText(undefined), '');
});

test('forecast and air answers are read defensively', () => {
  const w = parseWeather({
    current: { time: '2026-12-10T14:00', temperature_2m: 29.1, apparent_temperature: 31.2, relative_humidity_2m: 54, wind_speed_10m: 11, weather_code: 2, is_day: 1 },
    daily: { temperature_2m_max: [31], temperature_2m_min: [19], precipitation_probability_max: [10] },
  });
  assert.equal(w.temp, 29.1);
  assert.equal(w.label, 'Partly cloudy');
  assert.equal(w.icon, 'cloud-sun');
  assert.equal(w.high, 31);
  assert.equal(w.low, 19);
  assert.equal(w.rainChance, 10);
  // night
  assert.equal(parseWeather({ current: { temperature_2m: 20, weather_code: 0, is_day: 0 } }).icon, 'moon');
  // missing pieces come back as null instead of throwing
  const bare = parseWeather({ current: { temperature_2m: 20 } });
  assert.equal(bare.feels, null);
  assert.equal(bare.high, null);
  assert.equal(bare.rainChance, null);
  for (const bad of [null, {}, { current: {} }, { current: { temperature_2m: 'hot' } }, 'x']) assert.equal(parseWeather(bad), null);

  const a = parseAir({ current: { us_aqi: 163, pm2_5: 71.4, pm10: 120 } });
  assert.equal(a.value, 163);
  assert.equal(a.id, 'unhealthy');
  assert.equal(a.pm25, 71.4);
  assert.equal(parseAir({ current: { us_aqi: 40 } }).pm25, null);
  for (const bad of [null, {}, { current: { us_aqi: null } }, { current: { pm2_5: 4 } }]) assert.equal(parseAir(bad), null);
});

test('requests carry a location rounded to about 11 km, and nothing else about the person', () => {
  assert.equal(snap(12.9716), 13);
  assert.equal(snap(77.5946), 77.6);
  const u = new URL(weatherUrl(12.9716, 77.5946));
  assert.equal(u.host, 'api.open-meteo.com');
  assert.equal(u.searchParams.get('latitude'), '13');
  assert.equal(u.searchParams.get('longitude'), '77.6');
  assert.match(u.searchParams.get('current'), /temperature_2m/);
  const q = new URL(airUrl(12.9716, 77.5946));
  assert.equal(q.host, 'air-quality-api.open-meteo.com');
  assert.equal(q.searchParams.get('latitude'), '13');
  assert.match(q.searchParams.get('current'), /us_aqi/);
  // the exact coordinates never appear in either address
  assert.ok(!weatherUrl(12.9716, 77.5946).includes('12.97') && !airUrl(12.9716, 77.5946).includes('77.59'));
});

function mockFetch(handler) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const r = handler(String(url));
    return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body };
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

const WX = { current: { temperature_2m: 30, weather_code: 1, is_day: 1 } };
const AQ = { current: { us_aqi: 88, pm2_5: 30 } };

test('conditions are fetched once per area and cached', async () => {
  clearWeatherCache();
  const m = mockFetch((u) => ({ body: u.includes('air-quality') ? AQ : WX }));
  try {
    const a = await fetchConditions(12.97, 77.59);
    assert.equal(a.weather.temp, 30);
    assert.equal(a.air.value, 88);
    assert.equal(m.calls.length, 2);
    // a nearby point in the same 0.1 degree cell is served from the cache
    const b = await fetchConditions(12.99, 77.61);
    assert.equal(b, a);
    assert.equal(m.calls.length, 2);
    // a different cell asks again
    await fetchConditions(19.07, 72.87);
    assert.equal(m.calls.length, 4);
  } finally { m.restore(); }
});

test('one service down still shows the other; both down is an error', async () => {
  clearWeatherCache();
  let m = mockFetch((u) => (u.includes('air-quality') ? { ok: false, status: 500, body: {} } : { body: WX }));
  try {
    const r = await fetchConditions(28.6, 77.2);
    assert.equal(r.weather.temp, 30);
    assert.equal(r.air, null);
  } finally { m.restore(); }

  clearWeatherCache();
  m = mockFetch((u) => (u.includes('air-quality') ? { body: AQ } : { ok: false, status: 503, body: {} }));
  try {
    const r = await fetchConditions(22.5, 88.3);
    assert.equal(r.weather, null);
    assert.equal(r.air.value, 88);
  } finally { m.restore(); }

  clearWeatherCache();
  m = mockFetch(() => ({ ok: false, status: 500, body: {} }));
  try {
    await assert.rejects(() => fetchConditions(13.0, 80.2));
    // a failure is not cached: the next try goes out again
    const before = m.calls.length;
    await assert.rejects(() => fetchConditions(13.0, 80.2));
    assert.ok(m.calls.length > before);
  } finally { m.restore(); }

  await assert.rejects(() => fetchConditions(NaN, 10), /No location/);
});

test('an aborted lookup rejects as an abort, not as missing data', async () => {
  clearWeatherCache();
  const m = mockFetch(() => ({ body: WX }));
  try {
    const ctl = new AbortController();
    ctl.abort();
    await assert.rejects(() => fetchConditions(15.3, 74.1, { signal: ctl.signal }), (e) => e.name === 'AbortError');
    assert.equal(m.calls.length, 0);
  } finally { m.restore(); }
});
