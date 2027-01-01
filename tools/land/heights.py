"""Elevation tiles (AWS Terrain Tiles, terrarium) of a box at one zoom -> int16 memmap, rows from the north."""
import numpy as np,sys,os,io,math,time,urllib.request,cv2
from concurrent.futures import ThreadPoolExecutor
def tx(lon,z): return (lon+180)/360*2**z
def ty(lat,z): return (1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*2**z
def box_tiles(box,z):
  w,s,e,n=box;m=2**z-1
  return max(0,int(tx(w,z))),max(0,int(ty(n,z))),min(m,int(tx(e,z)-1e-9)),min(m,int(ty(s,z)-1e-9))
def fetch(z,x,y):
  for k in range(4):
    try:
      b=urllib.request.urlopen(urllib.request.Request(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',headers={'User-Agent':'disha-maps relief (github.com/satyam8h)'}),timeout=40).read()
      a=cv2.imdecode(np.frombuffer(b,np.uint8),1)[...,::-1].astype(np.int32)
      return np.clip(a[...,0]*256+a[...,1]-32768,-12000,9000).astype(np.int16)
    except Exception as ex: err=ex;time.sleep(1+k)
  print('missing',z,x,y,err);return np.zeros((256,256),np.int16)
def grab(name,z,box,threads=24):
  x0,y0,x1,y1=box_tiles(box,z);f=f'dem/{name}.npy'
  if os.path.exists(f): return np.load(f,mmap_mode='r'),(z,x0,y0)
  M=np.lib.format.open_memmap(f+'.tmp.npy','w+',np.int16,((y1-y0+1)*256,(x1-x0+1)*256))
  ks=[(x,y) for y in range(y0,y1+1) for x in range(x0,x1+1)];t=time.time()
  def put(k):
    x,y=k;M[(y-y0)*256:(y-y0+1)*256,(x-x0)*256:(x-x0+1)*256]=fetch(z,x,y)
  with ThreadPoolExecutor(threads) as e: list(e.map(put,ks))
  M.flush();os.rename(f+'.tmp.npy',f);print(name,M.shape,len(ks),'tiles',round(time.time()-t),'s',flush=True)
  return np.load(f,mmap_mode='r'),(z,x0,y0)
if __name__=='__main__':
  grab('world6',6,(-180,-85,180,85))
