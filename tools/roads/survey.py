# All government roads -> one file: numbers of coordinates, kind, state, id, name-hash
import shapefile,glob,os,numpy as np,collections,re
from multiprocessing import Pool
RD='/home/claude/w/rd';ds=sorted(os.listdir(RD))
RANK={'NH':0,'SH':1,'MDR':2,'RR(ODR)':3,'RR(VR)':4,'':5,'OT':6,'BR':4,'RR(TRACK)':7}
def job(s):
    d=ds[s];X=[];N=[];K=[];I=[]
    for p in glob.glob(f'{RD}/{d}/*.shp'):
        r=shapefile.Reader(p,encoding='latin1')
        for sr in r.iterShapeRecords():
            sh=sr.shape
            if not sh.points: continue
            rec=sr.record.as_dict();pa=list(sh.parts)+[len(sh.points)]
            for a,b in zip(pa,pa[1:]):
                q=np.array([t[:2] for t in sh.points[a:b]],float)
                if len(q)<2 or not(66<q[:,0].min() and q[:,0].max()<98 and 6<q[:,1].min() and q[:,1].max()<37.5): continue
                X.append(q);N.append(len(q));K.append(RANK.get(rec['RoadCatego'],5));I.append(int(rec['ER_ID'] or 0))
    np.savez(f'c_{s}.npz',x=np.vstack(X),n=np.array(N),k=np.array(K,np.int8),i=np.array(I));return d,len(N),sum(N)
if __name__=='__main__':
    with Pool(1) as p:
        for r in p.imap(job,range(len(ds))): print(*r)
