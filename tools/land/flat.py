"""Cuts away the ground that lies under other ground, so that the phone draws each spot about once.
A hair of it stays under the edge: where two shapes only touch, light would shine through between them."""
import os,sys,glob
import numpy as np,shapely
from shapely.geometry import Polygon,MultiPolygon
import mvt
HAIR=48 # of 4096. More than needed, so that this inner edge can be rough, and the files small
def solid(g):
  """only the areas of it: mending a shape can leave lines and points behind"""
  g=shapely.make_valid(g);return g if g.geom_type in ('Polygon','MultiPolygon') else shapely.union_all([p for p in getattr(g,'geoms',[]) if p.geom_type in ('Polygon','MultiPolygon')])
def shapes(polys): return shapely.union_all([solid(Polygon(p[0],p[1:])) for p in polys])
def rings(g,least=60):
  out=[]
  for p in (g.geoms if hasattr(g,'geoms') else [g]):
    if p.geom_type!='Polygon' or p.area<least: continue
    r=[np.round(np.asarray(c.coords)[:-1]).astype(np.int64) for c in [p.exterior,*(h for h in p.interiors if Polygon(h).area>least)]]
    r=[q[np.any(q!=np.roll(q,1,0),1)] for q in r]
    if len(r[0])>2: out.append([q for q in r if len(q)>2])
  return out
def flat(feats):
  """feats: [(s, polys)], bottom to top"""
  G=[(s,shapes(p)) for s,p in feats];over=None;out=[]
  for s,g in reversed(G):
    h=g if over is None else g.difference(solid(over.buffer(-HAIR,quad_segs=1,join_style='mitre').simplify(HAIR-18)))
    out.append((s,rings(h)));over=g if over is None else solid(shapely.union(over,g,grid_size=1))
  return [q for q in reversed(out) if q[1]]
def tile(data):
  o=b''
  for name,f in mvt.read(data): o+=mvt.layer(name,flat(f) if name=='land' else f)
  return o
if __name__=='__main__': # over tiles that are there already: python3 flat.py <from> <to>
  from concurrent.futures import ProcessPoolExecutor
  a,b=sys.argv[1:3]
  def one(f):
    t=f.replace(a,b,1);os.makedirs(os.path.dirname(t),exist_ok=True);d=open(f,'rb').read()
    try: n=tile(d)
    except Exception as e: print(f,repr(e)[:150],flush=True);n=d
    open(t,'wb').write(n);return len(d),len(n)
  fs=sorted(glob.glob(f'{a}/*/*/*.pbf'))
  with ProcessPoolExecutor(2) as e:
    n=[0,0,0]
    for p,q in e.map(one,fs,chunksize=8):
      n[0]+=1;n[1]+=p;n[2]+=q
      if n[0]%500==0: print(n,len(fs),flush=True)
  print('done',n)
