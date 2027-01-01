import sys,time,os,numpy as np
from concurrent.futures import ThreadPoolExecutor
from green import one
F=np.load('frac.npy',mmap_mode='r')[9]
ks=[]
for la in range(-56,80):
  for lo in range(-180,180):
    y=(84-la-1)*40;x=(lo+180)*40
    if 0<=y<5760-40 and F[y:y+40,x:x+40].mean()>1: ks.append((la,lo))
near=lambda k:0 if 60<=k[1]<100 and 0<=k[0]<40 else 1
ks.sort(key=lambda k:(near(k),abs(k[0])))
print(len(ks),sum(near(k)==0 for k in ks),flush=True)
t=time.time();bad=[]
with ThreadPoolExecutor(28) as e:
  for i,r in enumerate(e.map(one,ks)):
    if isinstance(r,str): bad.append((ks[i],r[:80]))
    if i%1000==0: print(i,round(time.time()-t),len(bad),flush=True)
print('done',round(time.time()-t),len(bad),bad[:5])
