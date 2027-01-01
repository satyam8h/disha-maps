"""Number fields -> clean, smooth shapes."""
import numpy as np,cv2,contourpy
def polys(f,t,scale,off,eps=.33,least=9,hole=9,fine=1):
  """where f > t. Points are cell middles; out: whole tile units"""
  if fine>1: # for looking at closer than it was made for: round shapes instead of corners
    h,w=f.shape;f=cv2.resize(f.astype(np.float32),None,fx=fine,fy=fine,interpolation=cv2.INTER_CUBIC);f=cv2.GaussianBlur(f,(0,0),fine*.55);off=(off+.5)*fine-.5;scale=scale/fine;least*=fine*fine;hole*=fine*fine;eps=eps*fine*.42
  q=contourpy.contour_generator(z=f,fill_type='OuterOffset',name='serial').filled(t,1e9);out=[]
  for pts,offs in zip(*q):
    rings=[]
    for i in range(len(offs)-1):
      r=pts[offs[i]:offs[i+1]-1]
      if len(r)<3: 
        if i==0: break
        continue
      x,y=r[:,0],r[:,1];A=abs((x*np.roll(y,-1)-np.roll(x,-1)*y).sum())/2
      if A<(hole if i else least):
        if i==0: break
        continue
      s=cv2.approxPolyDP(r.astype(np.float32)[:,None],eps,True)[:,0]
      if len(s)<3:
        if i==0: break
        continue
      k=np.round((s-off)*scale).astype(np.int64);k=k[np.any(k!=np.roll(k,1,0),1)]
      if len(k)<3:
        if i==0: break
        continue
      rings.append(k)
    if rings: out.append(rings)
  return out
