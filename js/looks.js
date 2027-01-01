// The colours of Disha's map: three complete looks, each for day and night. CONFIG.look (js/config.js) says which
// one the app has. Every colour is written as lightness, strength and hue (L, C, h), because that is what makes
// colours belong together: the ground stays within a few steps of lightness, and only names are dark.
// What is drawn with them, and how, is in js/mapstyle.js.

// ---- colour ----
export function lch(L, C, h, a = 1) {
  const r = h * Math.PI / 180, fy = (L + 16) / 116, fx = fy + C * Math.cos(r) / 500, fz = fy - C * Math.sin(r) / 200;
  const g = (t) => (t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29));
  const X = 0.95047 * g(fx), Y = g(fy), Z = 1.08883 * g(fz);
  const rgb = [3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z]
    .map((v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))));
  return a < 1 ? `rgba(${rgb.join(',')},${a})` : `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
/** A colour of a look, as the map wants it. */
export const ink = (v, a) => lch(v[0], v[1], v[2], a ?? v[3] ?? 1);

// ---- the looks ----
export const LOOKS = {
  // Dharti (earth): natural and warm. Leaf greens, ivory plains, a clear calm sea.
  dharti: {
    light: {
      dry: [95.3, 9.5, 88], ground: [[94.6, 11.5, 97], [93.8, 14.5, 106], [92.9, 18, 113], [91.8, 21.5, 118], [90.6, 24.5, 122]],
      trees: [[89.2, 26, 127], [86.5, 29.5, 131]], snow: [[96.4, 2.2, 235], [98.8, 0.8, 235]], town: [95.6, 3.8, 80], town2: [94.9, 3.9, 82],
      water: [83.6, 21, 233], deep: [66, 34, 250], deepAmount: 0.42,
      shade: [38, 17, 268], shadeAmount: 0.36, light: [98, 10, 106], lightAmount: 0.62,
      park: [88.4, 28, 128], grass: [90.5, 23, 124], sand: [94.6, 13, 92], grave: [90, 14, 128], pitch: [87.5, 27, 133], school: [93.8, 9, 88], hospital: [93.2, 7, 20], industry: [92.9, 3.2, 300], airport: [91.5, 4.5, 285], runway: [96.5, 1.5, 285], rail: [74, 3, 280],
      busy: [94.3, 7.5, 84], building: [90.5, 5.8, 78], buildingEdge: [82.5, 8, 74], building3d: [92.6, 4.5, 84],
      road: { far: [77, 13, 74], main: [93.6, 24, 84], mainEdge: [78, 27, 74], big: [96.2, 14, 88], bigEdge: [82, 15, 78], mid: [99.2, 1.5, 90], midEdge: [85, 6, 80], small: [99.4, 1, 90], smallEdge: [88.6, 4.5, 82], path: [83, 8, 78] },
      border: [46, 12, 330], borderGlow: [98, 4, 90, 0.55], state: [58, 9, 330], district: [70, 6, 330],
      ink: [26, 5, 265], inkCity: [22, 5, 265], inkTown: [31, 5, 262], inkSmall: [40, 5, 260], inkState: [50, 13, 338], inkCountry: [29, 9, 335], inkRoad: [44, 6, 265], inkWater: [50, 27, 245], inkLand: [50, 14, 75], inkPark: [43, 27, 140], halo: [98.2, 4, 95, 0.9], haloWater: [90, 13, 232, 0.75], second: 0.72,
      shieldNH: [88, 42, 86], shieldNHText: [30, 18, 70], shieldNHEdge: [74, 46, 80], shield: [98.5, 1, 90], shieldText: [38, 4, 265], shieldEdge: [78, 4, 265],
    },
    dark: {
      poi: { badge: [56, 36], ink: [80, 20] },
      dry: [22.5, 5.5, 262], ground: [[22.9, 5.8, 245], [23.4, 6.4, 222], [23.9, 7.4, 202], [24.4, 8.6, 190], [24.9, 9.8, 182]],
      trees: [[26, 11.5, 178], [27.4, 13, 175]], snow: [[30, 5, 255], [34, 5, 255]], town: [20.2, 5.5, 272], town2: [19.6, 5.5, 272],
      water: [14.2, 14, 268], deep: [7, 15, 275], deepAmount: 0.6,
      shade: [6, 7, 265], shadeAmount: 0.62, light: [66, 9, 235], lightAmount: 0.3,
      park: [25.8, 12.5, 176], grass: [24, 9, 185], sand: [25, 5, 95], grave: [24, 8, 180], pitch: [26.5, 13, 172], school: [22, 5, 290], hospital: [23, 8, 355], industry: [21.5, 5, 290], airport: [22.5, 7, 285], runway: [29, 6, 280], rail: [37, 5, 275],
      busy: [21.5, 5.5, 300], building: [27.2, 4.8, 268], buildingEdge: [14.5, 5, 272], building3d: [26, 6, 272],
      road: { far: [43, 9, 75], main: [45, 17, 76], mainEdge: [15, 6, 270], big: [39, 9, 78], bigEdge: [15, 6, 270], mid: [34, 5.5, 268], midEdge: [15.5, 6, 270], small: [30, 5.5, 270], smallEdge: [16.5, 6, 270], path: [34, 5, 268] },
      border: [66, 8, 330], borderGlow: [12, 6, 270, 0.5], state: [50, 7, 330], district: [38, 6, 320],
      ink: [90, 3, 265], inkCity: [94, 2, 265], inkTown: [84, 3, 265], inkSmall: [74, 4, 265], inkState: [68, 12, 335], inkCountry: [88, 5, 335], inkRoad: [72, 4, 265], inkWater: [60, 22, 255], inkLand: [64, 12, 78], inkPark: [68, 20, 160], halo: [13, 6, 268, 0.85], haloWater: [12, 13, 268, 0.7], second: 0.68,
      shieldNH: [66, 38, 82], shieldNHText: [14, 8, 75], shieldNHEdge: [50, 30, 80], shield: [30, 5, 268], shieldText: [84, 3, 265], shieldEdge: [44, 6, 268],
    },
  },
  // Sawan (the rains): fresh and bright. Clean leaf green and crisp white towns, with the calm sea of Dharti.
  sawan: {
    light: {
      dry: [96.4, 6.5, 90], ground: [[95.8, 9, 104], [95.1, 13, 116], [94.2, 17.5, 124], [93.1, 22, 129], [91.9, 26, 132]],
      trees: [[89.4, 28.5, 135], [86.2, 33, 138]], snow: [[96.9, 2.5, 235], [99.2, 0.8, 235]], town: [96.8, 1.8, 95], town2: [95.8, 1.9, 96],
      water: [83.6, 21, 233], deep: [66, 34, 250], deepAmount: 0.42,
      shade: [37, 20, 262], shadeAmount: 0.34, light: [98.6, 9, 112], lightAmount: 0.6,
      park: [88.6, 32, 137], grass: [91.5, 26, 132], sand: [95.5, 12, 93], grave: [91, 15, 135], pitch: [87, 32, 142], school: [95, 8, 90], hospital: [94.3, 8, 15], industry: [94.2, 2.6, 285], airport: [92.3, 5, 275], runway: [97.5, 1.2, 275], rail: [74, 4, 270],
      busy: [95.2, 6.5, 92], building: [91.2, 3.4, 85], buildingEdge: [83.5, 5, 82], building3d: [93.8, 2.4, 92],
      road: { far: [75, 9, 262], main: [93.5, 30, 90], mainEdge: [79, 32, 80], big: [97, 14, 94], bigEdge: [83.5, 11, 88], mid: [99.8, 0.5, 90], midEdge: [86, 3.5, 262], small: [99.8, 0.4, 90], smallEdge: [89.5, 3, 262], path: [84, 6, 80] },
      border: [42, 10, 300], borderGlow: [99, 2, 90, 0.6], state: [57, 8, 290], district: [70, 5, 290],
      ink: [25, 6, 262], inkCity: [20, 6, 262], inkTown: [30, 6, 260], inkSmall: [40, 6, 258], inkState: [49, 9, 280], inkCountry: [27, 8, 290], inkRoad: [43, 7, 262], inkWater: [50, 27, 245], inkLand: [48, 12, 80], inkPark: [41, 33, 145], halo: [99, 2.5, 100, 0.92], haloWater: [90, 13, 232, 0.75], second: 0.72,
      shieldNH: [89, 48, 89], shieldNHText: [28, 18, 75], shieldNHEdge: [75, 52, 83], shield: [99, 0.5, 90], shieldText: [36, 5, 262], shieldEdge: [78, 5, 262],
    },
    dark: {
      poi: { badge: [56, 36], ink: [80, 20] },
      dry: [20.5, 7, 270], ground: [[21, 7, 252], [21.6, 7.8, 228], [22.2, 8.8, 208], [22.8, 10, 195], [23.4, 11.3, 187]],
      trees: [[25, 13.2, 181], [26.6, 15, 177]], snow: [[29, 6, 260], [33.5, 6, 260]], town: [18.2, 7.5, 278], town2: [17.6, 7.5, 278],
      water: [14.2, 14, 268], deep: [7, 15, 275], deepAmount: 0.6,
      shade: [5, 8, 270], shadeAmount: 0.6, light: [66, 12, 235], lightAmount: 0.3,
      park: [25, 14, 178], grass: [22.6, 13, 190], sand: [23.5, 6, 95], grave: [22.5, 10, 185], pitch: [26, 18, 174], school: [20, 7, 290], hospital: [21, 10, 355], industry: [19.5, 7, 290], airport: [20.5, 9, 285], runway: [27, 8, 280], rail: [35, 7, 278],
      busy: [19.6, 7.5, 300], building: [25.4, 6.6, 274], buildingEdge: [12.5, 7, 278], building3d: [24.2, 8, 278],
      road: { far: [44, 9, 262], main: [47, 22, 84], mainEdge: [13, 8, 275], big: [39, 11, 88], bigEdge: [13, 8, 275], mid: [34, 7.5, 272], midEdge: [13.5, 8, 275], small: [29, 7.5, 275], smallEdge: [14.5, 8, 275], path: [33, 7, 272] },
      border: [68, 9, 300], borderGlow: [10, 8, 275, 0.5], state: [50, 8, 300], district: [37, 7, 290],
      ink: [91, 3, 265], inkCity: [95, 2, 265], inkTown: [85, 3.5, 265], inkSmall: [75, 5, 265], inkState: [68, 10, 290], inkCountry: [89, 5, 300], inkRoad: [72, 5, 265], inkWater: [60, 22, 255], inkLand: [64, 12, 80], inkPark: [68, 26, 160], halo: [11, 8, 274, 0.85], haloWater: [12, 13, 268, 0.7], second: 0.68,
      shieldNH: [68, 44, 84], shieldNHText: [13, 9, 75], shieldNHEdge: [52, 34, 82], shield: [28, 7, 272], shieldText: [85, 3, 265], shieldEdge: [43, 8, 272],
    },
  },
  // Kaagaz (paper): the quietest. Ivory paper, a breath of green, a pale sea; places and roads do the talking.
  kaagaz: {
    light: {
      dry: [95.8, 5.5, 84], ground: [[95.4, 6.2, 91], [95, 7.2, 99], [94.6, 8.6, 107], [94.1, 10.2, 114], [93.5, 11.8, 119]],
      trees: [[91.9, 14.5, 126], [89.9, 17.5, 131]], snow: [[97.2, 1.6, 240], [99, 0.6, 240]], town: [96.4, 3, 78], town2: [95.7, 3.1, 80],
      water: [87.6, 11.5, 236], deep: [72, 22, 250], deepAmount: 0.34,
      shade: [41, 13, 280], shadeAmount: 0.3, light: [98.8, 5, 100], lightAmount: 0.6,
      park: [91, 17, 128], grass: [93, 12.5, 121], sand: [95.2, 9, 90], grave: [92.5, 9, 125], pitch: [90.5, 17, 133], school: [94.8, 6, 86], hospital: [94.4, 5, 20], industry: [94.4, 2.2, 300], airport: [92.8, 3.6, 285], runway: [97.5, 1, 285], rail: [77, 2.5, 280],
      busy: [95, 5.5, 82], building: [91.6, 4.2, 77], buildingEdge: [84.5, 6, 74], building3d: [93.4, 3.6, 82],
      road: { far: [80, 7, 74], main: [94.6, 15, 82], mainEdge: [81, 17, 72], big: [97.2, 8, 86], bigEdge: [84.5, 9, 78], mid: [99.6, 1, 90], midEdge: [87, 4, 80], small: [99.6, 0.8, 90], smallEdge: [89.8, 3.4, 80], path: [85, 5, 78] },
      border: [50, 10, 340], borderGlow: [98.5, 3, 88, 0.55], state: [63, 7, 335], district: [74, 4.5, 335],
      ink: [27, 4, 275], inkCity: [23, 4, 275], inkTown: [33, 4, 272], inkSmall: [43, 4, 270], inkState: [54, 10, 345], inkCountry: [31, 8, 345], inkRoad: [47, 5, 272], inkWater: [55, 20, 248], inkLand: [54, 10, 74], inkPark: [47, 20, 140], halo: [98.6, 3, 88, 0.9], haloWater: [93, 7, 236, 0.75], second: 0.72,
      shieldNH: [90, 28, 84], shieldNHText: [32, 14, 68], shieldNHEdge: [78, 32, 78], shield: [99, 1, 88], shieldText: [40, 4, 272], shieldEdge: [81, 3, 272],
    },
    dark: {
      poi: { badge: [56, 36], ink: [80, 20] },
      dry: [20.5, 3, 280], ground: [[20.8, 3, 262], [21.1, 3.2, 238], [21.5, 3.6, 214], [21.9, 4.2, 198], [22.3, 4.8, 188]],
      trees: [[23.3, 5.8, 180], [24.6, 7, 176]], snow: [[27.5, 3, 260], [31, 3, 260]], town: [18.6, 3, 285], town2: [18.2, 3, 285],
      water: [13.4, 7.5, 272], deep: [7, 9, 278], deepAmount: 0.55,
      shade: [4, 3, 275], shadeAmount: 0.55, light: [64, 4, 245], lightAmount: 0.26,
      park: [23.4, 6.8, 178], grass: [21.9, 5, 190], sand: [22.6, 3.5, 90], grave: [22, 4.5, 185], pitch: [24, 7.5, 174], school: [20, 3, 300], hospital: [20.8, 5, 355], industry: [19.6, 3, 300], airport: [20.4, 4, 290], runway: [26, 3.5, 285], rail: [34, 3, 282],
      busy: [19.9, 3.2, 320], building: [25.2, 2.8, 282], buildingEdge: [13, 3, 285], building3d: [24, 3.2, 285],
      road: { far: [42, 5, 75], main: [44, 11, 76], mainEdge: [13.5, 3, 280], big: [37.5, 5.5, 78], bigEdge: [13.5, 3, 280], mid: [32.5, 3, 280], midEdge: [14, 3, 280], small: [28.5, 3, 282], smallEdge: [15, 3, 280], path: [32, 3, 280] },
      border: [64, 6, 340], borderGlow: [11, 3, 280, 0.5], state: [48, 5, 335], district: [36, 4, 330],
      ink: [89, 2, 275], inkCity: [93, 1.5, 275], inkTown: [83, 2, 275], inkSmall: [72, 2.5, 275], inkState: [66, 8, 340], inkCountry: [87, 4, 340], inkRoad: [70, 2.5, 275], inkWater: [58, 13, 262], inkLand: [62, 8, 76], inkPark: [64, 13, 165], halo: [12, 3, 280, 0.85], haloWater: [11.5, 7, 272, 0.7], second: 0.68,
      shieldNH: [62, 26, 80], shieldNHText: [14, 6, 75], shieldNHEdge: [48, 20, 78], shield: [28, 3, 280], shieldText: [83, 2, 275], shieldEdge: [41, 3.5, 280],
    },
  },
};

// ---- places: every kind has its own hue, but all the same lightness and strength, so that none shouts ----
const HUES = { food: 48, shop: 268, stay: 318, transit: 246, auto: 74, medical: 22, edu: 296, culture: 190, nature: 148, sport: 358, worship: 62 };
const poiOf = (P) => P.poi || { badge: [57, 44], ink: [40, 34] };
export const poiFill = (P, g) => { const q = poiOf(P); return HUES[g] === undefined ? [q.badge[0], 9, 262] : [q.badge[0] + (g === 'auto' || g === 'worship' ? 4 : 0), q.badge[1], HUES[g]]; };
export function poiInk(P, g) { const q = poiOf(P); return HUES[g] === undefined ? [q.ink[0], 7, 262] : [q.ink[0], q.ink[1], HUES[g]]; }

// ---- pictures made here: dots for cities, plates for road numbers ----
const SHARP = 3; // pixels for one on the map: as sharp as a phone shows

/** One of the map's small pictures, drawn when the map first asks for it. null: not one of ours. */
export function picture(name, P, when) {
  const canvas = (w, h, draw) => { const e = document.createElement('canvas'); e.width = w * SHARP; e.height = h * SHARP; const g = e.getContext('2d'); g.scale(SHARP, SHARP); draw(g); return g.getImageData(0, 0, w * SHARP, h * SHARP); };
  const disc = (g, r, color) => { g.fillStyle = color; g.beginPath(); g.arc(6, 6, r, 0, 7); g.fill(); };
  const photo = when === 'photo', dark = when === 'night';
  const dot = (r, ring) => ({ options: { pixelRatio: SHARP }, data: canvas(12, 12, (g) => {
    const color = photo ? '#ffffff' : ink(P.inkCity);
    disc(g, r + 1.5, photo ? 'rgba(0,0,0,0.6)' : ink(P.halo)); disc(g, r, color);
    if (ring) { disc(g, r - 1.15, photo ? '#333333' : ink(dark ? P.town : [99, 1, 90])); disc(g, r - 2.3, color); }
  }) });
  const plate = (back, edge) => ({
    options: { pixelRatio: SHARP, stretchX: [[6 * SHARP, 14 * SHARP]], stretchY: [[6 * SHARP, 10 * SHARP]], content: [3 * SHARP, 2 * SHARP, 17 * SHARP, 14 * SHARP] },
    data: canvas(20, 16, (g) => {
      const box = (x, y, w, h, r, color) => { g.fillStyle = ink(color); g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); };
      box(0.5, 0.5, 19, 15, 4, edge); box(1.4, 1.4, 17.2, 13.2, 3.2, back);
    }),
  });
  switch (name) {
    case 'dot': return dot(2, false);
    case 'dot-capital': return dot(3.6, true);
    case 'shield-nh': return plate(P.shieldNH, P.shieldNHEdge);
    case 'shield-sh': return dark ? plate([62, 26, 150], [46, 22, 150]) : plate([88, 24, 145], [73, 30, 148]);
    case 'shield': return plate(P.shield, P.shieldEdge);
    default: return null;
  }
}
