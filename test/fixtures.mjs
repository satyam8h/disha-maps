// Small copies of each provider's answer, in the providers' real formats (fields as seen on
// 20 Dec 2026), for the tests. Positions and ids are real; values are trimmed.

export const FINTRAFFIC_LIST = {
  type: 'FeatureCollection',
  dataUpdatedTime: '2026-12-20T16:00:47Z',
  features: [
    { type: 'Feature', id: 'C01503', geometry: { type: 'Point', coordinates: [23.99616, 60.05374, 0] },
      properties: { id: 'C01503', name: 'kt51_Inkoo', collectionStatus: 'GATHERING', dataUpdatedTime: '2026-12-20T15:25:34Z',
        presets: [{ id: 'C0150301', inCollection: true }, { id: 'C0150302', inCollection: true }, { id: 'C0150309', inCollection: false }], state: null } },
    { type: 'Feature', id: 'C01504', geometry: { type: 'Point', coordinates: [24.235601, 60.536727, 0] },
      properties: { id: 'C01504', name: 'vt2_Karkkila_Korpi', collectionStatus: 'REMOVED_TEMPORARILY', presets: [{ id: 'C0150401', inCollection: true }], state: null } },
    { type: 'Feature', id: 'C01555', geometry: { type: 'Point', coordinates: [25.14726, 60.245129, 0] },
      properties: { id: 'C01555', name: 'Tie 170 Vuosaari Itäväylä', collectionStatus: 'GATHERING', presets: [{ id: 'C0155500', inCollection: true }], state: null } },
  ],
};

export const FINTRAFFIC_DATA = {
  dataUpdatedTime: '2026-12-20T16:00:00Z',
  stations: [
    { id: 'C01503', dataUpdatedTime: '2026-12-20T15:57:43Z', presets: [{ id: 'C0150301', measuredTime: '2026-12-20T15:57:16Z' }, { id: 'C0150302', measuredTime: '2026-12-20T15:55:00Z' }] },
  ],
};

const tflProps = (id, available, view) => ([
  { $type: 'Tfl.Api.Presentation.Entities.AdditionalProperties, Tfl.Api.Presentation.Entities', category: 'payload', key: 'available', sourceSystemKey: 'JamCams', value: available ? 'true' : 'false', modified: '2026-12-16T16:15:32.727Z' },
  { $type: 'Tfl.Api.Presentation.Entities.AdditionalProperties, Tfl.Api.Presentation.Entities', category: 'payload', key: 'imageUrl', sourceSystemKey: 'JamCams', value: `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${id}.jpg`, modified: '2026-12-16T16:15:32.727Z' },
  { $type: 'Tfl.Api.Presentation.Entities.AdditionalProperties, Tfl.Api.Presentation.Entities', category: 'payload', key: 'videoUrl', sourceSystemKey: 'JamCams', value: `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${id}.mp4`, modified: '2026-12-16T16:15:32.727Z' },
  { $type: 'Tfl.Api.Presentation.Entities.AdditionalProperties, Tfl.Api.Presentation.Entities', category: 'cameraView', key: 'view', sourceSystemKey: 'JamCams', value: view, modified: '2026-12-16T16:15:32.727Z' },
]);

export const TFL_LIST = [
  { $type: 'Tfl.Api.Presentation.Entities.Place, Tfl.Api.Presentation.Entities', id: 'JamCams_00002.00865', url: '/Place/JamCams_00002.00865', commonName: 'A406 Billet Upass E', placeType: 'JamCam', additionalProperties: tflProps('00002.00865', true, 'West'), children: [], childrenUrls: [], lat: 51.60067, lon: -0.01594 },
  { $type: 'Tfl.Api.Presentation.Entities.Place, Tfl.Api.Presentation.Entities', id: 'JamCams_00001.01251', url: '/Place/JamCams_00001.01251', commonName: 'Piccadilly Circus', placeType: 'JamCam', additionalProperties: tflProps('00001.01251', false, 'North'), children: [], childrenUrls: [], lat: 51.50981, lon: -0.13461 },
];

const ct = (index, name, lat, lon, inService, stem, stream) => ({
  cctv: {
    index: String(index),
    recordTimestamp: { recordDate: '2024-05-07', recordTime: '09:15:18', recordEpoch: '1715098518' },
    location: { district: '7', locationName: name, nearbyPlace: 'Los Angeles', longitude: String(lon), latitude: String(lat), elevation: '351', direction: 'North', county: 'Los Angeles', route: 'I-110', routeSuffix: '', postmilePrefix: '', postmile: '25.71', alignment: '', milepost: '25.71' },
    inService: inService ? 'true' : 'false',
    imageData: {
      imageDescription: '',
      streamingVideoURL: stream || 'Not Reported',
      static: { currentImageUpdateFrequency: '2', currentImageURL: `https://cwwp2.dot.ca.gov/data/d7/cctv/image/${stem}/${stem}.jpg`, referenceImageUpdateFrequency: '12', referenceImage1UpdateAgoURL: '' },
    },
  },
});

export const CALTRANS_D7 = {
  data: [
    ct(1, 'I-110 : (196) Avenue 26 Off Ramp', 34.0786, -118.2196, true, 'i110196avenue26offramp', 'https://wzmedia.dot.ca.gov/D7/CCTV-196.stream/playlist.m3u8'),
    ct(2, 'I-5 : (200) Stadium Way', 34.0801, -118.2302, false, 'i5200stadiumway', ''),
    ct(3, 'SR-1 : (4) Doheny Park Rd', 33.4651, -117.6795, true, 'sr14dohenyparkrd', ''),
  ],
};

export const HK_XML = `<?xml version="1.0" encoding="UTF-8"?>
<image-list>
<image>
<key>H429F</key>
<region>Hong Kong Island</region>
<district>Southern</district>
<description>Aberdeen Praya Road near Fish Market [H429F]</description>
<easting>833549</easting>
<northing>812187</northing>
<latitude>22.24845</latitude>
<longitude>114.1505</longitude>
<url>https://tdcctv.data.one.gov.hk/H429F.JPG</url>
</image>
<image>
<key>H210F</key>
<region>Hong Kong Island</region>
<district>Wan Chai</district>
<description>Aberdeen Tunnel - Wan Chai Side &amp; Approach [H210F]</description>
<easting>836525</easting>
<northing>815094</northing>
<latitude>22.2747</latitude>
<longitude>114.17936</longitude>
<url>https://tdcctv.data.one.gov.hk/H210F.JPG</url>
</image>
<image>
<key>H210F</key>
<region>Hong Kong Island</region>
<district>Wan Chai</district>
<description>Aberdeen Tunnel - Wan Chai Side [H210F]</description>
<latitude>22.2747</latitude>
<longitude>114.17936</longitude>
<url>https://tdcctv.data.one.gov.hk/H210F.JPG</url>
</image>
</image-list>`;

export const DRIVEBC_LIST = [
  { id: 583, name: 'Retallack', caption: 'Highway 31A at Retallack between New Denver and Kaslo, looking west.', links: { imageDisplay: '/images/583.jpg?t=1797783865' }, highway_display: '31A', marked_stale: true, marked_delayed: true, region_name: 'Southern Interior', highway: '31A', location: { type: 'Point', coordinates: [-117.149436, 50.042433] }, orientation: 'W', is_on: false, should_appear: true, last_update_modified: '2026-12-11T08:20:08-07:00', update_period_mean: 300 },
  { id: 2, name: 'Coquihalla Great Bear', caption: 'Highway 5 at Great Bear Snowshed, looking north.', links: { imageDisplay: '/images/2.jpg?t=1797783865' }, highway_display: '5', marked_stale: false, marked_delayed: false, region_name: 'Southern Interior', highway: '5', location: { type: 'Point', coordinates: [-121.1035, 49.5281] }, orientation: 'N', is_on: true, should_appear: true, last_update_modified: '2026-12-20T09:20:20-08:00', update_period_mean: 120, name_override: '', caption_override: '' },
];

export const ON511_LIST = [
  { Id: 3, Source: 'ONMTO', SourceId: '3', Roadway: 'QEW', Direction: 'Unknown', Latitude: 43.40281, Longitude: -79.74201, Location: 'QEW near Bronte Road', SortOrder: 0, Views: [{ Id: 815, Url: 'https://511on.ca/map/Cctv/815', Status: 'Enabled', Description: '' }, { Id: 816, Url: 'https://511on.ca/map/Cctv/816', Status: 'Disabled', Description: '' }] },
];

export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)]);
export const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(3000, 2)]);
export const TS = Buffer.concat([Buffer.from([0x47, 0x40, 0x11, 0x10]), Buffer.alloc(2000, 3)]);

export const MASTER = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=600000,RESOLUTION=640x360\nchunklist_w123.m3u8\n';
export const MEDIA_LIVE = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:5021\n#EXT-X-PROGRAM-DATE-TIME:2026-12-20T16:59:52Z\n#EXTINF:4.0,\nmedia_w123_5021.ts\n#EXT-X-PROGRAM-DATE-TIME:2026-12-20T16:59:56Z\n#EXTINF:4.0,\nmedia_w123_5022.ts\n';
export const MEDIA_ENDED = '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nmedia_1.ts\n#EXT-X-ENDLIST\n';
