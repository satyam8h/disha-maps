"""One tile of mountain light, and one of sea depth, for any place."""
import numpy as np,cv2,math,os,sys,threading,io
DATA=os.environ.get('DISHA_LAND','data')
from relief import shade,G,smooth
from heights import fetch
import mvt
from shapes import polys
W6=np.load(f'{DATA}/dem/world6.npy',mmap_mode='r');P=72
_w={6:W6}
def world(zd):
  if zd not in _w:
    a=world(zd+1);h,w=a.shape;_w[zd]=np.stack([cv2.resize(np.asarray(a[i*h//4:(i+1)*h//4]).astype(np.float32),(w//2,h//8),interpolation=cv2.INTER_AREA) for i in range(4)]).reshape(h//2,w//2).astype(np.int16)
  return _w[zd]
os.makedirs(f'{DATA}/demc',exist_ok=True)
def piece(z,x,y):
  n=2**z
  if not 0<=y<n: return np.zeros((256,256),np.int16)
  x%=n;f=f'{DATA}/demc/{z}_{x}_{y}.npy'
  if os.path.exists(f):
    try: return np.load(f)
    except Exception: pass
  a=fetch(z,x,y);np.save(f+f'.{threading.get_ident()}.npy',a);os.replace(f+f'.{threading.get_ident()}.npy',f);return a
def dem(z,x,y,pad=P,size=512):
  """metres for a tile of 512 pixels and what is around it"""
  zd=z+1
  if zd<=6:
    a=world(zd);N=256*2**zd;xs=(np.arange(x*512-pad,(x+1)*512+pad))%N;ys=np.clip(np.arange(y*512-pad,(y+1)*512+pad),0,N-1);return np.asarray(a[ys])[:,xs].astype(np.float32)
  q=min(zd,14);f=2**(zd-q);X0,Y0=x*512-pad,y*512-pad;X1,Y1=(x+1)*512+pad,(y+1)*512+pad
  if f==1:
    tx0,tx1,ty0,ty1=X0//256,(X1-1)//256,Y0//256,(Y1-1)//256
    M=np.vstack([np.hstack([piece(q,i,j) for i in range(tx0,tx1+1)]) for j in range(ty0,ty1+1)]);return M[Y0-ty0*256:Y1-ty0*256,X0-tx0*256:X1-tx0*256].astype(np.float32)
  raise ValueError
def lit(z,x,y,keep=0,h=None,**k):
  if h is None: h=np.maximum(dem(z,x,y),0)
  n=2**z*512;lat=np.arctan(np.sinh(math.pi*(1-2*(np.arange(y*512-P,(y+1)*512+P)+.5)/n)));res=(40075016.7/n*np.cos(lat))[:,None].astype(np.float32)
  m=float(res.mean());mid=.05*(2200/min(m,9000))**.42
  # crumpled paper: one clear scale of ridges and a little of the big shape behind it
  o=dict(mid=mid,exag=.27/mid,flat=(.05*mid,.26*mid),height=(150,3000,.66 if z<7 else .82),scales=((2.0 if z<5 else 2.2 if z<9 else 2.8,.8),(6 if z<9 else 7,.2)),r=5 if z<4 else 7,q=8.,turn=24,even=.74);o.update(k)
  g=G(h,2.2);sl=np.hypot(np.gradient(g,axis=1),np.gradient(g,axis=0))/res
  if (sl>o['flat'][1]*.55).mean()<.003: return None # flat land: nothing to draw
  e=P-keep;return shade(h,res,**o)[e:-e,e:-e] if e else shade(h,res,**o)
def deep(z,x,y,keep=24):
  h=dem(z,x,y);land=G((h>=0).astype(np.float32),2.5);d=G(np.maximum(-h,0),{0:3,1:3.5,2:4,3:5,4:6}.get(z,7));e=P-keep;return np.where(land>.5,0,d)[e:-e,e:-e]
SHADE=(-.07,-.18,-.34);LIGHT=(.085,.22);DEEP=(160,1900,3900)
def tile(z,x,y,**k):
  """one layer: 1-3 the sea going down in steps, 4-5 faces in the light, 6-8 faces in the shade. Each level is one more sheet of very thin paper"""
  keep=24;n9=z>=9;h=np.maximum(dem(z,x,y),0);off=np.array([keep-.5,keep-.5],np.float32);a=dict(eps=.4,least=130 if n9 else 42,hole=130 if n9 else 42);n=[]
  if z<=8:
    d=deep(z,x,y,keep);n+=[(i+1,polys(d,t,8,off,eps=.6,least=260,hole=260)) for i,t in enumerate(DEEP)]
  v=lit(z,x,y,keep=keep,h=h,**k)
  if v is not None:
    v=G(v,1.5 if n9 else .9);n+=[(i+4,polys(v,t,8,off,**a)) for i,t in enumerate(LIGHT)]+[(i+6,polys(-v,-t,8,off,**a)) for i,t in enumerate(SHADE)]
  return mvt.layer('light',[q for q in n if q[1]]) if any(q[1] for q in n) else b''
def warm(z,x,y):
  """fetch the heights ahead, so that the drawing does not have to wait for them"""
  if z>=6: dem(z,x,y)
