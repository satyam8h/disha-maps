# random kept roads of every state over satellite photos
import pickle,random,math,subprocess,os,sys,collections,numpy as np
from concurrent.futures import ThreadPoolExecutor
from PIL import Image,ImageDraw
src,per,seed=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]);os.makedirs('sat',exist_ok=True)
names=sorted(os.listdir('/home/claude/w/rd'));R,_=pickle.load(open(src,'rb'));random.seed(seed)
by=collections.defaultdict(list)
for r in R: by[r[0]].append(r)
only=sys.argv[4:]; pick=[(names[z],r) for z in sorted(by) if not only or names[z] in only for r in random.choices(by[z],weights=[math.hypot(*(q[3].max(0)-q[3].min(0)))+.001 for q in by[z]],k=per)]
Z=17;S=170
px=lambda c:np.column_stack([(c[:,0]+180)/360*2**Z*256,(1-np.arcsinh(np.tan(np.radians(c[:,1])))/np.pi)/2*2**Z*256])
def one(j):
    n,r=pick[j];p=px(r[3]);sg=np.hypot(*np.diff(p,axis=0).T);cu=np.concatenate([[0],np.cumsum(sg)]);t=(.2+.6*((j*7919%97)/97))*cu[-1];c=np.array([np.interp(t,cu,p[:,0]),np.interp(t,cu,p[:,1])])
    x0,y0=c-S;im=Image.new('RGB',(2*S,2*S))
    for a in range(int(x0//256),int((x0+2*S)//256)+1):
        for b in range(int(y0//256),int((y0+2*S)//256)+1):
            f=f'sat/{a}_{b}.jpg'
            if not os.path.exists(f): subprocess.run(['curl','-sSf','--retry','3','--max-time','30','-o',f,f'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{Z}/{b}/{a}'])
            try: im.paste(Image.open(f).convert('RGB'),(int(a*256-x0),int(b*256-y0)))
            except Exception: pass
    raw=im.copy();d=ImageDraw.Draw(im);d.line([tuple(q-[x0,y0]) for q in p],fill='#ff2d55',width=2)
    o=Image.new('RGB',(4*S+2,2*S),'white');o.paste(raw,(0,0));o.paste(im,(2*S+2,0));ImageDraw.Draw(o).text((5,5),f'{j} {n} k{r[1]}',fill='yellow');return o
with ThreadPoolExecutor(8) as p: I=list(p.map(one,range(len(pick))))
w,h=I[0].size
for s in range(0,len(I),15):
    o=Image.new('RGB',(3*w+16,5*h+32),'white')
    for n,im in enumerate(I[s:s+15]): o.paste(im,((n%3)*(w+8),(n//3)*(h+8)))
    o.save(f'sat/c{s//15}.png')
print(len(pick))
for j,(n,r) in enumerate(pick): print(j,n,r[1],*r[3][0].round(4)) if only else None
