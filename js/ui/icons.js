// Disha icon set: simple line icons on a 24x24 grid, written as SVG path strings.
// A path starting with "F:" is filled instead of stroked. The same data draws DOM icons (icon())
// and the coloured POI badges on the map (drawBadge()), so the whole app looks like one family.

const c = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const dot = (x, y) => `M${x} ${y}h.01`;

export const ICONS = {
  // interface
  search: [c(11, 11, 7.5), 'M21 21l-4.6-4.6'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  back: ['M19 12H5', 'M11 18l-6-6 6-6'],
  'chev-right': ['M9 5l7 7-7 7'],
  'chev-left': ['M15 5l-7 7 7 7'],
  'chev-down': ['M5 9l7 7 7-7'],
  'chev-up': ['M5 15l7-7 7 7'],
  directions: ['M12 2.6l9.4 9.4-9.4 9.4L2.6 12 12 2.6z', 'M9 15v-3a1.5 1.5 0 0 1 1.5-1.5H15', 'M13 8l2.5 2.5L13 13'],
  navigate: ['F:M12 2.5l7.5 18.5-7.5-4.2L4.5 21 12 2.5z'],
  locate: [c(12, 12, 4), 'M12 2.5v3', 'M12 18.5v3', 'M2.5 12h3', 'M18.5 12h3'],
  'locate-fill': [c(12, 12, 7), 'M12 2.5v2', 'M12 19.5v2', 'M2.5 12h2', 'M19.5 12h2', 'F:' + c(12, 12, 3)],
  layers: ['M12 3L3 8l9 5 9-5-9-5z', 'M3 12.5l9 5 9-5', 'M3 16.5l9 5 9-5'],
  star: ['M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.3l1.1-6.2L3 9.7l6.2-.9L12 3z'],
  'star-fill': ['F:M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.3l1.1-6.2L3 9.7l6.2-.9L12 3z'],
  bookmark: ['M6.5 3.5h11v17L12 16.8 6.5 20.5v-17z'],
  share: ['M12 15V3.5', 'M8 7l4-4 4 4', 'M5 11.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-7.5'],
  phone: ['M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z'],
  globe: [c(12, 12, 9), 'M3 12h18', 'M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z'],
  clock: [c(12, 12, 9), 'M12 7v5l3 2'],
  pin: ['M12 21.5s-7-5.9-7-11.5a7 7 0 0 1 14 0c0 5.6-7 11.5-7 11.5z', c(12, 10, 2.6)],
  home: ['M3.5 10.5L12 3.5l8.5 7', 'M5.5 9v11h13V9', 'M10 20v-6h4v6'],
  work: ['M3 8h18v12H3z', 'M8.5 8V5.5A1.5 1.5 0 0 1 10 4h4a1.5 1.5 0 0 1 1.5 1.5V8', 'M3 13.5h18'],
  settings: ['M4 7h10', 'M18 7h2', 'M16 4.5v5', 'M4 17h2', 'M10 17h10', 'M8 14.5v5'],
  trash: ['M4 7h16', 'M9 7V4.5h6V7', 'M6 7l1 13h10l1-13', 'M10 11v5', 'M14 11v5'],
  edit: ['M16.5 3.5l4 4L8 20H4v-4L16.5 3.5z'],
  plus: ['M12 5v14', 'M5 12h14'],
  minus: ['M5 12h14'],
  swap: ['M7 4v16', 'M3.5 7.5L7 4l3.5 3.5', 'M17 20V4', 'M13.5 16.5L17 20l3.5-3.5'],
  more: ['F:' + c(12, 5, 1.7), 'F:' + c(12, 12, 1.7), 'F:' + c(12, 19, 1.7)],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  volume: ['M4 9.5v5h4l5 4v-13l-5 4H4z', 'M16.5 9a4.2 4.2 0 0 1 0 6', 'M19 6.5a8 8 0 0 1 0 11'],
  'volume-off': ['M4 9.5v5h4l5 4v-13l-5 4H4z', 'M16.5 9.5l5 5', 'M21.5 9.5l-5 5'],
  play: ['F:M8 5.2v13.6L19 12 8 5.2z'],
  pause: ['F:M7 5h3.6v14H7z', 'F:M13.4 5H17v14h-3.6z'],
  expand: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  shrink: ['M9 4v5H4', 'M15 4v5h5', 'M9 20v-5H4', 'M15 20v-5h5'],
  refresh: ['M19.5 12a7.5 7.5 0 1 1-2.2-5.3', 'M19.8 4.2v4.6h-4.6'],
  // Disha Live: a small broadcast mark
  live: ['F:' + c(12, 12, 2.2), 'M8.3 8.3a5.2 5.2 0 0 0 0 7.4', 'M15.7 8.3a5.2 5.2 0 0 1 0 7.4', 'M5.4 5.4a9.3 9.3 0 0 0 0 13.2', 'M18.6 5.4a9.3 9.3 0 0 1 0 13.2'],
  video: ['M3 7.5A1.5 1.5 0 0 1 4.5 6h9A1.5 1.5 0 0 1 15 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 3 16.5v-9z', 'M15 10.3l5.5-3.3v10l-5.5-3.3'],
  'volume-off': ['M4 9.5v5h4l5 4v-13l-5 4H4z', 'M17 9.5l4.5 5', 'M21.5 9.5l-4.5 5'],
  route: [c(6, 18, 2.5), c(18, 6, 2.5), 'M8.5 18H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5'],
  crossing: ['M5 4l14 14', 'M19 4L5 18', 'M12 14.5V22'],
  bump: ['M2 18.5h20', 'M5.5 18.5C6.5 6 17.5 6 18.5 18.5'],
  noentry: ['M2.5 9h19v6h-19z', 'M4 11h16', 'M4 13h16'],
  cone: ['M10.5 4h3l4.3 15H6.2L10.5 4z', 'M8.8 10.5h6.4', 'M7.4 15h9.2', 'M3.5 20h17'],
  warn: ['M12 3.5l9.5 16.5h-19L12 3.5z', 'M12 10v4.5', dot(12, 17.3)],
  info: [c(12, 12, 9), 'M12 11v5.5', dot(12, 7.8)],
  copy: ['M9 9h11v11H9z', 'M15 9V4H4v11h5'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  cube: ['M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z', 'M12 12l8-4.5', 'M12 12v9', 'M12 12L4 7.5'],
  moon: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'],
  sun: [c(12, 12, 4), 'M12 2.5V5', 'M12 19v2.5', 'M2.5 12H5', 'M19 12h2.5', 'M5.3 5.3l1.8 1.8', 'M16.9 16.9l1.8 1.8', 'M5.3 18.7l1.8-1.8', 'M16.9 7.1l1.8-1.8'],
  mic: ['M9 6.5a3 3 0 0 1 6 0V12a3 3 0 0 1-6 0V6.5z', 'M5.5 11a6.5 6.5 0 0 0 13 0', 'M12 17.5V21'],
  // weather
  cloud: ['M7.5 19a4.2 4.2 0 0 1-.6-8.36A5.6 5.6 0 0 1 17.6 9.4A4.8 4.8 0 0 1 17 19H7.5z'],
  'cloud-sun': [c(8, 8.5, 2.8), 'M8 3.2v1', 'M2.7 8.5h1', 'M4.2 4.7l.7.7', 'M11.8 4.7l-.7.7', 'M10 20a3.4 3.4 0 0 1-.5-6.75A4.5 4.5 0 0 1 18.3 12.6A3.9 3.9 0 0 1 17.8 20H10z'],
  'cloud-moon': ['M11 9.2A4.6 4.6 0 0 1 6.3 3.8a4.6 4.6 0 1 0 4.7 5.4z', 'M10 20a3.4 3.4 0 0 1-.5-6.75A4.5 4.5 0 0 1 18.3 12.6A3.9 3.9 0 0 1 17.8 20H10z'],
  rain: ['M7.5 15a4.2 4.2 0 0 1-.6-8.36A5.6 5.6 0 0 1 17.6 5.4A4.8 4.8 0 0 1 17 15H7.5z', 'M8 18l-1 2.5', 'M12 18l-1 2.5', 'M16 18l-1 2.5'],
  drizzle: ['M7.5 15a4.2 4.2 0 0 1-.6-8.36A5.6 5.6 0 0 1 17.6 5.4A4.8 4.8 0 0 1 17 15H7.5z', dot(8, 18.5), dot(12, 19.5), dot(16, 18.5), dot(10, 22), dot(14, 22)],
  snow: ['M7.5 15a4.2 4.2 0 0 1-.6-8.36A5.6 5.6 0 0 1 17.6 5.4A4.8 4.8 0 0 1 17 15H7.5z', dot(8, 18.5), dot(12, 18.5), dot(16, 18.5), dot(10, 21.5), dot(14, 21.5)],
  storm: ['M7.5 15a4.2 4.2 0 0 1-.6-8.36A5.6 5.6 0 0 1 17.6 5.4A4.8 4.8 0 0 1 17 15H7.5z', 'M12.8 14.5l-2.6 3.6h3.6l-2.6 3.6'],
  fog: ['M4 8h16', 'M3 12h18', 'M5 16h14', 'M8 20h8'],
  wind: ['M3 9h10.5a2.5 2.5 0 1 0-2.5-2.5', 'M3 13h15a2.5 2.5 0 1 1-2.5 2.5', 'M3 17h7'],
  drop: ['M12 3.5s6 6.2 6 10.5a6 6 0 0 1-12 0C6 9.7 12 3.5 12 3.5z'],
  thermo: ['M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0z'],
  history: ['M3.5 12a8.5 8.5 0 1 0 2.6-6.1', 'M3.5 4v4.5H8', 'M12 8v4.5l3 1.8'],
  flag: ['M5.5 21V4', 'M5.5 4.5h12l-2.2 4 2.2 4h-12'],
  ruler: ['M3 17L17 3l4 4L7 21l-4-4z', 'M7.5 12.5l2 2', 'M10.5 9.5l2 2', 'M13.5 6.5l2 2'],
  download: ['M12 4v11', 'M7 11l5 5 5-5', 'M5 20h14'],
  upload: ['M12 16V5', 'M7 9l5-5 5 5', 'M5 20h14'],
  reach: [c(12, 12, 2.5), c(12, 12, 6.5), c(12, 12, 10)],
  crosshair: [c(12, 12, 2), 'M12 3v5', 'M12 16v5', 'M3 12h5', 'M16 12h5'],
  shirt: ['M8.5 4L3 7l2 4 2-1v10h10V10l2 1 2-4-5.5-3a3.5 3.5 0 0 1-7 0z'],
  scissors: [c(6.5, 6.5, 2.7), c(6.5, 17.5, 2.7), 'M8.7 8.1L20 17.5', 'M8.7 15.9L20 6.5'],
  wrench: ['M14.8 6.2a4.4 4.4 0 0 1 5.4-1.9L17.4 7l.5 2.1 2.1.5 2.7-2.8a4.4 4.4 0 0 1-6 5.4L8.2 20.6a2.3 2.3 0 0 1-3.3-3.2l8.6-8.5a4.4 4.4 0 0 1 1.3-2.7z'],
  flask: ['M9.5 3.5h5', 'M10.5 3.5v6L5 18.6A1.3 1.3 0 0 0 6.1 20.5h11.8a1.3 1.3 0 0 0 1.1-1.9L13.5 9.5v-6', 'M7.8 14.5h8.4'],
  mobile: ['M8 2.8h8a1.6 1.6 0 0 1 1.6 1.6v15.2a1.6 1.6 0 0 1-1.6 1.6H8a1.6 1.6 0 0 1-1.6-1.6V4.4A1.6 1.6 0 0 1 8 2.8z', 'M10.8 18.2h2.4'],
  mappin: ['F:M12 22s-7.5-6.2-7.5-12a7.5 7.5 0 0 1 15 0c0 5.8-7.5 12-7.5 12z'],

  // modes of travel
  car: ['M5 16.5v3', 'M19 16.5v3', 'M3.5 12.5L5.6 7a2 2 0 0 1 1.9-1.3h9A2 2 0 0 1 18.4 7l2.1 5.5v4h-17v-4z', 'M3.5 12.5h17', dot(7.5, 14.5), dot(16.5, 14.5)],
  moto: [c(5.5, 17, 3), c(18.5, 17, 3), 'M5.5 17H9l3-6h4.5', 'M16.5 11l2 6', 'M14 7.5h3.5', 'M12 11L10 7.5H8'],
  walk: [c(13, 4.2, 1.7), 'M13 7.5l-2 5.5', 'M11 13l-3 7.5', 'M11 13l3.2 3.5.6 4.5', 'M13 7.5L9.5 10', 'M13 7.5l3 2.5 2 .5'],
  bike: [c(5.5, 16.5, 3.5), c(18.5, 16.5, 3.5), 'M5.5 16.5L9 8.5h6.5l3 8', 'M9 8.5l3 8 3.5-8', 'M5.5 16.5H12', 'M15.5 8.5l-.8-3H13', 'M7.5 6.5h3'],

  // turn-by-turn
  'arrow-up': ['M12 20V5', 'M6.5 10.5L12 5l5.5 5.5'],
  'turn-right': ['M7 21v-8a4 4 0 0 1 4-4h8', 'M15.5 5.5L19 9l-3.5 3.5'],
  'turn-left': ['M17 21v-8a4 4 0 0 0-4-4H5', 'M8.5 5.5L5 9l3.5 3.5'],
  'turn-slight-right': ['M8 21v-6.5L17 6', 'M10.5 6H17v6.5'],
  'turn-slight-left': ['M16 21v-6.5L7 6', 'M13.5 6H7v6.5'],
  'turn-sharp-right': ['M6 21V9.5L17 18', 'M17.5 12.5v6H11.5'],
  'turn-sharp-left': ['M18 21V9.5L7 18', 'M6.5 12.5v6H12.5'],
  uturn: ['M7.5 21V10a4.5 4.5 0 0 1 9 0v8', 'M13 14.5l3.5 3.5 3.5-3.5'],
  roundabout: [c(12, 10, 4.5), 'M12 21v-6.5', 'M18.5 5l2-2', 'M17 3h3.5v3.5'],
  merge: ['M6.5 21v-6c0-3 2.5-5 5.5-6.5', 'M17.5 21v-6c0-3-2.5-5-5.5-6.5', 'M12 8.5V3.5', 'M9 6.5L12 3.5l3 3'],
  depart: [c(12, 12, 8.5), 'F:' + c(12, 12, 3)],
  ferry: ['M3.5 16.5l1.8 3.5h13.4l1.8-3.5', 'M5.5 16.5V11l6.5-2.5 6.5 2.5v5.5', 'M12 8.5V4.5', 'M9 12.5h6'],

  // places
  restaurant: ['M7 3v7', 'M4.5 3v5a2.5 2.5 0 0 0 5 0V3', 'M7 10v11', 'M17.5 21V3c-2.3 1.2-3.5 3.7-3.5 6.5 0 1.3 1 2 3.5 2'],
  fastfood: ['M6.5 8h11l-1.2 12.2a1 1 0 0 1-1 .8H8.7a1 1 0 0 1-1-.8L6.5 8z', 'M5.5 8h13', 'M12.5 8l1.5-5h3'],
  cafe: ['M4 8.5h12v5.5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V8.5z', 'M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16', 'M7.5 3.5v2.5', 'M11 3.5v2.5'],
  bar: ['M4.5 4.5h15L12 12.5 4.5 4.5z', 'M12 12.5V20', 'M8 20h8'],
  shop: ['M5 8.5h14l-1 12H6l-1-12z', 'M9 8.5V7a3 3 0 0 1 6 0v1.5'],
  cart: ['M3 4.5h2.3l2.4 10.3a1 1 0 0 0 1 .8h8.1a1 1 0 0 0 1-.7L19.8 8H6', dot(9.5, 20), dot(17, 20)],
  bed: ['M3.5 18.5v-12', 'M3.5 14h17v4.5', 'M20.5 14v-1.5a3 3 0 0 0-3-3H11V14', dot(7, 11.5)],
  bus: ['M6 4h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M4 11h16', 'M8 21v-3', 'M16 21v-3', dot(8, 14.5), dot(16, 14.5)],
  train: ['M7 3.5h10a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3v-9a3 3 0 0 1 3-3z', 'M4 11h16', dot(8.5, 15), dot(15.5, 15), 'M8 21l2-3', 'M16 21l-2-3'],
  traffic: ['M9.5 2.5h5a2.5 2.5 0 0 1 2.5 2.5v14a2.5 2.5 0 0 1-2.5 2.5h-5A2.5 2.5 0 0 1 7 19V5a2.5 2.5 0 0 1 2.5-2.5z', dot(12, 7), dot(12, 12), dot(12, 17)],
  plane: ['F:M21.5 15v-1.8l-8-5V4a1.5 1.5 0 0 0-3 0v4.2l-8 5V15l8-2.5v4l-2 1.5V20l3.5-1 3.5 1v-1.5l-2-1.5v-4l8 2.5z'],
  fuel: ['M4.5 21V5.5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2V21', 'M3.5 21h12', 'M6.5 8.5h6', 'M14.5 10.5h2a2 2 0 0 1 2 2v4a1.5 1.5 0 0 0 3 0V9l-3-3.5'],
  bolt: ['M13 2.5L4.5 13.5H11l-1 8 9.5-11.5H13V2.5z'],
  parking: ['M8.5 20.5V4h5a4.7 4.7 0 0 1 0 9.4H8.5'],
  cross: ['M12 4.5v15', 'M4.5 12h15'],
  pill: ['M10.5 20.5a4.95 4.95 0 0 1-7-7l10-10a4.95 4.95 0 0 1 7 7l-10 10z', 'M8.5 8.5l7 7'],
  school: ['M2.5 9.5L12 5l9.5 4.5L12 14 2.5 9.5z', 'M6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5', 'M21.5 9.5V15'],
  book: ['M4.5 19.5A2.5 2.5 0 0 1 7 17h13.5V3.5H7A2.5 2.5 0 0 0 4.5 6v13.5z', 'M7 17a2.5 2.5 0 0 0 0 5h13.5v-5'],
  landmark: ['M3 21h18', 'M5 21V10', 'M9.7 21V10', 'M14.3 21V10', 'M19 21V10', 'M2.5 10L12 3.5l9.5 6.5h-19z'],
  ticket: ['M3 8.5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1.7a2 2 0 0 0 0 3.6v1.7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1.7a2 2 0 0 0 0-3.6V8.5z', 'M14.5 6.5v11'],
  film: ['M4 4h16v16H4z', 'M8.5 4v16', 'M15.5 4v16', 'M4 8.5h4.5', 'M4 12h4.5', 'M4 15.5h4.5', 'M15.5 8.5H20', 'M15.5 12H20', 'M15.5 15.5H20'],
  camera: ['M3 8.5a2 2 0 0 1 2-2h2l1.5-2h7l1.5 2h2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8.5z', c(12, 13, 3.6)],
  eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z', c(12, 12, 3)],
  tree: ['M12 3.5a5 5 0 0 0-4 8 4 4 0 0 0 1 7.5h6a4 4 0 0 0 1-7.5 5 5 0 0 0-4-8z', 'M12 19v2.5'],
  wave: ['M2.5 14c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 3-2', 'M2.5 19c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 3-2', c(16.5, 6, 1.8), 'M7 11l3-3.5 3.5 2'],
  dumbbell: ['M6.5 6.5v11', 'M17.5 6.5v11', 'M3 9.5v5', 'M21 9.5v5', 'M6.5 12h11'],
  trophy: ['M8 21h8', 'M12 17v4', 'M7 4h10v5a5 5 0 0 1-10 0V4z', 'M7 6H4v1.2A3 3 0 0 0 7 10', 'M17 6h3v1.2a3 3 0 0 1-3 2.8'],
  card: ['M3 6.5h18v11H3z', 'M3 10.5h18', 'M7 14.5h3'],
  mail: ['M3 6h18v12H3z', 'M3.5 7l8.5 6.5L20.5 7'],
  shield: ['M12 3l8 3v6c0 5-3.4 8.4-8 9-4.6-.6-8-4-8-9V6l8-3z'],
  flame: ['M12 3c.9 3.2 5 5.2 5 10a5 5 0 0 1-10 0c0-2 1-3.2 2.2-4.3 0 1.8.8 3 2 3-.9-3.2-.2-6 .8-8.7z'],
  wc: [c(7, 4.5, 1.6), 'M7 8v7', 'M3.5 11h7', 'M7 15v5', dot(17, 4.5), 'M13.5 20L17 8l3.5 12', 'M14.8 15h4.4'],
  temple: ['M12 3c3 2 4.5 4 4.5 6.5h-9C7.5 7 9 5 12 3z', 'M5 9.5h14', 'M6.5 9.5V20', 'M17.5 9.5V20', 'M10 20v-4.5a2 2 0 0 1 4 0V20', 'M3 20.5h18'],
  dot: ['F:' + c(12, 12, 4)],
};

const esc = (s) => String(s).replace(/"/g, '&quot;');

/** Inline SVG markup for an icon. Colour comes from CSS `color`. */
export function icon(name, { size = 24, cls = '', flip = false, sw = 2 } = {}) {
  const paths = ICONS[name] || ICONS.dot;
  const body = paths
    .map((d) => (d.startsWith('F:') ? `<path d="${esc(d.slice(2))}" fill="currentColor" stroke="none"/>` : `<path d="${esc(d)}"/>`))
    .join('');
  const style = flip ? ' style="transform:scaleX(-1)"' : '';
  return `<svg class="ic ${cls}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"${style}>${body}</svg>`;
}

/** Draw an icon on a canvas context (24-unit grid scaled to `size` px, top-left at x,y). */
export function drawIcon(ctx, name, x, y, size, { color = '#fff', lineWidth = 2 } = {}) {
  const paths = ICONS[name] || ICONS.dot;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const d of paths) {
    if (d.startsWith('F:')) ctx.fill(new Path2D(d.slice(2)));
    else ctx.stroke(new Path2D(d));
  }
  ctx.restore();
}

/**
 * Coloured round badge with a white glyph, as ImageData for map.addImage (draw size 26 css px at
 * pixelRatio 2). `ring` is the outline colour so badges read on both light and dark maps.
 */
export function makeBadge(iconName, color, { px = 52, ring = '#ffffff', hollow = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext('2d');
  const r = px / 2;
  ctx.beginPath();
  ctx.arc(r, r, r - 1, 0, Math.PI * 2);
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(r, r, r - 3.5, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  if (hollow) { // white, with a dashed edge: about here, not exactly here
    ctx.beginPath();
    ctx.arc(r, r, r - 1, 0, Math.PI * 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r, r, r - 3.5, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = px * 0.07;
    ctx.setLineDash([(r - 3.5) * Math.PI / 8 * 1.15, (r - 3.5) * Math.PI / 8 * 0.85]);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  const g = px * 0.52;
  drawIcon(ctx, iconName, r - g / 2, r - g / 2, g, { color: hollow ? color : '#fff', lineWidth: 2.1 });
  return ctx.getImageData(0, 0, px, px);
}

/** Small white chevron pointing right (along the line direction) for route lines (ImageData). */
export function makeRouteArrow(px = 32) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = px;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = px * 0.16;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(px * 0.38, px * 0.3);
  ctx.lineTo(px * 0.64, px * 0.5);
  ctx.lineTo(px * 0.38, px * 0.7);
  ctx.stroke();
  return ctx.getImageData(0, 0, px, px);
}
