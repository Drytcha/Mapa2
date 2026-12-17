"""Immutable ZIP assets and a replaceable, newest-first manifest on GitHub Releases."""
import csv
import datetime
import hashlib
import io
import json
import pathlib
import subprocess
import sys
import tempfile
import zipfile

TAG = 'gtfs-archive'


def inspect_feed(path):
    with zipfile.ZipFile(path) as z:
        if sum(f.file_size for f in z.infolist()) > 350_000_000 or z.testzip():
            raise ValueError('Uszkodzony lub zbyt duży GTFS')

        def rows(name):
            with z.open(name + '.txt') as f:
                yield from csv.DictReader(io.TextIOWrapper(f, encoding='utf-8-sig'))

        routes = {r['route_short_name'] for r in rows('routes')}
        trips = sum(1 for _ in rows('trips'))
        stops = sum(1 for _ in rows('stops'))
        if '30' not in routes or not trips or not stops or not next(rows('stop_times'), None):
            raise ValueError('Brak pełnych danych GTFS Wałbrzycha')
        info = next(rows('feed_info'), {}) if 'feed_info.txt' in z.namelist() else {}
        return dict(hash=hashlib.sha256(path.read_bytes()).hexdigest(),
                    version=info.get('feed_version', '')[:100], lines=len(routes),
                    trips=trips, stops=stops, date=datetime.datetime.now(datetime.timezone.utc).isoformat())


def gh(*args):
    return subprocess.check_output(['gh', *args], text=True)


def archive(path, folder):
    entry = inspect_feed(path)
    try:
        gh('release', 'view', TAG, '--json', 'id')
    except subprocess.CalledProcessError:
        gh('release', 'create', TAG, '--latest=false', '--title', 'Archiwum GTFS Wałbrzych',
           '--notes', 'Pełne pliki GTFS według SHA-256. Katalog: index.json.')
    index = folder / 'index.json'
    assets = json.loads(gh('release', 'view', TAG, '--json', 'assets'))['assets']
    names = {asset['name'] for asset in assets}
    name = entry['hash'] + '.zip'
    # Keep a recovery copy: gh --clobber deletes the previous asset before uploading.
    backup = folder / 'previous.json'
    if 'index.json' in names:
        gh('release', 'download', TAG, '-p', 'index.json', '-D', str(folder))
    elif 'previous.json' in names:
        gh('release', 'download', TAG, '-p', 'previous.json', '-D', str(folder))
        backup.rename(index)
        gh('release', 'upload', TAG, str(index))
    elif not names:
        index.write_text('[]')
        gh('release', 'upload', TAG, str(index))
    else:
        raise ValueError('Brak katalogu i kopii zapasowej')
    history = json.loads(index.read_text())
    if any(r['hash'] == entry['hash'] for r in history):
        print('Paczka już w archiwum:', name)
        return
    backup.write_bytes(index.read_bytes())
    gh('release', 'upload', TAG, str(backup), '--clobber')
    if not any(a['name'] == name for a in assets):
        target = folder / name
        target.write_bytes(path.read_bytes())
        gh('release', 'upload', TAG, str(target))
    if history:
        entry['delta'] = {k: entry[k] - history[0][k] for k in ('lines', 'trips', 'stops')}
    index.write_text(json.dumps([entry, *history], ensure_ascii=False))
    gh('release', 'upload', TAG, str(index), '--clobber')
    print(entry)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as folder:
        archive(pathlib.Path(sys.argv[1]), pathlib.Path(folder))
