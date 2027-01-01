"""Second: how much of every cell of 0.025 degrees is forest, fields, bare ground and so on -> frac.npy."""
import numpy as np,os
from get import name
C=5;N=600//C # 0.025 degrees
G=[[10,95],[20],[30],[40],[50],[60],[70],[90],[100]] # tree shrub grass crop built bare snow wet moss
W,H=360*40,144*40
out=np.zeros((len(G)+1,H,W),np.uint8)
for i,la in enumerate(range(-60,84,3)):
  for j,lo in enumerate(range(-180,180,3)):
    a=np.load(f't/{name(la,lo)}.npy')
    if a.size==1: continue
    b=a.reshape(N,C,N,C);y=H-(i+1)*N;x=j*N
    for k,g in enumerate(G): out[k,y:y+N,x:x+N]=np.round(np.isin(b,g).mean((1,3))*250)
    out[-1,y:y+N,x:x+N]=np.round((~np.isin(b,[0,80])).mean((1,3))*250)
np.save('frac.npy',out);print(out.shape,[round(float(o.mean()),2) for o in out])
