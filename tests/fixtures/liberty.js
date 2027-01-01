// A stand-in for OpenFreeMap's "Liberty" style: the real layer ids and types, minimal paint.
// Used by the unit tests and by the browser smoke test (which has no network).

// The layer list of OpenFreeMap "Liberty" (id | type | source-layer), as published.
const LIBERTY = `background|background|-
natural_earth|raster|-
park|fill|park
park_outline|line|park
landuse_residential|fill|landuse
landcover_wood|fill|landcover
landcover_grass|fill|landcover
landcover_ice|fill|landcover
landcover_wetland|fill|landcover
landuse_pitch|fill|landuse
landuse_track|fill|landuse
landuse_cemetery|fill|landuse
landuse_hospital|fill|landuse
landuse_school|fill|landuse
waterway_tunnel|line|waterway
waterway_river|line|waterway
waterway_other|line|waterway
water|fill|water
landcover_sand|fill|landcover
aeroway_fill|fill|aeroway
aeroway_runway|line|aeroway
aeroway_taxiway|line|aeroway
tunnel_motorway_link_casing|line|transportation
tunnel_service_track_casing|line|transportation
tunnel_link_casing|line|transportation
tunnel_street_casing|line|transportation
tunnel_secondary_tertiary_casing|line|transportation
tunnel_trunk_primary_casing|line|transportation
tunnel_motorway_casing|line|transportation
tunnel_path_pedestrian|line|transportation
tunnel_motorway_link|line|transportation
tunnel_service_track|line|transportation
tunnel_link|line|transportation
tunnel_minor|line|transportation
tunnel_secondary_tertiary|line|transportation
tunnel_trunk_primary|line|transportation
tunnel_motorway|line|transportation
tunnel_major_rail|line|transportation
tunnel_major_rail_hatching|line|transportation
tunnel_transit_rail|line|transportation
tunnel_transit_rail_hatching|line|transportation
road_area_pattern|fill|transportation
road_motorway_link_casing|line|transportation
road_service_track_casing|line|transportation
road_link_casing|line|transportation
road_minor_casing|line|transportation
road_secondary_tertiary_casing|line|transportation
road_trunk_primary_casing|line|transportation
road_motorway_casing|line|transportation
road_path_pedestrian|line|transportation
road_motorway_link|line|transportation
road_service_track|line|transportation
road_link|line|transportation
road_minor|line|transportation
road_secondary_tertiary|line|transportation
road_trunk_primary|line|transportation
road_motorway|line|transportation
road_major_rail|line|transportation
road_major_rail_hatching|line|transportation
road_transit_rail|line|transportation
road_transit_rail_hatching|line|transportation
road_one_way_arrow|symbol|transportation
road_one_way_arrow_opposite|symbol|transportation
bridge_motorway_link_casing|line|transportation
bridge_service_track_casing|line|transportation
bridge_link_casing|line|transportation
bridge_street_casing|line|transportation
bridge_path_pedestrian_casing|line|transportation
bridge_secondary_tertiary_casing|line|transportation
bridge_trunk_primary_casing|line|transportation
bridge_motorway_casing|line|transportation
bridge_path_pedestrian|line|transportation
bridge_motorway_link|line|transportation
bridge_service_track|line|transportation
bridge_link|line|transportation
bridge_street|line|transportation
bridge_secondary_tertiary|line|transportation
bridge_trunk_primary|line|transportation
bridge_motorway|line|transportation
bridge_major_rail|line|transportation
bridge_major_rail_hatching|line|transportation
bridge_transit_rail|line|transportation
bridge_transit_rail_hatching|line|transportation
building|fill|building
building-3d|fill-extrusion|building
boundary_3|line|boundary
boundary_2|line|boundary
boundary_disputed|line|boundary
waterway_line_label|symbol|waterway
water_name_point_label|symbol|water_name
water_name_line_label|symbol|water_name
poi_r20|symbol|poi
poi_r7|symbol|poi
poi_r1|symbol|poi
poi_transit|symbol|poi
highway-name-path|symbol|transportation_name
highway-name-minor|symbol|transportation_name
highway-name-major|symbol|transportation_name
highway-shield-non-us|symbol|transportation_name
highway-shield-us-interstate|symbol|transportation_name
road_shield_us|symbol|transportation_name
airport|symbol|aerodrome_label
label_other|symbol|place
label_village|symbol|place
label_town|symbol|place
label_state|symbol|place
label_city|symbol|place
label_city_capital|symbol|place
label_country_3|symbol|place
label_country_2|symbol|place
label_country_1|symbol|place`;

// The exact rules of a few layers that are drawn together (see TOGETHER in js/mapstyle.js).
const onGround = ['match', ['get', 'brunnel'], ['bridge', 'tunnel'], false, true];
const isClass = (c) => ['==', ['get', 'class'], c];
const width = (...stops) => ({ 'line-width': ['interpolate', ['exponential', 1.2], ['zoom'], ...stops] });
const round = { 'line-cap': 'round', 'line-join': 'round' };
const RULES = {
  road_motorway_link: () => ({ minzoom: 12, filter: ['all', onGround, isClass('motorway'), ['==', ['get', 'ramp'], 1]], layout: { ...round }, paint: width(12.5, 0, 13, 1.5, 14, 2.5, 20, 11.5) }),
  road_link: () => ({ minzoom: 13, filter: ['all', onGround, ['==', ['get', 'ramp'], 1]], layout: { ...round }, paint: width(12.5, 0, 13, 1.5, 14, 2.5, 20, 11.5) }),
  road_trunk_primary: () => ({ filter: ['all', onGround, isClass('primary')], layout: { 'line-join': 'round' }, paint: width(5, 0, 7, 1, 20, 18) }),
  road_motorway: () => ({ minzoom: 5, filter: ['all', onGround, isClass('motorway')], layout: { ...round }, paint: width(5, 0, 7, 1, 20, 18) }),
  ...Object.fromEntries(['rail', 'transit'].flatMap((c) => [['road', onGround], ['bridge', ['==', ['get', 'brunnel'], 'bridge']]].map(([where, there]) => [
    `${where}_${c === 'rail' ? 'major' : 'transit'}_rail`, () => ({ filter: ['all', isClass(c), there], layout: {}, paint: width(14, 0.4, 15, 0.75, 20, 2) }),
  ]))),
  boundary_3: () => ({ minzoom: 5, filter: ['all', ['>=', ['get', 'admin_level'], 3], ['<=', ['get', 'admin_level'], 6], ['!=', ['get', 'disputed'], 1]] }),
  boundary_2: () => ({ filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1], ['!=', ['get', 'disputed'], 1]] }),
  boundary_disputed: () => ({ filter: ['all', ['!=', ['get', 'maritime'], 1], ['==', ['get', 'disputed'], 1]], paint: { 'line-dasharray': [1, 2] } }),
  label_state: () => ({ minzoom: 5, maxzoom: 8, filter: ['==', ['get', 'class'], 'state'] }),
  ...Object.fromEntries(['pitch', 'track', 'cemetery', 'hospital', 'school'].map((c) => [`landuse_${c}`, () => ({ filter: isClass(c), paint: { 'fill-color': c === 'hospital' ? '#fde' : '#dec' } })])),
};

export function libertyBase() {
  const layers = LIBERTY.split('\n').map((row) => {
    const [id, type, sl] = row.split('|');
    const l = { id, type, paint: {}, layout: {} };
    if (type !== 'background' && type !== 'raster') { l.source = 'openmaptiles'; if (sl !== '-') l['source-layer'] = sl; }
    if (type === 'raster') l.source = 'ne2_shaded';
    if (type === 'symbol') l.layout['text-field'] = ['concat', ['coalesce', ['get', 'name:latin'], ['get', 'name']], '\n', ['get', 'name:nonlatin']];
    if (/shield/.test(id)) l.layout['text-field'] = ['to-string', ['get', 'ref']];
    if (id === 'water') l.paint['fill-color'] = 'rgb(158,189,255)';
    if (id === 'landuse_hospital') l.paint['fill-color'] = '#fde';
    Object.assign(l, RULES[id]?.()); // where the exact rules matter to a test
    return l;
  });
  return {
    version: 8, glyphs: 'https://example.test/{fontstack}/{range}.pbf', sprite: 'https://example.test/sprite',
    sources: { openmaptiles: { type: 'vector', url: 'https://example.test/planet' }, ne2_shaded: { type: 'raster', tiles: ['https://example.test/{z}/{x}/{y}.png'] } },
    layers,
  };
}
