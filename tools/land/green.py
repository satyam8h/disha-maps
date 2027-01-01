import rasterio,numpy as np,os,time,sys,re,urllib.request
from concurrent.futures import ThreadPoolExecutor
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_HTTP_MULTIPLEX='YES',GDAL_HTTP_MAX_RETRY='4',GDAL_HTTP_RETRY_DELAY='2',CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif',GDAL_CACHEMAX='256')
H='https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/'
def name(la,lo): return f"{'N' if la>=0 else 'S'}{abs(la):02d}{'E' if lo>=0 else 'W'}{abs(lo):03d}"
def url(la,lo): return f"ndvi/2021/{'N' if la>=0 else 'S'}{abs(la):02d}/ESA_WorldCover_10m_2021_v200_{name(la,lo)}_NDVI.tif"
n=80 # cells of 0.0125 degrees
def one(k):
  f=f'n/{name(*k)}.npy'
  if os.path.exists(f): return 1
  try:
    with rasterio.open('/vsicurl/'+H+url(*k)) as d:
      a=d.read(out_shape=(d.count,n,n),resampling=rasterio.enums.Resampling.average); np.save(f,a); return 1
  except rasterio.errors.RasterioIOError as e:
    s=str(e); return 0 if '404' in s or 'does not exist' in s else s
if __name__=='__main__':
  os.makedirs('n',exist_ok=True)
  if sys.argv[1:]==['test']:
    t=time.time()
    with rasterio.open('/vsicurl/'+H+url(25,85)) as d: print(d.shape,d.count,d.dtypes,d.overviews(1),d.descriptions,d.tags(),d.nodata)
    print(one((25,85)),time.time()-t);a=np.load('n/N25E085.npy');print([ (b.min(),np.percentile(b,[5,50,95]),b.max()) for b in a])
