import csv, io, json, re, ssl, urllib.request, zipfile
path = 'src/assets/walbrzych-gtfs.zip'
with zipfile.ZipFile(path) as z:
    print('::notice title=407 GTFS files::' + json.dumps(z.namelist(), ensure_ascii=False))
    texts = {}
    for name in z.namelist():
        if name.endswith('.txt') and z.getinfo(name).file_size < 30000000:
            texts[name] = z.read(name).decode('utf-8-sig', 'replace')
    relevant = {}
    for name in ['trips.txt', 'routes.txt']:
        if name not in texts: continue
        r = csv.DictReader(io.StringIO(texts[name]))
        rows = list(r)
        if name == 'trips.txt':
            selected = [x for x in rows if x.get('block_id','').replace('-', '/') in ('18/02','12/02') and ('388_NH' in x.get('service_id',''))]
            relevant[name] = {'headers':r.fieldnames, 'count':len(selected), 'sample':selected[:8], 'varyingFields':{h: sorted({row.get(h,'') for row in selected})[:20] for h in r.fieldnames or [] if any(s in h.lower() for s in ('vehicle','note','desc','artic','type','comment','wheel'))}}
        else:
            relevant[name] = {'headers':r.fieldnames}
    for n,t in texts.items():
        lines = [line[:300] for line in t.splitlines() if re.search(r'przegub|articulat|wielkopojem',line,re.I)]
        if lines: relevant[n+'-terms'] = lines[:15]
    print('::notice title=407 raw GTFS metadata::'+json.dumps(relevant,ensure_ascii=False,separators=(',',':')))
for duty in ('18-02','12-02'):
    url='https://api.livetransport.eu/walbrzych/brigade/20261206_'+duty
    try:
        req=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0','Accept':'application/json'})
        data=json.load(urllib.request.urlopen(req,timeout=20))
        if not isinstance(data,list):
            print('::notice title=407 raw live brigade '+duty+'::'+json.dumps(data,ensure_ascii=False)[:2500]); continue
        keys=sorted({k for row in data if isinstance(row,dict) for k in row})
        examples=[{k:v for k,v in row.items() if k != 'stops'} for row in data[:3] if isinstance(row,dict)]
        print('::notice title=407 raw live brigade '+duty+'::'+json.dumps({'count':len(data),'keys':keys,'samples':examples},ensure_ascii=False,separators=(',',':'))[:10000])
    except Exception as e:
        print('::notice title=407 live brigade '+duty+' unavailable::'+str(e)[:400])
