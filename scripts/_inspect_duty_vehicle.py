import csv,io,json,zipfile
with zipfile.ZipFile('src/assets/walbrzych-gtfs.zip') as z:
 rows=list(csv.DictReader(io.StringIO(z.read('trips.txt').decode('utf-8-sig'))))
 relevant={}
 for duty in ('18/02','12/02'):
  selected=[r for r in rows if r.get('block_id')==duty and r.get('service_id')=='388_NH']
  relevant[duty]={'count':len(selected),'trip_short_name':sorted({r['trip_short_name'] for r in selected}),'headsigns':sorted({r['trip_headsign'] for r in selected}),'wheelchair_accessible':sorted({r['wheelchair_accessible'] for r in selected}),'bikes_allowed':sorted({r['bikes_allowed'] for r in selected})}
 print('::notice title=Duty field values::'+json.dumps(relevant,ensure_ascii=False,separators=(',',':')))
