// Device position and compass. Wraps navigator.geolocation so the rest of the app deals with one
// small object: Locator. A fix is { lat, lon, accuracy, speed, heading, ts } with null for unknowns.

import { Emitter } from './ui/dom.js';

export function normalizeFix(pos) {
  const c = pos.coords;
  return {
    lat: c.latitude, lon: c.longitude,
    accuracy: Number.isFinite(c.accuracy) ? c.accuracy : null,
    speed: Number.isFinite(c.speed) ? c.speed : null,
    heading: Number.isFinite(c.heading) ? c.heading : null,
    altitude: Number.isFinite(c.altitude) ? c.altitude : null,
    ts: pos.timestamp || Date.now(),
  };
}

/** Compass heading (degrees clockwise from north) the back of the device points to. W3C formula. */
export function compassHeading(alpha, beta, gamma) {
  const rad = Math.PI / 180;
  const x = (beta || 0) * rad, y = (gamma || 0) * rad, z = (alpha || 0) * rad;
  const cY = Math.cos(y), cZ = Math.cos(z), sX = Math.sin(x), sY = Math.sin(y), sZ = Math.sin(z);
  const vx = -cZ * sY - sZ * sX * cY;
  const vy = -sZ * sY + cZ * sX * cY;
  let heading = Math.atan(vx / vy);
  if (vy < 0) heading += Math.PI; else if (vx < 0) heading += 2 * Math.PI;
  return (heading / rad + 360) % 360;
}

/** Heading from a DeviceOrientationEvent, or null when it cannot be trusted. */
export function headingFromOrientation(e) {
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) return e.webkitCompassHeading;
  if (e.alpha === null || e.alpha === undefined) return null;
  if (e.absolute === false) return null; // relative to an arbitrary start, useless for compass
  const beta = e.beta ?? 0;
  if (Math.abs(beta) < 25) return (360 - e.alpha + 360) % 360; // lying flat: the top edge points where alpha says
  const hd = compassHeading(e.alpha, e.beta, e.gamma);
  return Number.isFinite(hd) ? hd : null;
}

export class Locator extends Emitter {
  constructor() {
    super();
    this.state = 'idle'; // idle | asking | on | denied | unavailable
    this.last = null;
    this.watchId = null;
    this.high = false;
    this.compass = null; // latest compass heading
    this._compassOn = false;
  }

  get supported() { return typeof navigator !== 'undefined' && 'geolocation' in navigator; }
  get fresh() { return this.last && Date.now() - this.last.ts < 20000; }

  _setState(s) { if (s !== this.state) { this.state = s; this.emit('state', s); } }

  _onPos(pos) {
    const fix = normalizeFix(pos);
    this.last = fix;
    this._setState('on');
    this.emit('fix', fix);
  }

  /**
   * A fix handed over by the Android app while the screen is off. The browser pauses its own
   * geolocation for a hidden page, so the app reads the GPS itself and pushes each reading here.
   * Out-of-order or malformed readings are ignored.
   */
  ingest(raw) {
    if (!raw || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lon) || Math.abs(raw.lat) > 90 || Math.abs(raw.lon) > 180) return false;
    const num = (v) => (Number.isFinite(v) ? v : null);
    const fix = { lat: raw.lat, lon: raw.lon, accuracy: num(raw.accuracy), speed: num(raw.speed), heading: num(raw.heading), altitude: null, ts: Number.isFinite(raw.ts) ? raw.ts : Date.now() };
    if (this.last && fix.ts < this.last.ts) return false;
    this.last = fix;
    this._setState('on');
    this.emit('fix', fix);
    return true;
  }

  _onErr(err) {
    if (err && err.code === 1) this._setState('denied');
    else if (this.state !== 'on') this._setState('unavailable');
    this.emit('error', err);
  }

  /** Start (or upgrade) continuous tracking. */
  watch({ high = false } = {}) {
    if (!this.supported) { this._setState('unavailable'); return false; }
    if (this.watchId !== null && this.high === high) return true;
    this.unwatch();
    this.high = high;
    if (this.state === 'idle') this._setState('asking');
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this._onPos(p), (e) => this._onErr(e),
      { enableHighAccuracy: high, maximumAge: high ? 0 : 5000, timeout: high ? 20000 : 30000 },
    );
    return true;
  }

  unwatch() {
    if (this.watchId !== null) { navigator.geolocation.clearWatch(this.watchId); this.watchId = null; }
  }

  /** One position, quickly: the last good fix if it's recent, else ask the device. */
  once({ maxAgeMs = 15000, timeout = 12000 } = {}) {
    if (this.last && Date.now() - this.last.ts < maxAgeMs) return Promise.resolve(this.last);
    return new Promise((resolve, reject) => {
      if (!this.supported) { this._setState('unavailable'); reject(new Error('Location is not available on this device.')); return; }
      if (this.state === 'idle') this._setState('asking');
      navigator.geolocation.getCurrentPosition(
        (p) => { this._onPos(p); resolve(this.last); },
        (e) => { this._onErr(e); reject(e); },
        { enableHighAccuracy: true, maximumAge: maxAgeMs, timeout },
      );
    });
  }

  /** Needs a user gesture on iOS (permission prompt). Returns true when readings are coming. */
  async startCompass() {
    if (this._compassOn || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return this._compassOn;
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== 'granted') return false;
      }
    } catch { return false; }
    this._onOrient = (e) => {
      const hd = headingFromOrientation(e);
      if (hd === null) return;
      this.compass = hd;
      this.emit('compass', hd);
    };
    this._orientEvent = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(this._orientEvent, this._onOrient, true);
    this._compassOn = true;
    return true;
  }

  stopCompass() {
    if (!this._compassOn) return;
    window.removeEventListener(this._orientEvent, this._onOrient, true);
    this._compassOn = false;
    this.compass = null;
  }
}
