"""Where which script of India is the local one: states joined by language, roughly (about 4 km)."""
import json,pickle,shapely
from shapely.geometry import shape,Point,LineString,mapping
from shapely.ops import unary_union,polygonize
G=pickle.load(open('G.pkl','rb')); ne=pickle.load(open('ne.pkl','rb'))['IND']
L=json.load(open('../../../world/states.json'))['features'][0]['geometry']['coordinates']
IN=unary_union([ne.buffer(0),G.buffer(0)]).simplify(.01)
W=.05
cut=unary_union([LineString(l) for l in L]+[LineString(q) for q in ([(75.45,32.5),(75.65,32.25),(75.75,32.0),(76.0,31.75),(76.2,31.4),(76.45,31.25),(76.6,31.0),(76.8,30.9),(76.95,30.75)],[(77.75,31.05),(77.8,30.75),(77.72,30.4)],[(78.35,31.3),(78.9,31.35)],[(91.9,24.2),(92.1,24.4),(92.3,24.35),(92.3,24.0)],[(92.2,24.55),(92.35,24.2)])]).buffer(W);D=IN.difference(cut);P=[p for p in getattr(D,'geoms',[D]) if p.area>.01];print(len(P),'areas')
R=[(f['properties']['en'],f['geometry']['coordinates']) for f in json.load(open('../../../world/regions.json'))['features']]
own={}
for n,c in R:
  for p in P:
    if p.contains(Point(c)): own[n]=p
print('missing',[n for n,_ in R if n not in own]);
import collections
dup=collections.Counter(id(p) for p in own.values());print('shared',[n for n,p in own.items() if dup[id(p)]>1])
for n,p in own.items(): print(n,round(p.area,1),end='; ')
lang={'hi':['Jammu and Kashmir','Ladakh','Himachal Pradesh','Haryana','Uttarakhand','Rajasthan','Uttar Pradesh','Bihar','Jharkhand','Chhattisgarh','Madhya Pradesh','Maharashtra','Goa','Sikkim'],'pa':['Punjab'],'bn':['West Bengal','Tripura'],'te':['Telangana','Andhra Pradesh'],'kn':['Karnataka'],'ta':['Tamil Nadu'],'ml':['Kerala']}
out={}
for k,v in lang.items():
  u=unary_union([own[n].buffer(W+.02) for n in v if n in own]).buffer(-.02)
  if k=='hi': u=unary_union([u,Point(77.1,28.6).buffer(.35)]) # Delhi
  u=u.simplify(.035);g=[q for q in getattr(u,'geoms',[u]) if q.area>.05]
  out[k]={'type':'MultiPolygon','coordinates':[[[[round(x,2),round(y,2)] for x,y in q.exterior.coords]] for q in g]}
s=json.dumps(out,separators=(',',':'));open('letters.json','w').write(s);print('\n',len(s)//1024,'KB')
