"""Towns of India and around by real size (GeoNames, CC BY 4.0), with OpenStreetMap's spot and own-script name."""
import sys,json,math,unicodedata,re,difflib
sys.path.insert(0,'.')
import os
from pl import pts
from shapely.geometry import shape,Point
from shapely.prepared import prep
S={k:prep(shape(v)) for k,v in json.load(open('letters.json')).items()}
plain=lambda s:re.sub(r'[^a-z]','',unicodedata.normalize('NFKD',s or '').encode('ascii','ignore').decode().lower())
def key(s):
  s=plain(s)
  for a,b in(('chh','ch'),('sh','s'),('aa','a'),('ee','i'),('oo','u'),('ph','f'),('th','t'),('dh','d'),('bh','b'),('gh','g'),('kh','k'),('v','w'),('y','i'),('z','j')): s=s.replace(a,b)
  return re.sub(r'(.)\1+',r'\1',s)
O={}
for p,a,b in pts('place',8,(60,0,100,38)):
  if p['class'] not in('city','town'): continue
  n=p.get('name:en') or p.get('name_en') or p.get('name')
  if not n or not re.match(r"^[\x00-\u024f]+$",n): continue
  O.setdefault((n,round(a,2),round(b,2)),(p,a,b))
cell={}
for (n,a,b),v in O.items(): cell.setdefault((int(a*5),int(b*5)),[]).append((n,)+v)
print(len(O),'towns in the map data')
mine={f['properties']['en']:f for f in json.load(open('../../../world/cities.json'))['features'] if not f['properties'].get('auto')}
out=[];used=set()
M=[(k,f['geometry']['coordinates']) for k,f in mine.items()]
def own(p,x,y):
  nl=p.get('name:nonlatin') if p else None
  q=Point(x,y)
  for k,poly in S.items():
    if poly.contains(q): return (p or {}).get('name:'+k) or ''
  return nl if nl and re.search('[\u0900-\u0d7f]',nl) else ''
rows=[l.rstrip('\n').split('\t') for l in open('geonames/cities5000.txt',encoding='utf8')]
rows=[r for r in rows if r[8] in('IN','NP','BD','BT','LK','PK','MM','AF','CN','MV') and 60<=float(r[5])<=100 and 3<=float(r[4])<=38.4 and r[7] not in('PPLX','PPLH','PPLQ','PPLW')]
rows.sort(key=lambda r:-int(r[14]));n0=0
for r in rows:
  lat,lon,pop,code,cc=float(r[4]),float(r[5]),int(r[14]),r[7],r[8]
  if pop<(25000 if cc in('IN','NP','BT') else 60000): continue
  names=[r[1],r[2]]+r[3].split(',')[:40];ks={key(x) for x in names if x}
  best=None
  for i in(-1,0,1):
    for j in(-1,0,1):
      for n,p,a,b in cell.get((int(lon*5)+i,int(lat*5)+j),[]):
        d=math.hypot((a-lon)*math.cos(math.radians(lat)),b-lat)*111
        if d>14: continue
        s=1 if key(n) in ks else max(difflib.SequenceMatcher(None,key(n),k).ratio() for k in list(ks)[:12])
        sc=s-d/45
        if s>.78 and (best is None or sc>best[0]): best=(sc,n,p,a,b)
  if best: n,p,x,y=best[1:]
  else: # the map data may just spell it differently: the biggest town right here is it
    here=sorted((q[1].get('rank') or 99,q[0],q[1],q[2],q[3]) for i in(-1,0,1) for j in(-1,0,1) for q in cell.get((int(lon*5)+i,int(lat*5)+j),[]) if math.hypot((q[2]-lon)*math.cos(math.radians(lat)),q[3]-lat)*111<5.5) if 0 else min(((q[1].get('rank') or 99,q[0],k) for k,q in enumerate([q for i in(-1,0,1) for j in(-1,0,1) for q in cell.get((int(lon*5)+i,int(lat*5)+j),[]) if math.hypot((q[2]-lon)*math.cos(math.radians(lat)),q[3]-lat)*111<5.5])),default=None)
    if here:
      L=[q for i in(-1,0,1) for j in(-1,0,1) for q in cell.get((int(lon*5)+i,int(lat*5)+j),[]) if math.hypot((q[2]-lon)*math.cos(math.radians(lat)),q[3]-lat)*111<5.5];n,p,x,y=L[here[2]];best=(1,)
    elif code.startswith('PPLA') and pop>90000: n,p,x,y=r[2],None,lon,lat
    else: continue
  if n in used or any(math.hypot((x-c[0])*.9,y-c[1])*111<(9 if k in(n,) else 7) for k,c in M): continue
  # parts of a bigger city are not places of their own here
  if any(math.hypot((x-q[0])*.9,y-q[1])*111<(13 if q[2]>1500000 else 8 if q[2]>300000 else 5) for q in out): n0+=1;continue
  lvl=pop*(1.9 if code in('PPLA','PPLA2') else 1)
  pr=4 if lvl>900000 else 5 if lvl>330000 else 6 if lvl>120000 else 7 if lvl>52000 else 8
  if cc not in('IN','NP','BT'): pr=min(8,pr+1)
  used.add(n);out.append((x,y,pop,n,own(p,x,y),pr,bool(best)))
print(len(out),'more towns;',n0,'parts of cities left out; without a match in the map data:',sum(not o[6] for o in out),[o[3] for o in out if not o[6]][:30])
F=list(mine.values())+[{'type':'Feature','properties':{'en':n,**({'own':w} if w else {}),'p':pr,'cap':0,'auto':1,'r':i},'geometry':{'type':'Point','coordinates':[round(x,4),round(y,4)]}} for i,(x,y,pop,n,w,pr,_) in enumerate(out)]
s=json.dumps({'type':'FeatureCollection','features':F},ensure_ascii=False,separators=(',',':'));open('../../../world/cities.json','w').write(s);print(len(F),'in all',len(s.encode())//1024,'KB')
import collections;print(collections.Counter(f['properties']['p'] for f in F))
print([ (o[3],o[4],o[5]) for o in out if 83.5<o[0]<88 and 24.3<o[1]<27.4][:45])
