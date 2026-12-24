// Scratch: reads whole layers with geometry out of a vector tile.
const utf8 = new TextDecoder();
class R { constructor(b, p = 0, e = b.length) { this.b = b; this.p = p; this.e = e; }
  v() { let v = 0, m = 1, x; do { x = this.b[this.p++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v; }
  sub() { const n = this.v(), r = new R(this.b, this.p, this.p + n); this.p += n; return r; }
  s() { const r = this.sub(); return utf8.decode(r.b.subarray(r.p, r.e)); }
  skip(t) { if (t === 0) this.v(); else if (t === 1) this.p += 8; else if (t === 2) { const n = this.v(); this.p += n; } else if (t === 5) this.p += 4; else throw Error('bad'); }
}
const zz = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
function val(r) { const dv = new DataView(r.b.buffer, r.b.byteOffset); let o = null; while (r.p < r.e) { const t = r.v(), n = t >> 3; if (n === 1) o = r.s(); else if (n === 2) { o = dv.getFloat32(r.p, true); r.p += 4; } else if (n === 3) { o = dv.getFloat64(r.p, true); r.p += 8; } else if (n === 6) o = zz(r.v()); else if (n === 7) o = !!r.v(); else if (n === 4 || n === 5) o = r.v(); else r.skip(t & 7); } return o; }
export function layer(buf, want) {
  const r = new R(buf);
  while (r.p < r.e) { const t = r.v(); if (t >> 3 !== 3) { r.skip(t & 7); continue; } const L = r.sub(); const save = L.p; let name = '';
    while (L.p < L.e) { const q = L.v(); if (q >> 3 === 1) { name = L.s(); break; } L.skip(q & 7); }
    if (name !== want) continue; L.p = save; const keys = [], vals = [], fs = []; let extent = 4096;
    while (L.p < L.e) { const q = L.v(), n = q >> 3; if (n === 2) fs.push(L.sub()); else if (n === 3) keys.push(L.s()); else if (n === 4) vals.push(val(L.sub())); else if (n === 5) extent = L.v(); else L.skip(q & 7); }
    return { extent, features: fs.map((f) => { const o = { id: 0, type: 0, tags: {}, lines: [] }; while (f.p < f.e) { const q = f.v(), n = q >> 3; if (n === 1) o.id = f.v(); else if (n === 2) { const p = f.sub(); while (p.p < p.e) { const k = keys[p.v()]; o.tags[k] = vals[p.v()]; } } else if (n === 3) o.type = f.v(); else if (n === 4) { const p = f.sub(); let x = 0, y = 0, cur = null; while (p.p < p.e) { const c = p.v(), id = c & 7, k = c >> 3; if (id === 7) { if (cur) cur.push(cur[0]); continue; } for (let i = 0; i < k; i++) { x += zz(p.v()); y += zz(p.v()); if (id === 1) { cur = [[x, y]]; o.lines.push(cur); } else cur.push([x, y]); } } } else f.skip(q & 7); } return o; }) };
  }
  return { extent: 4096, features: [] };
}
