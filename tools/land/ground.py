"""Ground shapes for one map tile, for any place on Earth. Far away from the world fields, close by straight from ESA's pictures."""
import numpy as np,cv2,math,os,sys,threading
DATA=os.environ.get('DISHA_LAND','data') # where get.py and fields.py left the numbers
from shapely.geometry import Polygon,box
import mvt
from shapes import polys
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_MAX_RETRY='3',GDAL_HTTP_RETRY_DELAY='1',CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif',GDAL_CACHEMAX='400',VSI_CACHE='TRUE')
import rasterio
from rasterio.windows import from_bounds,Window
PAD=14;EXT=4096;ALL=box(-64,-64,4160,4160);FAR=6;CELLS=lambda z:224 if z>=10 else 192 # cells in a tile, and around it; up to FAR from the world fields
NAMES=('green','tree','snow','town','moss','land')
_pyr={}
def pyramid(n):
  if n not in _pyr:
    a=np.load(f'{DATA}/w_{n}.npy');p=[a]
    for _ in range(7): a=cv2.resize(a,(a.shape[1]//2,a.shape[0]//2),interpolation=cv2.INTER_AREA);p.append(a)
    _pyr[n]=p
  return _pyr[n]
def grid(z,x,y,pad=PAD):
  """longitudes and latitudes of the cell middles"""
  c=CELLS(z);n=2**z*c;X=(np.arange(-pad,c+pad)+.5+x*c)/n;Y=(np.arange(-pad,c+pad)+.5+y*c)/n
  return X*360-180,np.degrees(np.arctan(np.sinh(math.pi*(1-2*Y))))
def far(z,x,y):
  lon,lat=grid(z,x,y);d=360/(2**z*CELLS(z));k=max(0,min(7,int(math.floor(math.log2(d/.025/1.1)+.5)))) if d>.025 else 0
  out={}
  for n in NAMES:
    a=pyramid(n)[k];s=.025*2**k;mx=((lon+180)%360)/s-.5;my=(84-lat)/s-.5
    gx,gy=np.meshgrid(mx.astype(np.float32),my.astype(np.float32));out[n]=cv2.remap(a,gx,gy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype(np.float32)/250
    if n=='snow': out[n][lat<-60]=1
    if n in('tree','moss','town'): out[n][lat<-60]=0
  return out
_ds={};_lk=threading.Lock()
def ds(u):
  key=(threading.get_ident(),u)
  if key not in _ds:
    try: _ds[key]=rasterio.open('/vsicurl/'+u)
    except rasterio.errors.RasterioIOError: _ds[key]=None
  return _ds[key]
nm=lambda la,lo:f"{'N' if la>=0 else 'S'}{abs(la):02d}{'E' if lo>=0 else 'W'}{abs(lo):03d}"
WC=lambda la,lo:f'https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{nm(la,lo)}_Map.tif'
ND=lambda la,lo:f"https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/ndvi/2021/{'N' if la>=0 else 'S'}{abs(la):02d}/ESA_WorldCover_10m_2021_v200_{nm(la,lo)}_NDVI.tif"
def mosaic(f,step,box,res,bands):
  """a box of the degree grid at 'res' degrees from tiles of 'step' degrees, nearest overview"""
  w,s,e,n=box;W=int(round((e-w)/res));H=int(round((n-s)/res));o=np.zeros((len(bands),H,W),np.uint8)
  for la in range(int(math.floor(s/step))*step,int(math.ceil(n/step))*step,step):
    for lo in range(int(math.floor(w/step))*step,int(math.ceil(e/step))*step,step):
      d=ds(f(la,lo))
      if d is None: continue
      a,b=max(w,lo),min(e,lo+step);c,g=max(s,la),min(n,la+step)
      x0,x1=int(round((a-w)/res)),int(round((b-w)/res));y0,y1=int(round((n-g)/res)),int(round((n-c)/res))
      if x1<=x0 or y1<=y0: continue
      px=step/d.width;win=Window((a-lo)/px,(la+step-g)/px,(b-a)/px,(g-c)/px)
      o[:,y0:y1,x0:x1]=d.read(bands,window=win,out_shape=(len(bands),y1-y0,x1-x0),resampling=rasterio.enums.Resampling.nearest)
  return o
def near(z,x,y):
  lon,lat=grid(z,x,y);d=360/(2**z*CELLS(z));r0=1/12000;k=max(0,min(5,int(math.floor(math.log2(d/r0/2.6))))) # two to three pictures cells in one of ours
  res=r0*2**k;w=math.floor((lon[0]-2*d)/res)*res;e=math.ceil((lon[-1]+2*d)/res)*res;s=math.floor((lat[-1]-2*d)/res)*res;n=math.ceil((lat[0]+2*d)/res)*res
  c=mosaic(WC,3,(w,s,e,n),res,[1])[0];v=mosaic(ND,1,(w,s,e,n),res,[1,2]).astype(np.float32)
  known=v[0]>0;g=.65*(v[1]/125-1)+.35*(v[0]/125-1);cls=np.zeros(101,np.float32)
  for q,t in ((10,.62),(20,.3),(30,.36),(40,.42),(50,.3),(60,.06),(90,.5),(95,.62),(100,.34)): cls[q]=t
  g=np.where(known&(v[0]<255),g,cls[np.minimum(c,100)]);land=((c>0)&(c!=80)).astype(np.float32)
  wet=1-land;g=np.where(land>0,g,0)
  sg=max(.6,d/res*.42);B=lambda a:cv2.GaussianBlur(a,(0,0),sg)
  mx=((lon-w)/res-.5).astype(np.float32);my=((n-lat)/res-.5).astype(np.float32);gx,gy=np.meshgrid(mx,my)
  R=lambda a:cv2.remap(a,gx,gy,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
  L=R(B(land));T=np.maximum(L,.04);out={}
  def fill(a): # water says nothing about the ground beside it
    q=R(B(a*land))/T;t=np.clip(L/.25,0,1)
    far1=cv2.GaussianBlur(R(B(a*land)),(0,0),6)/np.maximum(cv2.GaussianBlur(L,(0,0),6),.02);return q*t+far1*(1-t)
  out['green']=fill(g)
  for q,ks in (('tree',(10,95)),('snow',(70,)),('town',(50,)),('moss',(100,))): out[q]=fill(np.isin(c,ks).astype(np.float32))
  out['land']=L;out['cell']=d*111320*math.cos(math.radians(float(lat.mean())));return out
S=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
GB=lambda a,s:cv2.GaussianBlur(a,(0,0),s) if s>.25 else a
STEPS=(.16,.25,.345,.44,.54)
def tile(z,x,y,steps=STEPS,trees=(.33,.66)):
  f=far(z,x,y) if z<=FAR else near(z,x,y)
  g=f['green']+.10*f['moss'];g=GB(g,1.15 if z<9 else 1.5 if z<10 else 2.4);t=GB(f['tree'],.95);sn=GB(f['snow'],.9);u=f['town']
  if z>FAR:
    m=f['cell'];big=GB(u,max(.9,110/m)) # a town is one place, not every roof of it
    U=np.maximum(GB(u,.9)*.9,big*1.15);t=t*(1-.85*S(.28,.5,big))
  else: U=GB(u,1.0)
  sc=EXT/CELLS(z);off=np.array([PAD-.5,PAD-.5],np.float32);P=lambda a,th,**k:polys(a,th,sc,off,fine=2 if z>=10 else 1,**k)
  # one layer, bottom to top: 1-5 how green, 6-7 trees, 8-9 snow, 10 towns. Each shape lies on the one before.
  big=22 if z>=10 else 9
  n=[(i+1,P(g,v,least=big,hole=big)) for i,v in enumerate(steps)]+[(i+6,P(t,v,least=14 if z>=10 else 7)) for i,v in enumerate(trees)]
  n+=[(8,P(sn,.32,least=6)),(9,P(sn,.7,least=6)),(10,P(U,.3 if z>FAR else .34,least=18 if z>=10 else 15 if z>7 else 4))]
  # what lies under a shape that covers the whole square is never seen: leave it out
  for i in range(len(n)-1,0,-1):
    if any(len(p)==1 and Polygon(p[0]).contains(ALL) for p in n[i][1]): n=n[i:];break
  return mvt.layer('land',[q for q in n if q[1]])
