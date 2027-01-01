"""Mountain shading that belongs to a flat map: the land's big shapes as clean faces with clear ridges, nothing on
flat ground, and never black. Numbers are in pixels of the picture, so the same look holds at every zoom."""
import numpy as np,cv2,math
from numba import njit,prange
G=lambda a,s:cv2.GaussianBlur(a,(0,0),s,borderType=cv2.BORDER_REFLECT)
@njit(parallel=True,fastmath=True,cache=True)
def kuwahara(a,b,r,q):
  """Each spot takes the mean of the calmest of eight sectors around it: faces become smooth, edges stay sharp."""
  H,W=a.shape;oa=np.empty_like(a);ob=np.empty_like(b);K=8
  pts=[]
  for dy in range(-r,r+1):
    for dx in range(-r,r+1):
      d=math.sqrt(dx*dx+dy*dy)
      if d<=r: pts.append((dy,dx,d))
  n=len(pts);DY=np.empty(n,np.int64);DX=np.empty(n,np.int64);WT=np.zeros((n,K),np.float32)
  for i in range(n):
    dy,dx,d=pts[i];DY[i]=dy;DX[i]=dx;g=math.exp(-d*d/(2*(r*.5)**2))
    for k in range(K):
      if d<.5: WT[i,k]=g;continue
      t=math.atan2(dy,dx)-k*2*math.pi/K;t=(t+math.pi)%(2*math.pi)-math.pi
      c=math.cos(t)
      if c>0.55: WT[i,k]=g*((c-.55)/.45)**.7
  for y in prange(H):
    for x in range(W):
      na=0.;nb=0.;nw=0.
      for k in range(K):
        sa=0.;sb=0.;s2=0.;w=0.
        for i in range(n):
          v=WT[i,k]
          if v==0: continue
          yy=min(H-1,max(0,y+DY[i]));xx=min(W-1,max(0,x+DX[i]))
          p=a[yy,xx];u=b[yy,xx];sa+=v*p;sb+=v*u;s2+=v*(p*p+u*u);w+=v
        sa/=w;sb/=w;s2=s2/w-sa*sa-sb*sb
        g=1./(1e-7+max(s2,0.))**q
        na+=g*sa;nb+=g*sb;nw+=g
      oa[y,x]=na/nw;ob[y,x]=nb/nw
  return oa,ob
def smooth(a,b,x):
  t=np.clip((x-a)/(b-a),0,1);return t*t*(3-2*t)
def shade(h,res,scales=((1.8,.45),(5,.35),(12,.3)),exag=5.,r=5,q=3.,az=318.,alt=48.,turn=42.,flat=(.0025,.012),height=(200,3200,.6),even=.62,mid=.05,wide=(14,26,18),gain=.62,body=.10,pair=34):
  """h: metres (sea as 0), res: metres per pixel (array or number). -> light in [-1, 1]; 0 is flat ground."""
  h=h.astype(np.float32);gx=gy=0
  for s,w in scales:
    a=G(h,s);dx=cv2.Sobel(a,cv2.CV_32F,1,0,ksize=3)/8/res;dy=cv2.Sobel(a,cv2.CV_32F,0,1,ksize=3)/8/res
    gx=gx+w*dx;gy=gy+w*dy
  if r: gx,gy=kuwahara(gx.astype(np.float32),gy.astype(np.float32),r,q)
  # gentle hills count for more than their slope, and walls for less: the Ghats show, and the Himalaya does not shout
  m=np.sqrt(gx*gx+gy*gy);k=(np.maximum(m,1e-6)/mid)**(even-1);k=np.minimum(k,3.2);gx,gy=gx*k,gy*k;sl=m
  # the light comes from the upper left, but turns a little so that it crosses each range instead of running along it
  B=G(h,wide[0]);bx=cv2.Sobel(B,cv2.CV_32F,1,0,ksize=3);by=cv2.Sobel(B,cv2.CV_32F,0,1,ksize=3)
  xx,yy,xy=G(bx*bx,wide[1]),G(by*by,wide[1]),G(bx*by,wide[1]);th=.5*np.arctan2(2*xy,xx-yy) # direction across the range (image axes)
  co=np.sqrt((xx-yy)**2+4*xy*xy)/(xx+yy+1e-3) # how clear that direction is
  base=math.radians(az-90) # as an image angle: 0 is right, clockwise down
  d=th-base;d=(d+math.pi/2)%math.pi-math.pi/2 # nearest of the two ways across
  lim=math.radians(turn);d=np.clip(d,-lim,lim)*co
  c,s=G(np.cos(2*d),wide[2]),G(np.sin(2*d),wide[2]);ang=base+.5*np.arctan2(s,c)
  ex=exag;nx,ny=-gx*ex,-gy*ex;nn=np.sqrt(1+nx*nx+ny*ny);A=math.radians(alt)
  lit=(math.cos(A)*(nx*np.cos(ang)+ny*np.sin(ang))+math.sin(A))/nn
  v=lit-math.sin(A);v=np.where(v>0,v/(1-math.sin(A))*gain,v/math.sin(A))
  v=v*smooth(flat[0],flat[1],sl)-body*smooth(flat[1]*1.3,flat[1]*4.2,G(sl.astype(np.float32),2.2)) # steep land as a whole is a breath darker, so a lit face is never a pale stain
  if pair: # a lit face with no shade beside it is a pale stain: light only where there is shade near
    a=G(np.maximum(v,0).astype(np.float32),pair);b=G(np.maximum(-v,0).astype(np.float32),pair);v=np.where(v>0,v*smooth(.04,.42,b/(a+b+1e-4)),v)
  lo,hi,mn=height;v*=mn+(1-mn)*smooth(lo,hi,G(h,6))
  return np.clip(v,-1,1).astype(np.float32)
