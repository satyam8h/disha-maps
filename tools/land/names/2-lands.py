import sys,json,pickle,math
sys.path.insert(0,'.')
import os
from tiles import lines
import shapely
from shapely.geometry import LineString,MultiLineString
from shapely.ops import linemerge,unary_union
G=pickle.load(open('G.pkl','rb')); ne=pickle.load(open('ne.pkl','rb'))['IND']
IN=shapely.union_all([ne.buffer(0),G.buffer(0)]).simplify(.01)
ok={'ArunachalPradesh','JammuKashmir-India','India/JammuandKashmirAdministrativeBoundary','JammuandKashmir','BorderGilgit-Baltistan-AJK'}
seg=[]
for p,gs in lines(6,(67,6,98,38)):
  if p.get('maritime') or p.get('admin_level')!=4: continue
  if (p.get('disputed') or p.get('claimed_by')) and p.get('disputed_name') not in ok: continue
  for q in gs:
    if len(q)>1:
      l=LineString(q)
      if IN.contains(l.interpolate(.5,normalized=True)): seg.append(l)
# inner lines only: what runs along the country's own border is that border
edge=IN.boundary.buffer(.035)
m=linemerge(unary_union(seg));m=m.difference(edge);m=linemerge(m) if m.geom_type!='LineString' else m
L=[l.simplify(.008) for l in getattr(m,'geoms',[m]) if l.length>.12]
f={'type':'FeatureCollection','features':[{'type':'Feature','properties':{},'geometry':{'type':'MultiLineString','coordinates':[[[round(x,3),round(y,3)] for x,y in l.coords] for l in L]}}]}
s=json.dumps(f,separators=(',',':'));open('../../../world/states.json','w').write(s);print(len(L),'lines',sum(len(l.coords) for l in L),'points',len(s)//1024,'KB')
# ---- mountains, deserts, plains: placed by hand along what they name ----
N=[
 ('HIMALAYA','हिमालय',5.3,8.6,.42,[(77.75,31.75),(79.1,31.0),(80.45,30.3)]),
 ('HIMALAYA','हिमालय',5.3,8.6,.5,[(82.3,29.45),(84.0,28.75),(85.9,28.15)]),
 ('HIMALAYA','हिमालय',5.3,8.6,.5,[(91.0,27.95),(92.6,27.95),(94.3,28.5)]),
 ('HIMALAYA','हिमालय',2.6,5.3,.62,[(76.0,33.4),(78.3,31.5),(80.6,30.1),(83.5,28.9),(86.5,28.05),(89.5,27.95),(92.6,28.05)]),
 ('KARAKORAM','काराकोरम',4.6,8.5,.28,[(74.6,36.55),(75.9,36.05),(77.2,35.45),(78.2,34.95)]),
 ('HINDU KUSH','हिंदुकुश',4.2,8,.3,[(68.0,34.9),(70.0,35.7),(72.4,36.6)]),
 ('THAR DESERT','थार मरुस्थल',3.9,8.2,.3,[(69.9,25.9),(71.3,26.9),(72.9,27.9)]),
 ('WESTERN GHATS','पश्चिमी घाट',4.3,8.6,.3,[(73.65,19.6),(73.85,17.6),(74.25,15.7),(74.95,13.9),(75.75,12.2)]),
 ('EASTERN GHATS','पूर्वी घाट',4.6,8.6,.3,[(79.0,14.4),(80.3,16.6),(82.0,18.1),(83.8,19.5)]),
 ('DECCAN PLATEAU','दक्कन का पठार',4.0,6.8,.34,[(75.9,17.55),(77.4,17.75),(79.0,17.6)]),
 ('SATPURA','सतपुड़ा',5.3,9,.34,[(75.2,21.65),(77.0,22.05),(79.2,22.3)]),
 ('VINDHYA','विंध्य',5.3,9,.4,[(75.6,22.75),(77.6,23.35),(79.8,24.15)]),
 ('ARAVALLI','अरावली',5.1,9,.34,[(73.0,24.7),(74.2,25.9),(75.7,27.4)]),
 ('GANGA PLAIN','गंगा का मैदान',4.9,7.4,.34,[(79.4,27.35),(81.6,26.45),(84.2,25.75)]),
 ('CHOTA NAGPUR','छोटा नागपुर',5.9,9,.2,[(84.0,23.25),(85.2,23.45),(86.5,23.3)]),
 ('BUNDELKHAND','बुंदेलखंड',6.0,9,.18,[(78.4,25.1),(79.5,25.05),(80.6,24.95)]),
 ('MALWA','मालवा',6.0,9,.3,[(75.0,23.9),(75.9,23.8),(76.8,23.7)]),
 ('RANN OF KUTCH','कच्छ का रण',5.6,9.4,.14,[(68.95,24.05),(70.0,24.1),(71.1,24.0)]),
 ('SUNDARBANS','सुंदरबन',6.4,9.5,.12,[(88.55,21.95),(89.1,21.95),(89.75,21.95)]),
 ('NILGIRI','नीलगिरि',7.2,9.5,.16,[(76.35,11.5),(76.75,11.4),(77.1,11.35)]),
 ('GARO HILLS','गारो पहाड़ियाँ',7.0,9.5,.1,[(90.1,25.5),(90.5,25.52),(90.95,25.5)]),
 ('KHASI HILLS','खासी पहाड़ियाँ',7.0,9.5,.1,[(91.25,25.5),(91.7,25.52),(92.15,25.48)]),
 ('PATKAI','पटकाई',5.8,9,.3,[(95.2,26.5),(96.0,27.05),(96.9,27.45)]),
 ('SHIVALIK HILLS','शिवालिक',6.6,9.5,.16,[(76.7,31.2),(77.4,30.45),(78.2,29.85)]),
 ('PIR PANJAL','पीर पंजाल',6.8,9.5,.16,[(73.95,33.95),(74.7,33.55),(75.4,33.2)]),
 ('ZANSKAR','ज़ंस्कार',6.4,9.5,.26,[(75.9,34.25),(76.8,33.65),(77.8,33.0)]),
 ('TIBETAN PLATEAU','तिब्बत का पठार',3.3,6.2,.46,[(82.6,33.3),(85.8,32.7),(89.4,32.6)]),
 ('KUNLUN','कुनलुन',3.9,7,.6,[(77.6,36.6),(82.0,36.25),(87.0,36.45),(91.0,36.0)]),
 ('TAKLAMAKAN','तकलामाकान',3.3,7,.3,[(78.8,38.6),(82.5,39.0),(86.3,39.2)]),
 ('TIAN SHAN','तियान शान',3.0,7,.5,[(72.5,41.6),(77.5,42.1),(83.0,42.7),(87.5,43.3)]),
 ('GOBI','गोबी',2.8,6.5,.9,[(98.5,42.2),(104.5,43.2),(110.5,43.9)]),
 ('ZAGROS','ज़ाग्रोस',3.6,7,.5,[(46.3,34.9),(49.5,32.5),(53.0,29.6)]),
 ('RUB AL KHALI','रुब अल-ख़ाली',3.0,7,.28,[(46.3,19.6),(49.6,20.3),(53.4,21.1)]),
 ('SAHARA','सहारा',1.6,5.5,1.3,[(-6.5,22.8),(7.5,23.4),(21.5,22.9)]),
 ('SIBERIA','साइबेरिया',1.9,5,1.2,[(74.0,62.3),(94.0,63.4),(113.0,62.3)]),
 ('ARAKAN','अराकान',5.6,9,.3,[(93.6,20.9),(94.2,19.3),(94.5,17.8)]),
 ('URAL','यूराल',3.2,7,.8,[(59.2,64.0),(59.0,59.5),(58.3,54.5)]),
 ('ALPS','आल्प्स',3.4,7,.6,[(6.6,45.5),(9.3,46.6),(13.2,47.1)]),
 ('CAUCASUS','कॉकेशस',3.6,7,.34,[(40.6,43.7),(43.9,42.9),(47.2,41.7)]),
 ('ATLAS','एटलस',3.4,7,.6,[(-7.6,31.2),(-2.5,33.0),(4.0,34.9)]),
 ('CONGO BASIN','कांगो बेसिन',2.9,6.5,.34,[(18.3,-0.3),(21.3,-0.9),(24.8,-0.7)]),
 ('KALAHARI','कालाहारी',3.1,7,.4,[(19.9,-22.3),(21.9,-22.6),(24.3,-22.5)]),
 ('GREAT VICTORIA DESERT','ग्रेट विक्टोरिया मरुस्थल',3.3,7,.12,[(125.0,-28.6),(128.6,-28.9),(132.6,-28.7)]),
 ('ANDES','एंडीज़',2.3,6.5,1.2,[(-76.6,-9.5),(-70.2,-17.2),(-68.9,-25.5),(-70.3,-33.6)]),
 ('AMAZON BASIN','अमेज़न बेसिन',2.5,6,.5,[(-69.5,-5.2),(-63.0,-5.9),(-56.0,-5.3)]),
 ('ROCKY MOUNTAINS','रॉकी पर्वत',2.6,6.5,.6,[(-119.3,52.4),(-113.5,47.2),(-108.3,41.7),(-106.0,37.2)]),
 ('GREAT PLAINS','ग्रेट प्लेन्स',3.2,6.5,.5,[(-102.3,47.2),(-100.6,42.2),(-100.0,37.3)]),
 ('APPALACHIANS','अपलेशियन',3.5,7,.4,[(-84.2,35.3),(-80.3,38.4),(-76.2,41.4)]),
]
def smooth(p,n=4):
  # a soft curve through the points
  out=[];P=[p[0]]+p+[p[-1]]
  for i in range(1,len(P)-2):
    for k in range(n):
      t=k/n;a,b,c,d=P[i-1],P[i],P[i+1],P[i+2]
      out.append([round(.5*((2*b[j])+(-a[j]+c[j])*t+(2*a[j]-5*b[j]+4*c[j]-d[j])*t*t+(-a[j]+3*b[j]-3*c[j]+d[j])*t**3),4) for j in(0,1)])
  return out+[list(p[-1])]
def longer(c,f):
  # the same curve carried on at both ends: far out the letters need more room than the range has
  L=sum(math.dist(a,b) for a,b in zip(c,c[1:]))*f
  def end(c):
    a,b=c[0],c[min(6,len(c)-1)];d=math.dist(a,b) or 1;u=((a[0]-b[0])/d,(a[1]-b[1])/d);return [[round(a[0]+u[0]*L*k/4,4),round(a[1]+u[1]*L*k/4,4)] for k in range(4,0,-1)]
  return end(c)+c+end(c[::-1])[::-1]
F=[{'type':'Feature','properties':{'en':e,'hi':h,'from':a,'to':b,'gap':g},'geometry':{'type':'LineString','coordinates':longer(smooth(p),.6)}} for e,h,a,b,g,p in N]
s=json.dumps({'type':'FeatureCollection','features':F},ensure_ascii=False,separators=(',',':'));open('../../../world/lands.json','w').write(s);print(len(F),'names',len(s)//1024,'KB')
