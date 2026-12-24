import { t } from './i18n.js';
// What kind of place is this? Maps OpenStreetMap tags, OpenMapTiles POI classes and typed
// search words onto one small vocabulary of "kinds", each with a label, an icon and a colour.
// Pure data and functions, no DOM.

export const GROUP_COLORS = {
  food: '#ee6a30',
  shop: '#3f73e8',
  stay: '#a05bd1',
  transit: '#0e8fcf',
  auto: '#e08a00',
  medical: '#e5484d',
  edu: '#6f5af0',
  culture: '#14a38b',
  nature: '#2e9e5b',
  sport: '#d6477e',
  service: '#5f6b7a',
  worship: '#a8672f',
  place: '#6b7280',
  generic: '#6b7280',
};

// kind id: [label, icon name, colour group]
export const KINDS = {
  restaurant: ['Restaurant', 'restaurant', 'food'],
  fast_food: ['Fast food', 'fastfood', 'food'],
  cafe: ['Café', 'cafe', 'food'],
  bar: ['Bar', 'bar', 'food'],
  pub: ['Pub', 'bar', 'food'],
  bakery: ['Bakery', 'cafe', 'food'],
  ice_cream: ['Ice cream & sweets', 'cafe', 'food'],
  shop: ['Shop', 'shop', 'shop'],
  grocery: ['Grocery store', 'cart', 'shop'],
  mall: ['Shopping mall', 'shop', 'shop'],
  clothing: ['Clothing store', 'shirt', 'shop'],
  electronics: ['Electronics & mobiles', 'mobile', 'shop'],
  hardware: ['Hardware store', 'wrench', 'shop'],
  gas: ['Gas agency', 'flame', 'auto'],
  bookshop: ['Bookshop', 'book', 'shop'],
  lodging: ['Hotel', 'bed', 'stay'],
  hostel: ['Hostel', 'bed', 'stay'],
  campsite: ['Campsite', 'tree', 'stay'],
  bus: ['Bus stop', 'bus', 'transit'],
  railway: ['Railway station', 'train', 'transit'],
  subway: ['Metro station', 'train', 'transit'],
  tram: ['Tram stop', 'train', 'transit'],
  airport: ['Airport', 'plane', 'transit'],
  ferry: ['Ferry terminal', 'ferry', 'transit'],
  taxi: ['Taxi stand', 'car', 'transit'],
  bike_rental: ['Bike rental', 'bike', 'transit'],
  fuel: ['Fuel station', 'fuel', 'auto'],
  ev: ['EV charging', 'bolt', 'auto'],
  parking: ['Parking', 'parking', 'auto'],
  car_service: ['Car service', 'car', 'auto'],
  car_wash: ['Car wash', 'car', 'auto'],
  hospital: ['Hospital', 'cross', 'medical'],
  clinic: ['Clinic', 'cross', 'medical'],
  doctors: ['Doctor', 'cross', 'medical'],
  dentist: ['Dentist', 'cross', 'medical'],
  pharmacy: ['Pharmacy', 'pill', 'medical'],
  vet: ['Veterinary', 'cross', 'medical'],
  lab: ['Medical lab', 'flask', 'medical'],
  school: ['School', 'school', 'edu'],
  college: ['College or university', 'school', 'edu'],
  coaching: ['Coaching centre', 'book', 'edu'],
  library: ['Library', 'book', 'edu'],
  museum: ['Museum', 'landmark', 'culture'],
  gallery: ['Art gallery', 'landmark', 'culture'],
  theatre: ['Theatre', 'ticket', 'culture'],
  cinema: ['Cinema', 'film', 'culture'],
  attraction: ['Attraction', 'camera', 'culture'],
  viewpoint: ['Viewpoint', 'eye', 'culture'],
  monument: ['Monument', 'landmark', 'culture'],
  memorial: ['Memorial', 'landmark', 'culture'],
  castle: ['Fort or castle', 'landmark', 'culture'],
  zoo: ['Zoo', 'camera', 'culture'],
  theme_park: ['Theme park', 'camera', 'culture'],
  artwork: ['Artwork', 'camera', 'culture'],
  park: ['Park', 'tree', 'nature'],
  garden: ['Garden', 'tree', 'nature'],
  playground: ['Playground', 'tree', 'nature'],
  beach: ['Beach', 'wave', 'nature'],
  peak: ['Peak', 'tree', 'nature'],
  water: ['Water', 'wave', 'nature'],
  nature_reserve: ['Nature reserve', 'tree', 'nature'],
  gym: ['Gym', 'dumbbell', 'sport'],
  stadium: ['Stadium', 'trophy', 'sport'],
  swimming: ['Swimming pool', 'wave', 'sport'],
  golf: ['Golf course', 'trophy', 'sport'],
  sports: ['Sports centre', 'trophy', 'sport'],
  bank: ['Bank', 'landmark', 'service'],
  atm: ['ATM', 'card', 'service'],
  post: ['Post office', 'mail', 'service'],
  police: ['Police station', 'shield', 'service'],
  fire: ['Fire station', 'flame', 'service'],
  townhall: ['Government office', 'landmark', 'service'],
  courthouse: ['Courthouse', 'landmark', 'service'],
  embassy: ['Embassy', 'landmark', 'service'],
  community: ['Community centre', 'landmark', 'service'],
  toilets: ['Toilets', 'wc', 'service'],
  laundry: ['Laundry', 'shop', 'service'],
  salon: ['Salon', 'scissors', 'service'],
  hall: ['Function hall', 'ticket', 'service'],
  office: ['Office', 'work', 'service'],
  worship: ['Place of worship', 'temple', 'worship'],
  city: ['City', 'pin', 'place'],
  town: ['Town', 'pin', 'place'],
  village: ['Village', 'pin', 'place'],
  suburb: ['Neighbourhood', 'pin', 'place'],
  state: ['State', 'pin', 'place'],
  district: ['District', 'pin', 'place'],
  country: ['Country', 'pin', 'place'],
  locality: ['Locality', 'pin', 'place'],
  house: ['Address', 'pin', 'generic'],
  street: ['Street', 'pin', 'generic'],
  generic: ['Place', 'pin', 'generic'],
};

export function kindInfo(id) {
  const k = KINDS[id] || KINDS.generic;
  return { id: KINDS[id] ? id : 'generic', label: k[0], icon: k[1], group: k[2], color: GROUP_COLORS[k[2]] };
}

const AMENITY = {
  restaurant: 'restaurant', fast_food: 'fast_food', food_court: 'restaurant', cafe: 'cafe', bar: 'bar', pub: 'pub',
  biergarten: 'pub', nightclub: 'bar', ice_cream: 'ice_cream', fuel: 'fuel', charging_station: 'ev', parking: 'parking',
  parking_entrance: 'parking', bank: 'bank', atm: 'atm', post_office: 'post', police: 'police', fire_station: 'fire',
  townhall: 'townhall', courthouse: 'courthouse', toilets: 'toilets', hospital: 'hospital', clinic: 'clinic',
  doctors: 'doctors', dentist: 'dentist', pharmacy: 'pharmacy', veterinary: 'vet', school: 'school',
  kindergarten: 'school', college: 'college', university: 'college', library: 'library', place_of_worship: 'worship',
  cinema: 'cinema', theatre: 'theatre', community_centre: 'community', marketplace: 'grocery', car_wash: 'car_wash',
  car_rental: 'car_service', bicycle_rental: 'bike_rental', taxi: 'taxi', bus_station: 'bus', ferry_terminal: 'ferry',
  embassy: 'embassy', arts_centre: 'gallery', social_centre: 'community', prep_school: 'coaching', events_venue: 'hall',
};

const SHOP = {
  supermarket: 'grocery', convenience: 'grocery', greengrocer: 'grocery', grocery: 'grocery', general: 'grocery',
  department_store: 'mall', mall: 'mall', clothes: 'clothing', shoes: 'clothing', boutique: 'clothing', bakery: 'bakery',
  confectionery: 'ice_cream', books: 'bookshop', car_repair: 'car_service', car: 'car_service', motorcycle: 'car_service',
  hairdresser: 'salon', beauty: 'salon', laundry: 'laundry', dry_cleaning: 'laundry', chemist: 'pharmacy',
  alcohol: 'shop', electronics: 'electronics', mobile_phone: 'electronics', computer: 'electronics', jewelry: 'shop',
  hardware: 'hardware', doityourself: 'hardware', gas: 'gas',
};

const OFFICE_LABELS = {
  financial: 'Finance office', insurance: 'Insurance office', estate_agent: 'Property dealer', travel_agent: 'Travel agency', lawyer: 'Lawyer',
  courier: 'Courier', cold_storage: 'Cold storage', factory: 'Factory', home_services: 'Home services',
};

const TOURISM = {
  hotel: 'lodging', motel: 'lodging', guest_house: 'lodging', hostel: 'hostel', apartment: 'lodging', camp_site: 'campsite',
  attraction: 'attraction', museum: 'museum', gallery: 'gallery', viewpoint: 'viewpoint', zoo: 'zoo',
  theme_park: 'theme_park', artwork: 'artwork', information: 'generic',
};

const LEISURE = {
  park: 'park', garden: 'garden', nature_reserve: 'nature_reserve', playground: 'playground', fitness_centre: 'gym',
  sports_centre: 'sports', stadium: 'stadium', swimming_pool: 'swimming', golf_course: 'golf', pitch: 'sports',
};

const PLACE = {
  city: 'city', town: 'town', village: 'village', hamlet: 'village', suburb: 'suburb', neighbourhood: 'suburb',
  quarter: 'suburb', state: 'state', province: 'state', region: 'state', country: 'country', locality: 'locality',
  island: 'locality', county: 'locality', district: 'locality', borough: 'suburb',
};

const HISTORIC = { monument: 'monument', memorial: 'memorial', castle: 'castle', fort: 'castle', ruins: 'monument', archaeological_site: 'monument', city_gate: 'monument' };

export const RELIGION_LABELS = {
  hindu: 'Hindu temple', muslim: 'Mosque', christian: 'Church', sikh: 'Gurdwara', buddhist: 'Buddhist temple',
  jain: 'Jain temple', jewish: 'Synagogue',
};

/** Kind id for one OSM key=value pair (as returned by Photon and Nominatim). */
export function kindFromKV(key, value) {
  switch (key) {
    case 'amenity': return AMENITY[value] || 'generic';
    case 'shop': return SHOP[value] || 'shop';
    case 'tourism': return TOURISM[value] || 'attraction';
    case 'leisure': return LEISURE[value] || 'park';
    case 'historic': return HISTORIC[value] || 'monument';
    case 'place': return PLACE[value] || 'locality';
    case 'highway': return value === 'bus_stop' ? 'bus' : 'street';
    case 'railway':
      if (value === 'station' || value === 'halt') return 'railway';
      if (value === 'subway_entrance') return 'subway';
      if (value === 'tram_stop') return 'tram';
      return 'generic';
    case 'public_transport': return value === 'station' ? 'bus' : 'bus';
    case 'aeroway': return value === 'aerodrome' || value === 'terminal' ? 'airport' : 'generic';
    case 'natural':
      if (value === 'peak') return 'peak';
      if (value === 'beach') return 'beach';
      if (value === 'water' || value === 'bay') return 'water';
      return 'generic';
    case 'building': return 'house';
    case 'office': return value === 'government' ? 'townhall' : 'office';
    case 'healthcare': return value === 'laboratory' ? 'lab' : 'clinic';
    case 'boundary': return 'locality';
    default: return 'generic';
  }
}

const TAG_PRIORITY = ['amenity', 'healthcare', 'shop', 'tourism', 'leisure', 'historic', 'railway', 'aeroway', 'public_transport', 'highway', 'natural', 'office', 'place', 'building'];

/** Best kind for a full OSM tag set. */
export function kindFromTags(tags = {}) {
  for (const key of TAG_PRIORITY) {
    if (tags[key]) {
      if (key === 'highway' && tags[key] !== 'bus_stop') continue;
      return kindFromKV(key, tags[key]);
    }
  }
  return 'generic';
}

/** Human label such as "Hindu temple" or "Restaurant" for a kind plus (optional) tags. */
export function labelFor(kindId, tags = {}) {
  if (kindId === 'worship' && tags.religion && RELIGION_LABELS[tags.religion]) return RELIGION_LABELS[tags.religion];
  if (kindId === 'lodging' && tags.tourism === 'guest_house') return 'Guest house';
  if (kindId === 'office' && OFFICE_LABELS[tags.office]) return OFFICE_LABELS[tags.office];
  if (kindId === 'generic' || kindId === 'house') {
    const v = tags.amenity || tags.shop || tags.tourism || tags.leisure;
    if (v) return humanize(v);
  }
  return kindInfo(kindId).label;
}

export function humanize(v) {
  const s = String(v ?? '').replace(/[_;]+/g, ' ').trim();
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

// OpenMapTiles `poi` layer class -> kind (used to colour and label the map's own POI icons).
export const OMT_CLASS_TO_KIND = {
  restaurant: 'restaurant', fast_food: 'fast_food', cafe: 'cafe', bar: 'bar', beer: 'pub', ice_cream: 'ice_cream',
  bakery: 'bakery', shop: 'shop', grocery: 'grocery', clothing_store: 'clothing', jewelry: 'shop', florist: 'shop',
  alcohol_shop: 'shop', laundry: 'laundry', hairdresser: 'salon', library: 'library',
  lodging: 'lodging', campsite: 'campsite',
  bus: 'bus', railway: 'railway', ferry_terminal: 'ferry', harbor: 'ferry', airport: 'airport',
  car: 'car_service', fuel: 'fuel', charging_station: 'ev', parking: 'parking',
  hospital: 'hospital', pharmacy: 'pharmacy', doctors: 'doctors', dentist: 'dentist', veterinary: 'vet',
  school: 'school', college: 'college', kindergarten: 'school',
  museum: 'museum', art_gallery: 'gallery', theatre: 'theatre', cinema: 'cinema', attraction: 'attraction',
  zoo: 'zoo', castle: 'castle', monument: 'monument', memorial: 'memorial', music: 'theatre',
  park: 'park', playground: 'playground', swimming: 'swimming', golf: 'golf', stadium: 'stadium',
  sports_centre: 'sports', fitness_centre: 'gym', pitch: 'sports',
  bank: 'bank', atm: 'atm', post: 'post', police: 'police', fire_station: 'fire', town_hall: 'townhall',
  courthouse: 'courthouse', toilets: 'toilets', embassy: 'embassy', place_of_worship: 'worship',
  community_centre: 'community',
};

/** Image name used on the map for an icon + colour group, e.g. "poi-food-restaurant". */
export const poiImageName = (icon, group) => `poi-${group}-${icon}`;

/** Every distinct POI image the map style needs: [{ name, icon, group, classes: [...] }]. */
export function poiImages() {
  const byName = new Map();
  for (const [cls, kind] of Object.entries(OMT_CLASS_TO_KIND)) {
    const [, icon, group] = KINDS[kind];
    const name = poiImageName(icon, group);
    if (!byName.has(name)) byName.set(name, { name, icon, group, classes: [] });
    byName.get(name).classes.push(cls);
  }
  return [...byName.values()];
}

// Hindi words for the same categories (typed, or spoken with the Hindi voice setting), and for "near me".
const HI_NEAR = /(मेरे पास|पास में|पास के|पास की|आस-पास|आसपास|नज़दीकी|नजदीकी|नज़दीक|नजदीक|यहाँ के पास|यहां के पास)/;
const HI_NEAR_ALL = new RegExp(HI_NEAR.source, 'g');
const HI_WORDS = {
  restaurants: ['रेस्टोरेंट', 'रेस्तरां', 'रेस्तरा', 'खाना', 'भोजन', 'ढाबा', 'बिरयानी'],
  cafes: ['कैफ़े', 'कैफे', 'चाय', 'कॉफ़ी', 'कॉफी', 'बेकरी'],
  fuel: ['पेट्रोल पंप', 'पेट्रोल', 'डीज़ल', 'डीजल', 'सीएनजी', 'पंप', 'पेट्रोल स्टेशन', 'गैस स्टेशन', 'ईंधन'],
  atm: ['एटीएम', 'कैश', 'नकद'],
  banks: ['बैंक'],
  pharmacy: ['दवा', 'दवाई', 'दवाइयाँ', 'दवाइयां', 'दवा की दुकान', 'मेडिकल स्टोर', 'फार्मेसी', 'केमिस्ट'],
  hospital: ['अस्पताल', 'हॉस्पिटल', 'क्लिनिक', 'डॉक्टर', 'इमरजेंसी'],
  grocery: ['किराना', 'राशन', 'सुपरमार्केट', 'किराना दुकान'],
  hotels: ['होटल', 'लॉज', 'धर्मशाला', 'गेस्ट हाउस', 'रुकने की जगह'],
  parking: ['पार्किंग'],
  ev: ['ईवी चार्जिंग', 'ईवी चार्जर', 'चार्जिंग स्टेशन', 'चार्जर'],
  sights: ['घूमने की जगह', 'घूमने की जगहें', 'पर्यटन स्थल', 'दर्शनीय स्थल', 'संग्रहालय', 'म्यूज़ियम', 'म्यूजियम'],
  parks: ['पार्क', 'बाग', 'बगीचा', 'उद्यान'],
  transit: ['मेट्रो', 'मेट्रो स्टेशन', 'ट्रेन', 'रेलवे स्टेशन', 'स्टेशन', 'रेल'],
  toilets: ['शौचालय', 'टॉयलेट', 'वॉशरूम', 'बाथरूम'],
  worship: ['मंदिर', 'मस्जिद', 'चर्च', 'गुरुद्वारा', 'पूजा स्थल'],
  gyms: ['जिम', 'व्यायामशाला', 'फिटनेस'],
  cinema: ['सिनेमा', 'सिनेमाघर', 'फ़िल्म', 'फिल्म', 'मल्टीप्लेक्स', 'थिएटर'],
  shopping: ['मॉल', 'शॉपिंग', 'बाज़ार', 'बाजार'],
  schools: ['स्कूल', 'विद्यालय', 'कॉलेज', 'कोचिंग', 'पाठशाला', 'महाविद्यालय'],
  clothes: ['कपड़े', 'कपड़ा', 'कपड़े की दुकान', 'जूते', 'साड़ी'],
  electronics: ['मोबाइल', 'मोबाइल की दुकान', 'इलेक्ट्रॉनिक्स', 'मोबाइल रिपेयर'],
  garages: ['गैरेज', 'गैराज', 'मैकेनिक', 'सर्विस सेंटर', 'बाइक रिपेयर'],
  hardware: ['हार्डवेयर', 'सीमेंट', 'हार्डवेयर की दुकान'],
  salons: ['सैलून', 'नाई', 'ब्यूटी पार्लर', 'पार्लर'],
  post: ['डाकघर', 'पोस्ट ऑफिस', 'डाक घर'],
  offices: ['सरकारी दफ़्तर', 'सरकारी दफ्तर', 'पुलिस', 'थाना', 'पुलिस स्टेशन', 'पंचायत', 'पंचायत भवन', 'कचहरी', 'ब्लॉक', 'दमकल', 'फायर स्टेशन', 'फायर ब्रिगेड'],
  labs: ['जाँच घर', 'जांच घर', 'लैब', 'पैथोलॉजी', 'एक्स रे'],
  halls: ['मैरिज हॉल', 'विवाह भवन', 'बैंक्वेट हॉल', 'शादी हॉल'],
  gas: ['गैस एजेंसी', 'गैस सिलेंडर', 'सिलेंडर', 'एलपीजी'],
};

// Search categories shown as chips, and matched against typed queries.
export const CATEGORIES = [
  { id: 'restaurants', label: 'Restaurants', icon: 'restaurant', group: 'food', sel: ['["amenity"~"^(restaurant|fast_food|food_court)$"]'], words: ['restaurant', 'restaurants', 'food', 'eat', 'dinner', 'lunch', 'dhaba', 'biryani', 'places to eat'] },
  { id: 'cafes', label: 'Coffee', icon: 'cafe', group: 'food', sel: ['["amenity"~"^(cafe|ice_cream)$"]', '["shop"="bakery"]'], words: ['cafe', 'cafes', 'coffee', 'coffee shop', 'tea', 'chai', 'bakery', 'bakeries'] },
  { id: 'fuel', label: 'Fuel', icon: 'fuel', group: 'auto', sel: ['["amenity"="fuel"]'], words: ['fuel', 'petrol', 'gas', 'diesel', 'pump', 'petrol pump', 'petrol station', 'gas station', 'cng'] },
  { id: 'atm', label: 'ATMs', icon: 'card', group: 'service', sel: ['["amenity"="atm"]', '["amenity"="bank"]["atm"="yes"]'], words: ['atm', 'atms', 'cash machine', 'cash'] },
  { id: 'banks', label: 'Banks', icon: 'landmark', group: 'service', sel: ['["amenity"="bank"]'], words: ['bank', 'banks'] },
  { id: 'pharmacy', label: 'Pharmacies', icon: 'pill', group: 'medical', sel: ['["amenity"="pharmacy"]', '["shop"="chemist"]'], words: ['pharmacy', 'pharmacies', 'chemist', 'medical store', 'medicine', 'medicines'] },
  { id: 'hospital', label: 'Hospitals', icon: 'cross', group: 'medical', sel: ['["amenity"~"^(hospital|clinic)$"]'], words: ['hospital', 'hospitals', 'clinic', 'clinics', 'emergency', 'doctor', 'doctors'] },
  { id: 'grocery', label: 'Groceries', icon: 'cart', group: 'shop', sel: ['["shop"~"^(supermarket|convenience|greengrocer|grocery|general)$"]'], words: ['grocery', 'groceries', 'supermarket', 'supermarkets', 'kirana', 'mart', 'convenience store'] },
  { id: 'hotels', label: 'Hotels', icon: 'bed', group: 'stay', sel: ['["tourism"~"^(hotel|hostel|guest_house|motel)$"]'], words: ['hotel', 'hotels', 'stay', 'hostel', 'hostels', 'lodge', 'guest house', 'rooms'] },
  { id: 'parking', label: 'Parking', icon: 'parking', group: 'auto', sel: ['["amenity"="parking"]["access"!~"private|customers"]'], words: ['parking', 'car park', 'parking lot'] },
  { id: 'ev', label: 'EV charging', icon: 'bolt', group: 'auto', sel: ['["amenity"="charging_station"]'], words: ['ev', 'ev charging', 'charging', 'charger', 'ev charger', 'charging station'] },
  { id: 'sights', label: 'Things to do', icon: 'camera', group: 'culture', sel: ['["tourism"~"^(attraction|museum|gallery|viewpoint|zoo|theme_park)$"]', '["historic"~"^(monument|castle|fort|memorial)$"]'], words: ['attraction', 'attractions', 'things to do', 'sightseeing', 'tourist', 'museum', 'museums', 'landmark', 'landmarks', 'fort', 'forts'] },
  { id: 'parks', label: 'Parks', icon: 'tree', group: 'nature', sel: ['["leisure"~"^(park|garden|nature_reserve)$"]'], words: ['park', 'parks', 'garden', 'gardens'] },
  { id: 'transit', label: 'Transit', icon: 'train', group: 'transit', sel: ['["railway"~"^(station|halt)$"]', '["station"="subway"]'], words: ['metro', 'train', 'train station', 'railway', 'railway station', 'subway', 'station'] },
  { id: 'toilets', label: 'Toilets', icon: 'wc', group: 'service', sel: ['["amenity"="toilets"]'], words: ['toilet', 'toilets', 'restroom', 'restrooms', 'washroom', 'washrooms'] },
  { id: 'worship', label: 'Temples & worship', icon: 'temple', group: 'worship', sel: ['["amenity"="place_of_worship"]'], words: ['temple', 'temples', 'mosque', 'mosques', 'church', 'churches', 'gurdwara', 'mandir', 'place of worship'] },
  { id: 'gyms', label: 'Gyms', icon: 'dumbbell', group: 'sport', sel: ['["leisure"="fitness_centre"]'], words: ['gym', 'gyms', 'fitness'] },
  { id: 'cinema', label: 'Cinemas', icon: 'film', group: 'culture', sel: ['["amenity"="cinema"]'], words: ['cinema', 'cinemas', 'movie', 'movies', 'theatre', 'multiplex'] },
  { id: 'shopping', label: 'Shopping', icon: 'shop', group: 'shop', sel: ['["shop"~"^(mall|department_store)$"]'], words: ['mall', 'malls', 'shopping', 'shopping mall', 'department store'] },
  // `more`: behind the "More" button of "Explore nearby"
  { id: 'schools', more: true, label: 'Schools & coaching', icon: 'school', group: 'edu', sel: ['["amenity"~"^(school|college|university|kindergarten|prep_school)$"]'], words: ['school', 'schools', 'college', 'colleges', 'coaching', 'coaching centre', 'coaching center', 'tuition', 'university'] },
  { id: 'offices', more: true, label: 'Government & police', icon: 'landmark', group: 'service', sel: ['["amenity"~"^(townhall|police|courthouse|fire_station)$"]', '["office"="government"]'], words: ['government office', 'police', 'police station', 'thana', 'panchayat', 'panchayat bhawan', 'block office', 'court', 'fire station', 'fire brigade'] },
  { id: 'post', more: true, label: 'Post offices', icon: 'mail', group: 'service', sel: ['["amenity"="post_office"]'], words: ['post office', 'post offices', 'post', 'india post'] },
  { id: 'labs', more: true, label: 'Medical labs', icon: 'flask', group: 'medical', sel: ['["healthcare"="laboratory"]'], words: ['lab', 'labs', 'pathology', 'diagnostic', 'diagnostics', 'diagnostic centre', 'blood test', 'x ray', 'xray'] },
  { id: 'gas', more: true, label: 'Gas agencies', icon: 'flame', group: 'auto', sel: ['["shop"="gas"]'], words: ['gas agency', 'gas cylinder', 'cylinder', 'lpg', 'indane', 'bharat gas', 'hp gas'] },
  { id: 'electronics', more: true, label: 'Mobiles & electronics', icon: 'mobile', group: 'shop', sel: ['["shop"~"^(electronics|mobile_phone|computer)$"]'], words: ['electronics', 'mobile', 'mobile shop', 'mobile phone', 'mobile repair', 'computer shop'] },
  { id: 'clothes', more: true, label: 'Clothes & shoes', icon: 'shirt', group: 'shop', sel: ['["shop"~"^(clothes|shoes|boutique)$"]'], words: ['clothes', 'clothing', 'garments', 'shoes', 'footwear', 'saree', 'cloth shop'] },
  { id: 'hardware', more: true, label: 'Hardware', icon: 'wrench', group: 'shop', sel: ['["shop"~"^(hardware|doityourself)$"]'], words: ['hardware', 'hardware shop', 'hardware store', 'cement', 'paint shop'] },
  { id: 'garages', more: true, label: 'Vehicles & repair', icon: 'car', group: 'auto', sel: ['["shop"~"^(car|car_repair|motorcycle|motorcycle_repair|tyres)$"]'], words: ['garage', 'mechanic', 'car repair', 'bike repair', 'service centre', 'service center', 'showroom', 'puncture'] },
  { id: 'salons', more: true, label: 'Salons', icon: 'scissors', group: 'service', sel: ['["shop"~"^(hairdresser|beauty)$"]'], words: ['salon', 'salons', 'barber', 'parlour', 'beauty parlour', 'beauty parlor', 'haircut'] },
  { id: 'halls', more: true, label: 'Function halls', icon: 'ticket', group: 'service', sel: ['["amenity"="events_venue"]'], words: ['marriage hall', 'banquet', 'banquet hall', 'function hall', 'community hall', 'vivah bhawan'] },
];

/** Do these tags belong to a category? The same question that its Overpass selectors ask. */
export function inCategory(cat, tags) {
  return cat.sel.some((sel) => [...sel.matchAll(/\["([^"]+)"(!?[=~]+)"([^"]*)"\]/g)].every(([, key, op, value]) => {
    const v = tags[key], fits = op.includes('~') ? v !== undefined && new RegExp(value).test(v) : v === value;
    return op.startsWith('!') ? !fits : fits;
  }));
}

export const categoryById = (id) => CATEGORIES.find((c) => c.id === id) || null;

/** If a typed query is really a category ("petrol pump near me"), return that category. */
export function matchCategory(text) {
  // NFC makes the two ways of typing a Hindi nukta (ज़ as one character, or ज plus a mark) equal.
  const q = String(text || '').normalize('NFC').toLowerCase().replace(/\b(near me|nearby|near by|around me|close to me|in my area|near here|around here|open now)\b/g, '').replace(HI_NEAR_ALL, ' ')
    .replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!q) return null;
  for (const c of CATEGORIES) {
    if (c.words.includes(q) || c.id === q || c.label.toLowerCase() === q) return c;
    if ((HI_WORDS[c.id] || []).some((w) => w.normalize('NFC') === q)) return c;
  }
  return null;
}

/** Common words that are likely to be a place name search rather than a category. */
export function isNearMeQuery(text) {
  return /\b(near me|nearby|near by|around me|close to me|in my area|near here|around here)\b/i.test(text || '') || HI_NEAR.test(text || '');
}
