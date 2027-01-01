"""A small writer for vector tiles: polygons only, one number 's' on each feature."""
import numpy as np
def vint(n):
  o=bytearray()
  while n>127: o.append((n&127)|128);n>>=7
  o.append(n);return bytes(o)
def key(f,w): return vint(f<<3|w)
def ld(f,b): return key(f,2)+vint(len(b))+b
def packed(a):
  """unsigned numbers as varints, quickly"""
  a=np.asarray(a,np.uint64);n=len(a)
  if not n: return b''
  cols=[(a>>np.uint64(7*i))&np.uint64(127) for i in range(5)];more=[a>=np.uint64(1)<<np.uint64(7*(i+1)) for i in range(5)]
  M=np.zeros((n,5),np.uint8);K=np.zeros((n,5),bool);K[:,0]=True
  for i in range(5):
    M[:,i]=cols[i].astype(np.uint8)|(more[i].astype(np.uint8)<<7)
    if i: K[:,i]=more[i-1]
  return M[K].tobytes()
zz=lambda d:((d<<1)^(d>>63)).astype(np.uint64)
def geometry(polys):
  """polys: [[outer, hole, ...], ...] of int arrays (n,2), not closed"""
  out=[];cur=np.zeros(2,np.int64)
  for p in polys:
    for i,r in enumerate(p):
      r=np.asarray(r,np.int64);x,y=r[:,0],r[:,1];A=(x*np.roll(y,-1)-np.roll(x,-1)*y).sum()
      if (A<0)!=(i>0): r=r[::-1]
      d=np.diff(np.vstack([cur,r]),axis=0);z=zz(d.ravel());n=len(r)
      out+=[np.array([9],np.uint64),z[:2],np.array([(n-1)<<3|2],np.uint64),z[2:],np.array([15],np.uint64)];cur=r[-1]
  return packed(np.concatenate(out)) if out else b''
def layer(name,feats,extent=4096):
  """feats: [(s, polys)]"""
  vals=sorted({s for s,_ in feats});body=ld(1,name.encode())
  for s,p in feats:
    g=geometry(p)
    if g: body+=ld(2,ld(2,packed([0,vals.index(s)]))+key(3,0)+vint(3)+ld(4,g))
  body+=ld(3,b's')
  for v in vals: body+=ld(4,key(5,0)+vint(v))
  return ld(3,body+key(5,0)+vint(extent)+key(15,0)+vint(2))
def read(data):
  """back to [(name, [(s, polys)])], for what this writer made"""
  def fields(b):
    i=0;n=len(b)
    while i<n:
      k=sh=0
      while True:
        c=b[i];i+=1;k|=(c&127)<<sh;sh+=7
        if c<128: break
      v=sh=0
      while True:
        c=b[i];i+=1;v|=(c&127)<<sh;sh+=7
        if c<128: break
      if k&7==2: yield k>>3,b[i:i+v];i+=v
      else: yield k>>3,v
  def numbers(b):
    a=np.frombuffer(b,np.uint8).astype(np.int64);end=np.flatnonzero(a<128);start=np.r_[0,end[:-1]+1];at=np.arange(len(a))-np.repeat(start,end-start+1)
    return np.add.reduceat((a&127)<<(7*at),start) if len(a) else a
  out=[]
  for f,l in fields(data):
    name='';feats=[];vals=[]
    for g,v in fields(l):
      if g==1: name=v.decode()
      elif g==2: feats.append(v)
      elif g==4: vals.append(next(fields(v))[1])
    L=[]
    for q in feats:
      tag=geo=None
      for g,v in fields(q):
        if g==2: tag=numbers(v)
        elif g==4: geo=numbers(v)
      polys=[];i=0;cur=np.zeros(2,np.int64);d=(geo>>1)^-(geo&1)
      while i<len(geo):
        first=d[i+1:i+3];n=int(geo[i+3]>>3);r=np.cumsum(np.vstack([cur+first,d[i+4:i+4+2*n].reshape(-1,2)]),0);cur=r[-1];i+=5+2*n
        x,y=r[:,0],r[:,1]
        if (x*np.roll(y,-1)-np.roll(x,-1)*y).sum()>0: polys.append([r])
        else: polys[-1].append(r)
      L.append((int(vals[tag[1]]),polys))
    out.append((name,L))
  return out
