"""Downloads ESA WorldCover 2021 (CC BY 4.0) in cells of about 600 m: 2,651 pieces, a minute, 1 GB on disk as t/. Needs rasterio, numpy."""
import rasterio,numpy as np,os,time,sys
from concurrent.futures import ThreadPoolExecutor
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_MULTIPLEX='YES',GDAL_HTTP_MAX_RETRY='4',GDAL_HTTP_RETRY_DELAY='2',CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif',VSI_CACHE='TRUE')
B='/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_%s_Map.tif'
def name(la,lo): return f"{'N' if la>=0 else 'S'}{abs(la):02d}{'E' if lo>=0 else 'W'}{abs(lo):03d}"
n=600 # cells of 0.005 degrees
def one(k):
  f=f't/{name(*k)}.npy'
  if os.path.exists(f): return 1
  try:
    with rasterio.open(B%name(*k)) as d:
      a=d.read(1,out_shape=(n,n)); np.save(f,a); return 1
  except rasterio.errors.RasterioIOError as e:
    s=str(e)
    if '404' in s or 'does not exist' in s: np.save(f,np.zeros((1,1),np.uint8)); return 0
    return s
if __name__=='__main__':
  os.makedirs('t',exist_ok=True)
  if len(sys.argv)>1:
    t=time.time()
    with rasterio.open(B%'N24E084') as d: print(d.shape,d.overviews(1),d.block_shapes)
    print(one((24,84)),time.time()-t,np.unique(np.load('t/N24E084.npy'),return_counts=True))
  else:
    ks=[(a,o) for a in range(-60,84,3) for o in range(-180,180,3)]
    with ThreadPoolExecutor(40) as e: r=list(e.map(one,ks))
    print(sum(x==1 for x in r),sum(x==0 for x in r),[x for x in r if isinstance(x,str)][:3],sum(isinstance(x,str) for x in r))
