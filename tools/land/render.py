"""Third (python3 render.py new): smooths that, and paints it with the mountains. sr.npy is Natural Earth's shaded
relief SR_LR.tif (public domain), read with rasterio and saved with numpy. The colours are in PAL."""
import numpy as np,cv2,math
F=np.load('frac.npy',mmap_mode='r');SR=np.load('sr.npy',mmap_mode='r')
hexs=lambda s:np.array([int(s[i:i+2],16) for i in(1,3,5)],float)
#      tree      shrub     grass     crop      built     bare      snow      wet       moss
PAL=dict(light=['#a9d09b','#dfe3c0','#e0e8c8','#d3e7c0','#e9e5dc','#f4e7ca','#fbfdff','#c3dfc4','#dde6d6'])
SIG=0.9 # blur, cells of 0.025 degrees
def prep():
  L=F[9].astype(np.float32)/250
  lb=cv2.GaussianBlur(L,(0,0),SIG);far=cv2.GaussianBlur(cv2.resize(L,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA),(0,0),5)
  W=np.lib.format.open_memmap('W.npy','w+',np.uint8,F.shape[1:] and (9,)+F.shape[1:])
  t=np.clip(lb/.25,0,1);lb=np.maximum(lb,.02);far=np.maximum(far,1e-4)
  for k in range(9):
    f=F[k].astype(np.float32)/250
    a=cv2.GaussianBlur(f,(0,0),SIG);a/=lb;a*=t
    b=cv2.GaussianBlur(cv2.resize(f,None,fx=.25,fy=.25,interpolation=cv2.INTER_AREA),(0,0),5)/far
    b=cv2.resize(b,(F.shape[2],F.shape[1]));b*=(1-t);a+=b
    W[k]=(a*250).clip(0,250)
  return W
def img(W,pal,x0,y0,x1,y1,n,strength=.42):
  """part of the world picture of n x n pixels (web mercator)"""
  xs=(np.arange(x0,x1)+.5)/n*360-180;ys=np.degrees(np.arctan(np.sinh(math.pi*(1-2*(np.arange(y0,y1)+.5)/n))))
  mx,my=np.meshgrid((xs+180)*40-.5,(84-ys)*40-.5);mx,my=mx.astype(np.float32),my.astype(np.float32)
  w=np.stack([cv2.remap(np.asarray(W[k]),mx,my,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE) for k in range(9)]).astype(np.float32)/250
  w[6][ys<-60]=1e3
  w=w**1.6;w/=w.sum(0)+1e-6
  cold=np.clip((ys-58)/10,0,1)[:,None]*w[5];w[5]-=cold # bare ground in the far north is grey rock and moss, not sand
  sea=(w.sum(0)+cold)<.02
  c=np.tensordot(np.stack([hexs(h) for h in pal]),w,((0,),(0,))).transpose(1,2,0)
  c+=cold[...,None]*hexs('#e6e8e3');c[sea]=hexs('#efede8')
  sx,sy=np.meshgrid((xs+180)*45-.5,(90-ys)*45-.5)
  s=cv2.remap(np.asarray(SR),sx.astype(np.float32),sy.astype(np.float32),cv2.INTER_CUBIC).astype(np.float32)-206
  d=(s/110)*strength;d=np.where(d>0,d*.6,d)[...,None]
  sh=np.array([74,70,58.]) # warm shade, never black
  c=np.where(d<0,c+(sh-c)*-d*.75,c+(255-c)*d*1.2)
  return c.clip(0,255).round().astype(np.uint8)
if __name__=='__main__':
  import sys
  W=prep() if len(sys.argv)>1 else np.load('W.npy',mmap_mode='r')
  n=8192;X=lambda lo:int((lo+180)/360*n);Y=lambda la:int((1-math.asinh(math.tan(math.radians(la)))/math.pi)/2*n)
  cv2.imwrite('ind.png',img(W,PAL['light'],X(62),Y(39),X(100),Y(5),n)[...,::-1])
  cv2.imwrite('wor.png',img(W,PAL['light'],0,0,1400,1400,1400)[...,::-1])
