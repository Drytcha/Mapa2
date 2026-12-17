"""Offline test of the Releases lifecycle, including an interrupted catalog update."""
import json
import pathlib
import runpy
import tempfile
import zipfile

archive = runpy.run_path(str(pathlib.Path(__file__).with_name('archive-gtfs.py')))['archive']
assets = {}


def fake_gh(command, action, tag, *args):
    assert command == 'release' and tag == 'gtfs-archive'
    if action == 'view':
        return json.dumps({'assets': [{'name': name} for name in assets]})
    if action == 'upload':
        path = pathlib.Path(args[0])
        assert path.name not in assets or '--clobber' in args
        assets[path.name] = path.read_bytes()
    elif action == 'download':
        (pathlib.Path(args[3]) / args[1]).write_bytes(assets[args[1]])
    else:
        raise AssertionError(action)


archive.__globals__['gh'] = fake_gh
with tempfile.TemporaryDirectory() as folder:
    feed = pathlib.Path(folder) / 'feed.zip'
    for count in (1, 2):
        with zipfile.ZipFile(feed, 'w') as z:
            z.writestr('routes.txt', 'route_short_name\n30\n')
            for name in ['stops', 'trips', 'stop_times']:
                z.writestr(name + '.txt', 'id\n' + '1\n' * count)
        for attempt in range(2):
            if count == 2 and attempt == 1:
                del assets['index.json']
            with tempfile.TemporaryDirectory() as tmp:
                archive(feed, pathlib.Path(tmp))
            history = json.loads(assets['index.json'])
            assert len(history) == count
            assert assets[history[0]['hash'] + '.zip'] == feed.read_bytes()
    assert history[0]['delta']['trips'] == 1
    assert len([name for name in assets if name.endswith('.zip')]) == 2
