// Corrections by hand to what OpenStreetMap says about India's cities and towns: see make.mjs.
// Names are the English ones there (name:en, or else name).

const words = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Not worth a line of their own: parts of a bigger city, or not really a city. */
export const SKIP = new Set(words(`New Delhi, Delhi Cantonment, Ernakulam, Secunderabad, Bhogat, Kalianpur, Miyani, Mirjapur, Jugial, Bhatiya,
  Sonma, Raval, Samor, Jam Devaliya, Jat Colony, Teja Colony, Sachin, Old Gajuwaka, Nagarukhra, Rajshahi, Pujali, Gayespur, Taherpur, Sarsawa,
  Melparamba, Kalikadavu, Palakunnu, Madhavaram, Maduravoyal, Ambattur, Alandur, Dumas, Aija, Karandighi, Vasad, Bayad, Khaltse, Jaitsar,
  Tehatta, Beldanga, New Barrackpore, Chandanpur, Bagodar`));

/** The same name in two places: only the one near this point is meant. */
export const ONLY = { Manali: [32.24, 77.19], Rampur: [28.80, 79.02], Digha: [21.62, 87.51] };

/** What people call it now, and other names to find it by. */
export const NAMES = {
  Gurgaon: ['Gurugram', 'Gurgaon'], Hubli: ['Hubballi', 'Hubli'], Bhubaneshwar: ['Bhubaneswar'], 'Kulgaon Badlapur': ['Badlapur'], Kallakuruchi: ['Kallakurichi'],
  Udhagamandalam: ['Ooty', 'Udhagamandalam'], Along: ['Aalo', 'Along'], 'Sohra (Cherrapunji)': ['Cherrapunji', 'Sohra'], 'Rekong Peo': ['Reckong Peo'], Bodhgaya: ['Bodh Gaya'],
  Dhaulpur: ['Dholpur'], Mahesana: ['Mehsana'], 'Palasa - Kasibugga': ['Palasa'], 'Rabakavi Banahatti': ['Rabkavi Banhatti'], Kaduru: ['Kadur'], Sagara: ['Sagar'], Harihara: ['Harihar'], Shahapura: ['Shahapur'],
};
export const ALSO = {
  Delhi: 'New Delhi NCR Dilli', Mumbai: 'Bombay', Bengaluru: 'Bangalore', Hyderabad: 'Secunderabad', Kochi: 'Cochin Ernakulam', Brahmapur: 'Berhampur', Rajamahendravaram: 'Rajahmundry',
  'Pandit Deen Dayal Upadhyaya Nagar': 'Mughalsarai', Mahabalipuram: 'Mamallapuram', Kalpetta: 'Wayanad', Painavu: 'Idukki', Kumily: 'Thekkady', 'New Tehri': 'Tehri', Katra: 'Vaishno Devi',
  'Port Blair': 'Sri Vijaya Puram Andaman', Veraval: 'Somnath', Hosapete: 'Hampi Hospet', Margao: 'Madgaon', Panaji: 'Panjim', Ayodhya: 'Faizabad', Rupnagar: 'Ropar', Kadapa: 'Cuddapah', Udupi: 'Manipal',
  Chamba: 'Khajjiar', Pahalgam: 'Kashmir', Srinagar: 'Kashmir', Alibag: 'Alibaug', Lonavala: 'Khandala', Thrissur: 'Trichur', Alappuzha: 'Alleppey', Prayagraj: 'Allahabad', Mirzapur: 'Vindhyachal',
};

/** Towns for travellers, however small they are. The hills are where the signal goes first. */
export const TRAVEL = new Set(words(`Manali, Kullu, Mussoorie, Nainital, Joshimath, Lachung, Udhagamandalam, Kodaikanal, Coonoor, Munnar, Kumily, Varkala, Mahabaleshwar, Panchgani, Lonavala, Alibag,
  Matheran, Mount Abu, Pushkar, Orchha, Pachmarhi, Gokarna, Madikeri, Dandeli, Rameswaram, Kanyakumari, Mahabalipuram, Tirumala, Konark, Gopalpur, Digha, Kalimpong, Kurseong, Mirik, Tawang, Ziro, Bomdila,
  Kaza, Kargil, Padum, Diskit, Dras, Pahalgam, Katra, Dalhousie, Kasauli, Diu, Lansdowne, Pithoragarh, Kalpetta, Yercaud, Chikhaldara, Igatpuri, Badrinath, Kedarnath, Uttarkashi, Gopeshwar, Chitrakoot,
  Rajgir, Mandu, Omkareshwar, Maheshwar, Lonar, Malvan, Karwar, Sirsi, Belur, Badami, Srisailam, Araku Valley, Vagamon, Guruvayur, Sabarimala, Velankanni, Tiruvannamalai, Kavaratti, Bhimtal, New Tehri,
  Devprayag, Rudraprayag, Kasol, Sangla, Rampur, Rohru, Kufri, Rishikesh, Vrindavan, Dwarka, Bodhgaya, Sohra (Cherrapunji), Rekong Peo, Ranikhet, Murud`));

/** The list starts with these when Disha does not know where someone is. */
export const FIRST = words(`Delhi, Mumbai, Bengaluru, Hyderabad, Chennai, Kolkata, Ahmedabad, Pune, Surat, Jaipur, Lucknow, Kanpur, Nagpur, Indore, Bhopal, Patna, Visakhapatnam, Vadodara, Ludhiana, Agra, Nashik,
  Varanasi, Chandigarh, Kochi, Thiruvananthapuram, Coimbatore, Bhubaneswar, Guwahati, Ranchi, Raipur, Dehradun, Srinagar, Jammu, Amritsar, Jodhpur, Udaipur, Gwalior, Prayagraj, Rajkot, Mysuru`);

/** Cities that have grown together with their neighbours: their area may be larger. */
export const METRO = new Set(words('Delhi, Mumbai, Bengaluru, Hyderabad, Chennai, Kolkata, Pune, Ahmedabad'));

/** Hindi names that OpenStreetMap does not have yet. */
export const HINDI = Object.fromEntries(words(`Ichalkaranji:इचलकरंजी, Tura:तुरा, Gurugram:गुरुग्राम, Thrissur:त्रिशूर, Perinthalmanna:पेरिंथलमन्ना, Shrirampur:श्रीरामपुर, Virudhunagar:विरुधुनगर, Theni:थेनी,
  Chinnalapatti:चिन्नालपट्टी, Perambalur:पेरम्बलूर, Kallakurichi:कल्लकुरिची, Mettur:मेट्टूर, Yercaud:यरकौड, Channapattana:चन्नपटना, Vaniyambadi:वानियंबाडी, Ramanagara:रामनगर, Belur:बेलूर, Punganuru:पुंगनूर,
  Kadur:कडूर, Madhugiri:मधुगिरि, Venkatagiri:वेंकटगिरि, Sagar:सागर, Challakere:चल्लकेरे, Harihar:हरिहर, Badvel:बदवेल, Haveri:हावेरी, Kandukur:कंदुकूर, Yemmiganur:येम्मिगनूर, Sindhanur:सिंधनूर, Ilkal:इलकल,
  Narasapuram:नरसापुरम, Rabkavi Banhatti:रबकवि बनहट्टी, Piduguralla:पिडुगुराल्ला, Jamakhandi:जमखंडी, Shahapur:शाहपुर, Jaggayyapeta:जग्गय्यापेट, Shahabad:शाहाबाद, Palwancha:पाल्वंचा, Basavakalyana:बसवकल्याण,
  Panchgani:पंचगनी, Huzurabad:हुज़ूराबाद, Sircilla:सिरसिल्ला, Degloor:देगलूर, Ambajogai:अंबाजोगाई, Parli:परली, Hingoli:हिंगोली, Kopargaon:कोपरगाँव, Pusad:पुसद, Lonar:लोणार, Dahanu:डहाणू, Nuapada:नुआपड़ा,
  Mahuva:महुवा, Akot:अकोट, Chopda:चोपड़ा, Shirpur:शिरपुर, Shahada:शहादा, Contai:कांथी, Maheshwar:महेश्वर, Lawngtlai:लॉन्गतलाई, Lunavada:लूणावाड़ा, Ambassa:अंबासा, Murshidabad:मुर्शिदाबाद, Nawada:नवादा,
  Baghmara:बाघमारा, Phek:फेक, Mon:मोन, Padrauna:पडरौना, Khonsa:खोंसा, Balrampur:बलरामपुर, Ranipet:रानीपेट, Gudiyatham:गुडियात्तम, Ambur:आम्बूर, Coonoor:कुन्नूर, Chintamani:चिंतामणि, Puttur:पुत्तूर,
  Srikalahasti:श्रीकालहस्ती, Tiruvallur:तिरुवल्लूर, Diskit:दिस्कित, Viluppuram:विलुप्पुरम, Sira:सिरा, Morigaon:मोरीगाँव, Sadasivpet:सदाशिवपेट, Doddaballapura:डोड्डबल्लापुर, Srisailam:श्रीशैलम, Macherla:माचेर्ला,
  Hoskote:होसकोटे, Gadwal:गडवाल, Dandeli:दांडेली, Badami:बादामी, Matheran:माथेरान, Jangaon:जनगाँव, Velankanni:वेलंकन्नी, Tamluk:तामलुक, Gyanpur:ज्ञानपुर, Siaha:सियाहा, Roing:रोइंग, Changlang:चांगलांग, Karaikal:कारैकल,
  Rampurhat:रामपुरहाट, Shegaon:शेगाँव, Brajarajnagar:ब्रजराजनगर, Mirik:मिरिक, Samarlakota:सामर्लकोटा, Resubelpara:रेसुबेलपारा, Araku Valley:अराकू घाटी, Mannargudi:मन्नारगुडी, Longleng:लॉन्गलेंग, Pithapuram:पीठापुरम,
  Karanja Lad:कारंजा लाड, Williamnagar:विलियमनगर, Nuzvid:नुज़्विद, Sangamner:संगमनेर, Sinnar:सिन्नर, Anjangaon:अंजनगाँव, Khamgaon:खामगाँव, Basmat:बसमत, Ahwa:आहवा, Chengalpattu:चेंगलपट्टू, Serchhip:सेरछिप,
  Kiphire:किफिरे, Tuensang:तुएनसांग, Mamit:मामित, Bapatla:बापटला, Rayachoty:रायचोटी, Kadiri:कदिरी, Jharsuguda:झारसुगुड़ा, Jammikunta:जम्मीकुंटा, Sattenapalle:सत्तेनपल्ले, Chikhaldara:चिखलदरा, Amalapuram:अमलापुरम,
  Khardaha:खड़दह, Pulivendula:पुलिवेंदुला, Nedumangad:नेडुमंगड, Markapur:मार्कापुर, Bhadravati:भद्रावती, Palamaneru:पलमनेर, Bobbili:बोब्बिली, Parvathipuram:पार्वतीपुरम, Palasa:पलासा, Vinukonda:विनुकोंडा, Dhone:डोन,
  Tezu:तेज़ू, Aalo:आलो, Kurseong:कर्सियांग, Palakollu:पालकोल्लु, Nongstoin:नोंगस्टोइन, Ponnuru:पोन्नूर, Tanuku:तनुकु, Diphu:दीफू, Daporijo:दापोरिजो, Virudhachalam:विरुधाचलम, Igatpuri:इगतपुरी, Pasighat:पासीघाट, Tuni:तुनी,
  Mandapeta:मंडपेटा, Nagari:नगरी, Repalle:रेपल्ले, Kalimpong:कालिम्पोंग, Kamarhati:कमरहाटी, Rasipuram:रासीपुरम, Digha:दीघा, Jessami:जेसामी, Cherrapunji:चेरापूंजी, Reckong Peo:रिकांगपिओ, Ooty:ऊटी, Bodh Gaya:बोधगया`)
  .map((s) => s.split(':')));

/** States as people write them. */
export const STATES = {
  'Dadra and Nagar Haveli and Daman and Diu': ['Daman and Diu, Dadra and Nagar Haveli', 'दमन और दीव, दादरा और नगर हवेली'], 'Andaman and Nicobar Islands': ['Andaman and Nicobar', 'अंडमान और निकोबार'],
  Puducherry: ['Puducherry', 'पुदुच्चेरी'], Ladakh: ['Ladakh', 'लद्दाख'], Nagaland: ['Nagaland', 'नागालैंड'], Chandigarh: ['Chandigarh', 'चंडीगढ़'], Jharkhand: ['Jharkhand', 'झारखंड'], Odisha: ['Odisha', 'ओडिशा'],
  'Andhra Pradesh': ['Andhra Pradesh', 'आंध्र प्रदेश'], Uttarakhand: ['Uttarakhand', 'उत्तराखंड'], 'Arunachal Pradesh': ['Arunachal Pradesh', 'अरुणाचल प्रदेश'],
};
