"""Writes land/: the ground and the mountains as shapes, one small vector tile for each square.
  python3 make.py <out folder> [zoom ...]
The whole world to zoom 5, South Asia to 8, India to 10. Closer in, and elsewhere, the map draws the last ones larger."""
import sys,os,math,json,time,threading
from concurrent.futures import ThreadPoolExecutor
import shapely.prepared
from shapely.geometry import shape,box
import ground,light,flat
OUT=sys.argv[1];ZOOMS=list(map(int,sys.argv[2:])) or list(range(11))
INDIA=shape(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'india.json'))));ASIA=(66.5,5.5,98.4,37.6)
def num(lon,lat,z): k=2**z;return (lon+180)/360*k,(1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*k
lat=lambda y,z:math.degrees(math.atan(math.sinh(math.pi*(1-2*y/2**z))))
def squares(z):
  if z<=5: return [(z,x,y) for x in range(2**z) for y in range(2**z)]
  w,s,e,n=ASIA;x0,y0=map(int,num(w,n,z));x1,y1=map(int,num(e,s,z));a=[(z,x,y) for x in range(x0,x1+1) for y in range(y0,y1+1)]
  if z<=8: return a
  area=shapely.prepared.prep(INDIA.buffer(.25 if z==9 else .1))
  return [q for q in a if area.intersects(box(q[1]/2**z*360-180,lat(q[2]+1,z),(q[1]+1)/2**z*360-180,lat(q[2],z)))]
def index():
  """land/index.json: which squares there are from zoom 6 on, as [first, last] rows of each column"""
  o={}
  for z in range(6,11):
    c={}
    for _,x,y in squares(z): c.setdefault(x,[]).append(y)
    o[z]={}
    for x,ys in c.items():
      r=[]
      for y in sorted(ys):
        if r and r[-1]==y-1: r[-1]=y
        else: r+=[y,y]
      o[z][x]=r
  json.dump(o,open(f'{OUT}/index.json','w'),separators=(',',':'))
memory=lambda:int(open('/proc/self/statm').read().split()[1])*4096/1e9 if os.path.exists('/proc/self/statm') else 0
one_at_a_time=threading.Lock() # the mountains use all of the processor already
def one(k):
  f=f'{OUT}/{k[0]}/{k[1]}/{k[2]}.pbf'
  if os.path.exists(f): return os.path.getsize(f)
  for n in range(4):
    try:
      a=flat.tile(ground.tile(*k))
      light.warm(*k)
      with one_at_a_time: a+=light.tile(*k)
      break
    except Exception as e:
      if n==3: print('FAILED',k,repr(e)[:200],flush=True);return 0
      time.sleep(3*(n+1))
  os.makedirs(os.path.dirname(f),exist_ok=True);open(f+'.part','wb').write(a);os.replace(f+'.part',f);return len(a)
if __name__=='__main__':
  os.makedirs(OUT,exist_ok=True);index()
  for z in ZOOMS:
    ks=squares(z);t=time.time();total=n=0
    with ThreadPoolExecutor(4) as e:
      for b in e.map(one,ks):
        n+=1;total+=b
        if memory()>3: sys.stdout.flush();os._exit(3) # the readers of the big files keep growing: start afresh (until python3 make.py ...; do :; done)
        if n%100==0: print(z,n,len(ks),f'{total/1e6:.1f} MB',round(time.time()-t),'s',flush=True)
    print('zoom',z,len(ks),'squares',f'{total/1e6:.1f} MB',round(time.time()-t),'s',flush=True)
