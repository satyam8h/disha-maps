# India's OSM -> for each half-degree square the roads (every kind) as points, and areas where no village road belongs
import osmium,numpy as np,sys,time,collections,pickle,struct,os
from osmium.filter import KeyFilter,TagFilter
t0=time.time();what=sys.argv[1]
if what=='roads':
    os.makedirs('osm',exist_ok=True)
    buf=collections.defaultdict(list);n=pts=0;held=0
    def flush():
        for k,v in buf.items():
            with open(f'osm/{k[0]}_{k[1]}.bin','ab') as f: f.write(b''.join(v))
        buf.clear()
    SKIP={'proposed','construction','razed','abandoned','platform','corridor','rest_area','services','bus_stop','elevator','steps'}
    for w in osmium.FileProcessor('india.pbf',osmium.osm.NODE|osmium.osm.WAY).with_locations('sparse_file_array,nodes.idx').with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)).with_filter(KeyFilter('highway')):
        h=w.tags['highway']
        if h in SKIP: continue
        try: a=[(x.lon,x.lat) for x in w.nodes if x.location.valid()]
        except Exception: continue
        if len(a)<2: continue
        a=np.array(a,'<f8');n+=1;pts+=len(a)
        c=0 if h in('path','footway','cycleway','bridleway','track','pedestrian') else 1
        b=struct.pack('<ii',c,len(a))+(np.round(a*1e7)).astype('<i4').tobytes()
        lo=np.floor(a.min(0)*2).astype(int);hi=np.floor(a.max(0)*2).astype(int)
        for i in range(lo[0],hi[0]+1):
            for j in range(lo[1],hi[1]+1): buf[i,j].append(b);held+=len(b)
        if held>4e8: flush();held=0;print(n,pts,round(time.time()-t0),flush=True)
    flush();print('done',n,pts,round(time.time()-t0))
else:
    from shapely import wkb
    fab=osmium.geom.WKBFactory();out=[]
    for o in osmium.FileProcessor('india.pbf').with_locations('sparse_file_array,n2.idx').with_areas(TagFilter(('natural','water'),('waterway','riverbank'),('landuse','reservoir'),('landuse','military'),('aeroway','aerodrome'),('aeroway','runway'))).with_filter(osmium.filter.EntityFilter(osmium.osm.AREA)):
        T=o.tags;k='air' if 'aeroway' in T else 'mil' if T.get('landuse')=='military' else 'water' if (T.get('natural')=='water' or T.get('waterway')=='riverbank' or T.get('landuse')=='reservoir') else None
        if not k: continue
        try: g=wkb.loads(fab.create_multipolygon(o),hex=True)
        except Exception: continue
        b=g.bounds
        if k=='water' and (b[2]-b[0])*(b[3]-b[1])<2e-6: continue # a pond
        out.append((k,wkb.dumps(g)))
    pickle.dump(out,open('areas.pkl','wb'));print('areas',collections.Counter(k for k,_ in out),round(time.time()-t0))
