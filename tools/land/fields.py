"""The fields of the whole world at 0.025 degrees: what the ground is, 0..250."""
import numpy as np,cv2,sys
sys.path.insert(0,'.')
L='data/'
F=np.load(L+'frac.npy',mmap_mode='r');N=np.load(L+'ndvi.npy',mmap_mode='r')
H,W=F.shape[1:]
up=lambda a:cv2.resize(a,(W,H),interpolation=cv2.INTER_LINEAR) if a.shape!=(H,W) else a
def save(n,a): np.save(f'w_{n}.npy',np.clip(a,0,250).astype(np.uint8))
# greenness over the year: mostly the middle of it, partly the best season. 0..1 -> 0..250. Where it is not known: from the kind of land
half=lambda b:(lambda a:cv2.resize(a,(W,H),interpolation=cv2.INTER_AREA)/np.maximum(cv2.resize((a>0).astype(np.float32),(W,H),interpolation=cv2.INTER_AREA),.01))(np.asarray(N[b]).astype(np.float32))
p90=half(0);p50=half(1);known=(p90>1)
g=.65*(p50/125-1)+.35*(p90/125-1);del p50,p90
land=up(np.asarray(F[9]).astype(np.float32))/250
guess=np.zeros((H,W),np.float32)
for k,v in ((0,.62),(1,.3),(2,.36),(3,.42),(4,.3),(5,.06),(7,.5),(8,.34)): guess+=v*up(np.asarray(F[k]).astype(np.float32))/250
guess/=np.maximum(land,.05)
g=np.where(known,g,guess);del guess
# water and sea say nothing about the ground beside them: fill from the land around
w=np.clip(land,0,1)**2
def fill(a,w,ss=(1.2,4,14,45)):
  out=np.zeros_like(a);left=np.ones_like(a)
  for s in ss:
    k=1 if s<5 else 4 if s<20 else 8
    if k==1: n=cv2.GaussianBlur(a*w,(0,0),s);d=cv2.GaussianBlur(w,(0,0),s)
    else:
      z=(W//k,H//k);n=up(cv2.GaussianBlur(cv2.resize(a*w,z,interpolation=cv2.INTER_AREA),(0,0),s/k));d=up(cv2.GaussianBlur(cv2.resize(w,z,interpolation=cv2.INTER_AREA),(0,0),s/k))
    t=np.clip(d/.3,0,1)*left;out+=t*n/np.maximum(d,1e-3);left-=t
  return out/np.maximum(1-left,1e-3)
save('green',fill(g,w)*250);del g
for n,ks in (('tree',(0,7)),('snow',(6,)),('town',(4,)),('moss',(8,))):
  a=sum(up(np.asarray(F[k]).astype(np.float32))/250 for k in ks)/np.maximum(land,.05);save(n,fill(np.clip(a,0,1),w)*250);print(n,flush=True)
save('land',land*250)
