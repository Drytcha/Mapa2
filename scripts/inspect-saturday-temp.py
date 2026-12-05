import csv, io, json, zipfile
z = zipfile.ZipFile('/tmp/saturday-gtfs.zip')
def rows(name):
    return list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding='utf-8-sig', newline='')))
routes = {r['route_id']: r.get('route_short_name', '') for r in rows('routes.txt')}
stops = {s['stop_id']: s for s in rows('stops.txt')}
trips = rows('trips.txt')
services = rows('calendar_dates.txt')
active = {r['service_id'] for r in services if r['date'] == '20261205' and r['exception_type'] == '1'}
try:
    for r in rows('calendar.txt'):
        if r['start_date'] <= '20261205' <= r['end_date'] and r['saturday'] == '1': active.add(r['service_id'])
    for r in services:
        if r['date'] == '20261205' and r['exception_type'] == '2': active.discard(r['service_id'])
except KeyError: pass
print('::notice::Aktywne serwisy sobota 2026-12-05: '+', '.join(sorted(active)))
print('::notice::Nagłówki trips: '+', '.join(trips[0].keys()))
chosen = [t for t in trips if t['service_id'] in active and routes.get(t['route_id']) == '8' and ('18/04' in str(t.values()) or '8/04' in str(t.values()) or '18-04' in str(t.values()) or '8-04' in str(t.values()))]
byid = {}
for st in rows('stop_times.txt'):
    byid.setdefault(st['trip_id'], []).append(st)
for t in chosen:
    ss = sorted(byid.get(t['trip_id'],[]), key=lambda s: int(s['stop_sequence']))
    if not ss: continue
    start,end=ss[0]['departure_time'],ss[-1]['arrival_time']
    if not (start <= '10:30:00' and end >= '09:30:00'): continue
    pick = []
    for st in ss:
        stop = stops.get(st['stop_id'], {})
        if st['stop_sequence'] in ('1', str(len(ss))) or ('10:16:00' <= st['departure_time'] <= '10:27:00'):
            pick.append(f"{st['departure_time']} {stop.get('stop_name')} [{st['stop_id']}]")
    print('::notice::TRIP ' + json.dumps({'id': t['trip_id'], 'block': t['block_id'], 'route': routes.get(t['route_id']), 'headsign': t['trip_headsign'], 'start': start, 'end': end, 'stops': pick}, ensure_ascii=False))
print('::notice::Pasujących kursów linii 8 dla podanych brygad: '+str(len(chosen)))
