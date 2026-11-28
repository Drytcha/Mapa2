# Bundled city GTFS archives

These are the only archives currently bundled locally. Other catalogue entries are remote sources and are not mirrored here.

| File | Feed | Source | Licence | Basic checks |
| --- | --- | --- | --- | --- |
| `lodz-suburban.zip` | Lodz Suburban & Regional Bus | [qbx-tt/gtfs-lodz-suburban](https://github.com/qbx-tt/gtfs-lodz-suburban) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — attribution: qbx-tt | ZIP integrity; `feed_info.txt` and calendar dates 2026-11-15–2027-12-31 |
| `zyrardow.zip` | Żyrardów | [minkowskimaciej/zyrardow](https://github.com/minkowskimaciej/zyrardow) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) | ZIP integrity; `feed_info.txt` and calendar dates 2026-09-15–2027-12-31 |

The checks above are not a complete GTFS conformance, geographic coverage, or current-service validation. See `src/data/poland-gtfs-catalog.json` for the source-index metadata for catalogue entries; those metadata are not independent verification of the remote feeds.

At runtime, the app gradually downloads catalogue archives one at a time and stores accessible ZIPs in the browser's IndexedDB for offline reuse (refreshing cached remote feeds after 24 hours). The app parses only the currently selected city's feed; inactive archives remain compressed and are not loaded into the GTFS engine. Browser CORS, network access, and storage quota may prevent some feeds from being cached; the city selector reports those failures and supports manual ZIP import.
