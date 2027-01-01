"""The roads that clean.py kept -> roads/11/x/y.pbf and roads/index.json.  tiles.py <out.pkl> <folder>"""
import sys,os,pickle,json,math,shutil,collections
import numpy as np,shapely
Z=11;E=8192;BUF=96
def varint(n):
    o=bytearray()
    while n>127: o.append(n&127|128);n>>=7
    o.append(n);return bytes(o)
zz=lambda n:(n<<1)^(n>>63)
field=lambda k,b:varint(k<<3|2)+varint(len(b))+b
def layer(groups):
    feats=b'';kinds=sorted(groups)
    for i,k in enumerate(kinds):
        g=bytearray();px=py=0
        for l in groups[k]:
            g+=varint(1<<3|1)+varint(zz(int(l[0,0])-px))+varint(zz(int(l[0,1])-py))+varint((len(l)-1)<<3|2)
            d=np.diff(l,axis=0)
            for a,b in d.tolist(): g+=varint(zz(a))+varint(zz(b))
            px,py=int(l[-1,0]),int(l[-1,1])
        feats+=field(2,field(2,varint(0)+varint(i))+varint(3<<3)+varint(2)+field(4,bytes(g)))
    return field(3,varint(15<<3)+varint(2)+field(1,b'roads')+feats+field(3,b'k')+b''.join(field(4,varint(5<<3)+varint(k)) for k in kinds)+varint(5<<3)+varint(E))
def main(src,out):
    R,_=pickle.load(open(src,'rb'));R=[r for r in R if r[0] not in (1,11,22)] # Arunachal Pradesh, Kerala, Sikkim: README.md
    T=collections.defaultdict(lambda:collections.defaultdict(list));n=2**Z
    for z,k,i,c,a in R:
        x=(c[:,0]+180)/360*n;y=(1-np.arcsinh(np.tan(np.radians(c[:,1])))/np.pi)/2*n
        kind=2 if k==7 else 1;L=None
        for tx in range(int(x.min()-BUF/E),int(x.max()+BUF/E)+1):
            for ty in range(int(y.min()-BUF/E),int(y.max()+BUF/E)+1):
                p=np.column_stack([(x-tx)*E,(y-ty)*E])
                if p.min()<-BUF or p.max()>E+BUF:
                    g=shapely.clip_by_rect(shapely.LineString(p),-BUF,-BUF,E+BUF,E+BUF)
                    ps=[shapely.get_coordinates(h) for h in shapely.get_parts(g) if h.geom_type=='LineString']
                else: ps=[p]
                for q in ps:
                    q=np.round(q).astype(int);q=q[np.concatenate([[True],(np.diff(q,axis=0)!=0).any(1)])]
                    if len(q)>1: T[tx,ty][kind].append(q)
    shutil.rmtree(out,ignore_errors=True);idx=collections.defaultdict(list);size=[]
    for (x,y),g in sorted(T.items()):
        os.makedirs(f'{out}/{Z}/{x}',exist_ok=True);b=layer(g);open(f'{out}/{Z}/{x}/{y}.pbf','wb').write(b);size.append(len(b))
        r=idx[x]
        if r and r[-1]==y-1: r[-1]=y
        else: r+=[y,y]
    json.dump({Z:idx},open(f'{out}/index.json','w'),separators=(',',':'))
    print('files',len(size),'MB',round(sum(size)/1e6,1),'largest KB',max(size)//1000,'median',int(np.median(size)))
main(*sys.argv[1:])
