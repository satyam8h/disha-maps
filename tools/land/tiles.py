"""Last: python3 tiles.py ../../land 62 cuts the tiles, zoom 0 to 5. Two minutes."""
import os,sys,cv2,numpy as np
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
from render import img,PAL
out=sys.argv[1];Q=int(sys.argv[2]);W=np.load('W.npy',mmap_mode='r');T=512;tot={}
def strip(z,y):
  n=2**z*T;o=2 if z<5 else 1;a=img(W,PAL['light'],0,y*T*o,n*o,(y+1)*T*o,n*o) if z<4 else None
  t=0
  for x in range(2**z):
    b=a[:,x*T*o:(x+1)*T*o] if a is not None else img(W,PAL['light'],x*T*o,y*T*o,(x+1)*T*o,(y+1)*T*o,n*o)
    if o>1: b=cv2.resize(b,(T,T),interpolation=cv2.INTER_AREA)
    f=f'{out}/{z}/{x}/{y}.webp';os.makedirs(os.path.dirname(f),exist_ok=True);Image.fromarray(b).save(f,'WEBP',quality=Q,method=6);t+=os.path.getsize(f)
  return t
for z in range(6):
  with ThreadPoolExecutor(3) as e: print(z,sum(e.map(lambda y:strip(z,y),range(2**z)))//1024,'KB',flush=True)
