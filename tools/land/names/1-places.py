"""India first, far out: which cities, states and seas are named, where the name sits, and each city in its own script."""
import sys,json
sys.path.insert(0,'.')
import os
from pl import pts
have={}
for p,a,b in pts('place',8,(60,0,100,38)):
  for n in {p.get('name:en'),p.get('name_en'),p.get('name')}:
    if n and p['class'] in('city','town') and (n not in have or (p.get('rank') or 99)<have[n][2]): have[n]=(round(a,4),round(b,4),p.get('rank') or 99)
# name | own script | importance (1 first) | 1 = the country's capital, 2 = a state's capital | other spelling in the data | place if the data has none
C='''New Delhi|नई दिल्ली|1|1||77.209,28.6139
Mumbai|मुंबई|1|2||72.8777,19.076
Kolkata|কলকাতা|1|2||88.3639,22.5726
Chennai|சென்னை|1|2||80.2707,13.0827
Bengaluru|ಬೆಂಗಳೂರು|1|2|Bangalore|77.5946,12.9716
Hyderabad|హైదరాబాద్|1|2||78.4867,17.385
Ahmedabad|અમદાવાદ|2|0||72.5714,23.0225
Jaipur|जयपुर|2|2||75.7873,26.9124
Lucknow|लखनऊ|2|2||80.9462,26.8467
Patna|पटना|2|2||85.1376,25.5941
Bhopal|भोपाल|2|2||77.4126,23.2599
Guwahati|গুৱাহাটী|2|0||91.7362,26.1445
Srinagar|श्रीनगर|2|2||74.7973,34.0837
Nagpur|नागपूर|2|0||79.0882,21.1458
Pune|पुणे|3|0||73.8567,18.5204
Visakhapatnam|విశాఖపట్నం|2|0||83.2185,17.6868
Bhubaneswar|ଭୁବନେଶ୍ୱର|2|2|Bhubaneshwar|85.8245,20.2961
Kochi|കൊച്ചി|2|0||76.2673,9.9312
Thiruvananthapuram|തിരുവനന്തപുരം|3|2||76.9366,8.5241
Raipur|रायपुर|3|2||81.6296,21.2514
Ranchi|राँची|3|2||85.3096,23.3441
Chandigarh|चंडीगढ़|3|2||76.7794,30.7333
Dehradun|देहरादून|3|2||78.0322,30.3165
Panaji|पणजी|3|2||73.8278,15.4909
Shimla|शिमला|3|2||77.1734,31.1048
Leh|लेह|3|2||77.5771,34.1526
Surat|સુરત|3|0||72.8311,21.1702
Indore|इंदौर|3|0||75.8577,22.7196
Kanpur|कानपुर|3|0||80.3319,26.4499
Varanasi|वाराणसी|3|0||82.9739,25.3176
Agra|आगरा|3|0||78.0081,27.1767
Amritsar|ਅੰਮ੍ਰਿਤਸਰ|3|0||74.8723,31.634
Jodhpur|जोधपुर|3|0||73.0243,26.2389
Udaipur|उदयपुर|4|0||73.7125,24.5854
Jaisalmer|जैसलमेर|4|0||70.9083,26.9157
Bikaner|बीकानेर|4|0||73.3119,28.0229
Madurai|மதுரை|3|0||78.1198,9.9252
Coimbatore|கோயம்புத்தூர்|3|0||76.9558,11.0168
Tiruchirappalli|திருச்சிராப்பள்ளி|4|0||78.7047,10.7905
Vijayawada|విజయవాడ|3|0||80.648,16.5062
Tirupati|తిరుపతి|4|0||79.4192,13.6288
Mangaluru|ಮಂಗಳೂರು|3|0|Mangalore|74.856,12.9141
Mysuru|ಮೈಸೂರು|4|0|Mysore|76.6394,12.2958
Hubballi|ಹುಬ್ಬಳ್ಳಿ|3|0|Hubli|75.124,15.3647
Kozhikode|കോഴിക്കോട്|4|0||75.7804,11.2588
Puducherry|புதுச்சேரி|4|2||79.8083,11.9416
Rajkot|રાજકોટ|3|0||70.8022,22.3039
Vadodara|વડોદરા|4|0||73.1812,22.3072
Bhuj|ભુજ|4|0||69.6669,23.242
Nashik|नाशिक|4|0||73.7898,19.9975
Solapur|सोलापूर|4|0||75.9064,17.6599
Gwalior|ग्वालियर|4|0||78.1828,26.2183
Jabalpur|जबलपुर|3|0||79.9864,23.1815
Prayagraj|प्रयागराज|4|0||81.8463,25.4358
Gorakhpur|गोरखपुर|4|0||83.3732,26.7606
Jammu|जम्मू|3|0||74.857,32.7266
Siliguri|শিলিগুড়ি|3|0||88.3953,26.7271
Jamshedpur|जमशेदपुर|4|0||86.2029,22.8046
Cuttack|କଟକ|5|0||85.8828,20.4625
Warangal|వరంగల్|4|0||79.5941,17.9689
Kurnool|కర్నూలు|4|0||78.0373,15.8281
Imphal||3|2||93.9368,24.817
Shillong||3|2||91.8933,25.5788
Aizawl||3|2||92.7176,23.7271
Agartala|আগরতলা|3|2||91.2868,23.8315
Kohima||3|2||94.1086,25.6751
Itanagar||3|2||93.6053,27.0844
Gangtok|गंगटोक|3|2||88.6138,27.3314
Dibrugarh|ডিব্ৰুগড়|4|0||94.912,27.4728
Silchar|শিলচর|5|0||92.7789,24.8333
Sri Vijaya Puram|श्री विजयपुरम|2|2|Port Blair|92.7265,11.6234
Kavaratti|കവരത്തി|3|2||72.6369,10.5593
Kanniyakumari|கன்னியாகுமரி|4|0|Kanyakumari|77.5385,8.0883
Kathmandu|काठमाडौँ|2|1||85.324,27.7172
Pokhara|पोखरा|4|0||83.9856,28.2096
Thimphu||2|1||89.6386,27.4712
Dhaka|ঢাকা|2|1||90.4125,23.8103
Chattogram|চট্টগ্রাম|3|0||91.7832,22.3569
Khulna|খুলনা|4|0||89.5403,22.8456
Sylhet|সিলেট|4|0||91.8687,24.8949
Rajshahi|রাজশাহী|4|0||88.6042,24.3745
Colombo||2|1||79.8612,6.9271
Jaffna||4|0||80.0255,9.6615
Kandy||4|0||80.6337,7.2906
Islamabad||2|1||73.0479,33.6844
Karachi||2|0||67.0011,24.8607
Lahore||3|0||74.3587,31.5204
Peshawar||4|0||71.5249,34.0151
Quetta||3|0||66.975,30.1798
Multan||4|0||71.5249,30.1575
Kabul||2|1||69.2075,34.5553
Kandahar||3|0||65.7101,31.6289
Yangon||2|0||96.1951,16.8661
Naypyidaw||3|1|Nay Pyi Taw|96.0785,19.7633
Mandalay||3|0||96.0891,21.9588
Lhasa||3|0||91.1409,29.6456
Male||3|1|Malé|73.5093,4.1755'''
F=[];miss=[]
for l in C.split('\n'):
  en,own,p,cap,alt,at=l.split('|');q=have.get(en) or (have.get(alt) if alt else None)
  x,y=map(float,at.split(','))
  if q and abs(q[0]-x)<.35 and abs(q[1]-y)<.35: x,y=q[:2]
  else: miss.append(en)
  F.append({'type':'Feature','properties':{'en':en,**({'own':own} if own else {}),'p':int(p),'cap':int(cap)},'geometry':{'type':'Point','coordinates':[x,y]}})
json.dump({'type':'FeatureCollection','features':F},open('../../../world/cities.json','w'),ensure_ascii=False,separators=(',',':'));print(len(F),'cities; placed from my list:',miss)
S='''Jammu and Kashmir|जम्मू और कश्मीर|75.3,33.05|4.3
Ladakh|लद्दाख|78.35,34.8|4.1
Himachal Pradesh|हिमाचल प्रदेश|77.15,32.0|4.9
Punjab|पंजाब|75.35,30.75|4.5
Haryana|हरियाणा|76.1,29.2|4.9
Uttarakhand|उत्तराखंड|79.35,30.05|4.6
Rajasthan|राजस्थान|73.5,26.75|3.8
Uttar Pradesh|उत्तर प्रदेश|80.0,27.7|4.1
Bihar|बिहार|85.75,26.2|4.3
Jharkhand|झारखंड|85.6,23.95|4.5
West Bengal|পশ্চিমবঙ্গ|87.75,23.75|4.7
Sikkim|सिक्किम|88.45,27.72|6
Assam|অসম|93.1,26.65|4.5
Arunachal Pradesh|अरुणाचल प्रदेश|94.4,28.2|4.4
Nagaland|Nagaland|94.6,26.15|5.6
Manipur|Manipur|93.85,24.55|5.6
Mizoram|Mizoram|92.85,23.2|5.6
Tripura|ত্রিপুরা|91.72,23.72|6
Meghalaya|Meghalaya|91.0,25.45|5.4
Odisha|ଓଡ଼ିଶା|84.2,20.75|4.2
Chhattisgarh|छत्तीसगढ़|82.15,22.1|4.5
Madhya Pradesh|मध्य प्रदेश|79.2,24.0|4.1
Gujarat|ગુજરાત|71.35,22.75|4.2
Maharashtra|महाराष्ट्र|77.1,19.6|3.9
Telangana|తెలంగాణ|79.15,18.15|4.5
Andhra Pradesh|ఆంధ్ర ప్రదేశ్|79.15,15.1|4.4
Karnataka|ಕರ್ನಾಟಕ|76.0,14.5|4.1
Goa|गोंय|74.1,15.3|6.6
Tamil Nadu|தமிழ்நாடு|78.35,11.15|4.1
Kerala|കേരളം|76.4,10.45|5.3
Lakshadweep|ലക്ഷദ്വീപ്|72.75,11.35|4.2
Andaman and Nicobar Islands|अंडमान और निकोबार द्वीपसमूह|93.35,9.6|3.9'''
F=[{'type':'Feature','properties':{'en':a,'own':b,'from':float(d)},'geometry':{'type':'Point','coordinates':list(map(float,c.split(',')))}} for a,b,c,d in (l.split('|') for l in S.split('\n'))]
json.dump({'type':'FeatureCollection','features':F},open('../../../world/regions.json','w'),ensure_ascii=False,separators=(',',':'));print(len(F),'states and union territories')
from extra_smooth import smooth,longer
W=[('Arabian Sea','अरब सागर',1.6,6.5,13.5,[(61.0,17.6),(65.2,16.7),(69.4,15.0)]),
 ('Bay of Bengal','बंगाल की खाड़ी',1.9,6.5,13.5,[(84.9,15.0),(87.9,15.2),(90.9,14.6)]),
 ('Indian Ocean','हिंद महासागर',1.2,5,14.5,[(68.0,-8.0),(78.0,-9.4),(88.0,-8.4)]),
 ('Andaman Sea','अंडमान सागर',4.2,7.5,12.5,[(94.9,12.6),(96.1,10.9),(96.6,9.0)]),
 ('Lakshadweep Sea','लक्षद्वीप सागर',4.4,8,12.5,[(73.9,9.0),(75.0,8.0),(76.0,6.9)]),
 ('Gulf of Kutch','कच्छ की खाड़ी',5.8,10,11.5,[(69.15,22.72),(69.75,22.66),(70.35,22.75)]),
 ('Gulf of Khambhat','खंभात की खाड़ी',5.6,10,11.5,[(72.05,20.7),(72.3,21.3),(72.45,21.95)]),
 ('Gulf of Mannar','मन्नार की खाड़ी',5.6,10,11.5,[(78.35,8.25),(78.85,8.6),(79.35,8.85)]),
 ('Palk Strait','पाक जलडमरूमध्य',6.2,10,11,[(79.45,10.0),(79.8,10.15),(80.15,10.25)]),
 ('Atlantic Ocean','अटलांटिक महासागर',1.0,4.5,14.5,[(-46.0,26.0),(-38.0,28.5),(-29.0,29.0)]),
 ('Atlantic Ocean','अटलांटिक महासागर',1.6,4.5,14.5,[(-24.0,-21.0),(-16.0,-22.5),(-7.0,-22.0)]),
 ('Pacific Ocean','प्रशांत महासागर',1.0,4.5,14.5,[(-162.0,8.0),(-150.0,9.5),(-137.0,8.0)]),
 ('Pacific Ocean','प्रशांत महासागर',1.6,4.5,14.5,[(153.0,26.0),(162.0,27.5),(172.0,26.5)]),
 ('Southern Ocean','दक्षिणी महासागर',1.6,4.5,13.5,[(70.0,-59.0),(84.0,-60.0),(99.0,-59.0)])]
F=[{'type':'Feature','properties':{'en':e,'own':h,'from':a,'to':b,'size':s},'geometry':{'type':'LineString','coordinates':longer(smooth(p),1.1)}} for e,h,a,b,s,p in W]
json.dump({'type':'FeatureCollection','features':F},open('../../../world/seas.json','w'),ensure_ascii=False,separators=(',',':'));print(len(F),'seas')
