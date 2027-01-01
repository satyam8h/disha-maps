import shapely.ops
import numpy as np,shapely,struct,os,sys,pickle,collections,math,time
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
STEP=20.;NEAR=40.;OFFSET=90.;MINRUN=100.;JOIN=60.
D='/home/claude/big/'
NAMES=sorted(os.listdir('/home/claude/w/rd'))
# In the hills many lines were drawn a little beside the road, and footpaths are on the list as tracks
HILLS=np.array([n in('ArunachalPradesh','HimachalPradesh','JammuAndKashmir','Ladakh','Manipur','Meghalaya','Mizoram','Nagaland','Sikkim','Uttarakhand') for n in NAMES])
C=None
def load():
    global C,AR,ART
    X=[];N=[];K=[];I=[];S=[]
    for s in range(29):
        z=np.load(f'{D}c_{s}.npz');X.append(z['x']);N.append(z['n']);K.append(z['k']);I.append(z['i']);S.append(np.full(len(z['n']),s,np.int8))
    x=np.vstack(X);n=np.concatenate(N);st=np.concatenate([[0],np.cumsum(n)])
    lo=np.minimum.reduceat(x,st[:-1]);hi=np.maximum.reduceat(x,st[:-1])
    C=dict(x=x,n=n,st=st,k=np.concatenate(K),i=np.concatenate(I),s=np.concatenate(S),lo=lo,hi=hi,f=x[st[:-1]])
    a=pickle.load(open(D+'areas.pkl','rb')) if os.path.exists(D+'areas.pkl') else []
    AR=(np.array([k for k,_ in a]),shapely.from_wkb(np.array([g for _,g in a],object)))
    ART=shapely.STRtree(AR[1])
def osm(w,s,e,n,fx):
    L=[];seen=set()
    for i in range(math.floor(w*2),math.floor(e*2)+1):
        for j in range(math.floor(s*2),math.floor(n*2)+1):
            p=f'{D}osm/{i}_{j}.bin'
            if not os.path.exists(p): continue
            b=np.fromfile(p,'<i4');at=0;m=len(b)
            while at<m:
                c,k=b[at],b[at+1];q=b[at+2:at+2+2*k].reshape(-1,2);at+=2+2*k
                key=(int(q[0,0]),int(q[0,1]),int(q[-1,0]),int(q[-1,1]),int(k))
                if key in seen: continue
                seen.add(key);L.append(q)
    if not L: return np.empty((0,2)),np.empty(0,int)
    n=np.array([len(q) for q in L]);P=fx(np.vstack(L)/1e7);return P,n
def lines(P,n):
    # pieces of at most 12 points, so that the tree finds them fast
    st=np.concatenate([[0],np.cumsum(n)]);idx=[];par=[];c=0
    a=np.arange(len(P));li=np.repeat(np.arange(len(n)),n);pos=a-np.repeat(st[:-1],n)
    grp=pos//11;last=pos==np.repeat(n,n)-1
    share=(pos%11==0)&(pos>0) # a point where pieces meet is in both
    only=share&last
    i1=np.concatenate([a[~only],a[share]]);g1=np.concatenate([(li*100000+grp)[~only],(li*100000+grp-1)[share]])
    # order
    o=np.lexsort((i1,g1));i1=i1[o];g1=g1[o];_,inv,cnt=np.unique(g1,return_inverse=True,return_counts=True)
    ok=cnt[inv]>1;i1=i1[ok];_,inv=np.unique(g1[ok],return_inverse=True)
    return shapely.linestrings(P[i1],indices=inv)
def cell(key):
    cx,cy=key;t0=time.time()
    own=np.nonzero((np.floor(C['f'][:,0])==cx)&(np.floor(C['f'][:,1])==cy))[0]
    if not len(own): return key,[],{}
    w,s=np.maximum(C['lo'][own].min(0),[cx-.7,cy-.7])-.01;e,n=np.minimum(C['hi'][own].max(0),[cx+1.7,cy+1.7])+.01
    k=math.cos(math.radians(cy+.5))*111320
    fx=lambda a:np.column_stack([(a[:,0]-cx)*k,(a[:,1]-cy)*110800]);back=lambda a:np.column_stack([a[:,0]/k+cx,a[:,1]/110800+cy])
    near=np.nonzero((C['lo'][:,0]<e)&(C['hi'][:,0]>w)&(C['lo'][:,1]<n)&(C['hi'][:,1]>s))[0]
    isown=np.isin(near,own)
    tot=C['n'][near];ix=np.repeat(C['st'][near]-np.concatenate([[0],np.cumsum(tot)[:-1]]),tot)+np.arange(tot.sum())
    G=shapely.linestrings(fx(C['x'][ix]),indices=np.repeat(np.arange(len(near)),tot))
    rawn=tot;G=shapely.simplify(G,3.);ln=shapely.length(G)
    # lines drawn by guess: two or three points over kilometres
    cc,ci=shapely.get_coordinates(G,return_index=True);sg=np.hypot(*(cc[1:]-cc[:-1]).T);sg[ci[1:]!=ci[:-1]]=0
    mx=np.zeros(len(G));np.maximum.at(mx,ci[1:],sg)
    crude=(ln<1)|((mx>2500))|((mx>900)&(mx>.45*ln)&(rawn<=4))
    stats=collections.defaultdict(float)
    
    for z_,v_ in zip(C['s'][near[crude&isown]],ln[crude&isown]): stats[int(z_),'crude']+=v_
    good=np.nonzero(~crude)[0];G=G[good];ln=ln[good];near=near[good];isown=isown[good]
    if not isown.any(): return key,[],{}
    # best first
    o=np.lexsort((near,-ln,C['k'][near]));G=G[o];ln=ln[o];near=near[o];isown=isown[o]
    m=np.maximum(1,np.ceil(ln/STEP)).astype(int)+1;ri=np.repeat(np.arange(len(G)),m);ps=np.concatenate([[0],np.cumsum(m)]);pos=np.arange(ps[-1])-np.repeat(ps[:-1],m)
    at=pos*np.repeat(ln/(m-1),m);P=shapely.line_interpolate_point(G[ri],at);XY=shapely.get_coordinates(P)
    OP,on=osm(w,s,e,n,fx);d=np.full(len(P),999.);T=None
    if len(on):
        OL=lines(OP,on);T=shapely.STRtree(OL)
        q,dd=T.query_nearest(P,max_distance=300,return_distance=True,all_matches=False);d[q[0]]=dd
    st=C['s'][near][ri]
    ow=isown[ri];wt=np.repeat(ln/(m-1),m)
    for b,(lo,hi) in enumerate([(0,15),(15,40),(40,90),(90,1e9)]):
        v=np.bincount(st[ow&(d>=lo)&(d<hi)],wt[ow&(d>=lo)&(d<hi)],29)
        for z in np.nonzero(v)[0]: stats[int(z),b]+=v[z]
    cov=d<NEAR
    # no village road belongs in an airport or the army's ground, or runs far through a lake
    bad=np.zeros(len(P),np.int8)
    box=shapely.box(w,s,e,n);hit=ART.query(box,predicate='intersects')
    if len(hit):
        free=np.nonzero(~cov)[0]
        if len(free):
            LL=shapely.points(back(XY[free]));tt=shapely.STRtree(LL)
            for code,kind in((1,'air'),(1,'mil'),(2,'water')):
                h=hit[AR[0][hit]==kind]
                if len(h):
                    r=tt.query(AR[1][h],predicate='contains')[1];bad[free[r]]=np.where(bad[free[r]]==1,1,code)
    bad_w=bad==2;bad=bad==1
    chg=np.nonzero(np.diff(np.concatenate([[0],(bad_w).astype(int),[0]])))[0]
    for a,b in zip(chg[::2],chg[1::2]):
        if (b-a)*STEP>80: bad[a:b]=True
    # a line that misses the roads we know, where it runs along them, is not to be trusted where we know none
    g=np.abs(np.diff(d,append=d[-1:]));g[ps[1:]-1]=g[ps[1:]-2];along=g<8. # (not where it only meets or crosses one)
    w1=np.bincount(ri,wt*(along&(d<15)),len(G));w2=np.bincount(ri,wt*(along&(d<90)),len(G));off=(w2>150)&(w1<.5*w2)
    off|=HILLS[C['s'][near]]&(C['k'][near]==7)
    for z,v in enumerate(np.bincount(st[ow&off[ri]&~cov],wt[ow&off[ri]&~cov],29)):
        if v: stats[z,'beside']+=v
    # repeats inside the list itself
    u=np.nonzero(~cov&~bad&~off[ri])[0]
    dup=np.zeros(len(P),bool)
    if len(u):
        U=XY[u];tr=cKDTree(U);dd,nn=tr.query(U,k=min(14,len(u)),distance_upper_bound=23.)
        if dd.ndim==1: dd=dd[:,None];nn=nn[:,None]
        ok=nn<len(u);nb=u[np.minimum(nn,len(u)-1)]
        r0=ri[u][:,None];rn=ri[nb];low=ok&((rn<r0)|((rn==r0)&(pos[nb]<pos[u][:,None]-4)))
        dup[u]=low.any(1)
    for z,v in enumerate(np.bincount(st[ow&dup],wt[ow&dup],29)):
        if v: stats[z,'dup']+=v
    for z,v in enumerate(np.bincount(st[ow&bad&~cov],wt[ow&bad&~cov],29)):
        if v: stats[z,'place']+=v
    keep=~(cov|dup|bad|off[ri])
    runs=[]
    kk=np.concatenate([[0],(keep).astype(int),[0]])
    # runs, road by road
    edge=np.nonzero((np.diff(ri)!=0))[0]+1
    brk=np.zeros(len(P)+1,bool);brk[edge]=True;brk[0]=brk[-1]=True
    start=np.nonzero(keep&(np.concatenate([[True],~keep[:-1]])|brk[:-1]))[0];end=np.nonzero(keep&(np.concatenate([~keep[1:],[True]])|brk[1:]))[0]
    # across a crossing the road goes on
    R=[]
    for a,b in zip(start,end):
        if R and ri[R[-1][0]]==ri[a] and (at[a]-at[R[-1][1]])<=90 and not bad[R[-1][1]:a].any(): R[-1][1]=b
        else: R.append([a,b])
    res=[]
    for a,b in R:
        L=at[b]-at[a];r=ri[a];z=int(C['s'][near[r]])
        if L<MINRUN: stats[z,'short']+=L*isown[r];continue
        if d[a:b+1].max()<OFFSET and L>60: stats[z,'offset']+=L*isown[r];continue
        if np.median(d[a:b+1])<(150 if HILLS[z] else 62): stats[z,'offset']+=L*isown[r];continue
        res.append((a,b,r,z))
    if not res: return key,[],dict(stats)
    Ls=[];
    for a,b,r,z in res:
        g=shapely.ops.substring(G[r],at[a],at[b]) if b>a else None
        Ls.append(shapely.get_coordinates(shapely.simplify(g,4.)))
    # join the ends: to a road that is there, else to another new one
    KL=shapely.linestrings(np.vstack(Ls),indices=np.repeat(np.arange(len(Ls)),[len(l) for l in Ls]));KT=shapely.STRtree(KL)
    joined=[];att=np.zeros(len(Ls),bool)
    ends=np.array([e for l in Ls for e in(l[0],l[-1])]);EP=shapely.points(ends)
    tgt=np.full((len(ends),2),np.nan);by=np.full(len(ends),-1)
    if T is not None:
        q,dd=T.query_nearest(EP,max_distance=JOIN,return_distance=True,all_matches=False)
        if q.shape[1]:
            c=shapely.get_coordinates(shapely.line_interpolate_point(OL[q[1]],shapely.line_locate_point(OL[q[1]],EP[q[0]])));tgt[q[0]]=c;by[q[0]]=-2;att[q[0]//2]=True
    q=KT.query(EP,predicate='dwithin',distance=45.);pairs=[]
    oth=q[1]!=q[0]//2;q=q[:,oth];pairs=q
    if q.shape[1]:
        dist=shapely.distance(EP[q[0]],KL[q[1]]);o=np.lexsort((dist,q[0]));q=q[:,o];dist=dist[o];f=np.unique(q[0],return_index=True)[1]
        for e1,l1,dd1 in zip(q[0][f],q[1][f],dist[f]):
            if by[e1]==-1 or(by[e1]==-2 and dd1<np.hypot(*(tgt[e1]-ends[e1]))*.5):
                c=shapely.get_coordinates(shapely.line_interpolate_point(KL[l1],shapely.line_locate_point(KL[l1],EP[e1])))[0];tgt[e1]=c;by[e1]=l1
    # also roads that cross
    X=KT.query(KL,predicate='intersects');ii=np.concatenate([pairs[0]//2,X[0]]);jj=np.concatenate([pairs[1],X[1]])
    nc,lab=connected_components(coo_matrix((np.ones(len(ii)),(ii,jj)),shape=(len(Ls),)*2),directed=False)
    if T is not None:
        r=T.query(KL,predicate='intersects')[0];att[r]=True
    clen=np.bincount(lab,shapely.length(KL),nc);catt=np.bincount(lab,att,nc)>0
    out=[]
    for i,(a,b,r,z) in enumerate(res):
        if not isown[r]: continue
        l=Ls[i];L=at[b]-at[a]
        if not catt[lab[i]] and clen[lab[i]]<2500: stats[z,'alone']+=L;continue
        h=[l]
        if by[2*i]!=-1: h=[tgt[2*i][None]]+h
        if by[2*i+1]!=-1: h=h+[tgt[2*i+1][None]]
        q=np.vstack(h);stats[z,'new']+=L
        out.append((z,int(C['k'][near[r]]),int(C['i'][near[r]]),back(q).astype('f8'),bool(catt[lab[i]])))
    stats[-1,'t']=time.time()-t0
    return key,out,dict(stats)
if __name__=='__main__':
    load()
    from multiprocessing import Pool
    f=np.floor(C['f']).astype(int);keys,cnt=np.unique(f,axis=0,return_counts=True);keys=[tuple(map(int,k)) for k in keys[np.argsort(-cnt)]]
    if len(sys.argv)>1: keys=[tuple(map(int,a.split(','))) for a in sys.argv[1:]]
    allr=[];S=collections.defaultdict(float);n=0
    with Pool(2,maxtasksperchild=12) as p:
        for k,o,s in p.imap_unordered(cell,keys):
            allr+=o;n+=1
            for a,b in s.items(): S[a]+=b
            if n%20==0 or len(keys)<5: print(n,len(keys),k,len(o),round(s.get((-1,'t'),0)),flush=True)
    pickle.dump((allr,dict(S)),open(D+('out.pkl' if len(sys.argv)<2 else 'try.pkl'),'wb'))
    names=sorted(os.listdir('/home/claude/w/rd'))
    print('roads',len(allr))
    for z in range(29):
        t=sum(S[z,b] for b in range(4))
        if t: print(names[z],*[round(S[z,b]/t*100,1) for b in range(4)],'| km total',round(t/1000),*[f'{q} {S[z,q]/1000:.0f}' for q in('crude','beside','dup','place','short','offset','alone','new')])
