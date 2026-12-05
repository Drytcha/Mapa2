import csv, zipfile, collections, datetime, re, json
p='src/assets/walbrzych-gtfs.zip'
with zipfile.ZipFile(p) as z:
 def table(name):
  try: return list(csv.DictReader(z.open(name, 'r').read().decode('utf-8-sig').splitlines()))
  except KeyError: return []
 feed=table('feed_info.txt'); routes={r['route_id']:r.get('route_short_name','') for r in table('routes.txt')}; trips=table('trips.txt'); cal=table('calendar.txt'); dates=table('calendar_dates.txt')
 print('::notice::FEED '+str(feed))
 print('::notice::trip_fields '+str(list(trips[0].keys()) if trips else [])+' trips total '+str(len(trips)))
 for day in ['20261204','20261205']:
  dt=datetime.datetime.strptime(day,'%Y%m%d'); wd=dt.strftime('%A').lower()
  active={c['service_id'] for c in cal if c.get('start_date','')<=day<=c.get('end_date','') and c.get(wd)=='1'}
  for d in dates:
   if d.get('date')!=day: continue
   if d.get('exception_type')=='1': active.add(d['service_id'])
   elif d.get('exception_type')=='2': active.discard(d['service_id'])
  selected=[t for t in trips if t.get('service_id') in active]; vals=collections.Counter((t.get('block_id') or t.get('brigade') or '').strip() for t in selected)
  print('::notice::DAY '+str((day, sorted(active), len(selected), vals.get('',0), vals.get('0',0)+vals.get('1',0), len(vals), vals.most_common(18))))
  known=set(json.load(open('src/data/live-duty-lines.json'))); bad={v:n for v,n in vals.items() if not (re.fullmatch(r'[A-Z0-9]+[/:-]\d{1,3}',v) and re.split(r'[/:-]',v)[0] in known)}; print('::notice::UNRECOGNISED '+str(bad)); print('::notice::EXAMPLES_UNUSUAL '+str([(t.get('trip_id'),routes.get(t.get('route_id'),''),t.get('block_id'),t.get('brigade')) for t in selected if not (t.get('block_id') or '').strip()][:12]))
