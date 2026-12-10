// Weather and air quality for the map. Data comes from Open-Meteo, which needs no account or key.
// Everything here is plain functions so it can be tested without a browser.
//
// Privacy: the coordinates are snapped to a 0.1 degree grid (about 11 km) before they leave the
// device. That is no loss of accuracy (the weather and air models run on a grid about that coarse)
// and it means the service never learns exactly where the map is pointed.

import { CONFIG } from './config.js';
import { Cache, getJSON, limiter } from './net.js';
import { t, tx } from './i18n.js';

const CACHE = new Cache(40, 15 * 60 * 1000);

/** Snap a coordinate to the 0.1 degree grid. */
export const snap = (n) => Math.round(n * 10) / 10;

/** WMO weather code to a short label and one of our icon names. */
export function describeWeather(code, isDay = true) {
  const day = isDay !== false && isDay !== 0;
  const c = Number(code);
  if (c === 0) return { label: day ? t('Sunny') : tx('weather', 'Clear'), icon: day ? 'sun' : 'moon' };
  if (c === 1) return { label: day ? t('Mostly sunny') : t('Mostly clear'), icon: day ? 'sun' : 'moon' };
  if (c === 2) return { label: t('Partly cloudy'), icon: day ? 'cloud-sun' : 'cloud-moon' };
  if (c === 3) return { label: t('Cloudy'), icon: 'cloud' };
  if (c === 45 || c === 48) return { label: t('Fog'), icon: 'fog' };
  if (c >= 51 && c <= 57) return { label: t('Drizzle'), icon: 'drizzle' };
  if (c === 61 || c === 63 || c === 66) return { label: c === 61 ? t('Light rain') : t('Rain'), icon: 'rain' };
  if (c === 65 || c === 67) return { label: t('Heavy rain'), icon: 'rain' };
  if (c >= 71 && c <= 77) return { label: t('Snow'), icon: 'snow' };
  if (c === 80 || c === 81) return { label: t('Rain showers'), icon: 'rain' };
  if (c === 82) return { label: t('Heavy showers'), icon: 'rain' };
  if (c === 85 || c === 86) return { label: t('Snow showers'), icon: 'snow' };
  if (c === 95 || c === 97) return { label: t('Thunderstorm'), icon: 'storm' };
  if (c === 96 || c === 99) return { label: t('Thunderstorm, hail'), icon: 'storm' };
  return { label: t('Cloudy'), icon: 'cloud' };
}

const AQI_BANDS = [
  { max: 50, id: 'good', label: 'Good', color: '#1a9e55', advice: 'Air quality is good. A fine time to be outside.' },
  { max: 100, id: 'moderate', label: 'Moderate', color: '#d89a00', advice: 'Acceptable for most people. Unusually sensitive people may want to take it easier outdoors.' },
  { max: 150, id: 'sensitive', label: 'Unhealthy for sensitive groups', color: '#ef7d00', advice: 'Children, older adults and people with asthma or heart or lung conditions should cut back on long outdoor exertion.' },
  { max: 200, id: 'unhealthy', label: 'Unhealthy', color: '#e03b3b', advice: 'Everyone may start to feel effects. Keep outdoor exercise short, and consider a mask outside.' },
  { max: 300, id: 'very', label: 'Very unhealthy', color: '#8f3fb8', advice: 'Avoid outdoor exertion. Keep windows closed and use a mask outside.' },
  { max: Infinity, id: 'hazardous', label: 'Hazardous', color: '#7e0023', advice: 'Stay indoors if you can. Outdoor air is dangerous for everyone.' },
];

/** US AQI value to its band (the scale the service reports). Null for a missing number. */
export function aqiInfo(aqi) {
  const v = Number(aqi);
  if (aqi === null || aqi === undefined || !Number.isFinite(v) || v < 0) return null;
  const band = AQI_BANDS.find((b) => v <= b.max);
  return { value: Math.round(v), id: band.id, label: t(band.label), color: band.color, advice: t(band.advice) };
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Temperature in the chosen units, "28°". Null when unknown. */
export function tempText(celsius, units = 'metric') {
  const c = num(celsius);
  if (c === null) return '';
  const v = units === 'imperial' ? c * 9 / 5 + 32 : c;
  return `${Math.round(v)}°`;
}

/** Wind speed in km/h converted to the chosen units. */
export function windText(kmh, units = 'metric') {
  const v = num(kmh);
  if (v === null) return '';
  return units === 'imperial' ? t('{n} mph', { n: Math.round(v * 0.621371) }) : t('{n} km/h', { n: Math.round(v) });
}

/** Turn an Open-Meteo forecast response into the few fields the app shows. */
export function parseWeather(json) {
  const cur = json?.current;
  if (!cur || num(cur.temperature_2m) === null) return null;
  const day = json.daily || {};
  const code = num(cur.weather_code) ?? 3;
  const isDay = cur.is_day === 0 ? false : true;
  const d = describeWeather(code, isDay);
  return {
    temp: cur.temperature_2m,
    feels: num(cur.apparent_temperature),
    humidity: num(cur.relative_humidity_2m),
    wind: num(cur.wind_speed_10m),
    code,
    isDay,
    label: d.label,
    icon: d.icon,
    high: num(day.temperature_2m_max?.[0]),
    low: num(day.temperature_2m_min?.[0]),
    rainChance: num(day.precipitation_probability_max?.[0]),
    time: typeof cur.time === 'string' ? cur.time : null,
  };
}

/** Turn an Open-Meteo air-quality response into the air quality we show. */
export function parseAir(json) {
  const cur = json?.current;
  const info = aqiInfo(cur?.us_aqi);
  if (!info) return null;
  return { ...info, pm25: num(cur.pm2_5), pm10: num(cur.pm10) };
}

export function weatherUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: String(snap(lat)),
    longitude: String(snap(lon)),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    forecast_days: '1',
    timezone: 'auto',
  });
  return `${CONFIG.weather.forecast}?${q}`;
}

export function airUrl(lat, lon) {
  const q = new URLSearchParams({
    latitude: String(snap(lat)),
    longitude: String(snap(lon)),
    current: 'us_aqi,pm2_5,pm10',
    timezone: 'auto',
  });
  return `${CONFIG.weather.air}?${q}`;
}

/**
 * Weather and air quality for a spot. Either half can be missing when only one service answers;
 * it only throws when neither did. Results are kept for 15 minutes per 0.1 degree cell.
 */
export async function fetchConditions(lat, lon, { signal } = {}) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('No location');
  const key = `${snap(lat).toFixed(1)},${snap(lon).toFixed(1)}`;
  const hit = CACHE.get(key);
  if (hit) return hit;
  const gate = limiter('weather', CONFIG.throttle.weather);
  const [w, a] = await Promise.allSettled([
    gate.run(() => getJSON(weatherUrl(lat, lon), { signal, timeout: 9000 }), signal),
    gate.run(() => getJSON(airUrl(lat, lon), { signal, timeout: 9000 }), signal),
  ]);
  if (signal?.aborted) { const e = new Error('Aborted'); e.name = 'AbortError'; throw e; }
  const weather = w.status === 'fulfilled' ? parseWeather(w.value) : null;
  const air = a.status === 'fulfilled' ? parseAir(a.value) : null;
  if (!weather && !air) throw (w.status === 'rejected' ? w.reason : a.reason) || new Error('No weather data');
  return CACHE.set(key, { weather, air, at: Date.now(), lat: snap(lat), lon: snap(lon) });
}

/** Forget cached conditions (used by tests). */
export function clearWeatherCache() { CACHE.map.clear(); }
